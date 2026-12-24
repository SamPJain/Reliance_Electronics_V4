"use strict";
const { createHmac, timingSafeEqual, randomUUID } = require("node:crypto");
const backupTables = ["v55_payments"];
const schema = `CREATE TABLE IF NOT EXISTS v55_payments(
 id INT PRIMARY KEY AUTO_INCREMENT, order_id INT NOT NULL,
 gateway_order VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 gateway_payment VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
 amount BIGINT NOT NULL, gateway_mode VARCHAR(8) NOT NULL,
 state VARCHAR(16) NOT NULL DEFAULT 'Open', applied BOOLEAN NOT NULL DEFAULT FALSE,
 note VARCHAR(160) NOT NULL DEFAULT '', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 checked_at DATETIME NULL, FOREIGN KEY(order_id) REFERENCES v4_orders(id))`;
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
function signature(secret, body, value) {
  if (!secret || typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    return false;
  return timingSafeEqual(
    createHmac("sha256", secret).update(body).digest(),
    Buffer.from(value, "hex"),
  );
}
function config(env) {
  const {
    RAZORPAY_KEY_ID: key,
    RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: webhook,
    RAZORPAY_MODE: mode,
  } = env;
  if (
    !["test", "live"].includes(mode) ||
    !key?.startsWith("rzp_" + mode + "_") ||
    !secret ||
    !webhook ||
    secret === webhook
  )
    return null;
  return { key, secret, webhook, mode };
}
function validateAmount(amount, due) {
  check(
    Number.isSafeInteger(amount) &&
      amount >= 100 &&
      amount <= due &&
      (amount === due || due - amount >= 100),
    "Pay at least ₹1 and leave either zero or at least ₹1 outstanding",
  );
}
function balance(o, rows) {
  const online = rows.reduce(
    (s, r) => s + (Number(r.applied) ? Number(r.amount) : 0),
    0,
  );
  const due =
    o.partner_due != null
      ? Number(o.partner_due)
      : o.status === "Confirmed"
        ? Number(o.total) - online
        : 0;
  return {
    online,
    due,
    blocked: rows.some((r) => r.state === "Review"),
    open: rows.find((r) => r.state === "Open"),
  };
}
function classify(row, p, due) {
  if (
    p.order_id !== row.gateway_order ||
    p.currency !== "INR" ||
    p.amount !== Number(row.amount) ||
    !/^pay_[a-zA-Z0-9]+$/.test(p.id) ||
    (row.gateway_payment && row.gateway_payment !== p.id)
  )
    return "Payment details mismatch";
  if (
    p.status === "refunded" ||
    Number(p.amount_refunded) > 0 ||
    p.refund_status
  )
    return "Refund reported. Review the ledger";
  if (p.status !== "captured" || p.captured !== true) return "Pending";
  if (!Number(row.applied) && p.amount > due)
    return "Payment exceeds outstanding balance";
  return "Paid";
}
function mount(app, db, business, customers, env = process.env, http = fetch) {
  const settings = config(env);
  function enabled() {
    check(settings, "Online payments are not configured", 503);
  }
  async function gateway(path, body) {
    enabled();
    let response;
    try {
      response = await http("https://api.razorpay.com/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(settings.key + ":" + settings.secret).toString(
              "base64",
            ),
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
    } catch {
      check(
        false,
        "Gateway unavailable. Check payment status before retrying.",
        503,
      );
    }
    check(
      response.ok,
      "Gateway request failed. Check configuration or reconcile later.",
      503,
    );
    return response.json();
  }
  async function tx(fn) {
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const value = await fn(
        async (q, args = []) => (await c.execute(q, args))[0],
      );
      await c.commit();
      return value;
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      c.release();
    }
  }
  const route = (fn) => async (req, res, next) => {
    try {
      res.set("Cache-Control", "private, no-store").json(await fn(req));
    } catch (e) {
      next(e);
    }
  };
  async function lock(sql, id, owner) {
    const [identity] = await sql(
      "SELECT customer_id FROM v4_orders WHERE id=?",
      [id],
    );
    check(
      identity && (!owner || identity.customer_id === owner),
      "Order unavailable",
      404,
    );
    await sql("SELECT id FROM v4_customers WHERE id=? FOR UPDATE", [
      identity.customer_id,
    ]);
    const [o] = await sql(
      "SELECT o.id,o.status,o.customer_id,i.snapshot,d.id partner_id,d.total-d.paid partner_due FROM v4_orders o JOIN v5_invoices i ON i.order_id=o.id LEFT JOIN v54_requests d ON d.order_id=o.id WHERE o.id=? FOR UPDATE",
      [id],
    );
    check(
      o && o.customer_id === identity.customer_id,
      "Invoiced order required",
      404,
    );
    o.total = Number(
      (typeof o.snapshot === "string" ? JSON.parse(o.snapshot) : o.snapshot)
        .total,
    );
    const rows = await sql(
      "SELECT * FROM v55_payments WHERE order_id=? FOR UPDATE",
      [id],
    );
    return { o, rows, ...balance(o, rows) };
  }
  async function lookup(ref, owner) {
    check(
      typeof ref === "string" && /^order_[a-zA-Z0-9]+$/.test(ref),
      "Invalid order reference",
    );
    const [[r]] = await db.execute(
      "SELECT p.*,o.customer_id FROM v55_payments p JOIN v4_orders o ON o.id=p.order_id WHERE p.gateway_order=?",
      [ref],
    );
    check(r && (!owner || owner === r.customer_id), "Payment unavailable", 404);
    enabled();
    check(r.gateway_mode === settings.mode, "Gateway mode does not match", 409);
    return r;
  }
  async function sync(ref, owner, paymentId, actor = null) {
    const row = await lookup(ref, owner);
    const list = await gateway("orders/" + row.gateway_order + "/payments");
    check(Array.isArray(list.items), "Unexpected gateway response", 503);
    const captured = list.items.filter((p) =>
      ["captured", "refunded"].includes(p.status),
    );
    const p =
      captured.find((p) => p.id === (row.gateway_payment || paymentId)) ||
      captured[0];
    if (paymentId && p)
      check(p.id === paymentId, "Payment reference mismatch", 409);
    return tx(async (sql) => {
      const { o, rows, due } = await lock(sql, row.order_id, owner);
      const r = rows.find((a) => a.id === row.id);
      if (!p) {
        await sql("UPDATE v55_payments SET checked_at=NOW() WHERE id=?", [
          r.id,
        ]);
        return { state: r.state };
      }
      const result =
        captured.length > 1
          ? "Multiple captures. Review required"
          : classify(r, p, due);
      if (result === "Pending") return { state: r.state };
      if (result !== "Paid") {
        await sql(
          "UPDATE v55_payments SET state='Review',note=?,checked_at=NOW() WHERE id=?",
          [result, r.id],
        );
        return { state: "Review" };
      }
      if (r.state === "Review") return { state: "Review" };
      if (!Number(r.applied)) {
        if (o.partner_id)
          await sql("UPDATE v54_requests SET paid=paid+? WHERE id=?", [
            p.amount,
            o.partner_id,
          ]);
        const full = due === p.amount;
        if (full && o.status === "Confirmed") {
          await sql(
            "UPDATE v4_orders SET status='Payment received' WHERE id=?",
            [o.id],
          );
          o.status = "Payment received";
        }
        await sql(
          "INSERT INTO v4_order_events(order_id,status,note) VALUES (?,?,?)",
          [
            o.id,
            o.status,
            "Online payment INR " + (p.amount / 100).toFixed(2) + " · " + p.id,
          ],
        );
        await sql("INSERT INTO v3_audit(user_id,action) VALUES (?,?)", [
          actor,
          "Captured " + p.id + " for RE-ORD-" + o.id,
        ]);
      }
      await sql(
        "UPDATE v55_payments SET gateway_payment=?,state='Paid',applied=1,checked_at=NOW() WHERE id=?",
        [p.id, r.id],
      );
      return { state: "Paid" };
    });
  }
  app.get(
    "/api/customer/payments",
    customers.auth,
    route(async (req) => {
      const [orders] = await db.execute(
        "SELECT o.id,o.status,i.snapshot,d.total-d.paid partner_due FROM v4_orders o JOIN v5_invoices i ON i.order_id=o.id LEFT JOIN v54_requests d ON d.order_id=o.id WHERE o.customer_id=?",
        [req.customer.id],
      );
      const [all] = await db.execute(
        "SELECT p.* FROM v55_payments p JOIN v4_orders o ON o.id=p.order_id WHERE o.customer_id=? ORDER BY p.id DESC",
        [req.customer.id],
      );
      return {
        mode: settings?.mode || null,
        orders: orders.map((o) => {
          const rows = all.filter((p) => p.order_id === o.id);
          const { online, due, blocked, open } = balance(
            {
              ...o,
              total: (typeof o.snapshot === "string"
                ? JSON.parse(o.snapshot)
                : o.snapshot
              ).total,
            },
            rows,
          );
          return {
            id: o.id,
            online,
            due,
            blocked,
            open: open?.gateway_order,
            amount: open?.amount,
            receipts: rows
              .filter((p) => p.applied)
              .map((p) => ({ ref: p.gateway_payment, amount: p.amount })),
          };
        }),
      };
    }),
  );
  app.post(
    "/api/customer/payments/:id/checkout",
    customers.auth,
    route((req) =>
      tx(async (sql) => {
        enabled();
        const id = Number(req.params.id);
        check(Number.isSafeInteger(id) && id > 0, "Invalid order");
        const { due, blocked, open } = await lock(sql, id, req.customer.id);
        check(!blocked, "Contact sales for payment review", 409);
        const amount = req.body?.amount;
        validateAmount(amount, due);
        if (open) {
          check(
            Number(open.amount) === amount &&
              settings.mode === open.gateway_mode,
            "Resume your existing checkout or refresh",
            409,
          );
          return { key: settings.key, id: open.gateway_order, amount };
        }
        const g = await gateway("orders", {
          amount,
          currency: "INR",
          receipt: randomUUID(),
        });
        check(
          /^order_[a-zA-Z0-9]+$/.test(g.id) &&
            g.currency === "INR" &&
            g.amount === amount,
          "Invalid gateway order",
          503,
        );
        await sql(
          "INSERT INTO v55_payments(order_id,gateway_order,amount,gateway_mode) VALUES (?,?,?,?)",
          [id, g.id, amount, settings.mode],
        );
        return { key: settings.key, id: g.id, amount };
      }),
    ),
  );
  app.post(
    "/api/customer/payments/verify",
    customers.auth,
    route(async (req) => {
      const {
        razorpay_order_id: ref,
        razorpay_payment_id: pid,
        razorpay_signature: sig,
      } = req.body || {};
      const row = await lookup(ref, req.customer.id);
      check(
        /^pay_[a-zA-Z0-9]+$/.test(pid) &&
          signature(settings.secret, row.gateway_order + "|" + pid, sig),
        "Invalid checkout signature",
        400,
      );
      return sync(ref, req.customer.id, pid);
    }),
  );
  app.post(
    "/api/customer/payments/:ref/check",
    customers.auth,
    route((req) => sync(req.params.ref, req.customer.id)),
  );
  app.post(
    "/api/v55/webhook",
    route(async (req) => {
      enabled();
      check(
        req.rawPayment &&
          signature(
            settings.webhook,
            req.rawPayment,
            req.get("x-razorpay-signature"),
          ),
        "Invalid webhook signature",
        400,
      );
      let p = req.body?.payload?.payment?.entity;
      if (req.body?.event === "refund.processed" && !p?.order_id) {
        const id = req.body?.payload?.refund?.entity?.payment_id;
        if (!/^pay_[a-zA-Z0-9]+$/.test(id)) return { ignored: true };
        p = await gateway("payments/" + id);
      }
      if (
        !["payment.captured", "order.paid", "refund.processed"].includes(
          req.body?.event,
        ) ||
        !p?.order_id
      )
        return { ignored: true };
      const [[row]] = await db.execute(
        "SELECT id FROM v55_payments WHERE gateway_order=?",
        [p.order_id],
      );
      if (!row) return { ignored: true };
      const result = await sync(p.order_id, null, p.id);
      check(result.state !== "Open", "Capture pending", 503);
      if (req.body.event === "refund.processed")
        check(result.state === "Review", "Refund pending", 503);
      return result;
    }),
  );
  const staff = [business.auth, business.managers];
  app.get(
    "/api/v55/payments",
    ...staff,
    route(async () => {
      const [rows] = await db.execute(
        "SELECT p.*,c.name FROM v55_payments p JOIN v4_orders o ON o.id=p.order_id JOIN v4_customers c ON c.id=o.customer_id ORDER BY p.id DESC",
      );
      return { mode: settings?.mode || null, rows };
    }),
  );
  app.post(
    "/api/v55/payments/:ref/reconcile",
    ...staff,
    route((req) => sync(req.params.ref, null, null, req.user.id)),
  );
  return { init: () => db.query(schema) };
}
module.exports = Object.assign(mount, {
  signature,
  balance,
  config,
  classify,
  validateAmount,
  backupTables,
});
