const emailService = require("./email");
const crypto = require("crypto"),
  fs = require("fs/promises"),
  path = require("path"),
  { promisify } = require("util");
const scrypt = promisify(crypto.scrypt);
const roles = ["admin", "manager", "sales", "viewer"],
  stages = ["New", "Contacted", "Qualified", "Quoted", "Won", "Lost"];
const hashToken = (t) => crypto.createHash("sha256").update(t).digest("hex");
const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });
const clean = (v, n = 500) =>
  typeof v === "string" ? v.trim().slice(0, n) : "";
const wrap = (f) => (req, res, next) =>
  Promise.resolve(f(req, res, next)).catch(next);
async function passwordHash(p) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + (await scrypt(p, salt, 64)).toString("hex");
}
async function verify(p, h) {
  const [salt, key] = h.split(":");
  return crypto.timingSafeEqual(
    Buffer.from(key, "hex"),
    await scrypt(p, salt, 64),
  );
}
const schema = [
  `CREATE TABLE IF NOT EXISTS v3_users(id INT AUTO_INCREMENT PRIMARY KEY, username VARCHAR(80) UNIQUE NOT NULL, password_hash VARCHAR(200) NOT NULL, role VARCHAR(20) NOT NULL, active BOOLEAN DEFAULT TRUE)`,
  `CREATE TABLE IF NOT EXISTS v3_sessions(token_hash CHAR(64) PRIMARY KEY,user_id INT NOT NULL,expires_at DATETIME NOT NULL,FOREIGN KEY(user_id) REFERENCES v3_users(id))`,
  `CREATE TABLE IF NOT EXISTS v3_leads(id INT AUTO_INCREMENT PRIMARY KEY,enquiry_id INT UNIQUE NOT NULL,owner_id INT NULL,stage VARCHAR(20) DEFAULT 'New',followup DATE NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(enquiry_id) REFERENCES enquiries(id),FOREIGN KEY(owner_id) REFERENCES v3_users(id))`,
  `CREATE TABLE IF NOT EXISTS v3_activities(id INT AUTO_INCREMENT PRIMARY KEY,lead_id INT NOT NULL,user_id INT NOT NULL,note TEXT NOT NULL,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(lead_id) REFERENCES v3_leads(id))`,
  `CREATE TABLE IF NOT EXISTS v3_quotes(id INT AUTO_INCREMENT PRIMARY KEY,lead_id INT NOT NULL,customer JSON NOT NULL,items JSON NOT NULL,subtotal BIGINT NOT NULL,discount BIGINT NOT NULL,tax BIGINT NOT NULL,total BIGINT NOT NULL,valid_until DATE NOT NULL,status VARCHAR(20) DEFAULT 'Draft',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,deleted_at TIMESTAMP NULL DEFAULT NULL,FOREIGN KEY(lead_id) REFERENCES v3_leads(id))`,
  `CREATE TABLE IF NOT EXISTS v3_audit(id INT AUTO_INCREMENT PRIMARY KEY,user_id INT NULL,action VARCHAR(200),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS v3_backups(id INT AUTO_INCREMENT PRIMARY KEY,filename VARCHAR(200),status VARCHAR(20),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`,
];
const tables = [
  "products",
  "enquiries",
  "v3_users",
  "v3_leads",
  "v3_activities",
  "v3_quotes",
  "v3_audit",
  "v3_backups",
  "v4_customers", "v4_customer_quotes", "v4_orders", "v4_order_events",
  "reliance_catalog_migrations",
  ...require("./commerce").backupTables,
  ...require("./service").backupTables,
  ...require("./technician").backupTables,
  ...require("./procurement").backupTables,...require("./dealer").backupTables,...require("./payments").backupTables,...require("./resources").backupTables,
];
const json = (v) => (typeof v === "string" ? JSON.parse(v) : v);
function pdf(q) {
  const customer = json(q.customer),
    items = json(q.items),
    money = (n) => "INR " + (Number(n) / 100).toFixed(2);
  const lines = [
    "RELIANCE ELECTRONICS",
    "QUOTATION RE-" + q.id,
    "Valid until: " +
      (q.valid_until instanceof Date
        ? q.valid_until.toISOString().slice(0, 10)
        : String(q.valid_until).slice(0, 10)),
    "Customer: " + customer.name,
    "Company: " + customer.company,
    "Email: " + customer.email,
    "",
    ...items.flatMap((i) => [
      i.name,
      `Qty ${i.qty} x ${money(i.price)} = ${money(i.qty * i.price)}`,
    ]),
    "",
    "Subtotal: " + money(q.subtotal),
    "Discount: " + money(q.discount),
    "GST: " + money(q.tax),
    "Total: " + money(q.total),
    "Quotation only - not a tax invoice.",
  ];
  const chunks = [];
  for (const l of lines) {
    const a = String(l).replace(/[^\x20-\x7e]/g, "?");
    chunks.push(...(a.match(/.{1,85}/g) || [""]));
  }
  const objs = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ],
    pages = [];
  for (let i = 0; i < chunks.length; i += 43) {
    const stream =
      "BT /F1 11 Tf 45 790 Td 17 TL " +
      chunks
        .slice(i, i + 43)
        .map((l) => "(" + l.replace(/[\\()]/g, "\\$&") + ") Tj T*")
        .join("\n") +
      " ET";
    const id = objs.length + 1;
    pages.push(id);
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    );
  }
  objs[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((i) => i + " 0 R").join(" ")}] >>`;
  let out = "%PDF-1.4\n",
    offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = Buffer.byteLength(out);
  out +=
    `xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, "0") + " 00000 n \n")
      .join("") +
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out);
}
module.exports = function (app, db, secret) {
  const { rateLimit } = require("express-rate-limit");
  const query = async (s, p = []) => (await db.execute(s, p))[0];
  const audit = (u, a) =>
    query("INSERT INTO v3_audit(user_id,action) VALUES (?,?)", [u, a]);
  const sync = () =>
    query("INSERT IGNORE INTO v3_leads(enquiry_id) SELECT id FROM enquiries");
  const authenticate = wrap(async (req, res, next) => {
    const t = req.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!t) throw fail("Login required", 401);
    const [u] = await query(
      "SELECT u.id,u.username,u.role FROM v3_sessions s JOIN v3_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>NOW() AND u.active=1",
      [hashToken(t)],
    );
    if (!u) throw fail("Session expired", 401);
    req.user = u;
    req.token = t;
    next();
  });
  const permit =
    (...r) =>
    (req, res, next) =>
      r.includes(req.user.role) ? next() : next(fail("Forbidden", 403));
  const staff = permit("admin", "manager", "sales"),
    managers = permit("admin", "manager"),
    admin = permit("admin");
  const scope = (u) => (u.role === "sales" ? " AND l.owner_id=?" : "");
  const args = (u) => (u.role === "sales" ? [u.id] : []);
  const lead = async (req, id) => {
    const [l] = await query(
      "SELECT l.*,e.name,e.email,e.company,e.items FROM v3_leads l JOIN enquiries e ON e.id=l.enquiry_id WHERE l.id=?" +
        scope(req.user),
      [id, ...args(req.user)],
    );
    if (!l) throw fail("Lead not found", 404);
    return l;
  };
  const quote = async (req, id) => {
    const [q] = await query(
      "SELECT q.* FROM v3_quotes q JOIN v3_leads l ON l.id=q.lead_id WHERE q.id=? AND q.deleted_at IS NULL" +
        scope(req.user),
      [id, ...args(req.user)],
    );
    if (!q) throw fail("Quotation not found", 404);
    return q;
  };
  app.post(
    "/api/admin/login",
    rateLimit({ windowMs: 900000, limit: 10 }),
    wrap(async (req, res) => {
      const username = clean(req.body?.username || "admin", 80),
        p = req.body?.password;
      if (typeof p !== "string" || p.length > 256)
        throw fail("Invalid credentials", 401);
      const [u] = await query(
        "SELECT * FROM v3_users WHERE username=? AND active=1",
        [username],
      );
      if (!u || !(await verify(p, u.password_hash)))
        throw fail("Invalid credentials", 401);
      const token = crypto.randomBytes(32).toString("hex");
      await query("DELETE FROM v3_sessions WHERE expires_at<=NOW()");
      await query(
        "INSERT INTO v3_sessions VALUES (?,?,DATE_ADD(NOW(),INTERVAL 8 HOUR))",
        [hashToken(token), u.id],
      );
      res.json({
        token,
        user: { id: u.id, username: u.username, role: u.role },
      });
    }),
  );
  app.post(
    "/api/admin/logout",
    authenticate,
    wrap(async (req, res) => {
      await query("DELETE FROM v3_sessions WHERE token_hash=?", [
        hashToken(req.token),
      ]);
      res.json({ ok: true });
    }),
  );
  app.get("/api/v3/me", authenticate, (req, res) => res.json(req.user));
  app.get(
    "/api/v3/users",
    authenticate,
    managers,
    wrap(async (req, res) =>
      res.json(
        await query(
          "SELECT id,username,role,active FROM v3_users ORDER BY username",
        ),
      ),
    ),
  );
  app.post(
    "/api/v3/users",
    authenticate,
    admin,
    wrap(async (req, res) => {
      const { username, password, role } = req.body || {};
      if (
        !/^[a-zA-Z0-9_.-]{3,80}$/.test(username || "") ||
        typeof password !== "string" ||
        password.length < 16 ||
        password.length > 256 ||
        !roles.includes(role)
      )
        throw fail("Invalid account fields");
      await query(
        "INSERT INTO v3_users(username,password_hash,role) VALUES (?,?,?)",
        [username, await passwordHash(password), role],
      );
      await audit(req.user.id, "Created user " + username);
      res.json({ ok: true });
    }),
  );
  app.patch(
    "/api/v3/users/:id",
    authenticate,
    admin,
    wrap(async (req, res) => {
      if (Number(req.params.id) === req.user.id)
        throw fail("Cannot disable own account");
      if (typeof req.body.active !== "boolean")
        throw fail("Invalid active flag");
      await query(
        "UPDATE v3_users SET active=? WHERE id=? AND username<>'admin'",
        [req.body.active, req.params.id],
      );
      await query("DELETE FROM v3_sessions WHERE user_id=?", [req.params.id]);
      await audit(req.user.id, "Updated user " + req.params.id);
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/v3/leads",
    authenticate,
    staff,
    wrap(async (req, res) => {
      await sync();
      res.json(
        await query(
          "SELECT l.*,e.name,e.email,e.company,e.subject,e.message,e.items,u.username owner FROM v3_leads l JOIN enquiries e ON e.id=l.enquiry_id LEFT JOIN v3_users u ON u.id=l.owner_id WHERE 1=1" +
            scope(req.user) +
            " ORDER BY l.id DESC",
          [...args(req.user)],
        ),
      );
    }),
  );
  app.patch(
    "/api/v3/leads/:id",
    authenticate,
    staff,
    wrap(async (req, res) => {
      const l = await lead(req, req.params.id),
        { stage, followup, owner_id } = req.body;
      if (!stages.includes(stage)) throw fail("Invalid stage");
      if (followup && !/^\d{4}-\d{2}-\d{2}$/.test(followup))
        throw fail("Invalid follow-up date");
      let owner = l.owner_id;
      if (owner_id !== undefined && req.user.role !== "sales") {
        owner = owner_id || null;
        if (owner) {
          const [u] = await query(
            "SELECT id FROM v3_users WHERE id=? AND active=1 AND role IN ('admin','manager','sales')",
            [owner],
          );
          if (!u) throw fail("Invalid owner");
        }
      }
      await query(
        "UPDATE v3_leads SET stage=?,followup=?,owner_id=? WHERE id=?",
        [stage, followup || null, owner, l.id],
      );
      await audit(req.user.id, "Updated lead " + l.id);
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/v3/leads/:id/activities",
    authenticate,
    staff,
    wrap(async (req, res) => {
      await lead(req, req.params.id);
      res.json(
        await query(
          "SELECT a.*,u.username FROM v3_activities a JOIN v3_users u ON u.id=a.user_id WHERE lead_id=? ORDER BY id DESC",
          [req.params.id],
        ),
      );
    }),
  );
  app.post(
    "/api/v3/leads/:id/activities",
    authenticate,
    staff,
    wrap(async (req, res) => {
      await lead(req, req.params.id);
      const note = clean(req.body.note, 4000);
      if (!note) throw fail("Note required");
      await query(
        "INSERT INTO v3_activities(lead_id,user_id,note) VALUES (?,?,?)",
        [req.params.id, req.user.id, note],
      );
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/v3/quotes",
    authenticate,
    staff,
    wrap(async (req, res) =>
      res.json(
        await query(
          "SELECT q.* FROM v3_quotes q JOIN v3_leads l ON l.id=q.lead_id WHERE q.deleted_at IS NULL" +
            scope(req.user) +
            " ORDER BY q.id DESC",
          args(req.user),
        ),
      ),
    ),
  );
  app.post(
    "/api/v3/quotes",
    authenticate,
    staff,
    wrap(async (req, res) => {
      const l = await lead(req, req.body.lead_id),
        { items, discount = 0, gst = 0, valid_until } = req.body;
      if (
        !Array.isArray(items) ||
        !items.length ||
        items.length > 50 ||
        !Number.isFinite(discount) ||
        discount < 0 ||
        discount > 100 ||
        !Number.isFinite(gst) ||
        gst < 0 ||
        gst > 100 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(valid_until || "")
      )
        throw fail("Invalid quotation");
      const products = await query("SELECT id,name FROM products");
      const byId = new Map(products.map(p=>[Number(p.id),p]));
      const lines = items.map((i) => {
        if (!i || typeof i !== "object") throw fail("Invalid item");
        const linkedId = i.product_id == null || i.product_id === "" ? null : Number(i.product_id);
        const linked = linkedId === null ? null : byId.get(linkedId);
        if (linkedId !== null && (!Number.isSafeInteger(linkedId) || !linked)) throw fail("Invalid catalogue product");
        const name = clean(linked ? linked.name : i.name, 200),
          qty = Number(i.qty),
          price = Math.round(Number(i.price) * 100);
        if (
          !name ||
          !Number.isInteger(qty) ||
          qty < 1 ||
          qty > 10000 ||
          !Number.isSafeInteger(price) ||
          price < 0 ||
          price > 100000000
        )
          throw fail("Invalid item");
        return { name, qty, price, ...(linked ? {product_id: linked.id} : {}) };
      });
      const subtotal = lines.reduce((s, i) => s + i.qty * i.price, 0),
        d = Math.round((subtotal * discount) / 100),
        tax = Math.round(((subtotal - d) * gst) / 100);
      const r = await query(
        "INSERT INTO v3_quotes(lead_id,customer,items,subtotal,discount,tax,total,valid_until) VALUES (?,?,?,?,?,?,?,?)",
        [
          l.id,
          JSON.stringify({ name: l.name, email: l.email, company: l.company }),
          JSON.stringify(lines),
          subtotal,
          d,
          tax,
          subtotal - d + tax,
          valid_until,
        ],
      );
      await audit(req.user.id, "Created quotation " + r.insertId);
      res.status(201).json({ id: r.insertId });
    }),
  );
  app.get(
    "/api/v3/quotes/:id/pdf",
    authenticate,
    staff,
    wrap(async (req, res) => {
      const q = await quote(req, req.params.id);
      res
        .type("application/pdf")
        .attachment("RE-" + q.id + ".pdf")
        .send(pdf(q));
    }),
  );
  app.post(
    "/api/v3/quotes/:id/email",
    authenticate,
    staff,
    rateLimit({ windowMs: 60000, limit: 5 }),
    wrap(async (req, res) => {
      const q = await quote(req, req.params.id),
        customer = json(q.customer);
      if (!emailService.configured()) throw fail("Email not configured", 503);
      await emailService.sendMail({
        to: customer.email,
        subject: "Reliance Electronics quotation RE-" + q.id,
        text: "Please find your requested quotation attached.",
        attachments: [{ filename: "RE-" + q.id + ".pdf", content: pdf(q) }],
      });
      await query(
        "UPDATE v3_quotes SET status='Sent' WHERE id=? AND status='Draft' AND deleted_at IS NULL",
        [q.id],
      );
      await audit(req.user.id, "Emailed quotation " + q.id);
      res.json({ ok: true });
    }),
  );
  app.patch(
    "/api/v3/quotes/:id",
    authenticate,
    staff,
    wrap(async (req, res) => {
      const q = await quote(req, req.params.id);
      if (
        !["Draft", "Sent", "Accepted", "Rejected", "Expired"].includes(
          req.body.status,
        )
      )
        throw fail("Invalid status");
      await query("UPDATE v3_quotes SET status=? WHERE id=? AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM v4_orders WHERE quote_id=v3_quotes.id)", [
        req.body.status,
        q.id,
      ]);
      await audit(req.user.id, "Updated quotation " + q.id);
      res.json({ ok: true });
    }),
  );

  /* ==========================================
     DELETE QUOTATION - ADMIN ONLY
  ========================================== */

  app.delete(
    "/api/v3/quotes/:id",
    authenticate,
    admin,
    wrap(async (req, res) => {
      const id = Number(req.params.id);

      if (!Number.isSafeInteger(id) || id <= 0) {
        throw fail("Invalid quotation ID", 400);
      }

      const connection = await db.getConnection();

      try {
        await connection.beginTransaction();

        const [result] = await connection.execute(
          `UPDATE v3_quotes
           SET deleted_at = CURRENT_TIMESTAMP
           WHERE id = ?
           AND deleted_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM v4_orders WHERE quote_id = v3_quotes.id)`,
          [id]
        );

        if (!result.affectedRows) {
          throw fail(
            "Quotation not found or already deleted",
            404
          );
        }

        await connection.execute(
          "INSERT INTO v3_audit(user_id,action) VALUES (?,?)",
          [req.user.id, "Deleted quotation RE-" + id]
        );

        await connection.commit();

        res.json({
          ok: true,
          success: true,
          message: "Quotation deleted successfully"
        });
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    })
  );

  app.get(
    "/api/v3/analytics",
    authenticate,
    wrap(async (req, res) => {
      await sync();
      const u = req.user,
        a = args(u),
        s = scope(u);
      const pipeline = await query(
        "SELECT stage,COUNT(*) count FROM v3_leads l WHERE 1=1" +
          s +
          " GROUP BY stage",
        a,
      );
      const monthly = await query(
        "SELECT DATE_FORMAT(e.created_at,'%Y-%m') month,COUNT(*) count FROM enquiries e JOIN v3_leads l ON l.enquiry_id=e.id WHERE e.created_at>=DATE_SUB(NOW(),INTERVAL 12 MONTH)" +
          s +
          " GROUP BY month ORDER BY month",
        a,
      );
      const [totals] = await query(
        "SELECT COUNT(*) count,COALESCE(SUM(q.total),0) value,COALESCE(SUM(q.status='Accepted'),0) accepted FROM v3_quotes q JOIN v3_leads l ON l.id=q.lead_id WHERE q.deleted_at IS NULL" +
          s,
        a,
      );
      res.json({ pipeline, monthly, totals });
    }),
  );
  const backupDir = process.env.BACKUP_DIR;
  let timer;
  async function backup() {
    if (!backupDir || !path.isAbsolute(backupDir))
      throw fail("Configure absolute persistent BACKUP_DIR", 503);
    const c = await db.getConnection();
    let locked = false;
    try {
      const [[r]] = await c.query(
        "SELECT GET_LOCK('reliance_v3_backup',0) acquired",
      );
      if (!r.acquired) throw fail("Backup already running", 409);
      locked = true;
      await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
      await c.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");
      const data = {
        version: 1,
        created_at: new Date().toISOString(),
        tables: {},
      };
      for (const t of tables) {
        const [rows] = await c.query({
          sql: "SELECT * FROM `" + t + "`",
          dateStrings: true,
        });
        data.tables[t] = rows;
      }
      await c.commit();
      await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
      const filename =
        "reliance-" +
        Date.now() +
        "-" +
        crypto.randomBytes(4).toString("hex") +
        ".json";
      await fs.writeFile(
        path.join(backupDir, filename + ".tmp"),
        JSON.stringify(data),
        { mode: 0o600, flag: "wx" },
      );
      await fs.rename(
        path.join(backupDir, filename + ".tmp"),
        path.join(backupDir, filename),
      );
      await c.execute(
        "INSERT INTO v3_backups(filename,status) VALUES (?,'Complete')",
        [filename],
      );
      const days = Number(process.env.BACKUP_RETENTION_DAYS || 30);
      if (Number.isInteger(days) && days >= 1) {
        const [old] = await c.execute(
          "SELECT id,filename FROM v3_backups WHERE status='Complete' AND created_at < DATE_SUB(NOW(), INTERVAL ? DAY)",
          [days],
        );
        for (const r of old) {
          if (/^reliance-\d+-[a-f0-9]+\.json$/.test(r.filename)) {
            await fs.unlink(path.join(backupDir, r.filename)).catch((e) => {
              if (e.code !== "ENOENT") throw e;
            });
            await c.execute(
              "UPDATE v3_backups SET status='Expired' WHERE id=?",
              [r.id],
            );
          }
        }
      }
      return filename;
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      if (locked) await c.query("SELECT RELEASE_LOCK('reliance_v3_backup')");
      c.release();
    }
  }
  app.get(
    "/api/v3/backups",
    authenticate,
    admin,
    wrap(async (req, res) =>
      res.json(
        await query("SELECT * FROM v3_backups ORDER BY id DESC LIMIT 100"),
      ),
    ),
  );
  app.post(
    "/api/v3/backups",
    authenticate,
    admin,
    wrap(async (req, res) => {
      const filename = await backup();
      await audit(req.user.id, "Created backup");
      res.json({ filename });
    }),
  );
  app.get(
    "/api/v3/backups/:id",
    authenticate,
    admin,
    wrap(async (req, res) => {
      const [r] = await query(
        "SELECT filename FROM v3_backups WHERE id=? AND status='Complete'",
        [req.params.id],
      );
      if (
        !backupDir ||
        !r ||
        !/^reliance-\d+-[a-f0-9]+\.json$/.test(r.filename)
      )
        throw fail("Backup unavailable", 404);
      res.download(path.join(backupDir, r.filename));
    }),
  );
  app.get(
    "/api/v3/audit",
    authenticate,
    admin,
    wrap(async (req, res) =>
      res.json(
        await query("SELECT * FROM v3_audit ORDER BY id DESC LIMIT 200"),
      ),
    ),
  );
  return {
    pdf,
    auth: authenticate,
    managers,
    async init(initCustomer) {
      for (const sql of schema) await db.query(sql);

      // Quotation soft deletion migration.

      const columns = await query(`
        SELECT COLUMN_NAME
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'v3_quotes'
          AND COLUMN_NAME = 'deleted_at'
      `);

      if (!columns.length) {
        try {
          await db.query(`
            ALTER TABLE v3_quotes
            ADD COLUMN deleted_at
            TIMESTAMP NULL DEFAULT NULL
          `);

          console.log(
            "[DATABASE] Quotation soft deletion enabled"
          );
        } catch (error) {
          if (error.code !== "ER_DUP_FIELDNAME") {
            throw error;
          }
        }
      }

      const [u] = await query("SELECT id FROM v3_users WHERE username='admin'");
      if (!u)
        await query(
          "INSERT IGNORE INTO v3_users(username,password_hash,role) VALUES ('admin',?,'admin')",
          [await passwordHash(secret)],
        );
      await sync();
      if (initCustomer) await initCustomer();
      if (backupDir && process.env.BACKUP_ENABLED === "true") {
        const tick = async () => {
          try {
            const [r] = await query(
              "SELECT MAX(created_at) last FROM v3_backups WHERE status='Complete'",
            );
            if (!r.last || Date.now() - new Date(r.last).getTime() >= 86400000)
              await backup();
          } catch (e) {
            console.error("[BACKUP]", e.code || e.message);
          }
        };
        timer = setInterval(tick, 3600000);
        timer.unref();
        void tick();
      }
    },
    stop() {
      clearInterval(timer);
    },
  };
};
