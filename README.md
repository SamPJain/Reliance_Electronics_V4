# Reliance Electronics B2B platform

**Version 5.3.0** — supplier directory, purchase orders, goods receipt notes, integrated inbound stock and reorder planning. Retains the V5.2 technician portal, assigned-job updates, digital service reports and customer report downloads. Retains V5.1 after-sales service: equipment warranties, AMC contracts, service tickets, technician assignments, preventive maintenance, service analytics, customer history and Resend notification queue. Includes the V5.0.1 SQL fix, V5 inventory and commercial invoices, V4 customer/account management, and the V4.5.2 seven-product catalogue.

See **V5.3-SETUP.md** for the latest upgrade, procurement workflows and testing checklist; **V5.2-SETUP.md** for technician onboarding and reports; **V5.1-SETUP.md** for after-sales workflow and email configuration; **V5-SETUP.md** for inventory/invoices; **V4.5-SETUP.md** for catalogue migration.

## Local setup
1. Install Node.js 22+ and MySQL 8. Use a dedicated database and user. Preserve the existing database when upgrading.
2. Run `npm ci --include=dev`.
3. Copy `.env.example` to `.env` if starting fresh, or keep existing private settings. Configure DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, and ADMIN_PASSWORD (minimum 16 characters). The password creates the initial admin only; existing persisted passwords are not overwritten.
4. Set SEED_PRODUCTS=true only for a new catalogue, and false for existing products. Keep CATALOG_V45_MIGRATION=true.
5. Run `npm test`.
6. Run `npm run server` and `npm run dev` in separate terminals. Open http://localhost:5173, admin at /admin, customer portal at /customer, technician portal at /technician.
7. Production: `npm run build`, then `npm start`. GoDaddy must route /api and SPA traffic to Node, with its runtime port and managed database variables configured.

## Email and configuration
The contact form uses EmailJS when VITE_EMAILJS_SERVICE_ID, VITE_EMAILJS_TEMPLATE_ID and VITE_EMAILJS_PUBLIC_KEY are supplied at build time. Server-side enquiry, quotation, invoice and password reset emails use Resend. Configure EMAIL_PROVIDER=resend, RESEND_API_KEY, EMAIL_FROM, ENQUIRY_TO and PUBLIC_SITE_URL. For the V5.1 service reminder and ticket email worker, explicitly enable SERVICE_NOTIFICATIONS_ENABLED=true after verifying the sending domain; SERVICE_REMINDER_DAYS defaults to 30. Leave this flag false in preview/staging/restored copies.

Database backups: configure a private persistent absolute BACKUP_DIR, BACKUP_ENABLED=true and BACKUP_RETENTION_DAYS. The server stores backup snapshots, including procurement and service tables. Protect backup files and do not host them publicly. The restore script requires initialized empty staging tables, not a populated live database.

Role-based access: admin, manager, sales and viewer staff sessions use the existing database-backed auth. The Service and Procurement tabs are restricted to admin and manager roles. Customers have separate scoped sessions and invitations/reset links. Technicians have separate invitation-based accounts and scoped sessions at /technician. Admins/managers issue or revoke access in Service > Technician access; technicians can update only their assigned jobs.

Never commit actual .env files, tokens, API keys or backups. Use HTTPS and verify environment configuration in a staging database. All new service data is entered by managers/customers; no demo records are seeded.
