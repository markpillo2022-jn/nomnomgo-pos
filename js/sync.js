// Live sync between devices (cashier tablet, kitchen phone, owner phone) through Google Firebase (Firestore).
// Each order, kitchen ticket, shift and log entry is its own cloud document; settings, staff and menu are three more.
// Every record carries _ts (last change time). The newest copy wins. Firestore keeps working offline and catches up later.
(function (root) {
  const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const CFG_KEY = 'nomnomgo-sync';
  const COLLECTIONS = ['orders', 'kitchen', 'shifts', 'audit', 'attendance'];
  const CLEARABLE = ['orders', 'kitchen', 'shifts', 'audit']; // Clear history never touches attendance
  // Mark (2 Dec 2026): attendance before 3 Dec 2026 (Manila) was testing. It is wiped on every device and in the cloud.
  const ATT_BEFORE = Date.parse('2026-12-03T00:00:00+08:00');
  const META = {
    settings: (D) => D.settings,
    staff: (D) => ({ list: D.staff, pinReset: D.pinReset || 0 }),
    menu: (D) => ({ categories: D.categories, groups: D.groups, items: D.items, ver: D.menuVer || 0 }),
  };
  // The shop's own Firebase project. This web config is public by design; access is protected by login + security rules.
  const SHOP_FIREBASE = {
    apiKey: 'AIzaSyAYbuysNCeK6NDPdY7489jx2IqwFlPGzgk',
    authDomain: 'nomnomgo-pos.firebaseapp.com',
    projectId: 'nomnomgo-pos',
    storageBucket: 'nomnomgo-pos.firebasestorage.app',
    messagingSenderId: '562921002268',
    appId: '1:562921002268:web:947c203aa2b062ce4b16d9',
  };
  const RECENT_MS = 36 * 3600e3; // live-listen to the last 36 hours (keeps the free daily Firebase limit low); older history stays on each device

  let db = null, D = null, onRemote = null, base = null;
  let state = { status: 'off', message: '' };
  const sent = {}; // "coll/id" -> JSON last written or received (without _ts)
  const unsub = [];

  const config = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch (e) { return null; } };
  const setConfig = (c) => { if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c)); else localStorage.removeItem(CFG_KEY); };
  const clean = (o) => JSON.parse(JSON.stringify(o));
  const keyOf = (o) => { const c = Object.assign({}, o); delete c._ts; return JSON.stringify(c); };
  const idOf = (coll, r) => r.id || (coll === 'audit' ? 'a_' + r.at + '_' + String(r.action || '').replace(/\W+/g, '') : null);
  // Plain words for the errors staff may see on screen.
  function friendly(e) {
    const m = (e && (e.message || e.code)) || String(e);
    if (/quota|resource-exhausted|RESOURCE_EXHAUSTED/i.test(m + ' ' + (e && e.code))) return 'The free daily Firebase limit is used up. Sync comes back by itself after 4 PM.';
    if (/permission/i.test(m)) return 'The shop login was refused by Firebase (' + m + ').';
    return m;
  }
  const listenError = (e) => setState('error', friendly(e));
  const setState = (status, message) => { state = { status, message: message || '' }; if (onRemote) onRemote({ statusOnly: true }); };

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (document.querySelector(`script[src="${src}"]`)) return res();
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('Could not load Firebase (no internet?)')); }; // removed so a retry loads it again
      document.head.appendChild(s);
    });
  }

  // Accepts the firebaseConfig block exactly as Firebase shows it (JS object) or as JSON.
  function parseConfig(text) {
    const m = String(text).match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Paste the firebaseConfig block, including the { } brackets.');
    const out = {};
    m[0].replace(/["']?(\w+)["']?\s*:\s*["']([^"']*)["']/g, (_, k, v) => { out[k] = v; return ''; });
    if (!out.apiKey || !out.projectId) throw new Error('That does not look like a Firebase config (apiKey / projectId missing).');
    return out;
  }

  // Merge one cloud record into the local data. Returns true if something changed.
  const bornAt = (r) => r.createdAt || r.openedAt || r.at || 0;
  const resetAt = () => (D.syncMeta && D.syncMeta.resetAt) || 0;
  // Another device cleared all history: drop everything made before that moment.
  function applyReset(at) {
    D.syncMeta = D.syncMeta || {};
    if (!at || (D.syncMeta.resetAt || 0) >= at) return false;
    D.syncMeta.resetAt = at;
    for (const coll of CLEARABLE) D[coll] = (D[coll] || []).filter((r) => bornAt(r) > at);
    D.seq = { date: '', n: 0 };
    for (const k of Object.keys(sent)) if (!k.startsWith('meta/')) delete sent[k];
    return true;
  }
  // Part of the history was cleared (e.g. the last 2 hours of test sales): drop records made inside each range.
  const keepOnClear = (coll, r) => coll === 'shifts' && !r.closedAt; // never delete the shift that is still open
  const inCleared = (coll, r) => !keepOnClear(coll, r) && ((D.syncMeta && D.syncMeta.clears) || []).some((c) => bornAt(r) >= c.from && bornAt(r) <= c.to);
  function applyClears(list) {
    D.syncMeta = D.syncMeta || {};
    const have = D.syncMeta.clears = D.syncMeta.clears || [];
    const fresh = (list || []).filter((c) => c && c.id && !have.some((h) => h.id === c.id));
    if (!fresh.length) return false;
    have.push(...fresh);
    for (const coll of CLEARABLE) D[coll] = (D[coll] || []).filter((r) => !inCleared(coll, r));
    return true;
  }
  function applyRecord(coll, data) {
    const id = data.id || data._id;
    if (coll === 'attendance' && (bornAt(data) || data.in || 0) < ATT_BEFORE) return false;
    if (CLEARABLE.includes(coll) && bornAt(data) && bornAt(data) <= resetAt()) return false;
    if (CLEARABLE.includes(coll) && bornAt(data) && inCleared(coll, data)) return false;
    const list = D[coll];
    const i = list.findIndex((r) => idOf(coll, r) === id);
    const local = i >= 0 ? list[i] : null;
    if (local && (local._ts || 0) >= (data._ts || 0)) return false;
    const rec = Object.assign({}, data); delete rec._id;
    if (i >= 0) list[i] = rec; else list.push(rec);
    sent[coll + '/' + id] = keyOf(rec);
    return true;
  }
  function applyMeta(name, data) {
    D.syncMeta = D.syncMeta || {};
    if ((D.syncMeta[name] || 0) >= (data._ts || 0)) return false;
    const v = Object.assign({}, data); delete v._ts;
    if (name === 'settings') { D.settings = Object.assign(D.settings, v); if (v.vatOff === undefined) D.settings.vatOff = 0; } // older copy: re-apply the VAT removal
    if (name === 'staff') { D.staff = v.list || D.staff; D.pinReset = v.pinReset || 0; }
    if (name === 'menu') { D.categories = v.categories || D.categories; D.groups = v.groups || D.groups; D.items = v.items || D.items; D.menuVer = v.ver || 0; }
    D.syncMeta[name] = data._ts || 0;
    sent['meta/' + name] = keyOf(clean(META[name](D)));
    return true;
  }

  // Write every local change since the last push.
  function push() {
    if (!db || state.status === 'off') return;
    const now = Date.now();
    D.syncMeta = D.syncMeta || {};
    for (const coll of COLLECTIONS) {
      for (const r of D[coll] || []) {
        const id = idOf(coll, r); if (!id) continue;
        const k = keyOf(r);
        if (sent[coll + '/' + id] === k) continue;
        // Always newer than the copy it replaces, even if this device's clock is behind another device's.
        r._ts = Math.max(now, (r._ts || 0) + 1); sent[coll + '/' + id] = k;
        base.collection(coll).doc(id).set(Object.assign(clean(r), { _id: id })).catch(listenError);
      }
    }
    for (const name of Object.keys(META)) {
      const v = clean(META[name](D));
      const k = keyOf(v);
      if (sent['meta/' + name] === k) continue;
      sent['meta/' + name] = k; D.syncMeta[name] = now;
      base.collection('meta').doc(name).set(Object.assign(v, { _ts: now })).catch(listenError);
    }
  }

  async function start(data, cb) {
    D = data; onRemote = cb;
    const c = config();
    if (!c) return setState('off');
    try {
      setState('connecting', 'Connecting…');
      await loadScript(SDK + 'firebase-app-compat.js');
      await loadScript(SDK + 'firebase-auth-compat.js');
      await loadScript(SDK + 'firebase-firestore-compat.js');
      const fb = root.firebase;
      const app = fb.apps && fb.apps.length ? fb.app() : fb.initializeApp(c.firebase);
      await app.auth().signInWithEmailAndPassword(c.email, c.password);
      db = app.firestore();
      try { await db.enablePersistence({ synchronizeTabs: true }); } catch (e) { /* already enabled or not supported */ }
      base = db.collection('shops').doc('main');

      // First pull everything, so a new device takes the shop's menu, staff and settings instead of overwriting them.
      const since = Date.now() - RECENT_MS;
      const metaSnap = await base.collection('meta').get();
      metaSnap.forEach((d) => { if (d.id === 'reset') applyReset((d.data() || {}).at); });
      metaSnap.forEach((d) => { if (d.id === 'clears') applyClears((d.data() || {}).list); });
      metaSnap.forEach((d) => { if (META[d.id]) applyMeta(d.id, d.data()); });
      // Each collection is read ONCE: the live listener's first answer is the initial download
      // (reading it with get() first and then listening doubled every start's use of the free daily limit).
      const first = new Set();
      let ready = false;
      const whenAllLoaded = () => {
        for (const coll of COLLECTIONS) for (const r of D[coll]) { const id = idOf(coll, r); if (id && r._ts && sent[coll + '/' + id] === undefined) sent[coll + '/' + id] = keyOf(r); }
        for (const name of Object.keys(META)) if (D.syncMeta && D.syncMeta[name] && !sent['meta/' + name]) sent['meta/' + name] = keyOf(clean(META[name](D)));
        ready = true;
        cb({ changed: true });
        setState('on', 'Connected');
        push(); // anything only this device has
        cleanOldAttendance();
      };
      unsub.push(base.collection('meta').onSnapshot((snap) => {
        let ch = false;
        snap.docChanges().forEach((x) => {
          if (x.type === 'removed') return;
          if (x.doc.id === 'reset') ch = applyReset((x.doc.data() || {}).at) || ch;
          else if (x.doc.id === 'clears') ch = applyClears((x.doc.data() || {}).list) || ch;
          else if (META[x.doc.id]) ch = applyMeta(x.doc.id, x.doc.data()) || ch;
        });
        if (ch) cb({ changed: true });
      }, listenError));
      for (const coll of COLLECTIONS) {
        unsub.push(base.collection(coll).where('_ts', '>=', since).onSnapshot((snap) => {
          let ch = false;
          snap.docChanges().forEach((x) => { if (x.type !== 'removed') ch = applyRecord(coll, x.doc.data()) || ch; });
          if (!ready) { first.add(coll); if (first.size === COLLECTIONS.length) whenAllLoaded(); return; }
          if (ch) cb({ changed: true, coll });
        }, listenError));
      }
    } catch (e) {
      db = null;
      const msgs = {
        'auth/invalid-credential': 'Wrong email or password.', 'auth/wrong-password': 'Wrong email or password.', 'auth/user-not-found': 'Wrong email or password.',
        'auth/invalid-email': 'That email is not valid. Check it for typos, then tap Connect again.',
        'auth/network-request-failed': 'No internet connection. Check the Wi-Fi, then tap Connect again.',
        'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
        'auth/user-disabled': 'This shop login is turned off in Firebase.',
      };
      setState('error', msgs[e.code] || friendly(e));
    }
  }

  // Clear all sales history on every device: mark the moment, then delete the old cloud records.
  async function resetAll(at) {
    if (!db || !base) return false;
    await base.collection('meta').doc('reset').set({ at, _ts: at });
    for (const coll of CLEARABLE) {
      const snap = await base.collection(coll).get();
      const dels = [];
      snap.forEach((d) => { const r = d.data() || {}; if (!bornAt(r) || bornAt(r) <= at) dels.push(base.collection(coll).doc(d.id).delete()); });
      await Promise.all(dels);
    }
    for (const k of Object.keys(sent)) if (!k.startsWith('meta/')) delete sent[k];
    return true;
  }

  // Clear only part of the history (records made between from and to) on every device.
  async function clearRange(c) {
    if (!db || !base) return false;
    const ref = base.collection('meta').doc('clears');
    const cur = await ref.get();
    const list = ((cur.exists && cur.data().list) || []).concat([c]).slice(-50);
    await ref.set({ list, _ts: Date.now() });
    for (const coll of CLEARABLE) {
      const snap = await base.collection(coll).where('_ts', '>=', c.from).get();
      const dels = [];
      snap.forEach((d) => { const r = d.data() || {}; if (bornAt(r) >= c.from && bornAt(r) <= c.to && !keepOnClear(coll, r)) { dels.push(base.collection(coll).doc(d.id).delete()); delete sent[coll + '/' + d.id]; } });
      await Promise.all(dels);
    }
    return true;
  }

  async function cleanOldAttendance() { // remove the test attendance from the cloud (only finds anything the first time)
    try {
      if (localStorage.getItem('nomnomgo-att-cleaned')) return;
      const old = await base.collection('attendance').where('createdAt', '<', ATT_BEFORE).get();
      const dels = []; old.forEach((d) => { dels.push(base.collection('attendance').doc(d.id).delete()); delete sent['attendance/' + d.id]; });
      await Promise.all(dels);
      localStorage.setItem('nomnomgo-att-cleaned', '1');
    } catch (e) { /* try again next start */ }
  }

  // After the phone screen was off, make Firestore reconnect now instead of waiting (cheap: it resumes, no full re-read).
  function kick() {
    if (!db || !db.disableNetwork) return;
    try { db.disableNetwork().then(() => db.enableNetwork()).catch(() => {}); } catch (e) { /* ignore */ }
  }

  function stop() { unsub.splice(0).forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); db = null; setState('off'); }

  // Firestore security rules that only let the shop's own login read or write.
  const rules = (email) => `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null && request.auth.token.email == "${email || 'YOUR-SHOP-EMAIL'}";
    }
  }
}`;

  root.Sync = { ATT_BEFORE, start, stop, push, kick, resetAll, clearRange, applyClears: (data, list) => { D = D || data; return applyClears(list); }, config, setConfig, parseConfig, rules, state: () => state, SHOP_FIREBASE };
})(typeof self !== 'undefined' ? self : this);
