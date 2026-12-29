// Your own brushes: kept on this device, made from artwork, copied from other brushes, or brought in from files.
import { extra, pack, unpack, newId } from './store.js';
import { TIPS, GRAINS, BUILT, GRAIN_NAMES, fromMask, toGrain, tip } from './tips.js';
import { even } from './textures.js';
import { EDGE } from './wet.js';
import { readAbr } from './files.js';

export const mine = [];
const id = () => 'my-' + newId(), own = v => typeof v === 'string' && /^my-[a-z0-9]+$/.test(v);

/* ---------- what a brush may hold ---------- */
const NUM = { bite: [0, 1], tooth: [0.1, 2], size: [0.5, 1000], dark: [0.05, 1], opacity: [0.05, 1], flow: [0.01, 1], soft: [0, 1], width: [0.1, 1.5], rough: [0, 1], grain: [0.05, 1], grainScale: [0.1, 4], smoothing: [0, 1], pSize: [0, 1], pFlow: [0, 1], side: [1, 12], lean: [0, 1], gap: [0.02, 4], round: [0.05, 1], angle: [-180, 180], scatter: [0, 5], count: [1, 8], jSize: [0, 1], jAngle: [0, 1], jFlow: [0, 1], aspect: [0.01, 100], min: [0.5, 50], max: [10, 1000], water: [0.1, 1], gran: [0, 1], edge: [0, 1], press: [0, 1], thin: [0.05, 1], shape: [0, 1], mix: [0, 1], thick: [0, 1], dry: [0, 1], taper: [0, 1], speed: [0, 1], made: [0, 1e15] };
const YES = ['grainOn', 'paperOn', 'jFlip', 'turn', 'clean', 'lift', 'spray', 'reload', 'inky', 'even'];
const PLAIN = { size: 30, dark: 1, opacity: 1, flow: 0.8, soft: 0.5, width: 0.9, grain: 0.6, grainOn: true, grainScale: 1, grainMap: 'grain', paperOn: true, smoothing: 0.12, pSize: 0.5, pFlow: 1, side: 1, round: 1, angle: 0, follow: 'none', scatter: 0, count: 1, jSize: 0, jAngle: 0, jFlow: 0, jFlip: false, min: 1, max: 400 };
export function clean(d) {
  const o = { ...PLAIN, kind: ['pencil', 'water', 'oil', 'eraser', 'smudge', 'vector'].includes(d.kind) ? d.kind : 'pencil', name: String(d.name || 'My brush').slice(0, 60), pack: String(d.pack || '').slice(0, 60) };
  for (const [k, [a, b]] of Object.entries(NUM)) if (typeof d[k] === 'number' && isFinite(d[k])) o[k] = Math.min(b, Math.max(a, d[k]));
  for (const k of YES) if (typeof d[k] === 'boolean') o[k] = d[k];
  if (['none', 'stroke', 'pen'].includes(d.follow)) o.follow = d.follow;
  if (own(d.tip) || Object.hasOwn(BUILT, d.tip)) o.tip = d.tip;
  if (own(d.grainMap) || Object.hasOwn(GRAIN_NAMES, d.grainMap)) o.grainMap = d.grainMap;
  if (own(d.grainMap)) o.grainName = String(d.grainName || 'My texture').slice(0, 60);
  if (o.kind === 'water') o.edge ??= EDGE;
  if (o.kind === 'oil') { o.mix ??= 0.5; o.thick ??= 0.55; o.dry ??= 0; o.shape ??= 0; o.thin ??= 0.6; o.reload ??= true; }
  o.count = Math.round(o.count); o.size = Math.min(o.max, Math.max(o.min, o.size));
  return o;
}

/* ---------- on this device ---------- */
export async function load() {
  const keys = await extra.keys('brush/'), used = new Set();
  for (const k of keys) try { const r = await extra.get(k), b = clean(r); Object.assign(b, { id: r.id, own: true, note: r.pack || 'My brush', first: r.first && clean(r.first) }); mine.push(b); for (const x of [b, b.first]) if (x) { used.add('tip/' + x.tip); used.add('grain/' + x.grainMap); } } catch (e) { console.warn('brush', e); }
  mine.sort((a, b) => (b.made || 0) - (a.made || 0));
  for (const p of ['tip/', 'grain/']) for (const k of await extra.keys(p)) if (!used.has(k)) await extra.remove(k); // pictures of brushes deleted last time
}
// Makes sure the pictures a brush needs are in memory. Quick when they already are.
const coming = new Map();
export async function ready(b) {
  const need = [own(b?.tip) && !TIPS.has(b.tip) && 'tip/' + b.tip, own(b?.grainMap) && !GRAINS.has(b.grainMap) && 'grain/' + b.grainMap].filter(Boolean);
  await Promise.all(need.map(k => { if (!coming.has(k)) coming.set(k, (async () => { const r = await extra.get(k); if (!r) return; const data = new Uint8Array(await unpack(r.data)); keepPicture(k, { ...r, data }); })().catch(e => console.warn('brush picture', e)).finally(() => coming.delete(k))); return coming.get(k); }));
}
export const isReady = b => !(own(b.tip) && !TIPS.has(b.tip)) && !(own(b.grainMap) && !GRAINS.has(b.grainMap));
function keepPicture(key, r) { const [what, i] = key.split('/'); if (what === 'tip') TIPS.set(i, { w: r.w, h: r.h, data: r.data }); else GRAINS.set(i, even(toGrain(r.w, r.h, r.data, r.tiles))); }
async function storePicture(what, r) { const i = id(); keepPicture(`${what}/${i}`, r); await extra.put(`${what}/${i}`, { w: r.w, h: r.h, tiles: !!r.tiles, data: await pack(r.data) }); return i; }
export const addTip = t => storePicture('tip', t), addGrain = g => storePicture('grain', g);

const later = new Map();
const write = b => { const { own: _, note, first, ...d } = b; return extra.put('brush/' + b.id, { ...d, first: first || null }); };
export function save(b) { clearTimeout(later.get(b.id)); later.set(b.id, setTimeout(() => { later.delete(b.id); write(b).catch(e => console.warn('brush', e)); }, 300)); }
export function flush() { for (const [i, t] of later) { clearTimeout(t); const b = mine.find(x => x.id === i); if (b) write(b).catch(() => {}); } later.clear(); }
export async function add(def, { tip: t, grain: g } = {}) {
  const d = { ...def }; if (t) { d.tip = await addTip(t); d.aspect = t.w / t.h; } if (g) d.grainMap = await addGrain(g);
  const c = clean({ ...d, made: Date.now() + mine.length / 1000 }), b = Object.assign(c, { id: id(), own: true, note: c.pack || 'My brush', first: { ...c } });
  await write(b); mine.unshift(b);
  return b;
}
export async function remove(b) { // its pictures stay until the app next starts, so this can be undone
  const at = mine.indexOf(b); if (at < 0) return () => {};
  mine.splice(at, 1); clearTimeout(later.get(b.id)); later.delete(b.id); await extra.remove('brush/' + b.id);
  return async () => { mine.splice(at, 0, b); await write(b); };
}

/* ---------- files ---------- */
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
export async function toFile(list, name) {
  const pictures = {};
  for (const b of list) for (const k of [own(b.tip) && 'tip/' + b.tip, own(b.grainMap) && 'grain/' + b.grainMap]) if (k && !pictures[k]) { const r = await extra.get(k); if (r) pictures[k] = { w: r.w, h: r.h, tiles: r.tiles, data: b64(new Uint8Array(r.data)) }; }
  return new File([JSON.stringify({ artbrushes: 1, brushes: list.map(({ id, own, note, first, ...d }) => d), pictures })], name + '.artbrushes', { type: 'application/octet-stream' });
}
// Gives {brushes: [{def, tip, grain}], notes} from an .abr or .artbrushes file. Nothing is kept until add() is called.
export async function readFile(file) {
  const start = new Uint8Array(await file.slice(0, 1).arrayBuffer())[0];
  if (start === 123) {
    let j; try { j = JSON.parse(await file.text()); } catch {} if (!j?.artbrushes || !Array.isArray(j.brushes)) throw new Error('This is not a brush file.');
    const got = {}, get = async k => { const r = j.pictures?.[k]; if (!r) return null; if (got[k]) return got[k]; const data = new Uint8Array(await unpack(Uint8Array.from(atob(r.data), c => c.charCodeAt(0)))); if (!(r.w > 0 && r.h > 0 && r.w <= 4096 && r.h <= 4096) || data.length !== r.w * r.h) throw new Error('This brush file is damaged.'); return got[k] = { w: r.w, h: r.h, tiles: !!r.tiles, data }; };
    const brushes = []; for (const d of j.brushes) brushes.push({ def: clean(d), tip: own(d.tip) ? await get('tip/' + d.tip) : null, grain: own(d.grainMap) ? await get('grain/' + d.grainMap) : null });
    return { brushes, notes: [] };
  }
  const a = await readAbr(file), pack = file.name.replace(/\.[^.]+$/, '').slice(0, 60), notes = new Set(), cut = new Map(), pat = new Map();
  const sample = (i, fx, fy) => { const k = i + fx + fy; if (!cut.has(k)) { const s = a.samples.find(s => s.id === i); let t = s && fromMask(s.w, s.h, s.data); if (t && (fx || fy)) { const d = new Uint8Array(t.data.length); for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) d[y * t.w + x] = t.data[(fy ? t.h - 1 - y : y) * t.w + (fx ? t.w - 1 - x : x)]; t = { ...t, data: d }; } cut.set(k, t || null); } return cut.get(k); };
  const grain = t => { const k = t.id + t.invert; if (!pat.has(k)) { const p = a.patterns.find(p => p.id === t.id); pat.set(k, p ? { w: p.w, h: p.h, tiles: true, data: t.invert ? p.light.map(v => 255 - v) : p.light } : null); } return pat.get(k); };
  const brushes = a.brushes.map(b => fromAbr(b, { pack, sample, grain, notes })).filter(Boolean);
  if (!brushes.length) throw new Error('No brushes were found in this file.');
  return { brushes, notes: [...notes] };
}
const title = s => String(s || '').replace(/^\$\$\$.*=/, '').replace(/\0/g, '').trim();
// A Photoshop brush in this app's own terms. Things there is no match for are noted.
function fromAbr(b, { pack, sample, grain, notes }) {
  const s = b.shape, dyn = b.shapeDynamics, tr = b.transfer, to = b.toolOptions, pen = d => d && ['pen pressure', 'stylus wheel', 'fade'].includes(d.control), pct = v => Math.min(1, Math.max(0, v || 0));
  const d = { kind: to?.type === 'smudge brush' ? 'smudge' : 'pencil', name: title(b.name) || title(s.name) || 'Brush', pack: b.group?.length ? title(b.group.at(-1)) : pack, size: s.size, round: s.roundness ?? 1, angle: -(s.angle || 0), gap: s.spacingOn === false ? 0.1 : Math.max(0.02, s.spacing || 0.25), soft: s.type === 'computed' ? 1 - (s.hardness ?? 1) : 0.15, flow: 1, grainOn: false, pSize: 0, pFlow: 0, smoothing: 0.1, min: 1, max: Math.min(1000, Math.max(300, (s.size || 30) * 3)) };
  let t = null, g = null;
  if (d.angle < -180) d.angle += 360;
  if (s.type === 'sampled') { t = sample(s.sampledData, !!s.flipX, !!s.flipY); if (!t) return null; }
  if (s.type === 'dynamic' || s.type === 'tips') { notes.add('Bristle and erodible tips become plain round or flat ones'); if (/^flat/.test(s.shape || '')) d.round = 0.3; d.gap = Math.max(0.05, d.gap); }
  if (dyn) {
    const z = dyn.sizeDynamics, m = dyn.minimumDiameter || 0;
    if (pen(z)) d.pSize = m >= 0.62 ? (1 - m) / 0.76 : Math.min(1, 0.5 + (0.62 - m) / 1.18);
    if (z.control === 'pen tilt') d.side = Math.min(6, Math.max(1.5, dyn.tiltScale || 2));
    d.jSize = pct(z.jitter); d.jAngle = pct(dyn.angleDynamics.jitter); d.jFlip = !!(dyn.flipX || dyn.flipY);
    const a = dyn.angleDynamics.control; if (/direction/.test(a)) d.follow = 'stroke'; else if (/tilt|rotation/.test(a)) d.follow = 'pen';
  }
  if (b.scatter) { d.scatter = Math.min(5, b.scatter.scatterDynamics.jitter || 0); d.count = Math.min(8, Math.max(1, b.scatter.count || 1)); }
  if (tr || to) {
    const f = [tr?.opacityDynamics, tr?.flowDynamics, to?.usePressureOverridesOpacity && { control: 'pen pressure', minimum: 0 }].filter(Boolean), p = f.filter(pen);
    if (p.length) d.pFlow = 1 - Math.min(...p.map(x => pct(x.minimum)));
    d.jFlow = Math.max(0, ...f.map(x => pct(x.jitter)));
    if (to?.usePressureOverridesSize && !d.pSize) d.pSize = 1;
    if (to?.opacity > 0) d.opacity = Math.max(0.05, to.opacity / 100); if (to?.flow > 0) d.flow = to.flow / 100;
    if (to?.mode && to.mode !== 'normal') notes.add('Brushes that blend in a special way paint normally');
    if (to?.type === 'mixer brush') notes.add('Mixer brushes become ordinary ones');
  }
  if (b.texture) { g = grain(b.texture); d.grainOn = true; d.grain = Math.max(0.05, pct(b.texture.depth)); d.grainScale = b.texture.scale || 1; d.grainName = title(b.texture.name) || 'Imported'; if (!g) notes.add('Some textures were not in the file, so a plain grain is used'); }
  if (b.dualBrush) notes.add('Dual brushes keep only their main tip');
  if (b.colorDynamics) notes.add('Colours do not change along the stroke');
  if (b.wetEdges) notes.add('Wet edges are left out');
  if (d.grainOn && !g) d.grainMap = 'coarse';
  return { def: clean(d), tip: t, grain: g };
}
export { tip };
