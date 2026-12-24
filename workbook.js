const Excel = require("exceljs"),
  zip = require("yauzl");
const { createHash } = require("node:crypto");
const { fields, defaults } = require("./specifications.json");
const { changeStock } = require("./commerce");
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const json = (v) => (typeof v === "string" ? JSON.parse(v) : v);
const headers = {
  Products: [
    "ID",
    "Slug",
    "Name",
    "Category",
    "Summary",
    "Description",
    "Features",
  ],
  Specifications: ["ID", "Slug", ...fields.map((f) => f.key)],
  Inventory: [
    "Warehouse ID",
    "Product ID",
    "Warehouse",
    "Product",
    "Reserved",
    "On hand",
    "Reorder level",
  ],
};
const locked = { Products: 2, Specifications: 2, Inventory: 5 };
const check = (ok, msg) => {
  if (!ok) throw Object.assign(Error(msg), { status: 400 });
};
function snapshot(products, stocks) {
  const rows = { Products: [], Specifications: [], Inventory: [] };
  for (const p of products) {
    const specs = { ...defaults[p.slug], ...json(p.specifications) };
    rows.Products.push([
      p.id,
      p.slug,
      p.name,
      p.category,
      p.short || "",
      p.description || "",
      (json(p.features) || []).join("\n"),
    ]);
    rows.Specifications.push([
      p.id,
      p.slug,
      ...fields.map((f) => String(specs[f.key] ?? "")),
    ]);
  }
  for (const s of stocks)
    rows.Inventory.push([
      s.warehouse_id,
      s.product_id,
      s.warehouse,
      s.product,
      s.reserved,
      s.on_hand,
      s.reorder_level,
    ]);
  return rows;
}
async function exportBook(data) {
  const book = new Excel.Workbook();
  for (const [name, keys] of Object.entries(headers)) {
    const ws = book.addWorksheet(name, {
      views: [{ state: "frozen", xSplit: 2, ySplit: 1 }],
    });
    ws.addRow([...keys, "Revision"]);
    for (const line of data[name]) ws.addRow([...line, digest(line)]);
    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: keys.length + 1 },
    };
    ws.columns.forEach((col, i) => {
      col.width =
        i === keys.length ? 14 : i < locked[name] ? (i === 0 ? 16 : 30) : 32;
      col.hidden = i === keys.length;
      col.eachCell((cell, j) => {
        cell.alignment = { vertical: "middle", wrapText: true };
        if (j === 1 || i < locked[name]) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: j === 1 ? "FF102437" : "FFE7EEF5" },
          };
          cell.font = {
            bold: j === 1,
            color: { argb: j === 1 ? "FFD7F75A" : "FF334B66" },
          };
        }
      });
    });
    ws.eachRow((row, n) => (row.height = n === 1 ? 36 : 52));
  }
  return book.xlsx.writeBuffer();
}
function inspect(buffer) {
  return new Promise((resolve, reject) =>
    zip.fromBuffer(buffer, { lazyEntries: true }, (err, z) => {
      if (err) return reject(err);
      let size = 0;
      z.on("error", reject)
        .on("end", resolve)
        .on("entry", (e) => {
          size += e.uncompressedSize;
          if (
            z.entryCount > 250 ||
            size > 16 * 1024 * 1024 ||
            /vbaProject|externalLinks|embeddings|\.bin$/i.test(e.fileName) ||
            e.isEncrypted()
          ) {
            z.close();
            reject(Error("Unsupported workbook"));
            return;
          }
          z.readEntry();
        });
      z.readEntry();
    }),
  );
}
async function readBook(buffer) {
  const book = new Excel.Workbook();
  try {
    await inspect(buffer);
    await book.xlsx.load(buffer);
  } catch {
    check(
      false,
      "Use an unmodified .xlsx template without macros or embedded files.",
    );
  }
  check(book.worksheets.length === 3, "Keep all three exported sheets");
  const result = {};
  for (const [name, keys] of Object.entries(headers)) {
    const ws = book.getWorksheet(name);
    check(
      ws && ws.rowCount <= 5001 && ws.columnCount === keys.length + 1,
      name + ": use the exported columns and at most 5,000 rows",
    );
    result[name] = [];
    ws.eachRow((row, index) => {
      const values = [...keys, "Revision"].map((key, i) => {
        const v = row.getCell(i + 1).value;
        check(
          v == null || typeof v === "string" || typeof v === "number",
          name + " row " + index + ": use plain text or numbers in " + key,
        );
        return v ?? "";
      });
      if (index === 1)
        check(
          JSON.stringify(values) === JSON.stringify([...keys, "Revision"]),
          name + ": headers changed",
        );
      else result[name].push({ values, index });
    });
    check(ws.getRow(1).getCell(1).value === keys[0], name + ": missing header");
  }
  return result;
}
function changes(data, input) {
  const updates = [];
  for (const name of Object.keys(headers)) {
    const key = (r) =>
      name === "Inventory" ? r[0] + ":" + r[1] : String(r[0]);
    const rows = new Map(data[name].map((r) => [key(r), r])),
      seen = new Set();
    for (const { values, index } of input[name]) {
      const row = values.slice(0, -1),
        id = key(row),
        old = rows.get(id),
        prefix = name + " row " + index + ": ";
      check(old && !seen.has(id), prefix + "unknown or duplicate record");
      seen.add(id);
      check(
        digest(old) === values.at(-1),
        prefix + "data changed. Export again.",
      );
      const diff = [];
      row.forEach((v, i) => {
        if (i < locked[name])
          check(
            String(v) === String(old[i]),
            prefix + "do not edit " + headers[name][i],
          );
        else {
          if (name === "Inventory") {
            check(
              v !== "" && /^\d+$/.test(String(v)) && Number(v) <= 1000000000,
              prefix + "use whole stock counts",
            );
            row[i] = Number(v);
          } else {
            row[i] = String(v).replace(/\r\n?/g, "\n").trim();
            if (name === "Products") {
              if (i === 2 || i === 3)
                check(row[i], prefix + "name and category are required");
              if (i === 6) {
                const lines = row[i] ? row[i].split("\n") : [];
                check(
                  lines.length <= 30 &&
                    lines.every((s) => s.length <= 300 && s.trim()),
                  prefix +
                    "use up to 30 features, one per line, max 300 characters",
                );
              } else
                check(
                  row[i].length <= [0, 0, 200, 100, 1000, 5000][i],
                  prefix + headers[name][i] + " is too long",
                );
            } else
              check(
                row[i].length <= 300,
                prefix + "specification exceeds 300 characters",
              );
          }
          if (row[i] !== old[i])
            diff.push({
              field: headers[name][i],
              before: old[i],
              after: row[i],
            });
        }
      });
      if (name === "Inventory")
        check(
          row[5] >= old[4],
          prefix + "on hand cannot fall below reserved stock",
        );
      if (diff.length)
        updates.push({
          sheet: name,
          id,
          label: name === "Inventory" ? old[2] + " / " + old[3] : old[1],
          diff,
          row,
        });
    }
  }
  return updates;
}
async function load(c, lock = false) {
  const suffix = lock ? " FOR UPDATE" : "";
  const [products] = await c.query(
    "SELECT * FROM products ORDER BY id" + suffix,
  );
  const [stocks] = await c.query(
    "SELECT s.*,w.name warehouse,p.name product FROM v5_stock s JOIN products p ON p.id=s.product_id JOIN v5_warehouses w ON w.id=s.warehouse_id ORDER BY s.warehouse_id,s.product_id" +
      suffix,
  );
  return { products, data: snapshot(products, stocks) };
}
async function apply(c, products, updates, user) {
  for (const { sheet, row: r, diff } of updates) {
    if (sheet === "Products") {
      await c.execute(
        "UPDATE products SET name=?,category=?,short=?,description=?,features=? WHERE id=?",
        [...r.slice(2, 6), JSON.stringify(r[6] ? r[6].split("\n") : []), r[0]],
      );
    } else if (sheet === "Specifications") {
      const specs =
        json(
          products.find((p) => String(p.id) === String(r[0])).specifications,
        ) || {};
      for (const d of diff) specs[d.field] = d.after;
      await c.execute("UPDATE products SET specifications=? WHERE id=?", [
        JSON.stringify(specs),
        r[0],
      ]);
    } else {
      const adjustment = diff.find((d) => d.field === "On hand");
      await changeStock(c, {
        warehouse: r[0],
        product: r[1],
        hand: adjustment ? adjustment.after - adjustment.before : 0,
        reorder: r[6],
        reason: "Excel stock count",
        user,
      });
    }
    await c.execute("INSERT INTO v3_audit(user_id,action) VALUES (?,?)", [
      user,
      (
        "Excel " +
        sheet +
        " #" +
        r[0] +
        (sheet === "Inventory" ? "/" + r[1] : "") +
        " " +
        diff.map((d) => d.field).join(", ")
      ).slice(0, 200),
    ]);
  }
}
module.exports = {
  snapshot,
  exportBook,
  readBook,
  changes,
  load,
  apply,
  digest,
};
