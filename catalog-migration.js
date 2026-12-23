"use strict";

const seed = require("./seed.json");
const MIGRATION_ID = "v4.5-catalog-specifications";
const PORTABLE = "portable-door-frame-metal-detector-sm-2512";
const DOOR_FRAME = "door-frame-metal-detectors";
const models = seed.filter(item => item.specifications?.model);

async function ensureCatalogMigrationTable(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS reliance_catalog_migrations (
      migration_id VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);
}

function mergeSpecifications(previous, imported) {
  const value = typeof previous === "string" ? JSON.parse(previous) : previous;
  if (value != null && (typeof value !== "object" || Array.isArray(value))) {
    throw new Error("Existing product specifications must be a JSON object");
  }
  return { ...value, ...imported };
}

// Once per database, even when several app instances start concurrently.
// All product writes and the marker commit together; no other tables are changed.
async function applyCatalogMigration(db, serializeProduct) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [claim] = await connection.execute(
      "INSERT IGNORE INTO reliance_catalog_migrations (migration_id) VALUES (?)",
      [MIGRATION_ID]
    );
    if (!claim.affectedRows) {
      await connection.rollback();
      return { alreadyApplied: true, updated: 0, added: 0, missing: [] };
    }

    let updated = 0, added = 0;
    const missing = [];
    const existing = new Map();
    for (const item of models) {
      const [rows] = await connection.execute(
        "SELECT id, specifications FROM products WHERE slug = ? FOR UPDATE",
        [item.slug]
      );
      if (rows.length) existing.set(item.slug, rows[0]);
    }
    for (const item of models) {
      const row = existing.get(item.slug);
      if (row) {
        const specs = mergeSpecifications(row.specifications, item.specifications);
        await connection.execute(
          "UPDATE products SET specifications = ? WHERE id = ?",
          [JSON.stringify(specs), row.id]
        );
        updated++;
      } else if (item.slug === PORTABLE && existing.has(DOOR_FRAME)) {
        // The original door-frame product is retained at its existing slug/id.
        await connection.execute(
          `INSERT INTO products (slug, name, category, short, description,
             features, image, specifications) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          serializeProduct(item)
        );
        added++;
      } else {
        missing.push(item.slug);
      }
    }
    if (!updated && !added) {
      // Empty staging databases must be restorable before the migration is applied.
      await connection.rollback();
      return { deferred: true, updated: 0, added: 0, missing };
    }

    await connection.commit();
    return { updated, added, missing };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Apply the country label independently, including databases that already completed V4.5.
async function applyManufactureCountryMigration(db) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [claim] = await connection.execute(
      "INSERT IGNORE INTO reliance_catalog_migrations (migration_id) VALUES (?)",
      ["v4.5.2-manufacture-country-india"]
    );
    if (!claim.affectedRows) {
      await connection.rollback();
      return { alreadyApplied: true, matched: 0, missing: [] };
    }

    let matched = 0;
    const missing = [];
    for (const item of seed) {
      const [rows] = await connection.execute(
        "SELECT id, specifications FROM products WHERE slug = ? FOR UPDATE",
        [item.slug]
      );
      if (!rows.length) {
        missing.push(item.slug);
        continue;
      }
      const specs = mergeSpecifications(rows[0].specifications, {
        manufacture_country: item.specifications.manufacture_country
      });
      await connection.execute(
        "UPDATE products SET specifications = ? WHERE id = ?",
        [JSON.stringify(specs), rows[0].id]
      );
      matched++;
    }
    if (!matched) {
      await connection.rollback();
      return { deferred: true, matched: 0, missing };
    }

    await connection.commit();
    return { matched, missing };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// Replace the original shared catalogue image for the portable model only.
async function updatePortableProductImage(db) {
  const portableImage = seed.find(item => item.slug === PORTABLE).image;
  const [result] = await db.execute(
    "UPDATE products SET image = ? WHERE slug = ? AND image = ?",
    [portableImage, PORTABLE, "/catalog/door-frame-metal-detector.png"]
  );
  return result.affectedRows;
}

module.exports = { ensureCatalogMigrationTable, applyCatalogMigration, applyManufactureCountryMigration, mergeSpecifications, updatePortableProductImage };
