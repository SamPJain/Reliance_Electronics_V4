require("dotenv").config({
  path: require("path").join(__dirname, ".env"),
});

const express = require("express");
const mysql = require("mysql2/promise");
const path = require("path");
const emailService = require("./email");
const { rateLimit } = require("express-rate-limit");

const { fields: specificationFields, defaults: specificationDefaults } = require("./specifications.json");
const { ensureCatalogMigrationTable, applyCatalogMigration, applyManufactureCountryMigration, updatePortableProductImage } = require("./catalog-migration");
const { orderCatalog } = require("./catalog-order");
const app = express();

app.disable("x-powered-by");

const dns = require("node:dns");
dns.setDefaultResultOrder("ipv4first");

// ==========================================
// 1. ENVIRONMENT DIAGNOSTICS
// ==========================================

console.log("========================================");
console.log("RELIANCE ELECTRONICS - STARTUP");
console.log("========================================");

console.log("Node version:", process.version);
console.log(
  "MySQL driver version:",
  require("mysql2/package.json").version
);
console.log("NODE_ENV:", process.env.NODE_ENV || "development");
console.log("Working directory:", process.cwd());
console.log("PORT:", process.env.PORT || 5001);

const requiredVariables = [
  "ADMIN_PASSWORD",
  "DB_HOST",
  "DB_USER",
  "DB_PASSWORD",
  "DB_NAME",
];

console.log("===== REQUIRED ENVIRONMENT VARIABLES =====");

requiredVariables.forEach((key) => {
  console.log(
    `${key}: ${process.env[key] ? "CONFIGURED" : "MISSING"}`
  );
});

console.log(
  "ADMIN_PASSWORD length:",
  process.env.ADMIN_PASSWORD?.length || 0
);

console.log("DB_PORT:", process.env.DB_PORT || 3306);

console.log("===== OPTIONAL ENVIRONMENT VARIABLES =====");

const optionalVariables = [
  "EMAIL_PROVIDER",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "PUBLIC_SITE_URL",
  "ENQUIRY_TO",
  "OPENAI_API_KEY",
  "OPENAI_MODEL",
  "SEED_PRODUCTS",
  "BACKUP_ENABLED",
  "BACKUP_DIR",
  "BACKUP_RETENTION_DAYS",
  "SERVICE_NOTIFICATIONS_ENABLED",
  "SERVICE_REMINDER_DAYS",
];

optionalVariables.forEach((key) => {
  console.log(
    `${key}: ${
      process.env[key] ? "CONFIGURED" : "NOT CONFIGURED"
    }`
  );
});

console.log("========================================");

// ==========================================
// 2. ENVIRONMENT VALIDATION
// ==========================================

const secret = process.env.ADMIN_PASSWORD || "";

if (!secret.trim()) {
  console.error(
    "[CONFIG ERROR] ADMIN_PASSWORD is missing from the runtime environment."
  );

  process.exit(1);
}

if (secret.length < 16) {
  console.error(
    "[CONFIG ERROR] ADMIN_PASSWORD must contain at least 16 characters."
  );

  process.exit(1);
}

console.log("[CONFIG] Admin password validated.");

const missingVariables = requiredVariables.filter(
  (key) => !process.env[key]
);

if (missingVariables.length > 0) {
  console.error(
    "[CONFIG ERROR] Missing environment variables:",
    missingVariables.join(", ")
  );

  process.exit(1);
}

const databasePort = Number(process.env.DB_PORT || 3306);

if (
  !Number.isInteger(databasePort) ||
  databasePort < 1 ||
  databasePort > 65535
) {
  console.error("[CONFIG ERROR] Invalid DB_PORT.");

  process.exit(1);
}

// ==========================================
// 3. MYSQL CONNECTION - GODADDY AIRO
// ==========================================

const dbConfig = {
  host: process.env.DB_HOST,
  port: databasePort,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  allowPublicKeyRetrieval: true,
  ssl: false,
};

const db = mysql.createPool(dbConfig);

console.log("[DATABASE] Connection pool created.");

// ==========================================
// 4. EXPRESS MIDDLEWARE
// ==========================================

app.use(express.json({ limit: "64kb", verify(req,res,buf){if(req.path==="/api/v55/webhook")req.rawPayment=buf} }));

app.use(
  "/api",
  rateLimit({
    windowMs: 60000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

const wrap = (fn) => (req, res, next) =>
  Promise.resolve()
    .then(() => fn(req, res, next))
    .catch(next);

// ==========================================
// 5. HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");

    res.status(200).json({
      status: "healthy",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "[HEALTH CHECK]",
      error.code || error.name
    );

    res.status(503).json({
      status: "unhealthy",
      database: "disconnected",
      timestamp: new Date().toISOString(),
    });
  }
});

// ==========================================
// 6. BUSINESS MODULE AND AUTHENTICATION
// ==========================================

const business = require("./business")(app, db, secret);

const commerce = require("./commerce")(app, db, business);
const customerPortal = require("./customer")(app, db, business, commerce);
const service = require("./service")(app, db, business, customerPortal);
const fieldService = require("./technician")(app, db, business, customerPortal, service);
const payments = require("./payments")(app,db,business,customerPortal);
const dealer = require("./dealer")(app,db,business,customerPortal,commerce);
const procurement = require("./procurement")(app, db, business);
const auth = business.auth;

// ==========================================
// 7. ADMIN AUDIT LOGGING
// ==========================================

app.use("/api/admin", (req, res, next) => {
  const auditedMethods = [
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
  ];

  const excludedPaths = [
    "/login",
    "/logout",
  ];

  if (
    auditedMethods.includes(req.method) &&
    !excludedPaths.includes(req.path)
  ) {
    res.on("finish", () => {
      if (res.statusCode < 300 && req.user) {
        db.execute(
          `INSERT INTO v3_audit
           (user_id, action)
           VALUES (?, ?)`,
          [
            req.user.id,
            req.method + " " + req.path,
          ]
        ).catch(() => {
          console.error("[AUDIT] Write failed");
        });
      }
    });
  }

  next();
});

// ==========================================
// 8. UTILITY FUNCTIONS
// ==========================================

const text = (value, maxLength = 500) =>
  typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";

const validId = (value) => {
  const id = Number(value);

  return Number.isSafeInteger(id) && id > 0
    ? id
    : null;
};

const catalog = async () => {
  const [rows] = await db.query(
    "SELECT * FROM products ORDER BY id"
  );

  const [docs]=await db.query("SELECT product_id,kind FROM v56_documents");
  return orderCatalog(rows).map((row) => ({
    documents:docs.filter(d=>d.product_id===row.id).map(d=>d.kind),
    ...row,
    specifications: {
      ...(specificationDefaults[row.slug] || {}),
      ...(typeof row.specifications === "string" ? JSON.parse(row.specifications) : row.specifications || {})
    },
    features:
      typeof row.features === "string"
        ? JSON.parse(row.features)
        : row.features,
  }));
};

// ==========================================
// 9. PUBLIC PRODUCTS API
const resources=require("./resources")(app,db,business,catalog);
// ==========================================

app.get(
  "/api/products",

  wrap(async (req, res) => {
    res.json(await catalog());
  })
);

// ==========================================
// 10. GET ALL ACTIVE ENQUIRIES
// ==========================================

app.get(
  "/api/admin/enquiries",

  auth,
  business.managers,

  wrap(async (req, res) => {
    const [rows] = await db.query(`
      SELECT *
      FROM enquiries
      WHERE deleted_at IS NULL
      ORDER BY id DESC
      LIMIT 500
    `);

    res.json(rows);
  })
);

// ==========================================
// 11. UPDATE ENQUIRY STATUS
// ==========================================

app.patch(
  "/api/admin/enquiries/:id",

  auth,
  business.managers,

  wrap(async (req, res) => {
    const id = validId(req.params.id);

    if (!id) {
      return res.status(400).json({
        message: "Invalid enquiry ID.",
      });
    }

    const allowedStatuses = [
      "New",
      "Contacted",
      "Quoted",
      "Closed",
    ];

    if (!allowedStatuses.includes(req.body?.status)) {
      return res.status(400).json({
        message: "Invalid status.",
      });
    }

    const [result] = await db.execute(
      `UPDATE enquiries
       SET status = ?
       WHERE id = ?
       AND deleted_at IS NULL`,

      [
        req.body.status,
        id,
      ]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        message: "Enquiry not found or already deleted.",
      });
    }

    res.json({
      ok: true,
      message: "Enquiry status updated successfully.",
    });
  })
);

// ==========================================
// 12. DELETE ENQUIRY - SOFT DELETE
// ==========================================

app.delete(
  "/api/admin/enquiries/:id",

  auth,
  business.managers,

  wrap(async (req, res) => {
    // Only administrators can delete enquiries.

    if (req.user?.role !== "admin") {
      return res.status(403).json({
        message: "Only administrators can delete enquiries.",
      });
    }

    const id = validId(req.params.id);

    if (!id) {
      return res.status(400).json({
        message: "Invalid enquiry ID.",
      });
    }

    // Soft deletion preserves associated CRM leads,
    // quotations and historical customer records.

    const [result] = await db.execute(
      `UPDATE enquiries
       SET deleted_at = CURRENT_TIMESTAMP
       WHERE id = ?
       AND deleted_at IS NULL`,

      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        message: "Enquiry not found or already deleted.",
      });
    }

    console.log(
      "[ENQUIRY] Enquiry deleted:",
      id,
      "By admin:",
      req.user.id
    );

    res.status(200).json({
      ok: true,
      success: true,
      id,
      message: "Enquiry deleted successfully.",
    });
  })
);

// ==========================================
// 13. PRODUCT VALIDATION
// ==========================================

function product(body = {}) {
  const specs = body.specifications ?? {};
  if (typeof specs !== "object" || Array.isArray(specs)) {
    throw Object.assign(new Error("Invalid specifications"), { status: 400 });
  }
  const normalized = {};
  for (const {key} of specificationFields) {
    if (!Object.prototype.hasOwnProperty.call(specs, key)) continue;
    const value = specs[key];
    if (typeof value !== "string" || value.length > 300) {
      throw Object.assign(new Error("Invalid specification: " + key), { status: 400 });
    }
    normalized[key] = value.trim();
  }

  const slug = text(body.slug, 100);
  const name = text(body.name, 200);
  const category = text(body.category, 100);
  const image = text(body.image, 500);

  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    !name ||
    !category ||
    (
      image &&
      !/^\/catalog\/[a-zA-Z0-9._-]+$/.test(image)
    )
  ) {
    throw Object.assign(
      new Error("Invalid product fields or image path"),
      { status: 400 }
    );
  }

  return [
    slug,
    name,
    category,

    text(body.short, 1000),

    text(body.description, 5000),

    JSON.stringify(
      Array.isArray(body.features)
        ? body.features
            .slice(0, 30)
            .map((item) => text(item, 300))
        : []
    ),

    image,
    body.specifications === undefined ? null : JSON.stringify(normalized),
  ];
}

// ==========================================
// 14. CREATE PRODUCT
// ==========================================

app.post(
  "/api/admin/products",

  auth,
  business.managers,

  wrap(async (req, res) => {
    await db.execute(
      `INSERT INTO products
      (
        slug,
        name,
        category,
        short,
        description,
        features,
        image,
        specifications
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,

      product(req.body)
    );

    res.json({
      ok: true,
    });
  })
);

// ==========================================
// 15. UPDATE PRODUCT
// ==========================================

app.put(
  "/api/admin/products/:id",

  auth,
  business.managers,

  wrap(async (req, res) => {
    await db.execute(
      `UPDATE products
       SET
         slug = ?,
         name = ?,
         category = ?,
         short = ?,
         description = ?,
         features = ?,
         image = ?,
         specifications = COALESCE(?, specifications)
       WHERE id = ?`,

      [
        ...product(req.body),
        req.params.id,
      ]
    );

    res.json({
      ok: true,
    });
  })
);

// ==========================================
// 16. DELETE PRODUCT
// ==========================================

app.delete(
  "/api/admin/products/:id",

  auth,
  business.managers,

  wrap(async (req, res) => {
    try {
      await db.execute("DELETE FROM products WHERE id = ?", [req.params.id]);
    } catch (error) {
      if (error.code === "ER_ROW_IS_REFERENCED_2") {
        throw Object.assign(new Error("Cannot delete a product linked to inventory, procurement or registered service equipment. Business history is protected."), { status: 409 });
      }
      throw error;
    }

    res.json({
      ok: true,
    });
  })
);

// ==========================================
// 17. CONTACT FORM AND RFQ
// ==========================================

app.post(
  "/api/contact",

  rateLimit({
    windowMs: 60000,
    limit: 5,
  }),

  wrap(async (req, res) => {
    const body = req.body || {};

    const name = text(body.name, 150);
    const email = text(body.email, 254);
    const company = text(body.company, 200);
    const subject = text(body.subject, 200);
    const message = text(body.message, 5000);

    if (
      !name ||
      !subject ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return res.status(400).json({
        message: "Name, valid email and subject required",
      });
    }

    const items = [];

    if (
      Array.isArray(body.items) &&
      body.items.length
    ) {
      if (body.items.length > 50) {
        return res.status(400).json({
          message: "Too many items",
        });
      }

      const products = await catalog();

      for (const item of body.items) {
        if (!item || typeof item !== "object") {
          return res.status(400).json({
            message: "Invalid quotation item",
          });
        }

        const selectedProduct = products.find(
          (p) => p.slug === item.slug
        );

        if (
          !selectedProduct ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 10000
        ) {
          return res.status(400).json({
            message: "Invalid quotation item",
          });
        }

        items.push({
          slug: selectedProduct.slug,
          name: selectedProduct.name,
          quantity: item.quantity,
        });
      }
    }

    // Save enquiry in MySQL.

    const [result] = await db.execute(
      `INSERT INTO enquiries
      (
        name,
        email,
        company,
        subject,
        message,
        items
      )
      VALUES (?, ?, ?, ?, ?, ?)`,

      [
        name,
        email,
        company,
        subject,
        message,
        JSON.stringify(items),
      ]
    );

    console.log(
      "[ENQUIRY] New enquiry saved:",
      result.insertId
    );

    let notification = "not_configured";

    // Send email through the shared HTTPS service.
    if (emailService.configured() && process.env.ENQUIRY_TO) {
      try {
        await emailService.sendMail({
          to: process.env.ENQUIRY_TO,

          replyTo: email,

          subject:
            "Website enquiry #" + result.insertId,

          text: `
New Website Enquiry

Enquiry ID: ${result.insertId}
Name: ${name}
Email: ${email}
Company: ${company}
Subject: ${subject}

Message:
${message}

Requested Products:
${JSON.stringify(items, null, 2)}
          `,
        });

        notification = "sent";

        console.log(
          "[EMAIL] Notification sent:",
          result.insertId
        );
      } catch (error) {
        notification = "failed";

        console.error(
          "[EMAIL] Notification failed:",
          result.insertId,
          error.code || error.name
        );
      }
    }

    // Update email notification status.

    await db.execute(
      `UPDATE enquiries
       SET notification = ?
       WHERE id = ?`,

      [
        notification,
        result.insertId,
      ]
    );

    res.status(201).json({
      id: result.insertId,
      notification,
    });
  })
);

// ==========================================
// 18. AI CHATBOT AND RECOMMENDATIONS
// ==========================================

app.post(
  "/api/chat",

  rateLimit({
    windowMs: 60000,
    limit: 8,
  }),

  wrap(async (req, res) => {
    const question = text(
      req.body?.question,
      500
    );

    if (!question) {
      return res.status(400).json({
        message: "Enter a question",
      });
    }

    const products = await catalog();

    const words =
      question.toLowerCase().match(/[a-z]{3,}/g) || [];

    const ranked = products
      .map((p) => ({
        p,

        score: words.filter((word) =>
          JSON.stringify(p)
            .toLowerCase()
            .includes(word)
        ).length,
      }))
      .sort((a, b) => b.score - a.score);

    const suggestions = ranked
      .filter((item) => item.score > 0)
      .slice(0, 3)
      .map((item) => item.p.slug);

    let answer = suggestions.length
      ? "These catalogue products may match your requirements. Confirm suitability with our sales team."
      : "Please describe your screening requirements or contact our sales team.";

    if (process.env.OPENAI_API_KEY) {
      try {
        const response = await fetch(
          "https://api.openai.com/v1/chat/completions",

          {
            method: "POST",

            headers: {
              Authorization:
                "Bearer " + process.env.OPENAI_API_KEY,

              "Content-Type": "application/json",
            },

            body: JSON.stringify({
              model:
                process.env.OPENAI_MODEL ||
                "gpt-4.1-mini",

              messages: [
                {
                  role: "system",

                  content:
                    "You are a product catalogue assistant. " +
                    "Use only the supplied catalogue. " +
                    "Do not invent specifications, prices or certifications. " +
                    "Do not provide evasion or harmful operational advice. " +
                    "Recommend product names and suggest contacting sales. " +
                    "Catalogue: " +
                    JSON.stringify(
                      products.map(
                        ({ name, short, features }) => ({
                          name,
                          short,
                          features,
                        })
                      )
                    ),
                },

                {
                  role: "user",
                  content: question,
                },
              ],

              max_tokens: 250,
            }),

            signal: AbortSignal.timeout(15000),
          }
        );

        if (response.ok) {
          const data = await response.json();

          answer =
            data.choices?.[0]?.message?.content ||
            answer;
        } else {
          console.error(
            "[AI] Request failed. HTTP status:",
            response.status
          );
        }
      } catch (error) {
        console.error(
          "[AI] Service unavailable:",
          error.name
        );
      }
    }

    res.json({
      answer,
      suggestions,
    });
  })
);

// ==========================================
// 19. UNKNOWN API ROUTES
// ==========================================

app.use("/api", (req, res) => {
  res.status(404).json({
    message: "API route not found",
  });
});

// ==========================================
// 20. SERVE REACT PRODUCTION BUILD
// ==========================================

const distPath = path.join(
  __dirname,
  "dist"
);

app.use(express.static(distPath));

app.get(/.*/, (req, res, next) => {
  res.sendFile(
    path.join(distPath, "index.html"),

    (error) => {
      if (error) {
        next(error);
      }
    }
  );
});

// ==========================================
// 21. GLOBAL ERROR HANDLER
// ==========================================

app.use((error, req, res, next) => {
  console.error(
    "[APPLICATION ERROR]",
    error.code || error.name
  );

  if (res.headersSent) {
    return next(error);
  }

  res.status(error.status || 500).json({
    message:
      [400, 401, 403, 404, 409, 503].includes(error.status)
        ? error.message
        : "Request failed. Please try again.",
  });
});

// ==========================================
// 22. DATABASE MIGRATION
// ==========================================

async function migrateDatabase() {
  const [specColumns] = await db.query(`
    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products'
      AND COLUMN_NAME = 'specifications'
  `);
  if (!specColumns.length) {
    try { await db.query("ALTER TABLE products ADD COLUMN specifications JSON NULL"); }
    catch (error) { if (error.code !== "ER_DUP_FIELDNAME") throw error; }
  }

  console.log(
    "[DATABASE] Checking database migrations..."
  );

  // Check whether deleted_at already exists.

  const [columns] = await db.query(`
    SELECT COLUMN_NAME
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'enquiries'
      AND COLUMN_NAME = 'deleted_at'
  `);

  if (columns.length === 0) {
    console.log(
      "[DATABASE] Adding deleted_at column..."
    );

    try {
      await db.query(`
        ALTER TABLE enquiries
        ADD COLUMN deleted_at
        TIMESTAMP NULL DEFAULT NULL
      `);

      console.log(
        "[DATABASE] deleted_at column added successfully."
      );
    } catch (error) {
      // Another application instance may have
      // completed the migration simultaneously.

      if (error.code !== "ER_DUP_FIELDNAME") {
        throw error;
      }

      console.log(
        "[DATABASE] deleted_at column already added."
      );
    }
  } else {
    console.log(
      "[DATABASE] deleted_at column already exists."
    );
  }

  console.log(
    "[DATABASE] Database migrations completed."
  );
}

// ==========================================
// 23. DATABASE INITIALIZATION
// ==========================================

async function initializeDatabase() {
  console.log(
    "[DATABASE] Testing MySQL connection..."
  );

  await db.query("SELECT 1");

  console.log(
    "[DATABASE] MySQL connected successfully."
  );

  // ========================================
  // CREATE PRODUCTS TABLE
  // ========================================

  console.log(
    "[DATABASE] Creating products table..."
  );

  await db.query(`
    CREATE TABLE IF NOT EXISTS products (
      id INT AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(100) UNIQUE NOT NULL,
      name VARCHAR(200) NOT NULL,
      category VARCHAR(100) NOT NULL,
      short TEXT,
      description TEXT,
      features JSON,
      image VARCHAR(500),
      specifications JSON NULL
    )
  `);

  console.log(
    "[DATABASE] Products table ready."
  );

  // ========================================
  // CREATE ENQUIRIES TABLE
  // ========================================

  console.log(
    "[DATABASE] Creating enquiries table..."
  );

  await db.query(`
    CREATE TABLE IF NOT EXISTS enquiries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(150),
      email VARCHAR(254),
      company VARCHAR(200),
      subject VARCHAR(200),
      message TEXT,
      items JSON,
      status VARCHAR(20) DEFAULT 'New',
      notification VARCHAR(30) DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      deleted_at TIMESTAMP NULL DEFAULT NULL
    )
  `);

  console.log(
    "[DATABASE] Enquiries table ready."
  );

  // Update existing database schema without
  // deleting or modifying existing records.

  await migrateDatabase();

  // ========================================
  // SEED INITIAL PRODUCTS
  // ========================================

  if (process.env.SEED_PRODUCTS === "true") {
    console.log(
      "[DATABASE] Importing initial products..."
    );

    const seedProducts = require("./seed.json");

    for (const item of seedProducts) {
      await db.execute(
        `INSERT IGNORE INTO products
        (
          slug,
          name,
          category,
          short,
          description,
          features,
          image,
        specifications
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,

        product(item)
      );
    }

    console.log(
      "[DATABASE] Product seeding completed."
    );
  }

  // Upgrade existing product specifications independently of SEED_PRODUCTS.
  await ensureCatalogMigrationTable(db);
  if (process.env.CATALOG_V45_MIGRATION !== "false") {
    const result = await applyCatalogMigration(db, product);
    if (result.alreadyApplied) {
      console.log("[CATALOG V4.5] Specifications already imported.");
    } else if (result.deferred) {
      console.log("[CATALOG V4.5] No matching catalogue records; migration deferred.");
    } else {
      console.log(`[CATALOG V4.5] Updated ${result.updated} product(s); added ${result.added} product(s).`);
    }
    if (result.missing.length) {
      console.warn("[CATALOG V4.5] Missing catalogue slugs (not recreated):", result.missing.join(", "));
    }

    const countryResult = await applyManufactureCountryMigration(db);
    if (countryResult.alreadyApplied) {
      console.log("[CATALOG V4.5.2] Country of manufacture already updated.");
    } else if (countryResult.deferred) {
      console.log("[CATALOG V4.5.2] No products to update; country migration deferred.");
    } else {
      console.log(`[CATALOG V4.5.2] Country of manufacture set to India for ${countryResult.matched} product(s).`);
    }
    if (countryResult.missing.length && !countryResult.deferred) {
      console.warn("[CATALOG V4.5.2] Missing catalogue slugs (not recreated):", countryResult.missing.join(", "));
    }
  }

  // Update the portable detector image on both new and existing databases,
  // without overwriting custom product images.
  if (await updatePortableProductImage(db)) {
    console.log("[CATALOG] Portable door frame detector image updated.");
  }

  const [rows] = await db.query(
    "SELECT COUNT(*) AS total FROM products"
  );

  console.log(
    "[DATABASE] Total products:",
    rows[0].total
  );

  const [enquiryRows] = await db.query(`
    SELECT COUNT(*) AS total
    FROM enquiries
    WHERE deleted_at IS NULL
  `);

  console.log(
    "[DATABASE] Active enquiries:",
    enquiryRows[0].total
  );
}

// ==========================================
// 24. SERVER STARTUP
// ==========================================

let server;

async function start() {
  console.log(
    "[STARTUP] Initializing application..."
  );

  await initializeDatabase();

  // Initialize CRM, quotations, analytics,
  // role-based access and database backups.

  try {
    await business.init(async () => {
      try {
        await customerPortal.init();
      } catch (error) {
        error.startupStep = "Customer and order schema";
        throw error;
      }
      await commerce.init();
      await service.init();
      await fieldService.init();
      await procurement.init();
      await dealer.init();
      await payments.init();
      await resources.init();
    });
  } catch (error) {
    error.startupStep ||= "Business schema and permissions";
    throw error;
  }

  const port = Number(
    process.env.PORT || 5001
  );

  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw Object.assign(
      new Error("Invalid server port"),

      {
        code: "INVALID_PORT",
      }
    );
  }

  server = app.listen(
    port,

    "0.0.0.0",

    () => {
      console.log("========================================");
      console.log("RELIANCE ELECTRONICS SERVER STARTED");
      console.log("========================================");

      console.log(
        "Environment:",
        process.env.NODE_ENV || "development"
      );

      console.log("Server port:", port);

      console.log("Database: CONNECTED");
      service.start();

      console.log("Admin configuration: READY");

      console.log("Enquiry soft deletion: ENABLED");

      console.log("Health endpoint: /api/health");

      console.log("Products endpoint: /api/products");

      console.log(
        "Enquiries endpoint: /api/admin/enquiries"
      );

      console.log("========================================");
    }
  );

  server.on("error", (error) => {
    console.error(
      "[SERVER ERROR]",
      error.code || error.name
    );

    process.exit(1);
  });
}

// ==========================================
// 25. GRACEFUL SHUTDOWN
// ==========================================

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log(
    `[SHUTDOWN] Received ${signal}`
  );

  const timeout = setTimeout(() => {
    process.exit(1);
  }, 10000);

  timeout.unref();

  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    }

    business.stop();
    await service.stop();

    await db.end();

    console.log(
      "[SHUTDOWN] Database connection closed."
    );

    process.exit(0);
  } catch (error) {
    console.error(
      "[SHUTDOWN] Shutdown failed."
    );

    process.exit(1);
  }
}

process.on(
  "SIGTERM",
  () => shutdown("SIGTERM")
);

process.on(
  "SIGINT",
  () => shutdown("SIGINT")
);

// ==========================================
// 26. START APPLICATION
// ==========================================

start().catch((error) => {
  console.error("========================================");
  console.error("APPLICATION STARTUP FAILED");
  console.error("========================================");

  console.error(
    "Error code:",
    error.code || error.name || "UNKNOWN_ERROR"
  );

  if (error.startupStep) {
    console.error("Startup step:", error.startupStep);
  }

  switch (error.code) {
    case "ER_PARSE_ERROR":
      console.error("MySQL rejected SQL syntax. Verify the deployment version and the startup step above.");
      break;

    case "ECONNREFUSED":
      console.error(
        "Database server unreachable or refusing connections."
      );
      break;

    case "ENOTFOUND":
    case "EAI_AGAIN":
      console.error(
        "Database hostname could not be resolved. Check DB_HOST."
      );
      break;

    case "ETIMEDOUT":
      console.error(
        "Database connection timed out. Check network access."
      );
      break;

    case "ER_ACCESS_DENIED_ERROR":
      console.error(
        "Check database username, password and permissions."
      );
      break;

    case "ER_BAD_DB_ERROR":
      console.error(
        "Database does not exist. Check DB_NAME."
      );
      break;

    case "ER_DBACCESS_DENIED_ERROR":
      console.error(
        "Database user does not have access to the configured database."
      );
      break;

    case "ER_TABLEACCESS_DENIED_ERROR":
      console.error(
        "Database user does not have the required table permissions."
      );
      break;

    case "ER_COLUMNACCESS_DENIED_ERROR":
      console.error(
        "Database user does not have the required column permissions."
      );
      break;

    case "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED":
      console.error(
        "MySQL authentication failed. Check the managed database authentication configuration."
      );
      break;

    case "INVALID_PORT":
      console.error(
        "The configured application port is invalid."
      );
      break;

    case "MODULE_NOT_FOUND":
      console.error(
        "A required application file or dependency is missing."
      );
      break;

    default:
      console.error(
        "Check the managed database configuration, schema and dependencies."
      );
  }

  console.error("========================================");

  process.exit(1);
});