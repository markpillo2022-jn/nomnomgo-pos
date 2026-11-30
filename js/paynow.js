// Builds an SGQR / PayNow EMVCo payload string for a given amount.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PayNow = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function tlv(id, value) {
    const v = String(value);
    return id + String(v.length).padStart(2, '0') + v;
  }

  // CRC16-CCITT (poly 0x1021, init 0xFFFF), as required by EMVCo.
  function crc16(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
        crc &= 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  /**
   * opts: { proxyType: 'UEN'|'MOBILE', proxyValue, merchantName, amount, reference, editable }
   */
  function payload(opts) {
    const proxyType = opts.proxyType === 'MOBILE' ? '0' : '2';
    let proxy = String(opts.proxyValue || '').replace(/\s+/g, '');
    if (proxyType === '0' && !proxy.startsWith('+')) proxy = '+65' + proxy;

    const merchantAccount =
      tlv('00', 'SG.PAYNOW') +
      tlv('01', proxyType) +
      tlv('02', proxy) +
      tlv('03', opts.editable ? '1' : '0');

    const name = String(opts.merchantName || 'NA').replace(/[^\x20-\x7E]/g, '').slice(0, 25) || 'NA';
    const ref = String(opts.reference || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 25);

    let p =
      tlv('00', '01') +
      tlv('01', '12') +
      tlv('26', merchantAccount) +
      tlv('52', '0000') +
      tlv('53', '702') +
      tlv('54', Number(opts.amount).toFixed(2)) +
      tlv('58', 'SG') +
      tlv('59', name) +
      tlv('60', 'Singapore') +
      (ref ? tlv('62', tlv('01', ref)) : '');
    p += '6304';
    return p + crc16(p);
  }

  return { payload, crc16, tlv };
});
