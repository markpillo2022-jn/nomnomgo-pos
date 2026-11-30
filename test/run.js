const assert = require('assert');
const Calc = require('../js/calc.js');
const PayNow = require('../js/paynow.js');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

const line = (price, qty, mods = []) => ({ unitPrice: price, qty, mods });

t('subtotal with modifiers', () => {
  const r = Calc.totals({ lines: [line(12.9, 2, [{ price: 1 }]), line(3, 1)] }, { gstRate: 9, gstInclusive: true });
  assert.strictEqual(r.subtotal, 30.8);
  assert.strictEqual(r.total, 30.8);
});
t('GST inclusive extracts 9/109', () => {
  const r = Calc.totals({ lines: [line(109, 1)] }, { gstRate: 9, gstInclusive: true });
  assert.strictEqual(r.gst, 9);
  assert.strictEqual(r.total, 109);
});
t('GST exclusive with 10% service on dine-in (++ pricing)', () => {
  const r = Calc.totals({ type: 'dine-in', lines: [line(100, 1)] }, { gstRate: 9, gstInclusive: false, serviceRate: 10 });
  assert.strictEqual(r.service, 10);
  assert.strictEqual(r.gst, 9.9);
  assert.strictEqual(r.total, 119.9);
});
t('no service charge on takeaway by default', () => {
  const r = Calc.totals({ type: 'takeaway', lines: [line(100, 1)] }, { gstRate: 9, gstInclusive: false, serviceRate: 10 });
  assert.strictEqual(r.service, 0);
  assert.strictEqual(r.total, 109);
});
t('percent and amount discounts', () => {
  assert.strictEqual(Calc.totals({ lines: [line(50, 1)], discount: { kind: 'percent', value: 10 } }, {}).total, 45);
  assert.strictEqual(Calc.totals({ lines: [line(50, 1)], discount: { kind: 'amount', value: 80 } }, {}).total, 0);
});
t('balance after split payments', () => {
  const o = { lines: [line(0.1, 3)], payments: [{ amount: 0.1 }, { amount: 0.1 }] };
  assert.strictEqual(Calc.balance(o, {}), 0.1);
});
t('cash suggestions', () => {
  assert.deepStrictEqual(Calc.cashSuggestions(23.9, [1, 5, 10, 50, 10, 20, 50, 100]), [23.9, 24, 25, 30, 50, 100]);
  assert.deepStrictEqual(Calc.cashSuggestions(399), [399, 400, 500, 1000]);
});
t('CRC16 CCITT-FALSE known vector', () => {
  assert.strictEqual(PayNow.crc16('123456789'), '29B1');
});
t('PayNow payload structure', () => {
  const p = PayNow.payload({ proxyType: 'UEN', proxyValue: '201234567A', merchantName: 'NomNomGo', amount: 23.9, reference: 'A0012' });
  assert.ok(p.startsWith('000201010212'));
  assert.ok(p.includes('0009SG.PAYNOW'));
  assert.ok(p.includes('0210201234567A'));
  assert.ok(p.includes('540523.90'));
  assert.ok(p.includes('5303702'));
  assert.strictEqual(p.slice(-4), PayNow.crc16(p.slice(0, -4)));
});
t('PayNow mobile proxy gets +65', () => {
  const p = PayNow.payload({ proxyType: 'MOBILE', proxyValue: '91234567', amount: 1 });
  assert.ok(p.includes('0211+6591234567'));
});

t('money formats pesos with commas', () => {
  assert.strictEqual(Calc.money(1234.5), '₱1,234.50');
  assert.strictEqual(Calc.money(2.5, '$'), '$2.50');
});
t('Senior/PWD discount: 1 of 1 diner, VAT 12% inclusive', () => {
  // ₱112 meal: VAT-exempt price ₱100, 20% off = ₱80
  const r = Calc.totals({ lines: [line(112, 1)], discount: { kind: 'sc', count: 1, guests: 1 } }, { gstRate: 12, gstInclusive: true });
  assert.strictEqual(r.vatExempt, 12);
  assert.strictEqual(r.discount, 20);
  assert.strictEqual(r.gst, 0);
  assert.strictEqual(r.total, 80);
});
t('Senior/PWD discount: 1 of 4 diners shares the bill', () => {
  // ₱448 bill, SC share ₱112 -> pays ₱80; others ₱336 incl. ₱36 VAT
  const r = Calc.totals({ lines: [line(448, 1)], discount: { kind: 'sc', count: 1, guests: 4 } }, { gstRate: 12, gstInclusive: true });
  assert.strictEqual(r.total, 416);
  assert.strictEqual(r.gst, 36);
});

const Loyverse = require('../js/loyverse.js');
t('Loyverse CSV import groups variants and modifiers', () => {
  const csv = [
    'Handle,SKU,Name,Category,Description,Sold by weight,Option 1 name,Option 1 value,Option 2 name,Option 2 value,Option 3 name,Option 3 value,Cost,Barcode,Available for sale [NomNomGo],Price [NomNomGo],"Modifier - ""Flavour""",Tax - "GST"',
    'chicken-wings,10001,Chicken Wings,Fried Chicken,,N,Size,6 pcs,,,,,4.00,,Y,12.90,Y,Y',
    'chicken-wings,10002,,,,N,Size,12 pcs,,,,,8.00,,Y,23.90,,Y',
    'coke,10003,"Coke, Can",Drinks,,N,,,,,,,0.80,,N,2.50,N,Y',
  ].join('\r\n');
  const r = Loyverse.importItems(csv);
  assert.strictEqual(r.categories.length, 2);
  assert.strictEqual(r.items.length, 2);
  const wings = r.items[0];
  assert.deepStrictEqual(wings.variants, [{ name: '6 pcs', price: 12.9 }, { name: '12 pcs', price: 23.9 }]);
  assert.strictEqual(wings.groups.length, 1);
  assert.strictEqual(r.groups[0].name, 'Flavour');
  assert.strictEqual(r.items[1].name, 'Coke, Can');
  assert.strictEqual(r.items[1].active, false);
  assert.deepStrictEqual(r.items[1].variants, [{ name: 'Regular', price: 2.5 }]);
});
const Printer = require('../js/printer.js');
t('printer: peso sign and accents become plain text', () => {
  assert.strictEqual(Printer.ascii('₱159.00 Jalapeño “hot”'), 'P159.00 Jalapeno "hot"');
});
t('printer: left/right columns fit 58mm (32 chars) and long names wrap', () => {
  const d = new Printer.Doc(32);
  d.b = [];
  d.lr('1 x Cheesy spicy honey chicken with extra rice', 'P129.00');
  const lines = Buffer.from(d.bytes()).toString('latin1').split('\n').filter(Boolean);
  assert.ok(lines.length >= 2);
  lines.forEach((l) => assert.ok(l.length <= 32, l));
  assert.ok(lines[lines.length - 1].endsWith('P129.00'));
  assert.strictEqual(lines[lines.length - 1].length, 32);
});
t('printer: 80mm is 48 columns; double width halves the line', () => {
  assert.strictEqual(Printer.colsFor('80'), 48);
  assert.strictEqual(Printer.colsFor(58), 32);
  const d = new Printer.Doc(48); d.size(2, 2);
  assert.strictEqual(d.width, 24);
});
t('printer: document starts with init and ends with cut', () => {
  const b = new Printer.Doc(32).line('hi').cut().bytes();
  assert.deepStrictEqual([...b.slice(0, 2)], [0x1b, 0x40]);
  assert.deepStrictEqual([...b.slice(-3)], [0x1d, 0x56, 0x01]);
});
console.log(`\n${n} tests passed`);
