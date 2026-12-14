# Reliance Electronics V4
Extract to a new folder, copy your private .env from V3, back up MySQL, run npm ci --include=dev, npm run build, npm start.
New customer portal: /customer. Staff: /admin > Business management > Customers & Orders (admin/manager).
1. Generate an invitation for a verified customer email. Send the one-time code privately; expires in 24 hours. Customer activates with a password of at least 16 characters and signs in.
2. Create a quotation in the existing workflow. Share it with the matching customer account (sets status Sent). Customer can download PDF and accept/reject an unexpired Sent quotation.
3. Staff creates an order from an accepted shared quotation. Update the order one stage at a time; tracking reference and notes are customer-visible.
4. Customer refreshes their dashboard to see changes. Payment received is manually recorded, not a payment integration. No carrier integration, automatic email invitations, self-registration, password recovery, warranty or service ticket module in this release.
Database: five new v4 tables created automatically; customer accounts, quote links, orders and events included in backups; sessions excluded. Existing V3 data is retained. Use HTTPS in production. Test on staging first. Existing restore utility remains staging-only and requires empty tables.
