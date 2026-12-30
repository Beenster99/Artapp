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
// Storage that stops answering must not hold up every later save. Counted in seconds the app is awake, so a rest in the background does not use them up.
export const limits = { save: 30000 };
const answered = p => { let t, left = limits.save / 500; return Promise.race([p, new Promise((_, no) => { t = setInterval(() => { if (--left < 0) no(new Error('The storage on this device stopped answering')); }, 500); })]).catch(e => { if (left < 0) opening = null; throw e; }).finally(() => clearInterval(t)); };
async function tx(stores, mode, fn, durability = 'strict') {
  const go = () => answered((async () => { const db = await open(), t = db.transaction(stores, mode, { durability }), end = done(t); end.catch(() => {}); const v = await fn(t); await end; return v; })());
  try { return await go(); } catch (e) { if (!['InvalidStateError', 'UnknownError'].includes(e?.name)) throw e; opening = null; return go(); } // iPadOS can drop the connection in the background, and says so in either way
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
export const remove = id => tx(['docs', 'tiles', 'extras'], 'readwrite', t => { t.objectStore('docs').delete(id); t.objectStore('tiles').delete(range(id + '/')); lapse.wipe(t, id); });

// The time-lapse of a drawing: 'lapse/<id>/<number>.<steps>' holds one piece { x, y, w, h, b }, b being a JPEG; 'lapsed/<id>' says how much there is.
// Written without waiting for the disk, since losing the last moment of it does no harm.
const lkey = (id, f) => `lapse/${id}/${String(f.seq).padStart(8, '0')}.${f.n}`;
export const lapse = {
  meta: id => extra.get('lapsed/' + id),
  keys: id => extra.keys(`lapse/${id}/`), steps: k => +k.slice(k.lastIndexOf('.') + 1),
  read: keys => tx(['extras'], 'readonly', t => Promise.all(keys.map(k => req(t.objectStore('extras').get(k))))),
  add: (id, meta, list) => tx(['extras'], 'readwrite', t => { const s = t.objectStore('extras'); for (const f of list) s.put({ x: f.x, y: f.y, w: f.w, h: f.h, b: f.b }, lkey(id, f)); s.put(meta, 'lapsed/' + id); }, 'relaxed'),
  wipe: (t, id) => { const s = t.objectStore('extras'); s.delete(range(`lapse/${id}/`)); s.delete('lapsed/' + id); },
  remove: id => tx(['extras'], 'readwrite', t => lapse.wipe(t, id)),
  async each(id, fn) { const keys = await lapse.keys(id); for (let i = 0; i < keys.length; i += 40) { const part = keys.slice(i, i + 40), got = await lapse.read(part); await fn(got.map((v, j) => ({ ...v, seq: i + j, n: lapse.steps(part[j]) }))); } },
  async copy(from, to) { const m = await lapse.meta(from); if (m) await lapse.each(from, list => lapse.add(to, m, list)); },
};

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
  await lapse.copy(id, copy.id).catch(async e => { console.warn('time-lapse', e); await lapse.remove(copy.id); });
  return copy;
}

/* ---------- backup files ---------- */
const MAGIC = 'ARTAPP01';
// film: take the time-lapse along too. It goes after everything else, where older versions of the app do not look.
export async function backup(id, { film = false } = {}) {
  const doc = await get(id), index = [], parts = [];
  await eachTile(id, (layer, tile, data) => { index.push([layer, tile, data.byteLength]); parts.push(data); });
  let took = null;
  if (film) { const m = await lapse.meta(id), list = []; if (m) { await lapse.each(id, fs => { for (const f of fs) { list.push([f.x, f.y, f.w, f.h, f.n, f.b.byteLength]); parts.push(new Blob([f.b])); } }); took = { meta: m, list }; } }
  const { thumb, cloud, deleted, open: _, ...meta } = doc, head = enc.encode(JSON.stringify({ doc: { ...meta, uid: doc.uid || doc.id, thumb64: thumb && btoa(Array.from(new Uint8Array(thumb), c => String.fromCharCode(c)).join('')) }, index, ...(took && { lapse: took }) })), len = new Uint8Array(4);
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
  if (head.lapse && !over) try { await unfilm(d.id, head.lapse, buf, at); } catch (e) { console.warn('time-lapse', e); await lapse.remove(d.id).catch(() => {}); } // the drawing matters more
  return d;
}
async function unfilm(id, { meta, list }, buf, at) {
  const ok = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, m = { W: meta.W, H: meta.H, at: +meta.at || Date.now(), seq: 0, steps: 0, bytes: 0 }, end = list?.length, cut = ok(meta.cut, 1, end) && { cut: meta.cut, skip: 0 }, hid = Array.isArray(meta.hid) && meta.hid.filter(v => typeof v === 'string' && v.length < 80).slice(0, 500);
  const was = Array.isArray(meta.was) && meta.was.filter(v => Array.isArray(v) && ok(v[0], 1, end) && ok(v[1], 2, 4096) && ok(v[2], 2, 4096)).map(v => v.slice(0, 3));
  if (!ok(m.W, 2, 4096) || !ok(m.H, 2, 4096) || !Array.isArray(list)) throw new Error('damaged');
  for (let i = 0; i < list.length; i += 40) {
    const add = [];
    for (const [x, y, w, h, n, size] of list.slice(i, i + 40)) { if (![x, y].every(v => ok(v, 0, 4096)) || ![w, h].every(v => ok(v, 1, 4096)) || !ok(n, 0, 99) || !ok(size, 1, buf.byteLength - at)) throw new Error('damaged'); add.push({ x, y, w, h, n, seq: m.seq++, b: buf.slice(at, at + size) }); if (cut && m.seq <= cut.cut) cut.skip += n; at += size; m.steps += n; m.bytes += size; }
    if (i + 40 >= end) Object.assign(m, cut, was && { was }, hid && { hid }); // the marks only make sense once every piece is there
    await lapse.add(id, m, add);
  }
}
