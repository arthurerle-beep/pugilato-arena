// Adattatore: offre alla pagina la stessa interfaccia db/user/room dell'arena,
// appoggiandosi alle funzioni Netlify (/api) con aggiornamento periodico.
(function () {
  const API = '/api/';
  let uid = '';
  try { uid = localStorage.getItem('pug_uid') || '' } catch {}
  if (!/^[\w-]{8,64}$/.test(uid)) {
    uid = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('pug_uid', uid) } catch {}
  }
  let docs = {}, presets = {}, ver = -1, loaded = false, presence = null, peers = [], peersKey = '';
  const docL = [], colL = [], peerL = [];
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (a, b) => { const o = isObj(a) ? { ...a } : {}; for (const k in b) o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k]; return o };
  const all = () => ({ ...docs, ...presets });
  const docSnap = (path, v) => ({ id: path.split('/').pop(), exists: v !== undefined, data: () => clone(v), metadata: { fromCache: false } });
  const colSnap = (coll, src) => {
    const pre = coll + '/', out = [];
    for (const [p, v] of Object.entries(src)) if (p.startsWith(pre) && !p.slice(pre.length).includes('/')) out.push({ id: p.slice(pre.length), data: () => clone(v) });
    return { docs: out, size: out.length, empty: !out.length };
  };
  function notify() {
    if (!loaded) return;
    const a = all();
    for (const l of docL) { const k = JSON.stringify(a[l.path] ?? null) + (a[l.path] === undefined); if (k !== l.last) { l.last = k; try { l.cb(docSnap(l.path, a[l.path])) } catch (e) { console.error(e) } } }
    for (const l of colL) { const s = colSnap(l.coll, a); const k = JSON.stringify(s.docs.map(d => [d.id, d.data()])); if (k !== l.last) { l.last = k; try { l.cb(s) } catch (e) { console.error(e) } } }
  }
  function notifyPeers() { for (const cb of peerL) try { cb(peers) } catch (e) { console.error(e) } }
  async function call(route, body) {
    const r = await fetch(API + route, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    let j = {}; try { j = await r.json() } catch {}
    if (!r.ok) throw Object.assign(new Error(j.code || ('http-' + r.status)), { code: j.code || ('http-' + r.status) });
    return j;
  }
  let timer = null, polling = false, fails = 0;
  async function poll() {
    clearTimeout(timer);
    if (polling) { timer = setTimeout(poll, 300); return }
    polling = true;
    try {
      const q = new URLSearchParams({ v: String(ver), uid });
      if (presence) q.set('p', JSON.stringify(presence));
      const j = await call('poll?' + q);
      if (j.docs) { docs = j.docs; ver = j.v }
      loaded = true; fails = 0; notify();
      const pk = JSON.stringify(peers = j.peers || []);
      if (pk !== peersKey) { peersKey = pk; notifyPeers() }
    } catch (e) { fails++; if (fails === 3) for (const l of docL) l.err?.(e) }
    polling = false;
    timer = setTimeout(poll, document.hidden ? 4000 : 900);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() });
  const ready = (async () => {
    try { const r = await fetch('presets.json', { cache: 'no-store' }); const p = await r.json(); for (const [k, v] of Object.entries(p)) presets['presets/' + k] = v } catch {}
    await poll();
  })();
  async function write(op, path, value) {
    if (path.startsWith('data/users/')) { await call('op', { op, path, value, uid }); return }
    if (op === 'set') docs[path] = clone(value); else if (op === 'update') docs[path] = merge(docs[path], clone(value)); else delete docs[path];
    notify();
    try { await call('op', { op, path, value, uid }) } finally { ver = -1; poll() }
  }
  const userDocs = async coll => { const j = await call('user?uid=' + encodeURIComponent(uid)); const o = {}; for (const [k, v] of Object.entries(j.docs || {})) o[coll + '/' + k] = v; return o };
  function doc(path) {
    return {
      id: path.split('/').pop(), path,
      async get() { await ready; if (path.startsWith('data/users/')) { const c = path.split('/').slice(0, -1).join('/'); return docSnap(path, (await userDocs(c))[path]) } return docSnap(path, all()[path]) },
      set: v => write('set', path, v),
      update: v => write('update', path, v),
      delete: () => write('delete', path),
      async acquire(o) { return call('op', { op: 'acquire', path, value: o, uid }) },
      onSnapshot(cb, err) { const l = { path, cb, err, last: null }; docL.push(l); notify(); return () => docL.splice(docL.indexOf(l), 1) }
    };
  }
  function collection(coll) {
    return {
      doc: id => doc(coll + '/' + id),
      async get() { await ready; if (coll.startsWith('data/users/')) return colSnap(coll, await userDocs(coll)); return colSnap(coll, all()) },
      onSnapshot(cb) { const l = { coll, cb, last: null }; colL.push(l); notify(); return () => colL.splice(colL.indexOf(l), 1) }
    };
  }
  const db = { doc, collection };
  const user = { id: async () => uid, can: async () => true };
  const room = { presence(p) { presence = p; poll() }, onPeers(cb) { peerL.push(cb); if (loaded) cb(peers) } };
  window.claude = { use: async n => (n === 'db' ? db : n === 'user' ? user : n === 'room' ? room : null) };
})();
