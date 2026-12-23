const test = require("node:test");
const assert = require("node:assert/strict");
const products = require("../seed.json");
const search = import("../src/catalog-search.mjs");
test("model punctuation and category", async () => {
  const {searchProducts} = await search;
  const matches = searchProducts(products,"sm2512","");
  assert.ok(matches.some(p => p.slug === "portable-door-frame-metal-detector-sm-2512"));
  assert.deepEqual(searchProducts(products,"sm2512","missing"),[]);
});
test("multiple keywords and reset", async () => {
  const {searchProducts} = await search;
  assert.ok(searchProducts(products,"HELD metal","Metal Detection").length);
  assert.deepEqual(searchProducts(products,"",""),products);
});
test("sorting preserves source order", async () => {
  const {searchProducts} = await search;
  const items = Object.freeze([{name:"B"},{name:"A"}]);
  assert.equal(searchProducts(items,"","","asc")[0].name,"A");
  assert.equal(searchProducts(items,"","","desc")[0].name,"B");
});
