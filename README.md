# Reliance Electronics B2B upgrade

Version 5.0.1: warehouse inventory, order stock reservation and automatic commercial PDF invoices; MySQL reserved-word startup fix (see V5.0.1-FIX.md). See V5-SETUP.md for the upgrade and verification workflow. V4.5.2 catalogue specifications and ordering are retained. See V4.5-SETUP.md before deploying to an existing database. Install Node 22 and MySQL 8 (or compatible MariaDB with JSON support). Create a new database and dedicated user with privileges on that database only. Do not reuse the WordPress database.

1. npm install
2. cp .env.example .env
3. Set DB_HOST, DB_USER, DB_PASSWORD, DB_NAME and a strong unique ADMIN_PASSWORD (at least 16 characters). For first start set SEED_PRODUCTS=true; after successful seed set it false to avoid restoring deleted seed products.
4. npm run server (creates tables and seeds seven catalogue products when SEED_PRODUCTS=true)
5. In another terminal npm run dev
6. Open http://localhost:5173; admin at /admin.
7. For production npm run build then npm start. GoDaddy must route all requests including /api to this Node app and provide MySQL connectivity. Configure environment variables in hosting dashboard; never upload .env publicly. Use HTTPS. If build is not supported on host, build locally and include dist in the upload. Install production dependencies on host.

Email: the contact form sends EmailJS notifications using VITE_EMAILJS_SERVICE_ID, VITE_EMAILJS_TEMPLATE_ID and VITE_EMAILJS_PUBLIC_KEY. Enquiries are also saved through the server API; configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and ENQUIRY_TO for server-side notification fallback. Admin shows database notification status. No automatic retry. Verify delivery and test all environment variables before deployment.
AI: optionally set OPENAI_API_KEY and OPENAI_MODEL on server only. Without key, catalogue keyword matching works. Questions are sent to AI provider when enabled; avoid personal information.
Admin: single password, one-hour in-memory bearer sessions; restart invalidates sessions. No multi-user roles. Rate limits are per process. Review proxy/IP configuration, abuse protection, backups and privacy before public deployment.
Product images: original images in public/catalog. To add images, place files there and rebuild; admin supports selecting a path, not uploading files. RFQ cart and comparison are in memory and reset on refresh. No online payments.
Existing EmailJS-only enquiries and old JSONL records are not migrated. Keep original site and database backup. Test on preview URL before switching live domain.
