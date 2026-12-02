// Persistent data for the POS, kept in the tablet's browser storage (works offline).
(function (root) {
  const KEY = 'nomnomgo-pos-v1';

  const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function defaultData() {
    // Starting menu: the shop's real items and prices from Loyverse (js/menu-data.js).
    const menu = JSON.parse(JSON.stringify(root.DEFAULT_MENU || { categories: [], groups: [], items: [] }));
    const categories = menu.categories, items = menu.items, groups2 = menu.groups;
    return {
      version: 6,
      settings: {
        businessName: 'NomNomGo',
        address: '',
        phone: '',
        gstRegNo: '',
        taxIdLabel: 'VAT Reg TIN',
        receiptTitle: 'ORDER SLIP',
        receiptFooter: 'Thank you! See you again at NomNomGo',
        currency: '₱',
        taxLabel: 'VAT',
        gstRate: 12,
        gstInclusive: true,
        serviceRate: 0,
        serviceOnTakeaway: false,
        cards: 30,
        diningOptions: ['Dine in', 'Take out', 'Quick order', 'Delivery'],
        paymentMethods: ['Cash', 'GCash', 'Maya', 'Card', 'Other'],
        cashNotes: [20, 50, 100, 200, 500, 1000],
        qrImages: {},
        paynowType: 'UEN',
        paynowValue: '',
        paynowName: 'NomNomGo',
        maxCashierDiscount: 10,
        printMode: 'system',
        paperWidth: '58',
        printReceiptAuto: true,
        printKitchen: true,
        openDrawer: false,
        kitchenOnlyPaid: true,
        quickSkipsKitchen: true,
      },
      staff: [
        { id: 's_owner', name: 'Owner', pin: '1234', role: 'manager' },
        { id: 's_cashier', name: 'Cashier', pin: '0000', role: 'cashier' },
        { id: 's_kitchen', name: 'Kitchen', pin: '5555', role: 'kitchen' },
      ],
      categories, groups: groups2, items,
      menuVer: menu.ver || 0,
      orders: [],
      kitchen: [],
      shifts: [],
      audit: [],
      attendance: [],
      seq: { date: '', n: 0 },
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        const base = defaultData();
        d.settings = Object.assign(base.settings, d.settings || {});
        for (const k of ['staff', 'categories', 'groups', 'items', 'orders', 'kitchen', 'shifts', 'audit', 'attendance']) if (!Array.isArray(d[k])) d[k] = base[k];
        if (!d.seq) d.seq = base.seq;
        if (!d.version || d.version < 2) {
          // v1 shipped a made-up Singapore sample menu. Swap in the real menu and Philippine settings,
          // keeping staff, sales and anything else already entered.
          d.categories = base.categories; d.groups = base.groups; d.items = base.items;
          const ph = defaultData().settings; // fresh copy: base.settings was merged with the saved ones above
          Object.assign(d.settings, {
            currency: ph.currency, taxLabel: ph.taxLabel, gstRate: ph.gstRate, gstInclusive: true,
            paymentMethods: ph.paymentMethods, cashNotes: ph.cashNotes, taxIdLabel: ph.taxIdLabel,
            receiptTitle: ph.receiptTitle, diningOptions: ph.diningOptions,
            address: d.settings.address === 'Singapore' ? '' : d.settings.address,
          });
          d.version = 2;
        }
        if (!d.settings.qrImages) d.settings.qrImages = {};
        if (d.version < 3) { d.settings.cards = 30; d.version = 3; } // tables replaced by order cards 1-30
        if (d.version < 4) { // receipt printer settings
          const fresh = defaultData().settings;
          for (const k of ['printMode', 'paperWidth', 'printReceiptAuto', 'printKitchen', 'openDrawer']) if (d.settings[k] === undefined) d.settings[k] = fresh[k];
          d.version = 4;
        }
        if (d.version < 5) { // Quick order: no card, no waiting (walk-in drinks etc.)
          const o = d.settings.diningOptions || [];
          if (!o.some((x) => /quick/i.test(x))) { const i = o.findIndex((x) => /take/i.test(x)); o.splice(i >= 0 ? i + 1 : o.length, 0, 'Quick order'); }
          d.settings.diningOptions = o;
          d.version = 5;
        }
        if (d.version < 6) { // Kitchen login and kitchen steps
          if (!d.staff.some((x) => x.role === 'kitchen')) d.staff.push({ id: 's_kitchen', name: 'Kitchen', pin: '5555', role: 'kitchen' });
          if (d.settings.kitchenOnlyPaid === undefined) d.settings.kitchenOnlyPaid = true;
          if (d.settings.quickSkipsKitchen === undefined) d.settings.quickSkipsKitchen = true;
          d.version = 6;
        }
        return d;
      }
    } catch (e) { console.error('Could not load saved data', e); }
    return defaultData();
  }

  // Apply the menu layout from js/menu-data.js (categories, their order, item order, names, prices, hidden items) once
  // per layout version, keeping anything the shop added in the app. Returns true when it changed the data.
  function applyMenuLayout(d) {
    const M = root.DEFAULT_MENU;
    if (!M || !M.ver || (d.menuVer || 0) >= M.ver) return false;
    const copy = (o) => JSON.parse(JSON.stringify(o));
    const cats = [], catMap = {};
    for (const mc of M.categories) {
      let c = d.categories.find((x) => x.id === mc.id) || d.categories.find((x) => x.name.trim().toLowerCase() === mc.name.toLowerCase());
      if (c) c.name = mc.name; else c = copy(mc);
      if (!cats.includes(c)) cats.push(c);
      catMap[mc.id] = c.id;
    }
    d.categories.forEach((c) => { if (!cats.includes(c)) cats.push(c); });
    const used = new Set(), out = [];
    for (const mi of M.items) {
      let it = (mi.sku && d.items.find((x) => x.sku === mi.sku && !used.has(x))) || d.items.find((x) => x.id === mi.id && !used.has(x));
      if (it) {
        it.name = mi.name; it.active = mi.active;
        if (Array.isArray(it.variants) && it.variants.length === 1 && !mi.variablePrice) it.variants[0].price = mi.variants[0].price;
      } else it = copy(mi);
      it.catId = catMap[mi.catId] || it.catId;
      used.add(it); out.push(it);
    }
    d.items.forEach((x) => { if (!used.has(x)) out.push(x); }); // items added in the app stay, after the sheet's
    d.categories = cats; d.items = out; d.menuVer = M.ver;
    return true;
  }

  function save(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (e) { console.error('Could not save', e); return false; }
  }

  root.Store = { KEY, load, save, defaultData, uid, applyMenuLayout };
})(typeof self !== 'undefined' ? self : this);
