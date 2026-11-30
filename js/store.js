// Persistent data for the POS, kept in the tablet's browser storage (works offline).
(function (root) {
  const KEY = 'nomnomgo-pos-v1';

  const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function defaultData() {
    const groups = [
      { id: 'g_flavour', name: 'Flavour', min: 1, max: 1, options: [
        { name: 'Original Crispy', price: 0 },
        { name: 'Yangnyeom (Sweet & Spicy)', price: 0 },
        { name: 'Soy Garlic', price: 0 },
        { name: 'Honey Butter', price: 0 },
        { name: 'Buffalo', price: 0 },
        { name: 'Gochujang Fire', price: 0 },
        { name: 'Snow Cheese', price: 1 },
      ] },
      { id: 'g_half', name: 'Half & Half (2nd flavour)', min: 0, max: 1, options: [
        { name: 'Original Crispy', price: 0 },
        { name: 'Yangnyeom (Sweet & Spicy)', price: 0 },
        { name: 'Soy Garlic', price: 0 },
        { name: 'Honey Butter', price: 0 },
        { name: 'Buffalo', price: 0 },
        { name: 'Gochujang Fire', price: 0 },
      ] },
      { id: 'g_spice', name: 'Spice level', min: 0, max: 1, options: [
        { name: 'Mild', price: 0 }, { name: 'Medium', price: 0 }, { name: 'Hot', price: 0 }, { name: 'Extra Hot', price: 0 },
      ] },
      { id: 'g_dip', name: 'Extra dips', min: 0, max: 4, options: [
        { name: 'Ranch', price: 0.8 }, { name: 'Blue Cheese', price: 0.8 }, { name: 'Honey Mustard', price: 0.8 }, { name: 'Extra Yangnyeom', price: 0.8 },
      ] },
      { id: 'g_noodle', name: 'Noodle add-ons', min: 0, max: 3, options: [
        { name: 'Egg', price: 1 }, { name: 'Cheese', price: 1.5 }, { name: 'Rice cake', price: 1.5 }, { name: 'Dumplings', price: 2 },
      ] },
      { id: 'g_ice', name: 'Ice', min: 0, max: 1, options: [
        { name: 'Less ice', price: 0 }, { name: 'No ice', price: 0 },
      ] },
    ];
    const categories = [
      { id: 'c_chicken', name: 'Fried Chicken', color: '#d9480f' },
      { id: 'c_bulgogi', name: 'Bulgogi & Rice', color: '#9c36b5' },
      { id: 'c_noodles', name: 'Noodles', color: '#e8590c' },
      { id: 'c_sides', name: 'Sides', color: '#2b8a3e' },
      { id: 'c_drinks', name: 'Drinks', color: '#1971c2' },
    ];
    const it = (catId, name, variants, groups = [], extra = {}) => ({
      id: uid('i_'), catId, name, active: true, soldOut: false,
      variants: variants.map(([n, p]) => ({ name: n, price: p })), groups, ...extra,
    });
    const chickenMods = ['g_flavour', 'g_spice', 'g_dip'];
    const items = [
      it('c_chicken', 'Chicken Wings', [['6 pcs', 12.9], ['12 pcs', 23.9], ['18 pcs', 33.9]], chickenMods),
      it('c_chicken', 'Drumsticks', [['3 pcs', 13.9], ['6 pcs', 25.9]], chickenMods),
      it('c_chicken', 'Boneless Chicken', [['Regular', 14.9], ['Large', 22.9]], chickenMods),
      it('c_chicken', 'Whole Chicken', [['Whole', 32.9]], ['g_flavour', 'g_half', 'g_spice', 'g_dip']),
      it('c_chicken', 'Buffalo Wings', [['6 pcs', 13.9], ['12 pcs', 25.9]], ['g_spice', 'g_dip']),
      it('c_chicken', 'Chicken Combo (Wings + Fries + Drink)', [['Combo', 17.9]], chickenMods),
      it('c_bulgogi', 'Beef Bulgogi Rice', [['Regular', 13.9]], []),
      it('c_bulgogi', 'Chicken Bulgogi Rice', [['Regular', 11.9]], ['g_spice']),
      it('c_bulgogi', 'Pork Bulgogi Rice', [['Regular', 12.9]], ['g_spice']),
      it('c_bulgogi', 'Kimchi Fried Rice', [['Regular', 10.9]], ['g_noodle']),
      it('c_noodles', 'Ramyeon', [['Regular', 8.9]], ['g_spice', 'g_noodle']),
      it('c_noodles', 'Jjajangmyeon', [['Regular', 10.9]], ['g_noodle']),
      it('c_noodles', 'Japchae', [['Regular', 9.9]], []),
      it('c_noodles', 'Naengmyeon (Cold Noodles)', [['Regular', 10.9]], []),
      it('c_sides', 'Kimchi', [['Small', 3], ['Large', 5]], []),
      it('c_sides', 'Seasoned Seaweed', [['Pack', 3]], []),
      it('c_sides', 'Tteokbokki', [['Regular', 8.9]], ['g_spice', 'g_noodle']),
      it('c_sides', 'Fries', [['Regular', 5], ['Cheese', 6.5]], []),
      it('c_sides', 'Pickled Radish', [['Portion', 2]], []),
      it('c_sides', 'Steamed Rice', [['Bowl', 1.5]], []),
      it('c_drinks', 'Coke / Coke Zero', [['Can', 2.5]], ['g_ice']),
      it('c_drinks', 'Sprite', [['Can', 2.5]], ['g_ice']),
      it('c_drinks', 'Milkis', [['Can', 3.5]], []),
      it('c_drinks', 'Iced Lemon Tea', [['Regular', 3.5]], ['g_ice']),
      it('c_drinks', 'Sikhye (Rice Punch)', [['Can', 3.8]], []),
      it('c_drinks', 'Mineral Water', [['Bottle', 1.5]], []),
    ];
    return {
      version: 1,
      settings: {
        businessName: 'NomNomGo',
        address: 'Singapore',
        phone: '',
        gstRegNo: '',
        receiptFooter: 'Thank you! See you again at NomNomGo',
        gstRate: 9,
        gstInclusive: true,
        serviceRate: 0,
        serviceOnTakeaway: false,
        tables: 12,
        diningOptions: ['Dine in', 'Takeaway', 'Delivery'],
        paynowType: 'UEN',
        paynowValue: '',
        paynowName: 'NomNomGo',
        maxCashierDiscount: 10,
      },
      staff: [
        { id: 's_owner', name: 'Owner', pin: '1234', role: 'manager' },
        { id: 's_cashier', name: 'Cashier', pin: '0000', role: 'cashier' },
      ],
      categories, groups, items,
      orders: [],
      kitchen: [],
      shifts: [],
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
        for (const k of ['staff', 'categories', 'groups', 'items', 'orders', 'kitchen', 'shifts']) if (!Array.isArray(d[k])) d[k] = base[k];
        if (!d.seq) d.seq = base.seq;
        return d;
      }
    } catch (e) { console.error('Could not load saved data', e); }
    return defaultData();
  }

  function save(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (e) { console.error('Could not save', e); return false; }
  }

  root.Store = { KEY, load, save, defaultData, uid };
})(typeof self !== 'undefined' ? self : this);
