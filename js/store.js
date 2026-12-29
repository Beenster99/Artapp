// Drawings on this device. One change is written in a single transaction, so a
// force-close leaves either the old version or the new one, never half of each.
const DB = 'artapp-sketchbook', enc = new TextEncoder(), dec = new TextDecoder();
let opening;
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = t => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('Saving was stopped')); });
const range = prefix => IDBKeyRange.bound(prefix, prefix + '\uffff');
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function open() {
  if (opening) return opening;
  opening = new Promise((ok, no) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => { const db = r.result, has = n => db.objectStoreNames.contains(n); if (!has('docs')) db.createObjectStore('docs', { keyPath: 'id' }); if (!has('tiles')) db.createObjectStore('tiles'); if (!has('extras')) db.createObjectStore('extras'); };
    r.onsuccess = () => { const db = r.result; const gone = () => { opening = null; }; db.onclose = gone; db.onversionchange = () => { db.close(); gone(); }; ok(db); };
    r.onerror = () => { opening = null; no(r.error); };
  });
  return opening;
}
async function tx(stores, mode, fn) {
  const go = async () => { const db = await open(), t = db.transaction(stores, mode, { durability: 'strict' }), end = done(t); const v = await fn(t); await end; return v; };
  try { return await go(); } catch (e) { if (e?.name !== 'InvalidStateError') throw e; opening = null; return go(); } // iPadOS can drop the connection in the background
}
const squeeze = (data, S) => new Response(new Blob([data]).stream().pipeThrough(new S('gzip'))).arrayBuffer();
export const pack = d => squeeze(d, CompressionStream);
export const unpack = d => squeeze(d, DecompressionStream);

export const list = () => tx(['docs'], 'readonly', t => req(t.objectStore('docs').getAll()));
export const get = id => tx(['docs'], 'readonly', t => req(t.objectStore('docs').get(id)));

// tiles: [{layer, tile, data}] where data is null for a tile that is now empty
export function save(doc, tiles = [], goneLayers = [], fresh = false) { // fresh: replace the whole drawing
  return tx(['docs', 'tiles'], 'readwrite', t => {
    t.objectStore('docs').put(doc);
    const s = t.objectStore('tiles');
    if (fresh) s.delete(range(doc.id + '/'));
    for (const l of goneLayers) s.delete(range(`${doc.id}/${l}/`));
    for (const { layer, tile, data } of tiles) { const k = `${doc.id}/${layer}/${tile}`; if (data) s.put(data, k); else s.delete(k); }
  });
}
export const patch = (id, change) => tx(['docs'], 'readwrite', async t => { const s = t.objectStore('docs'), d = await req(s.get(id)); if (d) s.put({ ...d, ...change }); });
// Odds and ends: finished files waiting to go to the cloud, and the chosen folder on a PC.
export const extra = {
  get: k => tx(['extras'], 'readonly', t => req(t.objectStore('extras').get(k))),
  put: (k, v) => tx(['extras'], 'readwrite', t => { t.objectStore('extras').put(v, k); }),
  remove: k => tx(['extras'], 'readwrite', t => { t.objectStore('extras').delete(k); }),
  keys: p => tx(['extras'], 'readonly', t => req(t.objectStore('extras').getAllKeys(range(p)))),
};
export const remove = id => tx(['docs', 'tiles'], 'readwrite', t => { t.objectStore('docs').delete(id); t.objectStore('tiles').delete(range(id + '/')); });

export async function eachTile(id, fn) { // fn(layerId, tile, packed)
  const keys = await tx(['tiles'], 'readonly', t => req(t.objectStore('tiles').getAllKeys(range(id + '/'))));
  for (let i = 0; i < keys.length; i += 24) {
    const part = keys.slice(i, i + 24);
    const vals = await tx(['tiles'], 'readonly', t => Promise.all(part.map(k => req(t.objectStore('tiles').get(k)))));
    await Promise.all(part.map((k, j) => { const [, l, tile] = k.split('/'); return fn(l, tile, vals[j]); }));
  }
}
export async function duplicate(id) {
  const d = await get(id), copy = { ...d, id: newId(), uid: null, cloud: null, name: d.name + ' copy', open: false, modified: Date.now(), created: Date.now() }, tiles = [];
  await eachTile(id, (layer, tile, data) => { tiles.push({ layer, tile, data }); });
  await save(copy, tiles);
  return copy;
}

/* ---------- backup files ---------- */
const MAGIC = 'ARTAPP01';
export async function backup(id) {
  const doc = await get(id), index = [], parts = [];
  await eachTile(id, (layer, tile, data) => { index.push([layer, tile, data.byteLength]); parts.push(data); });
  const { thumb, cloud, deleted, open: _, ...meta } = doc, head = enc.encode(JSON.stringify({ doc: { ...meta, uid: doc.uid || doc.id, thumb64: thumb && btoa(Array.from(new Uint8Array(thumb), c => String.fromCharCode(c)).join('')) }, index })), len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, head.length, true);
  return new Blob([MAGIC, len, head, ...parts], { type: 'application/octet-stream' });
}
export async function restore(file, { over = null, cloud = null } = {}) { // over: the drawing on this device to replace
  const buf = await file.arrayBuffer(), bad = () => new Error('This is not an ArtApp backup file, or it is damaged.');
  if (buf.byteLength < 12 || dec.decode(buf.slice(0, 8)) !== MAGIC) throw bad();
  const n = new DataView(buf).getUint32(8, true);
  let head;
  try { head = JSON.parse(dec.decode(new Uint8Array(buf, 12, n))); } catch { throw bad(); }
  const { doc: { thumb64, ...doc } = {}, index } = head, tiles = [];
  const ok = v => Number.isInteger(v) && v >= 16 && v <= 4096;
  if (!ok(doc.w) || !ok(doc.h) || !Array.isArray(doc.layers) || !Array.isArray(index)) throw bad();
  let at = 12 + n;
  for (const [layer, tile, size] of index) { if (at + size > buf.byteLength || !/^\d+,\d+$/.test(tile)) throw bad(); tiles.push({ layer, tile, data: buf.slice(at, at + size) }); at += size; }
  const here = await list(), mine = d => (d.uid || d.id) === doc.uid && d.id !== over;
  const d = { ...doc, id: over || newId(), uid: here.some(mine) ? null : doc.uid, thumb: thumb64 && Uint8Array.from(atob(thumb64), c => c.charCodeAt(0)).buffer, modified: cloud ? doc.modified : Date.now(), cloud, deleted: 0, open: false };
  await save(d, tiles, [], true);
  return d;
}
