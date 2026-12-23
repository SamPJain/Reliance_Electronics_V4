# V5.0.0 — Inventory management and commercial invoice generation

This upgrade keeps the V4.5.2 catalogue (including SM-2512 in position 3 and Country of manufacture India), customer portal, sales CRM, enquiries, quotations, analytics, role-based access and backups.

## Upgrade an existing database

1. Take a full database backup, including schema, and keep the previous working source archive.
2. Extract this ZIP. Use the directory containing package.json as the project root. Keep your existing private .env (or production runtime secrets) with the same MySQL credentials. Never commit real secrets.
3. On an established catalogue use SEED_PRODUCTS=false and CATALOG_V45_MIGRATION=true. A new empty catalogue requires SEED_PRODUCTS=true for the first start; set it false after initial seeding.
4. Optional: configure the actual invoice seller fields below before creating new invoices. Do not enter made-up tax identifiers or addresses.

   INVOICE_SELLER_NAME=Reliance Electronics
   INVOICE_SELLER_EMAIL=info@reliance-india.com
   INVOICE_SELLER_ADDRESS=
   INVOICE_SELLER_GSTIN=

   Seller name/email default to the above values. Address/GSTIN remain empty if unconfigured and are omitted. Optional billing address/GSTIN can be entered for each order. Existing invoice snapshots do not change when settings or product descriptions change.

5. Run npm ci --include=dev, npm test, npm run build, npm start. For local development use npm run server in one terminal and npm run dev in another, and visit localhost:5173/admin. Keep backend port 5001 for the Vite proxy. Use the platform-assigned port and existing secrets in GoDaddy production.
6. Startup creates five new tables automatically (MySQL CREATE TABLE privileges required):
   - v5_warehouses
   - v5_stock
   - v5_order_allocations
   - v5_stock_movements
   - v5_invoices

No existing row is deleted, historical orders are not retroactively deducted from stock, and no fictional stock quantities/warehouses/invoices are inserted. The existing V4.5 product migrations remain independent of V5 inventory. The new tables are included in application backups and the existing empty-staging-only restore utility, which also accepts prior backups lacking these tables.

## Inventory
Admin or manager > Business management > Inventory.

1. Create actual warehouses.
2. Add opening stock for every stocked product/warehouse, based on an actual physical count. The stock adjustment form accepts positive receipts and negative unreserved issues; enter 0 with a reorder level to update the threshold only. Nonzero movement reasons are required.
3. Available = on hand - reserved. Low-stock and out-of-stock status are visible in the dashboard and filter. No stock or availability is published on the public catalogue.
4. Create quotations with the catalogue product selector. RFQ-linked products prefill the catalogue identity when the slug exists. Manual non-stock/service lines remain supported.
5. Share the quotation and accept it using the existing customer portal. Create an order from the accepted quotation. This automatically generates a commercial invoice record.
6. In Inventory, select the order and its warehouse, and reserve stock. Quantities are calculated from the saved quotation. Linked catalogue product IDs cannot be remapped. Older manual lines do not have product IDs, so a manager must explicitly map them to a product if they represent physical stock. Unmapped/manual service lines are not deducted.
7. Use Customers & Orders to progress through the existing stages. A catalogue-linked order must have an active reservation before dispatch. The dispatch transaction deducts the reserved quantities and marks the reservation dispatched. Repeated dispatch does not deduct again. A reservation can be released and recreated before dispatch; reserved units cannot be consumed by routine adjustments. Existing dispatched orders are unaffected.

Each order can reserve from one warehouse in this release. No automated inter-warehouse transfers, stock purchasing, serial tracking or reservation expiry are included. Low-stock alerts are in-app, not automated email. Products with existing inventory records cannot be deleted; this protects stock history. Stock movements are saved with timestamps, user, quantity delta, reserve delta, reason and order reference. The dashboard displays the latest 200 movements.

## Invoices
Admin or manager > Business management > Invoices.
- A unique commercial invoice is created in the same transaction as a new confirmed order. Legacy orders get an explicit Generate invoice action.
- Money is saved as integer paise and comes exclusively from the accepted quotation, including subtotal, discount and tax. The invoice preserves the actual quote data at issue time, so later edits do not silently alter it.
- Download PDF or Email PDF using Resend (the verified sender and key must be configured).
- Customers can download their own issued invoice PDFs from Customer portal > My orders. They cannot access another customer's invoices.
- Existing invoice records are immutable. This release does not implement statutory GST invoice certification, e-invoicing, payment collection, credit notes, refunds, or invoice cancellations. These are commercial billing records; check requirements with your accountant before statutory use.
- The PDF uses standard fonts with ASCII fallback (non-Latin characters may appear as question marks). Currency is displayed as INR. Long documents paginate.

## Testing and deployment
- npm test: catalogue regression, inventory/stock logic with simulated transactions, invoice snapshot/totals, PDFs, and HTTP access-control checks with simulated database.
- npm run build and Node syntax checks.
- A sample invoice PDF was extracted successfully to verify layout and totals.
- Live MySQL and GoDaddy deployment were not exercised by the release builder. Test a backup copy of your real database before switching live. Verify actual inventory opening balances, reserve/release/dispatch, PDF download and optional email.
