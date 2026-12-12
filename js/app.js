/* NomNomGo POS — main app. Plain JavaScript, no build step. */
(function () {
  'use strict';

  const APP_VERSION = '12 Dec 2026 · 63';
  const D = Store.load();
  if (Store.applyMenuLayout(D)) Store.save(D);
  // One-time Owner PIN reset (2 Dec 2026): the tablet's owner PIN stopped working after a PIN change. Sets the Owner back
  // to 1234 on every device once; the cloud copy carries pinReset so a device that updates later doesn't undo a new PIN.
  const PIN_RESET = 1;
  function resetOwnerPin() {
    if ((D.pinReset || 0) >= PIN_RESET) return false;
    let o = D.staff.find((p) => p.id === 's_owner');
    if (!o) { o = { id: 's_owner', name: 'Owner', pin: '', role: 'manager' }; D.staff.push(o); }
    o.pin = '1234'; o.role = 'manager'; delete o.active;
    D.pinReset = PIN_RESET;
    return true;
  }
  if (resetOwnerPin()) Store.save(D);
  // VAT removed from the POS (Mark, 2 Dec 2026): tax rate 0 once on every device. It can be turned back on in Settings > Tax.
  function removeVat() {
    // 2: no service charge either (Mark: charge exactly the register price, nothing added).
    if ((D.settings.vatOff || 0) >= 2) return false;
    D.settings.gstRate = 0; D.settings.serviceRate = 0; D.settings.vatOff = 2;
    return true;
  }
  if (removeVat()) Store.save(D);
  // Mark (2 Dec 2026): everything timed in before 3 Dec 2026 was testing, so it is wiped (also synced in js/sync.js).
  function dropTestAttendance() {
    const cut = Sync.ATT_BEFORE || Date.parse('2026-12-03T00:00:00+08:00'), n = (D.attendance || []).length;
    D.attendance = (D.attendance || []).filter((r) => (r.createdAt || r.in || 0) >= cut);
    return D.attendance.length !== n;
  }
  if (dropTestAttendance()) Store.save(D);
  // Attendance staff (Mark, 2 Dec 2026). Fixed ids so every device starts with the same three people.
  if (!Array.isArray(D.settings.crew)) { D.settings.crew = [{ id: 'p_joy', name: 'Joy', pin: '' }, { id: 'p_winnie', name: 'Winnie', pin: '' }, { id: 'p_jane', name: 'Jane', pin: '' }]; Store.save(D); }
  if (!Array.isArray(D.attendance)) D.attendance = [];
  const uid = Store.uid;
  const money = (n) => Calc.money(n, D.settings.currency);
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const persist = () => {
    if (!Store.save(D)) toast('Could not save. Storage may be full: export a backup in Settings.');
    if (self.Sync) Sync.push(D);
  };
  // Kitchen orders that were never marked Served (e.g. from an earlier day) would stay on the kitchen screen forever,
  // because the cashier's Orders tab only shows today's cards. Clear them once they are 12 hours old.
  // They are NOT counted as served (no servedAt), and they do not show on the kitchen SERVED tab.
  const STALE_KITCHEN_MS = 12 * 3600e3;
  function clearStaleKitchen() {
    const cut = Date.now() - STALE_KITCHEN_MS;
    let n = 0;
    (D.kitchen || []).forEach((k) => {
      if (k.status !== 'done' && (k.createdAt || 0) < cut) { k.status = 'done'; k.doneAt = Date.now(); k.autoCleared = true; n++; }
    });
    return n;
  }

  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => { d = new Date(d); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const fmtTime = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const fmtDay = (k) => new Date(k + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtDateTime = (t) => { const d = new Date(t); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${fmtTime(t)}`; };
  const orderNo = (o) => '#' + String(o.no).padStart(3, '0');

  const UI = {
    user: null,
    screen: 'register',
    cat: D.categories[0] && D.categories[0].id,
    search: '',
    ticket: null,
    modal: null,
    pin: '',
    itemsTab: 'items',
    report: { range: 'day', anchor: dayKey(), from: dayKey(), to: dayKey() },
    receiptsDay: dayKey(),
  };

  function newTicket(extra) {
    return Object.assign({ id: null, type: D.settings.diningOptions[0] || 'Dine in', table: null, customer: '', lines: [], discount: null, payments: [] }, extra || {});
  }
  UI.ticket = newTicket();

  const isMgr = () => UI.user && UI.user.role === 'manager';
  const isKitchen = () => UI.user && UI.user.role === 'kitchen';
  // Kitchen steps: new (just paid, phone rings) -> waiting (accepted, in the queue) -> preparing -> ready -> done (cashier tapped Served)
  const K_STEPS = { new: 'New', waiting: 'Cooking', preparing: 'Cooking', ready: 'Ready', done: 'Served' };
  const kitchenOf = (o) => D.kitchen.filter((k) => k.orderId === o.id).sort((a, b) => a.createdAt - b.createdAt).pop();
  const settings = () => D.settings;
  const calcSettings = () => ({ gstRate: +D.settings.gstRate || 0, gstInclusive: !!D.settings.gstInclusive, serviceRate: +D.settings.serviceRate || 0, serviceOnTakeaway: !!D.settings.serviceOnTakeaway });
  const calcType = (o) => (/dine/i.test(o.type) ? 'dine-in' : 'takeaway');
  const totalsOf = (o) => Calc.totals({ type: calcType(o), lines: o.lines, discount: o.discount }, calcSettings());
  const balanceOf = (o) => Calc.fromCents(Calc.toCents(totalsOf(o).total) - Calc.toCents(Calc.paid(o)));
  const openShift = () => D.shifts.find((s) => !s.closedAt);
  const openOrders = () => D.orders.filter((o) => o.status === 'open');
  const catById = (id) => D.categories.find((c) => c.id === id);
  const groupById = (id) => D.groups.find((g) => g.id === id);
  const itemById = (id) => D.items.find((i) => i.id === id);

  // Each order gets a numbered card (1-30) that the customer holds until the food is served.
  // A card is in use while its order is unpaid, or paid but still on the kitchen screen.
  function cardUse(card, exceptId) {
    if (!card) return null;
    const o = D.orders.find((x) => x.table === card && x.id !== exceptId && (x.status === 'open' ||
      (x.status === 'paid' && !x.servedAt && x.paidAt > Date.now() - 12 * 3600e3)));
    return o ? { order: o, state: o.status === 'open' ? 'unpaid' : 'preparing' } : null;
  }
  // Cards are reused during the day: the 2nd order on card 1 is "1B", the 3rd "1C", and so on.
  const ROUND = ['', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
  function cardOrdersOn(card, day) {
    return D.orders.filter((x) => x.table === card && x.status !== 'void' && dayKey(x.createdAt) === day).sort((a, b) => a.createdAt - b.createdAt);
  }
  // Cards are handed out in order, whatever the order type: the day's 1st card order gets card 1,
  // the 2nd card 2 ... the 30th card 30, then 1B, 2B ... 30B, then 1C ... (o.cardSeq = position that day).
  const cardCount = () => +settings().cards || 30;
  function nextCard(t) {
    const day = dayKey();
    const today = D.orders.filter((x) => x.table && x.status !== 'void' && x.id !== (t && t.id) && dayKey(x.createdAt) === day);
    let seq = Math.max(today.length, ...today.map((x) => x.cardSeq || 0), 0);
    const n = cardCount();
    for (let tries = 0; tries < n; tries++) { // skip a card someone is still holding
      seq += 1;
      const card = String(((seq - 1) % n) + 1);
      if (!cardUse(card, t && t.id)) return { table: card, cardSeq: seq };
    }
    seq += 1;
    return { table: String(((seq - 1) % n) + 1), cardSeq: seq };
  }
  function assignCard(t) {
    if (!needsCard(t) || t.table) return;
    Object.assign(t, nextCard(t));
  }
  function cardTag(card, o) {
    if (!card) return '';
    if (o && o.cardSeq) { const r = Math.floor((o.cardSeq - 1) / cardCount()); return card + (ROUND[r] !== undefined ? ROUND[r] : '+' + r); }
    const day = dayKey(o && o.createdAt ? o.createdAt : Date.now());
    const list = cardOrdersOn(String(card), day);
    let i = o && o.id ? list.findIndex((x) => x.id === o.id) : -1;
    if (i < 0) i = list.length; // not saved yet: the next round
    return card + (ROUND[i] !== undefined ? ROUND[i] : '+' + i);
  }
  const cardLabel = (c, o) => `Card ${cardTag(c, o)}`;
  const mins = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  // Live waiting time, e.g. 4:07 or 1:02:30
  const clock = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, x = t % 60; return (h ? h + ':' + pad2(m) : m) + ':' + pad2(x); };
  const typeClass = (t) => (/dine/i.test(t) ? 'dine' : /take/i.test(t) ? 'take' : /quick/i.test(t) ? 'quick' : 'deliv');
  // Only dine-in orders get a card. Take out, delivery and quick walk-in sales are called by order number.
  // Every order gets a card, except a Quick order (e.g. a walk-in buying a drink): no card, no waiting.
  const isQuick = (t) => /quick/i.test((t && t.type) || t || '');
  const needsCard = (t) => !isQuick(t);
  // Quick orders have their own daily count: Quick order 001, 002, ...
  function quickNo(o) {
    const day = dayKey(o.createdAt || Date.now());
    const list = D.orders.filter((x) => isQuick(x) && x.status !== 'void' && dayKey(x.createdAt) === day).sort((a, b) => a.createdAt - b.createdAt);
    const i = list.findIndex((x) => x.id === o.id);
    return String((i < 0 ? list.length : i) + 1).padStart(3, '0');
  }

  function nextOrderNo() {
    const t = dayKey();
    if (D.seq.date !== t) D.seq = { date: t, n: 0 };
    D.seq.n += 1;
    return D.seq.n;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------------- Rendering ---------------- */

  // Replacing the DOM can blur a focused input, which fires 'change' and asks for another render.
  // Defer nested renders instead of re-entering innerHTML.
  let rendering = false;
  function render() {
    if (rendering) { setTimeout(render, 0); return; }
    rendering = true;
    try { renderNow(); } finally { rendering = false; }
    saveSession();
  }

  // Stay signed in until the person taps Log out: survives the back button, switching apps,
  // the phone closing the app in the background, and reloads. The unsaved order is kept too.
  // Owner/manager too (Mark, 7 Dec 2026): a refresh or switching apps no longer asks for the PIN again.
  // The owner signs out with the Log out button. (The lock screen code stays for an old saved state.)
  const SESSION_KEY = 'nomnomgo-session';
  const MGR_IDLE_MS = 60 * 1000;
  let lastTouch = Date.now();
  function lockOwner() {
    if (!isMgr() || UI.locked) return;
    UI.locked = true; UI.pin = '';
    render();
  }
  function lockView() {
    const dots = [0, 1, 2, 3].map((i) => `<i class="${i < UI.pin.length ? 'on' : ''}"></i>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
    return `<div class="login"><div class="login-box">
      <h1>NomNom<span>Go</span></h1>
      <div style="font-weight:700;margin-top:4px">🔒 Locked · ${esc(UI.user.name)}</div>
      <div class="muted">Enter your PIN to continue where you left off</div>
      <div class="dots" id="dots">${dots}</div>
      <div class="pad">${keys.map((k) => `<button data-a="unlock-pin" data-v="${k}">${k}</button>`).join('')}</div>
      <button class="btn ghost" style="margin-top:14px" data-a="logout">Switch user</button>
    </div></div>`;
  }
  function saveSession() {
    try {
      if (!UI.user) { localStorage.removeItem(SESSION_KEY); return; }
      localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: UI.user.id, screen: UI.screen, cat: UI.cat, ticket: UI.ticket, receiptsDay: UI.receiptsDay, report: UI.report, itemsTab: UI.itemsTab, at: Date.now() }));
    } catch (e) { /* storage full or blocked: nothing to do */ }
  }
  function restoreSession() {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
      if (!s) return;
      const who = D.staff.find((p) => p.id === s.userId && p.active !== false);
      if (!who) return localStorage.removeItem(SESSION_KEY);
      UI.user = who;
      ['receiptsDay', 'report', 'itemsTab'].forEach((k) => { if (s[k]) UI[k] = s[k]; });
      UI.screen = s.screen || 'register';
      if (s.cat && catById(s.cat)) UI.cat = s.cat;
      if (s.ticket && Array.isArray(s.ticket.lines)) UI.ticket = s.ticket;
    } catch (e) { /* ignore a damaged session */ }
  }

  const MANAGER_SCREENS = ['receipts', 'reports', 'items', 'settings'];

  // Audit trail the manager sees in Reports: anything that could hide or reduce a sale.
  function audit(action, details, amount, approvedBy) {
    const by = UI.user ? UI.user.name : '';
    D.audit.push({ id: uid('a_'), at: Date.now(), by, action, details: details || '', amount: amount || 0, approvedBy: approvedBy && approvedBy !== by ? approvedBy : '' });
  }

  // Ask a manager to type their PIN before doing something sensitive. Managers themselves skip the prompt.
  // fn receives the approving manager's name.
  function withManager(reason, fn) {
    if (isMgr()) return fn(UI.user.name);
    UI.modal = { type: 'mgrPin', pin: '', reason, fn, prev: UI.modal };
    render();
  }

  // Refunds recorded on an order (older full refunds are read as one refund of the whole order).
  function refundsOf(o) {
    if (o.refunds) return o.refunds;
    if (o.status === 'refunded') return [{ at: o.refundedAt, by: o.refundedBy, amount: o.totals.total, method: ((o.payments || [])[0] || {}).method || 'Cash', shiftId: o.refundShiftId, items: o.lines.map((l, idx) => ({ idx, qty: l.qty, name: l.name })) }];
    return [];
  }
  const refundedQty = (o, idx) => refundsOf(o).reduce((s, r) => s + r.items.filter((x) => x.idx === idx).reduce((a, x) => a + x.qty, 0), 0);

  function renderNow() {
    const app = $('#app');
    if (!UI.user) { app.innerHTML = loginView(); renderModal(); return; }
    if (UI.locked) { app.innerHTML = lockView(); $('#modal-root').innerHTML = ''; return; }
    const screens = { register: registerView, tickets: ticketsView, quick: quickView, attendance: attendanceAdminView, kitchen: kitchenView, receipts: receiptsView, shift: shiftView, reports: reportsView, items: itemsView, settings: settingsView };
    if (UI.override && Date.now() > UI.override.until) UI.override = null;
    if (isKitchen()) UI.screen = 'kitchen';
    else if (!isMgr()) {
      if (!['register', 'shift', 'tickets', 'quick'].includes(UI.screen)) UI.screen = 'register';
      if (!openShift() && !(UI.modal && UI.modal.type === 'shiftClosed')) UI.screen = 'shift';
    }
    const view = screens[UI.screen] || registerView;
    const scrollEl = $('.page, .items', app);
    const scroll = scrollEl ? scrollEl.scrollTop : 0;
    app.innerHTML = topbar() + syncBanner() + view();
    const again = $('.page, .items', app);
    if (again && UI._keepScroll) again.scrollTop = scroll;
    UI._keepScroll = false;
    renderModal();
  }

  function topbar() {
    const open = openOrders().length;
    if (isKitchen()) {
      return `<div class="topbar">
        <div class="logo">NomNom<span>Go</span></div>
        <button class="nav-btn active">Kitchen</button>
        <div class="spacer"></div>
        <span class="who"><i class="offline-dot ${navigator.onLine ? '' : 'off'}"></i>${esc(UI.user.name)}</span>
        <button class="nav-btn" data-a="logout">Log out</button>
      </div>`;
    }
    if (!isMgr()) {
      const sh = openShift();
      return `<div class="topbar cashier">
        <div class="logo">NomNom<span>Go</span></div>
        ${sh ? `<button class="nav-btn ${UI.screen === 'register' ? 'active' : ''}" data-a="nav" data-v="register">Register</button>
        <button class="nav-btn ${UI.screen === 'tickets' ? 'active' : ''}" data-a="nav" data-v="tickets">Orders</button>
        <button class="nav-btn ${UI.screen === 'quick' ? 'active' : ''}" data-a="nav" data-v="quick">Quick orders</button>` : ''}
        <div class="spacer"></div>
        <span class="who"><i class="offline-dot ${navigator.onLine ? '' : 'off'}"></i>${esc(UI.user.name)}</span>
        ${sh ? `<button class="nav-btn ${UI.screen === 'shift' ? 'active' : ''}" data-a="nav" data-v="shift">End shift</button>` : ''}
        <button class="nav-btn" data-a="logout">Log out</button>
      </div>`;
    }
    const k = D.kitchen.filter((t) => t.status !== 'done').length;
    const nav = [
      ['register', 'Register'],
      ['tickets', 'Orders', open],
      ['quick', 'Quick orders'],
      ['kitchen', 'Kitchen', k],
      ['shift', 'Shift'],
    ];
    if (!isMgr()) nav.push(['receipts', 'Receipts 🔒']);
    if (isMgr()) nav.push(['receipts', 'Receipts'], ['reports', 'Reports'], ['attendance', 'Attendance'], ['items', 'Items'], ['settings', 'Settings']);
    return `<div class="topbar">
      <div class="logo">NomNom<span>Go</span></div>
      ${nav.map(([s, label, b]) => `<button class="nav-btn ${UI.screen === s ? 'active' : ''}" data-a="nav" data-v="${s}">${label}${b ? `<span class="badge">${b}</span>` : ''}</button>`).join('')}
      <div class="spacer"></div>
      <span class="who"><i class="offline-dot ${navigator.onLine ? '' : 'off'}" title="${navigator.onLine ? 'Online' : 'Offline: still working, data saved on this tablet'}"></i>${esc(UI.user.name)}</span>
      <button class="nav-btn" data-a="logout">Log out</button>
    </div>`;
  }

  // A red strip on every screen when this device is not sharing orders with the others (Mark, 12 Dec 2026:
  // the kitchen phone stopped getting orders and nobody could see why).
  function syncBanner() {
    if (!self.Sync) return '';
    const st = Sync.state();
    let msg = '';
    if (!Sync.config()) msg = isMgr() ? 'This device is not connected to the other devices. Connect it in Settings &gt; Sync between devices.' : 'This device is not connected to the other devices, so orders are not shared. Ask the owner to connect it.';
    else if (!navigator.onLine) msg = 'No internet. Orders are not reaching the other devices. Check the Wi-Fi or mobile data.';
    else if (st.status === 'error') msg = 'Not syncing with the other devices: ' + esc(st.message);
    if (!msg) return '';
    return `<div class="sync-banner"><span>⚠️ ${msg}</span>${Sync.config() ? '<button data-a="sync-retry">Try again</button>' : ''}</div>`;
  }

  function loginView() {
    if (!UI.loginRole) {
      return `<div class="login"><div class="login-box">
        <h1>NomNom<span>Go</span></h1>
        <div class="muted" style="margin:6px 0 18px">Who is logging in?</div>
        <div class="role-pick">
          <button data-a="login-role" data-v="cashier"><span class="ic">🧾</span>Cashier</button>
          <button data-a="login-role" data-v="kitchen"><span class="ic">🍳</span>Kitchen</button>
          <button data-a="login-role" data-v="attendance" class="att-btn"><span class="ic">🕘</span>Attendance<small>Time in / Time out</small></button>
          <button data-a="login-role" data-v="manager"><span class="ic">🔑</span>Owner / Manager</button>
        </div>
        <div class="muted" style="font-size:12px;margin-top:14px">Version ${APP_VERSION}</div>
      </div></div>`;
    }
    if (UI.loginRole === 'attendance') return attendanceView();
    const dots = [0, 1, 2, 3].map((i) => `<i class="${i < UI.pin.length ? 'on' : ''}"></i>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
    return `<div class="login"><div class="login-box">
      <button class="btn small ghost login-back" data-a="login-role" data-v="">‹ Back</button>
      <h1>NomNom<span>Go</span></h1>
      <div style="font-weight:700;margin-top:4px">${UI.loginRole === 'manager' ? 'Owner / Manager login' : UI.loginRole === 'kitchen' ? 'Kitchen login' : 'Cashier login'}</div>
      <div class="muted">Enter your 4-digit PIN</div>
      <div class="dots" id="dots">${dots}</div>
      <div class="pad">${keys.map((k) => `<button data-a="pin" data-v="${k}">${k}</button>`).join('')}</div>
      <div class="muted" style="font-size:12px;margin-top:14px">Version ${APP_VERSION}</div>
    </div></div>`;
  }

  /* ----- Attendance (time in / time out). Staff see only their own button; records are for the owner. ----- */

  const crew = () => D.settings.crew || [];
  // The person's open record (timed in, not out yet) from the last 18 hours, if any.
  const openAtt = (pid) => D.attendance.filter((a) => a.person === pid && !a.out && Date.now() - a.in < 18 * 3600e3).sort((a, b) => b.in - a.in)[0];
  function attendanceView() {
    const m = UI.att || { step: 'pick' };
    const p = crew().find((x) => x.id === m.person);
    const now = new Date();
    const clockNow = `<div class="att-clock">${fmtTime(now)}</div><div class="muted">${WDAYS_LONG[now.getDay()]}, ${now.getDate()} ${MONTH_NAMES[now.getMonth()]}</div>`;
    let body;
    if (m.step === 'done') {
      body = `<div class="att-done ${m.tone}"><div class="big">✓</div><div class="who">${esc(m.name)}</div><div>${esc(m.label)} at <strong>${fmtTime(m.at)}</strong></div></div>`;
    } else if (m.step === 'action' && p) {
      // Mark (2 Dec 2026): breaks are one button each with a fixed length. Pressing it counts the whole break
      // (lunch 30 min, coffee 30 min) and it ends by itself, so cutting a break short can't add work time.
      const r = openAtt(p.id), br = r && onBreak(r), c = payCfg();
      const taken = (kind) => r && breaksOf(r).find((b) => b.kind === kind);
      const lt = taken('lunch'), ct = taken('coffee');
      const btns = [
        ['in', 'TIME IN', 'g', !r, r ? `done ${fmtTime(r.in)}` : 'start of day'],
        ['out', 'TIME OUT', 'r', r && !br, 'end of day'],
        ['lunch', 'LUNCH BREAK', 'o', r && !br && !lt, lt ? `taken ${fmtTime(lt.out)}–${fmtTime(lt.in)}` : `${breakLen(c.lunch)}`],
        ['coffee', 'COFFEE BREAK', 'br', r && !br && !ct, ct ? `taken ${fmtTime(ct.out)}–${fmtTime(ct.in)}` : `${breakLen(c.coffee)}`],
      ];
      const status = !r ? '<div class="att-status idle">Not timed in yet</div>'
        : br ? `<div class="att-status brk">${br.kind === 'lunch' ? 'On lunch break' : 'On coffee break'} until ${br.in ? fmtTime(br.in) : '?'}</div>`
        : `<div class="att-status">Working since ${fmtTime(r.in)} · ${hrs(workedMs(r))}</div>`;
      body = `<button class="btn small ghost login-back" data-a="att-back">‹ Back</button><div class="att-hi">Hi ${esc(p.name)}!</div>${clockNow}${status}
        <div class="att-grid">${btns.map(([k, l, c, on, sub]) => `<button class="att-b ${on ? c : 'off'}" ${on ? `data-a="att-punch" data-v="${k}"` : 'disabled'}>${l}<small>${sub}</small></button>`).join('')}</div>
        <div class="muted" style="margin-top:10px;font-size:13px">Grey buttons can't be tapped right now.</div>`;
    } else {
      body = `<button class="btn small ghost login-back" data-a="login-role" data-v="">‹ Back</button>
        <div style="font-weight:800;font-size:20px;margin-top:4px">Attendance</div>${clockNow}
        <div class="muted" style="margin:10px 0 8px">Tap your name</div>
        <div class="att-names">${crew().map((x) => `<button data-a="att-person" data-v="${x.id}">${esc(x.name)}</button>`).join('') || '<div class="muted">No staff yet. The owner adds names in Settings.</div>'}</div>`;
    }
    return `<div class="login"><div class="login-box att-box">${m.step === 'action' ? '' : '<h1>NomNom<span>Go</span></h1>'}${body}</div></div>`;
  }
  const WDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const hrs = (ms) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  // Worked time of one record: time in to time out (or now), minus the lunch and coffee breaks.
  const breaksOf = (x) => x.breaks || [];
  // On a break: an old-style break with no end yet, or a fixed break whose end time hasn't come.
  const onBreak = (x, now = Date.now()) => breaksOf(x).find((b) => !b.in || b.in > now);
  const breakLen = (m) => (m % 60 ? (m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`) : `${m / 60} hour${m === 60 ? '' : 's'}`);
  function workedMs(x, now = Date.now()) {
    if (!x.in) return 0;
    const end = x.out || now;
    // Lunch and coffee breaks are not work time (Mark, 2 Dec 2026).
    const lunch = breaksOf(x).reduce((t, b) => t + Math.max(0, Math.min(b.in || end, end) - b.out), 0);
    return Math.max(0, end - x.in - lunch);
  }
  const breakText = (x, kind) => breaksOf(x).filter((b) => b.kind === kind).map((b) => `${fmtTime(b.out)}–${b.in ? fmtTime(b.in) + (b.in > Date.now() ? ' <span class="att-live">on break</span>' : '') : '<span class="att-live">now</span>'}`).join('<br>') || '-';
  function attStatus(x) {
    if (x.out) return '<span class="pill">Timed out</span>';
    const b = onBreak(x);
    if (b) return `<span class="pill att-p-${b.kind}">${b.kind === 'lunch' ? 'On lunch' : 'Coffee break'}</span>`;
    return '<span class="pill att-p-work">Working</span>';
  }

  // Pay rules (Mark, 2 Dec 2026): ₱400 a day for the 8:00–5:00 shift, everything counted by the minute.
  // Each minute late after the start, and each minute timed out before the end, costs the penalty rate (₱1).
  // Time worked after the shift end is overtime at ₱60 an hour. All of these are editable in Settings.
  function payCfg() {
    const s = D.settings, num = (v, d) => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? d : Number(v));
    return { rate: num(s.payDaily, 400), ot: num(s.payOtHour, 60), pen: num(s.payLateMin, 1), start: s.shiftStart || '08:00', end: s.shiftEnd || '17:00', lunch: Math.max(1, num(s.lunchMins, 30)), coffee: Math.max(1, num(s.coffeeMins, 30)) };
  }
  const atClock = (t, hm) => { const d = new Date(t); const [h, m] = String(hm).split(':').map(Number); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
  function payDay(x, now = Date.now()) {
    const c = payCfg();
    if (!x || !x.in) return { late: 0, early: 0, ot: 0, pay: 0, otPay: 0, penalty: 0 };
    const s0 = atClock(x.in, c.start), s1 = atClock(x.in, c.end);
    // A record left open from an earlier day (forgot to time out) gets no overtime until the owner fixes it.
    const stale = !x.out && dayKey(x.in) !== dayKey(now);
    const end = x.out || (stale ? Math.min(s1, now) : now);
    const late = Math.max(0, Math.floor((x.in - s0) / 60000));
    const early = x.out ? Math.max(0, Math.floor((s1 - x.out) / 60000)) : 0;
    const ot = Math.max(0, Math.floor((end - Math.max(s1, x.in)) / 60000));
    const penalty = (late + early) * c.pen, otPay = Math.round(ot / 60 * c.ot * 100) / 100;
    return { late, early, ot, penalty, otPay, pay: Math.max(0, c.rate - penalty + otPay) };
  }
  const minsM = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`);
  // Pay periods: 1st–15th and 16th–end of the month.
  function payPeriod(t = Date.now()) {
    const d = new Date(t), y = d.getFullYear(), mo = d.getMonth(), first = d.getDate() <= 15;
    const a = new Date(y, mo, first ? 1 : 16).getTime(), b = first ? new Date(y, mo, 16).getTime() : new Date(y, mo + 1, 1).getTime();
    const last = new Date(b - 864e5).getDate();
    return { a, b, label: `${first ? 1 : 16}–${last} ${MONTH_NAMES[mo]} ${y}` };
  }
  // Owner-only Attendance tab, design 2 (Mark, 2 Dec 2026): one card per staff member with the day's punches,
  // a time bar, late / early out / overtime, the day's pay, and their pay so far this pay period.
  function attendanceAdminView() {
    const day = UI.attDay || dayKey();
    const d0 = new Date(day + 'T00:00'), a = d0.getTime(), b = a + 864e5;
    const isToday = day === dayKey();
    const per = payPeriod(a), c = payCfg();
    const inRange = (x, s, e) => x.in >= s && x.in < e;
    const names = [...new Set(crew().map((p) => p.name).concat(D.attendance.filter((x) => inRange(x, per.a, per.b)).map((x) => x.name)))];
    const sumPay = (rs) => rs.reduce((t, x) => { const p = payDay(x); t.pay += p.pay; t.pen += p.penalty; t.ot += p.otPay; t.otMin += p.ot; t.late += p.late + p.early; return t; }, { pay: 0, pen: 0, ot: 0, otMin: 0, late: 0 });
    const shiftMs = atClock(a, c.end) - atClock(a, c.start) || 9 * 3600e3;
    const card = (n) => {
      const recs = D.attendance.filter((x) => x.name === n && inRange(x, a, b)).sort((x, y) => x.in - y.in);
      const r = recs[recs.length - 1];
      const status = !r ? '<span class="pill">Off</span>' : !r.out && dayKey(r.in) !== dayKey() ? '<span class="pill" style="color:var(--bad)">Forgot to time out</span>' : attStatus(r);
      const day$ = sumPay(recs), p = r ? payDay(r) : null;
      const span = recs.reduce((t, x) => t + ((x.out || Date.now()) - x.in), 0);
      const otMs = Math.min(span, day$.otMin * 60000), base = Math.max(0, span - otMs);
      const prs = D.attendance.filter((x) => x.name === n && inRange(x, per.a, per.b));
      const per$ = sumPay(prs), days = new Set(prs.map((x) => dayKey(x.in))).size;
      const open = UI.attOpen === n;
      const row = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
      return `<div class="att-card${open ? ' open' : ''}" data-a="att-open" data-v="${esc(n)}">
        <div class="att-ch"><b>${esc(n)}</b>${status}</div>
        <div class="att-tl">
          ${row('Time in', r ? fmtTime(r.in) + (p.late ? ` <span class="pay-late">${p.late}m late</span>` : '') : '-')}
          ${row('Lunch', r ? breakText(r, 'lunch') : '-')}
          ${row('Coffee', r ? breakText(r, 'coffee') : '-')}
          ${row('Time out', r && r.out ? fmtTime(r.out) + (p.early ? ` <span class="pay-late">${p.early}m early</span>` : '') : '-')}
        </div>
        <div class="att-bar">${r ? `<i style="width:${Math.min(100, base / shiftMs * 100)}%;background:#2f9e44"></i><i style="width:${Math.min(30, otMs / shiftMs * 100)}%;background:#f08c00"></i>` : ''}</div>
        <div class="att-sum"><span>${r ? hrs(recs.reduce((t, x) => t + workedMs(x), 0)) : '-'}${r && !r.out ? ' <span class="att-live">live</span>' : ''}</span>
          <span>${day$.otMin ? `<span class="pay-ot">OT ${minsM(day$.otMin)}</span>` : day$.late ? `<span class="pay-late">−${money(day$.pen)}</span>` : '<span class="muted">no OT</span>'}</span>
          <strong>${r ? money(day$.pay) : money(0)}</strong></div>
        ${r && (day$.pen || day$.ot) ? `<div class="muted" style="font-size:12px;text-align:right">${money(c.rate * recs.length)}${day$.pen ? ` − ${money(day$.pen)} late/early` : ''}${day$.ot ? ` + ${money(day$.ot)} OT` : ''}</div>` : ''}
        <div class="att-per"><div class="muted" style="font-size:12px">${per.label} so far · ${days} day${days === 1 ? '' : 's'}</div>
          <div class="big">${money(per$.pay)}</div>
          <div class="muted" style="font-size:12px">${money(c.rate * prs.length)} days${per$.pen ? ` − ${money(per$.pen)} late/early` : ''} + ${money(per$.ot)} OT</div></div>
        ${open ? `<div class="att-days"><table><thead><tr><th>Day</th><th>In</th><th>Out</th><th class="num">Late</th><th class="num">OT</th><th class="num">Pay</th></tr></thead><tbody>
          ${prs.sort((x, y) => x.in - y.in).map((x) => { const q = payDay(x); const dd = new Date(x.in); return `<tr><td>${WDAYS_LONG[dd.getDay()].slice(0, 3)} ${dd.getDate()}</td><td>${fmtTime(x.in)}</td><td>${x.out ? fmtTime(x.out) : '-'}</td><td class="num">${q.late + q.early ? `<span class="pay-late">${q.late + q.early}m</span>` : '-'}</td><td class="num">${q.ot ? `<span class="pay-ot">${minsM(q.ot)}</span>` : '-'}</td><td class="num"><strong>${money(q.pay)}</strong></td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">No days yet.</td></tr>'}
          </tbody></table></div>` : `<div class="muted" style="font-size:12px;margin-top:8px;text-align:center">Tap to see every day this pay period</div>`}
      </div>`;
    };
    return `<div class="page">
      <div class="row wrap"><h2 class="grow" style="margin:0">Attendance</h2><button class="btn small" data-a="att-csv">Export CSV</button></div>
      <div class="period-nav"><button data-a="att-day" data-v="-1" aria-label="Previous day">‹</button><strong>${isToday ? 'Today, ' : WDAYS_LONG[d0.getDay()] + ', '}${d0.getDate()} ${MONTH_NAMES[d0.getMonth()]}</strong><button data-a="att-day" data-v="1" ${isToday ? 'disabled' : ''} aria-label="Next day">›</button></div>
      <div class="att-cards">${names.map(card).join('') || '<p class="muted">No staff yet. Add names in Settings.</p>'}</div>
      <p class="muted" style="font-size:13px">Pay = ${money(c.rate)} a day, minus ${money(c.pen)} for each minute late after ${fmtHM(c.start)} or timed out before ${fmtHM(c.end)}, plus ${money(c.ot)} an hour for time after ${fmtHM(c.end)}. Counted by the minute. Change these in Settings.</p>
    </div>`;
  }
  const fmtHM = (hm) => { const [h, m] = String(hm).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

  /* ----- Sale (register) ----- */

  function registerView() {
    const q = UI.search.trim().toLowerCase();
    const items = D.items.filter((i) => i.active && (q ? i.name.toLowerCase().includes(q) : i.catId === UI.cat));
    const t = UI.ticket;
    const tot = totalsOf(t);
    const s = settings();
    if (!t.lines.length) UI.cartOpen = false;
    const count = t.lines.reduce((n, l) => n + l.qty, 0);
    const shiftWarn = !openShift() ? `<div class="muted" style="font-size:13px">No shift open. <button class="btn small ghost" data-a="nav" data-v="shift">Open shift</button></div>` : '';
    const inOrder = {};
    for (const l of t.lines) inOrder[l.itemId] = (inOrder[l.itemId] || 0) + l.qty;
    const cur = catById(UI.cat);
    const searching = UI.searchOpen || q;
    const due = t.payments.length ? balanceOf(t) : tot.total;
    return `<div class="register">
      <div class="menu-pane">
        <div class="order-type">
          ${s.diningOptions.map((o) => `<button class="ot t-${typeClass(o)} ${t.type === o ? 'on' : ''}" data-a="type" data-v="${esc(o)}">${esc(o === 'Quick order' ? 'Quick' : o)}</button>`).join('')}
        </div>
        <div class="menu-body">
          <div class="cat-rail">
            <button class="rail-btn search-btn ${searching ? 'on' : ''}" data-a="search-toggle" aria-label="Search items">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>
              <span>Search</span>
            </button>
            ${D.categories.map((c) => `<button class="rail-btn cat ${!searching && UI.cat === c.id ? 'active' : ''}" style="--c:${esc(c.color)}" data-a="cat" data-v="${c.id}"><i></i><span>${esc(shortCat(c.name))}</span></button>`).join('')}
          </div>
          <div class="item-pane">
            ${searching ? `<div class="search-row"><input class="search" id="search" type="search" placeholder="Type an item name" value="${esc(UI.search)}" autocomplete="off"><button class="btn small ghost" data-a="search-toggle">Close</button></div>`
              : `<div class="pane-head"><strong>${esc(cur ? cur.name : '')}</strong><span class="muted">${items.length} items</span></div>`}
            <div class="items">
              ${items.map((i) => {
                const c = catById(i.catId);
                const col = c ? c.color : '#868e96';
                const prices = i.variants.map((v) => v.price);
                const min = Math.min(...prices), max = Math.max(...prices);
                const n = inOrder[i.id] || 0;
                return `<button class="item ${i.soldOut ? 'soldout' : ''} ${n ? 'picked' : ''}" style="--c:${esc(col)};--fg:${inkOn(col)}" data-a="item" data-v="${i.id}">
                  ${n ? `<span class="qty-badge">${n}</span>` : ''}
                  <span class="name">${esc(i.name)}</span>
                  <span class="price">${i.variablePrice ? 'Enter price' : min === max ? money(min) : `${money(min)}+`}</span>
                </button>`;
              }).join('') || `<div class="empty">No items${q ? ' match your search' : ' in this category'}.</div>`}
            </div>
          </div>
        </div>
      </div>
      <div class="cartbar ${t.lines.length ? '' : 'empty-cart'}">
        ${t.lines.length ? `<div class="cart-sum">${t.table ? `<span class="chip">${cardLabel(esc(t.table), t)}</span>` : ''}<span class="txt">${esc(t.lines.map((l) => `${l.qty}× ${l.name}`).join(' · '))}</span></div>` : ''}
        <button class="view-order" data-a="cart" ${t.lines.length ? '' : 'disabled'}>
          <span class="count">${count}</span><span class="lbl">${t.lines.length ? 'View order' : 'No items yet'}</span><span class="sum">${money(due)}</span>
        </button>
      </div>
      <div class="ticket ${UI.cartOpen ? 'open' : ''}">
        <div class="ticket-head">
          <button class="sheet-close" data-a="cart-close">‹ Back to menu</button>
          <div class="row"><strong class="grow">${t.id ? `Ticket ${orderNo(t)}` : 'New ticket'}${t.table ? ` · ${cardLabel(esc(t.table), t)}` : ''}</strong>
            ${t.customer ? `<span class="muted">${esc(t.customer)}</span>` : ''}
            <button class="btn small ghost" data-a="ticket-more">⋯</button></div>
          <div class="muted" style="font-size:13px">${esc(t.type)}</div>
          ${needsCard(t) ? `<div class="card-next">${t.table ? `Card <strong>${esc(cardTag(t.table, t))}</strong>` : `Next card: <strong>${esc((() => { const c = nextCard(t); return cardTag(c.table, c); })())}</strong>`}</div>` : ''}
          ${shiftWarn}
        </div>
        <div class="lines">
          ${t.lines.length ? t.lines.map((l, idx) => `<div class="line ${l.sent ? 'sent' : ''}" data-a="line" data-v="${idx}">
              <div class="qty">${l.qty}×</div>
              <div class="desc"><div>${esc(l.name)}${l.variant && l.variant !== 'Regular' ? ` <span class="muted">(${esc(l.variant)})</span>` : ''}</div>
                ${l.mods.length ? `<div class="mods">${l.mods.map((m) => esc(m.name) + (m.price ? ` +${money(m.price)}` : '')).join(', ')}</div>` : ''}
                ${l.note ? `<div class="note">“${esc(l.note)}”</div>` : ''}</div>
              <div class="amt">${money(Calc.fromCents(Calc.lineTotalCents(l)))}</div>
            </div>`).join('') : '<div class="empty">Tap an item to start an order.</div>'}
        </div>
        <div class="totals">
          ${tot.discount || tot.vatExempt ? `<div class="r"><span>Subtotal</span><span>${money(tot.subtotal)}</span></div>` : ''}${tot.vatExempt ? `<div class="r"><span>${esc(s.taxLabel)} exempt (SC/PWD)</span><span>−${money(tot.vatExempt)}</span></div>` : ''}${tot.discount ? `<div class="r"><span>${discountLabel(t)}</span><span>−${money(tot.discount)}</span></div>` : ''}
          ${tot.service ? `<div class="r"><span>Service charge ${s.serviceRate}%</span><span>${money(tot.service)}</span></div>` : ''}
          ${t.payments.length ? `<div class="r"><span>Paid</span><span>${money(Calc.paid(t))}</span></div>` : ''}
          <div class="r grand"><span>${t.payments.length ? 'Balance' : 'Total'}</span><span>${money(t.payments.length ? balanceOf(t) : tot.total)}</span></div>
        </div>
        <div class="ticket-actions">
          <button class="btn" data-a="clear-ticket">${t.id ? 'Close' : t.lines.length ? 'Cancel' : 'Clear'}</button>
          <button class="btn" data-a="save-ticket" ${t.lines.length ? '' : 'disabled'}>${s.kitchenOnlyPaid ? 'Save, pay later' : 'Save &amp; send'}</button>
          <button class="btn primary big charge" data-a="charge" ${t.lines.length ? '' : 'disabled'}>Charge ${money(t.payments.length ? balanceOf(t) : tot.total)}</button>
        </div>
      </div>
    </div>`;
  }

  const SHORT_CAT = { 'Chicken & Meals': 'Chicken', 'Ramen & Noodles': 'Ramen', 'Mac & Cheese': 'Mac & Cheese', 'Street Food & Sides': 'Street food', 'Snacks & Sweets': 'Snacks', 'Kimchi & Grocery': 'Grocery', 'Add-ons & Extras': 'Add-ons' };
  const shortCat = (n) => SHORT_CAT[n] || n;
  // Readable text on a coloured button: dark ink on light colours, white on dark ones.
  function inkOn(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return '#fff';
    const v = parseInt(m[1], 16), ch = [v >> 16, (v >> 8) & 255, v & 255].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    return L > 0.22 ? '#1f1a17' : '#fff';
  }

  const lineSummary = (lines) => lines.map((l) => `${l.qty}x ${l.name}`).join(', ');

  function discountLabel(o) {
    const d = o.discount || {};
    if (d.kind === 'sc') return `SC/PWD 20% (${d.count} of ${d.guests})`;
    if (d.kind === 'percent') return `Discount ${d.value}%`;
    return 'Discount';
  }

  function addLine(item, variant, mods, qty, note) {
    const t = UI.ticket;
    const key = (l) => [l.itemId, l.variant, l.unitPrice, l.mods.map((m) => m.group + ':' + m.name).join('|'), l.note || ''].join('#');
    const line = { itemId: item.id, name: item.name, variant: variant.name, unitPrice: variant.price, mods, qty, note: note || '', sent: false, catId: item.catId };
    const existing = t.lines.find((l) => !l.sent && key(l) === key(line));
    if (existing) existing.qty += qty; else t.lines.push(line);
    render();
  }

  function tapItem(id) {
    const item = itemById(id);
    if (!item) return;
    if (item.soldOut) return toast(`${item.name} is sold out.`);
    if (item.variants.length === 1 && !item.groups.length && !item.variablePrice) return addLine(item, item.variants[0], [], 1, '');
    UI.modal = { type: 'item', itemId: id, variant: 0, sel: {}, qty: 1, note: '', price: '' };
    render();
  }

  /* ----- Ticket persistence ----- */

  function saveTicket(opts = {}) {
    const t = UI.ticket;
    if (!t.lines.length) return null;
    const now = Date.now();
    let o = t.id ? D.orders.find((x) => x.id === t.id) : null;
    if (!o) {
      o = { id: uid('o_'), no: nextOrderNo(), createdAt: now, staffId: UI.user.id, staffName: UI.user.name, status: 'open' };
      D.orders.push(o);
      t.id = o.id; t.no = o.no;
    }
    // Send any new lines to the kitchen.
    const unsent = t.lines.filter((l) => !l.sent);
    const s = settings();
    const toKitchen = !opts.noKitchen && (opts.paying || !s.kitchenOnlyPaid) && !(isQuick(t) && s.quickSkipsKitchen);
    if (unsent.length && toKitchen) {
      const k = {
        id: uid('k_'), orderId: o.id, no: o.no, type: t.type, table: t.table, cardSeq: t.cardSeq || null, customer: t.customer, createdAt: now, status: 'new',
        lines: unsent.map((l) => ({ qty: l.qty, name: l.name, variant: l.variant, mods: l.mods.map((m) => m.name), note: l.note, done: false })),
      };
      D.kitchen.push(k);
      printKitchen(k);
      unsent.forEach((l) => (l.sent = true));
    }
    Object.assign(o, JSON.parse(JSON.stringify({ type: t.type, table: t.table, cardSeq: t.cardSeq || null, customer: t.customer, lines: t.lines, discount: t.discount, payments: t.payments })), { updatedAt: now });
    o.totals = totalsOf(o);
    persist();
    return o;
  }

  function loadOrder(id) {
    const o = D.orders.find((x) => x.id === id);
    if (!o) return;
    UI.ticket = JSON.parse(JSON.stringify({ id: o.id, no: o.no, type: o.type, table: o.table, cardSeq: o.cardSeq || null, customer: o.customer || '', lines: o.lines, discount: o.discount, payments: o.payments || [] }));
    UI.screen = 'register'; UI.modal = null; UI.cartOpen = true;
    render();
  }

  function finishPayment() {
    const o = saveTicket({ paying: true });
    o.status = 'paid';
    o.paidAt = Date.now();
    if (o.discount) audit(o.discount.kind === 'sc' ? 'Senior/PWD discount' : 'Discount', `${orderNo(o)}: ${discountLabel(o)}${o.discount.idNo ? ' · ID ' + o.discount.idNo : ''}`, totalsOf(o).discount + (totalsOf(o).vatExempt || 0));
    o.paidBy = UI.user.name;
    if (isQuick(o)) { o.servedAt = o.paidAt; o.servedBy = UI.user.name; }
    o.shiftId = openShift() ? openShift().id : null;
    o.totals = totalsOf(o);
    persist();
    UI.ticket = newTicket();
    UI.modal = { type: 'receipt', orderId: o.id, justPaid: true };
    render();
    const s = settings();
    const cash = (o.payments || []).some((p) => /cash/i.test(p.method));
    if (printMode() !== 'system' && (s.printReceiptAuto || (s.openDrawer && cash))) {
      // When only the drawer should open, send just the drawer kick.
      if (s.printReceiptAuto) sendToPrinter(receiptDoc(o, { drawer: s.openDrawer && cash }), 'Receipt');
      else sendToPrinter(new Printer.Doc().drawer().bytes(), 'Cash drawer');
    }
  }

  /* ----- Cards (order cards 1-30) ----- */

  function ticketsView() {
    const n = +settings().cards || 0;
    const mgr = isMgr();
    const realToday = dayKey();
    // Owner/manager can look at an earlier day (Mark, 7 Dec 2026) to find and clear orders never marked Served.
    const today = mgr && UI.ordersDay ? UI.ordersDay : realToday;
    const past = today !== realToday;
    const todays = D.orders.filter((o) => dayKey(o.createdAt) === today && o.status !== 'void');
    // Which round an order's card is in: 0 = 1..30, 1 = 1B..30B, 2 = 1C..30C ...
    const roundOf = (o) => o.cardSeq ? Math.floor((o.cardSeq - 1) / n) : Math.max(0, cardOrdersOn(o.table, today).findIndex((x) => x.id === o.id));
    // Every card slot is its own box: 1..30, then 1B..30B, then 1C..30C (more rounds appear if used).
    const usedRounds = todays.filter((o) => o.table).reduce((m, o) => Math.max(m, roundOf(o)), 0);
    const rounds = Math.max(3, usedRounds + 1);
    const slot = (c, r) => {
      const o = cardOrdersOn(c, today).find((x) => roundOf(x) === r);
      const tag = c + (ROUND[r] !== undefined ? ROUND[r] : '+' + r);
      if (!o) return `<button class="card-tile free" data-a="table-tile" data-v="${c}"><div class="lbl">&nbsp;</div><div class="t">${tag}</div><div class="s">Free</div></button>`;
      const unpaid = o.status === 'open';
      const done = !!o.servedAt || !(o.status === 'open' || o.status === 'paid');
      const kt = !unpaid && !done ? kitchenOf(o) : null;
      const cls = unpaid ? 'pending unpaid' : done ? 'done ' + typeClass(o.type) : 'pending' + (kt && kt.status === 'ready' ? ' ready' : '');
      const status = unpaid ? 'Not paid' : done ? `Served ✓` : kt ? `Kitchen: ${K_STEPS[kt.status || 'new']}` : 'Paid · to serve';
      // A served box opens that order (not whatever is on the card now).
      const act = done ? (mgr ? `data-a="view-receipt" data-v="${o.id}"` : `data-a="card-items" data-v="${o.id}"`)
        : past ? (unpaid ? `data-a="open-order" data-v="${o.id}"` : `data-a="serve-ask" data-v="${o.id}"`) : `data-a="table-tile" data-v="${c}"`;
      return `<button class="card-tile ${cls}" ${act} data-card="${c}">
        <div class="lbl">${esc(o.type)}</div>
        <div class="t"><span class="t-num" data-a="card-items" data-v="${o.id}" role="button" aria-label="Show items">${esc(tag)}</span></div>
        <div class="s">${status}</div>
        <div class="times">${o.paidAt ? `Paid ${fmtTime(o.paidAt)}` : `Ordered ${fmtTime(o.createdAt)}`}${o.servedAt ? `<br>Served ${fmtTime(o.servedAt)}<br><strong>Took ${mins(o.servedAt - o.createdAt)}</strong>` : ''}</div>
        ${done ? '' : `<div class="timer" data-since="${o.createdAt}">${clock(Date.now() - o.createdAt)}</div>`}
        ${mgr ? `<div class="m">${money(totalsOf(o).total)} · ${orderNo(o)}</div>` : ''}
      </button>`;
    };
    const tiles = n ? Array.from({ length: rounds }, (_, r) => `<div class="round-head">Cards 1${ROUND[r] || ''} – ${n}${ROUND[r] || ''}</div>` +
      Array.from({ length: n }, (_, i) => { const c = String(i + 1); return slot(c, r); }).join('')).join('') : '';
    const noCard = openOrders().filter((o) => !o.table && !isQuick(o));
    const served = D.orders.filter((o) => o.servedAt && dayKey(o.servedAt) === today);
    // Owner: paid orders from earlier days that nobody marked Served.
    const stuck = mgr ? D.orders.filter((o) => o.table && o.status === 'paid' && !o.servedAt && dayKey(o.createdAt) < realToday) : [];
    const stuckDays = [...new Set(stuck.map((o) => dayKey(o.createdAt)))].sort();
    const cnt = (re) => served.filter((o) => re.test(o.type)).length;
    return `<div class="page">
      <div class="row wrap" style="margin-bottom:10px"><h2 class="grow" style="margin:0">Orders${past ? ' · ' + esc(fmtDay(today)) : ''}</h2>
        ${mgr ? `<label class="f" style="margin:0"><input type="date" id="orders-day" value="${today}" max="${realToday}"></label>${past ? '<button class="btn small" data-a="orders-today">Back to today</button>' : ''}` : ''}
        <span class="legend"><i class="pending"></i>Waiting</span><span class="legend"><i class="dine"></i>Dine in done</span><span class="legend"><i class="take"></i>Take out done</span><span class="legend"><i class="deliv"></i>Delivery done</span><span class="legend"><i class="free"></i>Free</span></div>
      ${stuck.length ? `<div class="card" style="background:#fff3bf;margin-bottom:10px"><strong>${stuck.length} paid order${stuck.length === 1 ? ' was' : 's were'} never marked Served</strong> on ${stuckDays.map((d) => `<button class="btn small" data-a="orders-day" data-v="${d}">${esc(fmtDay(d))}</button>`).join(' ')}. Open the day, tap the orange card, then tap Served.</div>` : ''}
      <div class="muted" style="margin:-4px 0 10px;font-weight:600">Served ${past ? 'that day' : 'today'}: ${cnt(/dine/i)} dine in · ${cnt(/take/i)} take out · ${cnt(/deliv/i)} delivery · quick orders are in the Quick orders tab</div>
      <div class="card-grid">${tiles || '<div class="muted">Set the number of cards in Settings.</div>'}</div>
      ${noCard.length ? `<h3 style="margin-top:22px">Older orders without a card, not paid yet</h3><div class="card-grid">
        ${noCard.map((o) => `<button class="card-tile pending unpaid" data-a="open-order" data-v="${o.id}"><div class="lbl">${esc(o.type)}</div><div class="t"><span class="t-num" data-a="card-items" data-v="${o.id}" role="button" aria-label="Show items">${orderNo(o)}</span></div><div class="s">Not paid</div></button>`).join('')}
      </div>` : ''}
      <p class="muted" style="margin-top:16px">Orange = waiting. Tap an orange card to take payment, or tap it when the food has been handed over to mark it <strong>Served</strong>. After card 30 the next order gets 1B, then 2B ... 30B, then 1C ... 30C. Tap the underlined number to see what is in the order.</p>
    </div>`;
  }

  /* ----- Quick orders (own tab, own numbering 001, 002 ... per day) ----- */

  function quickView() {
    const mgr = isMgr();
    const today = dayKey();
    const list = D.orders.filter((o) => isQuick(o) && !o.table && o.status !== 'void' && dayKey(o.createdAt) === today).sort((a, b) => a.createdAt - b.createdAt);
    const unpaid = list.filter((o) => o.status === 'open').length;
    const tile = (o) => {
      const open = o.status === 'open';
      return `<button class="card-tile quick-tile ${open ? 'pending unpaid' : 'done quick'}" ${open ? `data-a="open-order" data-v="${o.id}"` : `data-a="card-items" data-v="${o.id}"`}>
        <div class="lbl">Quick order</div>
        <div class="t"><span class="t-num" data-a="card-items" data-v="${o.id}" role="button" aria-label="Show items">${quickNo(o)}</span></div>
        <div class="s">${open ? 'Not paid' : 'Paid ✓'}</div>
        <div class="times">${o.paidAt ? `Paid ${fmtTime(o.paidAt)}` : `Ordered ${fmtTime(o.createdAt)}`}</div>
        ${mgr ? `<div class="m">${money(totalsOf(o).total)}</div>` : ''}
      </button>`;
    };
    return `<div class="page">
      <div class="row wrap" style="margin-bottom:10px"><h2 class="grow" style="margin:0">Quick orders</h2>
        <span class="legend"><i class="pending"></i>Not paid</span><span class="legend"><i class="quick"></i>Paid</span></div>
      <div class="muted" style="margin:-4px 0 10px;font-weight:600">Today: ${list.length} quick order${list.length === 1 ? '' : 's'}${unpaid ? ` · ${unpaid} not paid` : ''}</div>
      ${list.length ? `<div class="card-grid">${list.map(tile).join('')}</div>` : '<div class="kempty">No quick orders yet today. Pick <strong>Quick</strong> on the Register for walk-in orders with no card.</div>'}
      <p class="muted" style="margin-top:16px">Quick orders have no card and no waiting time. They are numbered 001, 002 ... each day, separate from the cards on the Orders tab.</p>
    </div>`;
  }

  /* ----- Kitchen display ----- */

  function kitchenView() {
    // Phone-first kitchen (design P1): three big tabs New / Cooking / Ready, one big button per order.
    const active = D.kitchen.filter((t) => t.status !== 'done').sort((a, b) => a.createdAt - b.createdAt);
    const group = (t) => { const st = t.status || 'new'; return st === 'new' ? 'new' : st === 'ready' ? 'ready' : st === 'done' ? 'served' : 'cooking'; };
    const lists = { new: [], cooking: [], ready: [], served: [] };
    active.forEach((t) => lists[group(t)].push(t));
    // Served = the cashier tapped Served (food handed over). Today's only, newest first.
    lists.served = D.kitchen.filter((t) => t.status === 'done' && !t.autoCleared && dayKey(t.doneAt || t.createdAt) === dayKey()).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    // A new order arriving always jumps to the New tab.
    const newIds = lists.new.map((t) => t.id).join(',');
    if (lists.new.length && newIds !== UI._kSeenNew && lists.new.some((t) => !(UI._kSeenNew || '').includes(t.id))) UI.kTab = 'new';
    UI._kSeenNew = newIds;
    let tab = UI.kTab || (lists.new.length ? 'new' : 'cooking');
    const ticket = (t, i) => {
      const o = D.orders.find((x) => x.id === t.orderId);
      const g = group(t);
      const num = t.table ? cardTag(t.table, o || t) : o && isQuick(o) ? 'Q ' + quickNo(o) : orderNo(t);
      const since = g === 'new' ? t.createdAt : g === 'cooking' ? (t.prepAt || t.acceptedAt || t.createdAt) : g === 'served' ? (t.doneAt || t.readyAt) : t.readyAt;
      const btn = g === 'new' ? `<button class="kbig new kn-${i % 3}" data-a="k-step" data-v="${t.id}" data-s="preparing">ACCEPT &amp; COOK</button>`
        : g === 'cooking' ? `<button class="kbig done" data-a="k-step" data-v="${t.id}" data-s="ready">MARK READY</button>`
        : g === 'served' ? `<div class="kwait served">Handed to the customer ✓${t.doneAt ? ' · took ' + mins(t.doneAt - t.createdAt) : ''}</div>`
        : `<div class="kwait">Waiting for the cashier to hand it over<button class="btn small" data-a="k-step" data-v="${t.id}" data-s="preparing">Back to cooking</button></div>`;
      // New and cooking cards cycle through 3 shades of their colour so neighbouring orders look different.
      const shade = g === 'cooking' ? 'sh' + (i % 3) : g === 'new' ? 'nr' + (i % 3) : '';
      return `<div class="kcard k-${g} ${shade ? 'kb-' + shade : ''}">
        <div class="kc-head ${shade ? 'kc-' + shade : 'kc-' + g}">
          <span class="kc-num">${esc(num)}</span>
          <span class="kc-type"><strong class="kc-pill kp-${typeClass(t.type)}">${esc(t.type).toUpperCase()}</strong><small>${g === 'new' ? 'Paid' : g === 'cooking' ? 'Cooking since' : g === 'served' ? 'Served at' : 'Ready at'} ${fmtTime(since)}</small></span>
          ${g === 'served' ? '' : `<span class="timer kc-time" data-since="${t.createdAt}">${clock(Date.now() - t.createdAt)}</span>`}
        </div>
        ${t.customer ? `<div class="kc-cust">${esc(t.customer)}</div>` : ''}
        <ul class="kc-lines">${t.lines.map((l, i) => `<li class="${l.done ? 'done' : ''}" data-a="k-line" data-v="${t.id}" data-i="${i}"><span class="q">${l.qty}×</span><span class="n">${esc(l.name)}${l.variant && l.variant !== 'Regular' ? ` (${esc(l.variant)})` : ''}
          ${l.mods.length ? `<span class="mods">${l.mods.map((x) => esc(x.name || x)).join(', ')}</span>` : ''}${l.note ? `<span class="note">${esc(l.note)}</span>` : ''}</span></li>`).join('')}</ul>
        ${btn}
      </div>`;
    };
    const soundOn = audioCtx && audioCtx.state === 'running';
    const tabBtn = (k, label) => `<button class="ktab ktab-${k} ${tab === k ? 'on' : ''} ${k === 'new' && lists.new.length ? 'hot' : ''}" data-a="k-tab" data-v="${k}"><span>${lists[k].length}</span>${label}</button>`;
    const empty = { new: 'No new orders. New orders ring and show here.', cooking: 'Nothing cooking right now.', ready: 'No orders waiting for pick-up.', served: 'Nothing served yet today.' };
    return `<div class="page kitchen-page">
      ${soundOn ? '' : `<div class="ksound off">🔇 Tap here to turn the order sound on<span class="grow"></span><button class="btn small" data-a="sound-test">Test</button></div>`}
      <div class="ktabs">${tabBtn('new', 'NEW')}${tabBtn('cooking', 'COOKING')}${tabBtn('ready', 'READY')}${tabBtn('served', 'SERVED')}</div>
      <div class="klist">${lists[tab].map(ticket).join('') || `<div class="kempty">${empty[tab]}</div>`}</div>
    </div>`;
  }

  /* ----- Receipts (history, reprint, refund) ----- */

  function receiptsView() {
    const ov = !isMgr() && UI.override;
    const day = ov ? dayKey() : UI.receiptsDay;
    const list = D.orders.filter((o) => o.status !== 'open' && dayKey(o.paidAt || o.createdAt) === day).sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0));
    return `<div class="page">
      ${ov ? `<div class="card row" style="background:#fff3bf"><div class="grow"><strong>Opened with manager approval (${esc(UI.override.by)}).</strong> Today's receipts only. Closes automatically in 3 minutes.</div><button class="btn" data-a="end-override">Close receipts</button></div>` : ''}
      <div class="row"><h2 class="grow">Receipts${ov ? ' today' : ''}</h2>${ov ? '' : `<label class="f" style="margin:0"><input type="date" id="receipts-day" value="${day}"></label>`}</div>
      <div class="card">${list.length ? `<table><thead><tr><th>Receipt</th><th>Time</th><th>Type</th><th>Payment</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
        ${list.map((o) => `<tr data-a="view-receipt" data-v="${o.id}"><td><strong>${orderNo(o)}</strong></td><td>${fmtTime(o.paidAt || o.createdAt)}</td><td>${esc(o.type)}${o.table ? ' · ' + cardLabel(esc(o.table), o) : ''}</td>
          <td>${esc((o.payments || []).map((p) => p.method).join(' + '))}</td><td><span class="pill ${o.status}">${o.status}</span></td><td class="num">${money(o.totals ? o.totals.total : totalsOf(o).total)}</td></tr>`).join('')}
      </tbody></table>` : '<div class="muted">No receipts on this day.</div>'}</div>
    </div>`;
  }

  function receiptHTML(o) {
    const s = settings();
    const tot = o.totals || totalsOf(o);
    const change = (o.payments || []).reduce((a, p) => a + (p.change || 0), 0);
    return `<div class="receipt">
      <div class="c big">${esc(s.businessName)}</div>
      ${s.address ? `<div class="c">${esc(s.address)}</div>` : ''}
      ${s.phone ? `<div class="c">Tel: ${esc(s.phone)}</div>` : ''}
      ${s.gstRegNo && +s.gstRate ? `<div class="c">${esc(s.taxIdLabel)}: ${esc(s.gstRegNo)}</div>` : ''}
      <hr>
      <div class="c big">${esc(s.receiptTitle || 'ORDER SLIP')}</div>
      <div class="r"><span>Order ${orderNo(o)}</span><span>${esc(o.type)}</span></div>
      ${o.table ? `<div class="c big">CARD NO. ${esc(cardTag(o.table, o))}</div>` : isQuick(o) ? `<div class="c big">QUICK ORDER ${quickNo(o)}</div>` : ''}
      <div class="r"><span>${fmtDateTime(o.paidAt || o.createdAt)}</span><span>${esc(o.paidBy || o.staffName || '')}</span></div>
      ${o.customer ? `<div>Customer: ${esc(o.customer)}</div>` : ''}
      <hr>
      ${o.lines.map((l) => `<div class="r"><span>${l.qty} x ${esc(l.name)}${l.variant && l.variant !== 'Regular' ? ' (' + esc(l.variant) + ')' : ''}</span><span>${money(Calc.fromCents(Calc.lineTotalCents(l)))}</span></div>
        ${l.mods.map((m) => `<div style="padding-left:12px">+ ${esc(m.name)}${m.price ? ' ' + money(m.price) : ''}</div>`).join('')}`).join('')}
      <hr>
      <div class="r"><span>Subtotal</span><span>${money(tot.subtotal)}</span></div>
      ${tot.vatExempt ? `<div class="r"><span>${esc(s.taxLabel)} exempt (SC/PWD)</span><span>-${money(tot.vatExempt)}</span></div>` : ''}${tot.discount ? `<div class="r"><span>${discountLabel(o)}</span><span>-${money(tot.discount)}</span></div>` : ''}${o.discount && o.discount.kind === 'sc' && o.discount.idNo ? `<div>SC/PWD ID: ${esc(o.discount.idNo)} ${esc(o.discount.name || '')}</div>` : ''}
      ${tot.service ? `<div class="r"><span>Service charge</span><span>${money(tot.service)}</span></div>` : ''}
      ${tot.gst && !tot.gstInclusive ? `<div class="r"><span>${esc(s.taxLabel)} ${s.gstRate}%</span><span>${money(tot.gst)}</span></div>` : ''}
      <div class="r big"><span>TOTAL</span><span>${money(tot.total)}</span></div>
      ${tot.gst && tot.gstInclusive ? `<div class="r"><span>Incl. ${esc(s.taxLabel)} ${s.gstRate}%</span><span>${money(tot.gst)}</span></div>` : ''}
      <hr>
      ${(o.payments || []).map((p) => `<div class="r"><span>${esc(p.method)}</span><span>${money(p.tendered || p.amount)}</span></div>`).join('')}
      ${change ? `<div class="r"><span>Change</span><span>${money(change)}</span></div>` : ''}
      ${refundsOf(o).map((r) => `<hr><div class="c big">*** REFUND ${fmtDateTime(r.at)} ***</div>${(r.items || []).map((x) => `<div>${x.qty} x ${esc(x.name)}</div>`).join('')}<div class="r"><span>Refunded (${esc(r.method)})</span><span>-${money(r.amount)}</span></div>${r.reason ? `<div>Reason: ${esc(r.reason)}</div>` : ''}`).join('')}
      <hr>
      <div class="c">${esc(s.receiptFooter)}</div>
    </div>`;
  }

  /* ----- Printing ----- */
  // printMode: 'system' = the tablet's own print dialog (AirPrint / Wi-Fi printers),
  // 'bluetooth' = straight to a Bluetooth receipt printer (Chrome on Android), 'rawbt' = through the RawBT Android app.
  const printMode = () => settings().printMode || 'system';
  const lineName = (l) => `${l.name}${l.variant && l.variant !== 'Regular' ? ' (' + l.variant + ')' : ''}`;

  function receiptDoc(o, opts = {}) {
    const s = settings();
    const tot = o.totals || totalsOf(o);
    const change = (o.payments || []).reduce((a, p) => a + (p.change || 0), 0);
    const d = new Printer.Doc(Printer.colsFor(s.paperWidth));
    d.align('center').bold(true).size(2, 2).line(s.businessName).size(1, 1).bold(false);
    if (s.address) d.line(s.address);
    if (s.phone) d.line('Tel: ' + s.phone);
    if (s.gstRegNo && +s.gstRate) d.line(`${s.taxIdLabel}: ${s.gstRegNo}`);
    d.hr().bold(true).line(s.receiptTitle || 'ORDER SLIP').bold(false);
    if (opts.reprint) d.line('*** REPRINT ***');
    if (o.table) d.size(2, 2).bold(true).line('CARD ' + cardTag(o.table, o)).size(1, 1).bold(false);
    else if (isQuick(o)) d.size(2, 2).bold(true).line('QUICK ' + quickNo(o)).size(1, 1).bold(false);
    d.align('left').lr('Order ' + orderNo(o), o.type).lr(fmtDateTime(o.paidAt || o.createdAt), o.paidBy || o.staffName || '');
    if (o.customer) d.line('Customer: ' + o.customer);
    d.hr();
    o.lines.forEach((l) => {
      d.lr(`${l.qty} x ${lineName(l)}`, money(Calc.fromCents(Calc.lineTotalCents(l))));
      l.mods.forEach((m) => d.line(`   + ${m.name}${m.price ? ' ' + money(m.price) : ''}`));
      if (l.note) d.line(`   "${l.note}"`);
    });
    d.hr().lr('Subtotal', money(tot.subtotal));
    if (tot.vatExempt) d.lr(`${s.taxLabel} exempt (SC/PWD)`, '-' + money(tot.vatExempt));
    if (tot.discount) d.lr(discountLabel(o), '-' + money(tot.discount));
    if (o.discount && o.discount.kind === 'sc' && o.discount.idNo) d.line(`SC/PWD ID: ${o.discount.idNo} ${o.discount.name || ''}`);
    if (tot.service) d.lr('Service charge', money(tot.service));
    if (tot.gst && !tot.gstInclusive) d.lr(`${s.taxLabel} ${s.gstRate}%`, money(tot.gst));
    d.bold(true).size(1, 2).lr('TOTAL', money(tot.total)).size(1, 1).bold(false);
    if (tot.gst && tot.gstInclusive) d.lr(`Incl. ${s.taxLabel} ${s.gstRate}%`, money(tot.gst));
    d.hr();
    (o.payments || []).forEach((p) => d.lr(p.method, money(p.tendered || p.amount)));
    if (change) d.lr('Change', money(change));
    refundsOf(o).forEach((r) => {
      d.hr().align('center').bold(true).line('*** REFUND ' + fmtDateTime(r.at) + ' ***').bold(false).align('left');
      (r.items || []).forEach((x) => d.line(`${x.qty} x ${x.name}`));
      d.lr(`Refunded (${r.method})`, '-' + money(r.amount));
      if (r.reason) d.line('Reason: ' + r.reason);
    });
    d.hr().align('center').line(s.receiptFooter || '');
    if (opts.drawer) d.drawer();
    return d.cut().bytes();
  }

  function kitchenDoc(k) {
    const d = new Printer.Doc(Printer.colsFor(settings().paperWidth));
    d.align('center').bold(true).line('KITCHEN').size(2, 2).line(k.table ? 'CARD ' + cardTag(k.table, D.orders.find((x) => x.id === k.orderId)) : isQuick(k) ? 'QUICK ' + quickNo(D.orders.find((x) => x.id === k.orderId) || k) : 'ORDER ' + orderNo(k)).size(1, 1);
    d.line(`${orderNo(k)} - ${k.type}`).bold(false).line(fmtDateTime(k.createdAt));
    if (k.customer) d.line(k.customer);
    d.align('left').hr();
    k.lines.forEach((l) => {
      d.bold(true).size(1, 2).line(`${l.qty} x ${lineName(l)}`).size(1, 1).bold(false);
      (l.mods || []).forEach((m) => d.line('   + ' + m));
      if (l.note) d.bold(true).line('   NOTE: ' + l.note).bold(false);
    });
    return d.hr().cut().bytes();
  }

  function sendToPrinter(bytes, what) {
    return Printer.send(printMode(), bytes).catch((e) => {
      if (e && e.name === 'NotFoundError') return toast('No printer chosen.');
      toast(`${what} did not print: ${(e && e.message) || e}. Check the printer is on, then try again.`);
    });
  }

  function printReceipt(o, opts = {}) {
    if (printMode() === 'system') {
      $('#print-area').innerHTML = receiptHTML(o);
      setTimeout(() => window.print(), 50);
      return;
    }
    sendToPrinter(receiptDoc(o, opts), 'Receipt');
  }

  // Kitchen slips only print on a receipt printer (the tablet's print dialog would pop up on every order).
  function printKitchen(k) {
    if (printMode() === 'system' || !settings().printKitchen) return;
    sendToPrinter(kitchenDoc(k), 'Kitchen slip');
  }

  function testDoc() {
    const s = settings();
    const d = new Printer.Doc(Printer.colsFor(s.paperWidth));
    d.align('center').bold(true).size(2, 2).line(s.businessName).size(1, 1).line('Printer test').bold(false).line(fmtDateTime(Date.now())).align('left').hr();
    d.lr('1 x Sample item', money(129)).lr('Paper width', (s.paperWidth || '58') + 'mm').hr('=');
    d.align('center').line('If this lines up, printing is ready.');
    return d.cut().bytes();
  }

  /* ----- Shift / cash drawer ----- */

  function shiftCash(sh) {
    let cash = Calc.toCents(sh.startCash);
    D.orders.forEach((o) => {
      if (o.shiftId !== sh.id) return;
      (o.payments || []).forEach((p) => { if (p.method === 'Cash') cash += Calc.toCents(p.amount); });
    });
    D.orders.forEach((o) => refundsOf(o).forEach((r) => { if (r.shiftId === sh.id && r.method === 'Cash') cash -= Calc.toCents(r.amount); }));
    sh.moves.forEach((m) => { cash += (m.type === 'in' ? 1 : -1) * Calc.toCents(m.amount); });
    return Calc.fromCents(cash);
  }

  function shiftSales(sh) {
    const by = {};
    let total = 0;
    D.orders.filter((o) => o.shiftId === sh.id && o.status !== 'open').forEach((o) => {
      (o.payments || []).forEach((p) => { by[p.method] = (by[p.method] || 0) + Calc.toCents(p.amount); total += Calc.toCents(p.amount); });
    });
    return { by, total };
  }

  function shiftView() {
    const sh = openShift();
    const past = D.shifts.filter((s) => s.closedAt).slice(-10).reverse();
    if (!isMgr()) {
      if (!sh) {
        return `<div class="page center-page"><div class="card start-card">
          <h2 style="margin-top:0">Start shift</h2>
          <p>Hi ${esc(UI.user.name)}! Count the petty cash in the drawer and enter it to start selling.</p>
          <label class="f">Petty cash in drawer (change fund)<input id="start-cash" type="number" inputmode="decimal" step="0.01" min="0" placeholder="e.g. 2000"></label>
          <button class="btn primary big" style="width:100%" data-a="open-shift">Start shift</button></div></div>`;
      }
      return `<div class="page center-page"><div class="card start-card">
        <h2 style="margin-top:0">End shift</h2>
        <p>Count <strong>all</strong> the cash in the drawer, including the petty cash, and enter the total.</p>
        <label class="f">Cash you counted<input id="count-cash" type="number" inputmode="decimal" step="0.01" min="0"></label>
        <button class="btn primary big" style="width:100%" data-a="close-shift">Close shift &amp; send to manager</button></div></div>`;
    }
    if (!sh) {
      return `<div class="page"><h2>Shift</h2>
        <div class="card" style="max-width:420px"><p>No shift is open. Count the petty cash in the drawer and open a shift to start the day.</p>
        <label class="f">Petty cash in drawer (change fund)<input id="start-cash" type="number" inputmode="decimal" step="0.01" min="0" placeholder="e.g. 2000"></label>
        <button class="btn primary" data-a="open-shift">Open shift</button></div>
        ${isMgr() ? pastShifts(past) : ''}</div>`;
    }
    const ss = shiftSales(sh);
    const mgr = isMgr();
    return `<div class="page"><h2>Shift opened ${fmtDateTime(sh.openedAt)} by ${esc(sh.openedBy)}</h2>
      ${mgr ? '' : '<p class="muted">Sales totals are shown when you close the shift.</p>'}
      ${!mgr ? '' : `<div class="grid-cards">
        <div class="stat"><div class="k">Petty cash</div><div class="v">${money(sh.startCash)}</div><button class="btn small ghost" style="margin-top:6px" data-a="fix-start">Correct</button></div>
        <div class="stat"><div class="k">Expected cash in drawer</div><div class="v">${money(shiftCash(sh))}</div></div>
        <div class="stat"><div class="k">Sales this shift</div><div class="v">${money(Calc.fromCents(ss.total))}</div></div>
        ${Object.entries(ss.by).map(([m, c]) => `<div class="stat"><div class="k">${esc(m)}</div><div class="v">${money(Calc.fromCents(c))}</div></div>`).join('')}
      </div><p class="muted" style="font-size:13px">These totals update by themselves: expected cash = petty cash + cash sales + pay ins − pay outs − cash refunds.</p>`}
      <div class="two" style="margin-top:12px">
        <div class="card"><h3 style="margin-top:0">Cash in / out</h3>
          <label class="f">Amount<input id="move-amt" type="number" inputmode="decimal" step="0.01"></label>
          <label class="f">Reason<input id="move-note" placeholder="e.g. bought ice, petty cash top-up"></label>
          <div class="row"><button class="btn" data-a="cash-move" data-v="in">Pay in</button><button class="btn" data-a="cash-move" data-v="out">Pay out</button></div>
          ${sh.moves.length ? `<table style="margin-top:10px">${sh.moves.map((m) => `<tr><td>${fmtTime(m.at)}</td><td>${m.type === 'in' ? 'In' : 'Out'}</td><td>${esc(m.note)}</td><td class="num">${money(m.amount)}</td></tr>`).join('')}</table>` : ''}
        </div>
        <div class="card"><h3 style="margin-top:0">Close shift</h3>
          <label class="f">Count all the cash in the drawer and enter the total<input id="count-cash" type="number" inputmode="decimal" step="0.01"></label>
          <button class="btn primary" data-a="close-shift">Close shift</button>
          ${openOrders().length ? `<p class="muted">${openOrders().length} unpaid order(s) still open. They stay open across shifts.</p>` : ''}
        </div>
      </div>
      ${mgr ? pastShifts(past) : ''}</div>`;
  }

  function pastShifts(list) {
    if (!list.length) return '';
    return `<h3>Recent shifts</h3><div class="card"><table><thead><tr><th>Opened</th><th>Closed</th><th>By</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th></tr></thead><tbody>
      ${list.map((s) => { const diff = s.countedCash - s.expectedCash; return `<tr><td>${fmtDateTime(s.openedAt)}</td><td>${fmtDateTime(s.closedAt)}</td><td>${esc(s.openedBy)}</td><td class="num">${money(s.expectedCash)}</td><td class="num">${money(s.countedCash)}</td><td class="num" style="color:${Math.abs(diff) < 0.005 ? 'var(--ok)' : 'var(--bad)'}">${diff >= 0 ? '' : '−'}${money(Math.abs(diff))}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  }

  /* ----- Reports ----- */

  // Report periods like Loyverse: a day (hourly bars), week or month (daily bars), year (monthly bars), or custom dates.
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const anchorDate = () => dayStart((UI.report.anchor || dayKey()) + 'T00:00');
  function periodBounds(range, anchor) {
    const a = new Date(anchor);
    if (range === 'week') { const s = new Date(a); s.setDate(a.getDate() - ((a.getDay() + 6) % 7)); const e = new Date(s); e.setDate(s.getDate() + 7); return [s.getTime(), e.getTime()]; }
    if (range === 'month') return [new Date(a.getFullYear(), a.getMonth(), 1).getTime(), new Date(a.getFullYear(), a.getMonth() + 1, 1).getTime()];
    if (range === 'year') return [new Date(a.getFullYear(), 0, 1).getTime(), new Date(a.getFullYear() + 1, 0, 1).getTime()];
    const e = new Date(a); e.setDate(a.getDate() + 1); return [a.getTime(), e.getTime()];
  }
  function shiftAnchor(range, anchor, dir) {
    const a = new Date(anchor);
    if (range === 'week') a.setDate(a.getDate() + 7 * dir);
    else if (range === 'month') { a.setDate(1); a.setMonth(a.getMonth() + dir); }
    else if (range === 'year') { a.setDate(1); a.setFullYear(a.getFullYear() + dir); }
    else a.setDate(a.getDate() + dir);
    return a;
  }
  function rangeBounds(r = UI.report) {
    if (r.range === 'custom') return [dayStart(r.from + 'T00:00').getTime(), dayStart(r.to + 'T00:00').getTime() + 864e5];
    return periodBounds(r.range, anchorDate());
  }
  function periodTitle() {
    const r = UI.report, a = anchorDate();
    if (r.range === 'custom') return 'Custom dates';
    if (r.range === 'year') return String(a.getFullYear());
    if (r.range === 'month') return `${MONTHS_LONG[a.getMonth()]} ${a.getFullYear()}`;
    if (r.range === 'week') { const [s, e] = periodBounds('week', a); const l = new Date(e - 864e5), f = new Date(s); return `${f.getDate()} ${MONTHS[f.getMonth()]} – ${l.getDate()} ${MONTHS[l.getMonth()]}`; }
    const today = dayStart(new Date()).getTime(), t = a.getTime();
    const pre = t === today ? 'Today, ' : t === today - 864e5 ? 'Yesterday, ' : WDAYS[a.getDay()] + ', ';
    return `${pre}${a.getDate()} ${MONTHS_LONG[a.getMonth()]}`;
  }
  // Net sales (paid totals minus refunds) in buckets for the bar chart.
  function chartBuckets(d) {
    const r = UI.report, [a, b] = rangeBounds();
    let keyOf, labels, tick;
    if (r.range === 'day') {
      labels = Array.from({ length: 24 }, (_, h) => `${h}:00`); keyOf = (t) => new Date(t).getHours(); tick = (i) => i % 6 === 0;
    } else if (r.range === 'year') {
      labels = MONTHS.slice(); keyOf = (t) => new Date(t).getMonth(); tick = () => true;
    } else {
      const days = Math.round((b - a) / 864e5);
      labels = Array.from({ length: days }, (_, i) => { const x = new Date(a); x.setDate(x.getDate() + i); return r.range === 'week' ? WDAYS[x.getDay()] : r.range === 'month' ? String(x.getDate()) : `${x.getDate()} ${MONTHS[x.getMonth()]}`; });
      keyOf = (t) => Math.floor((dayStart(t).getTime() - a + 3600e3) / 864e5);
      tick = r.range === 'week' ? () => true : (i) => i === 0 || (i + 1) % 5 === 0 || days <= 10;
    }
    const vals = labels.map(() => 0);
    d.sold.forEach((o) => { const i = keyOf(o.paidAt); if (vals[i] !== undefined) vals[i] += Calc.toCents(o.totals.total); });
    d.refunds.forEach((x) => { const i = keyOf(x.at); if (vals[i] !== undefined) vals[i] -= Calc.toCents(x.amount); });
    return { labels, vals, tick };
  }
  function salesChart(d) {
    const { labels, vals, tick } = chartBuckets(d);
    const max = Math.max(...vals, 0);
    // A round top value for the axis (1, 2 or 5 times a power of ten).
    const step = (() => { const raw = Calc.fromCents(max) / 4 || 1; const p = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 5, 10].map((m) => m * p).find((m) => m >= raw); })();
    const top = Math.max(1, step * 4 * 100);
    const short = (c) => { const v = Calc.fromCents(c); return v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : String(Math.round(v)); };
    const cur = settings().currency;
    const tip = UI.report.tip;
    const grid = [4, 3, 2, 1, 0].map((i) => `<div class="sc-grid" style="bottom:${i * 25}%"><span>${cur}${short(i * top / 4)}</span></div>`).join('');
    const bars = vals.map((v, i) => `<button class="sc-bar${tip === i ? ' on' : ''}" data-a="chart-tip" data-v="${i}" aria-label="${esc(labels[i])}: ${esc(money(Calc.fromCents(v)))}"><i style="height:${Math.max(0, v) / top * 100}%"></i></button>`).join('');
    const xs = labels.map((l, i) => `<span>${tick(i) ? esc(l) : ''}</span>`).join('');
    const tipBox = tip !== undefined && tip !== null && labels[tip] !== undefined ? `<div class="sc-tip"><strong>${esc(labels[tip])}</strong> ${esc(money(Calc.fromCents(vals[tip])))}</div>` : '<div class="sc-tip muted">Tap a bar to see its sales</div>';
    return `<div class="sales-chart">${tipBox}<div class="sc-area"><div class="sc-plot">${grid}<div class="sc-bars" style="grid-template-columns:repeat(${vals.length},1fr)">${bars}</div></div>
      <div class="sc-x" style="grid-template-columns:repeat(${vals.length},1fr)">${xs}</div></div></div>`;
  }
  function changePct(now, before) {
    if (!before) return '';
    const p = (now - before) / Math.abs(before) * 100;
    return `<div class="chg ${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(2)}%</div>`;
  }

  function reportData(bounds) {
    const [a, b] = bounds || rangeBounds();
    const inR = (t) => t >= a && t < b;
    const sold = D.orders.filter((o) => ['paid', 'refunded', 'part-refunded'].includes(o.status) && inR(o.paidAt));
    const refunds = D.orders.flatMap((o) => refundsOf(o).filter((r) => inR(r.at)).map((r) => Object.assign({ order: o }, r)));
    const sum = (list, f) => list.reduce((s, o) => s + Calc.toCents(f(o)), 0);
    const gross = sum(sold, (o) => o.totals.subtotal);
    const disc = sum(sold, (o) => o.totals.discount);
    const svc = sum(sold, (o) => o.totals.service);
    const gst = sum(sold, (o) => o.totals.gst) - refunds.reduce((a, r) => a + Math.round(Calc.toCents(r.order.totals.gst) * Calc.toCents(r.amount) / (Calc.toCents(r.order.totals.total) || 1)), 0);
    const collected = sum(sold, (o) => o.totals.total);
    const refunded = refunds.reduce((a, r) => a + Calc.toCents(r.amount), 0);
    const byPay = {}, byItem = {}, byCat = {}, byStaff = {}, byType = {}, byHour = Array(24).fill(0);
    sold.forEach((o) => {
      (o.payments || []).forEach((p) => { byPay[p.method] = (byPay[p.method] || 0) + Calc.toCents(p.amount); });
      byStaff[o.paidBy || o.staffName] = (byStaff[o.paidBy || o.staffName] || 0) + Calc.toCents(o.totals.total);
      byType[o.type] = (byType[o.type] || 0) + Calc.toCents(o.totals.total);
      byHour[new Date(o.paidAt).getHours()] += Calc.toCents(o.totals.total);
      o.lines.forEach((l) => {
        const k = l.name + (l.variant && l.variant !== 'Regular' ? ` (${l.variant})` : '');
        byItem[k] = byItem[k] || { qty: 0, cents: 0 };
        byItem[k].qty += l.qty; byItem[k].cents += Calc.lineTotalCents(l);
        const cat = (catById(l.catId || (itemById(l.itemId) || {}).catId) || { name: 'Other' }).name;
        byCat[cat] = (byCat[cat] || 0) + Calc.lineTotalCents(l);
      });
    });
    refunds.forEach((r) => { byPay[r.method] = (byPay[r.method] || 0) - Calc.toCents(r.amount); });
    return { sold, refunds, gross, disc, svc, gst, collected, refunded, net: collected - refunded, byPay, byItem, byCat, byStaff, byType, byHour };
  }

  function barTable(title, obj, opts = {}) {
    const rows = Object.entries(obj).map(([k, v]) => (typeof v === 'object' ? [k, v.cents, v.qty] : [k, v])).sort((x, y) => y[1] - x[1]);
    const max = Math.max(1, ...rows.map((r) => r[1]));
    return `<div class="card"><h3 style="margin-top:0">${title}</h3>${rows.length ? `<table>${opts.qty ? '<thead><tr><th>Item</th><th class="num">Qty</th><th></th><th class="num">Sales</th></tr></thead>' : ''}<tbody>
      ${rows.slice(0, opts.limit || 999).map((r) => `<tr><td>${esc(r[0])}</td>${opts.qty ? `<td class="num">${r[2]}</td>` : ''}<td style="width:35%"><div class="bar" style="width:${(Math.max(0, r[1]) / max) * 100}%"></div></td><td class="num">${money(Calc.fromCents(r[1]))}</td></tr>`).join('')}
    </tbody></table>` : '<div class="muted">No sales.</div>'}</div>`;
  }

  function reportsView() {
    const r = UI.report;
    if (!['day', 'week', 'month', 'year', 'custom'].includes(r.range)) r.range = 'day';
    const d = reportData();
    const f = (c) => money(Calc.fromCents(c));
    const avg = (x) => (x.sold.length ? Math.round(x.net / x.sold.length) : 0);
    let prev = null;
    if (r.range !== 'custom') prev = reportData(periodBounds(r.range, shiftAnchor(r.range, anchorDate(), -1)));
    const atEnd = r.range !== 'custom' && rangeBounds()[1] > Date.now();
    const ranges = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['custom', 'Custom']];
    const top5 = Object.entries(d.byItem).sort((x, y) => y[1].cents - x[1].cents).slice(0, 5);
    const cats = Object.entries(d.byCat).sort((x, y) => y[1] - x[1]);
    const qtyByCat = {};
    d.sold.forEach((o) => o.lines.forEach((l) => { const c = (catById(l.catId || (itemById(l.itemId) || {}).catId) || { name: 'Other' }).name; qtyByCat[c] = (qtyByCat[c] || 0) + l.qty; }));
    const catColor = (name) => (D.categories.find((c) => c.name === name) || { color: '#adb5bd' }).color;
    const listCard = (title, rows) => `<div class="card rep-list"><h3>${title}</h3>${rows.length ? rows.join('') : '<div class="muted">No sales.</div>'}</div>`;
    return `<div class="page">
      <div class="row wrap"><h2 class="grow">Reports</h2>
        <div class="seg">${ranges.map(([k, l]) => `<button class="${r.range === k ? 'on' : ''}" data-a="range" data-v="${k}">${l}</button>`).join('')}</div>
        <button class="btn small" data-a="export-csv">Export CSV</button></div>
      ${r.range === 'custom' ? `<div class="row" style="margin:8px 0"><label class="f">From<input type="date" id="rep-from" value="${r.from}"></label><label class="f">To<input type="date" id="rep-to" value="${r.to}"></label></div>`
        : `<div class="period-nav"><button data-a="period" data-v="-1" aria-label="Previous">‹</button><strong>${esc(periodTitle())}</strong><button data-a="period" data-v="1" aria-label="Next" ${atEnd ? 'disabled' : ''}>›</button></div>`}
      <div class="card rep-summary">
        <h3>Sales summary</h3>
        <div class="rep-big">
          <div><div class="v">${d.sold.length}</div><div class="k">Receipts</div>${prev ? changePct(d.sold.length, prev.sold.length) : ''}</div>
          <div><div class="v">${f(d.net)}</div><div class="k">Net sales</div>${prev ? changePct(d.net, prev.net) : ''}</div>
          <div><div class="v">${f(avg(d))}</div><div class="k">Average sale</div>${prev ? changePct(avg(d), avg(prev)) : ''}</div>
        </div>
        ${prev && prev.sold.length ? `<div class="muted rep-vs">Compared with the ${r.range === 'day' ? 'day' : r.range} before</div>` : ''}
        ${salesChart(d)}
      </div>
      <div class="two">
        ${listCard('Top items', top5.map(([k, v]) => `<div class="rep-row"><span class="dot" style="background:${esc(catColor((itemByName(k) || {}).cat))}"></span><div class="grow"><strong>${esc(k)}</strong><div class="muted">x ${v.qty}</div></div><strong>${f(v.cents)}</strong></div>`))}
        ${listCard('Categories', cats.map(([k, v]) => `<div class="rep-row"><span class="dot" style="background:${esc(catColor(k))}"></span><div class="grow"><strong>${esc(k)}</strong><div class="muted">x ${qtyByCat[k] || 0}</div></div><strong>${f(v)}</strong></div>`))}
      </div>
      <div class="grid-cards" style="margin:12px 0">
        <div class="stat"><div class="k">Gross (items)</div><div class="v">${f(d.gross)}</div></div>
        <div class="stat"><div class="k">Discounts</div><div class="v">${f(d.disc)}</div></div>
        <div class="stat"><div class="k">Refunds</div><div class="v">${f(d.refunded)}</div></div>
        ${d.svc ? `<div class="stat"><div class="k">Service charge</div><div class="v">${f(d.svc)}</div></div>` : ''}
        ${d.gst || +settings().gstRate ? `<div class="stat"><div class="k">${esc(settings().taxLabel)}</div><div class="v">${f(d.gst)}</div></div>` : ''}
      </div>
      <div class="two">
        ${barTable('By payment type', d.byPay)}
        ${barTable('By dining option', d.byType)}
        ${barTable('By employee', d.byStaff)}
      </div>
      ${barTable('All items sold', d.byItem, { qty: true, limit: 30 })}
      ${serviceCard()}
      ${shiftCountsCard()}
      ${activityCard()}
    </div>`;
  }
  // Category of a sold line's display name (for the dot colour in Top items).
  function itemByName(k) {
    const it = D.items.find((i) => k === i.name || k.startsWith(i.name + ' ('));
    return it ? { cat: (catById(it.catId) || {}).name } : null;
  }

  function serviceCard() {
    const [a, b] = rangeBounds();
    const list = D.orders.filter((o) => o.servedAt && o.servedAt >= a && o.servedAt < b).sort((x, y) => x.servedAt - y.servedAt);
    const group = (re) => { const g = list.filter((o) => re.test(o.type)); const avg = g.length ? g.reduce((t, o) => t + (o.servedAt - o.createdAt), 0) / g.length : 0; return { n: g.length, avg }; };
    const dine = group(/dine/i), take = group(/take/i), del = group(/deliv/i), quick = group(/quick/i);
    const waiting = D.orders.filter((o) => o.status === 'paid' && !o.servedAt && o.paidAt > Date.now() - 12 * 3600e3).length;
    return `<div class="card"><h3 style="margin-top:0">Orders served &amp; serving time</h3>
      <div class="grid-cards" style="margin-bottom:12px">
        <div class="stat"><div class="k">Dine in served</div><div class="v">${dine.n}</div><div class="muted">avg ${mins(dine.avg)}</div></div>
        <div class="stat"><div class="k">Take out served</div><div class="v">${take.n}</div><div class="muted">avg ${mins(take.avg)}</div></div>
        <div class="stat"><div class="k">Delivery served</div><div class="v">${del.n}</div><div class="muted">avg ${mins(del.avg)}</div></div>
        <div class="stat"><div class="k">Quick orders</div><div class="v">${quick.n}</div><div class="muted">no waiting time</div></div>
        <div class="stat"><div class="k">Paid, not marked served</div><div class="v">${waiting}</div></div>
      </div>
      ${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Card</th><th>Order</th><th>Type</th><th>Ordered</th><th>Paid</th><th>Accepted</th><th>Preparing</th><th>Ready</th><th>Served</th><th class="num">Time taken</th></tr></thead><tbody>
      ${list.slice().reverse().map((o) => `<tr><td><strong>${esc(cardTag(o.table, o) || '-')}</strong></td><td>${orderNo(o)}</td><td><span class="pill type-${typeClass(o.type)}">${esc(o.type)}</span></td><td>${fmtTime(o.createdAt)}</td><td>${o.paidAt ? fmtTime(o.paidAt) : '-'}</td>${(() => { const k = kitchenOf(o) || {}; return `<td>${k.acceptedAt ? fmtTime(k.acceptedAt) : '-'}</td><td>${k.prepAt ? fmtTime(k.prepAt) : '-'}</td><td>${k.readyAt ? fmtTime(k.readyAt) : '-'}</td>`; })()}<td>${fmtTime(o.servedAt)}</td><td class="num"><strong>${isQuick(o) ? '-' : mins(o.servedAt - o.createdAt)}</strong></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No orders marked served in this period.</p>'}</div>`;
  }

  function shiftCountsCard() {
    const [a, b] = rangeBounds();
    const list = D.shifts.filter((x) => x.closedAt && x.closedAt >= a && x.closedAt < b).reverse();
    return `<div class="card"><h3 style="margin-top:0">Cash counts at shift close</h3>${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Closed</th><th>By</th><th class="num">Sales</th><th class="num">Expected cash</th><th class="num">Counted</th><th class="num">Over / short</th></tr></thead><tbody>
      ${list.map((x) => { const diff = x.countedCash - x.expectedCash; return `<tr><td>${fmtDateTime(x.closedAt)}</td><td>${esc(x.closedBy || x.openedBy)}</td><td class="num">${money(x.sales || 0)}</td><td class="num">${money(x.expectedCash)}</td><td class="num">${money(x.countedCash)}</td>
        <td class="num" style="color:${Math.abs(diff) < 0.005 ? 'var(--ok)' : 'var(--bad)'};font-weight:700">${Math.abs(diff) < 0.005 ? 'OK' : (diff > 0 ? 'Over ' : 'Short ') + money(Math.abs(diff))}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<div class="muted">No shifts closed in this period.</div>'}</div>`;
  }

  function activityCard() {
    const [a, b] = rangeBounds();
    const list = D.audit.filter((x) => x.at >= a && x.at < b).reverse();
    return `<div class="card"><h3 style="margin-top:0">Activity to check</h3>
      <p class="muted" style="margin-top:-6px">Manager approvals, cancelled orders, voids, removed items, refunds, discounts and cash paid out. Many cancelled orders or removed items from one person is a warning sign.</p>
      ${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Time</th><th>Staff</th><th>What</th><th>Details</th><th class="num">Amount</th></tr></thead><tbody>
      ${list.map((x) => `<tr><td>${fmtDateTime(x.at)}</td><td>${esc(x.by)}${x.approvedBy ? `<div class="muted" style="font-size:13px">approved by ${esc(x.approvedBy)}</div>` : ''}</td><td><strong>${esc(x.action)}</strong></td><td>${esc(x.details)}</td><td class="num">${money(x.amount)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="muted">Nothing in this period.</div>'}</div>`;
  }

  function exportCSV() {
    const d = reportData();
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Receipt', 'Date', 'Time', 'Status', 'Dining option', 'Card', 'Employee', 'Items', 'Subtotal', 'Discount', 'Service', settings().taxLabel, 'Total', 'Payments']];
    d.sold.forEach((o) => rows.push([orderNo(o), dayKey(o.paidAt), fmtTime(o.paidAt), o.status, o.type, o.table || '', o.paidBy || o.staffName,
      o.lines.map((l) => `${l.qty}x ${l.name}${l.variant !== 'Regular' ? ' (' + l.variant + ')' : ''}${l.mods.length ? ' [' + l.mods.map((m) => m.name).join(', ') + ']' : ''}`).join('; '),
      o.totals.subtotal.toFixed(2), o.totals.discount.toFixed(2), o.totals.service.toFixed(2), o.totals.gst.toFixed(2), o.totals.total.toFixed(2),
      (o.payments || []).map((p) => `${p.method} ${p.amount.toFixed(2)}`).join(' + ')]));
    download(`nomnomgo-sales-${UI.report.range}-${dayKey()}.csv`, rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
  }

  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ----- Items (menu editor) ----- */

  function itemsView() {
    const tab = UI.itemsTab;
    const tabs = [['items', 'Items'], ['categories', 'Categories'], ['modifiers', 'Modifiers'], ['import', 'Import from Loyverse']];
    let body = '';
    if (tab === 'items') {
      body = D.categories.map((c) => {
        const list = D.items.filter((i) => i.catId === c.id);
        return `<div class="card"><h3 style="margin-top:0;color:${esc(c.color)}">${esc(c.name)} <span class="muted" style="font-size:14px">${list.length} items</span></h3>
          <table><tbody>${list.map((i) => `<tr><td data-a="edit-item" data-v="${i.id}"><strong>${esc(i.name)}</strong>${!i.active ? ' <span class="pill">hidden</span>' : ''}
            <div class="muted" style="font-size:13px">${i.variants.map((v) => `${esc(v.name)} ${money(v.price)}`).join(' · ')}${i.groups.length ? ' · ' + i.groups.map((g) => esc((groupById(g) || {}).name || '')).join(', ') : ''}</div></td>
            <td class="right"><button class="btn small ${i.soldOut ? 'danger' : 'ghost'}" data-a="toggle-soldout" data-v="${i.id}">${i.soldOut ? 'Sold out' : 'In stock'}</button></td></tr>`).join('')}</tbody></table></div>`;
      }).join('');
      const orphans = D.items.filter((i) => !catById(i.catId));
      if (orphans.length) body += `<div class="card"><h3>No category</h3>${orphans.map((i) => `<div data-a="edit-item" data-v="${i.id}" style="padding:8px 0">${esc(i.name)}</div>`).join('')}</div>`;
      body = `<div class="row" style="margin-bottom:12px"><button class="btn primary" data-a="edit-item" data-v="">+ Add item</button><span class="muted">Tap an item to edit it. “Sold out” hides it from sale without deleting it.</span></div>` + body;
    } else if (tab === 'categories') {
      body = `<div class="card"><table><tbody>${D.categories.map((c, idx) => `<tr><td><span class="pill" style="background:${esc(c.color)};color:#fff">${esc(c.name)}</span></td>
        <td class="right"><button class="btn small ghost" data-a="cat-move" data-v="${idx}" data-d="-1">↑</button> <button class="btn small ghost" data-a="cat-move" data-v="${idx}" data-d="1">↓</button>
        <button class="btn small" data-a="edit-cat" data-v="${c.id}">Edit</button></td></tr>`).join('')}</tbody></table>
        <button class="btn primary" style="margin-top:10px" data-a="edit-cat" data-v="">+ Add category</button></div>`;
    } else if (tab === 'modifiers') {
      body = `<div class="card"><table><tbody>${D.groups.map((g) => `<tr data-a="edit-group" data-v="${g.id}"><td><strong>${esc(g.name)}</strong>
        <div class="muted" style="font-size:13px">${g.options.map((o) => esc(o.name) + (o.price ? ` +${money(o.price)}` : '')).join(', ') || 'No options yet'}</div></td>
        <td class="muted">${g.min > 0 ? 'Required' : 'Optional'}${g.max > 1 ? `, up to ${g.max}` : ', pick 1'}</td></tr>`).join('')}</tbody></table>
        <button class="btn primary" style="margin-top:10px" data-a="edit-group" data-v="">+ Add modifier group</button></div>`;
    } else {
      body = `<div class="card" style="max-width:720px"><h3 style="margin-top:0">Bring your menu over from Loyverse</h3>
        <ol><li>In Loyverse Back Office, go to <strong>Items → Item list</strong> and press <strong>Export</strong>.</li>
        <li>Copy the downloaded CSV file to this tablet (email, Google Drive or AirDrop).</li>
        <li>Choose the file below. Item names, categories, variants (e.g. 6 pcs / 12 pcs) and prices come across. Loyverse doesn't export modifier options, so you'll fill those in afterwards.</li></ol>
        <label class="chk"><input type="checkbox" id="imp-replace" checked> Replace the current menu (untick to add to it)</label>
        <input type="file" id="imp-file" accept=".csv,text/csv"></div>`;
    }
    return `<div class="page"><div class="row wrap" style="margin-bottom:12px"><h2 class="grow" style="margin:0">Items</h2>
      <div class="seg">${tabs.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-a="items-tab" data-v="${k}">${l}</button>`).join('')}</div></div>${body}</div>`;
  }

  /* ----- Settings ----- */

  function syncCard() {
    const c = Sync.config();
    const st = Sync.state();
    const dot = { on: 'var(--ok)', connecting: 'var(--warn)', error: 'var(--bad)', off: '#adb5bd' }[st.status] || '#adb5bd';
    if (c && st.status !== 'error') {
      return `<div class="card"><h3 style="margin-top:0">Sync between devices</h3>
        <p><span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${dot};margin-right:6px"></span>
        <strong>${st.status === 'on' ? 'Connected' : st.status === 'connecting' ? 'Connecting…' : st.status === 'error' ? 'Not connected' : 'Off'}</strong> · ${esc(c.email)} · project ${esc(c.firebase.projectId)}</p>
        ${st.status === 'error' ? `<p style="color:var(--bad)">${esc(st.message)}</p>` : ''}
        <p class="muted" style="font-size:13px">Orders, kitchen steps, shifts, the menu, staff and settings are shared live with every device connected to this account (for example the kitchen phone). Works offline and catches up when the internet is back.</p>
        <div class="row wrap"><button class="btn" data-a="sync-retry">Reconnect</button><button class="btn danger" data-a="sync-off">Disconnect this device</button></div></div>`;
    }
    return `<div class="card"><h3 style="margin-top:0">Sync between devices</h3>
      <p class="muted" style="font-size:13px">Connect the cashier tablet, the kitchen phone and your own phone so orders appear on every device. Do this once on each device: enter the shop login and tap Connect.</p>
      <details style="margin-bottom:8px"><summary class="muted" style="font-size:13px">Advanced: use a different Firebase project</summary>
      <label class="f">Firebase config (leave empty to use the shop's project)<textarea id="sync-cfg" rows="5" placeholder="const firebaseConfig = { apiKey: ..., projectId: ... };"></textarea></label></details>
      <div class="two"><label class="f">Shop login email<input id="sync-email" type="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="nomnomgo.shop@gmail.com" value="${esc((UI.syncDraft || {})['sync-email'] || (c ? c.email : ''))}"></label>
      <label class="f">Shop login password<input id="sync-pass" type="password" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" value="${esc((UI.syncDraft || {})['sync-pass'] || '')}"></label></div>
      <label class="chk" style="margin:-4px 0 8px"><input type="checkbox" id="sync-show" onchange="document.getElementById('sync-pass').type=this.checked?'text':'password'"> Show password</label>
      ${st.status === 'error' ? `<p style="color:var(--bad)"><strong>Not connected:</strong> ${esc(st.message)}</p>` : ''}
      <button class="btn primary" data-a="sync-connect">Connect this device</button></div>`;
  }

  function settingsView() {
    const s = settings();
    const fld = (key, label, type = 'text', extra = '') => `<label class="f">${label}<input data-set="${key}" type="${type}" value="${esc(s[key])}" ${extra}></label>`;
    const chk = (key, label) => `<label class="chk"><input type="checkbox" data-set="${key}" ${s[key] ? 'checked' : ''}> ${label}</label>`;
    return `<div class="page">
      <div class="row wrap" style="align-items:center;gap:10px"><h2 class="grow" style="margin:0">Settings</h2>
        <button class="btn danger" data-a="clear-sales">🗑 Clear history</button></div>
      <div class="two">
        <div class="card"><h3 style="margin-top:0">Business &amp; receipt</h3>
          ${fld('businessName', 'Business name')}
          ${fld('address', 'Address')}
          ${fld('phone', 'Phone')}
          ${fld('receiptTitle', 'Receipt title')}
          ${fld('receiptFooter', 'Receipt footer')}
        </div>
        <div class="card"><h3 style="margin-top:0">Money &amp; charges</h3>
          ${fld('currency', 'Currency symbol')}
        </div>
        <div class="card"><h3 style="margin-top:0">Payment types</h3>
          <label class="f">Payment types (comma separated)<input data-set="paymentMethods" value="${esc(s.paymentMethods.join(', '))}"></label>
          <p class="muted" style="font-size:13px">Optional: upload your GCash / Maya QR code picture so customers can scan it from the tablet at checkout.</p>
          ${s.paymentMethods.filter((x) => !/^(cash|card|other|paynow)$/i.test(x)).map((x) => `<div class="row" style="margin-bottom:8px"><span class="grow">${esc(x)} QR</span>
            ${s.qrImages[x] ? `<img src="${s.qrImages[x]}" alt="" style="width:48px;height:48px;object-fit:contain"><button class="btn small danger" data-a="qr-remove" data-v="${esc(x)}">Remove</button>` : ''}
            <label class="btn small">${s.qrImages[x] ? 'Change' : 'Upload'}<input type="file" accept="image/*" data-qr="${esc(x)}" hidden></label></div>`).join('')}
        </div>
        ${s.paymentMethods.includes('PayNow') ? `        <div class="card"><h3 style="margin-top:0">PayNow</h3>
          <label class="f">PayNow to<select data-set="paynowType"><option value="UEN" ${s.paynowType === 'UEN' ? 'selected' : ''}>Business UEN</option><option value="MOBILE" ${s.paynowType === 'MOBILE' ? 'selected' : ''}>Mobile number</option></select></label>
          ${fld('paynowValue', 'UEN or mobile number')}
          ${fld('paynowName', 'Name shown to customer')}
          <p class="muted" style="font-size:13px">At checkout the tablet shows a PayNow QR with the exact amount. Staff confirm on your bank app that the money arrived before tapping “Received”.</p>
        </div>` : ''}
        <div class="card"><h3 style="margin-top:0">Kitchen order sound</h3>
          <p class="muted" style="font-size:13px">Plays every 2.5 seconds on the kitchen screen until a new order is accepted. Tap ▶ to hear each one. Also turn the tablet's <strong>media volume</strong> all the way up.</p>
          <div class="sound-list">${Object.entries(SOUNDS || {}).map(([k, x]) => `<div class="sound-row ${(settings().alertSound || 'alarm') === k ? 'on' : ''}"><button class="btn small" data-a="sound-test" data-v="${k}" aria-label="Play ${esc(x.name)}">▶</button><span class="grow">${esc(x.name)}</span><button class="btn small ${(settings().alertSound || 'alarm') === k ? 'primary' : ''}" data-a="sound-pick" data-v="${k}">${(settings().alertSound || 'alarm') === k ? 'Selected ✓' : 'Use this'}</button></div>`).join('')}</div>
          <h4 style="margin:14px 0 6px">Voice announcements</h4>
          <p class="muted" style="font-size:13px;margin:0 0 6px">Kitchen phone: “New order! Card 1, dine in.” Cashier tablet: “Card 1, ready!”</p>
          <div class="row" style="gap:8px;align-items:flex-end"><label class="f grow" style="margin:0">Announce<select data-set="readyVoice">${[['voice', 'Sound + voice'], ['bell', 'Sound only (no voice)']].map(([v, l]) => `<option value="${v}" ${(settings().readyVoice || 'voice') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <button class="btn" data-a="voice-test">▶ Test voice</button></div>
          <p class="muted" style="font-size:13px">The voice uses the tablet's media volume too. If it is silent, check Android Settings › Text-to-speech.</p>
          <label class="f">Loudness<select data-set="alertVolume">${[[1, 'Normal'], [2, 'Loud'], [3, 'Maximum']].map(([v, l]) => `<option value="${v}" ${(+settings().alertVolume || 3) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <div class="card"><h3 style="margin-top:0">Receipt printer</h3>
          <label class="f">How the printer is connected<select data-set="printMode">
            <option value="system" ${printMode() === 'system' ? 'selected' : ''}>Tablet print dialog (iPad AirPrint, Wi-Fi printers)</option>
            <option value="bluetooth" ${printMode() === 'bluetooth' ? 'selected' : ''}>Bluetooth printer, direct (Chrome on Android)</option>
            <option value="rawbt" ${printMode() === 'rawbt' ? 'selected' : ''}>RawBT app (Android: Bluetooth, USB or Wi-Fi printer)</option>
          </select></label>
          ${printMode() !== 'system' ? `<label class="f">Paper width<select data-set="paperWidth">
            <option value="58" ${String(s.paperWidth || '58') === '58' ? 'selected' : ''}>58 mm (small roll)</option>
            <option value="80" ${String(s.paperWidth) === '80' ? 'selected' : ''}>80 mm (wide roll)</option></select></label>
          ${chk('printReceiptAuto', 'Print the receipt automatically after payment')}
          ${chk('printKitchen', 'Print a kitchen slip when an order is sent to the kitchen')}
          ${chk('openDrawer', 'Open the cash drawer on cash payments (drawer plugged into the printer)')}` : ''}
          ${printMode() === 'bluetooth' ? `<p class="muted" style="font-size:13px">${Printer.btSupported() ? (Printer.isConnected() ? `Connected to <strong>${esc((Printer.saved() || {}).name || 'printer')}</strong>.` : (Printer.saved() ? `Last printer: <strong>${esc(Printer.saved().name)}</strong>. It reconnects on the first print.` : 'No printer connected yet.')) : 'This browser cannot use Bluetooth. Open the POS in Chrome on the Android tablet.'}</p>` : ''}
          ${printMode() === 'rawbt' ? '<p class="muted" style="font-size:13px">Install the free <strong>RawBT</strong> app from the Play Store, pair the printer in RawBT once, then print a test page here.</p>' : ''}
          <div class="row wrap">${printMode() === 'bluetooth' ? '<button class="btn primary" data-a="printer-connect">Connect printer</button>' : ''}<button class="btn" data-a="printer-test">Print test page</button></div>
        </div>
        <div class="card"><h3 style="margin-top:0">Order cards &amp; dining options</h3>
          ${fld('cards', 'Number of order cards', 'number', 'inputmode="numeric"')}
          <label class="f">Dining options (comma separated)<input data-set="diningOptions" value="${esc(s.diningOptions.join(', '))}"></label>
        </div>
      </div>
      <div class="card"><h3 style="margin-top:0">Attendance pay rules</h3>
        <p class="muted" style="margin-top:0">Used for the pay shown on the Attendance tab. Everything is counted by the minute.</p>
        <div class="grid2">
          <label class="f">Daily rate (₱)<input data-set="payDaily" type="number" inputmode="decimal" value="${payCfg().rate}"></label>
          <label class="f">Overtime per hour (₱)<input data-set="payOtHour" type="number" inputmode="decimal" value="${payCfg().ot}"></label>
          <label class="f">Shift starts<input data-set="shiftStart" type="time" value="${payCfg().start}"></label>
          <label class="f">Shift ends<input data-set="shiftEnd" type="time" value="${payCfg().end}"></label>
          <label class="f">Lunch break (minutes)<input data-set="lunchMins" type="number" inputmode="numeric" value="${payCfg().lunch}"></label>
          <label class="f">Coffee break (minutes)<input data-set="coffeeMins" type="number" inputmode="numeric" value="${payCfg().coffee}"></label>
          <label class="f">Late / early out penalty per minute (₱)<input data-set="payLateMin" type="number" inputmode="decimal" value="${payCfg().pen}"></label>
        </div>
        <p class="muted" style="font-size:13px;margin-bottom:0">Late = minutes after the shift starts. Early out = minutes timed out before the shift ends. Overtime = time after the shift ends.</p></div>
      <div class="card"><h3 style="margin-top:0">Attendance staff</h3>
        <p class="muted" style="margin-top:0">People who tap their name on the login screen to time in and out. Their records are on the Attendance tab.</p>
        <table><tbody>${crew().map((x) => `<tr><td><strong>${esc(x.name)}</strong></td><td class="right"><button class="btn small ghost" data-a="crew-del" data-v="${x.id}">Remove</button></td></tr>`).join('')}</tbody></table>
        <div class="row" style="margin-top:10px"><input id="crew-name" placeholder="Name" style="padding:10px;border-radius:10px;border:1px solid var(--line)"><button class="btn" data-a="crew-add">+ Add</button></div></div>
      <div class="card"><div class="row"><h3 class="grow" style="margin:0">Staff</h3><button class="btn small primary" data-a="edit-staff" data-v="">+ Add staff</button></div>
        <table><thead><tr><th>Name</th><th>Role</th><th>PIN</th></tr></thead><tbody>
        ${D.staff.map((p) => `<tr data-a="edit-staff" data-v="${p.id}"><td>${esc(p.name)}</td><td>${p.role === 'manager' ? 'Manager (full access)' : p.role === 'kitchen' ? 'Kitchen' : 'Cashier'}</td><td>••••</td></tr>`).join('')}
        </tbody></table></div>
      ${syncCard()}
      <div class="card"><h3 style="margin-top:0">Data on this tablet</h3>
        <p class="muted">Everything is stored on this tablet and works without internet. Export a backup regularly (e.g. weekly) and keep it in Google Drive.</p>
        <div class="row wrap"><button class="btn" data-a="backup">Export backup</button>
          <label class="btn" style="display:inline-flex;align-items:center">Restore backup<input type="file" id="restore-file" accept=".json,application/json" hidden></label>
          <button class="btn danger" data-a="clear-sales">Clear history (choose how much)</button>
          <button class="btn danger" data-a="factory-reset">Reset everything</button></div>
      </div>
    </div>`;
  }

  /* ---------------- Modals ---------------- */

  function renderModal() {
    const root = $('#modal-root');
    const m = UI.modal;
    if (!m) { root.innerHTML = ''; return; }
    const views = { cardItems: cardItemsModal, item: itemModal, line: lineModal, table: tableModal, ticketMore: ticketMoreModal, pay: payModal, receipt: receiptModal, editItem: editItemModal, editCat: editCatModal, editGroup: editGroupModal, editStaff: editStaffModal, importResult: importResultModal, confirm: confirmModal, clearHist: clearHistModal, orders: ordersModal, find: findModal, fixStart: (m) => modalShell('Correct petty cash', `<label class="f">Petty cash that was in the drawer when the shift opened<input id="fix-start-amt" type="number" inputmode="decimal" step="0.01" min="0" value="${esc(m.amount)}"></label><p class="muted" style="font-size:13px">The change is recorded in the activity log.</p>`, '<button class="btn" data-a="close-modal">Cancel</button><button class="btn primary" data-a="fix-start-save">Save</button>'), shiftClosed: shiftClosedModal, mgrPin: mgrPinModal, refund: refundModal };
    const body = views[m.type] ? views[m.type](m) : '';
    root.innerHTML = `<div class="backdrop" data-a="backdrop">${body}</div>`;
  }

  function cardItemsModal(m) {
    const o = D.orders.find((x) => x.id === m.orderId);
    if (!o) return modalShell('Order', '<p class="muted">This order is no longer here.</p>');
    const title = o.table ? `Card ${esc(cardTag(o.table, o))}` : isQuick(o) ? `Quick order ${quickNo(o)}` : `Order ${orderNo(o)}`;
    const k = kitchenOf(o);
    const status = o.status === 'open' ? 'Not paid' : o.servedAt ? 'Served ✓' : k ? 'Kitchen: ' + K_STEPS[k.status || 'new'] : 'Paid';
    const lines = (o.lines || []).map((l) => `<div class="ci-line"><span class="ci-qty">${l.qty}×</span><span class="ci-name">${esc(l.name)}${l.variant && l.variant !== 'Regular' ? ` <span class="muted">(${esc(l.variant)})</span>` : ''}
        ${l.mods && l.mods.length ? `<span class="ci-mods">${l.mods.map((x) => esc(x.name)).join(', ')}</span>` : ''}${l.note ? `<span class="ci-mods">“${esc(l.note)}”</span>` : ''}</span></div>`).join('');
    const count = (o.lines || []).reduce((n, l) => n + l.qty, 0);
    return modalShell(title, `<div class="ci-head"><span class="pill type-${typeClass(o.type)}">${esc(o.type)}</span><span class="muted">${status} · ${count} item${count === 1 ? '' : 's'}</span></div>
      <div class="ci-list">${lines || '<p class="muted">No items.</p>'}</div>`, '<button class="btn primary" data-a="close-modal">Close</button>');
  }

  const modalShell = (title, body, footer, wide) => `<div class="modal ${wide ? 'wide' : ''}"><header><h3>${title}</h3><button class="btn small ghost" data-a="close-modal">✕</button></header><div class="body">${body}</div>${footer ? `<footer>${footer}</footer>` : ''}</div>`;

  function itemModalPrice(m) {
    const item = itemById(m.itemId);
    const v = item.variants[m.variant];
    const mods = selectedMods(m);
    const base = item.variablePrice ? parseFloat(m.price) || 0 : v.price;
    return (base + mods.reduce((s, x) => s + x.price, 0)) * m.qty;
  }

  function selectedMods(m) {
    const out = [];
    const item = itemById(m.itemId);
    item.groups.forEach((gid) => {
      const g = groupById(gid);
      if (!g) return;
      (m.sel[gid] || []).forEach((oi) => { const o = g.options[oi]; if (o) out.push({ group: g.name, name: o.name, price: o.price }); });
    });
    return out;
  }

  function itemModal(m) {
    const item = itemById(m.itemId);
    const groups = item.groups.map(groupById).filter((g) => g && g.options.length);
    const missing = groups.filter((g) => (m.sel[g.id] || []).length < g.min);
    return modalShell(esc(item.name), `
      ${item.variants.length > 1 ? `<div class="opt-group"><h4>Size</h4><div class="opts">${item.variants.map((v, i) => `<button class="opt ${m.variant === i ? 'on' : ''}" data-a="m-variant" data-v="${i}">${esc(v.name)}<small>${money(v.price)}</small></button>`).join('')}</div></div>` : ''}
      ${groups.map((g) => `<div class="opt-group"><h4>${esc(g.name)} <small>${g.min > 0 ? 'Required' : 'Optional'}${g.max > 1 ? ` · up to ${g.max}` : ''}</small></h4>
        <div class="opts">${g.options.map((o, i) => `<button class="opt ${(m.sel[g.id] || []).includes(i) ? 'on' : ''}" data-a="m-opt" data-g="${g.id}" data-v="${i}">${esc(o.name)}${o.price ? `<small>+${money(o.price)}</small>` : ''}</button>`).join('')}</div></div>`).join('')}
      ${item.variablePrice ? `<label class="f">Price<input id="m-price" type="number" inputmode="decimal" step="0.01" value="${esc(m.price)}" placeholder="Enter price"></label>` : ''}
      <label class="f">Note for kitchen<input id="m-note" value="${esc(m.note)}" placeholder="e.g. sauce on the side"></label>
      <div class="stepper"><button data-a="m-qty" data-v="-1">−</button><span class="n">${m.qty}</span><button data-a="m-qty" data-v="1">+</button></div>`,
      `<span class="grow muted">${missing.length ? 'Choose ' + missing.map((g) => esc(g.name)).join(', ') : ''}</span>
       <button class="btn primary big" data-a="m-add" ${missing.length ? 'disabled' : ''}>Add ${money(itemModalPrice(m))}</button>`);
  }

  function lineModal(m) {
    const l = UI.ticket.lines[m.idx];
    if (!l) return '';
    return modalShell(esc(l.name), `
      ${l.sent ? `<p class="muted">Already sent to the kitchen. Reducing or removing it needs a manager.</p>` : ''}
      <div class="stepper"><button data-a="l-qty" data-v="-1">−</button><span class="n">${l.qty}</span><button data-a="l-qty" data-v="1">+</button></div>
      <label class="f" style="margin-top:12px">Note for kitchen<input id="l-note" value="${esc(l.note)}" ${l.sent ? 'disabled' : ''}></label>`,
      `<button class="btn danger" data-a="l-remove">Remove</button><span class="grow"></span><button class="btn primary" data-a="l-done">Done</button>`);
  }

  function tableModal() {
    const n = +settings().cards || 0;
    return modalShell('Choose card number', `<div class="tables">${Array.from({ length: n }, (_, i) => String(i + 1)).map((c) => {
      const u = cardUse(c, UI.ticket.id);
      return `<button class="table-tile ${u ? 'busy' : ''}" data-a="set-table" data-v="${c}"><div class="t">${c}</div><div class="muted">${u ? (u.state === 'unpaid' ? 'In use, not paid' : 'In use, preparing') : 'Free'}</div></button>`;
    }).join('')}</div>`, '', true);
  }

  function ticketMoreModal() {
    const t = UI.ticket;
    const d = t.discount || { kind: 'percent', value: 0 };
    return modalShell('Ticket options', `
      <label class="f">Customer name / phone<input id="tm-customer" value="${esc(t.customer)}" placeholder="For takeaway or delivery"></label>
      <h4>Discount</h4>
      ${isMgr() ? `<div class="seg" style="max-width:420px"><button class="${d.kind === 'percent' ? 'on' : ''}" data-a="tm-kind" data-v="percent">%</button><button class="${d.kind === 'amount' ? 'on' : ''}" data-a="tm-kind" data-v="amount">${esc(settings().currency)}</button><button class="${d.kind === 'sc' ? 'on' : ''}" data-a="tm-kind" data-v="sc">Senior / PWD</button></div>`
        : `<div class="seg" style="max-width:420px"><button class="${d.kind !== 'sc' ? 'on' : ''}" data-a="tm-kind" data-v="none">No discount</button><button class="${d.kind === 'sc' ? 'on' : ''}" data-a="tm-kind" data-v="sc">Senior / PWD</button></div>`}
      ${d.kind === 'sc' ? `<p class="muted">20% off${+settings().gstRate ? ` and no ${esc(settings().taxLabel)}` : ''} on the senior's / PWD's share of the bill.</p>
        <div class="two"><label class="f">Seniors / PWD at the table<input id="tm-sc-count" type="number" inputmode="numeric" value="${d.count || 1}"></label>
        <label class="f">Total people sharing the bill<input id="tm-sc-guests" type="number" inputmode="numeric" value="${d.guests || 1}"></label></div>
        <div class="two"><label class="f">SC / PWD ID no.<input id="tm-sc-id" value="${esc(d.idNo || '')}"></label><label class="f">Name<input id="tm-sc-name" value="${esc(d.name || '')}"></label></div>` : !isMgr() ? '<p class="muted">Other discounts can only be given by the owner.</p>' : `
      <div class="row" style="margin-top:8px"><input id="tm-disc" type="number" inputmode="decimal" step="0.01" value="${d.value || ''}" style="padding:11px;border-radius:10px;border:1px solid var(--line);width:140px"></div>
      <div class="row wrap" style="margin-top:8px">${[5, 10, 15, 20].map((p) => `<button class="btn small ghost" data-a="tm-quick" data-v="${p}">${p}%</button>`).join('')}</div>
`}
      ${t.id && !t.payments.length ? `<hr style="margin:16px 0;border:0;border-top:1px solid var(--line)"><button class="btn danger" data-a="void-ticket">Void this order (customer cancelled)</button>` : ''}`,
      `<button class="btn primary" data-a="tm-save">Apply</button>`);
  }

  function payModal(m) {
    const t = UI.ticket;
    const due = balanceOf(t);
    const s = settings();
    const amt = m.amount === '' ? NaN : parseFloat(m.amount);
    let right = '';
    if (m.method === 'Cash') {
      const change = !isNaN(amt) && amt > due ? amt - due : 0;
      right = `<label class="f">Cash received<input id="pay-amt" type="number" inputmode="decimal" step="0.01" value="${esc(m.amount)}" placeholder="${due.toFixed(2)}"></label>
        <div class="quick">${Calc.cashSuggestions(due, s.cashNotes).map((v) => `<button data-a="pay-quick" data-v="${v}">${money(v)}</button>`).join('')}</div>
        <div style="margin-top:14px;font-size:22px">Change: <strong>${money(change)}</strong></div>`;
    } else if (m.method === 'PayNow') {
      const payAmt = isNaN(amt) ? due : Math.min(amt, due);
      if (!s.paynowValue) right = `<p>Set up your PayNow UEN or mobile number in <strong>Settings</strong> to show a QR here.</p><p class="muted">You can still record a PayNow payment received another way.</p>`;
      else {
        let src = '';
        try {
          const qr = qrcode(0, 'M');
          qr.addData(PayNow.payload({ proxyType: s.paynowType, proxyValue: s.paynowValue, merchantName: s.paynowName || s.businessName, amount: payAmt, reference: 'NNG' + (t.no || '') }));
          qr.make();
          src = qr.createDataURL(6, 2);
        } catch (e) { console.error(e); }
        right = `<div class="qr">${src ? `<img src="${src}" alt="PayNow QR code">` : '<p>Could not make the QR code.</p>'}<div><strong>${money(payAmt)}</strong> to ${esc(s.paynowName || s.businessName)}</div><div class="muted">Check your bank app shows the payment before tapping Received.</div></div>`;
      }
      right += `<label class="f" style="margin-top:8px">Amount (change for split bill)<input id="pay-amt" type="number" inputmode="decimal" step="0.01" value="${esc(m.amount)}" placeholder="${due.toFixed(2)}"></label>`;
    } else {
      const img = s.qrImages[m.method];
      right = `${img ? `<div class="qr"><img src="${img}" alt="${esc(m.method)} QR code" style="image-rendering:auto;border-color:#1971c2"><div><strong>${money(due)}</strong>: customer scans with ${esc(m.method)}</div><div class="muted">Check the payment arrived before tapping the button.</div></div>` : `<p>Take ${m.method === 'Card' ? 'the card payment on your card terminal' : 'the payment'}, then tap the button below.</p>`}
        <label class="f">Amount (change for split bill)<input id="pay-amt" type="number" inputmode="decimal" step="0.01" value="${esc(m.amount)}" placeholder="${due.toFixed(2)}"></label>`;
    }
    const label = m.method === 'Cash' ? 'Cash received' : m.method === 'PayNow' ? 'PayNow received' : `${m.method} payment done`;
    const methods = s.paymentMethods;
    return modalShell(`Charge ${t.no ? orderNo(t) : ''}`, `<div class="pay-grid">
        <div><div class="muted">Amount due</div><div class="due">${money(due)}</div>
          ${t.payments.length ? `<div class="muted">Paid so far: ${t.payments.map((p) => `${esc(p.method)} ${money(p.amount)}`).join(', ')}</div>` : ''}
          <div class="methods" style="margin-top:14px">${methods.map((x) => `<button class="${m.method === x ? 'on' : ''}" data-a="pay-method" data-v="${x}">${x}</button>`).join('')}</div></div>
        <div>${right}</div></div>`,
      `<button class="btn primary big" data-a="pay-confirm">${label}</button>`, true);
  }

  function receiptModal(m) {
    const o = D.orders.find((x) => x.id === m.orderId);
    if (!o) return '';
    const change = (o.payments || []).reduce((a, p) => a + (p.change || 0), 0);
    if (!isMgr() && !UI.override) {
      return modalShell('Payment successful ✓', `<div class="paid-ok">
          <div class="tick">✓</div>
          <div class="big-label">${o.table ? `Card ${esc(cardTag(o.table, o))}` : isQuick(o) ? `Quick order ${quickNo(o)}` : `Order ${orderNo(o)}`}</div>
          <div class="muted">${esc(o.type)} · paid by ${esc((o.payments || []).map((p) => p.method).join(' + '))}</div>
          ${change ? `<div class="change">Give change: <strong>${money(change)}</strong></div>` : ''}
        </div>`,
        `<button class="btn big" data-a="view-paid-order" data-v="${o.id}">View order</button><span class="grow"></span>
         <button class="btn primary big" data-a="close-modal">New sale</button>`);
    }
    return modalShell(m.justPaid ? `Paid ✓${change ? ` · Change ${money(change)}` : ''}` : `Receipt ${orderNo(o)}`,
      `<div style="background:#eee;padding:12px;border-radius:12px">${receiptHTML(o)}</div>`,
      `${!m.justPaid && (isMgr() || UI.override) && (o.status === 'paid' || o.status === 'part-refunded') ? '<button class="btn danger" data-a="refund" data-v="' + o.id + '">Return / refund</button>' : ''}<span class="grow"></span>
       ${m.card ? `<button class="btn ok" data-a="free-card" data-v="${o.id}">Served ✓</button>` : ''}
       ${m.justPaid ? `<button class="btn" data-a="view-paid-order" data-v="${o.id}">View order</button>` : `<button class="btn" data-a="print-receipt" data-v="${o.id}">Print receipt</button>`}
       <button class="btn primary" data-a="close-modal">${m.justPaid ? 'New sale' : 'Close'}</button>`);
  }

  function editItemModal(m) {
    const i = m.draft;
    return modalShell(i.id ? 'Edit item' : 'New item', `
      <label class="f">Name<input id="ei-name" value="${esc(i.name)}"></label>
      <label class="f">Category<select id="ei-cat">${D.categories.map((c) => `<option value="${c.id}" ${c.id === i.catId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <h4>Sizes / variants and prices</h4>
      ${i.variants.map((v, idx) => `<div class="row" style="margin-bottom:6px"><input class="grow" data-var-name="${idx}" value="${esc(v.name)}" placeholder="e.g. 6 pcs" style="padding:10px;border-radius:10px;border:1px solid var(--line)">
        <input data-var-price="${idx}" type="number" inputmode="decimal" step="0.01" value="${v.price}" style="width:110px;padding:10px;border-radius:10px;border:1px solid var(--line)">
        <button class="btn small danger" data-a="ei-del-var" data-v="${idx}" ${i.variants.length < 2 ? 'disabled' : ''}>✕</button></div>`).join('')}
      <button class="btn small ghost" data-a="ei-add-var">+ Add size</button>
      <h4>Modifiers</h4>
      ${D.groups.map((g) => `<label class="chk"><input type="checkbox" data-grp="${g.id}" ${i.groups.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('')}
      <label class="chk"><input type="checkbox" id="ei-variable" ${i.variablePrice ? 'checked' : ''}> Price is typed in at the time of sale</label>
      <label class="chk"><input type="checkbox" id="ei-active" ${i.active ? 'checked' : ''}> Show on sale screen</label>`,
      `${i.id ? '<button class="btn danger" data-a="ei-delete">Delete</button>' : ''}<span class="grow"></span><button class="btn primary" data-a="ei-save">Save</button>`);
  }

  function editCatModal(m) {
    const c = m.draft;
    const colors = ['#d9480f', '#9c36b5', '#e8590c', '#2b8a3e', '#1971c2', '#c2255c', '#5f3dc4', '#0b7285', '#495057'];
    return modalShell(c.id ? 'Edit category' : 'New category', `
      <label class="f">Name<input id="ec-name" value="${esc(c.name)}"></label>
      <div class="row wrap">${colors.map((x) => `<button data-a="ec-color" data-v="${x}" style="width:44px;height:44px;border-radius:10px;background:${x};outline:${c.color === x ? '3px solid #000' : 'none'}"></button>`).join('')}</div>`,
      `${c.id ? '<button class="btn danger" data-a="ec-delete">Delete</button>' : ''}<span class="grow"></span><button class="btn primary" data-a="ec-save">Save</button>`);
  }

  function editGroupModal(m) {
    const g = m.draft;
    return modalShell(g.id ? 'Edit modifier group' : 'New modifier group', `
      <label class="f">Name<input id="eg-name" value="${esc(g.name)}" placeholder="e.g. Flavour"></label>
      <div class="two"><label class="f">Customer must pick at least<input id="eg-min" type="number" inputmode="numeric" value="${g.min}"></label>
      <label class="f">Customer can pick up to<input id="eg-max" type="number" inputmode="numeric" value="${g.max}"></label></div>
      <h4>Options</h4>
      ${g.options.map((o, idx) => `<div class="row" style="margin-bottom:6px"><input class="grow" data-opt-name="${idx}" value="${esc(o.name)}" style="padding:10px;border-radius:10px;border:1px solid var(--line)">
        <input data-opt-price="${idx}" type="number" inputmode="decimal" step="0.01" value="${o.price}" style="width:110px;padding:10px;border-radius:10px;border:1px solid var(--line)">
        <button class="btn small danger" data-a="eg-del-opt" data-v="${idx}">✕</button></div>`).join('')}
      <button class="btn small ghost" data-a="eg-add-opt">+ Add option</button>`,
      `${g.id ? '<button class="btn danger" data-a="eg-delete">Delete</button>' : ''}<span class="grow"></span><button class="btn primary" data-a="eg-save">Save</button>`);
  }

  function editStaffModal(m) {
    const p = m.draft;
    return modalShell(p.id ? 'Edit staff' : 'New staff', `
      <label class="f">Name<input id="es-name" value="${esc(p.name)}"></label>
      <label class="f">4-digit PIN<input id="es-pin" inputmode="numeric" maxlength="4" value="${esc(p.pin)}"></label>
      <label class="f">Role<select id="es-role"><option value="cashier" ${p.role === 'cashier' ? 'selected' : ''}>Cashier: register, orders, shift</option><option value="kitchen" ${p.role === 'kitchen' ? 'selected' : ''}>Kitchen: kitchen orders board only</option><option value="manager" ${p.role === 'manager' ? 'selected' : ''}>Manager: everything incl. reports, menu, refunds</option></select></label>`,
      `${p.id ? '<button class="btn danger" data-a="es-delete">Delete</button>' : ''}<span class="grow"></span><button class="btn primary" data-a="es-save">Save</button>`);
  }

  function findModal(m) {
    if (m.paidCard) {
      const o = D.orders.find((x) => x.id === m.orderId) || {};
      return modalShell(`Card ${esc(m.paidCard)} · ${esc(o.type || '')}`, `<p style="font-size:18px">Paid at ${o.paidAt ? fmtTime(o.paidAt) : '-'}. Waiting ${mins(Date.now() - (o.createdAt || Date.now()))} so far.</p><p class="muted">Tap Served once the food has been handed to the customer. The card can then be used again.</p>`,
        `<button class="btn" data-a="close-modal">Not yet</button><button class="btn ok big" data-a="free-card" data-v="${m.orderId}">Served ✓</button>`);
    }
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
    return modalShell('Find order', `
      <div class="seg" style="margin-bottom:12px"><button class="${m.kind === 'card' ? 'on' : ''}" data-a="find-kind" data-v="card">Card number</button><button class="${m.kind === 'order' ? 'on' : ''}" data-a="find-kind" data-v="order">Order number</button></div>
      <div class="find-num">${m.num ? (m.kind === 'card' ? 'Card ' : '#') + esc(m.num) : `<span class="muted">${m.kind === 'card' ? 'Type the card number' : 'Type the order number'}</span>`}</div>
      ${m.msg ? `<p class="find-msg">${esc(m.msg)}</p>` : ''}
      <div class="pad find-pad">${keys.map((k) => `<button data-a="find-key" data-v="${k}">${k}</button>`).join('')}</div>`,
      `<button class="btn" data-a="close-modal">Cancel</button><button class="btn primary big" data-a="find-go" ${m.num ? '' : 'disabled'}>Open order</button>`);
  }

  function ordersModal() {
    const unpaid = openOrders().sort((a, b) => a.createdAt - b.createdAt);
    const serving = D.orders.filter((o) => o.table && o.status === 'paid' && cardUse(o.table) && cardUse(o.table).order.id === o.id);
    const row = (o) => `<span class="grow"><strong>${o.table ? cardLabel(esc(o.table), o) : orderNo(o)}</strong> <span class="muted">${o.table ? orderNo(o) + ' · ' : ''}${esc(o.type)} · ${fmtTime(o.createdAt)}</span></span><strong>${money(totalsOf(o).total)}</strong>`;
    return modalShell('Orders', `
      <h4 style="margin:0 0 8px">Not paid yet</h4>
      ${unpaid.length ? unpaid.map((o) => `<button class="order-row" data-a="open-order" data-v="${o.id}">${row(o)}<span class="go">Open ›</span></button>`).join('') : '<p class="muted">No unpaid orders.</p>'}
      ${serving.length ? `<h4 style="margin:16px 0 8px">Paid, waiting to be served</h4>
      ${serving.map((o) => `<div class="order-row">${row(o)}<button class="btn small" data-a="free-card" data-v="${o.id}">Served, free card</button></div>`).join('')}` : ''}`,
      '<button class="btn primary" data-a="close-modal">Close</button>');
  }

  function shiftClosedModal(m) {
    const sh = D.shifts.find((x) => x.id === m.shiftId);
    if (!sh) return '';
    // Blind close (Mark): the cashier never sees sales, expected cash or over/short. Only the manager does.
    if (!isMgr()) return modalShell('Shift closed', `<div style="text-align:center;padding:10px 0">
        <div style="font-size:44px">✓</div>
        <div style="font-size:20px;font-weight:800">Sent to manager</div>
        <p class="muted">Your cash count of <strong>${money(sh.countedCash)}</strong> was sent. The manager will check it.</p></div>`, '<button class="btn primary" data-a="shift-done">OK, log out</button>');
    const diff = sh.countedCash - sh.expectedCash;
    return modalShell('Shift closed', `<div class="grid-cards">
        <div class="stat"><div class="k">Total sales this shift</div><div class="v">${money(sh.sales)}</div></div>
        <div class="stat"><div class="k">Cash counted</div><div class="v">${money(sh.countedCash)}</div></div>
        <div class="stat"><div class="k">Expected cash</div><div class="v">${money(sh.expectedCash)}</div></div>
        <div class="stat"><div class="k">${Math.abs(diff) < 0.005 ? 'Cash matches' : diff > 0 ? 'Over' : 'Short'}</div><div class="v">${money(Math.abs(diff))}</div></div>
      </div>`, '<button class="btn primary" data-a="shift-done">OK</button>');
  }

  function mgrPinModal(m) {
    const dots = [0, 1, 2, 3].map((i) => `<i class="${i < m.pin.length ? 'on' : ''}"></i>`).join('');
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
    return `<div class="modal" style="width:min(380px,100%)"><header><h3>Manager approval</h3><button class="btn small ghost" data-a="close-modal">✕</button></header>
      <div class="body" style="text-align:center"><div><strong>${esc(m.reason || 'Open receipts')}</strong></div><div class="muted">A manager must enter their PIN.</div>
      <div class="dots ${m.shake ? 'shake' : ''}">${dots}</div>
      <div class="pad">${keys.map((k) => `<button data-a="mpin" data-v="${k}">${k}</button>`).join('')}</div></div></div>`;
  }

  // Money back for the chosen items: their share of what the customer actually paid (after discounts).
  function refundAmount(o, sel) {
    const tot = o.totals || totalsOf(o);
    const subC = Calc.toCents(tot.subtotal) || 1;
    let selC = 0;
    Object.entries(sel).forEach(([idx, q]) => { const l = o.lines[+idx]; if (l && q > 0) selC += Calc.lineUnitCents(l) * q; });
    if (!selC) return 0;
    const prev = refundsOf(o).reduce((a, r) => a + Calc.toCents(r.amount), 0);
    const allAfter = o.lines.every((l, idx) => refundedQty(o, idx) + (sel[idx] || 0) >= l.qty);
    if (allAfter) return Calc.fromCents(Calc.toCents(tot.total) - prev);
    return Calc.fromCents(Math.round(Calc.toCents(tot.total) * selC / subC));
  }

  function refundModal(m) {
    const o = D.orders.find((x) => x.id === m.orderId);
    if (!o) return '';
    const amount = refundAmount(o, m.sel);
    return modalShell(`Return / refund ${orderNo(o)}`, `
      <p class="muted" style="margin-top:0">Choose what the customer is returning.</p>
      <table><tbody>${o.lines.map((l, idx) => {
        const left = l.qty - refundedQty(o, idx);
        return `<tr><td>${esc(l.name)}${l.variant && l.variant !== 'Regular' ? ` (${esc(l.variant)})` : ''}<div class="muted" style="font-size:13px">${l.qty} bought${left < l.qty ? `, ${l.qty - left} already returned` : ''}</div></td>
          <td class="right" style="white-space:nowrap">${left ? `<div class="stepper" style="justify-content:flex-end"><button data-a="rf-qty" data-v="-1" data-i="${idx}" style="width:44px;height:44px">−</button><span class="n" style="font-size:20px">${m.sel[idx] || 0}</span><button data-a="rf-qty" data-v="1" data-i="${idx}" style="width:44px;height:44px">+</button></div>` : '<span class="muted">Returned</span>'}</td></tr>`;
      }).join('')}</tbody></table>
      <button class="btn small ghost" style="margin-top:8px" data-a="rf-all">Return everything</button>
      <h4>Give the money back by</h4>
      <div class="methods">${settings().paymentMethods.map((x) => `<button class="${m.method === x ? 'on' : ''}" data-a="rf-method" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <label class="f" style="margin-top:12px">Reason<input id="rf-reason" value="${esc(m.reason || '')}" placeholder="e.g. customer cancelled, wrong item, spoiled drink"></label>`,
      `<span class="grow muted">${amount ? 'Needs a manager PIN' : ''}</span><button class="btn danger big" data-a="rf-confirm" ${amount ? '' : 'disabled'}>Refund ${money(amount)}</button>`);
  }

  function confirmModal(m) {
    return `<div class="modal" style="width:min(460px,100%)"><div class="body" style="padding:24px 20px;font-size:18px">${esc(m.text)}</div>
      <footer><button class="btn" data-a="confirm-no">Cancel</button><button class="btn primary" data-a="confirm-yes">Yes</button></footer></div>`;
  }

  function importResultModal(m) {
    return modalShell('Import finished', `<p>Imported <strong>${m.items}</strong> items in <strong>${m.cats}</strong> categories.</p>${m.warnings.length ? `<ul>${m.warnings.slice(0, 20).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`, '<button class="btn primary" data-a="close-modal">OK</button>');
  }

  /* ---------------- Actions ---------------- */

  // In-app confirmation (browser confirm() boxes are clumsy on tablets and blocked in some viewers).
  // Returns true when the user has just tapped "Yes" for this key; otherwise asks and returns false.
  // Clear history: pick how much (last 1/2/3 hours, today, custom times, or everything) and see what will go first.
  function clearRangeOf(m) {
    const now = Date.now();
    if (m.pick === 'h1') return [now - 3600e3, now];
    if (m.pick === 'h2') return [now - 2 * 3600e3, now];
    if (m.pick === 'h3') return [now - 3 * 3600e3, now];
    if (m.pick === 'today') { const d = new Date(); d.setHours(0, 0, 0, 0); return [d.getTime(), now]; }
    if (m.pick === 'custom') { const a = Date.parse(m.from), b = Date.parse(m.to); return isNaN(a) || isNaN(b) || b <= a ? null : [a, b]; }
    return [0, now]; // all
  }
  function clearHistModal(m) {
    const r = clearRangeOf(m);
    const inR = (t) => r && t >= r[0] && t <= r[1];
    const orders = r ? D.orders.filter((o) => inR(o.createdAt)) : [];
    const paid = orders.filter((o) => o.status !== 'open' && o.status !== 'void');
    const total = paid.reduce((a, o) => a + Calc.toCents(totalsOf(o).total), 0);
    const opts = [['h1', 'Last 1 hour'], ['h2', 'Last 2 hours'], ['h3', 'Last 3 hours'], ['today', 'Today'], ['custom', 'Choose times'], ['all', 'Everything']];
    const synced = Sync.state().status === 'on';
    return modalShell('Clear history', `
      <p class="muted" style="margin-top:0">Delete test or wrong sales made in a time range. The menu, staff, PINs and settings are never touched.</p>
      <div class="clear-opts">${opts.map(([k, l]) => `<button class="btn ${m.pick === k ? (k === 'all' ? 'danger' : 'primary') : 'ghost'}" data-a="ch-pick" data-v="${k}">${l}</button>`).join('')}</div>
      ${m.pick === 'custom' ? `<div class="two" style="margin-top:10px"><label class="f">From<input type="datetime-local" id="ch-from" value="${esc(m.from || '')}"></label><label class="f">To<input type="datetime-local" id="ch-to" value="${esc(m.to || '')}"></label></div>` : ''}
      <div class="clear-sum">${!r ? 'Pick a start and an end time.' : m.pick === 'all' ? `<strong>Everything</strong>: all ${D.orders.length} orders, kitchen tickets, shifts and the activity log.`
        : `<strong>${fmtDateTime(r[0])}</strong> to <strong>${fmtDateTime(r[1])}</strong><br>${orders.length} order${orders.length === 1 ? '' : 's'} (${money(Calc.fromCents(total))} paid) plus their kitchen tickets, shifts closed in that time and log entries. Older sales stay.`}</div>
      <p class="muted" style="font-size:13px">${synced ? 'This is removed on every connected device.' : 'Sync is not connected, so only this device is cleared.'} It cannot be undone. Tip: Export backup first.</p>`,
      `<button class="btn" data-a="close-modal">Cancel</button><button class="btn danger" data-a="ch-go" ${r && (orders.length || m.pick === 'all' || D.kitchen.length || D.audit.length) ? '' : 'disabled'}>Delete</button>`);
  }

  function confirmed(key, text, rerun) {
    if (UI._confirmed === key) { UI._confirmed = null; return true; }
    if (!rerun) return false;
    UI.modal = { type: 'confirm', text, key, rerun, prev: UI.modal };
    render();
    return false;
  }

  const A = {
    pin(v) {
      if (v === 'C') UI.pin = '';
      else if (v === '⌫') UI.pin = UI.pin.slice(0, -1);
      else if (UI.pin.length < 4) UI.pin += v;
      if (UI.pin.length === 4) {
        const role = UI.loginRole || 'cashier';
        const asMgr = role === 'manager';
        const who = D.staff.find((p) => p.pin === UI.pin && (p.role || 'cashier') === role);
        UI.pin = '';
        if (who) {
          UI.user = who; UI.cartOpen = false;
          UI.screen = role === 'kitchen' ? 'kitchen' : asMgr || openShift() ? 'register' : 'shift';
          unlockSound();
          if (role === 'kitchen') keepAwake();
        }
        else { render(); const d = $('#dots'); d.classList.add('shake'); return; }
      }
      render();
    },
    logout() { UI.locked = false; UI.user = null; UI.modal = null; UI.override = null; UI.loginRole = null; UI.pin = ''; render(); },
    'unlock-pin'(v) {
      if (v === 'C') UI.pin = '';
      else if (v === '⌫') UI.pin = UI.pin.slice(0, -1);
      else if (UI.pin.length < 4) UI.pin += v;
      if (UI.pin.length === 4) {
        // Check the PIN as it is now (it may have been changed on another device since this one signed in).
        const me = UI.user && (D.staff.find((p) => p.id === UI.user.id) || UI.user);
        const ok = me && UI.pin === me.pin;
        if (ok) UI.user = me;
        UI.pin = '';
        if (!ok) { render(); const d = $('#dots'); if (d) d.classList.add('shake'); return; }
        UI.locked = false; lastTouch = Date.now();
      }
      render();
    },
    'att-back'() { UI.att = { step: 'pick' }; render(); },
    'att-person'(v) { UI.att = { step: 'action', person: v }; render(); },
    'att-punch'(v) {
      const m = UI.att, p = crew().find((x) => x.id === m.person);
      if (!p) return A['att-back']();
      const now = Date.now(), r = openAtt(p.id), br = r && onBreak(r);
      const c = payCfg(), len = { lunch: c.lunch, coffee: c.coffee };
      const labels = { in: ['Timed in', 'in'], out: ['Timed out', 'out'], lunch: [`Lunch break until ${fmtTime(now + c.lunch * 60000)}. Started`, 'brk'], coffee: [`Coffee break until ${fmtTime(now + c.coffee * 60000)}. Started`, 'brk'] };
      if (v === 'in' && !r) D.attendance.push({ id: uid('att_'), person: p.id, name: p.name, in: now, out: null, breaks: [], createdAt: now });
      else if (v === 'out' && r && !br) r.out = now;
      else if ((v === 'lunch' || v === 'coffee') && r && !br && !breaksOf(r).some((b) => b.kind === v)) { r.breaks = breaksOf(r).concat([{ kind: v, out: now, in: now + len[v] * 60000, fixed: true }]); }
      else { render(); return toast('That button does not fit right now.'); }
      persist();
      UI.att = { step: 'done', label: labels[v][0], tone: labels[v][1], name: p.name, at: now }; render();
      clearTimeout(A._attT); A._attT = setTimeout(() => { if (UI.loginRole === 'attendance' && UI.att && UI.att.step === 'done') { UI.loginRole = null; UI.att = null; render(); } }, 3500);
    },
    'att-day'(v) { const d = new Date((UI.attDay || dayKey()) + 'T00:00'); d.setDate(d.getDate() + Number(v)); UI.attDay = dayKey(d); render(); },
    'att-open'(v) { UI.attOpen = UI.attOpen === v ? null : v; UI._keepScroll = true; render(); },
    'att-csv'() {
      const rows = [['Name', 'Date', 'Pay period', 'Time in', 'Lunch', 'Coffee breaks', 'Time out', 'Hours worked', 'Late (min)', 'Early out (min)', 'Overtime (min)', 'Penalty', 'Overtime pay', 'Pay']];
      D.attendance.slice().sort((a, b) => a.in - b.in).forEach((x) => { const q = payDay(x); rows.push([x.name, dayKey(x.in), payPeriod(x.in).label, fmtTime(x.in), breakText(x, 'lunch').replace(/<[^>]+>/g, ' '), breakText(x, 'coffee').replace(/<[^>]+>/g, ' '), x.out ? fmtTime(x.out) : '', (workedMs(x) / 3600e3).toFixed(2), q.late, q.early, q.ot, q.penalty.toFixed(2), q.otPay.toFixed(2), q.pay.toFixed(2)]); });
      download(`nomnomgo-attendance-${dayKey()}.csv`, rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
    },
    'crew-add'() {
      const n = ($('#crew-name').value || '').trim();
      if (!n) return toast('Type a name.');
      D.settings.crew = crew().concat([{ id: uid('p_'), name: n, pin: '' }]); persist(); render();
    },
    'crew-del'(v) {
      const p = crew().find((x) => x.id === v); if (!p) return;
      if (!confirmed('crew-del', `Remove ${p.name} from attendance? Their past time in / out stays in Reports.`, () => A['crew-del'](v))) return;
      D.settings.crew = crew().filter((x) => x.id !== v); persist(); render();
    },
    'login-role'(v) {
      if (v === 'attendance') { UI.loginRole = 'attendance'; UI.att = { step: 'pick' }; return render(); }
      UI.loginRole = v || null; UI.pin = '';
      // The kitchen screen shows no money, so the kitchen phone logs in without a PIN (Mark's choice).
      const cook = v === 'kitchen' && D.staff.find((p) => p.role === 'kitchen');
      if (cook) { UI.user = cook; UI.cartOpen = false; UI.screen = 'kitchen'; unlockSound(); keepAwake(); }
      render();
    },
    'cashier-orders'() { UI.modal = { type: 'find', kind: 'card', num: '' }; render(); },
    'find-kind'(v) { UI.modal.kind = v; UI.modal.num = ''; UI.modal.msg = ''; render(); },
    'find-key'(v) {
      const m = UI.modal; m.msg = '';
      if (v === 'C') m.num = ''; else if (v === '⌫') m.num = m.num.slice(0, -1); else if (m.num.length < 4) m.num += v;
      render();
    },
    'find-go'() {
      const m = UI.modal;
      if (!m.num) return;
      const n = String(parseInt(m.num, 10));
      if (m.kind === 'card') {
        const u = cardUse(n);
        if (!u) { m.msg = `Card ${n} is free. No order is using it.`; return render(); }
        if (u.state === 'unpaid') return loadOrder(u.order.id);
        UI.modal = { type: 'find', kind: 'card', num: '', paidCard: n, orderId: u.order.id }; return render();
      }
      const o = D.orders.find((x) => x.no === +n && x.status === 'open');
      if (!o) { m.msg = `No unpaid order #${n.padStart(3, '0')} today.`; return render(); }
      loadOrder(o.id);
    },
    'shift-done'() { if (isMgr()) { UI.modal = null; render(); } else A.logout(); },
    nav(v) {
      if (UI.override && v !== 'receipts') UI.override = null;
      if (v === 'receipts' && !isMgr() && !UI.override) { UI.modal = { type: 'mgrPin', pin: '' }; return render(); }
      UI.screen = v; UI.modal = null; render();
    },
    mpin(v) {
      const m = UI.modal;
      m.shake = false;
      if (v === 'C') m.pin = '';
      else if (v === '⌫') m.pin = m.pin.slice(0, -1);
      else if (m.pin.length < 4) m.pin += v;
      if (m.pin.length === 4) {
        const mgr = D.staff.find((p) => p.pin === m.pin && p.role === 'manager');
        m.pin = '';
        if (!mgr) { m.shake = true; audit('Wrong manager PIN', m.reason || 'Open receipts', 0); persist(); return render(); }
        if (m.fn) { UI.modal = m.prev || null; m.fn(mgr.name); persist(); return render(); }
        UI.override = { by: mgr.name, until: Date.now() + 3 * 60000 };
        audit('Opened receipts', 'Manager override', 0, mgr.name);
        persist();
        clearTimeout(UI._ovTimer);
        UI._ovTimer = setTimeout(() => { if (UI.override) { UI.override = null; UI.modal = null; render(); toast('Receipts closed.'); } }, 3 * 60000);
        UI.modal = null; UI.screen = 'receipts';
      }
      render();
    },
    'end-override'() { UI.override = null; UI.screen = 'register'; UI.modal = null; render(); },
    cat(v) { UI.cat = v; UI.search = ''; UI.searchOpen = false; render(); },
    'search-toggle'() {
      UI.searchOpen = !(UI.searchOpen || UI.search.trim());
      UI.search = '';
      render();
      if (UI.searchOpen) { const s = $('#search'); if (s) s.focus(); }
    },
    item(v) { tapItem(v); },
    cart() { UI.cartOpen = true; render(); },
    'cart-close'() { UI.cartOpen = false; render(); },
    line(v) { UI.modal = { type: 'line', idx: +v }; render(); },
    type(v) {
      UI.ticket.type = v;
      if (!needsCard(UI.ticket)) { UI.ticket.table = null; UI.ticket.cardSeq = null; }
      if (UI.ticket.id) saveTicket({ noKitchen: true });
      render();
    },
    'pick-table'() { UI.modal = { type: 'table' }; render(); },
    'set-table'(v) {
      const u = cardUse(v, UI.ticket.id);
      if (u && u.state === 'unpaid' && !UI.ticket.lines.length) { UI.modal = null; loadOrder(u.order.id); return; }
      if (u) return toast(`Card ${v} is still in use (${orderNo(u.order)}, ${u.state === 'unpaid' ? 'not paid' : 'being prepared'}).`);
      UI.ticket.table = v;
      const next = UI.afterCard; UI.afterCard = null;
      UI.modal = null;
      if (UI.ticket.id) saveTicket({ noKitchen: true });
      if (next) return A[next]();
      render();
    },
    'ticket-more'() { UI.modal = { type: 'ticketMore', kind: (UI.ticket.discount || {}).kind || 'percent' }; render(); },
    'tm-kind'(v) { UI.ticket.discount = v === 'sc' ? { kind: 'sc', count: 1, guests: 1 } : v === 'none' ? null : { kind: v, value: 0 }; UI.ticket.customer = $('#tm-customer').value; render(); },
    'tm-quick'(v) { $('#tm-disc').value = v; UI.ticket.discount = { kind: 'percent', value: +v }; UI.ticket.customer = $('#tm-customer').value; render(); },
    'tm-save'() {
      const t = UI.ticket;
      const kind = (t.discount || {}).kind || 'percent';
      if (kind === 'sc') {
        const guests = Math.max(1, parseInt($('#tm-sc-guests').value, 10) || 1);
        const count = Math.min(guests, Math.max(0, parseInt($('#tm-sc-count').value, 10) || 0));
        t.discount = count ? { kind, count, guests, idNo: $('#tm-sc-id').value.trim(), name: $('#tm-sc-name').value.trim() } : null;
        t.customer = $('#tm-customer').value.trim();
        UI.modal = null;
        if (t.id) saveTicket({ noKitchen: true });
        return render();
      }
      // Cashiers can only give Senior/PWD; % and peso discounts are owner only (Mark, 2 Dec 2026).
      const val = isMgr() ? parseFloat(($('#tm-disc') || {}).value) || 0 : 0;
      if (!isMgr() && val > 0) {
        const sub = totalsOf(Object.assign({}, t, { discount: null })).subtotal;
        const pct = kind === 'percent' ? val : (val / (sub || 1)) * 100;
        if (pct > (+settings().maxCashierDiscount || 0) + 1e-9) {
          const customer = $('#tm-customer').value.trim();
          return withManager(`Discount over ${settings().maxCashierDiscount}%`, (by) => {
            t.discount = { kind, value: val, approvedBy: by };
            t.customer = customer;
            audit('Approved discount over cashier limit', `${kind === 'percent' ? val + '%' : money(val)} off ${lineSummary(t.lines)}`, totalsOf(t).discount, by);
            UI.modal = null;
            if (t.id) saveTicket({ noKitchen: true });
            render();
          });
        }
      }
      t.discount = val > 0 ? { kind, value: val } : null;
      t.customer = $('#tm-customer').value.trim();
      UI.modal = null;
      if (t.id) saveTicket({ noKitchen: true });
      render();
    },
    'void-ticket'() {
      if (!confirmed('void', 'Void this order? It will be cancelled and removed from the kitchen screen.', () => A['void-ticket']())) return;
      withManager('Void order', (by) => {
        const o = D.orders.find((x) => x.id === UI.ticket.id);
        if (o) { o.status = 'void'; o.voidedBy = UI.user.name; o.voidApprovedBy = by; o.voidedAt = Date.now(); audit('Voided order', `${orderNo(o)}: ${lineSummary(o.lines)}`, totalsOf(o).total, by); }
        D.kitchen.forEach((k) => { if (k.orderId === UI.ticket.id) k.status = 'done'; });
        persist(); UI.ticket = newTicket(); UI.modal = null; render(); toast('Order voided.');
      });
    },
    'clear-ticket'() {
      UI.afterCard = null;
      const t = UI.ticket;
      if (!t.id && t.lines.length && !confirmed('clear', 'Cancel this order? A manager must approve.', () => A['clear-ticket']())) return;
      if (!t.id && t.lines.length) {
        return withManager('Cancel order that was rung up', (by) => {
          audit('Cancelled order before saving', lineSummary(t.lines), totalsOf(t).total, by);
          persist(); UI.ticket = newTicket(); render();
        });
      }
      if (t.id && t.lines.some((l) => !l.sent)) { saveTicket(); toast(`Saved ${orderNo(t)} and sent new items to the kitchen.`); }
      UI.ticket = newTicket(); render();
    },
    'save-ticket'() {
      const t = UI.ticket;
      assignCard(t);
      const o = saveTicket();
      toast(`Saved ${orderNo(o)}${o.table ? ' · give card ' + cardTag(o.table, o) : ''}.`);
      UI.ticket = newTicket(); render();
    },
    charge() {
      if (!UI.ticket.lines.length) return;
      if (!openShift()) { UI.screen = 'shift'; render(); return toast('Open a shift first, then charge.'); }
      assignCard(UI.ticket);
      if (!UI.ticket.id) saveTicket(); // gives it a number and sends to kitchen
      UI.modal = { type: 'pay', method: 'Cash', amount: '' };
      render();
    },
    'pay-method'(v) { UI.modal.method = v; UI.modal.amount = ''; render(); },
    'pay-quick'(v) { UI.modal.amount = String(v); render(); },
    'pay-confirm'() {
      const t = UI.ticket;
      const due = balanceOf(t);
      const m = UI.modal;
      const inp = $('#pay-amt');
      let entered = inp && inp.value !== '' ? parseFloat(inp.value) : due;
      if (isNaN(entered) || entered <= 0) return toast('Enter an amount.');
      entered = Math.round(entered * 100) / 100;
      const applied = Math.min(entered, due);
      const p = { method: m.method, amount: applied, at: Date.now(), by: UI.user.name };
      if (m.method === 'Cash') { p.tendered = entered; p.change = Math.round((entered - applied) * 100) / 100; }
      else if (entered > due) return toast(`${m.method} amount can't be more than ${money(due)}.`);
      t.payments.push(p);
      if (balanceOf(t) <= 0.0001) finishPayment();
      else { saveTicket({ noKitchen: true }); UI.modal = { type: 'pay', method: m.method, amount: '' }; render(); toast(`${money(applied)} received. ${money(balanceOf(t))} left to pay.`); }
    },
    'print-receipt'(v) { const o = D.orders.find((x) => x.id === v); if (o) printReceipt(o, { reprint: !(UI.modal && UI.modal.justPaid) }); },
    async 'printer-connect'() {
      try { const name = await Printer.connect(true); toast(`Connected to ${name}.`); UI._keepScroll = true; render(); }
      catch (e) { toast(e && e.name === 'NotFoundError' ? 'No printer chosen.' : `Could not connect: ${(e && e.message) || e}`); }
    },
    'printer-test'() {
      if (printMode() === 'system') { $('#print-area').innerHTML = `<div class="receipt"><div class="c big">${esc(settings().businessName)}</div><div class="c">Printer test</div><hr><div class="c">If this prints, printing is ready.</div></div>`; setTimeout(() => window.print(), 50); return; }
      sendToPrinter(testDoc(), 'Test page');
    },
    refund(v) {
      const o = D.orders.find((x) => x.id === v);
      if (!o) return;
      UI.modal = { type: 'refund', orderId: v, sel: {}, method: ((o.payments || [])[0] || {}).method || 'Cash', prev: UI.modal };
      render();
    },
    'rf-qty'(v, el) {
      const m = UI.modal; m.reason = ($('#rf-reason') || {}).value || m.reason || ''; const o = D.orders.find((x) => x.id === m.orderId);
      const idx = +el.dataset.i; const max = o.lines[idx].qty - refundedQty(o, idx);
      m.sel[idx] = Math.max(0, Math.min(max, (m.sel[idx] || 0) + +v)); render();
    },
    'rf-all'() {
      const m = UI.modal; m.reason = ($('#rf-reason') || {}).value || m.reason || ''; const o = D.orders.find((x) => x.id === m.orderId);
      o.lines.forEach((l, idx) => { m.sel[idx] = l.qty - refundedQty(o, idx); }); render();
    },
    'rf-method'(v) { UI.modal.reason = ($('#rf-reason') || {}).value || UI.modal.reason || ''; UI.modal.method = v; render(); },
    'rf-confirm'() {
      const m = UI.modal; const o = D.orders.find((x) => x.id === m.orderId);
      const reason = ($('#rf-reason') || {}).value || '';
      const amount = refundAmount(o, m.sel);
      if (!(amount > 0)) return toast('Choose what is being returned.');
      if (!reason.trim()) return toast('Write the reason for the return.');
      withManager(`Refund ${money(amount)} for ${orderNo(o)}`, (by) => {
        const items = Object.entries(m.sel).filter(([, q]) => q > 0).map(([idx, qty]) => ({ idx: +idx, qty, name: o.lines[+idx].name }));
        o.refunds = refundsOf(o).slice();
        o.refunds.push({ at: Date.now(), by: UI.user.name, approvedBy: by, items, amount, method: m.method, reason: reason.trim(), shiftId: openShift() ? openShift().id : null });
        const full = o.lines.every((l, idx) => refundedQty(o, idx) >= l.qty);
        o.status = full ? 'refunded' : 'part-refunded';
        o.refundedAt = Date.now();
        audit(full ? 'Refund (whole order)' : 'Refund (some items)', `${orderNo(o)}: ${items.map((x) => x.qty + 'x ' + x.name).join(', ')} · ${m.method} · ${reason.trim()}`, amount, by);
        persist();
        UI.modal = { type: 'receipt', orderId: o.id };
        render(); toast(`Refunded ${money(amount)} by ${m.method}.`);
      });
    },
    'view-receipt'(v) { UI.modal = { type: 'receipt', orderId: v }; render(); },
    'open-order'(v) { loadOrder(v); },
    // After payment: go to the Orders page and show that order's items (no prices).
    'view-paid-order'(v) { const po = D.orders.find((o) => o.id === v); UI.screen = po && isQuick(po) && !po.table ? 'quick' : 'tickets'; UI.cartOpen = false; UI.modal = { type: 'cardItems', orderId: v }; render(); },
    'voice-test'() { unlockSound(); playAlert('bell'); setTimeout(() => { if (!sayText('New order! Card 1, dine in. Card 3, ready!')) toast('This device has no text-to-speech voice.'); }, 1100); },
    'sound-test'(v) { unlockSound(); setTimeout(() => playAlert(v), 50); if (!v) { UI._keepScroll = true; render(); } },
    'sound-pick'(v) { D.settings.alertSound = v; persist(); unlockSound(); playAlert(v); UI._keepScroll = true; render(); toast('Kitchen sound changed. Other devices get it through sync.'); },
    'card-items'(v) { UI.modal = { type: 'cardItems', orderId: v }; render(); },
    'orders-day'(v) { UI.ordersDay = v === dayKey() ? null : v; render(); window.scrollTo(0, 0); },
    'orders-today'() { UI.ordersDay = null; render(); },
    'serve-ask'(v) { const o = D.orders.find((x) => x.id === v); if (!o) return; UI.modal = { type: 'find', paidCard: cardTag(o.table, o), orderId: v }; render(); },
    'table-tile'(v) {
      const u = cardUse(v);
      if (u && u.state === 'unpaid') return loadOrder(u.order.id);
      if (u) { UI.modal = { type: 'find', paidCard: cardTag(v, u.order), orderId: u.order.id }; return render(); }
      const last = cardOrdersOn(v, dayKey()).pop();
      if (last && isMgr()) { UI.modal = { type: 'receipt', orderId: last.id }; return render(); }
      UI.screen = 'register'; render();
    },
    'free-card'(v) {
      const o = D.orders.find((x) => x.id === v);
      if (o && !o.servedAt) {
        // An order from an earlier day (cleared later by the owner): record it as served when it was ready,
        // so today's served count and serving times are not thrown off.
        const late = dayKey(o.createdAt) < dayKey();
        const k = late ? kitchenOf(o) : null;
        o.servedAt = late ? ((k && k.readyAt) || o.paidAt || o.createdAt) : Date.now(); o.servedBy = UI.user.name;
        if (late) o.servedLate = Date.now();
      }
      D.kitchen.forEach((k) => { if (k.orderId === v && k.status !== 'done') { k.status = 'done'; k.doneAt = Date.now(); if (o && o.servedLate) k.autoCleared = true; } });
      persist(); UI.modal = null; render();
      toast(o ? `Card ${cardTag(o.table, o)} served${o.servedAt ? ' in ' + mins(o.servedAt - o.createdAt) : ''}.` : 'Served.');
    },
    'k-line'(v, el) { const k = D.kitchen.find((x) => x.id === v); if (k) { const l = k.lines[+el.dataset.i]; l.done = !l.done; persist(); UI._keepScroll = true; render(); } },
    'k-done'(v) { const k = D.kitchen.find((x) => x.id === v); if (k) { k.status = 'done'; k.doneAt = Date.now(); persist(); UI._keepScroll = true; render(); } },
    'k-step'(v, el) {
      const k = D.kitchen.find((x) => x.id === v); if (!k) return;
      const st = el.dataset.s, now = Date.now();
      if (st === 'waiting') { k.acceptedAt = now; k.acceptedBy = UI.user.name; }
      if (st === 'preparing') { if (!k.acceptedAt) { k.acceptedAt = now; k.acceptedBy = UI.user.name; } if (!k.prepAt) k.prepAt = now; delete k.readyAt; }
      if (st === 'ready') { k.readyAt = now; }
      k.status = st; persist(); UI._keepScroll = true; render();
    },
    'k-tab'(v) { UI.kTab = v; render(); window.scrollTo(0, 0); },
    'k-recall'(v) { const k = D.kitchen.find((x) => x.id === v); if (k) { k.status = 'new'; persist(); render(); } },
    'open-shift'() {
      const raw = $('#start-cash').value.trim();
      const v = parseFloat(raw);
      if (raw === '' || isNaN(v) || v < 0) return toast('Enter the petty cash in the drawer (type 0 if empty).');
      D.shifts.push({ id: uid('sh_'), openedAt: Date.now(), openedBy: UI.user.name, startCash: v, moves: [] });
      UI.screen = 'register'; persist(); render(); toast('Shift started. Ready to sell.');
    },
    'fix-start'() {
      const sh = openShift(); if (!sh) return;
      UI.modal = { type: 'fixStart', amount: String(sh.startCash || '') }; render();
    },
    'fix-start-save'() {
      const sh = openShift(); const v = parseFloat($('#fix-start-amt').value);
      if (!sh || isNaN(v) || v < 0) return toast('Enter the petty cash.');
      audit('Petty cash corrected', `${money(sh.startCash)} → ${money(v)}`, v - (sh.startCash || 0), UI.user.name);
      sh.startCash = v; persist(); UI.modal = null; render(); toast('Petty cash updated.');
    },
    'cash-move'(v) {
      const amt = parseFloat($('#move-amt').value);
      const note = $('#move-note').value.trim();
      if (!(amt > 0)) return toast('Enter an amount.');
      if (v === 'out' && !note) return toast('Write what the cash is for.');
      const go = (by) => {
        openShift().moves.push({ type: v, amount: amt, note, at: Date.now(), by: UI.user.name, approvedBy: by || '' });
        audit(v === 'in' ? 'Cash paid in' : 'Cash paid out', note || '(no reason given)', amt, by);
        persist(); render();
      };
      if (v === 'out') return withManager(`Pay out ${money(amt)} from the drawer`, go);
      go();
    },
    'close-shift'() {
      const inp = $('#count-cash').value;
      if (inp === '') return toast('Count the cash in the drawer first.');
      const sh = openShift();
      sh.expectedCash = shiftCash(sh); sh.countedCash = parseFloat(inp) || 0; sh.closedAt = Date.now(); sh.closedBy = UI.user.name;
      sh.sales = Calc.fromCents(shiftSales(sh).total);
      persist();
      UI.modal = { type: 'shiftClosed', shiftId: sh.id };
      render();
    },
    range(v) { UI.report.range = v; UI.report.tip = null; if (v !== 'custom' && !UI.report.anchor) UI.report.anchor = dayKey(); render(); },
    period(v) { UI.report.anchor = dayKey(shiftAnchor(UI.report.range, anchorDate(), Number(v)).getTime()); UI.report.tip = null; render(); },
    'chart-tip'(v) { UI.report.tip = UI.report.tip === Number(v) ? null : Number(v); UI._keepScroll = true; render(); },
    'export-csv'() { exportCSV(); },
    'items-tab'(v) { UI.itemsTab = v; render(); },
    'toggle-soldout'(v) { const i = itemById(v); i.soldOut = !i.soldOut; persist(); UI._keepScroll = true; render(); },
    'edit-item'(v) {
      const src = v ? itemById(v) : { id: '', name: '', catId: UI.cat || (D.categories[0] || {}).id, variants: [{ name: 'Regular', price: 0 }], groups: [], active: true, soldOut: false };
      UI.modal = { type: 'editItem', draft: JSON.parse(JSON.stringify(src)) }; render();
    },
    'ei-add-var'() { readItemDraft(); UI.modal.draft.variants.push({ name: '', price: 0 }); render(); },
    'ei-del-var'(v) { readItemDraft(); UI.modal.draft.variants.splice(+v, 1); render(); },
    'ei-save'() {
      readItemDraft();
      const d = UI.modal.draft;
      if (!d.name.trim()) return toast('Give the item a name.');
      d.variants = d.variants.filter((x) => x.name.trim() || x.price);
      if (!d.variants.length) d.variants = [{ name: 'Regular', price: 0 }];
      d.variants.forEach((x) => { if (!x.name.trim()) x.name = 'Regular'; });
      if (d.id) Object.assign(itemById(d.id), d); else D.items.push(Object.assign(d, { id: uid('i_') }));
      persist(); UI.modal = null; UI._keepScroll = true; render(); toast('Item saved.');
    },
    'ei-delete'() { if (!confirmed('del-item', 'Delete this item?', () => A['ei-delete']())) return; D.items = D.items.filter((i) => i.id !== UI.modal.draft.id); persist(); UI.modal = null; render(); },
    'edit-cat'(v) { UI.modal = { type: 'editCat', draft: v ? Object.assign({}, catById(v)) : { id: '', name: '', color: '#d9480f' } }; render(); },
    'ec-color'(v) { UI.modal.draft.name = $('#ec-name').value; UI.modal.draft.color = v; render(); },
    'ec-save'() {
      const d = UI.modal.draft; d.name = $('#ec-name').value.trim();
      if (!d.name) return toast('Give the category a name.');
      if (d.id) Object.assign(catById(d.id), d); else D.categories.push(Object.assign(d, { id: uid('c_') }));
      persist(); UI.modal = null; render();
    },
    'ec-delete'() {
      const id = UI.modal.draft.id;
      if (D.items.some((i) => i.catId === id)) return toast('Move or delete the items in this category first.');
      D.categories = D.categories.filter((c) => c.id !== id); persist(); UI.modal = null; render();
    },
    'cat-move'(v, el) {
      const i = +v, j = i + +el.dataset.d;
      if (j < 0 || j >= D.categories.length) return;
      [D.categories[i], D.categories[j]] = [D.categories[j], D.categories[i]]; persist(); render();
    },
    'edit-group'(v) { UI.modal = { type: 'editGroup', draft: v ? JSON.parse(JSON.stringify(groupById(v))) : { id: '', name: '', min: 0, max: 1, options: [{ name: '', price: 0 }] } }; render(); },
    'eg-add-opt'() { readGroupDraft(); UI.modal.draft.options.push({ name: '', price: 0 }); render(); },
    'eg-del-opt'(v) { readGroupDraft(); UI.modal.draft.options.splice(+v, 1); render(); },
    'eg-save'() {
      readGroupDraft();
      const d = UI.modal.draft;
      if (!d.name.trim()) return toast('Give the group a name.');
      d.options = d.options.filter((o) => o.name.trim());
      d.min = Math.max(0, d.min | 0); d.max = Math.max(1, d.max | 0, d.min);
      if (d.id) Object.assign(groupById(d.id), d); else D.groups.push(Object.assign(d, { id: uid('g_') }));
      persist(); UI.modal = null; render();
    },
    'eg-delete'() {
      if (!confirmed('del-group', 'Delete this modifier group? It will be removed from all items.', () => A['eg-delete']())) return;
      const id = UI.modal.draft.id;
      D.groups = D.groups.filter((g) => g.id !== id); D.items.forEach((i) => (i.groups = i.groups.filter((g) => g !== id)));
      persist(); UI.modal = null; render();
    },
    'edit-staff'(v) { UI.modal = { type: 'editStaff', draft: v ? Object.assign({}, D.staff.find((p) => p.id === v)) : { id: '', name: '', pin: '', role: 'cashier' } }; render(); },
    'es-save'() {
      const d = UI.modal.draft;
      d.name = $('#es-name').value.trim(); d.pin = $('#es-pin').value.trim(); d.role = $('#es-role').value;
      if (!d.name) return toast('Enter a name.');
      if (!/^\d{4}$/.test(d.pin)) return toast('PIN must be 4 digits.');
      if (D.staff.some((p) => p.pin === d.pin && p.id !== d.id)) return toast('Someone already uses that PIN.');
      const others = D.staff.filter((p) => p.id !== d.id);
      if (d.role !== 'manager' && !others.some((p) => p.role === 'manager')) return toast('Keep at least one manager.');
      if (d.id) Object.assign(D.staff.find((p) => p.id === d.id), d); else D.staff.push(Object.assign(d, { id: uid('s_') }));
      if (UI.user && UI.user.id === d.id) UI.user = D.staff.find((p) => p.id === d.id);
      persist(); UI.modal = null; render();
    },
    'es-delete'() {
      const id = UI.modal.draft.id;
      const rest = D.staff.filter((p) => p.id !== id);
      if (!rest.some((p) => p.role === 'manager')) return toast('Keep at least one manager.');
      if (!confirmed('del-staff', 'Delete this staff member?', () => A['es-delete']())) return;
      D.staff = rest; persist(); UI.modal = null; render();
    },
    backup() { download(`nomnomgo-pos-backup-${dayKey()}.json`, JSON.stringify(D), 'application/json'); },
    'clear-sales'() {
      const now = new Date(), pad = (x) => String(x).padStart(2, '0'), loc = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      UI.modal = { type: 'clearHist', pick: 'h1', from: loc(new Date(now - 3600e3)), to: loc(now) }; render();
    },
    'ch-pick'(v) { const m = UI.modal; if ($('#ch-from')) { m.from = $('#ch-from').value; m.to = $('#ch-to').value; } m.pick = v; render(); },
    'ch-go'() {
      const m = UI.modal;
      if ($('#ch-from')) { m.from = $('#ch-from').value; m.to = $('#ch-to').value; }
      const r = clearRangeOf(m);
      if (!r) return toast('Pick a start and an end time.');
      if (m.pick === 'all') return A['clear-all']();
      const label = { h1: 'the last hour', h2: 'the last 2 hours', h3: 'the last 3 hours', today: 'today' }[m.pick] || `${fmtDateTime(r[0])} to ${fmtDateTime(r[1])}`;
      if (!confirmed('clear-range', `Delete all orders and records from ${label}? This cannot be undone.`, () => { UI.modal = m; A['ch-go'](); })) return;
      const c = { id: uid('clr_'), from: r[0], to: r[1], at: Date.now() };
      const synced = Sync.state().status === 'on';
      Sync.applyClears(D, [c]);
      audit('History cleared', `Deleted records from ${label}`, 0);
      UI.modal = null; UI.ticket = newTicket(); persist(); render();
      if (synced) Sync.clearRange(c).then(() => toast('Cleared on every device.')).catch((e) => toast('Cleared here, but the cloud copy failed: ' + e.message));
      else toast('Cleared on this device.');
    },
    'clear-all'() {
      const synced = Sync.state().status === 'on';
      if (!confirmed('clear-sales', `Delete ALL orders, kitchen tickets, shifts and the activity log${synced ? ' on EVERY connected device' : ' on this tablet'}? The menu, staff, PINs and settings stay. This cannot be undone.`, () => A['clear-all']())) return;
      UI.modal = null;
      const at = Date.now();
      D.syncMeta = D.syncMeta || {}; D.syncMeta.resetAt = at;
      D.orders = []; D.kitchen = []; D.shifts = []; D.audit = []; D.seq = { date: '', n: 0 };
      Store.save(D); UI.ticket = newTicket(); render();
      if (synced) Sync.resetAll(at).then(() => toast('All history cleared on every device.')).catch((e) => toast('Cleared here, but the cloud copy failed: ' + e.message));
      else toast(Sync.config() ? 'History cleared here. Sync is not connected, so other devices still have theirs: clear again once connected.' : 'Sales history cleared.');
    },
    'sync-connect'() {
      let firebase;
      const cfgText = ($('#sync-cfg') || {}).value || '';
      if (!cfgText.trim()) firebase = Sync.SHOP_FIREBASE;
      else { try { firebase = Sync.parseConfig(cfgText); } catch (e) { return toast(e.message); } }
      // Phones often add a space, a capital letter or an invisible character to emails: clean them out.
      const draft = UI.syncDraft || {};
      const email = ($('#sync-email').value || draft['sync-email'] || '').replace(/[\s\u00A0\u200B-\u200D\uFEFF]/g, '').toLowerCase();
      const password = $('#sync-pass').value || draft['sync-pass'] || '';
      if (!email) return toast('Type the shop login email (nomnomgo.shop@gmail.com).');
      if (!password) return toast('The password box is empty. Type the shop password (the one you set in Firebase).');
      UI.syncDraft = null;
      if (!/^[^@]+@[^@]+\.[a-z]{2,}$/.test(email)) return toast(`"${email}" is not a full email. It should look like nomnomgo.shop@gmail.com`);
      Sync.stop();
      Sync.setConfig({ firebase, email, password });
      Sync.start(D, onSync); UI._keepScroll = true; render();
    },
    'sync-retry'() { Sync.stop(); Sync.start(D, onSync); },
    'sync-off'() {
      if (!confirmed('sync-off', 'Disconnect this device from sync? Its data stays on it, but it will stop getting new orders.', () => A['sync-off']())) return;
      Sync.stop(); Sync.setConfig(null); UI._keepScroll = true; render(); toast('Sync turned off on this device.');
    },
    'factory-reset'() {
      if (!confirmed('reset', 'Reset EVERYTHING (menu, staff, settings and sales) to the starting demo? This cannot be undone.', () => A['factory-reset']())) return;
      localStorage.removeItem(Store.KEY); location.reload();
    },
    'close-modal'() { UI.modal = UI.modal && UI.modal.type === 'mgrPin' && UI.modal.prev ? UI.modal.prev : null; render(); },
    'qr-remove'(v) { delete D.settings.qrImages[v]; persist(); UI._keepScroll = true; render(); },
    'confirm-yes'() { const m = UI.modal; UI.modal = m.prev; UI._confirmed = m.key; m.rerun(); UI._confirmed = null; },
    'confirm-no'() { UI.modal = UI.modal.prev; render(); },
    backdrop(v, el, ev) { if (ev.target === el && UI.modal && !['pay', 'confirm'].includes(UI.modal.type)) { UI.modal = null; render(); } },
    'm-variant'(v) { UI.modal.note = $('#m-note').value; if ($('#m-price')) UI.modal.price = $('#m-price').value; UI.modal.variant = +v; render(); },
    'm-opt'(v, el) {
      const m = UI.modal; m.note = $('#m-note').value; if ($('#m-price')) UI.modal.price = $('#m-price').value;
      const g = groupById(el.dataset.g); const i = +v;
      const cur = m.sel[g.id] || [];
      if (cur.includes(i)) m.sel[g.id] = cur.filter((x) => x !== i);
      else if (g.max <= 1) m.sel[g.id] = [i];
      else if (cur.length < g.max) m.sel[g.id] = cur.concat(i);
      else return toast(`Up to ${g.max} for ${g.name}.`);
      render();
    },
    'm-qty'(v) { const m = UI.modal; m.note = $('#m-note').value; if ($('#m-price')) UI.modal.price = $('#m-price').value; m.qty = Math.max(1, m.qty + +v); render(); },
    'm-add'() {
      const m = UI.modal; const item = itemById(m.itemId);
      const note = $('#m-note').value.trim();
      let variant = item.variants[m.variant];
      if (item.variablePrice) {
        const p = Math.round((parseFloat($('#m-price').value) || 0) * 100) / 100;
        if (!(p > 0)) return toast('Enter the price.');
        variant = { name: variant.name, price: p };
      }
      UI.modal = null;
      addLine(item, variant, selectedMods(m), m.qty, note);
    },
    'l-qty'(v) {
      const idx = UI.modal.idx;
      const t = UI.ticket;
      const l = t.lines[idx];
      if (!l.sent) {
        l.note = $('#l-note').value.trim();
        l.qty = Math.max(1, l.qty + +v);
        return render();
      }
      if (+v > 0) {
        // Extra portion of something already sent: add it as a new line so the kitchen gets it.
        const extra = t.lines.find((x) => !x.sent && x.itemId === l.itemId && x.variant === l.variant && x.unitPrice === l.unitPrice && JSON.stringify(x.mods) === JSON.stringify(l.mods) && !x.note);
        if (extra) extra.qty += 1; else t.lines.push(Object.assign({}, l, { qty: 1, sent: false, note: '', mods: l.mods.slice() }));
        UI.modal = null; render();
        return toast(`Added 1 more ${l.name}. Save to send it to the kitchen.`);
      }
      if (l.qty <= 1) return A['l-remove']();
      withManager(`Reduce ${l.name} (already sent to kitchen)`, (by) => {
        l.qty -= 1;
        audit('Reduced item already sent to kitchen', `${orderNo(t)}: ${l.name} ${l.qty + 1} → ${l.qty}`, Calc.fromCents(Calc.lineUnitCents(l)), by);
        if (t.id) saveTicket({ noKitchen: true });
        UI.modal = { type: 'line', idx }; render();
      });
    },
    'l-remove'() {
      const idx = UI.modal.idx;
      const t = UI.ticket;
      const l = t.lines[idx];
      const remove = (by) => {
        t.lines.splice(idx, 1); UI.modal = null;
        if (l.sent) {
          audit('Removed item already sent to kitchen', `${t.id ? orderNo(t) + ': ' : ''}${lineSummary([l])}`, Calc.fromCents(Calc.lineTotalCents(l)), by);
          if (t.id) saveTicket({ noKitchen: true });
          toast('Removed. Tell the kitchen if they already started it.');
        } else {
          audit('Removed item before saving', lineSummary([l]), Calc.fromCents(Calc.lineTotalCents(l)));
        }
        persist(); render();
      };
      if (l.sent) return withManager(`Remove ${l.name} (already sent to kitchen)`, remove);
      remove();
    },
    'l-done'() {
      const l = UI.ticket.lines[UI.modal.idx];
      if (l && !l.sent) l.note = $('#l-note').value.trim();
      UI.modal = null;
      if (l && l.sent && UI.ticket.id) saveTicket({ noKitchen: true });
      render();
    },
  };

  function readItemDraft() {
    const d = UI.modal.draft;
    d.name = $('#ei-name').value;
    d.catId = $('#ei-cat').value;
    d.active = $('#ei-active').checked;
    d.variablePrice = $('#ei-variable').checked;
    d.variants = d.variants.map((v, i) => ({ name: $(`[data-var-name="${i}"]`).value, price: Math.round((parseFloat($(`[data-var-price="${i}"]`).value) || 0) * 100) / 100 }));
    d.groups = D.groups.filter((g) => $(`[data-grp="${g.id}"]`).checked).map((g) => g.id);
  }

  function readGroupDraft() {
    const d = UI.modal.draft;
    d.name = $('#eg-name').value;
    d.min = parseInt($('#eg-min').value, 10) || 0;
    d.max = parseInt($('#eg-max').value, 10) || 1;
    d.options = d.options.map((o, i) => ({ name: $(`[data-opt-name="${i}"]`).value, price: Math.round((parseFloat($(`[data-opt-price="${i}"]`).value) || 0) * 100) / 100 }));
  }

  /* ---------------- Events ---------------- */

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-a]');
    if (!el) return;
    const fn = A[el.dataset.a];
    if (fn) fn(el.dataset.v, el, ev);
  });

  document.addEventListener('input', (ev) => {
    const el = ev.target;
    // Keep what is typed in the sync form if the screen redraws (owner lock, sync status, switching apps).
    if (el.id === 'sync-email' || el.id === 'sync-pass') { UI.syncDraft = UI.syncDraft || {}; UI.syncDraft[el.id] = el.value; }
    if (el.id === 'search') {
      UI.search = el.value;
      const pos = el.selectionStart;
      render();
      const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
    } else if (el.id === 'pay-amt' && UI.modal && UI.modal.type === 'pay' && UI.modal.method === 'Cash') {
      UI.modal.amount = el.value;
      const due = balanceOf(UI.ticket); const a = parseFloat(el.value);
      const box = el.closest('div').querySelector('strong');
      if (box) box.textContent = money(!isNaN(a) && a > due ? a - due : 0);
    }
  });

  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.dataset.set) {
      const k = el.dataset.set;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') v = parseFloat(v) || 0;
      if (k === 'diningOptions' || k === 'paymentMethods') v = String(v).split(',').map((s) => s.trim()).filter(Boolean);
      if (k === 'paymentMethods' && !v.length) v = ['Cash'];
      if (k === 'diningOptions' && !v.length) v = ['Dine in', 'Takeaway'];
      D.settings[k] = v; persist(); toast('Saved.');
      if (k === 'paymentMethods' || k === 'currency' || k === 'printMode') { UI._keepScroll = true; render(); }
      if (k === 'diningOptions') UI.ticket.type = v[0];
    } else if (el.id === 'pay-amt' && UI.modal && UI.modal.type === 'pay') {
      UI.modal.amount = el.value; if (UI.modal.method === 'PayNow') render();
    } else if (el.dataset.qr && el.files[0]) {
      const method = el.dataset.qr;
      const img = new Image();
      img.onload = () => {
        // Shrink the picture so it fits comfortably in the tablet's storage.
        const scale = Math.min(1, 600 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        D.settings.qrImages[method] = c.toDataURL('image/png');
        persist(); UI._keepScroll = true; render(); toast(`${method} QR saved.`);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => toast('Could not read that picture.');
      img.src = URL.createObjectURL(el.files[0]);
    } else if (el.id === 'orders-day') { UI.ordersDay = el.value && el.value !== dayKey() ? el.value : null; render();
    } else if (el.id === 'receipts-day') { UI.receiptsDay = el.value || dayKey(); render(); }
    else if (el.id === 'rep-from' || el.id === 'rep-to') { UI.report[el.id === 'rep-from' ? 'from' : 'to'] = el.value; render(); }
    else if (el.id === 'imp-file' && el.files[0]) {
      const replace = $('#imp-replace').checked;
      el.files[0].text().then((text) => {
        try {
          const r = Loyverse.importItems(text, uid);
          const apply = () => {
          if (replace) {
            D.categories = r.categories; D.items = r.items; D.groups = r.groups;
          } else {
            r.categories.forEach((c) => { const ex = D.categories.find((x) => x.name === c.name); if (ex) r.items.forEach((i) => { if (i.catId === c.id) i.catId = ex.id; }); else D.categories.push(c); });
            r.groups.forEach((g) => { const ex = D.groups.find((x) => x.name === g.name); if (ex) r.items.forEach((i) => (i.groups = i.groups.map((x) => (x === g.id ? ex.id : x)))); else D.groups.push(g); });
            D.items.push(...r.items);
          }
          UI.cat = (D.categories[0] || {}).id;
          persist();
          UI.modal = { type: 'importResult', items: r.items.length, cats: r.categories.length, warnings: r.warnings };
          render();
          };
          el.value = '';
          if (!replace || confirmed('import', `Replace the current menu with ${r.items.length} items from Loyverse?`, () => { if (confirmed('import')) apply(); })) apply();
        } catch (e) { toast(e.message); }
      });
    } else if (el.id === 'restore-file' && el.files[0]) {
      el.files[0].text().then((text) => {
        try {
          const d = JSON.parse(text);
          if (!d.items || !d.settings) throw new Error('Not a NomNomGo backup file.');
          const go = () => { localStorage.setItem(Store.KEY, JSON.stringify(d)); location.reload(); };
          el.value = '';
          if (confirmed('restore', 'Replace everything on this tablet with this backup?', () => { if (confirmed('restore')) go(); })) go();
        } catch (e) { toast(e.message); }
      });
    }
  });

  // Keep screens in sync if the POS is open in two tabs on the same device (e.g. kitchen view in a second window).
  let lastSyncStatus = '';
  function onSync(ev) {
    // A menu from a device that has not got the new layout yet: apply it and share it back.
    if (ev && ev.changed && clearStaleKitchen()) persist();
    if (ev && ev.changed) { if (Store.applyMenuLayout(D) | resetOwnerPin() | removeVat()) persist(); else if (dropTestAttendance()) Store.save(D); else Store.save(D); }
    if (UI.user) { const me = D.staff.find((p) => p.id === UI.user.id); if (me) UI.user = me; } // staff list may have been replaced by the sync
    const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (!UI.user || UI.modal || typing) return;
    const stNow = self.Sync ? Sync.state().status : '';
    const stChanged = stNow !== lastSyncStatus; lastSyncStatus = stNow;
    if (ev && ev.statusOnly && UI.screen !== 'settings' && !stChanged) return;
    UI._keepScroll = true; render();
  }
  restoreSession();
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, true));
  // Android back button: close the open popup or order sheet instead of leaving the app.
  try {
    history.replaceState({ nng: 'base' }, '');
    history.pushState({ nng: 'app' }, '');
    window.addEventListener('popstate', () => {
      if (UI.locked) { /* stay on the lock screen */ }
      else if (UI.modal) { UI.modal = null; render(); }
      else if (UI.cartOpen) { UI.cartOpen = false; render(); }
      else if (UI.user && !isMgr() && UI.screen !== 'register' && !isKitchen() && openShift()) { UI.screen = 'register'; render(); }
      history.pushState({ nng: 'app' }, '');
    });
  } catch (e) { /* history not available */ }
  if (clearStaleKitchen()) Store.save(D);
  render();
  if (self.Sync) Sync.start(D, onSync);
  // Never leave a device disconnected (Mark, 7 Dec 2026: staff can't open Settings to tap Reconnect).
  // If sync failed, e.g. the app opened without internet, try again when the internet is back and every minute.
  // The shop login stays saved on the device through app updates; only "Disconnect this device" removes it.
  let syncRetryAt = 0, syncFails = 0;
  function retrySync() {
    if (!self.Sync || !Sync.config()) return;
    const st = Sync.state();
    if (st.status !== 'error' || !navigator.onLine) { if (st.status === 'on') syncFails = 0; return; }
    // Wait longer after each failed try (1, 2, 4 … up to 15 minutes): every restart downloads the recent orders again,
    // and retrying every minute could use up the shop's free daily Firebase limit.
    const wait = /free daily Firebase limit/.test(st.message || '') ? 15 * 60e3 : Math.min(15 * 60e3, 60e3 * Math.pow(2, syncFails));
    if (Date.now() - syncRetryAt < wait) return;
    if (/^(Wrong email|This shop login|That email)/.test(st.message || '')) return; // needs a person to fix the login
    syncFails++; syncRetryAt = Date.now(); Sync.stop(); Sync.start(D, onSync);
  }
  window.addEventListener('online', () => setTimeout(retrySync, 3000));
  // When the phone screen turns back on: reconnect straight away so orders made meanwhile show up.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !self.Sync || !Sync.config()) return;
    if (Sync.state().status === 'error') retrySync(); else Sync.kick();
  });
  setInterval(retrySync, 60000);
  // Safety net: every 3 minutes while the screen is on, make the live connection reconnect, in case a phone
  // network dropped it without telling the app. Cheap: Firestore resumes and only reads what changed.
  setInterval(() => { if (document.visibilityState === 'visible' && self.Sync && Sync.state().status === 'on') Sync.kick(); }, 180000);
  window.addEventListener('storage', (e) => {
    if (e.key !== Store.KEY || !e.newValue) return;
    const fresh = JSON.parse(e.newValue);
    Object.keys(fresh).forEach((k) => (D[k] = fresh[k]));
    if (!UI.modal) render();
  });
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  // Ringing: the kitchen rings while a NEW order is waiting to be accepted; the cashier chimes when an order turns Ready.
  var audioCtx = null; // var: read by views that can render before this line runs
  function unlockSound() { try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch (e) { /* no sound */ } }
  // Sounds are made by the tablet itself (no files). They go through a compressor so they can be
  // pushed much louder without crackling. Turn the tablet's MEDIA volume up: that is the volume these use.
  var master = null;
  function out() {
    if (!audioCtx) return null;
    if (!master) {
      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.1;
      master = audioCtx.createGain(); master.connect(comp); comp.connect(audioCtx.destination);
    }
    master.gain.value = [0, 0.6, 1.2, 2.2][+settings().alertVolume || 3] || 2.2;
    return master;
  }
  // tone(start, freq, length, wave, freq at the end)
  function tone(t, f, len, wave, f2) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = wave || 'square'; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.linearRampToValueAtTime(f2, t + len);
    o.connect(g); g.connect(out());
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len * 0.97);
    o.start(t); o.stop(t + len);
  }
  var SOUNDS = {
    bell: { name: 'Restaurant bell (ding-ding)', play: (t) => { [0, 0.45].forEach((d) => { tone(t + d, 2093, 0.9, 'sine'); tone(t + d, 4186, 0.5, 'sine'); tone(t + d, 1046, 0.9, 'triangle'); }); } },
    alarm: { name: 'Loud alarm (beep-beep-beep)', play: (t) => { for (let i = 0; i < 6; i++) tone(t + i * 0.16, i % 2 ? 2400 : 2900, 0.12, 'square'); } },
    buzzer: { name: 'Kitchen buzzer', play: (t) => { [0, 0.5].forEach((d) => { tone(t + d, 220, 0.38, 'sawtooth'); tone(t + d, 440, 0.38, 'square'); }); } },
    siren: { name: 'Siren (rising)', play: (t) => { tone(t, 700, 0.55, 'sawtooth', 1800); tone(t + 0.6, 700, 0.55, 'sawtooth', 1800); } },
    chime: { name: 'Chime (soft, 4 notes)', play: (t) => { [1319, 1568, 2093, 1568].forEach((f, i) => tone(t + i * 0.2, f, 0.35, 'triangle')); } },
  };
  function playAlert(name) {
    if (!audioCtx) return;
    try { if (audioCtx.state !== 'running') audioCtx.resume(); (SOUNDS[name] || SOUNDS[settings().alertSound] || SOUNDS.alarm).play(audioCtx.currentTime + 0.02); } catch (e) { /* ignore */ }
  }
  function beep(freqs, len) {
    if (!audioCtx) return;
    try { freqs.forEach((f, i) => tone(audioCtx.currentTime + i * len, f, len, 'square')); } catch (e) { /* ignore */ }
  }
  // Browsers only allow sound after a tap: any tap on the page turns it on (also after the app reopens signed in).
  document.addEventListener('pointerdown', () => { if (!voiceUnlocked && window.speechSynthesis) { voiceUnlocked = true; try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) { /* ignore */ } } unlockSound(); if (UI.user && isKitchen()) keepAwake(); }, true);
  let wakeLock = null;
  async function keepAwake() { try { if (navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* not supported */ } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isKitchen()) keepAwake(); });
  // Cashier tablet: when the kitchen marks an order Ready, a bell plays and the tablet SAYS it, e.g. "Card 3, ready!" (twice).
  // Uses the phone/tablet's built-in voice (no internet needed on most Android devices).
  let voiceUnlocked = false;
  function sayText(text) {
    try {
      if (!window.speechSynthesis) return false;
      const u = new SpeechSynthesisUtterance(text);
      const vs = speechSynthesis.getVoices();
      const v = vs.find((x) => /en[-_]PH/i.test(x.lang)) || vs.find((x) => /^en/i.test(x.lang) && /female|google/i.test(x.name)) || vs.find((x) => /^en/i.test(x.lang));
      if (v) u.voice = v;
      u.lang = (v && v.lang) || 'en-US'; u.volume = 1; u.rate = 0.9; u.pitch = 1;
      speechSynthesis.speak(u); return true;
    } catch (e) { return false; }
  }
  function readyName(k) {
    const o = D.orders.find((x) => x.id === k.orderId);
    if (k.table) return 'Card ' + String(cardTag(k.table, o || k)).replace(/^(\d+)([A-Z])$/, '$1 $2');
    if (o && isQuick(o)) return 'Quick order ' + (+quickNo(o) || quickNo(o));
    return 'Order ' + orderNo(k);
  }
  function announceReady(k) {
    const mode = settings().readyVoice || 'voice';
    playAlert('bell');
    if (mode !== 'voice') return;
    const n = readyName(k);
    setTimeout(() => sayText(`${n}, ready! ${n}, ready!`), 1100);
  }
  // Kitchen phone: a new paid order is announced "New order! Card 1, dine in." (twice) and repeated about every 15 s until accepted.
  const kSaid = {}; let lastKSay = 0, quietUntil = 0;
  function newOrderText(k) { return `New order! ${readyName(k)}${k.type && !/quick/i.test(k.type) ? ', ' + (/deliv/i.test(k.type) ? 'for delivery' : k.type.toLowerCase()) : ''}.`; }
  function announceNew(list) {
    if ((settings().readyVoice || 'voice') !== 'voice' || !list.length) return false;
    const txt = list.slice(0, 3).map(newOrderText).join(' ');
    if (!sayText(txt + ' ' + txt)) return false;
    lastKSay = Date.now(); quietUntil = Date.now() + 6000 * Math.min(list.length, 3);
    return true;
  }
  let readySeen = null;
  setInterval(() => {
    if (!UI.user) return;
    const ringing = (isKitchen() || (isMgr() && UI.screen === 'kitchen')) && D.kitchen.some((k) => (k.status || 'new') === 'new');
    if (ringing) {
      const news = D.kitchen.filter((k) => (k.status || 'new') === 'new').sort((a, b) => a.createdAt - b.createdAt);
      const fresh = news.filter((k) => !kSaid[k.id]);
      fresh.forEach((k) => { kSaid[k.id] = 1; });
      if (fresh.length) { playAlert(); setTimeout(() => announceNew(fresh), 1200); }
      else if (Date.now() - lastKSay > 15000 && Date.now() > quietUntil) { if (!announceNew(news)) playAlert(); }
      else if (Date.now() > quietUntil) playAlert();
      if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    }
    const ready = D.kitchen.filter((k) => k.status === 'ready').map((k) => k.id);
    const fresh = readySeen && !isKitchen() ? D.kitchen.filter((k) => k.status === 'ready' && !readySeen.includes(k.id)) : [];
    if (fresh.length) { fresh.forEach((k, i) => setTimeout(() => announceReady(k), i * 5000)); toast(fresh.map(readyName).join(', ') + ' ready to serve.'); if (UI.screen === 'tickets' && !UI.modal) { UI._keepScroll = true; render(); } }
    readySeen = ready;
  }, 2500);
  setInterval(() => { const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName); if (UI.user && isMgr() && !UI.locked && !UI.modal && !typing && UI.screen === 'attendance') { UI._keepScroll = true; render(); } }, 30000);
  // Another tab/window on this device changed the data (e.g. kitchen and cashier side by side): reload it.
  window.addEventListener('storage', (e) => {
    if (e.key !== Store.KEY) return;
    const fresh = Store.load(); Object.keys(D).forEach((k) => delete D[k]); Object.assign(D, fresh);
    if (UI.user && !UI.modal && ['kitchen', 'tickets'].includes(UI.screen)) { UI._keepScroll = true; render(); }
  });

  // Tick the waiting timers on the Orders page every second (no full redraw).
  setInterval(() => {
    document.querySelectorAll('.timer[data-since]').forEach((el) => {
      const ms = Date.now() - +el.dataset.since;
      el.textContent = clock(ms);
      el.classList.toggle('warn', ms >= 10 * 60000 && ms < 20 * 60000);
      el.classList.toggle('late', ms >= 20 * 60000);
    });
  }, 1000);
  setInterval(() => { if (clearStaleKitchen()) persist(); if (UI.user && UI.screen === 'kitchen' && !UI.modal) { UI._keepScroll = true; render(); } }, 30000);

  // Expose for debugging / tests.
  window.NNG = { D, UI, render, A };
  render();
})();
