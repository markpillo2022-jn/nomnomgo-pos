// Cashier stays signed in through reloads and the back button; petty cash is asked only when no shift is open.
// Run: node test/session-e2e.js
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  const fail = (m) => { throw new Error(m); };
  const url = 'file://' + path.resolve(__dirname, '../index.html');
  const login = async (role, pin) => { await p.click(`[data-a=login-role][data-v=${role}]`); for (const d of pin) await p.click(`[data-a=pin][data-v="${d}"]`); };

  await p.goto(url);
  await login('cashier', '0000');
  await p.fill('#start-cash', '1500'); await p.click('[data-a=open-shift]');
  await p.click('.item >> nth=0'); await p.click('.item >> nth=0');

  // App closed by the phone / reloaded: still signed in, order still there.
  await p.reload();
  if (await p.$('[data-a=login-role]')) fail('asked to log in again after reload');
  if (!(await p.$('.register'))) fail('not back on the Register after reload');
  const badge = await p.textContent('.qty-badge');
  if (badge.trim() !== '2') fail('unsaved order lost after reload, badge=' + badge);

  // Back button: open the order sheet, press back -> sheet closes, app stays.
  await p.click('[data-a=cart]');
  await p.goBack();
  await p.waitForTimeout(200);
  if (await p.$('.ticket.open')) fail('back did not close the order sheet');
  await p.goBack();
  await p.waitForTimeout(200);
  if (!(await p.$('.register'))) fail('back button left the app');

  // No VAT line on the order panel.
  await p.click('[data-a=cart]');
  if (/VAT/.test(await p.textContent('.totals'))) fail('VAT line still shown');
  await p.click('[data-a=cart-close]');

  // Log out on purpose -> login screen, even after reload.
  await p.click('[data-a=logout]');
  await p.reload();
  if (!(await p.$('[data-a=login-role]'))) fail('still signed in after Log out');

  // Log in again: the shift is still open, so no petty-cash prompt.
  await login('cashier', '0000');
  if (await p.$('#start-cash')) fail('asked for petty cash again while the shift is open');
  if (!(await p.$('.register'))) fail('should go straight to Register');

  // Owner: locks as soon as the app is hidden or closed; PIN returns to the same screen.
  await p.click('[data-a=logout]');
  await login('manager', '1234');
  await p.click('[data-a=nav][data-v=reports]');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  if (!(await p.$('[data-a=unlock-pin]'))) fail('owner not locked when app hidden');
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); });
  for (const d of '9999') await p.click(`[data-a=unlock-pin][data-v="${d}"]`);
  if (!(await p.$('[data-a=unlock-pin]'))) fail('wrong PIN unlocked the owner');
  for (const d of '1234') await p.click(`[data-a=unlock-pin][data-v="${d}"]`);
  if (!(await p.$('[data-a=nav][data-v=reports].active'))) fail('owner not back on Reports after unlock');
  await p.reload();
  if (!(await p.$('[data-a=unlock-pin]'))) fail('owner not locked after the app was closed');
  for (const d of '1234') await p.click(`[data-a=unlock-pin][data-v="${d}"]`);
  if (!(await p.$('[data-a=nav][data-v=reports].active'))) fail('owner not back on Reports after reopening');

  if (errors.length) fail('page errors: ' + errors.join(' | '));
  console.log('SESSION E2E passed');
  await b.close();
})().catch((e) => { console.error('SESSION E2E FAILED:', e.message); process.exit(1); });
