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
  const click = (sel) => page.click(sel).catch((e) => { throw new Error(sel + ' @ ' + new Error().stack.split('\n')[2]); });
  const pin = async (p) => {
    if (await page.$('[data-a=login-back], .login-back')) await click('.login-back');
    await click(`[data-a=login-role][data-v=${p === '1234' ? 'manager' : 'cashier'}]`);
    for (const d of p) await click(`[data-a=pin][data-v="${d}"]`);
  };
  const item = (name) => page.click(`.item:has(.name:text-is("${name}"))`);

  await shot('01-login');
  await pin('9999');
  if (await page.$('.register')) throw new Error('wrong PIN logged in');
  await pin('1234');
  await page.waitForSelector('.register');

  // Open shift with a ₱150 float
  await click('[data-a=nav][data-v=shift]');
  await page.fill('#start-cash', '150');
  await click('[data-a=open-shift]');
  await click('[data-a=nav][data-v=register]');

  // The menu from Mark's sheet is loaded (140 items on sale, peso prices), Korean Bowls second
  const count = await page.evaluate(() => window.NNG.D.items.filter((i) => i.active).length);
  if (count !== 140) throw new Error('menu items ' + count);
  const cats = await page.$$eval('[data-a=cat]', (b) => b.map((x) => x.dataset.v));
  if (cats[0] !== 'c_chicken' || cats[1] !== 'c_bowls') throw new Error('category order ' + cats.join(','));
  await shot('02-menu');

  // Dine-in, table 3: Bucket Chicken ₱399 + 2 Milkis original ₱49
  await item('Bucket Chicken');
  await click('[data-a=cat][data-v=c_drinks]');
  await item('Milkis original');
  await item('Milkis original');
  await shot('03-ticket');
  await click('[data-a=save-ticket]');

  // Take out: Cheesy Spicy Noodle is variable price -> type ₱159, cash ₱200
  await click('[data-a=type][data-v="Take out"]');
  await click('[data-a=cat][data-v=c_noodles]');
  await item('Cheesy Spicy Noodle');
  await page.waitForSelector('#m-price');
  await click('[data-a=m-add]');
  if (!(await page.$('#m-price'))) throw new Error('should require a price');
  await page.fill('#m-price', '159');
  await click('[data-a=m-add]');
  await click('[data-a=charge]'); // take out also gets a card: the next one in order (2)
  await page.waitForSelector('.due');
  await shot('04-pay-cash');
  await click('[data-a=pay-quick][data-v="200"]');
  await click('[data-a=pay-confirm]');
  await page.waitForSelector('.receipt');
  const head = await page.textContent('.modal header h3');
  if (!head.includes('Change ₱41.00')) throw new Error('change wrong: ' + head);
  await shot('05-receipt');
  await click('[data-a=close-modal]');

  // Senior citizen discount on a ₱129 Buffalo, no VAT: 129 less 20% = 103.20
  await click('[data-a=cat][data-v=c_chicken]');
  await item('Buffalo');
  await click('[data-a=ticket-more]');
  await click('[data-a=tm-kind][data-v=sc]');
  await page.fill('#tm-sc-id', 'SC-12345');
  await click('[data-a=tm-save]');
  const scTotal = await page.textContent('.grand span:last-child');
  if (scTotal !== '₱103.20') throw new Error('senior total ' + scTotal);
  await shot('05b-senior');
  // Dine in gets the next card in order (3), then pay exact cash
  await click('[data-a=charge]');
  await page.waitForSelector('.due');
  await click('[data-a=pay-confirm]');
  await page.waitForSelector('.receipt');
  await click('[data-a=close-modal]');

  // Card 5 is paid but still preparing; card 3 is unpaid
  await click('[data-a=nav][data-v=tickets]');
  if (!(await page.textContent('.card-tile.pending[data-v="3"]')).includes('Kitchen: New')) throw new Error('card 3 should show kitchen status New');
  if (!(await page.$('.card-tile.unpaid[data-v="1"]'))) throw new Error('card 1 should be not paid');
  if (!(await page.textContent('.card-tile[data-v="2"]')).includes('Take out')) throw new Error('card 2 should be take out');
  await shot('05c-cards');
  // Tapping a card number shows the items, no prices; the tile itself still opens payment/complete
  await click('.card-tile[data-v="1"] [data-a=card-items]');
  await page.waitForSelector('.ci-list');
  const ci = await page.textContent('.modal');
  if (!ci.includes('Bucket Chicken') || !ci.includes('2×') || /₱/.test(ci)) throw new Error('card items popup wrong: ' + ci);
  await shot('05e-card-items');
  await click('.modal footer [data-a=close-modal]');

  // Kitchen
  await click('[data-a=nav][data-v=kitchen]');
  const kt = await page.$$('.ktab-new.on, .klist .kcard.k-new');
  if ((await page.$$('.klist .kcard.k-new')).length !== 2) throw new Error('kitchen should only get the 2 paid orders'); // card 3 is not paid yet
  await shot('06-kitchen');
  // New -> Cooking -> Ready for the first; the second is only accepted
  await click('.kcard.k-new [data-a=k-step]');
  await click('.kcard.k-new [data-a=k-step]');
  if (await page.$('.kcard')) throw new Error('New tab should be empty after accepting both');
  await click('[data-a=k-tab][data-v=cooking]');
  if ((await page.$$('.kcard.k-cooking')).length !== 2) throw new Error('2 should be cooking');
  await click('.kcard.k-cooking [data-a=k-step]');
  await click('[data-a=k-tab][data-v=ready]');
  if ((await page.$$('.kcard.k-ready')).length !== 1) throw new Error('1 should be ready');
  if (!(await page.textContent('.kcard.k-ready')).includes('Ready at')) throw new Error('ready time should show');
  await shot('06b-kitchen-steps');
  await click('[data-a=nav][data-v=tickets]');
  if (!(await page.$('.card-tile.pending[data-v="3"]'))) throw new Error('kitchen ready should not complete the order');
  if (!/Kitchen: (Ready|Cooking)/.test(await page.textContent('.card-tile[data-v="3"]'))) throw new Error('cashier should see kitchen status');
  await click('[data-a=table-tile][data-v="3"]');
  await click('[data-a=free-card]');
  await click('[data-a=table-tile][data-v="2"]');
  await click('[data-a=free-card]');
  if (!(await page.$('.card-tile.done.dine[data-card="3"]'))) throw new Error('card 3 should be completed (green)');
  if (!(await page.$('.card-tile.done.take[data-card="2"]'))) throw new Error('card 2 should be completed (blue)');
  await shot('05d-completed');

  // Settle table 3: GCash ₱200 + Card for the rest
  await click('[data-a=nav][data-v=tickets]');
  await click('[data-a=table-tile][data-v="1"]');
  const total = await page.textContent('.grand span:last-child');
  if (total !== '₱497.00') throw new Error('table 3 total ' + total);
  await click('[data-a=charge]');
  await click('[data-a=pay-method][data-v=GCash]');
  await page.fill('#pay-amt', '200');
  await shot('07-gcash');
  await click('[data-a=pay-confirm]');
  await click('[data-a=pay-method][data-v=Card]');
  await click('[data-a=pay-confirm]');
  await page.waitForSelector('.receipt');
  await click('[data-a=close-modal]');

  // Reports
  await click('[data-a=nav][data-v=reports]');
  const net = await page.textContent('.rep-big > div:nth-child(2) .v');
  if (!(await page.$('.sc-bar'))) throw new Error('no sales chart');
  if (net !== '₱759.20') throw new Error('net sales ' + net);
  await shot('08-reports');

  // Close shift: expected 150 + 159 cash
  await click('[data-a=nav][data-v=shift]');
  const expected = await page.textContent('.stat:nth-child(2) .v');
  if (expected !== '₱412.20') throw new Error('expected cash ' + expected);
  await page.fill('#count-cash', '412.20');
  await click('[data-a=close-shift]');
  await page.waitForSelector('.modal:has-text("Shift closed")');
  if (!(await page.textContent('.modal')).includes('Cash matches')) throw new Error('manager should see cash matches');
  await click('.modal [data-a=shift-done]');

  // Partial return: 1 of the 2 Milkis on #001 (₱497 paid) -> ₱49 back by GCash
  await click('[data-a=nav][data-v=receipts]');
  await click('tr[data-a=view-receipt]');
  await click('[data-a=refund]');
  await page.waitForSelector('[data-a=rf-qty]');
  await click('[data-a=rf-qty][data-v="1"][data-i="1"]');
  await page.fill('#rf-reason', 'warm drink');
  await shot('09a-refund');
  await click('[data-a=rf-confirm]');
  await page.waitForSelector('.pill.part-refunded');
  const rtext = await page.textContent('.modal .receipt');
  if (!rtext.includes('Refunded (GCash)') || !rtext.includes('-₱49.00')) throw new Error('partial refund receipt: ' + rtext);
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
  await item('Wings');
  if (!(await page.$('.opt:has-text("12pc")'))) throw new Error('imported variants missing');
  await click('[data-a=close-modal]');
  await click('[data-a=logout]');
  // A cashier PIN is refused on the Owner login
  await click('[data-a=login-role][data-v=manager]');
  for (const d of '0000') await click(`[data-a=pin][data-v="${d}"]`);
  if (await page.$('.topbar')) throw new Error('cashier PIN opened owner login');
  await click('[data-a=login-role][data-v=""]');
  // Cashier: Start shift comes first, then only Sale / Orders / End shift
  await pin('0000');
  await page.waitForSelector('#start-cash');
  await shot('10a-start-shift');
  if (await page.$('[data-a=nav][data-v=reports]') || await page.$('[data-a=nav][data-v=kitchen]') || await page.$('[data-a=nav][data-v=receipts]')) throw new Error('cashier sees other tabs');
  await click('[data-a=open-shift]');
  await page.waitForSelector('#start-cash'); // blank petty cash refused
  await page.fill('#start-cash', '100');
  await click('[data-a=open-shift]');
  await page.waitForSelector('.register');
  await click('[data-a=search-toggle]');
  await page.fill('#search', 'Cola');
  await item('Cola');
  await click('[data-a=type][data-v="Take out"]');
  await click('[data-a=charge]');
  await click('[data-a=pay-confirm]'); // exact cash 2.50
  await page.waitForSelector('.paid-ok');
  if ((await page.textContent('.modal')).includes('2.50')) throw new Error('cashier should not see the order total after payment');
  await shot('10d-cashier-paid');
  if ((await page.textContent('.modal')).includes('Print receipt')) throw new Error('no Print receipt after payment (no printer yet)');
  await click('.modal [data-a=view-paid-order]');
  await page.waitForSelector('.ci-list');
  if (!(await page.textContent('.ci-list')).includes('Cola') || !(await page.$('.card-tile'))) throw new Error('View order should open Orders with the items');
  await click('.modal footer [data-a=close-modal]');
  await click('[data-a=nav][data-v=register]');
  await page.waitForSelector('.register');
  // Cancelling a rung-up order needs a manager PIN and is logged
  await item('Cola');
  await click('[data-a=clear-ticket]');
  await click('[data-a=confirm-yes]');
  await page.waitForSelector('[data-a=mpin]');
  await shot('10c-manager-pin');
  for (const d of '1234') await click(`[data-a=mpin][data-v="${d}"]`);
  if ((await page.$$('.line')).length) throw new Error('ticket should be cancelled');
  // Voiding a saved order needs a manager PIN
  await item('Cola');
  await click('[data-a=type][data-v="Take out"]');
  await click('[data-a=save-ticket]');
  const savedNo = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('nomnomgo-pos-v1')); return d.orders.filter((o) => o.status === 'open').pop().no; });
  await click('[data-a=nav][data-v=tickets]');
  if (/₱/.test(await page.textContent('.page'))) throw new Error('cashier Orders page should show no amounts');
  await shot('10e-cashier-orders');
  await click('.card-tile.unpaid[data-v="5"]');
  await page.waitForSelector('.line');
  await click('[data-a=ticket-more]');
  if (await page.$('[data-a=tm-kind][data-v=percent]') || !(await page.$('[data-a=tm-kind][data-v=sc]'))) throw new Error('cashier should only get Senior/PWD discount');
  await click('[data-a=void-ticket]');
  await click('[data-a=confirm-yes]');
  for (const d of '1234') await click(`[data-a=mpin][data-v="${d}"]`);
  await click('[data-a=nav][data-v=tickets]');
  if (await page.$('.card-tile.unpaid[data-v="5"]')) throw new Error('order should be voided');
  await click('[data-a=nav][data-v=register]');
  // Blind close: counted ₱100 (₱2.50 short); the cashier sees no sales and no short/over
  await click('[data-a=nav][data-v=shift]');
  await page.fill('#count-cash', '100');
  await click('[data-a=close-shift]');
  await page.waitForSelector('.modal:has-text("Shift closed")');
  const cm = await page.textContent('.modal');
  if (!cm.includes('Sent to manager') || cm.includes('₱2.50') || cm.includes('Short') || cm.includes('Expected') || /sales/i.test(cm)) throw new Error('cashier close view: ' + cm);
  await shot('11-cashier-close');
  await click('.modal [data-a=shift-done]');
  await page.waitForSelector('[data-a=login-role]'); // logged out after closing

  // Manager sees the shortage and the cleared order
  await pin('1234');
  await page.waitForSelector('.register');
  await click('[data-a=nav][data-v=reports]');
  const rep = await page.textContent('.page');
  if (!rep.includes('Short ₱2.50')) throw new Error('manager should see shortage');
  if (!rep.includes('Cancelled order before saving')) throw new Error('manager should see cancelled order');
  if (!rep.includes('Voided order') || !rep.includes('approved by Owner')) throw new Error('manager should see approved void');
  await shot('12-activity');
  await click('[data-a=logout]');
  await pin('0000');
  await page.waitForSelector('#start-cash');

  // Portrait tablet: no sideways scrolling
  await page.setViewportSize({ width: 820, height: 1180 });
  await shot('10-portrait');
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error('horizontal overflow in portrait');

  if (errors.length) throw new Error('console errors: ' + errors.join(' | '));
  console.log('E2E passed');
  await browser.close();
})().catch((e) => { console.error('E2E FAILED:', e.message, e.stack.split('\n').find((l) => l.includes('e2e.js'))); process.exit(1); });
