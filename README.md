# NomNomGo POS

A point-of-sale app for NomNomGo (Korean fried chicken restaurant, Philippines), built to run on a tablet in the browser and keep working without internet.

## What it does

- **Sale screen**: menu by category, sizes (e.g. wings 6/12/18 pcs), required flavour choice, half-and-half, spice level, dips and add-ons, kitchen notes. Dine in / Takeaway / Delivery.
- **Open tickets**: table map; save a ticket to a table, add more items later, settle at the end. Takeaway tickets listed separately.
- **Kitchen screen**: new items are sent as tickets; tap a line to strike it, "Done" to bump, recall the last bumped ticket. Tickets turn orange at 8 min and red at 15 min.
- **Payments**: Cash (quick-tender buttons and change), GCash, Maya, Card, Other (editable list). Upload your GCash/Maya QR picture to show it at checkout. Split bills across methods.
- **Senior Citizen / PWD discount**: 20% off with VAT exemption on the qualifying diners' share of the bill; ID no. printed on the slip.
- **Receipts**: 80 mm printable order slip with 12% VAT (rate and labels editable) and optional service charge. BIR requires an accredited POS for official receipts/invoices. Receipt history by day, reprint, refunds (manager).
- **Shifts**: starting cash, pay in / pay out, expected vs counted cash at close.
- **Reports** (manager): net sales, receipts, average ticket, discounts, refunds, GST, service; by payment type, dining option, category, employee, item and hour. CSV export.
- **Items** (manager): edit items, prices, sizes, categories, modifier groups; mark sold out. **Import from Loyverse** items CSV.
- **Staff**: 4-digit PIN login. Cashier vs Manager roles.
- **Cashier controls**: cashiers see no sales history or running totals; blind cash count at shift close; a shift must be open to charge.
- **Manager approvals (PIN)**: open receipts (today only, 3 min), void an order, remove/reduce items already sent to the kitchen, cancel a rung-up order, discounts over the cashier cap, cash paid out, returns/refunds (whole order or some items). All logged in Reports > Activity to check, with who asked and who approved.
- **Settings**: business details, GST reg no., GST rate/inclusive, service charge, tables, dining options, PayNow, backup/restore.

Starting PINs: **1234** (Owner, manager) and **0000** (Cashier). Change them in Settings > Staff.
The starting menu is the shop's Loyverse item list (147 items, prices unchanged), sorted into tabs. To rebuild it from a new export: `python3 tools/build_menu.py path/to/export_items.csv`.

## Run it

It is a static site (no server code). Any static host works (GitHub Pages, Netlify, Cloudflare Pages). On the tablet, open the URL in Chrome/Safari and choose **Add to Home screen**; after the first load it works offline.

For local testing: `python3 -m http.server 8080` in this folder, then open http://localhost:8080.

## Data

All data is stored in the tablet's browser storage (localStorage). Each tablet has its own data. Use **Settings > Export backup** regularly. Clearing the browser's site data deletes everything.

## Tests

```
node test/run.js      # pricing, VAT, SC/PWD discount, QR payload, Loyverse import
node test/e2e.js      # full day in a tablet-sized browser (needs Playwright)
```

## Not in v1 (ideas for later)

- Syncing between several tablets (e.g. a separate kitchen tablet) and cloud backup. This needs a small backend.
- Bluetooth/network receipt printer and cash drawer (v1 prints through the tablet's print dialog).
- Integrated card terminal, loyalty points, ingredient stock tracking, online ordering.

## Receipt printer

Settings → Receipt printer. Pick how the printer is connected:

- **Bluetooth printer, direct** (Android tablet, Chrome): turn the printer on, tap *Connect printer*, pick it from the list, then *Print test page*. Works with Bluetooth Low Energy (BLE) printers. After the app is reopened the first print asks for the printer again.
- **RawBT app** (Android): install RawBT from the Play Store and pair the printer inside RawBT. Use this for Bluetooth Classic, USB-cable and Wi-Fi/LAN thermal printers, or if the direct option can't find the printer.
- **Tablet print dialog**: iPad (AirPrint) or printers set up in Android's print service. Receipts only; no kitchen slips.

Receipts and kitchen slips print as ESC/POS text (58 mm = 32 characters, 80 mm = 48). The peso sign prints as "P" because thermal printer fonts have no ₱.
