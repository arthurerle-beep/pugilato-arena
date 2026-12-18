// Stato condiviso dell'arena: un solo blob "state" con tutti i documenti,
// scritto con controllo di versione (etag) per non perdere mosse concorrenti.
import { getStore } from '@netlify/blobs';

const SHARED = /^(arena\/match|seats\/(f1|f2|m1|m2|c1|c2)|votes\/[\w-]{4,64})$/;
const USERDOC = /^data\/users\/([\w-]{8,64})\/([\w-]{1,64})$/;
const MAX = 200_000;
const PEER_TTL = 15_000;

const store = () => getStore({ name: 'arena', consistency: 'strong' });
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function mutate(key, empty, fn) {
  const st = store();
  for (let i = 0; i < 8; i++) {
    const cur = await st.getWithMetadata(key, { type: 'json' });
    const data = cur ? cur.data : empty();
    const out = fn(data);
    if (out === false) return { data, changed: false };
    const r = cur ? await st.setJSON(key, data, { onlyIfMatch: cur.etag }) : await st.setJSON(key, data, { onlyIfNew: true });
    if (r.modified) return { data, changed: true };
    await new Promise(r => setTimeout(r, 20 + Math.random() * 60));
  }
  throw new Error('busy');
}

const emptyState = () => ({ v: 0, docs: {}, leases: {} });

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) { const o = isObj(a) ? { ...a } : {}; for (const k in b) o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k]; return o }
function applyOp(docs, op, path, value) {
  if (op === 'set') docs[path] = value;
  else if (op === 'update') docs[path] = merge(docs[path], value);
  else if (op === 'delete') delete docs[path];
}

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/?/, '');
  try {
    if (route === 'poll' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      const since = Number(url.searchParams.get('v') || -1);
      const st = store();
      const state = (await st.get('state', { type: 'json' })) || emptyState();
      let peers = (await st.get('peers', { type: 'json' })) || {};
      const hb = url.searchParams.get('p');
      const now = Date.now();
      if (uid && hb) {
        let pres = {}; try { pres = JSON.parse(hb) } catch {}
        const prev = peers[uid];
        if (!prev || now - prev.seen > 4000 || JSON.stringify(prev.presence) !== JSON.stringify(pres)) {
          const r = await mutate('peers', () => ({}), p => {
            for (const k of Object.keys(p)) if (now - p[k].seen > PEER_TTL) delete p[k];
            p[uid] = { presence: pres, seen: now };
          });
          peers = r.data;
        }
      }
      const list = Object.entries(peers).filter(([, p]) => now - p.seen <= PEER_TTL).map(([id, p]) => ({ id, presence: p.presence, self: id === uid }));
      return json({ v: state.v, docs: state.v === since ? undefined : state.docs, peers: list });
    }
    if (route === 'op' && req.method === 'POST') {
      const body = await req.json();
      const { op, path, value, uid } = body || {};
      if (!['set', 'update', 'delete', 'acquire'].includes(op)) return json({ code: 'bad-op' }, 400);
      if (value !== undefined && JSON.stringify(value).length > MAX) return json({ code: 'too-large' }, 413);
      const um = USERDOC.exec(path || '');
      if (um) {
        if (op === 'acquire') return json({ acquired: true });
        await mutate('user/' + um[1], () => ({}), d => applyOp(d, op, um[2], value));
        return json({ ok: true });
      }
      if (!SHARED.test(path || '')) return json({ code: 'permission-denied' }, 403);
      if (op === 'acquire') {
        const holder = String(value?.holder || uid || '');
        const ttl = Math.min(Number(value?.ttlMs) || 4000, 30000);
        let acquired = false;
        await mutate('state', emptyState, s => {
          const now = Date.now(), l = s.leases[path], d = s.docs[path];
          if (l && l.exp > now && l.holder !== holder) return false;
          if (d && d.uid && d.uid !== holder) return false;
          s.leases[path] = { holder, exp: now + ttl }; acquired = true;
        });
        return json({ acquired });
      }
      const r = await mutate('state', emptyState, s => {
        const now = Date.now();
        for (const k of Object.keys(s.leases)) if (s.leases[k].exp < now) delete s.leases[k];
        applyOp(s.docs, op, path, value); delete s.leases[path]; s.v++;
      });
      return json({ ok: true, v: r.data.v });
    }
    if (route === 'user' && req.method === 'GET') {
      const uid = url.searchParams.get('uid') || '';
      if (!/^[\w-]{8,64}$/.test(uid)) return json({ docs: {} });
      return json({ docs: (await store().get('user/' + uid, { type: 'json' })) || {} });
    }
    return json({ code: 'not-found' }, 404);
  } catch (e) {
    return json({ code: String(e?.message || e) }, 500);
  }
};

export const config = { path: '/api/*' };
