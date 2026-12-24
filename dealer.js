"use strict";
const backupTables = ["v54_partners", "v54_requests", "v54_payments"];
const schema = [
  `CREATE TABLE IF NOT EXISTS v54_partners(
 customer_id INT PRIMARY KEY, kind VARCHAR(16) NOT NULL, enabled BOOLEAN NOT NULL,
 credit_limit BIGINT NOT NULL, tax_bps INT NOT NULL, prices JSON NOT NULL, revision INT NOT NULL,
 FOREIGN KEY(customer_id) REFERENCES v4_customers(id))`,
  `CREATE TABLE IF NOT EXISTS v54_requests(
 id INT AUTO_INCREMENT PRIMARY KEY, customer_id INT NOT NULL, request_key VARCHAR(64) NOT NULL,
 items JSON NOT NULL, subtotal BIGINT NOT NULL,tax BIGINT NOT NULL,total BIGINT NOT NULL,
 paid BIGINT NOT NULL DEFAULT 0, state VARCHAR(16) NOT NULL DEFAULT 'Pending', order_id INT UNIQUE,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(customer_id,request_key),
 FOREIGN KEY(customer_id) REFERENCES v54_partners(customer_id), FOREIGN KEY(order_id) REFERENCES v4_orders(id))`,
  `CREATE TABLE IF NOT EXISTS v54_payments(
 id INT AUTO_INCREMENT PRIMARY KEY, request_id INT NOT NULL, amount BIGINT NOT NULL,
 receipt_ref VARCHAR(80) NOT NULL UNIQUE, user_id INT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(request_id) REFERENCES v54_requests(id))`,
];
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
const parse = (x) => (typeof x === "string" ? JSON.parse(x) : x);
const valid = (n, min = 1, max = 1000000000000) =>
  Number.isSafeInteger(n) && n >= min && n <= max;
function exposure(rows) {
  return rows.reduce(
    (a, r) => {
      if (r.state === "Pending") a.pending += Number(r.total);
      if (r.state === "Approved")
        a.outstanding += Number(r.total) - Number(r.paid);
      return a;
    },
    { pending: 0, outstanding: 0 },
  );
}
function terms(body, products, used) {
  const { kind, enabled, credit_limit, tax_bps, prices } = body;
  check(
    ["Dealer", "Distributor"].includes(kind) && typeof enabled === "boolean",
    "Choose a partner type and status",
  );
  check(
    valid(credit_limit, 0) && credit_limit >= used,
    "Credit limit must cover pending and outstanding orders",
  );
  check(valid(tax_bps, 0, 10000), "Enter tax between 0 and 100 percent");
  check(
    prices && typeof prices === "object" && !Array.isArray(prices),
    "Invalid price list",
  );
  for (const [id, price] of Object.entries(prices))
    check(
      products.some((p) => String(p.id) === id) && valid(price),
      "Check products and unit prices",
    );
  return [kind, enabled, credit_limit, tax_bps, JSON.stringify(prices)];
}
function calculate(lines, products, account, available) {
  check(
    Array.isArray(lines) && lines.length > 0 && lines.length <= 50,
    "Choose 1–50 products",
  );
  const seen = new Set(),
    prices = parse(account.prices);
  const items = lines.map((line) => {
    const { product_id, qty } = line || {};
    const p = products.find((p) => p.id === product_id);
    check(
      p &&
        valid(prices[product_id]) &&
        !seen.has(product_id) &&
        valid(qty, 1, 10000),
      "Invalid product, duplicate or quantity",
    );
    seen.add(product_id);
    return { product_id, name: p.name, qty, price: prices[product_id] };
  });
  const subtotal = items.reduce((sum, i) => sum + i.qty * i.price, 0);
  check(valid(subtotal), "Order exceeds maximum value");
  const tax = Number(
    (BigInt(subtotal) * BigInt(account.tax_bps) + 5000n) / 10000n,
  );
  check(subtotal + tax <= available, "Insufficient available credit", 409);
  return { items, subtotal, tax, total: subtotal + tax };
}
async function approve(sql, r, customer, commerce, billing) {
  const buyer = JSON.stringify({
    name: customer.name,
    email: customer.email,
    company: "",
  });
  const lines = JSON.stringify(parse(r.items));
  const enquiry = await sql(
    "INSERT INTO enquiries(name,email,subject,message,items,status,notification) VALUES (?,?,?,?,?,'Closed','not_applicable')",
    [
      customer.name,
      customer.email,
      "Partner order #" + r.id,
      "Approved bulk purchase",
      lines,
    ],
  );
  const lead = await sql(
    "INSERT INTO v3_leads(enquiry_id,stage) VALUES (?,'Won')",
    [enquiry.insertId],
  );
  const quote = await sql(
    "INSERT INTO v3_quotes(lead_id,customer,items,subtotal,discount,tax,total,valid_until,status) VALUES (?,?,?,?,0,?,?,CURDATE(),'Accepted')",
    [lead.insertId, buyer, lines, r.subtotal, r.tax, r.total],
  );
  await sql(
    "INSERT INTO v4_customer_quotes(quote_id,customer_id) VALUES (?,?)",
    [quote.insertId, r.customer_id],
  );
  const order = await sql(
    "INSERT INTO v4_orders(quote_id,customer_id) VALUES (?,?)",
    [quote.insertId, r.customer_id],
  );
  await sql(
    "INSERT INTO v4_order_events(order_id,status,note) VALUES (?,'Confirmed','Partner order approved')",
    [order.insertId],
  );
  await commerce.issueInvoice(sql.connection, order.insertId, billing);
  return order.insertId;
}
function mount(app, db, business, customers, commerce) {
  const staff = [business.auth, business.managers];
  const route = (fn) => async (req, res, next) => {
    let c;
    try {
      c = await db.getConnection();
      await c.beginTransaction();
      const sql = async (q, args = []) => (await c.execute(q, args))[0];
      sql.connection = c;
      const result = await fn(req, sql, req.body || {});
      await c.commit();
      res
        .set("Cache-Control", "private, no-store")
        .json(result || { ok: true });
    } catch (e) {
      if (c) await c.rollback();
      if (e.code === "ER_DUP_ENTRY")
        return res
          .status(409)
          .json({ message: "Duplicate request or receipt reference" });
      if (e.status) return res.status(e.status).json({ message: e.message });
      next(e);
    } finally {
      c?.release();
    }
  };
  const audit = (sql, id, action) =>
    sql("INSERT INTO v3_audit(user_id,action) VALUES (?,?)", [id, action]);
  async function account(sql, id, partner = false) {
    check(valid(id), "Invalid account");
    const [user] = await sql(
      "SELECT id,name,email,active FROM v4_customers WHERE id=? FOR UPDATE",
      [id],
    );
    check(user, "Account unavailable", 404);
    const [a] = await sql(
      "SELECT * FROM v54_partners WHERE customer_id=? FOR UPDATE",
      [id],
    );
    if (partner)
      check(
        user.active && a?.enabled,
        "Dealer access requires an active partner account. Contact sales.",
        403,
      );
    const rows = await sql(
      `SELECT r.id,r.customer_id,r.items,r.subtotal,r.tax,r.total,r.paid,r.state,r.order_id,r.created_at,o.status,o.tracking
 FROM v54_requests r LEFT JOIN v4_orders o ON o.id=r.order_id WHERE r.customer_id=? ORDER BY r.id DESC`,
      [id],
    );
    const balances = exposure(rows);
    return {
      user,
      a,
      rows,
      ...balances,
      used: balances.pending + balances.outstanding,
    };
  }
  const products = (sql) => sql("SELECT id,name FROM products ORDER BY name");
  app.get(
    "/api/v54/accounts",
    ...staff,
    route((req, sql) =>
      sql(
        "SELECT c.id,c.name,c.email,a.kind,a.enabled,(SELECT COUNT(*) FROM v54_requests d WHERE d.customer_id=c.id AND d.state='Pending') pending_count,(SELECT COALESCE(SUM(d.total-d.paid),0) FROM v54_requests d WHERE d.customer_id=c.id AND d.state='Approved') outstanding FROM v4_customers c LEFT JOIN v54_partners a ON c.id=a.customer_id WHERE c.active=1 ORDER BY pending_count DESC,c.name",
      ),
    ),
  );
  async function dashboard(sql, id, partner) {
    const { a, rows, pending, outstanding, user } = await account(
      sql,
      id,
      partner,
    );
    const prices = parse(a?.prices || {});
    const list = (await products(sql)).filter((p) => !partner || prices[p.id]);
    const payments = await sql(
      "SELECT p.request_id,p.amount,p.receipt_ref,p.created_at FROM v54_payments p JOIN v54_requests r ON r.id=p.request_id WHERE r.customer_id=? ORDER BY p.id DESC",
      [id],
    );
    return {
      user,
      profile: a ? { ...a, prices } : null,
      products: list,
      rows,
      pending,
      outstanding,
      payments: payments.concat(
        await sql(
          "SELECT r.id request_id,p.amount,p.gateway_payment receipt_ref,p.checked_at created_at FROM v55_payments p JOIN v54_requests r ON r.order_id=p.order_id WHERE r.customer_id=? AND p.applied=1",
          [id],
        ),
      ),
    };
  }
  app.get(
    "/api/v54/accounts/:id",
    ...staff,
    route((req, sql) => dashboard(sql, Number(req.params.id), false)),
  );
  app.get(
    "/api/dealer/dashboard",
    customers.auth,
    route((req, sql) => dashboard(sql, req.customer.id, true)),
  );
  app.put(
    "/api/v54/accounts/:id",
    ...staff,
    route(async (req, sql, b) => {
      const id = Number(req.params.id),
        { used, a } = await account(sql, id);
      check(
        b.revision === (a?.revision || 0),
        "Terms changed. Refresh first.",
        409,
      );
      const args = terms(b, await products(sql), used);
      if (a)
        await sql(
          "UPDATE v54_partners SET kind=?,enabled=?,credit_limit=?,tax_bps=?,prices=?,revision=revision+1 WHERE customer_id=?",
          [...args, id],
        );
      else
        await sql(
          "INSERT INTO v54_partners(kind,enabled,credit_limit,tax_bps,prices,customer_id,revision) VALUES (?,?,?,?,?,?,1)",
          [...args, id],
        );
      await audit(
        sql,
        req.user.id,
        "Updated partner terms #" + id + " revision " + (b.revision + 1),
      );
    }),
  );
  app.post(
    "/api/dealer/orders",
    customers.auth,
    route(async (req, sql, b) => {
      const id = req.customer.id,
        { a, used } = await account(sql, id, true);
      check(
        typeof b.key === "string" && /^[a-zA-Z0-9-]{16,64}$/.test(b.key),
        "Invalid request key",
      );
      const [prior] = await sql(
        "SELECT id FROM v54_requests WHERE customer_id=? AND request_key=?",
        [id, b.key],
      );
      if (prior) return prior;
      check(
        b.revision === a.revision,
        "Prices changed. Refresh and review the new terms.",
        409,
      );
      const order = calculate(
        b.items,
        await products(sql),
        a,
        Number(a.credit_limit) - used,
      );
      const result = await sql(
        "INSERT INTO v54_requests(customer_id,request_key,items,subtotal,tax,total) VALUES (?,?,?,?,?,?)",
        [
          id,
          b.key,
          JSON.stringify(order.items),
          order.subtotal,
          order.tax,
          order.total,
        ],
      );
      await audit(
        sql,
        null,
        "Partner #" + id + " submitted request #" + result.insertId,
      );
      return { id: result.insertId };
    }),
  );
  app.post(
    "/api/v54/accounts/:id/requests/:rid",
    ...staff,
    route(async (req, sql, b) => {
      const id = Number(req.params.id),
        { a, user, rows } = await account(sql, id);
      const r = rows.find((r) => r.id === Number(req.params.rid));
      check(r, "Request unavailable", 404);
      if (b.action === "Payment") {
        check(
          r.state === "Approved" &&
            valid(b.amount) &&
            b.amount <= r.total - r.paid,
          "Payment must be positive and within the balance",
        );
        const [online] = await sql(
          "SELECT id FROM v55_payments WHERE order_id=? AND state IN ('Open','Review') FOR UPDATE",
          [r.order_id],
        );
        check(
          !online,
          "Reconcile online payment before recording a manual receipt",
          409,
        );
        const ref = typeof b.reference === "string" ? b.reference.trim() : "";
        check(
          ref.length > 0 && ref.length <= 80,
          "Enter a unique receipt reference",
        );
        await sql(
          "INSERT INTO v54_payments(request_id,amount,receipt_ref,user_id) VALUES (?,?,?,?)",
          [r.id, b.amount, ref, req.user.id],
        );
        await sql("UPDATE v54_requests SET paid=paid+? WHERE id=?", [
          b.amount,
          r.id,
        ]);
        if (Number(r.paid) + b.amount === Number(r.total)) {
          const result = await sql(
            "UPDATE v4_orders SET status='Payment received' WHERE id=? AND status='Confirmed'",
            [r.order_id],
          );
          if (result.affectedRows)
            await sql(
              "INSERT INTO v4_order_events(order_id,status,note) VALUES (?,'Payment received','Balance paid')",
              [r.order_id],
            );
        }
      } else {
        check(
          r.state === "Pending" && ["Approved", "Rejected"].includes(b.action),
          "Request already reviewed or invalid decision",
          409,
        );
        let order = null;
        if (b.action === "Approved") {
          check(a.enabled && user.active, "Partner is disabled");
          order = await approve(sql, r, user, commerce, b.billing);
        }
        await sql("UPDATE v54_requests SET state=?,order_id=? WHERE id=?", [
          b.action,
          order,
          r.id,
        ]);
      }
      await audit(sql, req.user.id, b.action + " partner request #" + r.id);
    }),
  );
  return {
    async init() {
      for (const statement of schema) await db.query(statement);
    },
  };
}
module.exports = Object.assign(mount, {
  backupTables,
  calculate,
  terms,
  exposure,
});
