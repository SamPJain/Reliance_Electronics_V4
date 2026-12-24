const test = require("node:test"),
  assert = require("node:assert/strict");
const Excel = require("exceljs"),
  w = require("../workbook"),
  pdf = require("../product-pdf");
const products = require("../seed.json").map((p, i) => ({ ...p, id: i + 1 }));
const stock = {
  warehouse_id: 2,
  product_id: 1,
  warehouse: "Mumbai",
  product: products[0].name,
  reserved: 4,
  on_hand: 10,
  reorder_level: 5,
};
const data = w.snapshot(products, [stock]);
const bytes = w.exportBook(data);
async function edited(fn) {
  const book = new Excel.Workbook();
  await book.xlsx.load(await bytes);
  fn(book);
  return book.xlsx.writeBuffer();
}
test("catalogue generates PDF brochure and datasheet", async () => {
  for (const kind of ["brochure", "datasheet"]) {
    const b = await pdf(products[0], kind);
    assert.ok(b.subarray(0, 5).equals(Buffer.from("%PDF-")));
    assert.ok(b.subarray(-32).includes("%%EOF"));
  }
});
test("three-sheet Excel round trip does not create changes", async () => {
  assert.deepEqual(w.changes(data, await w.readBook(await bytes)), []);
});
test("preview shows three independent edits and preserves reserved stock", async () => {
  const book = await edited((b) => {
    b.getWorksheet("Products").getCell("C2").value = "New name";
    b.getWorksheet("Specifications").getCell("C2").value = "RE-Example";
    b.getWorksheet("Inventory").getCell("F2").value = 7;
  });
  const changes = w.changes(data, await w.readBook(book));
  assert.deepEqual(
    changes.map((c) => c.diff[0].after),
    ["New name", "RE-Example", 7],
  );
  const queries = [];
  const conn = {
    execute: async (q, p) => {
      queries.push([q, p]);
      return [[stock]];
    },
  };
  await w.apply(conn, products, changes, 12);
  assert.deepEqual(
    queries.find(([q]) => q.startsWith("UPDATE v5_stock"))[1],
    [7, 4, 5, 2, 1],
  );
  assert.equal(
    queries.filter(([q]) => q.includes("INSERT INTO v3_audit")).length,
    3,
  );
  assert.equal(
    queries.find(([q]) => q.includes("INSERT INTO v5_stock_movements"))[1][2],
    -3,
  );
});
test("inventory rejects invalid counts, stale revisions and protected edits", async () => {
  for (const [column, value] of [
    [5, 3],
    [5, -1],
    [5, 2.5],
    [5, ""],
    [4, 0],
    [0, 3],
  ]) {
    const input = await w.readBook(await bytes);
    input.Inventory[0].values[column] = value;
    assert.throws(() => w.changes(data, input));
  }
  const input = await w.readBook(await bytes);
  assert.throws(
    () => w.changes(w.snapshot(products, [{ ...stock, on_hand: 11 }]), input),
    /Export again/,
  );
  input.Products.push(input.Products[0]);
  assert.throws(() => w.changes(data, input), /duplicate/);
});
test("formulas and invalid files fail before changes", async () => {
  const editedBytes = await edited(
    (b) =>
      (b.getWorksheet("Inventory").getCell("F2").value = {
        formula: "2+5",
        result: 7,
      }),
  );
  await assert.rejects(w.readBook(editedBytes), /plain text/);
  await assert.rejects(w.readBook(Buffer.from("not a spreadsheet")), /xlsx/);
});
test("only public downloads are anonymous", () => {
  const routes = [],
    auth = () => {},
    managers = () => {};
  const app = Object.fromEntries(
    ["get", "post", "put", "delete"].map((method) => [
      method,
      (path, ...args) => routes.push({ path, args }),
    ]),
  );
  require("../resources")(app, {}, { auth, managers }, () => []);
  assert.equal(routes.length, 6);
  for (const { path, args } of routes)
    if (path.startsWith("/api/v56"))
      assert.deepEqual(args.slice(0, 2), [auth, managers]);
});
