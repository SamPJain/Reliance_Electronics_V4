const { test } = require("node:test");
const assert = require("node:assert/strict");
const { applyCatalogMigration, applyManufactureCountryMigration, mergeSpecifications, updatePortableProductImage } = require("../catalog-migration");
const seed = require("../seed.json");
const { fields } = require("../specifications.json");
const modelItems = seed.filter(p => p.specifications?.model);
const portableSlug = "portable-door-frame-metal-detector-sm-2512";

function mockDb(initial, failUpdate = false) {
  const state = { rows: structuredClone(initial), markers: [], nextId: 100 };
  let tx;
  return {
    state,
    async getConnection() {
      return {
        async beginTransaction() { tx = structuredClone(state); },
        async execute(sql, params) {
          if (sql.startsWith("INSERT IGNORE INTO reliance_catalog_migrations")) {
            if (tx.markers.includes(params[0])) return [{ affectedRows: 0 }];
            tx.markers.push(params[0]);
            return [{ affectedRows: 1 }];
          }
          if (sql.startsWith("SELECT id, specifications")) {
            return [tx.rows.filter(p => p.slug === params[0])];
          }
          if (sql.startsWith("UPDATE products")) {
            if (failUpdate) throw new Error("simulated update failure");
            const row = tx.rows.find(p => p.id === params[1]);
            row.specifications = JSON.parse(params[0]);
            return [{ affectedRows: 1 }];
          }
          if (sql.startsWith("INSERT INTO products")) {
            const [slug, name, category, short, description, features, image, specs] = params;
            tx.rows.push({ id: tx.nextId++, slug, name, category, short, description,
              features: JSON.parse(features), image, specifications: JSON.parse(specs) });
            return [{ affectedRows: 1 }];
          }
          throw new Error("Unexpected SQL: " + sql);
        },
        async commit() { Object.assign(state, tx); tx = undefined; },
        async rollback() { tx = undefined; },
        release() {},
      };
    },
  };
}
function serialize(p) {
  return [p.slug, p.name, p.category, p.short, p.description, JSON.stringify(p.features),
    p.image, JSON.stringify(p.specifications)];
}
function previousProducts() {
  return seed.filter(p => p.slug !== portableSlug).map((p, i) => ({
    id: i+1, slug: p.slug, name: p.name,
    specifications: p.slug === "hand-held-metal-detectors" ?
      JSON.stringify({ weight_kg: "wrong", warranty_months: "12" }) : null,
    description: "Existing description",
  }));
}

test("all imported model values have valid editable field keys and string values", () => {
  assert.equal(fields.length, 47);
  assert.equal(new Set(fields.map(f => f.key)).size, fields.length);
  assert.equal(modelItems.length, 4);
  assert.equal(modelItems.reduce((n,p) => n + Object.keys(p.specifications).length,0),110);
  for (const p of modelItems) {
    for (const [k,v] of Object.entries(p.specifications)) {
      assert.ok(fields.some(f => f.key === k), k);
      assert.equal(typeof v, "string");
      assert.ok(v.length > 0 && v.length <= 300);
      assert.notEqual(v, "Not specified");
      assert.notEqual(v, "PDF not supplied");
    }
  }
  assert.equal(seed.find(p => p.slug === "door-frame-metal-detectors").specifications.model, "RE-MP-VIII+");
  assert.equal(seed.find(p => p.slug === portableSlug).specifications.model, "SM-2512");
  assert.equal(seed.find(p => p.slug === "door-frame-metal-detectors").specifications.floor_space, undefined);
});

test("updates three original products in place and creates only the portable model", async () => {
  const db = mockDb(previousProducts());
  const result = await applyCatalogMigration(db, serialize);
  assert.deepEqual(result, { updated: 3, added: 1, missing: [] });
  assert.equal(db.state.rows.length,7);
  const hand = db.state.rows.find(p => p.slug === "hand-held-metal-detectors");
  assert.equal(hand.id,1);
  assert.equal(hand.name,"Hand Held Metal Detectors");
  assert.equal(hand.description,"Existing description");
  assert.equal(hand.specifications.weight_kg,"0.35 (approx.)");
  assert.equal(hand.specifications.warranty_months,"12");
  assert.equal(db.state.rows.find(p => p.slug === "letter-bomb-detectors").specifications,null);
  assert.equal(db.state.rows.find(p => p.slug === portableSlug).specifications.model,"SM-2512");
  hand.specifications.weight_kg = "updated later by admin";
  const again = await applyCatalogMigration(db, serialize);
  assert.equal(again.alreadyApplied,true);
  assert.equal(hand.specifications.weight_kg,"updated later by admin");
  assert.equal(db.state.rows.length,7);
});

test("fresh seeded database applies without duplicate products", async () => {
  const db = mockDb(seed.map((p,i)=>({...p,id:i+1})));
  const result = await applyCatalogMigration(db, serialize);
  assert.deepEqual(result,{updated:4,added:0,missing:[]});
  assert.equal(db.state.rows.length,7);
});

test("empty database defers migration, leaving marker table empty", async () => {
  const db = mockDb([]);
  const result = await applyCatalogMigration(db, serialize);
  assert.equal(result.deferred,true);
  assert.equal(db.state.markers.length,0);
  assert.equal(db.state.rows.length,0);
});

test("rolls back marker and specifications on failure", async () => {
  const db = mockDb(previousProducts(),true);
  const before = structuredClone(db.state);
  await assert.rejects(applyCatalogMigration(db,serialize), /simulated update failure/);
  assert.deepEqual(db.state,before);
});

test("does not recreate deleted original products", async () => {
  const db = mockDb(previousProducts().filter(p=>p.slug!=="door-frame-metal-detectors"));
  const result = await applyCatalogMigration(db,serialize);
  assert.equal(result.updated,2);
  assert.equal(result.added,0);
  assert.ok(result.missing.includes("door-frame-metal-detectors"));
  assert.ok(!db.state.rows.some(p=>p.slug===portableSlug));
});

test("accepts both driver JSON representations and retains unspecified keys", () => {
  assert.deepEqual(mergeSpecifications('{"warranty_months":"12","model":"old"}',{model:"RE-2010"}),
    {warranty_months:"12",model:"RE-2010"});
  assert.deepEqual(mergeSpecifications({height_mm:"old"},{height_mm:"2000"}),{height_mm:"2000"});
  assert.throws(()=>mergeSpecifications("[]",{model:"new"}));
});

test("every seed product has country of manufacture India", () => {
  assert.equal(seed.length, 7);
  for (const item of seed) assert.equal(item.specifications.manufacture_country, "India");
});

test("country migration upgrades a database already marked V4.5 without changing other data", async () => {
  const db = mockDb(seed.map((item, i) => ({
    id: i+1, slug: item.slug, name: item.name, description: item.description,
    specifications: { warranty_months: "24", manufacture_country: "India (catalogue statement)" }
  })));
  db.state.markers.push("v4.5-catalog-specifications");
  db.state.rows.push({id: 20, slug: "custom-product", specifications: {manufacture_country:"Other"}});
  const before = structuredClone(db.state.rows);
  const result = await applyManufactureCountryMigration(db);
  assert.deepEqual(result, {matched:7, missing:[]});
  assert.deepEqual(db.state.rows, before.map(p => p.slug === "custom-product" ? p :
    {...p, specifications:{...p.specifications, manufacture_country:"India"}}));
  assert.equal(db.state.markers.length,2);
  db.state.rows[0].specifications.manufacture_country = "Edited by admin";
  assert.equal((await applyManufactureCountryMigration(db)).alreadyApplied,true);
  assert.equal(db.state.rows[0].specifications.manufacture_country,"Edited by admin");
});

test("country migration skips deleted products and rolls back on failure or empty catalogue", async () => {
  const db = mockDb(previousProducts());
  const result = await applyManufactureCountryMigration(db);
  assert.equal(result.matched,6);
  assert.deepEqual(result.missing,[portableSlug]);
  assert.equal(db.state.rows.length,6);
  const failed = mockDb(previousProducts(),true);
  const before = structuredClone(failed.state);
  await assert.rejects(applyManufactureCountryMigration(failed), /simulated update failure/);
  assert.deepEqual(failed.state,before);
  const empty = mockDb([]);
  assert.equal((await applyManufactureCountryMigration(empty)).deferred,true);
  assert.equal(empty.state.markers.length,0);
});

test("portable detector uses its own image and only existing shared image is replaced", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const oldImage = "/catalog/door-frame-metal-detector.png";
  const portableImage = "/catalog/portable-door-frame-metal-detector.png";
  assert.equal(seed.find(p => p.slug === portableSlug).image, portableImage);
  assert.equal(seed.find(p => p.slug === "door-frame-metal-detectors").image, oldImage);
  assert.ok(fs.existsSync(path.join(__dirname, "../public", portableImage)));
  const rows = [
    { slug: portableSlug, image: oldImage },
    { slug: "door-frame-metal-detectors", image: oldImage }
  ];
  const db = {
    async execute(sql, params) {
      assert.equal(sql, "UPDATE products SET image = ? WHERE slug = ? AND image = ?");
      const [image, slug, previous] = params;
      let affectedRows = 0;
      for (const row of rows) {
        if (row.slug === slug && row.image === previous) {
          row.image = image;
          affectedRows++;
        }
      }
      return [{ affectedRows }];
    }
  };
  assert.equal(await updatePortableProductImage(db), 1);
  assert.equal(rows[0].image, portableImage);
  assert.equal(rows[1].image, oldImage);
  assert.equal(await updatePortableProductImage(db), 0);
  rows[0].image = "/catalog/custom-image.png";
  assert.equal(await updatePortableProductImage(db), 0);
  assert.equal(rows[0].image, "/catalog/custom-image.png");
});
