const { test } = require("node:test");
const assert = require("node:assert/strict");
const { orderCatalog } = require("../catalog-order");
const seed = require("../seed.json");
const slugs = [
  "hand-held-metal-detectors",
  "door-frame-metal-detectors",
  "portable-door-frame-metal-detector-sm-2512",
  "deep-search-metal-detectors",
  "under-vehicle-search-mirrors",
  "letter-bomb-detectors",
  "security-inspection-systems"
];

test("existing database order puts the portable model third without modifying IDs or input", () => {
  const rows = seed.map((product,i) => ({ ...product, id: i+1 }));
  const original = structuredClone(rows);
  const ordered = orderCatalog(rows);
  assert.deepEqual(ordered.map(p=>p.slug),slugs);
  assert.deepEqual(rows,original);
  assert.equal(ordered[2].id,rows.find(p=>p.slug===slugs[2]).id);
  assert.equal(ordered[2].specifications.model,"SM-2512");
});

test("unknown products follow the featured models in their original relative order", () => {
  const rows = ["custom-a",slugs[2],slugs[0],"custom-b",slugs[1]].map((slug,id)=>({slug,id}));
  assert.deepEqual(orderCatalog(rows).map(p=>p.slug),[...slugs.slice(0,3),"custom-a","custom-b"]);
});

test("missing products do not generate placeholders, and empty catalogue remains empty", () => {
  assert.deepEqual(orderCatalog([{slug:slugs[3]},{slug:slugs[0]}]).map(p=>p.slug),[slugs[0],slugs[3]]);
  assert.deepEqual(orderCatalog([]),[]);
});
