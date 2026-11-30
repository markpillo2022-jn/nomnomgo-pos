// Receipt / kitchen printing for thermal (ESC/POS) printers.
// - Doc: builds the raw printer bytes (works in Node for tests).
// - Bluetooth: prints straight from Chrome on Android to a Bluetooth (BLE) receipt printer.
// - RawBT: hands the bytes to the free RawBT Android app, which talks to Bluetooth Classic, USB and Wi-Fi printers.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Printer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

  // Thermal printers only have plain ASCII in their default font: swap the peso sign and fancy punctuation.
  function ascii(s) {
    return String(s == null ? '' : s)
      .replace(/₱/g, 'P').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—−]/g, '-').replace(/×/g, 'x').replace(/…/g, '...')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\x20-\x7e]/g, '');
  }

  function wrap(text, cols) {
    const out = [];
    for (const para of ascii(text).split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        let w = word;
        while (w.length > cols) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, cols)); w = w.slice(cols); }
        if (!line) line = w;
        else if ((line + ' ' + w).length <= cols) line += ' ' + w;
        else { out.push(line); line = w; }
      }
      out.push(line);
    }
    return out;
  }

  class Doc {
    constructor(cols) { this.cols = cols || 32; this.scale = 1; this.b = [ESC, 0x40]; }
    raw(...a) { this.b.push(...a); return this; }
    get width() { return Math.floor(this.cols / this.scale); }
    align(a) { return this.raw(ESC, 0x61, { left: 0, center: 1, right: 2 }[a] || 0); }
    bold(on) { return this.raw(ESC, 0x45, on ? 1 : 0); }
    // w, h: 1 = normal, 2 = double
    size(w, h) { this.scale = w || 1; return this.raw(GS, 0x21, (((w || 1) - 1) << 4) | ((h || w || 1) - 1)); }
    text(s) { for (const ch of ascii(s)) this.b.push(ch.charCodeAt(0)); return this; }
    line(s) { for (const l of wrap(s || '', this.width)) this.text(l).raw(LF); return this; }
    // Left text and right text on one line (left wraps if it is too long).
    lr(left, right, indent) {
      const pad = ' '.repeat(indent || 0);
      const r = ascii(right);
      const lines = wrap(left, Math.max(8, this.width - r.length - 1 - pad.length));
      lines.forEach((l, i) => {
        const L = pad + l;
        if (i === lines.length - 1 && r) this.text(L + ' '.repeat(Math.max(1, this.width - L.length - r.length)) + r).raw(LF);
        else this.text(L).raw(LF);
      });
      return this;
    }
    hr(ch) { return this.text((ch || '-').repeat(this.width)).raw(LF); }
    feed(n) { return this.raw(ESC, 0x64, n || 1); }
    drawer() { return this.raw(ESC, 0x70, 0x00, 0x19, 0xfa); }
    cut() { return this.feed(4).raw(GS, 0x56, 0x01); }
    bytes() { return new Uint8Array(this.b); }
  }

  const colsFor = (paper) => (String(paper) === '80' ? 48 : 32);

  /* ---------- Bluetooth (Web Bluetooth, Chrome on Android) ---------- */
  // Services used by the common cheap 58/80mm BLE receipt printers (Goojprt, Xprinter, PeriPage, MTP, etc.)
  const SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb', '0000ff00-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb', '0000ae30-0000-1000-8000-00805f9b34fb', '0000af30-0000-1000-8000-00805f9b34fb',
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '000018f1-0000-1000-8000-00805f9b34fb',
  ];
  const KEY = 'nomnomgo-printer';
  let device = null, chr = null;
  const btSupported = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

  function saved() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }

  // Known print channels first; otherwise the first writable channel.
  const PRINT_CHARS = ['00002af1-0000-1000-8000-00805f9b34fb', '49535343-8841-43f4-a8d4-ecbe34729bb3', 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', '0000ff02-0000-1000-8000-00805f9b34fb', '0000ffe1-0000-1000-8000-00805f9b34fb', '0000ae01-0000-1000-8000-00805f9b34fb'];
  async function findWritable(server) {
    const services = await server.getPrimaryServices();
    const writable = [];
    for (const s of services) {
      for (const c of await s.getCharacteristics().catch(() => [])) {
        if (c.properties.writeWithoutResponse || c.properties.write) writable.push(c);
      }
    }
    const known = writable.find((c) => PRINT_CHARS.includes(String(c.uuid).toLowerCase()));
    if (known || writable[0]) return known || writable[0];
    throw new Error('This Bluetooth device does not accept print jobs. Pick the printer itself in the list.');
  }

  // choose = true always shows the Bluetooth picker (the "Connect printer" button).
  async function connect(choose) {
    if (!btSupported()) throw new Error('Bluetooth printing needs Chrome on an Android tablet. On iPad, use "Tablet print dialog".');
    if (choose) { device = null; chr = null; }
    if (!device && navigator.bluetooth.getDevices) {
      const s = saved();
      const list = await navigator.bluetooth.getDevices().catch(() => []);
      device = (s && list.find((d) => d.id === s.id)) || null;
    }
    if (!device) {
      device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
      try { localStorage.setItem(KEY, JSON.stringify({ id: device.id, name: device.name || 'Printer' })); } catch (e) { /* ignore */ }
      device.addEventListener('gattserverdisconnected', () => { chr = null; });
    }
    if (!device.gatt.connected || !chr) {
      const server = await device.gatt.connect();
      chr = await findWritable(server);
    }
    return device.name || 'Printer';
  }

  async function sendBluetooth(bytes) {
    await connect(false);
    // Small pieces, each confirmed by the printer when it can, so cheap printers' memory never overflows mid-receipt.
    const size = 100;
    for (let i = 0; i < bytes.length; i += size) {
      const part = bytes.slice(i, i + size);
      if (chr.properties.write && chr.writeValueWithResponse) await chr.writeValueWithResponse(part);
      else if (chr.writeValueWithoutResponse) await chr.writeValueWithoutResponse(part);
      else await chr.writeValue(part);
      await new Promise((r) => setTimeout(r, 60));
    }
  }

  /* ---------- RawBT app (Android) ---------- */
  function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function sendRawBT(bytes) {
    window.location.href = 'intent:base64,' + toBase64(bytes) + '#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
    return Promise.resolve();
  }

  // Print jobs run one after another so a kitchen slip and a receipt never mix.
  let queue = Promise.resolve();
  function send(mode, bytes) {
    const job = queue.then(() => (mode === 'rawbt' ? sendRawBT(bytes) : sendBluetooth(bytes)));
    queue = job.catch(() => {});
    return job;
  }

  return { Doc, ascii, wrap, colsFor, connect, send, btSupported, saved, toBase64, isConnected: () => !!(device && device.gatt && device.gatt.connected && chr) };
});
