// Drives the POS in a tablet-sized browser through a full day: login, orders, payments, kitchen, shift, reports.
// Run: node test/e2e.js   (needs Playwright + Chromium; set SHOTS=dir to keep screenshots)
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => { errors.push('native dialog: ' + d.message()); d.accept(); });
  await page.goto('file://' + path.resolve(__dirname, '../index.html'));
  const shotsDir = process.env.SHOTS;
  const shot = (n) => (shotsDir ? page.screenshot({ path: path.join(shotsDir, n + '.png') }) : null);
  const click = (sel) => page.click(sel);
  const pin = async (p) => { for (const d of p) await click(`[data-a=pin][data-v="${d}"]`); };
  const item = (name) => page.click(`.item:has-text("${name}")`);

  await shot('01-login');
  await pin('9999');
  if (await page.$('.register')) throw new Error('wrong PIN logged in');
  await pin('1234');
  await page.waitForSelector('.register');

  // Open shift with $150 float
  await click('[data-a=nav][data-v=shift]');
  await page.fill('#start-cash', '150');
  await click('[data-a=open-shift]');
  await click('[data-a=nav][data-v=register]');

  // Dine-in, table 3: 12pc wings soy garlic + ranch, 2 Milkis
  await item('Chicken Wings');
  await page.waitForSelector('.modal');
  if (!(await (await page.$('[data-a=m-add]')).isDisabled())) throw new Error('flavour should be required');
  await click('.opt:has-text("12 pcs")');
  await click('.opt:has-text("Soy Garlic")');
  await click('.opt:has-text("Ranch")');
  await page.fill('#m-note', 'well done');
  await shot('02-item-modal');
  await click('[data-a=m-add]');
  await click('[data-a=cat][data-v=c_drinks]');
  await item('Milkis');
  await item('Milkis');
  await click('[data-a=pick-table]');
  await click('[data-a=set-table][data-v="3"]');
  await shot('03-ticket');
  await click('[data-a=save-ticket]');

  // Takeaway ramyeon + cheese, cash $20
  await click('[data-a=type][data-v="Takeaway"]');
  await click('[data-a=cat][data-v=c_noodles]');
  await item('Ramyeon');
  await click('.opt:has-text("Cheese")');
  await click('[data-a=m-add]');
  await click('[data-a=charge]');
  await page.waitForSelector('.due');
  await shot('04-pay-cash');
  await click('[data-a=pay-quick][data-v="20"]');
  await click('[data-a=pay-confirm]');
  await page.waitForSelector('.receipt');
  const head = await page.textContent('.modal header h3');
  if (!head.includes('Change $9.60')) throw new Error('change wrong: ' + head);
  await shot('05-receipt');
  await click('[data-a=close-modal]');

  // Kitchen
  await click('[data-a=nav][data-v=kitchen]');
  const kt = await page.$$('.kticket');
  if (kt.length !== 2) throw new Error('kitchen tickets ' + kt.length);
  await shot('06-kitchen');
  await click('.kticket [data-a=k-done]');

  // PayNow setup, then settle table 3 by split PayNow $15 + card
  await click('[data-a=nav][data-v=settings]');
  await page.fill('[data-set=paynowValue]', '202412345A');
  await page.press('[data-set=paynowValue]', 'Tab');
  await click('[data-a=nav][data-v=tickets]');
  await click('[data-a=table-tile][data-v="3"]');
  const total = await page.textContent('.grand span:last-child');
  if (total !== '$31.70') throw new Error('table 3 total ' + total);
  await click('[data-a=charge]');
  await click('[data-a=pay-method][data-v=PayNow]');
  await page.fill('#pay-amt', '15');
  await page.dispatchEvent('#pay-amt', 'change');
  await page.waitForSelector('.qr img');
  await shot('07-paynow');
  await click('[data-a=pay-confirm]');
  await click('[data-a=pay-method][data-v=Card]');
  await click('[data-a=pay-confirm]');
  await page.waitForSelector('.receipt');
  await click('[data-a=close-modal]');

  // Reports
  await click('[data-a=nav][data-v=reports]');
  const net = await page.textContent('.stat .v');
  if (net !== '$42.10') throw new Error('net sales ' + net);
  await shot('08-reports');

  // Close shift: expected 150 + 10.40
  await click('[data-a=nav][data-v=shift]');
  const expected = await page.textContent('.stat:nth-child(2) .v');
  if (expected !== '$160.40') throw new Error('expected cash ' + expected);
  await page.fill('#count-cash', '160.40');
  await click('[data-a=close-shift]');

  // Refund a receipt through the in-app confirmation
  await click('[data-a=nav][data-v=receipts]');
  await click('tr[data-a=view-receipt]');
  await click('[data-a=refund]');
  await page.waitForSelector('[data-a=confirm-yes]');
  await click('[data-a=confirm-yes]');
  await page.waitForSelector('.pill.refunded');
  await click('.modal [data-a=close-modal].btn.primary');

  // Menu editor + Loyverse import (replace menu)
  await click('[data-a=nav][data-v=items]');
  await shot('09-items');
  await click('[data-a=items-tab][data-v=import]');
  const fs = require('fs');
  const os = require('os');
  const csvPath = path.join(os.tmpdir(), 'loyverse-items.csv');
  fs.writeFileSync(csvPath, [
    'Handle,SKU,Name,Category,Option 1 name,Option 1 value,Price,"Modifier - ""Sauce"""',
    'wings,1,Wings,Chicken,Size,6pc,12.90,Y',
    'wings,2,,,Size,12pc,23.90,',
    'cola,3,Cola,Drinks,,,2.50,N',
  ].join('\n'));
  await page.setInputFiles('#imp-file', csvPath);
  await page.waitForSelector('[data-a=confirm-yes]');
  await click('[data-a=confirm-yes]');
  await page.waitForSelector('.modal:has-text("Imported")');
  const impText = await page.textContent('.modal .body');
  if (!impText.includes('Imported 2 items in 2 categories')) throw new Error('import: ' + impText);
  await click('[data-a=close-modal]');
  await click('[data-a=nav][data-v=register]');
  await click('.item:has-text("Wings")');
  if (!(await page.$('.opt:has-text("12pc")'))) throw new Error('imported variants missing');
  await click('[data-a=close-modal]');
  await click('[data-a=logout]');
  await pin('0000');
  await page.waitForSelector('.register');
  if (await page.$('[data-a=nav][data-v=reports]')) throw new Error('cashier sees reports');

  // Portrait tablet: no sideways scrolling
  await page.setViewportSize({ width: 820, height: 1180 });
  await shot('10-portrait');
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error('horizontal overflow in portrait');

  if (errors.length) throw new Error('console errors: ' + errors.join(' | '));
  console.log('E2E passed');
  await browser.close();
})().catch((e) => { console.error('E2E FAILED:', e.message); process.exit(1); });
