// Import a Loyverse "Export items" CSV (Back Office > Items > Export) into NomNomGo menu data.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Loyverse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
        } else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => r.some((v) => v.trim() !== ''));
  }

  const num = (v) => {
    const n = parseFloat(String(v || '').replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? null : n;
  };
  const yes = (v) => /^(y|yes|true|1)$/i.test(String(v || '').trim());

  /**
   * Returns { categories, items, groups, warnings } using the shapes in store.js.
   * Modifier option lists are not in the Loyverse items CSV, so modifiers come in as empty groups
   * (named the same as in Loyverse) for the owner to fill in.
   */
  function importItems(text, uid) {
    uid = uid || ((p) => p + Math.random().toString(36).slice(2, 9));
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error('The file has no item rows.');
    const header = rows[0].map((h) => h.trim());
    const col = (name) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
    const iName = col('Name');
    if (iName < 0) throw new Error('This does not look like a Loyverse items export (no "Name" column).');
    const iHandle = col('Handle'), iCat = col('Category'), iPrice = col('Price'), iDefault = col('Default price');
    const iAvail = col('Available for sale');
    const iOpt = [1, 2, 3].map((n) => col(`Option ${n} value`));
    const storePrice = header.findIndex((h) => /^Price \[.+\]$/i.test(h));
    const storeAvail = header.findIndex((h) => /^Available for sale \[.+\]$/i.test(h));
    const modCols = header
      .map((h, i) => ({ i, m: h.match(/^Modifier\s*-\s*"?(.+?)"?$/i) }))
      .filter((x) => x.m)
      .map((x) => ({ i: x.i, name: x.m[1] }));

    const warnings = [];
    const palette = ['#d9480f', '#9c36b5', '#e8590c', '#2b8a3e', '#1971c2', '#c2255c', '#5f3dc4', '#0b7285'];
    const categories = [], catByName = {};
    const groups = modCols.map((m) => ({ id: uid('g_'), name: m.name, min: 0, max: 99, options: [] }));
    const items = [], byHandle = {};

    rows.slice(1).forEach((r, idx) => {
      const get = (i) => (i >= 0 ? (r[i] || '').trim() : '');
      const handle = get(iHandle) || get(iName) || 'row' + idx;
      let item = byHandle[handle];
      if (!item) {
        const name = get(iName);
        if (!name) { warnings.push(`Row ${idx + 2}: no name, skipped.`); return; }
        const catName = get(iCat) || 'Uncategorised';
        if (!catByName[catName]) {
          catByName[catName] = { id: uid('c_'), name: catName, color: palette[categories.length % palette.length] };
          categories.push(catByName[catName]);
        }
        const availRaw = storeAvail >= 0 ? get(storeAvail) : get(iAvail);
        item = byHandle[handle] = {
          id: uid('i_'), catId: catByName[catName].id, name, active: availRaw === '' ? true : yes(availRaw),
          soldOut: false, variants: [],
          groups: modCols.filter((m) => yes(get(m.i))).map((m) => groups[modCols.indexOf(m)].id),
        };
        items.push(item);
      }
      const price = [storePrice, iPrice, iDefault].map((i) => num(get(i))).find((v) => v !== null);
      if ([storePrice, iPrice, iDefault].some((i) => /^variable$/i.test(get(i)))) { item.variablePrice = true; item.variants.push({ name: 'Regular', price: 0 }); return; }
      if (price === undefined) warnings.push(`"${item.name}": no price found, set to 0.00.`);
      const vName = iOpt.map(get).filter(Boolean).join(' / ') || 'Regular';
      item.variants.push({ name: vName, price: price || 0 });
    });

    const usedGroups = new Set(items.flatMap((i) => i.groups));
    const keptGroups = groups.filter((g) => usedGroups.has(g.id));
    if (keptGroups.length) warnings.push(`Loyverse exports don't include modifier options. Add the options for: ${keptGroups.map((g) => g.name).join(', ')} under Items > Modifiers.`);
    return { categories, items, groups: keptGroups, warnings };
  }

  return { parseCSV, importItems };
});
