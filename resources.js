const express = require("express");
const pdf = require("./product-pdf");
const workbook = require("./workbook");
const backupTables = ["v56_documents"];
const schema = `CREATE TABLE IF NOT EXISTS v56_documents(
 product_id INT NOT NULL, kind VARCHAR(16) NOT NULL, content_base64 MEDIUMTEXT NOT NULL,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 PRIMARY KEY(product_id,kind),FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE)`;
function check(ok, msg, status = 400) {
  if (!ok) throw Object.assign(Error(msg), { status });
}
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch(next);
const kinds = ["brochure", "datasheet", "manual"];
function mount(app, db, business, catalog) {
  const staff = [business.auth, business.managers];
  const binary = express.raw({
    type: "application/octet-stream",
    limit: "4mb",
  });
  async function tx(fn) {
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const result = await fn(c);
      await c.commit();
      return result;
    } catch (e) {
      await c.rollback();
      throw e;
    } finally {
      c.release();
    }
  }
  function identity(req) {
    const { id, kind } = req.params;
    check(
      /^[1-9]\d{0,9}$/.test(id) && kinds.includes(kind),
      "Unknown document",
      404,
    );
    return [Number(id), kind];
  }
  app.get(
    "/api/products/:id/documents/:kind",
    wrap(async (req, res) => {
      const [id, kind] = identity(req);
      const p = (await catalog()).find((p) => p.id === id);
      check(p, "Product not found", 404);
      const [[doc]] = await db.execute(
        "SELECT content_base64 FROM v56_documents WHERE product_id=? AND kind=?",
        [id, kind],
      );
      check(doc || kind !== "manual", "No manual has been supplied", 404);
      const bytes = doc
        ? Buffer.from(doc.content_base64, "base64")
        : await pdf(p, kind);
      res
        .set({
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
          "Content-Security-Policy": "sandbox",
        })
        .attachment(p.slug + "-" + kind + ".pdf")
        .type("application/pdf")
        .send(bytes);
    }),
  );
  app.get(
    "/api/v56/documents",
    ...staff,
    wrap(async (req, res) => {
      res.json(await catalog());
    }),
  );
  for (const method of ["put", "delete"])
    app[method](
      "/api/v56/documents/:id/:kind",
      ...staff,
      binary,
      wrap(async (req, res) => {
        const [id, kind] = identity(req);
        const upload = method === "put";
        if (upload)
          check(
            Buffer.isBuffer(req.body) &&
              req.body.subarray(0, 5).toString() === "%PDF-" &&
              req.body.subarray(-1024).includes("%%EOF"),
            "Select a PDF up to 4 MB",
          );
        await tx(async (c) => {
          const [[p]] = await c.execute(
            "SELECT id FROM products WHERE id=? FOR UPDATE",
            [id],
          );
          check(p, "Product not found", 404);
          if (upload) {
            const content = req.body.toString("base64");
            await c.execute(
              "INSERT INTO v56_documents(product_id,kind,content_base64) VALUES (?,?,?) ON DUPLICATE KEY UPDATE content_base64=VALUES(content_base64)",
              [id, kind, content],
            );
          } else
            await c.execute(
              "DELETE FROM v56_documents WHERE product_id=? AND kind=?",
              [id, kind],
            );
          await c.execute("INSERT INTO v3_audit(user_id,action) VALUES (?,?)", [
            req.user.id,
            (upload ? "Published " : "Removed ") + kind + " for product #" + id,
          ]);
        });
        res.json({ ok: true });
      }),
    );
  app.get(
    "/api/v56/workbook",
    ...staff,
    wrap(async (req, res) => {
      const { data } = await tx((c) => workbook.load(c));
      check(
        Object.values(data).every((rows) => rows.length <= 5000),
        "This export exceeds 5,000 rows per sheet.",
      );
      const bytes = await workbook.exportBook(data);
      res
        .set("Cache-Control", "private, no-store")
        .attachment("Reliance-Electronics.xlsx")
        .send(Buffer.from(bytes));
    }),
  );
  app.post(
    "/api/v56/workbook/:action",
    ...staff,
    binary,
    wrap(async (req, res) => {
      const { action } = req.params;
      check(
        ["preview", "apply"].includes(action) && Buffer.isBuffer(req.body),
        "Select an Excel workbook",
      );
      const input = await workbook.readBook(req.body);
      const result = await tx(async (c) => {
        const { products, data } = await workbook.load(c, action === "apply");
        const updates = workbook.changes(data, input),
          revision = workbook.digest(updates);
        if (action === "apply") {
          check(
            updates.length && revision === req.get("x-preview"),
            "Preview the current workbook before applying changes",
            409,
          );
          await workbook.apply(c, products, updates, req.user.id);
          return { count: updates.length };
        }
        return { revision, updates: updates.map(({ row, ...rest }) => rest) };
      });
      res.set("Cache-Control", "private, no-store").json(result);
    }),
  );
  return { init: () => db.query(schema) };
}
module.exports = Object.assign(mount, { backupTables });
