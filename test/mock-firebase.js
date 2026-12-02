// A tiny stand-in for the Firebase compat SDK, used by test/sync-e2e.js.
// Documents live in the Node test process (window.__fsSet / __fsGet bindings), so two browser
// contexts behave like two separate devices sharing one cloud database.
(function () {
  if (window.firebase) return;
  const listeners = [];
  const snap = (docs) => ({
    forEach: (fn) => docs.forEach((d) => fn({ id: d.id, data: () => JSON.parse(JSON.stringify(d.data)) })),
    docChanges: () => docs.map((d) => ({ type: 'added', doc: { id: d.id, data: () => JSON.parse(JSON.stringify(d.data)) } })),
    metadata: { hasPendingWrites: false },
  });
  class Query {
    constructor(path, min, lt) { this.path = path; this.min = min; this.lt = lt; }
    where(f, op, v) { return op === '<' ? new Query(this.path, this.min, { f, v }) : new Query(this.path, v, this.lt); }
    async get() { return snap((await window.__fsGet(this.path)).filter((d) => (this.min == null || (d.data._ts || 0) >= this.min) && (!this.lt || (d.data[this.lt.f] || 0) < this.lt.v))); }
    onSnapshot(cb) {
      const l = { path: this.path, min: this.min, cb };
      listeners.push(l);
      this.get().then(cb);
      return () => listeners.splice(listeners.indexOf(l), 1);
    }
  }
  class Coll extends Query {
    doc(id) { const path = this.path + '/' + id; const coll = this.path; return { get: async () => { const d = (await window.__fsGet(coll)).find((x) => x.id === id); return { exists: !!d, data: () => (d ? JSON.parse(JSON.stringify(d.data)) : undefined) }; }, set: (data) => window.__fsSet(this.path, id, JSON.parse(JSON.stringify(data))), delete: () => window.__fsDel(this.path, id), collection: (n) => new Coll(path + '/' + n) }; }
  }
  window.__fsNotify = (path, id, data) => {
    listeners.filter((l) => l.path === path && (l.min == null || (data._ts || 0) >= l.min)).forEach((l) => l.cb(snap([{ id, data }])));
  };
  const db = { enablePersistence: async () => {}, collection: (p) => new Coll(p) };
  const app = {
    auth: () => ({ signInWithEmailAndPassword: async (e, p) => { if (e !== 'shop@nomnomgo.test' || p !== 'secret') { const err = new Error('bad'); err.code = 'auth/invalid-credential'; throw err; } return {}; } }),
    firestore: () => db,
  };
  window.firebase = { apps: [], initializeApp(c) { this.apps.push(app); return app; }, app() { return app; } };
})();
