import { Engine, TILE } from './engine.js';
import { PENCILS, ERASERS, WATERS, Stroke } from './brushes.js';
import { Input, View } from './input.js';
import * as store from './store.js';
import { $, el, ib, icon, toast, hideToast, dialog, closeDialog, range, toggle, seg, vslider, css, hex, unhex, wheel } from './ui.js';

/* ---------- settings kept on this device ---------- */
const KEY = 'artapp-settings';
const settings = { left: false, finger: true, penKnown: false, hold: true, predict: true, feel: 0, speed: false, tips: false, tool: 'pencil', pencil: 'hb', eraser: 'soft', water: 'round', selfDry: false, color: [0.13, 0.13, 0.145], saved: [], recent: [], brushes: {}, size: [2732, 2048], paper: null };
try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {} };
const ALL = [...PENCILS, ...WATERS, ...ERASERS].map(b => ({ ...b, ...settings.brushes[b.id] })), find = id => ALL.find(b => b.id === id);
const KEEP = ['size', 'opacity', 'grainOn', 'grain', 'grainScale', 'smoothing', 'water', 'gran', 'turn'];
const keepBrush = b => { settings.brushes[b.id] = Object.fromEntries(KEEP.map(k => [k, b[k]])); keep(); };
const SWATCHES = ['#212125', '#5b5b60', '#9a9a9c', '#ffffff', '#7a4a2b', '#b5714a', '#e3b48e', '#8c2f2b', '#cf4a3a', '#e98a3c', '#f0c443', '#7f9a45', '#3f6b4b', '#2f7f86', '#3a6ea5', '#2c3f73', '#6a4c93', '#a7578f', '#d98fa6', '#c9b79c', '#40352e'];
const PAPERS = { off: 'Smooth', fine: 'Hot press', medium: 'Cold press', rough: 'Rough' };
const PAPER_COLORS = ['#ffffff', '#f7f4ec', '#efe6d2', '#d9c3a0', '#b9b5ad', '#6f7378', '#2b2c30'];
const newPaper = () => ({ on: true, type: 'fine', amount: 0.92, scale: 1, show: true, color: unhex('#f7f4ec'), ...settings.paper });
const pct = v => Math.round(v * 100) + '%';
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const isPad = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ---------- state ---------- */
const cv = $('c'), ui = $('ui');
let engine, doc = null, view = new View(), tool = settings.tool, last = 'pencil', panel = null, held = false, viewDirty = false, opening = false;
const brush = () => find(held || tool === 'eraser' ? settings.eraser : tool === 'water' || (tool === 'picker' && last === 'water') ? settings.water : settings.pencil);

const app = {
  settings, keys: {},
  get engine() { return engine; }, get view() { return view; }, get dpr() { return cv.width / Math.max(1, innerWidth); },
  ready: () => !!doc && !opening && !engine.dead && !$('dlg').open,
  brush, tool: () => tool, color: () => settings.color,
  canDraw() {
    const l = engine.layer;
    if (l.visible && l.opacity > 0) return true;
    toast('This layer is hidden', { action: 'Show it', run: () => { l.visible = true; if (!l.opacity) l.opacity = 1; engine.compose(); changed(); wake(); } });
    return false;
  },
  penSeen() { if (!settings.penKnown) { settings.penKnown = true; settings.finger = false; keep(); if (panel === 'more') show('more', true); } },
  focusCanvas() { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); if (panel) show(null); },
  drawing(on) { document.body.classList.toggle('busy', on); if (on) { if (tool !== 'eraser' && !held) useColor(); clearTimeout(dryT); hideToast(); } else { speedReport(); drySoon(); } },
  ring(x, y) {
    const r = $('ring');
    if (x == null || !doc || tool === 'picker') { r.style.opacity = 0; return; }
    const d = Math.max(5, brush().size * view.s / app.dpr);
    r.style.width = r.style.height = d + 'px'; r.style.transform = `translate(${x - d / 2}px,${y - d / 2}px)`; r.style.opacity = 0.7;
  },
  moved(zoomed) { viewDirty = true; wake(); if (zoomed) { clearTimeout(app.zt); $('zoom').textContent = pct(view.s); $('zoom').hidden = false; app.zt = setTimeout(() => { $('zoom').hidden = true; }, 900); } },
  undo() { if (engine.undoStack.length) engine.undo(); else toast('Nothing to undo'); wake(); },
  redo() { if (engine.redoStack.length) engine.redo(); else toast('Nothing to redo'); wake(); },
  async pick(cx, cy, end) {
    const L = $('loupe'), [x, y] = view.toDoc(cx * app.dpr, cy * app.dpr);
    if (x < 0 || y < 0 || x >= doc.w || y >= doc.h) { if (end) { L.hidden = true; if (tool === 'picker') setTool(last); } return; }
    if (app.picking && !end) return;
    app.picking = true;
    try {
      const c = await engine.pick(x, y);
      L.hidden = end; L.style.left = cx + 'px'; L.style.top = Math.max(60, cy - 80) + 'px'; L.style.background = css(c);
      if (end) { setColor(c); if (tool === 'picker') setTool(last); }
    } finally { app.picking = false; }
  },
  wake,
};

/* ---------- drawing loop ---------- */
let queued = false, prev = 0, gaps = [], owed = 0, slow = 0, dryT;
// Wet paint moves at the same speed whatever the screen's refresh rate. If the device falls behind, the water slows down instead of the drawing.
function flow(now, gap) {
  if (!engine.wet?.busy) { owed = 0; return false; }
  slow = gap > 22 ? Math.min(1, slow + 0.1) : Math.max(0, slow - 0.01);
  owed = Math.min(owed + Math.min(gap || 16, 40) * 0.12, 4);
  const n = Math.min(Math.floor(owed), slow > 0.5 ? 1 : 4);
  owed -= n;
  if (n) engine.flow(n);
  return true;
}
function drySoon() { clearTimeout(dryT); if (settings.selfDry) dryT = setTimeout(() => { if (doc && engine.wet?.own && !input.stroke && !engine.dead) { engine.dry(true); wake(); } }, 12000); }
function wake() { if (!queued) { queued = true; requestAnimationFrame(frame); } }
function frame(now) {
  queued = false;
  if (!doc || !engine || engine.dead) return;
  const gap = prev && now - prev < 200 ? now - prev : 0;
  if (gap) gaps.push(gap);
  if (input.stroke) input.frame();
  const moving = flow(now, gap);
  if (input.stroke || moving) { prev = now; wake(); if (moving && !input.stroke && settings.speed && gaps.length % 60 === 0) speedReport(); } else prev = 0;
  if (engine.dirty || viewDirty) { viewDirty = false; engine.render(view, [0.232, 0.232, 0.248]); }
}
function speedReport() {
  if (!settings.speed) return;
  if (gaps.length > 40) {
    const s = [...gaps].sort((a, b) => a - b), f = i => Math.round(1000 / s[Math.floor(s.length * i)]);
    $('readout').textContent = `${f(0.5)} frames a second, slowest ${f(0.95)} · ${standalone ? 'Home Screen app' : 'browser tab'}`;
  }
  if (gaps.length > 1500) gaps = gaps.slice(-700);
}
function resize() {
  const d = Math.min(3, devicePixelRatio || 1), w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
  if (w === cv.width && h === cv.height) return;
  const mid = doc && view.toDoc(cv.width / 2, cv.height / 2);
  const max = engine?.dev.limits.maxTextureDimension2D || 8192;
  cv.width = Math.min(max, w); cv.height = Math.min(max, h);
  if (doc) { view.hold(mid, cv.width / 2, cv.height / 2); viewDirty = true; wake(); }
}
function fit() { const d = app.dpr, side = 82 * d, m = 14 * d; view.fit(doc.w, doc.h, cv.width, cv.height, { t: 70 * d, b: m, l: settings.left ? m : side, r: settings.left ? side : m }); app.moved(true); }

/* ---------- saving ---------- */
let saveT, saving = null, again = false, wantThumb = false, onDisk = new Set(), failed = false;
const newName = () => 'Sketch ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function changed() { bars(); if (panel === 'layers') layersSoon(); clearTimeout(saveT); saveT = setTimeout(saveNow, 250); }
function saveNow(thumb = false) {
  if (!doc) return Promise.resolve();
  clearTimeout(saveT);
  wantThumb ||= thumb;
  if (saving) { again = true; return saving; }
  saving = (async () => { do { again = false; await saveOnce(); } while (again); })().finally(() => { saving = null; });
  return saving;
}
async function saveOnce() {
  const e = engine, d = doc, want = [];
  if (!d || e.dead) return;
  const layers = [...e.layers];
  for (const l of layers) { for (const tile of l.dirty) want.push({ layer: l, tile }); l.dirty.clear(); }
  const w = e.wet?.own ? { ...e.wet.own } : null, wetTiles = w ? [...e.wet.dirty] : [];
  if (w) e.wet.dirty.clear();
  const ids = [...layers.map(l => l.id), ...(w ? [w.id] : [])], gone = [...onDisk].filter(i => !ids.includes(i));
  Object.assign(d, { layers: layers.map(({ id, name, opacity, visible, blend }) => ({ id, name, opacity, visible, blend })), wet: w && { id: w.id, layer: w.layer.id }, active: e.active, open: !closing, paper: { ...e.paper }, modified: want.length || wetTiles.length || gone.length ? Date.now() : d.modified });
  const wantT = wantThumb || !d.thumb;
  wantThumb = false;
  try {
    const [raw, rawWet, thumb] = await Promise.all([want.length ? e.readTiles(want) : [], wetTiles.length ? e.wet.read(wetTiles) : [], wantT ? makeThumb(e, d) : null]);
    if (thumb) d.thumb = thumb;
    const tiles = await Promise.all(want.map(async ({ layer, tile }, i) => ({ layer: layer.id, tile, data: raw[i] && await store.pack(raw[i]) })));
    tiles.push(...await Promise.all(wetTiles.map(async (tile, i) => ({ layer: w.id, tile, data: rawWet[i] && await store.pack(rawWet[i]) }))));
    await store.save({ ...d }, tiles, gone);
    onDisk = new Set(ids);
    if (failed) { failed = false; toast('Saved'); }
  } catch (err) {
    for (const { layer, tile } of want) layer.dirty.add(tile);
    if (w && e.wet?.own?.id === w.id) for (const t of wetTiles) e.wet.dirty.add(t);
    console.error('save', err);
    if (e.dead) return;
    failed = true;
    toast(err?.name === 'QuotaExceededError' ? 'Not saved. This device is out of space for ArtApp.' : 'Not saved yet. Trying again.', { keep: true });
    saveT = setTimeout(saveNow, 3000);
  }
}
async function toBlob(px, w, h, type, q) {
  const c = el('canvas', { width: w, height: h });
  c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
  const b = await new Promise(r => c.toBlob(r, type, q));
  c.width = c.height = 0;
  if (!b) throw new Error('The picture could not be made.');
  return b;
}
async function makeThumb(e, d) {
  const k = Math.min(480 / d.w, 400 / d.h), w = Math.round(d.w * k), h = Math.round(d.h * k);
  return (await toBlob(await e.pixels(w, h, { k }), w, h, 'image/jpeg', 0.85)).arrayBuffer();
}

/* ---------- opening and closing ---------- */
let unlock = null, closing = false;
const lock = id => new Promise(ok => {
  if (!navigator.locks) return ok(true);
  navigator.locks.request('artapp-' + id, { ifAvailable: true }, l => { ok(!!l); return l ? new Promise(r => { unlock = r; }) : null; });
});
const free = () => { unlock?.(); unlock = null; };

async function openDoc(id, reopening = false) {
  if (opening) return;
  opening = true;
  const slow = setTimeout(() => toast('Opening…', { keep: true }), 250);
  try {
    const d = await store.get(id);
    if (!d) throw new Error('This drawing could not be found.');
    if (!reopening && !await lock(id)) { clearTimeout(slow); toast('This drawing is open in another window'); return; }
    localStorage.setItem('artapp-opening', id);
    d.paper = { ...newPaper(), ...d.paper };
    engine.open(d);
    const by = Object.fromEntries(engine.layers.map(l => [l.id, l]));
    let lost = 0;
    const wl = d.wet && by[d.wet.layer], wet = wl && engine.ensureWet();
    if (wet) wet.own = { layer: wl, id: d.wet.id };
    await store.eachTile(id, async (l, tile, packed) => { const isWet = wet && l === d.wet.id; if (!by[l] && !isWet) return; try { if (isWet) { wet.write(tile, new Uint8Array(await store.unpack(packed))); return; } engine.writeTile(by[l], tile, new Uint8Array(await store.unpack(packed))); } catch { lost++; } });
    if (wet) { wet.adopt(); wet.show(); }
    engine.compose();
    doc = d; onDisk = new Set([...d.layers.map(l => l.id), ...(d.wet ? [d.wet.id] : [])]);
    localStorage.removeItem('artapp-opening');
    if (!d.open) { d.open = true; await store.patch(id, { open: true }); } // so a force-closed app comes back to this drawing
    $('gallery').hidden = true; ui.hidden = false; $('hold').hidden = !settings.hold;
    bars();
    if (!reopening) { view = new View(); fit(); }
    engine.dirty = true; wake();
    clearTimeout(slow); hideToast();
    if (lost) toast(`${lost} small areas of this drawing could not be read`, { keep: true });
    if (!settings.tips) { settings.tips = true; keep(); help(); }
  } catch (err) {
    clearTimeout(slow); free();
    console.error('open', err);
    toast(err.message || 'This drawing could not be opened');
    if (!doc) await gallery();
  } finally { opening = false; }
}
async function newDoc(w, h) {
  settings.size = [w, h]; keep();
  const names = new Set((await store.list()).map(d => d.name)), base = newName();
  let name = base;
  for (let i = 2; names.has(name); i++) name = `${base} (${i})`;
  const d = { id: store.newId(), name, w, h, created: Date.now(), modified: Date.now(), paper: newPaper(), layers: [{ id: 'a1', name: 'Layer 1', opacity: 1, visible: true }], active: 0 };
  await store.save(d);
  await openDoc(d.id);
}
async function closeDoc() {
  if (!doc || opening) return;
  show(null); clearTimeout(dryT);
  opening = closing = true;
  try {
    engine.wet?.rest();
    await saveNow(true);
    if (failed) { toast('This drawing is not saved yet, so it stays open', { keep: true }); return; }
    doc = null; engine.close(); free();
  } finally { opening = closing = false; }
  ui.hidden = $('hold').hidden = true;
  await gallery();
}

/* ---------- toolbars ---------- */
let sizeS, darkS, waterS;
function build() {
  $('topA').append(ib('home', 'home', 'All drawings', closeDoc), el('button', { id: 'name', onclick: () => rename(doc) }), el('button', { id: 'dry', hidden: true, title: 'Dry the paint on this layer', onclick: () => { engine.dry(); wake(); } }, icon('water'), 'Dry'));
  $('topB').append(
    ib('undo', 'undo', 'Undo', () => app.undo()), ib('redo', 'redo', 'Redo', () => app.redo()),
    ib('fit', 'fit', 'Fit to screen', fit), ib('paper', 'paper', 'Paper', () => show('paper')), ib('layers', 'layers', 'Layers', () => show('layers')),
    ib('share', 'share', 'Save or share a copy', exportDoc), ib('more', 'more', 'Settings', () => show('more')),
    ib('clean', 'clean', 'Hide the tools', () => { show(null); const on = document.body.classList.toggle('clean'); $('clean').replaceChildren(icon(on ? 'eye' : 'clean')); $('clean').title = on ? 'Show the tools' : 'Hide the tools'; $('clean').setAttribute('aria-label', $('clean').title); }));
  sizeS = vslider('Size', { get: () => brush().size, set: v => { const b = brush(); b.size = v < 10 ? Math.round(v * 10) / 10 : Math.round(v); keepBrush(b); if (panel === 'brush') samplesSoon(); }, min: () => brush().min, max: () => brush().max, curve: 2.4, show: v => v < 10 ? v.toFixed(1) : String(Math.round(v)) });
  darkS = vslider('Strength', { get: () => brush().opacity, set: v => { const b = brush(); b.opacity = Math.round(v * 100) / 100; keepBrush(b); if (panel === 'brush') samplesSoon(); }, min: () => 0.05, max: () => 1, show: pct });
  waterS = vslider('Water', { get: () => brush().water ?? 0, set: v => { const b = brush(); b.water = Math.round(v * 100) / 100; keepBrush(b); if (panel === 'brush') samplesSoon(); }, min: () => 0.1, max: () => 1, show: pct });
  $('tools').append(
    ib('pencil', 'pencil', 'Pencils', () => tool === 'pencil' ? show('brush') : setTool('pencil')),
    ib('water', 'water', 'Watercolour', () => tool === 'water' ? show('brush') : setTool('water')),
    ib('eraser', 'eraser', 'Eraser', () => tool === 'eraser' ? show('brush') : setTool('eraser')),
    ib('picker', 'picker', 'Pick a colour from the drawing', () => setTool(tool === 'picker' ? last : 'picker')),
    el('button', { id: 'swatch', title: 'Colour', 'aria-label': 'Colour', onclick: () => show('color') }, el('span')),
    sizeS, darkS, waterS);
  document.body.append(el('div', { id: 'zoom', hidden: true, style: { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', background: 'var(--ui)', borderRadius: '10px', padding: '8px 16px', pointerEvents: 'none' } }));
  const h = $('hold'), set = on => { if (!doc || input.stroke) { if (!on) h.dataset.off = '1'; if (input.stroke) return; } held = on; h.classList.toggle('on', on); bars(); };
  h.addEventListener('pointerdown', e => { e.preventDefault(); h.setPointerCapture(e.pointerId); delete h.dataset.off; set(true); });
  for (const t of ['pointerup', 'pointercancel']) h.addEventListener(t, () => { held = false; h.classList.remove('on'); bars(); });
}
function setTool(t) { if (t === 'picker') { if (tool !== 'picker') last = tool; } else { settings.tool = t; keep(); } tool = t; if (panel === 'brush') show(null); bars(); app.ring(null); }
function bars() {
  if (!doc) return;
  const now = held ? 'eraser' : tool;
  for (const t of ['pencil', 'water', 'eraser', 'picker']) $(t).setAttribute('aria-pressed', String(now === t));
  $('swatch').firstChild.style.background = css(settings.color);
  $('undo').disabled = !engine.undoStack.length; $('redo').disabled = !engine.redoStack.length;
  $('name').textContent = doc.name;
  document.body.classList.toggle('left', settings.left);
  $('readout').hidden = !settings.speed; if (settings.speed && !$('readout').textContent) $('readout').textContent = 'Draw for a few seconds to measure speed';
  waterS.hidden = brush().kind !== 'water' || !!brush().lift;
  $('tools').classList.toggle('three', !waterS.hidden);
  $('dry').hidden = !engine.wet?.own;
  sizeS.draw(); darkS.draw(); waterS.draw();
}
function setColor(c) { settings.color = c; keep(); bars(); }
function useColor() { const c = hex(settings.color); if (settings.recent[0] === c) return; settings.recent = [c, ...settings.recent.filter(x => x !== c)].slice(0, 7); keep(); }

/* ---------- panels ---------- */
const PANELS = { brush: brushPanel, color: colorPanel, paper: paperPanel, layers: layersPanel, more: morePanel };
function show(name, again = false) {
  if (name === panel && !again) name = null;
  panel = name;
  const p = $('panel');
  p.hidden = !name;
  for (const b of ['paper', 'layers', 'more']) $(b).setAttribute('aria-pressed', String(name === b));
  if (!name) return p.replaceChildren();
  p.className = 'sheet ' + (name === 'brush' || name === 'color' ? 'by-tools' : 'by-top');
  p.replaceChildren(...PANELS[name]().flat().filter(Boolean));
}
let sampT, sampRun = 0;
const samplesSoon = () => { clearTimeout(sampT); sampT = setTimeout(samples, 60); };
async function samples() {
  const run = ++sampRun, W = 420, H = 100;
  const trail = b => { const s = new Stroke({ ...b, smoothing: 0 }, 0); for (let i = 0; i <= 60; i++) { const t = i / 60; s.add({ x: 34 + t * (W - 68), y: H / 2 + Math.sin(t * Math.PI * 2) * 12, p: 0.15 + 0.6 * Math.min(1, t * 2), alt: 1.1, az: 0.6, t: i * 8 }); } s.end(); return s.take(); };
  for (const c of [...document.querySelectorAll('.brush canvas')]) {
    if (run !== sampRun || !doc) return;
    if (find(c.dataset.id).kind === 'water') {
      const b = { ...find(c.dataset.id) }, r = find('round'), under = (b.clean || b.lift) && { brush: { ...r, size: 80, opacity: 0.6, grainOn: false }, color: settings.color, dabs: trail({ ...r, size: 80 }) };
      b.size = Math.min(b.size, b.spray ? 90 : 52);
      const px = await engine.sampleWet(b, trail(b), W, H, settings.color, under);
      if (run !== sampRun) return;
      c.width = W; c.height = H; c.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0);
      continue;
    }
    const b = { ...find(c.dataset.id), smoothing: 0 }, erase = b.kind === 'eraser', s = new Stroke({ ...b, size: Math.min(b.size, 34) }, 0);
    for (let i = 0; i <= 60; i++) { const t = i / 60; s.add({ x: 24 + t * (W - 48), y: H / 2 + Math.sin(t * Math.PI * 2) * 20, p: 0.05 + 0.7 * Math.min(1, t * 2.4), alt: 1.1 - Math.min(1, Math.max(0, t - 0.5) * 4) * 0.62, az: 0.6, t: i * 8 }); }
    s.end();
    const a = await engine.sample(b, s.take(), W, H), g = c.getContext('2d'), im = g.createImageData(W, H), pc = engine.paper.color, ink = erase ? pc : settings.color, base = erase ? pc.map(v => v * 0.45) : pc;
    for (let i = 0; i < a.length; i++) { const k = a[i] / 255; for (let j = 0; j < 3; j++) im.data[i * 4 + j] = 255 * (base[j] * (1 - k) + ink[j] * k); im.data[i * 4 + 3] = 255; }
    c.width = W; c.height = H; g.putImageData(im, 0, 0);
  }
}
function brushPanel() {
  const kind = tool === 'eraser' ? 'eraser' : tool === 'water' ? 'water' : 'pencil', wet = kind === 'water', b = find(settings[kind]);
  const set = (k, v) => { b[k] = v; keepBrush(b); samplesSoon(); };
  samplesSoon();
  return [el('h2', {}, { pencil: 'Pencils', water: 'Watercolour', eraser: 'Erasers' }[kind]),
    ...ALL.filter(x => x.kind === kind).map(x => el('button', { class: 'brush' + (kind === 'eraser' ? ' wide' : wet ? ' mid' : ''), title: x.note, 'aria-pressed': String(x === b), onclick: () => { settings[kind] = x.id; keep(); bars(); show('brush', true); } }, el('span', {}, x.name), el('canvas', { width: 420, height: 100, 'data-id': x.id }))),
    wet && !b.clean && !b.lift && [el('h3', {}, 'Paint'), range('Granulation', b.gran, 0, 1, pct, v => set('gran', v))],
    wet && toggle('Dry by itself after 12 seconds', settings.selfDry, v => { settings.selfDry = v; keep(); drySoon(); }),
    wet && !!b.shape && toggle('Tip turns with the stroke', b.turn, v => set('turn', v)),
    el('h3', {}, `Texture for ${b.name}`),
    toggle('Brush texture', b.grainOn, v => { set('grainOn', v); show('brush', true); }),
    b.grainOn && range('Amount', b.grain, 0.05, 1, pct, v => set('grain', v)),
    b.grainOn && range('Grain size', b.grainScale, 0.5, 3, pct, v => set('grainScale', v)),
    toggle('Paper texture', engine.paper.on, v => { setPaper({ on: v }); samplesSoon(); }),
    el('h3', {}, 'Line'),
    range('Smoothing', b.smoothing, 0, 1, pct, v => set('smoothing', v)),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: () => { const o = [...PENCILS, ...WATERS, ...ERASERS].find(x => x.id === b.id); for (const k of KEEP) b[k] = o[k]; keepBrush(b); bars(); show('brush', true); } }, `Reset ${b.name}`)];
}
function colorPanel() {
  const chip = el('span'), field = el('input', { type: 'text', 'aria-label': 'Colour code', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, onchange: () => { const c = unhex(field.value); if (c) set(c); else field.value = hex(settings.color); }, onkeydown: e => { if (e.key === 'Enter') field.blur(); } });
  const sync = () => { chip.style.background = css(settings.color); field.value = hex(settings.color); };
  const w = wheel(settings.color, c => { setColor(c); sync(); }), set = c => { setColor(c); w.show(c); sync(); };
  const grid = list => el('div', { class: 'sws' }, list.map(h => el('button', { 'aria-label': h, onclick: () => set(unhex(h)) }, el('span', { style: { background: h } }))));
  const mine = el('div');
  const drawMine = () => mine.replaceChildren(...(settings.saved.length ? [el('h3', {}, 'My colours'), grid(settings.saved)] : []));
  const add = el('button', { class: 'soft', onclick: () => { const h = hex(settings.color); settings.saved = [h, ...settings.saved.filter(x => x !== h)].slice(0, 28); keep(); drawMine(); } }, 'Keep');
  sync(); drawMine();
  return [w, el('div', { class: 'hex' }, chip, field, add), settings.recent.length > 1 && [el('h3', {}, 'Recent'), grid(settings.recent)], mine, el('h3', {}, 'Swatches'), grid(SWATCHES)];
}
function setPaper(change) { engine.setPaper({ ...engine.paper, ...change }); settings.paper = { ...engine.paper }; keep(); viewDirty = true; wake(); changed(); }
function paperPanel() {
  const p = engine.paper;
  return [el('h2', {}, 'Paper'),
    seg(Object.entries(PAPERS), p.on ? p.type : 'off', v => { setPaper(v === 'off' ? { on: false } : { on: true, type: v }); show('paper', true); }),
    p.on && [ range('Amount', p.amount, 0.05, 1, pct, v => setPaper({ amount: v })), range('Grain size', p.scale, 0.5, 3, pct, v => setPaper({ scale: v })), toggle('Show grain on blank paper', p.show, v => setPaper({ show: v }))],
    el('h3', {}, 'Paper colour'),
    el('div', { class: 'sws' }, PAPER_COLORS.map(h => el('button', { 'aria-label': 'Paper ' + h, 'aria-pressed': String(h === hex(p.color)), onclick: () => { setPaper({ color: unhex(h) }); show('paper', true); } }, el('span', { style: { background: h } })))),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '10px' }, onclick: () => { setPaper({ color: [...settings.color] }); show('paper', true); } }, 'Use my current colour')];
}
let layT, layRun = 0;
const layersSoon = () => { clearTimeout(layT); layT = setTimeout(() => { if (panel === 'layers') show('layers', true); }, 120); };
function layersPanel() {
  const e = engine, l = e.layer, rows = [...e.layers].reverse().map(x => el('div', { class: 'layer', 'aria-current': String(x === l) },
    el('button', { class: 'eye', 'aria-label': (x.visible ? 'Hide ' : 'Show ') + x.name, 'aria-pressed': String(x.visible), onclick: () => { x.visible = !x.visible; e.compose(); changed(); wake(); } }, icon(x.visible ? 'eye' : 'shut')),
    el('canvas', { width: 112, height: 88, 'data-id': x.id }),
    el('button', { class: 'pickl', onclick: () => { if (x === l) return renameLayer(x); e.active = e.layers.indexOf(x); e.compose(); changed(); wake(); } }, el('span', {}, x.name), el('small', {}, [x.blend === 'multiply' && 'See-through', x.opacity < 1 && pct(x.opacity)].filter(Boolean).join(' · ')))));
  let from = l.opacity;
  const full = () => toast(`This canvas size allows ${e.limit} layers`), act = f => () => { if (f() === false) full(); wake(); };
  const b = (ic, t, f, off) => el('button', { onclick: f, disabled: !!off }, icon(ic), t);
  thumbs();
  return [el('div', { class: 'row' }, el('h2', { style: { margin: 0 } }, 'Layers'), el('button', { class: 'soft', onclick: act(() => e.addLayer(`Layer ${1 + Math.max(0, ...e.layers.map(x => +(/^Layer (\d+)$/.exec(x.name)?.[1] || 0)))}`)) }, 'Add layer')),
    ...rows,
    range('Opacity', l.opacity, 0, 1, pct, v => { l.opacity = v; e.dirty = true; wake(); }, v => { l.opacity = from; e.setOpacity(l, from, Math.round(v * 100) / 100); from = l.opacity; wake(); }),
    toggle('Let layers below show through', l.blend === 'multiply', v => { e.setBlend(l, v ? 'multiply' : 'normal'); wake(); }),
    el('div', { class: 'acts' },
      b('up', 'Move up', act(() => e.moveLayer(1)), e.active === e.layers.length - 1), b('down', 'Move down', act(() => e.moveLayer(-1)), !e.active),
      b('merge', 'Merge', act(() => e.mergeDown()), !e.active), b('copy', 'Copy', act(() => e.duplicateLayer())),
      b('name', 'Rename', () => renameLayer(l)), b('wipe', 'Clear', act(() => e.clearLayer()), !e.marked(l)), b('bin', 'Delete', act(() => e.deleteLayer()), e.layers.length < 2))];
}
async function thumbs() {
  const run = ++layRun;
  await null;
  const k = Math.min(112 / doc.w, 88 / doc.h), w = Math.max(1, Math.round(doc.w * k)), h = Math.max(1, Math.round(doc.h * k));
  for (const c of [...document.querySelectorAll('.layer canvas')]) {
    const l = engine.layers.find(x => x.id === c.dataset.id);
    if (!l) continue;
    const px = await engine.pixels(w, h, { k, only: l });
    if (run !== layRun) return;
    c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
  }
}
function morePanel() {
  const flag = (label, k, f) => toggle(label, settings[k], v => { settings[k] = v; keep(); bars(); f?.(v); });
  return [el('h2', {}, 'Settings'),
    range('Pencil pressure', settings.feel, -1, 1, v => v < -0.15 ? 'light' : v > 0.15 ? 'firm' : 'normal', v => { settings.feel = v; keep(); }),
    flag('Draw with a finger', 'finger'), flag('Hold-to-erase button', 'hold', v => { $('hold').hidden = !v; }), flag('Left-handed layout', 'left', () => fit()),
    flag('Draw ahead of the tip', 'predict'), flag('Show drawing speed', 'speed', () => { gaps = []; $('readout').textContent = ''; bars(); }),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: help }, 'Gestures and shortcuts')];
}
function help() {
  const li = (a, b) => el('li', {}, el('b', {}, a), ' ' + b);
  dialog(el('h2', {}, isPad ? 'Getting around' : 'Gestures and shortcuts'), el('ul', {},
    li('Two-finger tap', 'to undo, three-finger tap to redo.'), li('Two fingers', 'to move, zoom and turn the paper.'),
    li('Lean the Pencil over', 'to shade with the side of the lead.'), li('Tap the pencil again', 'for more pencils and their texture.'),
    li('Watercolour', 'stays wet, so colours keep mixing. Tap Dry before you paint a new layer of colour over it.'),
    li('Hold the round button', 'while you draw to erase.'),
    !isPad && li('Keys:', 'B pencil, W watercolour, D dry the paint, E eraser, I pick colour, [ and ] size, Space drag to move, 0 to fit, Ctrl+Z undo, Ctrl+Y redo. Scroll to zoom, Shift+scroll to turn.')),
    el('div', { class: 'end' }, el('button', { class: 'main', onclick: closeDialog }, 'Draw')));
}

/* ---------- names, export ---------- */
function ask(title, value, ok) {
  const f = el('input', { type: 'text', value, maxLength: 80, 'aria-label': title, onkeydown: e => { if (e.key === 'Enter') go(); } });
  const go = () => { const v = f.value.trim(); if (v) { closeDialog(); ok(v); } };
  dialog(el('h2', {}, title), f, el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: go }, 'Rename')));
  f.focus(); f.select();
}
const rename = d => ask('Rename drawing', d.name, async v => { if (doc && d.id === doc.id) { doc.name = v; changed(); } else { await store.patch(d.id, { name: v }); gallery(); } });
const renameLayer = l => ask('Rename layer', l.name, v => { l.name = v; changed(); });
const fileName = n => n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim() || 'Sketch';

function exportDoc() {
  show(null);
  let fmt = 'png', paper = true, run = 0, file = null;
  const note = el('p', { style: { color: 'var(--dim)', marginTop: '12px' } }), go = el('button', { class: 'main', disabled: true }, 'Preparing…'), opt = el('div');
  const make = async () => {
    const me = ++run;
    file = null; go.disabled = true; go.textContent = 'Preparing…';
    opt.replaceChildren(...(fmt === 'png' ? [toggle('Include the paper', paper, v => { paper = v; make(); })] : []));
    note.textContent = { png: 'Best quality. Leave out the paper for a see-through background.', jpeg: 'Smaller file, good for sending.', artapp: 'Keeps every layer, so you can open it in ArtApp on another device or keep it as a backup.' }[fmt];
    try {
      let b;
      if (fmt === 'artapp') { await saveNow(true); if (failed) throw new Error('Not saved yet'); b = await store.backup(doc.id); }
      else b = await toBlob(await engine.pixels(doc.w, doc.h, { clear: fmt === 'png' && !paper, n: 1 }), doc.w, doc.h, 'image/' + fmt, 0.95);
      if (me !== run) return;
      file = new File([b], `${fileName(doc.name)}.${fmt === 'jpeg' ? 'jpg' : fmt}`, { type: b.type });
      go.disabled = false; go.textContent = isPad ? 'Save or share' : 'Save file';
    } catch (e) { if (me === run) { note.textContent = 'That did not work. ' + (e.message || ''); go.textContent = 'Save file'; } }
  };
  go.onclick = async () => {
    if (!file) return;
    if (isPad && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); closeDialog(); } catch (e) { if (e.name !== 'AbortError') download(file); } }
    else { download(file); closeDialog(); }
  };
  dialog(el('h2', {}, 'Save or share a copy'), seg([['png', 'PNG'], ['jpeg', 'JPEG'], ['artapp', 'ArtApp file']], fmt, v => { fmt = v; make(); }), opt, note,
    isPad && el('p', { style: { color: 'var(--dim)' } }, 'Choose Save to Files to put it in Google Drive or OneDrive, if you have their apps.'),
    el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), go));
  make();
}
function download(f) { const u = URL.createObjectURL(f), a = el('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }

/* ---------- gallery ---------- */
let urls = [];
const SIZES = [['iPad screen', 2732, 2048], ['iPad screen, upright', 2048, 2732], ['Square', 2400, 2400], ['A4, upright', 2480, 3508], ['A4, wide', 3508, 2480], ['Small and quick', 1600, 1200]];
const MAXPX = 12.6e6;
async function gallery(bin = false) {
  const g = $('gallery'), all = await store.list(), now = Date.now();
  if (doc) return;
  for (const d of all) if (d.deleted && now - d.deleted > 30 * 864e5) await store.remove(d.id);
  const inBin = all.filter(d => d.deleted && now - d.deleted <= 30 * 864e5), docs = (bin ? inBin : all.filter(d => !d.deleted)).sort((a, b) => b.modified - a.modified);
  urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
  const when = t => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const card = d => {
    const im = el('img', { alt: '' });
    if (d.thumb) { const u = URL.createObjectURL(new Blob([d.thumb], { type: 'image/jpeg' })); urls.push(u); im.src = u; }
    else { im.style.background = css(d.paper?.color || [1, 1, 1]); im.style.aspectRatio = `${d.w}/${d.h}`; im.style.height = '190px'; }
    return el('div', { class: 'card' }, el('button', { class: 'pic', 'aria-label': `${bin ? 'Put back' : 'Open'} ${d.name}`, onclick: () => bin ? back(d) : openDoc(d.id) }, im),
      el('div', { class: 'cap' }, el('div', {}, el('b', {}, d.name), el('small', {}, when(d.modified))), bin ? el('button', { class: 'soft', style: { padding: '0 14px' }, onclick: () => back(d) }, 'Put back') : el('button', { 'aria-label': `More for ${d.name}`, onclick: () => menu(d) }, icon('more'))));
  };
  const back = async d => { await store.patch(d.id, { deleted: 0 }); gallery(inBin.length > 1); };
  const [w, h] = settings.size;
  g.replaceChildren(
    el('header', {}, el('h1', {}, bin ? 'Recently deleted' : 'Drawings'),
      bin ? el('button', { class: 'soft', onclick: () => gallery() }, 'All drawings') : [inBin.length > 0 && el('button', { onclick: () => gallery(true) }, 'Recently deleted'), el('button', { onclick: importFile }, 'Open a file'), el('button', { class: 'soft', onclick: pickSize }, 'Choose size'), el('button', { class: 'main', onclick: () => newDoc(w, h) }, 'New drawing')].filter(Boolean)),
    ...(isPad && !standalone ? [el('p', { class: 'note' }, 'Add ArtApp to your Home Screen before you draw anything you want to keep: tap Share, then Add to Home Screen. Drawings made here in Safari do not move across by themselves.')] : []),
    bin ? el('p', { class: 'note' }, 'Drawings here are removed for good 30 days after you delete them.') : '',
    docs.length ? el('div', { class: 'grid' }, docs.map(card)) : el('div', { class: 'empty' }, bin ? 'Nothing here.' : [el('b', {}, 'A blank page is waiting'), `New drawing opens a ${w} × ${h} page straight away. Everything you draw saves by itself on this device.`]));
  g.hidden = false;
  updateReady();
}
function menu(d) {
  const o = (t, f) => el('button', { onclick: async () => { closeDialog(); try { await f(); } catch (e) { console.error(e); toast('That did not work. ' + (e.message || '')); } } }, t);
  dialog(el('h2', {}, d.name), el('div', { class: 'opts' }, o('Rename', () => rename(d)), o('Make a copy', async () => { await store.duplicate(d.id); await gallery(); }),
    o('Delete', async () => { await store.patch(d.id, { deleted: Date.now(), open: false }); await gallery(); toast('Deleted', { action: 'Undo', run: async () => { await store.patch(d.id, { deleted: 0 }); gallery(); } }); })), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel')));
}
function pickSize() {
  const w = el('input', { type: 'number', inputMode: 'numeric', value: settings.size[0], min: 64, max: 4096 }), h = el('input', { type: 'number', inputMode: 'numeric', value: settings.size[1], min: 64, max: 4096 }), bad = el('p', { style: { color: 'var(--focus)' } });
  const go = (a, b) => {
    if (!(a >= 64 && b >= 64 && a <= 4096 && b <= 4096)) { bad.textContent = 'Each side needs to be between 64 and 4096.'; return; }
    if (a * b > MAXPX) { bad.textContent = 'That is too big for now. Try 3508 × 3508 or smaller.'; return; }
    closeDialog(); newDoc(a, b);
  };
  dialog(el('h2', {}, 'New drawing'), el('div', { class: 'opts' }, SIZES.map(([n, a, b]) => el('button', { onclick: () => go(a, b) }, n, el('small', {}, `${a} × ${b}`)))),
    el('div', { class: 'two' }, el('label', {}, 'Width', w), el('label', {}, 'Height', h)), bad,
    el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: () => go(Math.round(+w.value), Math.round(+h.value)) }, 'Use this size')));
}
function importFile() {
  const f = el('input', { type: 'file', onchange: async () => { if (!f.files[0]) return; try { await store.restore(f.files[0]); await gallery(); toast('Drawing added'); } catch (e) { toast(e.message, {}); } } });
  f.click();
}

/* ---------- keyboard ---------- */
addEventListener('keydown', e => {
  if (!doc || $('dlg').open || e.target.closest?.('input')) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (k === ' ') { app.keys.space = true; if (e.target === document.body || e.target === cv) e.preventDefault(); return; }
  if (k === 'alt') { app.keys.alt = true; e.preventDefault(); return; }
  if (input.stroke) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? app.redo() : app.undo(); }
  else if (mod && k === 'y') { e.preventDefault(); app.redo(); }
  else if (mod && k === 's') { e.preventDefault(); exportDoc(); }
  else if (mod && k === '0') { e.preventDefault(); fit(); }
  else if (mod) return;
  else if (k === 'b') setTool('pencil'); else if (k === 'w') setTool('water'); else if (k === 'd') { engine.dry(); wake(); } else if (k === 'e') setTool('eraser'); else if (k === 'i') setTool('picker'); else if (k === '0') fit();
  else if (k === '[' || k === ']') { const b = brush(); b.size = Math.min(b.max, Math.max(b.min, Math.round(b.size * (k === ']' ? 1.15 : 1 / 1.15) * 10) / 10)); keepBrush(b); bars(); }
  else if (k === 'escape') show(null);
});
addEventListener('keyup', e => { if (e.key === ' ') app.keys.space = false; if (e.key === 'Alt') app.keys.alt = false; });
addEventListener('blur', () => { app.keys = {}; });

/* ---------- updates, start-up and recovery ---------- */
let waiting = null;
function updateReady() { if (waiting && !doc) { waiting.postMessage('update'); waiting = null; } }
async function offline() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller;
  let done = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !doc && !done) { done = true; location.reload(); } });
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    const seen = w => w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; updateReady(); } });
    if (reg.waiting && had) { waiting = reg.waiting; updateReady(); }
    seen(reg.installing); reg.addEventListener('updatefound', () => seen(reg.installing));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  } catch (e) { console.warn('offline copy', e); }
}
const WHY = { 'no-webgpu': isPad ? 'It needs iPadOS 26 or later. Check Settings, General, Software Update.' : 'It needs an up-to-date Edge or Chrome.', 'no-adapter': 'The graphics chip is not available to this page. Close other tabs and try again.' };
function fail(e) { console.error(e); $('why').textContent = WHY[e.code] || 'Something went wrong while starting: ' + e.message; $('bad').hidden = false; }
$('again').onclick = () => location.reload();

async function startEngine() { engine = await Engine.create(cv); engine.onchange = changed; engine.onlost = recover; }
let recovering = false;
async function recover() { // iPadOS can take the graphics chip away from an app in the background
  if (recovering) return;
  recovering = true;
  input.stroke = null; document.body.classList.remove('busy');
  try {
    if (document.hidden) await new Promise(r => document.addEventListener('visibilitychange', r, { once: true }));
    const id = doc?.id;
    show(null); closeDialog();
    await startEngine();
    if (id) { opening = false; await openDoc(id, true); }
  } catch (e) { fail(e); } finally { recovering = false; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && doc) { if (input.stroke) input.finish(false); saveNow(true); } else { viewDirty = true; wake(); } });
addEventListener('pagehide', () => { if (doc) saveNow(); });

const input = new Input(cv, app);
build();
(async () => {
  try {
    resize();
    await startEngine();
    addEventListener('resize', resize);
    navigator.storage?.persist?.().catch(() => {});
    const crashed = localStorage.getItem('artapp-opening'), id = (await store.list()).filter(d => d.open && !d.deleted).sort((a, b) => b.modified - a.modified)[0]?.id;
    localStorage.removeItem('artapp-opening');
    if (id && crashed !== id) await openDoc(id); else await gallery();
    offline();
  } catch (e) { fail(e); }
})();
if (location.hash === '#test') window.artapp = { app, get engine() { return engine; }, get doc() { return doc; }, get view() { return view; }, input, store, saveNow, settings, setTool, wake, find: id => find(id), openDoc, closeDoc, newDoc, TILE };
