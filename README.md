# NomNomGo POS

A point-of-sale app for NomNomGo (Korean fried chicken restaurant, Singapore), built to run on a tablet in the browser and keep working without internet.

## What it does

- **Sale screen**: menu by category, sizes (e.g. wings 6/12/18 pcs), required flavour choice, half-and-half, spice level, dips and add-ons, kitchen notes. Dine in / Takeaway / Delivery.
- **Open tickets**: table map; save a ticket to a table, add more items later, settle at the end. Takeaway tickets listed separately.
- **Kitchen screen**: new items are sent as tickets; tap a line to strike it, "Done" to bump, recall the last bumped ticket. Tickets turn orange at 8 min and red at 15 min.
- **Payments**: Cash (quick-tender buttons and change), Card, PayNow (QR with the exact amount from your UEN or mobile), GrabPay, Other. Split bills across methods.
- **Receipts**: 80 mm printable receipt / tax invoice with GST (inclusive or exclusive) and optional service charge. Receipt history by day, reprint, refunds (manager).
- **Shifts**: starting cash, pay in / pay out, expected vs counted cash at close.
- **Reports** (manager): net sales, receipts, average ticket, discounts, refunds, GST, service; by payment type, dining option, category, employee, item and hour. CSV export.
- **Items** (manager): edit items, prices, sizes, categories, modifier groups; mark sold out. **Import from Loyverse** items CSV.
- **Staff**: 4-digit PIN login. Cashier vs Manager roles; cashier discount cap.
- **Settings**: business details, GST reg no., GST rate/inclusive, service charge, tables, dining options, PayNow, backup/restore.

Starting PINs: **1234** (Owner, manager) and **0000** (Cashier). Change them in Settings > Staff.
The starting menu and prices are samples; replace them in Items or import from Loyverse.

## Run it

It is a static site (no server code). Any static host works (GitHub Pages, Netlify, Cloudflare Pages). On the tablet, open the URL in Chrome/Safari and choose **Add to Home screen**; after the first load it works offline.

For local testing: `python3 -m http.server 8080` in this folder, then open http://localhost:8080.

## Data

All data is stored in the tablet's browser storage (localStorage). Each tablet has its own data. Use **Settings > Export backup** regularly. Clearing the browser's site data deletes everything.

## Tests

```
node test/run.js      # pricing, GST, PayNow QR payload, Loyverse import
node test/e2e.js      # full day in a tablet-sized browser (needs Playwright)
```

## Not in v1 (ideas for later)

- Syncing between several tablets (e.g. a separate kitchen tablet) and cloud backup. This needs a small backend.
- Bluetooth/network receipt printer and cash drawer (v1 prints through the tablet's print dialog).
- Integrated card terminal, loyalty points, ingredient stock tracking, online ordering.
