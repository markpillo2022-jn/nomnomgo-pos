// Checks that a device with the old menu gets the sheet layout once, keeps items added in the app, and keeps sales.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const load = (file) => { const self = {}; new Function('self', fs.readFileSync(file, 'utf8'))(self); return self.DEFAULT_MENU; };
const NEW = load(path.join(__dirname, '../js/menu-data.js'));
global.self = { DEFAULT_MENU: NEW };
global.localStorage = { getItem: () => null, setItem: () => {} };
require('../js/store.js');
const Store = self.Store;

// Old device data: the menu before the sheet (rebuilt from the sheet's hidden list), plus one item the shop added.
const d = Store.defaultData();
d.menuVer = 0;
d.categories = d.categories.filter((c) => c.id !== 'c_bowls').reverse();
d.items = JSON.parse(JSON.stringify(d.items)).filter((i) => !/^K-chicken (solo|reg) - /.test(i.name)).map((i) => Object.assign(i, { active: true, catId: i.catId === 'c_bowls' ? 'c_chicken' : i.catId })).reverse();
d.items.find((i) => i.sku === '10098').variants[0].price = 1; // a price that differs from the sheet
d.items.push({ id: 'i_mine', catId: 'c_drinks', name: 'Added in app', active: true, soldOut: false, variants: [{ name: 'Regular', price: 5 }], groups: [], sku: '' });

assert.strictEqual(Store.applyMenuLayout(d), true);
assert.deepStrictEqual(d.categories.map((c) => c.name), NEW.categories.map((c) => c.name), 'category order follows the sheet');
const shown = (cat) => d.items.filter((i) => i.catId === cat && i.active).map((i) => i.name);
assert.deepStrictEqual(shown('c_chicken').slice(0, 3), ['K-chicken solo - buffalo', 'K-chicken solo - cheesy spicy', 'K-chicken solo - soy garlic']);
assert.deepStrictEqual(shown('c_bowls'), ['Bibimbap Solo', 'Samgy b crew', 'Samgy bowl no lettuce', 'Samgyup in a bowl', 'Spam Musubi']);
assert.strictEqual(d.items.filter((i) => i.active && i.id !== 'i_mine').length, 140);
assert.strictEqual(d.items.find((i) => i.sku === '10013').active, false, 'Buldak Dine in hidden');
assert.strictEqual(d.items.find((i) => i.sku === '10098').variants[0].price, 129, 'sheet price applied');
assert.strictEqual(d.items[d.items.length - 1].id, 'i_mine', 'item added in the app kept');
assert.strictEqual(new Set(d.items.map((i) => i.id)).size, d.items.length, 'no duplicate items');
assert.strictEqual(Store.applyMenuLayout(d), false, 'applied only once');
console.log('menu layout: ok');
