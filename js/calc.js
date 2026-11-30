// Pure pricing helpers. Works in the browser (window.Calc) and in Node (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Work in integer cents to avoid floating point drift.
  const toCents = (n) => Math.round(Number(n) * 100);
  const fromCents = (c) => c / 100;
  const round = (c) => Math.round(c);

  function lineUnitCents(line) {
    const mods = (line.mods || []).reduce((s, m) => s + toCents(m.price || 0), 0);
    return toCents(line.unitPrice) + mods;
  }

  function lineTotalCents(line) {
    return lineUnitCents(line) * (line.qty || 0);
  }

  /**
   * order: { type: 'dine-in'|'takeaway', lines: [...], discount: {kind:'percent'|'amount', value} }
   * settings: { gstRate, gstInclusive, serviceRate, serviceOnTakeaway }
   * Returns amounts in dollars (2dp numbers).
   */
  function totals(order, settings) {
    const s = Object.assign({ gstRate: 9, gstInclusive: true, serviceRate: 0, serviceOnTakeaway: false }, settings || {});
    const subtotal = (order.lines || []).reduce((sum, l) => sum + lineTotalCents(l), 0);

    let discount = 0;
    let vatExempt = 0;
    let exemptShare = 0; // part of the bill that is VAT-exempt (Senior Citizen / PWD share)
    const d = order.discount;
    if (d && d.kind === 'sc') {
      // Philippine Senior Citizen / PWD discount: the qualifying diners' share of the bill is VAT-exempt,
      // then 20% off the VAT-exclusive amount. Share = count / guests of the bill.
      const count = Math.max(0, Math.min(d.count || 0, d.guests || 1));
      const share = round(subtotal * count / Math.max(1, d.guests || 1));
      const net = s.gstInclusive && s.gstRate > 0 ? round(share * 100 / (100 + s.gstRate)) : share;
      vatExempt = s.gstInclusive ? share - net : 0;
      discount = round(net * 0.2);
      exemptShare = share;
    } else if (d && d.value > 0) {
      discount = d.kind === 'percent' ? round(subtotal * Math.min(d.value, 100) / 100) : Math.min(toCents(d.value), subtotal);
    }
    const afterDiscount = subtotal - discount - vatExempt;

    const serviceApplies = s.serviceRate > 0 && (order.type !== 'takeaway' || s.serviceOnTakeaway);
    const service = serviceApplies ? round(afterDiscount * s.serviceRate / 100) : 0;
    const taxable = afterDiscount + service;
    // The exempt share (after its discount) carries no VAT.
    const exemptNet = exemptShare ? exemptShare - vatExempt - discount : 0;
    const vatBase = taxable - exemptNet;

    let gst, total;
    if (s.gstRate <= 0) {
      gst = 0; total = taxable;
    } else if (s.gstInclusive) {
      total = taxable;
      gst = round(vatBase * s.gstRate / (100 + s.gstRate));
    } else {
      gst = round(vatBase * s.gstRate / 100);
      total = taxable + gst;
    }

    return {
      subtotal: fromCents(subtotal),
      discount: fromCents(discount),
      vatExempt: fromCents(vatExempt),
      service: fromCents(service),
      gst: fromCents(gst),
      total: fromCents(total),
      gstInclusive: !!s.gstInclusive,
    };
  }

  function paid(order) {
    return fromCents((order.payments || []).reduce((s, p) => s + toCents(p.amount), 0));
  }

  function balance(order, settings) {
    return fromCents(toCents(totals(order, settings).total) - toCents(paid(order)));
  }

  function money(n, sym) {
    const v = Number(n) || 0;
    const str = Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (v < 0 ? '-' : '') + (sym == null ? '₱' : sym) + str;
  }

  // Suggest quick cash amounts for a given due amount (exact + next round notes).
  function cashSuggestions(due, notes) {
    notes = notes || [20, 50, 100, 200, 500, 1000];
    const out = new Set([Number(due.toFixed(2))]);
    for (const step of notes.slice(0, 4)) {
      const v = Math.ceil(due / step) * step;
      if (v > due) out.add(v);
    }
    for (const note of notes) if (note > due) out.add(note);
    return [...out].sort((a, b) => a - b).slice(0, 6);
  }

  return { toCents, fromCents, lineUnitCents, lineTotalCents, totals, paid, balance, money, cashSuggestions };
});
