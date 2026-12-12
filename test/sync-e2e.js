// Two devices (separate browser contexts = separate storage) syncing through a simulated Firebase.
// Run: node test/sync-e2e.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

(async () => {
  const browser = await chromium.launch();
  const cloud = new Map(); // "coll/id" -> data
  const pages = [];
  const errors = [];
  const mock = fs.readFileSync(path.join(__dirname, 'mock-firebase.js'), 'utf8');
  const url = 'file://' + path.resolve(__dirname, '../index.html');
  const CONFIG = 'const firebaseConfig = {\n  apiKey: "AIzaTest",\n  authDomain: "nomnomgo-test.firebaseapp.com",\n  projectId: "nomnomgo-test",\n  appId: "1:1:web:1"\n};';

  async function device(name) {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.route('https://www.gstatic.com/firebasejs/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: mock }));
    await ctx.exposeBinding('__fsSet', async (src, coll, id, data) => {
      cloud.set(coll + '/' + id, data);
      for (const p of pages) if (!p.isClosed()) await p.evaluate(([c, i, d]) => window.__fsNotify && window.__fsNotify(c, i, d), [coll, id, data]).catch(() => {});
    });
    await ctx.exposeBinding('__fsDel', async (src, coll, id) => { cloud.delete(coll + '/' + id); });
    await ctx.exposeBinding('__fsGet', async (src, coll) => [...cloud.entries()].filter(([k]) => k.startsWith(coll + '/') && !k.slice(coll.length + 1).includes('/')).map(([k, data]) => ({ id: k.slice(coll.length + 1), data })));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(name + ': ' + e.message));
    pages.push(p);
    await p.goto(url);
    return p;
  }
  const login = async (p, role, pin) => {
    await p.click(`[data-a=login-role][data-v=${role}]`);
    for (const d of pin) await p.click(`[data-a=pin][data-v="${d}"]`);
  };
  const connect = async (p, pass) => {
    await p.click('[data-a=nav][data-v=settings]');
    await p.fill('#sync-email', 'shop@nomnomgo.test');
    await p.fill('#sync-pass', pass);
    await p.click('[data-a=sync-connect]');
  };
  const fail = (m) => { throw new Error(m); };

  // Tablet: owner renames the shop and adds a cashier, then connects (cloud is empty, so it uploads).
  const tab = await device('tablet');
  await login(tab, 'manager', '1234');
  await tab.click('[data-a=nav][data-v=settings]');
  await tab.fill('[data-set=businessName]', 'Seoul-full Bites');
  await tab.dispatchEvent('[data-set=businessName]', 'change');
  await connect(tab, 'wrong');
  await tab.waitForSelector('text=Wrong email or password.');
  await tab.waitForSelector('.sync-banner'); // every screen shows a red "not syncing" strip
  // After an error the form stays open; a phone-typed email with spaces/capitals still works.
  await tab.fill('#sync-email', ' Shop@NomNomGo.test\u200B ');
  await tab.fill('#sync-pass', 'secret');
  await tab.click('[data-a=sync-connect]');
  await tab.waitForSelector('text=Connected');
  await tab.waitForTimeout(300);
  if (!cloud.has('shops/main/meta/settings') || cloud.get('shops/main/meta/settings').businessName !== 'Seoul-full Bites') fail('tablet should upload its settings: ' + [...cloud.keys()].join(',') + ' ' + (cloud.get('shops/main/meta/settings') || {}).businessName);

  // Kitchen phone: brand-new device. It must download the shop's settings, not overwrite them.
  const phone = await device('phone');
  await login(phone, 'manager', '1234');
  await connect(phone, 'secret');
  await phone.waitForSelector('text=Connected');
  await phone.waitForTimeout(200);
  const name = await phone.inputValue('[data-set=businessName]');
  if (name !== 'Seoul-full Bites') fail('new device should take the cloud settings, got ' + name);
  if (cloud.get('shops/main/meta/settings').businessName !== 'Seoul-full Bites') fail('new device overwrote the cloud settings');
  await phone.click('[data-a=logout]');
  await login(phone, 'kitchen', ''); // kitchen logs in without a PIN
  await phone.waitForSelector('.ktabs');
  // The kitchen phone's clock runs an hour fast: the cashier's later changes must still win.
  await phone.evaluate(() => { const real = Date.now; Date.now = () => real() + 3600e3; });

  // Cashier on the tablet sells a dine-in order on card 4 -> appears on the phone as NEW.
  await tab.click('[data-a=logout]');
  await login(tab, 'cashier', '0000');
  await tab.fill('#start-cash', '1000'); await tab.click('[data-a=open-shift]');
  await tab.click('.item >> nth=1');
  await tab.click('[data-a=charge]'); // first card order of the day -> card 1
  await tab.click('[data-a=pay-confirm]'); await tab.click('.modal [data-a=close-modal].btn.primary');
  await phone.waitForSelector('.kcard.k-new', { timeout: 5000 });
  // Kitchen accepts, prepares, marks ready -> tablet sees it.
  await phone.click('.kcard.k-new [data-a=k-step]');
  await phone.click('[data-a=k-tab][data-v=cooking]');
  await phone.click('.kcard.k-cooking [data-a=k-step]');
  await tab.click('[data-a=nav][data-v=tickets]');
  await tab.waitForFunction(() => /Kitchen: Ready/.test(document.querySelector('.card-tile[data-v="1"]').textContent), null, { timeout: 5000 });
  // Cashier completes -> kitchen board clears.
  await tab.click('[data-a=table-tile][data-v="1"]'); await tab.click('[data-a=free-card]');
  await phone.waitForFunction(() => !document.querySelector('.kcard'), null, { timeout: 5000 });
  // Owner clears all history on the tablet -> cloud and the kitchen phone are cleared too; menu stays.
  await tab.click('[data-a=logout]');
  await login(tab, 'manager', '1234');
  await tab.click('[data-a=nav][data-v=settings]');
  // First a partial clear: an older order (5 hours ago) must survive "Last 1 hour"; the recent ones go everywhere.
  await tab.evaluate(() => { const D = window.NNG.D; const t = Date.now() - 5 * 3600e3;
    D.orders.push({ id: 'old1', no: 99, table: '', type: 'Take out', status: 'paid', lines: [], payments: [], totals: { subtotal: 0, discount: 0, service: 0, gst: 0, total: 0 }, createdAt: t, paidAt: t });
    window.Sync.push(D); });
  await tab.waitForTimeout(400);
  await tab.click('[data-a=clear-sales]'); await tab.click('[data-a=ch-pick][data-v=h1]'); await tab.click('[data-a=ch-go]'); await tab.click('[data-a=confirm-yes]');
  await tab.waitForTimeout(600);
  const ids = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('nomnomgo-pos-v1')).orders.map((o) => o.id));
  const tabIds = await ids(tab), phoneIds = await ids(phone);
  if (tabIds.join() !== 'old1' || phoneIds.join() !== 'old1') fail('partial clear: tablet ' + tabIds + ' phone ' + phoneIds);
  const cloudOrders = [...cloud.keys()].filter((k) => /\/orders\//.test(k));
  if (cloudOrders.length !== 1 || !/old1/.test(cloudOrders[0])) fail('partial clear cloud: ' + cloudOrders.join(','));
  // Then everything.
  await tab.click('[data-a=clear-sales]'); await tab.click('[data-a=ch-pick][data-v=all]'); await tab.click('[data-a=ch-go]'); await tab.click('[data-a=confirm-yes]');
  await tab.waitForTimeout(500);
  const left = [...cloud.keys()].filter((k) => /\/(orders|kitchen|shifts|audit)\//.test(k));
  if (left.length) fail('cloud still has history: ' + left.join(','));
  const phoneData = await phone.evaluate(() => JSON.parse(localStorage.getItem('nomnomgo-pos-v1')));
  if (phoneData.orders.length || phoneData.kitchen.length || phoneData.shifts.length) fail('kitchen phone still has history');
  if (!phoneData.items.length) fail('menu should stay');
  await phone.reload(); await phone.waitForTimeout(500);
  const again = await phone.evaluate(() => JSON.parse(localStorage.getItem('nomnomgo-pos-v1')).orders.length);
  if (again) fail('history came back after reload');

  if (errors.length) fail('page errors: ' + errors.join(' | '));
  console.log('SYNC E2E passed');
  await browser.close();
})().catch((e) => { console.error('SYNC E2E FAILED:', e.message); process.exit(1); });
