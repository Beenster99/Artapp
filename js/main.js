import * as adj from './adjust.js';
import { Engine, TILE, maxLayers } from './engine.js';
import { PENCILS, CHARCOALS, INKS, EFFECTS, ERASERS, WATERS, OILS, SMUDGES, VECTORS } from './brushes.js';
import * as own from './mine.js';
import { sample, put } from './preview.js';
import { editorPanel, tipDialog, importBrushes } from './editor.js';
import { Input, View } from './input.js';
import * as store from './store.js';
import { warm, finishWarm } from './textures.js';
import { MODES } from './modes.js';
import * as sw from './swatches.js';
import { Edit } from './edit.js';
import { Objects } from './objects.js';
import * as fonts from './fonts.js';
import { Guides } from './guides.js';
import * as files from './files.js';
import { Recorder, lapseDialog } from './lapse.js';
import { hold as holdStill, stopSwing, swinging } from './swing.js';
import { cloud, sync, hold, job, missing, extOf, within, forget, fetchOther, beforeBackup, cleanName } from './cloud.js';
import { cloudDialog } from './cloudui.js';
import { shortcuts, penCheck, openQuick, closeQuick, quickOpen, cutOut, arrivals } from './desk.js';
import { RELEASE, RELEASED } from './version.js';
import { $, el, ib, icon, toast, hideToast, dialog, closeDialog, range, toggle, seg, vslider, css, hex, unhex, wheel } from './ui.js';

/* ---------- settings kept on this device ---------- */
const KEY = 'artapp-settings';
const settings = { left: false, finger: true, penKnown: false, predict: true, feel: 0, swing: true, swingHow: 'zoom', speed: false, lapse: true, lapseOut: null, tips: false, tool: 'pencil', pencil: 'pencil', onePencil: false, graded: false, eraser: 'soft', water: 'round', oil: 'filbert', smudge: 'finger', vector: 'vround', vmode: 'brush', shelf: 'pencils', packs: '', moreBrush: false, selfDry: false, color: [0.13, 0.13, 0.145], saved: [], recent: [], brushes: {}, sel: 'lasso', tol: 0.12, fillAll: true, keepShape: true, size: [2732, 2048], paper: null, layout: 'auto', dock: { color: true, layers: true }, wheel: 'zoom', mouseVaries: true, side: false, snapShape: true, many: null, pickMany: false, palettes: [], palette: '' };
try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {} };
const MADE = [...PENCILS, ...CHARCOALS, ...INKS, ...EFFECTS, ...WATERS, ...OILS, ...ERASERS, ...SMUDGES, ...VECTORS], BUILTIN = MADE.map(b => ({ ...b, ...settings.brushes[b.id] }));
// Version 28 brought one pencil for every tone. Anyone on a graded one is moved to it once; the graded ones, and any changes to them, stay in the panel.
if (!settings.onePencil) { settings.onePencil = true; if (PENCILS.find(b => b.id === settings.pencil)?.graded) settings.pencil = 'pencil'; keep(); }
const all = kind => [...BUILTIN, ...own.mine].filter(b => b.kind === kind), find = id => BUILTIN.find(b => b.id === id) || own.mine.find(b => b.id === id);
const chosen = kind => { const b = find(settings[kind]); return b?.kind === kind ? b : all(kind)[0]; };
// What can be changed about a brush. Only what differs from the original is kept, so "back to the original" is always possible.
const KEEP = ['size', 'opacity', 'grainOn', 'grain', 'grainScale', 'grainMap', 'grainName', 'paperOn', 'smoothing', 'water', 'gran', 'edge', 'turn', 'flow', 'soft', 'pSize', 'pFlow', 'side', 'gap', 'round', 'angle', 'follow', 'tip', 'aspect', 'scatter', 'count', 'jSize', 'jAngle', 'jFlow', 'jFlip', 'press', 'thin', 'mix', 'thick', 'dry', 'reload', 'shape', 'taper', 'speed', 'rough'];
const original = b => b.own ? b.first || b : MADE.find(x => x.id === b.id), differs = (b, k) => k === 'aspect' ? false : k === 'tip' ? (b.tip || '') !== (original(b).tip || '') : b[k] !== original(b)[k];
const brushChanged = b => KEEP.some(k => k !== 'size' && k !== 'opacity' && k !== 'grainName' && differs(b, k));
const keepBrush = b => { if (b.own) return own.save(b); const d = Object.fromEntries(KEEP.filter(k => b[k] !== original(b)[k]).map(k => [k, b[k] ?? null])); if (Object.keys(d).length) settings.brushes[b.id] = d; else delete settings.brushes[b.id]; keep(); };
const resetBrush = b => { const o = original(b); for (const k of KEEP) if (o[k] === undefined) delete b[k]; else b[k] = o[k]; keepBrush(b); };
const SWATCHES = ['#212125', '#5b5b60', '#9a9a9c', '#ffffff', '#7a4a2b', '#b5714a', '#e3b48e', '#8c2f2b', '#cf4a3a', '#e98a3c', '#f0c443', '#7f9a45', '#3f6b4b', '#2f7f86', '#3a6ea5', '#2c3f73', '#6a4c93', '#a7578f', '#d98fa6', '#c9b79c', '#40352e'];
const PAPERS = { off: 'Smooth', fine: 'Hot press', medium: 'Cold press', rough: 'Rough' };
const PAPER_COLORS = ['#ffffff', '#f7f4ec', '#efe6d2', '#d9c3a0', '#b9b5ad', '#6f7378', '#2b2c30'];
const newPaper = () => ({ on: true, type: 'fine', amount: 0.92, scale: 1, show: true, color: unhex('#f7f4ec'), ...settings.paper });
const pct = v => Math.round(v * 100) + '%';
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const isPad = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/* ---------- state ---------- */
settings.vmode = 'brush';
const cv = $('c'), ui = $('ui');
let box = { left: 0, top: 0, width: innerWidth, height: innerHeight };
let engine, doc = null, view = new View(), tool = ['select', 'fill'].includes(settings.tool) ? 'pencil' : settings.tool, last = 'pencil', panel = null, held = false, desk = false, docked = false, fitted = false, viewDirty = false, opening = false;
const kindOf = t => ['eraser', 'water', 'oil', 'smudge', 'vector'].includes(t) ? t : 'pencil';
const brush = () => chosen(held ? 'eraser' : kindOf(tool === 'picker' && last !== 'eraser' ? last : tool));

const app = {
  settings, keys: {}, flipped: false,
  get desk() { return desk; }, get docId() { return doc?.id; }, get side() { return desk && settings.side && brush().kind === 'pencil'; },
  flip(on) { if (app.flipped === on) return; app.flipped = on; held = on; bars(); }, get erasing() { return held && !edit.moving; }, // the eraser end of a pen
  quick, closeQuick() { if (!quickOpen()) return false; closeQuick(); return true; },
  setSize(v, say) { const b = brush(); v = Math.min(b.max, Math.max(b.min, v)); b.size = v < 10 ? Math.round(v * 10) / 10 : Math.round(v); keepBrush(b); bars(); if (app.at) app.ring(...app.at); brushMoved(); if (say) sizeSay(b); },
  get engine() { return engine; }, get view() { return view; }, get dpr() { return cv.width / Math.max(1, box.width); }, get box() { return box; }, measure: () => { stopSwing(); resize(); }, swung: () => isPad && facing() !== faced,
  ready: () => !!doc && !opening && !engine.dead && engine.docId === doc.id && !$('dlg').open,
  brush, tool: () => tool, color: () => settings.color, many: () => settings.many && sw.colorsOf(settings.many),
  // Tools that move paint about need paint, so a vector layer has to become an ordinary one first.
  askPaint(what, then) {
    dialog(el('h2', {}, 'Turn this layer into paint?'), el('p', {}, `To ${what}, the lines, shapes and text on “${engine.layer.name.slice(0, 28)}” have to become ordinary paint. It looks the same, but they can no longer be picked up and changed one by one. Undo brings them back.`),
      el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: () => { closeDialog(); engine.toPaint(); wake(); then?.(); } }, 'Turn into paint')));
  },
  vector(mode) { if (tool !== 'vector') setTool('vector'); if (settings.vmode !== mode) app.objects.setMode(mode); },
  newLayerSay: () => toast(engine.layer.vec ? 'Vector lines, shapes and text go on their own layer, so a new one was added' : 'Paint goes on an ordinary layer, so a new one was added'),
  takeColor(h) { settings.color = unhex(h); settings.many = null; keep(); bars(); },
  canDraw(any) {
    objects.finish(true);
    const l = engine.layer, onMask = engine.onMask && l.mask; app.told = null;
    if (l.group && !onMask && !engine.children(l).length) { toast('This group is empty. Add a layer to it first.'); return false; }
    if (l.group && !onMask && !edit.starting) { toast('Choose a layer inside this group to draw on', { action: 'Show layers', run: () => openPanel('layers') }); return false; }
    if (l.adjust && !onMask) { toast(l.mask ? 'This layer only changes colours. Draw on its mask to choose where.' : 'This layer only changes colours, so there is nothing to draw on. A mask lets you choose where it works.', { action: l.mask ? 'Use the mask' : 'Add a mask', run: () => { if (l.mask) engine.onMask = true; else if (engine.addMask() === false) return app.full(); changed(); wake(); } }); return false; }
    if (onMask && ['water', 'oil', 'vector'].includes(tool) && !held) { toast('Use a pencil or the eraser on a mask', { action: 'Back to the layer', run: () => { engine.onMask = false; changed(); } }); return false; }
    if (tool === 'smudge' && !held && !onMask && !engine.marked(l)) { toast('There is nothing on this layer to smudge', { action: 'Show layers', run: () => openPanel('layers') }); return false; }
    if (tool === 'oil' && !held && brush().clean && !engine.marked(l)) { toast('There is no paint on this layer to blend', { action: 'Show layers', run: () => openPanel('layers') }); return false; }
    if (l.vec && !onMask && !held && !edit.starting && (tool === 'smudge' || (['water', 'oil'].includes(tool) && (brush().clean || brush().lift)))) { app.askPaint(tool === 'smudge' ? 'smudge it' : 'blend it'); return false; }
    if (!any && !onMask && !held && !edit.starting && ['pencil', 'water', 'oil', 'vector'].includes(tool) && !!l.vec !== (tool === 'vector')) { if (!engine.vecFits(tool === 'vector')) { app.full(); return false; } if (engine.shown(l) && !engine.blankLayer(l)) app.told = true; }
    if (engine.shown(l)) return true;
    toast('This layer is hidden', { action: 'Show it', run: () => { for (let x = l; x; x = engine.byId(x.parent)) { x.visible = true; if (!x.opacity) x.opacity = 1; } engine.compose(); changed(); wake(); } });
    return false;
  },
  penSeen() { if (!settings.penKnown) { settings.penKnown = true; settings.finger = false; keep(); if (panel === 'more') show('more', true); } },
  focusCanvas() { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); if (panel && !desk) show(null); }, // on a PC the panel stays, so you can try a brush while changing it
  drawing(on) { document.body.classList.toggle('busy', on); if (on) { if (tool !== 'eraser' && tool !== 'smudge' && !held && !brush().clean) useColor(); clearTimeout(dryT); hideToast(); } else { speedReport(); drySoon(); sprung(); if (app.told) { app.told = null; app.newLayerSay(); } } },
  ring(x, y) {
    const r = $('ring');
    if (x != null) { app.at = [x, y]; if (desk && edit.moving && !edit.warping) cv.style.cursor = { turn: 'grab', move: 'move' }[edit.hit(x, y).kind] || 'pointer'; else if (desk && !input.stroke && guides.hit(x, y, { pointerType: 'mouse' })) { cv.style.cursor = 'grab'; r.style.opacity = 0; return; } else if (cv.style.cursor) cv.style.cursor = ''; }
    if (x == null || !doc || (edit.takes && !edit.warping) || guides.adjusting || tool === 'picker') { r.style.opacity = 0; return; }
    const d = Math.max(5, (edit.warping ? edit.bendy.size : brush().size) * view.s / app.dpr);
    r.style.width = r.style.height = d + 'px'; r.style.transform = `translate(${x - d / 2}px,${y - d / 2}px)`; r.style.opacity = 0.7;
  },
  open: () => !!doc && !opening, keep: () => keep(), closePanel: () => show(null), bars: () => bars(), used: () => useColor(), changed: () => changed(),
  full: () => toast(`This canvas size allows ${engine.limit} layers and masks`),
  settle: () => saveNow(), // everything on disk before a layer is picked up
  moved(zoomed) { fitted = false; viewDirty = true; if (desk) viewSay(); edit?.draw(); guides?.place(); wake(); if (zoomed) { clearTimeout(app.zt); $('zoom').textContent = pct(view.s); $('zoom').hidden = false; app.zt = setTimeout(() => { $('zoom').hidden = true; }, 900); } },
  undo() { objects.finish(true); if (edit.warping) return edit.warpUndo(-1); if (edit.moving) return edit.finish(false); if (engine.undoStack.length) engine.undo(); else toast('Nothing to undo'); wake(); },
  redo() { objects.finish(true); if (edit.warping) return edit.warpUndo(1); if (edit.moving) return; if (engine.redoStack.length) engine.redo(); else toast('Nothing to redo'); wake(); },
  async pick(cx, cy, end) {
    const L = $('loupe'), [x, y] = view.toDoc(cx * app.dpr, cy * app.dpr);
    if (x < 0 || y < 0 || x >= doc.w || y >= doc.h) { if (end) { L.hidden = true; if (tool === 'picker') setTool(last); } return; }
    if (app.picking && !end) return;
    const nothing = l => { L.hidden = true; if (end) toast(`There is nothing on “${l.name}” there`); }; // the picker stays, to try somewhere else
    app.picking = true;
    try {
      if (tool === 'picker' && settings.pickMany) { // a square about the size of a fingertip on the screen
        const a = Math.max(4, Math.min(doc.w, doc.h, 56 * app.dpr / view.s)), from = edit.pickLayer, px = await engine.pixels(16, 16, { origin: [x - a / 2, y - a / 2], k: 16 / a, ...(from && { only: from, clear: true }) });
        if (from && !sw.fillGaps(px)) return nothing(from);
        const s = sw.fromPixels(px);
        L.hidden = end; L.style.left = cx + 'px'; L.style.top = Math.max(60, cy - 80) + 'px'; L.style.background = sw.background(s);
        if (end) { if (sw.spread(s) < 0.06) { setColor(sw.mean(s)); toast('That is all one colour. Pick where colours meet to get several.'); } else setMany(s); if (tool === 'picker') setTool(last); }
        return;
      }
      const from = edit.pickLayer, c = await engine.pick(x, y, from);
      if (!c) return nothing(from);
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
  if (edit.tick(now)) wake();
  if (input.stroke || moving) { prev = now; wake(); if (moving && !input.stroke && settings.speed && gaps.length % 60 === 0) speedReport(); } else prev = 0;
  if (engine.dirty || engine.part || viewDirty) { const moved = viewDirty; viewDirty = false; engine.render(view, [0.232, 0.232, 0.248], moved); }
  if (input.stroke) film.tick(now, gap > 22);
}
function speedReport() {
  if (!settings.speed) return;
  if (gaps.length > 40) {
    const s = [...gaps].sort((a, b) => a - b), f = i => Math.round(1000 / s[Math.floor(s.length * i)]);
    $('readout').textContent = `${f(0.5)} frames a second, slowest ${f(0.95)} · ${standalone ? 'Home Screen app' : 'browser tab'}`;
  }
  if (gaps.length > 1500) gaps = gaps.slice(-700);
}
// The on-screen keyboard can leave the page pushed up after it closes, which would put marks away from the Pencil.
function aimCheck() { // shows whether the iPad reports the Pencil where it really is
  show(null);
  const pts = [], tip = el('p', {}, 'Touch the middle of the cross with the Pencil, three times.'), cross = el('i'), pad = el('div', { id: 'aim' }, tip, cross, el('button', { onclick: () => pad.remove() }, 'Close'));
  pad.addEventListener('touchstart', e => { if (e.target.tagName !== 'BUTTON') e.preventDefault(); }, { passive: false });
  pad.addEventListener('pointerdown', e => {
    if (e.target.tagName === 'BUTTON' || pts.length > 2 || (e.pointerType === 'touch' && settings.penKnown)) return;
    const r = cross.getBoundingClientRect(); pts.push([e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]);
    pad.append(el('b', { style: { left: e.clientX + 'px', top: e.clientY + 'px' } }));
    if (pts.length < 3) return;
    const mid = i => pts.map(p => p[i]).sort((a, b) => a - b)[1], x = Math.round(mid(0)), y = Math.round(mid(1)), v = visualViewport || {}, probe = el('div', { style: { position: 'fixed', boxSizing: 'content-box', height: '100lvh', paddingTop: 'env(safe-area-inset-top)' } });
    document.body.append(probe); const c = getComputedStyle(probe), safe = c.paddingTop, tall = c.height; probe.remove();
    const say = `Pencil position: ${Math.abs(x)} ${x < 0 ? 'left' : 'right'}, ${Math.abs(y)} ${y < 0 ? 'above' : 'below'}. Page ${innerWidth} × ${innerHeight}, canvas ${Math.round(box.width)} × ${Math.round(box.height)} at ${Math.round(box.left)}, ${Math.round(box.top)}, screen ${screen.width} × ${screen.height}, full ${tall}, top ${safe}, moved ${Math.round(scrollY)} / ${Math.round(v.offsetTop || 0)}, zoom ${v.scale || 1}, ${standalone ? 'Home Screen' : 'browser'}`;
    tip.textContent = say;
    pad.append(el('button', { style: { right: '110px' }, onclick: async () => { try { await navigator.clipboard.writeText(say); toast('Copied'); } catch { toast('Take a screenshot instead'); } } }, 'Copy'));
  });
  document.body.append(pad);
}
function settle() { if (isPad && !document.activeElement?.closest?.('input,textarea,select') && (scrollY || scrollX || document.documentElement.scrollTop || visualViewport?.offsetTop)) scrollTo(0, 0); if (!input.stroke) resize(); }
// Which way up the iPad is held: 0 upright, 90 turned to the left, 270 to the right. iPadOS turns the page to suit, so the drawing
// is turned back by as much and keeps its place on the glass, like paper under your hand. Only the toolbars move.
const facing = () => (((window.orientation ?? screen.orientation?.angle ?? 0) % 360) + 360) % 360;
let faced = facing(), hub = null;
// The middle of the glass, in canvas pixels. Not quite the middle of the canvas if Safari's bars or a short page leave a strip out.
function middle() {
  const c = [cv.width / 2, cv.height / 2], long = Math.max(screen.width, screen.height), short = Math.min(screen.width, screen.height), [W, H] = box.width > box.height ? [long, short] : [short, long], gap = H - box.height;
  if (!isPad || Math.abs(box.width - W) > 2 || gap < (standalone ? -60 : 0) || gap > 160) return c; // sharing the screen with another app
  return [c[0], (H / 2 - (standalone ? box.top : gap)) * cv.height / box.height];
}
// The turn and the page's new shape can arrive apart, in either order, so whichever comes first waits for the other.
let half = null;
function steady(by, was) {
  const now = performance.now(), flat = b => b.width > b.height, flipped = flat(was) !== flat(box);
  if (half && now - half.t > 500) half = null;
  if (!by && !flipped) return;
  const h = { t: half?.t ?? now, by: by || half?.by, from: flipped ? was : half?.from }, whole = by && Math.abs(Math.sin(by)) < 0.5; half = null;
  if (whole) h.from = was; else if (!h.by || !h.from) { half = h; return; }
  if (doc && isPad) holdStill([cv, edit.svg, guides.svg], h.from, box, h.by, settings.swingHow, now - h.t);
}
function resize() {
  const d = Math.min(3, devicePixelRatio || 1), r = swinging() ? new DOMRect(cv.offsetLeft, cv.offsetTop, cv.offsetWidth, cv.offsetHeight) : cv.getBoundingClientRect(), was = box;
  if (r.width < 2 || r.height < 2) return;
  box = r;
  const w = Math.round(r.width * d), h = Math.round(r.height * d);
  const now = facing(), by = isPad && settings.swing && (doc || opening) ? (faced - now) * Math.PI / 180 : 0;
  if (by) { input.swing(); guides.stop(); }
  faced = now;
  if (w === cv.width && h === cv.height && !by) return;
  const refit = desk && fitted, from = hub || middle();
  const max = engine?.dev.limits.maxTextureDimension2D || 8192;
  cv.width = Math.min(max, w); cv.height = Math.min(max, h);
  hub = middle();
  view.spin(by, from, hub); if (guides.before) guides.before.spin(by, from, hub);
  if (doc) { if (by) app.moved(); viewDirty = true; guides.place(); wake(); }
  steady(by, was);
  if (!isPad) layout();
  if (doc && refit) fit();
}
function fit() {
  const d = app.dpr, m = 14 * d, side = (desk ? 70 : 82) * d, far = docked ? 312 * d : m;
  view.fit(doc.w, doc.h, cv.width, cv.height, { t: (desk ? 62 : 70) * d, b: m, l: settings.left ? far : side, r: settings.left ? side : far }); app.moved(true); fitted = true;
}

/* ---------- saving ---------- */
let saveT, saveBy = 0, faults = 0, saving = null, again = false, wantThumb = false, onDisk = new Set(), failed = false;
const newName = () => 'Sketch ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function changed() { if (doc && !opening) film.note(); bars(); edit?.sync(); if (panel === 'layers' || (docked && settings.dock.layers)) layersSoon(); saveSoon(); }
// Saved in the first short pause, or after a few seconds of drawing without one.
function saveSoon() { const now = performance.now(); saveBy ||= now + 4000; clearTimeout(saveT); saveT = setTimeout(saveNow, Math.max(0, Math.min(500, saveBy - now))); }
function saveNow(thumb = false) {
  if (!doc) return Promise.resolve();
  clearTimeout(saveT); saveBy = 0;
  if (engine.moving || engine.sketching) { saveT = setTimeout(saveNow, 500); return Promise.resolve(); } // half-moved pixels are not the drawing
  wantThumb ||= thumb;
  if (saving) { again = true; return saving; }
  saving = (async () => { do { again = false; await saveOnce(); } while (again); })().finally(() => { saving = null; });
  return saving;
}
const sorted = (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v;
const HIGH = '~h';
async function saveOnce() {
  const e = engine, d = doc, want = [];
  if (!d || e.dead || e.docId !== d.id) return; // an engine that has not finished reading this drawing must never be written over it
  const layers = [...e.layers], sheets = [...layers.filter(l => !l.bare), ...layers.map(l => l.mask).filter(Boolean)];
  for (const l of sheets) if (!onDisk.has(l.id)) for (const t of l.used) l.dirty.add(t); // back after an undo: its paint was taken off the device
  if (e.wet?.own && !onDisk.has(e.wet.own.id)) for (const t of e.wet.used) e.wet.dirty.add(t);
  const tall = []; // how thick the oil paint is, kept beside the layer it belongs to
  for (const l of sheets) { for (const tile of l.dirty) { want.push({ layer: l, tile }); if (l.high) tall.push({ layer: l, tile }); } l.dirty.clear(); }
  const w = e.wet?.own ? { ...e.wet.own } : null, wetTiles = w ? [...e.wet.dirty] : [];
  if (w) e.wet.dirty.clear();
  const ids = [...sheets.map(l => l.id), ...sheets.filter(l => l.high).map(l => l.id + HIGH), ...(w ? [w.id] : [])], gone = [...onDisk].filter(i => !ids.includes(i));
  const plan = layers.map(({ id, name, opacity, visible, blend, group, open, parent, clip, lock, offFilm, mask, adjust, high, vec }) => ({ id, name, opacity, visible, blend, ...(group && { group, open }), ...(parent && { parent }), ...(clip && { clip }), ...(lock && { lock }), ...(offFilm && { offFilm }), ...(mask && { mask: { id: mask.id } }), ...(adjust && { adjust }), ...(high && { oil: true }), ...(vec && { vec }) })), bare = ({ vec, ...l }) => l, sameVec = plan.every((l, i) => d.layers[i]?.vec === l.vec); // the objects never change in place, so there is no need to read through them
  const aids = guides.drag ? guides.drag.from : guides.save(), blankGuides = d => guides.fresh(d.w, d.h);
  const sameLook = JSON.stringify([d.layers.map(l => ({ blend: 'normal', ...bare(l) })), { ...newPaper(), ...d.paper }, d.guides || blankGuides(d)].map(x => JSON.stringify(x, sorted))) === JSON.stringify([plan.map(bare), e.paper, aids].map(x => JSON.stringify(x, sorted)));
  Object.assign(d, { layers: plan, wet: w && { id: w.id, layer: w.layer.id }, active: e.active, open: !closing, paper: { ...e.paper }, guides: aids, modified: want.length || wetTiles.length || gone.length || !sameLook || !sameVec ? Date.now() : d.modified });
  const wantT = wantThumb || !d.thumb;
  wantThumb = false;
  try {
    const [[raw, bad1], [rawHigh, bad2], [rawWet, bad3], thumb] = await Promise.all([e.careful(() => want.length ? e.readTiles(want) : []), e.careful(() => e.readHigh(tall)), e.careful(() => wetTiles.length ? e.wet.read(wetTiles) : []), wantT ? makeThumb(e, d).catch(x => { console.warn('small picture', x); }) : null]);
    if (thumb) d.thumb = thumb;
    // Empty paint after a fault may not be empty at all. Try again, and if the fault stays, leave what is on the device as it was.
    const fault = bad1 || bad2 || bad3, doubt = !!fault && [raw, rawHigh, rawWet].some(x => x.some(v => !v));
    if (doubt && ++faults < 3) throw fault;
    if (!doubt) faults = 0;
    const tiles = await Promise.all(want.map(async ({ layer, tile }, i) => ({ layer: layer.id, tile, data: raw[i] && await store.pack(raw[i]) })));
    tiles.push(...await Promise.all(tall.map(async ({ layer, tile }, i) => ({ layer: layer.id + HIGH, tile, data: rawHigh[i] && await store.pack(rawHigh[i]) }))));
    tiles.push(...await Promise.all(wetTiles.map(async (tile, i) => ({ layer: w.id, tile, data: rawWet[i] && await store.pack(rawWet[i]) }))));
    await store.save({ ...d }, doubt ? tiles.filter(t => t.data) : tiles, gone);
    onDisk = new Set(ids);
    if (failed) { failed = false; toast('Saved'); }
    cloudSoon();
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
  return files.tag(b, type);
}
async function makeThumb(e, d) {
  const k = Math.min(480 / d.w, 400 / d.h), w = Math.round(d.w * k), h = Math.round(d.h * k);
  return (await toBlob(await e.pixels(w, h, { k }), w, h, 'image/jpeg', 0.85)).arrayBuffer();
}

/* ---------- opening and closing ---------- */
let unlock = null, closing = false;
// Held while a drawing is open. If it is taken, that may only be for a moment, while a newer copy from the cloud is put in place.
async function lock(id) {
  if (!navigator.locks) return true;
  const take = o => new Promise(ok => { navigator.locks.request('artapp-' + id, o, l => { ok(!!l); return l ? new Promise(r => { unlock = r; }) : null; }).catch(() => ok(false)); });
  return await take({ ifAvailable: true }) || take({ signal: AbortSignal.timeout(5000) });
}
const free = () => { unlock?.(); unlock = null; };

async function openDoc(id, reopening = false) {
  if (opening) return;
  opening = true;
  const slow = setTimeout(() => toast('Opening…', { keep: true }), 250);
  try {
    if (!reopening && !await lock(id)) { clearTimeout(slow); toast('This drawing is open in another window'); return; }
    const d = await store.get(id);
    if (!d) throw new Error('This drawing could not be found.');
    localStorage.setItem('artapp-opening', id);
    d.paper = { ...newPaper(), ...d.paper };
    const fits = engine.careful(() => engine.open(d)).then(([, fault]) => fault?.memory ? fault : null, e => e); // looked at below, so that reading can start straight away
    const by = Object.fromEntries(engine.layers.flatMap(l => [l, l.mask]).filter(l => l && !l.bare).map(l => [l.id, l]));
    const tall = Object.fromEntries(d.layers.filter(l => l.oil && by[l.id]).map(l => [l.id + HIGH, by[l.id]])); for (const l of Object.values(tall)) engine.raise(l);
    let lost = 0;
    const wl = d.wet && by[d.wet.layer], wet = wl && engine.ensureWet();
    if (wet) wet.own = { layer: wl, id: d.wet.id };
    await store.eachTile(id, async (l, tile, packed) => { const isWet = wet && l === d.wet.id; if (!by[l] && !isWet && !tall[l]) return; try { if (tall[l]) { engine.writeHigh(tall[l], tile, new Uint8Array(await store.unpack(packed))); return; } if (isWet) { wet.write(tile, new Uint8Array(await store.unpack(packed))); return; } engine.writeTile(by[l], tile, new Uint8Array(await store.unpack(packed))); } catch { lost++; } });
    if (wet) { wet.adopt(); wet.show(); }
    const unfit = await fits; if (unfit) { engine.close(); throw unfit.memory ? new Error('This drawing needs more memory than this device has free. Close other apps, then try again.') : unfit; }
    d.layers = d.layers.map(l => l.vec ? { ...l, vec: engine.byId(l.id)?.vec } : l); for (const l of engine.layers) for (const it of l.vec || []) if (it.t === 'text') fonts.ready(it).catch(() => {}); // so it is quick to change
    engine.compose();
    doc = d; guides.load(d.guides, d.w, d.h); onDisk = new Set([...Object.keys(by), ...Object.keys(tall), ...(d.wet ? [d.wet.id] : [])]);
    engine.docId = id; localStorage.removeItem('artapp-opening');
    if (!d.open) { d.open = true; await store.patch(id, { open: true }); } // so a force-closed app comes back to this drawing
    $('gallery').hidden = true; ui.hidden = false;
    doc = d; opening = false; updateReady(); if (!isPad) layout(); bars(); edit.sync(); drawDock();
    if (!reopening) { view = new View(); fit(); }
    engine.dirty = true; wake(); if (settings.lapse) film.begin(engine, d);
    clearTimeout(slow); hideToast();
    if (lost) toast(`${lost} small areas of this drawing could not be read`, { keep: true });
    if (!settings.tips) { settings.tips = true; keep(); help(); }
    return true;
  } catch (err) {
    clearTimeout(slow); if (reopening) { console.warn('open again', err); return false; }
    free(); console.error('open', err);
    toast(err.message || 'This drawing could not be opened');
    if (!doc) await gallery();
  } finally { opening = false; }
}
async function newDoc(w, h, { base = newName(), layers, paper = newPaper() } = {}) {
  if (!layers) { settings.size = [w, h]; keep(); }
  const names = new Set((await store.list()).map(d => d.name));
  let name = base;
  for (let i = 2; names.has(name); i++) name = `${base} (${i})`;
  const d = { id: store.newId(), name, w, h, created: Date.now(), modified: Date.now(), paper, layers: layers || [{ id: 'a1', name: 'Layer 1', opacity: 1, visible: true }], active: layers ? Math.max(0, layers.findLastIndex(l => !l.group && !l.adjust)) : 0 };
  await store.save(d);
  await openDoc(d.id);
}
async function closeDoc() {
  if (!doc || opening || engine.docId !== doc.id) return;
  show(null); clearTimeout(dryT); input.drop(false); edit.finish(true); guides.adjust(false);
  held = false; opening = closing = true; let said = false; const slow = setTimeout(() => { said = true; toast('Saving…', { keep: true }); }, 400);
  try {
    engine.wet?.rest();
    await saveNow(true);
    if (failed || engine.dead) { toast('This drawing is not saved yet, so it stays open', { keep: true }); return; }
    await film.end();
    if (cloud.on && !cloud.byHand) await finished(doc);
    doc = null; engine.close(); guides.close(); free(); if (said && $('toast').textContent === 'Saving…') hideToast();
  } finally { clearTimeout(slow); opening = closing = false; }
  ui.hidden = true; edit.sync();
  await gallery();
  sync();
}

/* ---------- toolbars ---------- */
let sizeS, darkS, waterS, edgeS, loadS, mixS, edgeR, smoothS, smoothR;
const edgeSay = v => v < 0.005 ? 'soft' : pct(v);
function build() {
  $('topA').append(ib('home', 'home', 'All drawings', closeDoc), el('button', { id: 'name', onclick: () => rename(doc) }), el('button', { id: 'dry', hidden: true, title: 'Dry the paint on this layer', onclick: () => { engine.dry(); wake(); } }, icon('water'), 'Dry'), el('button', { id: 'update', hidden: true, title: 'An update is ready', onclick: askUpdate }, 'Update'));
  $('topB').append(
    ib('undo', 'undo', 'Undo', () => app.undo()), ib('redo', 'redo', 'Redo', () => app.redo()),
    ib('fit', 'fit', 'Fit to screen', fit), ib('paper', 'paper', 'Paper', () => show('paper')), ib('guide', 'guides', 'Guides: rulers, shapes, symmetry and grids', () => show('guides')), ib('layers', 'layers', 'Layers', () => show('layers')),
    ib('cloud', 'cloud', 'Cloud folder', cloudPanel), ib('share', 'share', 'Save or share a copy', exportDoc), ib('more', 'more', 'Settings', () => show('more')),
    ib('clean', 'clean', 'Hide the tools', () => { show(null); const on = document.body.classList.toggle('clean'); $('clean').replaceChildren(icon(on ? 'eye' : 'clean')); $('clean').title = on ? 'Show the tools' : 'Hide the tools'; $('clean').setAttribute('aria-label', $('clean').title); guides.place(); }));
  sizeS = vslider('Size', { get: () => brush().size, set: v => { const b = brush(); b.size = v < 10 ? Math.round(v * 10) / 10 : Math.round(v); keepBrush(b); brushMoved(); }, min: () => brush().min, max: () => brush().max, curve: 2.4, show: v => v < 10 ? v.toFixed(1) : String(Math.round(v)) });
  darkS = vslider('Strength', { get: () => brush().opacity, set: v => { const b = brush(); b.opacity = Math.round(v * 100) / 100; keepBrush(b); brushMoved(); }, min: () => 0.05, max: () => 1, show: pct });
  waterS = vslider('Water', { get: () => brush().water ?? 0, set: v => { const b = brush(); b.water = Math.round(v * 100) / 100; keepBrush(b); brushMoved(); }, min: () => 0.1, max: () => 1, show: pct });
  edgeS = vslider('Edge', { get: () => brush().edge ?? 0, set: v => { const b = brush(); b.edge = Math.round(v * 100) / 100; keepBrush(b); brushMoved(); if (panel === 'brush') { if (edgeR) { edgeR.querySelector('input').value = b.edge; edgeR.querySelector('output').textContent = edgeSay(b.edge); } } }, min: () => 0, max: () => 1, show: edgeSay });
  smoothS = vslider('Smoothing', { get: () => brush().smoothing ?? 0, set: v => { const b = brush(); b.smoothing = Math.round(v * 100) / 100; keepBrush(b); brushMoved(); if (panel === 'brush' && smoothR) { smoothR.querySelector('input').value = b.smoothing; smoothR.querySelector('output').textContent = pct(b.smoothing); } }, min: () => 0, max: () => 1, show: v => v < 0.005 ? 'off' : pct(v) });
  smoothS.classList.add('long');
  const oilS = (label, k, min) => vslider(label, { get: () => brush()[k] ?? 0, set: v => { const b = brush(); b[k] = Math.round(v * 100) / 100; keepBrush(b); brushMoved(); }, min: () => min, max: () => 1, show: pct });
  loadS = oilS('Paint', 'opacity', 0.05); mixS = oilS('Mix', 'mix', 0); edgeS.classList.add('spare');
  $('tools').append(
    ib('pencil', 'pencil', 'Pencils, charcoal, ink, FX and your brushes', () => tool === 'pencil' ? show('brush') : setTool('pencil')),
    ib('water', 'water', 'Watercolour', () => tool === 'water' ? show('brush') : setTool('water')),
    ib('oil', 'oil', 'Oil paint', () => tool === 'oil' ? show('brush') : setTool('oil')),
    ib('vector', 'vector', 'Vector brushes, shapes and text', () => tool === 'vector' && settings.vmode === 'brush' ? show('brush') : tool === 'vector' ? objects.setMode('brush') : setTool('vector')),
    ib('smudge', 'smudge', 'Smudge', () => tool === 'smudge' ? show('brush') : setTool('smudge')),
    ib('eraser', 'eraser', 'Eraser', () => tool === 'eraser' ? show('brush') : setTool('eraser')),
    ib('fill', 'fill', 'Fill an area', () => setTool('fill')), ib('select', 'select', 'Select', () => setTool('select')),
    ib('picker', 'picker', 'Pick a colour from the drawing', () => setTool(tool === 'picker' ? last : 'picker')),
    el('button', { id: 'swatch', title: 'Colour', 'aria-label': 'Colour', onclick: () => show('color') }, el('span')),
    sizeS, darkS, smoothS, loadS, waterS, edgeS, mixS);
  $('zoomer').append(el('button', { title: 'Zoom out (−)', 'aria-label': 'Zoom out', onclick: () => zoomBy(1 / 1.25) }, '−'), el('button', { id: 'zoomed', title: 'Fit to screen (Ctrl+0)', onclick: fit }), el('button', { title: 'Zoom in (+)', 'aria-label': 'Zoom in', onclick: () => zoomBy(1.25) }, '+'), el('button', { id: 'turned', hidden: true, title: 'Turn the paper upright', onclick: upright }));
  document.body.append(el('div', { id: 'zoom', hidden: true, style: { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', background: 'var(--ui)', borderRadius: '10px', padding: '8px 16px', pointerEvents: 'none' } }));
}
/* ---------- PC layout ---------- */
// On a PC the colours and layers stay open beside the drawing, buttons are smaller, and the zoom has its own buttons.
const TIPS = { pencil: 'B', water: 'W', oil: 'O', vector: 'P', eraser: 'E', smudge: 'M', fill: 'G', select: 'L', picker: 'I', undo: 'Ctrl+Z', redo: 'Ctrl+Y', fit: 'Ctrl+0', guide: 'U', share: 'Ctrl+S', clean: 'F', dry: 'D' };
function layout() {
  const was = desk, wasDocked = docked;
  desk = !isPad && (settings.layout === 'desk' || (settings.layout === 'auto' && matchMedia('(any-hover:hover) and (any-pointer:fine)').matches));
  docked = desk && innerWidth >= 860 && (settings.dock.color || settings.dock.layers);
  document.body.classList.toggle('desk', desk); document.body.classList.toggle('docked', docked);
  if (was !== desk) { show(null); closeQuick(); for (const [id, k] of Object.entries(TIPS)) { const b = $(id); b.dataset.t ??= b.title; b.title = b.dataset.t + (desk ? ` (${k})` : ''); } }
  if (was !== desk || wasDocked !== docked) drawDock();
}
const canDock = name => desk && innerWidth >= 860 && name in settings.dock;
function drawDock(only) {
  $('dock').hidden = !docked;
  for (const [k, id, make] of [['color', 'dockColor', colorPanel], ['layers', 'dockLayers', layersPanel]]) {
    if (only && only !== k) continue;
    const box = $(id), on = docked && !!doc && settings.dock[k]; box.hidden = !on;
    if (on && k === 'color') box.replaceChildren(...make().flat().filter(Boolean)); else if (on) box.replaceChildren(...make()); else box.replaceChildren();
  }
}
function toggleDock(name) { const keepFit = fitted; settings.dock[name] = !settings.dock[name]; keep(); layout(); drawDock(); bars(); if (keepFit) fit(); }
function openPanel(name) { if (canDock(name)) { if (!settings.dock[name]) toggleDock(name); } else if (panel !== name) show(name); }
const layersAgain = () => { if (docked && settings.dock.layers) drawDock('layers'); else show('layers', true); };
function viewSay() { const t = Math.round(view.r * 180 / Math.PI) % 360, a = t > 180 ? t - 360 : t <= -180 ? t + 360 : t; $('zoomed').textContent = pct(view.s); $('turned').textContent = a + '°'; $('turned').hidden = !a; }
const zoomBy = k => { if (doc) input.zoomAt(k, cv.width / 2, cv.height / 2); };
function upright() { const c = [cv.width / 2, cv.height / 2], d = view.toDoc(...c); view.r = 0; view.hold(d, ...c); app.moved(true); }
let sayT;
function sizeSay(b) { const z = $('zoom'); z.textContent = `${b.name} ${b.size}`; z.hidden = false; z.classList.add('say'); clearTimeout(sayT); sayT = setTimeout(() => { z.hidden = true; z.classList.remove('say'); }, 700); }
function quick(x, y) {
  if (edit.moving) return;
  const kind = brush().kind;
  openQuick(x, y, { brushes: () => shelf(kind).slice(0, 24), brush, choose: id => { settings[kind] = id; keep(); if (tool !== kind) setTool(kind); if (kind === 'vector') app.vector('brush'); useBrush(find(id)); },
    size: v => app.setSize(v), strength: setStrength, colors: () => [...new Set([colorNow(), ...settings.recent, ...settings.saved, ...SWATCHES])].slice(0, 14), color: colorNow, look: sw.background, setColor: takeColor, undo: () => app.undo(), redo: () => app.redo(), fit });
}
function setStrength(v) { const b = brush(); b.opacity = Math.round(v * 100) / 100; keepBrush(b); bars(); brushMoved(); }

function setTool(t) { held = false; if (panel === 'editor') show(null); edit.finish(true); guides.adjust(false); if (t === 'picker') { if (tool !== 'picker') last = tool; } else { settings.tool = t; keep(); } tool = t; if (panel === 'brush') show(null); bars(); edit.sync(); guides.place(); app.ring(null); }
function bars() {
  if (!doc) return;
  const now = held ? 'eraser' : tool;
  for (const t of ['pencil', 'water', 'oil', 'vector', 'smudge', 'eraser', 'fill', 'select', 'picker']) $(t).setAttribute('aria-pressed', String(now === t));
  $('swatch').firstChild.style.background = sw.background(colorNow());
  const mv = edit.warping && engine.moving; $('undo').disabled = !(mv ? mv.past : engine.undoStack).length; $('redo').disabled = !(mv ? mv.future : engine.redoStack).length;
  $('name').textContent = doc.name;
  document.body.classList.toggle('left', settings.left);
  $('readout').hidden = !settings.speed; if (settings.speed && !$('readout').textContent) $('readout').textContent = 'Draw for a few seconds to measure speed';
  waterS.hidden = brush().kind !== 'water' || !!brush().lift;
  edgeS.hidden = waterS.hidden || !!brush().clean;
  const oil = brush().kind === 'oil', things = objects.on && !held; sizeS.hidden = things; darkS.hidden = oil || things; loadS.hidden = !oil || !!brush().clean; mixS.hidden = !oil || !!brush().clean;
  smoothS.hidden = !brush().inky || things;
  const n = [sizeS, darkS, smoothS, loadS, waterS, edgeS, mixS].filter(s => !s.hidden).length;
  $('tools').classList.toggle('three', n > 2); $('tools').classList.toggle('four', n > 3);
  $('guide').classList.toggle('lit', guides.lit);
  $('dry').hidden = !engine.wet?.own; cloudIcon();
  sizeS.draw(); darkS.draw(); smoothS.draw(); waterS.draw(); edgeS.draw(); loadS.draw(); mixS.draw();
  if (docked) dockColour?.();
  if (desk) for (const [b, k] of [['layers', 'layers'], ['swatch', 'color']]) $(b).setAttribute('aria-pressed', String(canDock(k) ? settings.dock[k] : panel === k));
}
function setColor(c) { settings.color = c; settings.many = null; keep(); bars(); objects.recolour(); }
function setMany(s) { settings.color = sw.mean(s); settings.many = s; keep(); bars(); }
const colorNow = () => settings.many || hex(settings.color), takeColor = s => sw.isMany(s) ? setMany(s) : setColor(unhex(s)); // a colour as it is written in a list
function useColor() { const c = colorNow(); if (settings.recent[0] === c) return; settings.recent = [c, ...settings.recent.filter(x => x !== c)].slice(0, 7); keep(); if (docked && settings.dock.color) drawDock('color'); }

/* ---------- panels ---------- */
const PANELS = { brush: brushPanel, editor: brushEditor, color: colorPanel, paper: paperPanel, guides: guidesPanel, layers: layersPanel, more: morePanel };
function show(name, again = false) {
  if (!again && canDock(name)) return toggleDock(name);
  closeQuick(); if (name) guides.adjust(false); if (name && name !== 'color' && !again) objects.finish(true);
  if (name === panel && !again) name = null;
  panel = name;
  const p = $('panel');
  p.hidden = !name;
  for (const b of canDock('layers') ? ['paper', 'guide', 'more'] : ['paper', 'guide', 'layers', 'more']) $(b).setAttribute('aria-pressed', String(name === (b === 'guide' ? 'guides' : b)));
  if (!name) return p.replaceChildren();
  p.className = 'sheet ' + (name === 'brush' || name === 'editor' || name === 'color' ? 'by-tools' : 'by-top');
  p.replaceChildren(...PANELS[name]().flat().filter(Boolean));
  if (desk) p.prepend(el('button', { class: 'shutp', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => show(null) }, icon('close')));
}
let sampT, sampRun = 0;
let edT;
const brushMoved = () => { if (panel === 'brush') { fresh(brush()); samplesSoon(); } else if (panel === 'editor') { clearTimeout(edT); edT = setTimeout(() => { if (panel === 'editor') show('editor', true); }, 150); } };
const samplesSoon = () => { clearTimeout(sampT); sampT = setTimeout(samples, 60); };
async function samples() {
  const run = ++sampRun, W = 420, H = 100, box = $('panel').getBoundingClientRect(), near = c => { const r = c.getBoundingClientRect(); return r.bottom > box.top - 60 && r.top < box.bottom + 60; };
  for (const c of [...document.querySelectorAll('.brush canvas')]) { // only the ones on show, so a long list stays quick
    if (run !== sampRun || !doc) return;
    const b = find(c.dataset.id); if (!b || c.dataset.done === 'yes' || !near(c)) continue;
    const px = await sample(engine, b, { W, H, color: settings.color, round: find('round') });
    if (run !== sampRun) return;
    put(c, px, W, H); c.dataset.done = 'yes';
  }
}
// The brushes shown together: pencils, charcoal, ink, effects, or your own.
const packsOf = kind => [...new Set(own.mine.filter(b => b.kind === kind).map(b => b.pack || ''))];
const gradedOut = () => settings.graded || !!find(settings.pencil)?.graded; // 4H to 8B are folded away until they are wanted
function shelf(kind) {
  if (kind !== 'pencil') return all(kind);
  if (settings.shelf !== 'mine') return BUILTIN.filter(b => b.shelf === settings.shelf && (!b.graded || gradedOut()));
  const list = own.mine.filter(b => b.kind === kind), p = settings.packs;
  return p !== '' && list.some(b => (b.pack || '-') === p) ? list.filter(b => (b.pack || '-') === p) : list;
}
const warmTip = b => setTimeout(() => { if (b.tip && !engine.dead && own.isReady(b)) engine.tipOf(b, b.kind === 'smudge'); }, 50); // so the first stroke does not wait for the tip to be made
function useBrush(b) {
  settings[b.kind] = b.id; if (b.kind === 'pencil') { const s = b.own ? 'mine' : b.shelf; if (settings.shelf !== s) settings.shelf = s; if (b.own && settings.packs && settings.packs !== (b.pack || '-')) settings.packs = ''; }
  keep(); own.ready(b); warmTip(b); bars(); if (panel === 'brush') show('brush', true);
}
function brushPanel() {
  const kind = kindOf(tool), wet = kind === 'water', oil = kind === 'oil', vec = kind === 'vector', b = chosen(kind), P = $('panel'), at = panel === 'brush' ? P.scrollTop : 0, packs = packsOf(kind);
  const set = (k, v) => { b[k] = v; keepBrush(b); fresh(b); samplesSoon(); };
  samplesSoon(); requestAnimationFrame(() => { P.scrollTop = at; }); P.onscroll = () => { brushMoved(); };
  const list = shelf(kind), row = x => el('button', { class: 'brush' + (kind === 'eraser' ? ' wide' : wet || oil || vec || kind === 'smudge' || settings.shelf !== 'pencils' ? ' mid' : ''), title: x.own ? x.name : x.note, 'aria-pressed': String(x === b), onclick: () => useBrush(x) }, el('span', { class: brushChanged(x) && !x.own ? 'edited' : '' }, x.name), el('canvas', { width: 420, height: 100, 'data-id': x.id }));
  return [el('h2', {}, { pencil: 'Drawing', water: 'Watercolour', oil: 'Oil paint', vector: 'Vector brushes', eraser: 'Erasers', smudge: 'Smudge' }[kind]),
    kind === 'pencil' && seg([['pencils', 'Pencils'], ['charcoal', 'Charcoal'], ['inks', 'Ink'], ['fx', 'FX'], ['mine', 'Mine']], settings.shelf, v => { settings.shelf = v; keep(); P.scrollTop = 0; const l = shelf(kind); if (l.length && !l.includes(chosen(kind))) useBrush(l[0]); else show('brush', true); }),
    kind === 'pencil' && settings.shelf === 'mine' && packs.length > 1 && el('select', { class: 'packs', 'aria-label': 'Which of my brushes', onchange: e => { settings.packs = e.target.value; keep(); P.scrollTop = 0; show('brush', true); } }, el('option', { value: '' }, 'All my brushes'), packs.map(p => el('option', { value: p || '-', selected: (p || '-') === settings.packs }, p || 'Made here'))),
    ...list.filter(x => !x.graded).map(row),
    kind === 'pencil' && settings.shelf === 'pencils' && el('button', { class: 'soft', id: 'graded', 'aria-expanded': String(gradedOut()), style: { width: '100%', margin: '6px 0' }, onclick: () => { const out = !gradedOut(); settings.graded = out; if (!out && b.graded) useBrush(find('pencil')); else { keep(); show('brush', true); } } }, gradedOut() ? 'Hide pencils by hardness' : 'Pencils by hardness, 4H to 8B'),
    ...list.filter(x => x.graded).map(row),
    kind === 'pencil' && !list.length && el('p', { class: 'hint' }, 'Brushes you make or import appear here. Tap New brush to start one.'),
    el('div', { class: 'pairs' }, el('button', { class: 'soft', id: 'editBrush', onclick: () => show('editor') }, `Edit ${b.name}`), el('button', { class: 'soft', id: 'newBrush', onclick: newBrush }, 'New brush')),
    wet && !b.clean && !b.lift && [el('h3', {}, 'Paint'), edgeR = range('Edge', b.edge, 0, 1, edgeSay, v => { set('edge', Math.round(v * 100) / 100); edgeS.draw(); }), range('Granulation', b.gran, 0, 1, pct, v => set('gran', v))],
    oil && el('h3', {}, 'Paint'), oil && range('Thickness', b.thick, 0, 1, pct, v => set('thick', v)),
    oil && !b.clean && [toggle('Fresh paint for every stroke', b.reload !== false, v => { set('reload', v); show('brush', true); }), b.reload === false && el('p', { class: 'hint' }, 'The brush keeps the colours it picks up. Choosing a colour cleans it.'), range('Runs out', b.dry, 0, 1, v => v < 0.005 ? 'never' : pct(v), v => set('dry', v))],
    wet && toggle('Dry by itself after 12 seconds', settings.selfDry, v => { settings.selfDry = v; keep(); drySoon(); }),
    wet && !!b.shape && toggle('Tip turns with the stroke', b.turn, v => set('turn', v)),
    vec && el('p', { class: 'hint' }, 'Clean lines that can be moved, resized and recoloured later with Pick. They carry no brush or paper texture.'),
    ...(vec ? [] : [el('h3', {}, `Texture for ${b.name}`),
    desk && kind === 'pencil' && toggle('Side of the lead, for a mouse (S)', settings.side, v => { settings.side = v; keep(); }),
    toggle('Brush texture', b.grainOn, v => { set('grainOn', v); show('brush', true); }),
    b.grainOn && range('Amount', b.grain, 0.05, 1, pct, v => set('grain', v)),
    b.grainOn && range(oil ? 'Bristle size' : 'Grain size', b.grainScale, 0.2, 4, pct, v => set('grainScale', v)),
    !wet && b.paperOn === false ? toggle('Feels the paper', false, () => { set('paperOn', true); show('brush', true); }) : toggle('Paper texture', engine.paper.on, v => { setPaper({ on: v }); fresh(); samplesSoon(); })]),
    el('h3', {}, 'Line'),
    smoothR = range('Smoothing', b.smoothing, 0, 1, pct, v => { set('smoothing', v); smoothS.draw(); }),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: () => { resetBrush(b); own.ready(b); bars(); show('brush', true); } }, `Reset ${b.name}`),
    BUILTIN.some(brushChanged) && el('button', { class: 'soft', id: 'resetAll', style: { width: '100%', marginTop: '6px' }, onclick: () => dialog(el('h2', {}, 'Reset the built-in brushes?'), el('p', {}, 'Every brush that came with ArtApp goes back to how it started. Your own brushes and your drawings stay as they are.'), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: () => { closeDialog(); for (const x of BUILTIN) resetBrush(x); bars(); if (panel) show(panel, true); toast('Built-in brushes are back to normal'); } }, 'Reset them'))) }, 'Reset all built-in brushes')];
}
const fresh = b => { for (const c of document.querySelectorAll('.brush canvas')) if (!b || c.dataset.id === b.id) c.dataset.done = ''; }; // this picture is out of date
function brushEditor() {
  const b = brush(), P = $('panel'), at = panel === 'editor' ? P.scrollTop : 0, again = () => { if (panel === 'editor') show('editor', true); }; own.ready(b);
  requestAnimationFrame(() => { P.scrollTop = at; }); P.onscroll = null;
  return editorPanel({ b, engine, color: () => settings.color, round: find('round'), feel: settings.feel, more: settings.moreBrush, setMore: v => { settings.moreBrush = v; keep(); },
    set: (k, v) => { if (v === undefined) delete b[k]; else b[k] = v; keepBrush(b); if (k === 'edge') edgeS.draw(); if (k === 'smoothing') smoothS.draw(); }, changed: () => brushChanged(b), again, back: () => show('brush'), paper: v => setPaper({ on: v }), openPaper: () => show('paper'),
    reset: () => { resetBrush(b); own.ready(b).then(() => { bars(); again(); }); },
    saveAs: async () => { const c = await own.add({ ...b, name: b.own ? b.name + ' copy' : 'My ' + b.name, pack: '' }); if (!b.own) resetBrush(b); useBrush(c); show('editor', true); toast(`Saved as ${c.name}`); },
    rename: v => { if (v) { b.name = v; keepBrush(b); } else again(); },
    share: async () => giveFile(await own.toFile([b], cleanName(b.name))),
    remove: async () => { const back = await own.remove(b); settings[b.kind] = all(b.kind)[0].id; keep(); bars(); show('brush'); toast(`${b.name} deleted`, { action: 'Undo', run: async () => { await back(); useBrush(b); } }); },
    use: async kind => { if (kind === b.kind) return; const was = b.kind; b.kind = kind; b.first && (b.first.kind = kind); b.paperOn = true; if (settings[was] === b.id) settings[was] = all(was)[0].id; keepBrush(b); useBrush(b); setTool(kind); show('editor'); toast({ pencil: 'It draws now', smudge: 'It smudges now. Find it under Smudge.', eraser: 'It erases now. Find it under Eraser.' }[kind]); },
    choosePicture: ok => choose('image/*,.tif,.tiff', async f => { try { ok(files.toPixels(await files.readPicture(f), 1024, 1024)); } catch (e) { toast(e.message || 'That picture could not be opened'); } }) });
}
async function giveFile(f) { if (isPad && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } } download(f); return true; } // false: they changed their mind
function newBrush() {
  const b = brush(), o = (t, small, f) => el('button', { onclick: () => { closeDialog(); f(); } }, el('span', {}, t, el('small', { class: 'under' }, small))), art = !['water', 'oil', 'vector'].includes(b.kind), theirs = own.mine.length;
  dialog(el('h2', {}, 'New brush'), el('div', { class: 'opts' },
    o(`Start from ${b.name}`, 'A copy you can change freely', async () => { const c = await own.add({ ...b, name: 'My ' + b.name.replace(/^My /, ''), pack: '' }); useBrush(c); show('editor', true); }),
    art && o(engine.sel ? 'From the selected artwork' : 'From this layer', engine.sel ? 'What is selected becomes the brush tip' : 'What is on the layer becomes the brush tip. Select a part first to use only that.', fromArt),
    art && o('From a picture', 'A photo or scan becomes the brush tip', () => choose('image/*,.tif,.tiff', async f => { try { makeFrom(files.toPixels(await files.readPicture(f), 2048, 2048), f.name.replace(/\.[^.]+$/, '')); } catch (e) { toast(e.message || 'That picture could not be opened'); } })),
    o('Import brushes', 'Photoshop .abr files, or brushes saved from ArtApp', () => choose('', takeBrushes)),
    theirs > 0 && o('Save all my brushes to a file', `${theirs} ${theirs === 1 ? 'brush' : 'brushes'}, to keep or to move to another device`, async () => giveFile(await own.toFile(own.mine, 'My brushes')))), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel')));
}
async function fromArt() {
  const l = engine.layer; if (l.bare) return toast('Choose a layer to make the brush from');
  const cut = await cutOut(engine); if (!cut) return toast(engine.sel ? 'There is nothing in the selection on this layer' : 'There is nothing on this layer yet');
  makeFrom(files.toPixels(await createImageBitmap(cut), 2048, 2048), 'My brush');
}
function makeFrom(im, name) {
  tipDialog(im, async ({ tip, name, line }) => {
    const kind = ['water', 'oil', 'vector'].includes(brush().kind) ? 'pencil' : brush().kind, size = Math.round(Math.min(line ? 60 : 160, Math.max(tip.w, tip.h)));
    const c = await own.add({ kind, name, size, max: 1000, gap: line ? 0.08 : 1.1, flow: line ? 0.35 : 1, pSize: line ? 0.5 : 0, pFlow: line ? 1 : 0, grainOn: false, paperOn: true, smoothing: 0.12 }, { tip });
    if (tool !== kind) setTool(kind); useBrush(c); show('editor', true);
  }, { name: name.slice(0, 40) });
}
const takeBrushes = f => importBrushes(f, added => { if (!added.length) return; const b = added[0]; settings.packs = b.pack || '-'; useBrush(b); if (!doc) return; if (tool !== b.kind) setTool(b.kind); show('brush', panel === 'brush'); });
const isBrushes = f => /\.(abr|artbrushes)$/i.test(f.name);
let dockColour = null;
function colorPanel() {
  const chip = el('span'), field = el('input', { type: 'text', 'aria-label': 'Colour code', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, onchange: () => { const c = unhex(field.value); if (c) set(c); else field.value = hex(settings.color); }, onkeydown: e => { if (e.key === 'Enter') field.blur(); } });
  const sync = () => { chip.style.background = sw.background(colorNow()); field.value = settings.many ? 'Several colours' : hex(settings.color); several(); };
  let own = colorNow();
  dockColour = () => { const c = colorNow(); if (c !== own) { own = c; w.show(settings.color); sync(); } }; // picked somewhere else
  const w = wheel(settings.color, c => { own = hex(c); setColor(c); sync(); }), set = c => { own = hex(c); setColor(c); w.show(c); sync(); }, take = s => { own = s; takeColor(s); w.show(settings.color); sync(); };
  const grid = list => el('div', { class: 'sws' }, list.map(h => el('button', { 'aria-label': sw.isMany(h) ? 'Several colours' : h, onclick: () => take(h) }, el('span', { style: { background: sw.background(h) } }))));
  // With several colours, sliders shift them all together. The wheel goes back to one colour.
  const many = el('div', { class: 'many' }); let base = null, made = null, by = [0, 0, 0];
  const several = () => {
    many.hidden = !settings.many; if (!settings.many) { base = made = null; many.replaceChildren(); return; } if (settings.many === made) return;
    base = made = settings.many; by = [0, 0, 0];
    const slide = (t, i) => range(t, 0, -1, 1, v => (v > 0.005 ? '+' : v < -0.005 ? '−' : '') + Math.round(Math.abs(v) * 100), v => { by[i] = v; made = own = sw.shift(base, ...by); setMany(made); sync(); });
    many.replaceChildren(slide('Hue', 0), slide('Strength', 1), slide('Lightness', 2), el('p', { class: 'hint' }, 'You are painting with several colours. Use the wheel for one colour again.'));
  };
  const mine = el('div');
  const drawMine = () => mine.replaceChildren(...(settings.saved.length ? [el('h3', {}, 'My colours'), grid(settings.saved)] : []));
  const add = el('button', { class: 'soft', onclick: () => { const h = colorNow(); settings.saved = [h, ...settings.saved.filter(x => x !== h)].slice(0, 28); keep(); drawMine(); } }, 'Keep');
  const pal = el('div'), drawPal = () => {
    const p = settings.palettes.find(p => p.id === settings.palette); pal.className = 'pal' + (p ? '' : ' std');
    pal.replaceChildren(el('div', { class: 'row' }, el('select', { 'aria-label': 'Palette', onchange: e => { settings.palette = e.target.value; keep(); drawPal(); } }, el('option', { value: '' }, 'ArtApp swatches'), settings.palettes.map(q => el('option', { value: q.id, selected: q === p }, q.name))), p && el('button', { class: 'soft', 'aria-label': `Change ${p.name}`, title: 'Rename or delete', onclick: () => paletteMenu(p, drawPal) }, '…'), el('button', { class: 'soft', id: 'newPalette', title: 'New palette', onclick: () => newPalette(drawPal) }, 'New')), grid(p ? p.colors : SWATCHES));
  };
  sync(); drawMine(); drawPal();
  return [w, el('div', { class: 'hex' }, chip, field, add), many, settings.recent.length > 1 && [el('h3', {}, 'Recent'), grid(settings.recent)], mine, pal];
}
// Past 60, the oldest one that was made by itself goes first, so palettes made by hand are the last to go.
function addPalette(p) {
  const all = [p, ...settings.palettes]; while (all.length > 60) { const i = all.findLastIndex(q => q.auto); all.splice(i > 0 ? i : all.length - 1, 1); }
  settings.palettes = all; settings.palette = p.id; keep(); if (docked && settings.dock.color) drawDock('color'); else if (panel === 'color') show('color', true);
}
// Every picture brought in gets its palette by itself. The same picture again only brings its palette back to the front.
function photoPalette(im, name) {
  const px = files.toPixels(im, 480, 360).data, colors = sw.palette(px, 28); if (colors.length < 2) return false;
  const old = sw.palette(px, 14).join(), had = settings.palettes.find(p => p.auto && (p.auto === colors.join() || p.auto === old)); // it used to be 14 colours: such a palette gets the rest
  if (had) { had.colors = colors; had.auto = colors.join(); settings.palettes = settings.palettes.filter(p => p !== had); addPalette(had); return true; }
  addPalette({ id: store.newId(), name: name.slice(0, 40), colors, auto: colors.join() }); return true;
}
function newPalette(done) {
  const make = (im, name) => sw.paletteDialog(im, name, ({ name, colors }) => { const p = { id: store.newId(), name, colors }; addPalette(p); toast(`${name} is with your colours`); });
  const o = (t, small, f) => el('button', { onclick: async () => { closeDialog(); try { await f(); } catch (e) { toast(e.message || 'That picture could not be opened'); } } }, el('span', {}, t, el('small', { class: 'under' }, small)));
  dialog(el('h2', {}, 'New palette'), el('div', { class: 'opts' }, o('From a picture', 'The main colours of a photo or painting', () => choose('image/*,.tif,.tiff', async f => { try { make(files.toPixels(await files.readPicture(f), 480, 360), cleanName(f.name.replace(/\.[^.]+$/, ''))); } catch (e) { toast(e.message || 'That picture could not be opened'); } })),
    o('From this drawing', 'The colours you have used here', async () => { const k = Math.min(1, 480 / doc.w, 360 / doc.h), w = Math.max(1, Math.round(doc.w * k)), h = Math.max(1, Math.round(doc.h * k)); make({ width: w, height: h, data: await engine.pixels(w, h, { k }) }, doc.name); }),
    settings.saved.some(c => !sw.isMany(c)) && o('From My colours', 'Keeps a copy of them under a name', () => { const p = { id: store.newId(), name: 'My colours', colors: [...settings.saved] }; addPalette(p); done(); })), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel')));
}
function paletteMenu(p, done) {
  const o = (t, f) => el('button', { onclick: () => { closeDialog(); f(); } }, t);
  dialog(el('h2', {}, p.name), el('div', { class: 'opts' }, o('Add my current colour', () => { const c = colorNow(); if (!p.colors.includes(c)) p.colors.push(c); delete p.auto; keep(); done(); }), o('Rename', () => ask('Rename palette', p.name, v => { p.name = v; delete p.auto; keep(); done(); })),
    o('Delete', () => { const was = settings.palettes; settings.palettes = was.filter(x => x !== p); settings.palette = ''; keep(); done(); toast(`${p.name} deleted`, { action: 'Undo', run: () => { settings.palettes = was; settings.palette = p.id; keep(); done(); } }); })), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel')));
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
function guidesPanel() { const p = $('panel'), at = panel === 'guides' ? p.scrollTop : 0; requestAnimationFrame(() => { p.scrollTop = at; }); return guides.panel(() => show('guides', true)); }
app.photoGrid = () => choose('image/*,.tif,.tiff', async f => { // a photo on a new layer, with a grid that matches it
  try {
    toast('Looking for straight lines…', { keep: true });
    const im = files.toPixels(await files.readPicture(f), doc.w, doc.h), x = Math.round((doc.w - im.width) / 2), y = Math.round((doc.h - im.height) / 2);
    if (!engine.addImage(cleanName(f.name.replace(/\.[^.]+$/, '')), im, x, y)) return app.full();
    if (engine.sel) engine.setSel(null);
    photoPalette(im, cleanName(f.name.replace(/\.[^.]+$/, '')));
    wake(); const sm = files.toPixels(im, 800, 800);
    guides.found(await guides.fromPixels(sm.data, sm.width, sm.height, im.width / sm.width, x, y));
  } catch (e) { toast(e.message || 'That picture could not be opened'); }
});
function guidesOnOff() { if (!guides.any) return toast('No guides are set up yet', { action: 'Set up', run: () => { if (panel !== 'guides') show('guides'); } }); guides.adjust(false); guides.g.on = !guides.g.on; guides.changed(); bars(); toast(guides.g.on ? 'Guides on' : 'Guides off'); if (panel === 'guides') show('guides', true); }
let layT, layRun = 0;
const layersSoon = () => { clearTimeout(layT); layT = setTimeout(() => { if (docked && settings.dock.layers) { if (input.stroke || $('dock').querySelector('.lift')) layersSoon(); else drawDock('layers'); } else if (panel === 'layers') show('layers', true); }, desk ? 300 : 120); };
const BLENDS = [['', ['normal']], ['Darker', ['darken', 'multiply', 'color burn', 'linear burn', 'darker color']], ['Lighter', ['lighten', 'screen', 'color dodge', 'linear dodge', 'lighter color']], ['Contrast', ['overlay', 'soft light', 'hard light', 'vivid light', 'linear light', 'pin light', 'hard mix']], ['Difference', ['difference', 'exclusion', 'subtract', 'divide']], ['Colour', ['hue', 'saturation', 'color', 'luminosity']]];
const said = m => ({ 'pass through': 'Pass through', multiply: 'Multiply (see-through)', color: 'Colour', 'darker color': 'Darker colour', 'lighter color': 'Lighter colour', 'color burn': 'Colour burn', 'color dodge': 'Colour dodge' })[m] || m[0].toUpperCase() + m.slice(1);
let scrollKeep = 0;
function layersPanel() {
  const e = engine, l = e.layer, onMask = e.onMask && !!l.mask, hiddenBy = x => { for (let p = e.byId(x.parent); p; p = e.byId(p.parent)) if (!p.open) return true; return false; };
  const pick = (x, mask = false) => { e.active = e.layers.indexOf(x); e.onMask = mask; e.compose(); changed(); wake(); };
  const rows = [...e.layers].reverse().filter(x => !hiddenBy(x)).map(x => el('div', { class: 'layer' + (x.clip ? ' clipped' : ''), 'data-row': x.id, 'aria-current': String(x === l), style: { marginLeft: Math.min(4, e.depth(x)) * 16 + 'px' } },
    el('button', { class: 'eye', 'aria-label': (x.visible ? 'Hide ' : 'Show ') + x.name, 'aria-pressed': String(x.visible), onclick: () => { x.visible = !x.visible; e.compose(); changed(); wake(); } }, icon(x.visible ? 'eye' : 'shut')),
    x.group ? el('button', { class: 'fold', 'aria-label': (x.open ? 'Close ' : 'Open ') + x.name, onclick: () => { x.open = !x.open; changed(); layersAgain(); } }, icon(x.open ? 'open' : 'shutg'), icon('group')) : x.adjust ? el('button', { class: 'fold adj', 'aria-label': x.name, onclick: () => pick(x) }, icon(x.adjust.kind)) : el('canvas', { width: 112, height: 88, 'data-id': x.id, class: x === l && !onMask ? 'at' : '', onclick: () => pick(x) }),
    x.mask && el('canvas', { width: 112, height: 88, 'data-mask': x.id, class: 'mask' + (x === l && onMask ? ' at' : ''), title: 'Mask', onclick: () => pick(x, true) }),
    el('button', { class: 'pickl', onclick: () => { if (x === l && !onMask) return renameLayer(x); pick(x); } }, el('span', {}, x.name), el('small', {}, [x.vec && 'Vector', x.blend !== 'normal' && x.blend !== 'pass through' && said(x.blend).replace(/ \(.*/, ''), x.opacity < 1 && pct(x.opacity), x.lock && 'Paint Inside', x.offFilm && 'Secret'].filter(Boolean).join(' · '))),
    el('button', { class: 'grip', 'aria-label': 'Drag to move ' + x.name, onpointerdown: ev => dragLayer(ev, x) }, icon('grip'))));
  let from = l.opacity;
  const act = f => () => { if (f() === false) app.full(); wake(); };
  const b = (ic, t, f, off) => el('button', { onclick: f, disabled: !!off, title: t }, icon(ic), el('span', {}, t)), flag = (label, k) => toggle(label, !!l[k], v => { e.setProp(l, k, v); wake(); });
  const kin = e.children(l.parent ? e.byId(l.parent) : null), low = kin[kin.indexOf(l) - 1];
  thumbs(); requestAnimationFrame(() => { const r = $('rows'); if (r) r.scrollTop = scrollKeep; });
  return [el('div', { class: 'row' }, el('h2', { style: { margin: 0 } }, 'Layers'), el('button', { class: 'soft', onclick: act(() => e.addLayer(`Layer ${1 + Math.max(0, ...e.layers.map(x => +(/^Layer (\d+)$/.exec(x.name)?.[1] || 0)))}`)) }, 'Add layer')),
    el('div', { id: 'rows', onscroll: ev => { scrollKeep = ev.target.scrollTop; } }, rows),
    range('Opacity', l.opacity, 0, 1, pct, v => { l.opacity = v; if (!e.plain) e.compose(); e.dirty = true; wake(); }, v => { l.opacity = from; e.setOpacity(l, from, Math.round(v * 100) / 100); from = l.opacity; wake(); }),
    el('label', { class: 'row' }, el('span', {}, 'Blend'), el('select', { 'aria-label': 'Blend', onchange: ev => { e.setBlend(l, ev.target.value); wake(); } }, ...[...(l.group ? [['', ['pass through']]] : []), ...BLENDS].map(([g, list]) => { const o = list.map(k => el('option', { value: k, selected: k === l.blend }, said(k))); return g ? el('optgroup', { label: g }, o) : o; }).flat())),
    (l.clip || e.canClip(l)) && flag('Clip to the layer below', 'clip'), !l.bare && !l.vec && flag('Paint Inside', 'lock'), flag('Secret (not in videos)', 'offFilm'), l.adjust && adjustPanel(l),
    el('div', { class: 'acts' },
      b('up', 'Move up', act(() => e.moveLayer(1)), !e.steps(1)), b('down', 'Move down', act(() => e.moveLayer(-1)), !e.steps(-1)),
      b('merge', l.group ? 'Merge group' : 'Merge down', act(() => { if (e.mergeDown() === false) toast('There is no layer to merge into'); }), !l.group && (!low || low.bare)), b('copy', 'Copy', act(() => e.duplicateLayer())),
      l.group ? b('group', 'Ungroup', act(() => e.ungroup())) : b('group', 'Group', act(() => e.groupLayer())), b('move', 'Resize', () => edit.begin()), b('bend', 'Liquify', () => edit.liquify(), l.bare && !onMask), l.vec && !onMask && b('pencil', 'Turn into paint', () => { engine.toPaint(); wake(); toast('This layer is ordinary paint now', { action: 'Undo', run: () => app.undo() }); }), b('bright', 'Adjust colour', chooseAdjust), b('picture', 'Add picture', addPicture), b('name', 'Rename', () => renameLayer(l)),
      ...(l.mask ? [b('mask', onMask ? 'Edit layer' : 'Edit mask', () => pick(l, !onMask)), b('bin', 'Remove mask', act(() => e.removeMask())), !l.bare && b('merge', 'Apply mask', act(() => { e.applyMask(); }))] : [b('mask', 'Add mask', act(() => e.addMask()))]),
      b('wipe', onMask ? 'Clear mask' : 'Clear', act(() => { e.clearLayer(); }), l.bare ? !onMask : !onMask && !e.marked(l)), b('bin', 'Delete', act(() => { e.deleteLayer(); }), !e.canDelete()))].flat().filter(Boolean);
}
/* adjustment layers */
let rangeNow = 'all', toneNow = 'mid';
const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v);
function chooseAdjust() {
  const l = engine.layer, can = !(l.adjust && !l.clip); let only = false;
  const o = (kind, small) => el('button', { onclick: () => { closeDialog(); engine.addAdjust(kind, adj.KINDS[kind], can && only); rangeNow = 'all'; toneNow = 'mid'; wake(); if (!canDock('layers') && panel !== 'layers') show('layers'); } }, el('span', {}, adj.KINDS[kind], el('small', { class: 'under' }, small)), icon(kind));
  dialog(el('h2', {}, 'Adjust colour'), el('p', {}, 'This goes on its own layer, so your painting is untouched and you can change or remove it at any time.'),
    el('div', { class: 'opts' }, o('bright', 'Lighter, darker, stronger or softer'), o('hue', 'Shift, brighten or mute colours, all of them or just one range'), o('balance', 'Warm or cool the shadows, midtones and highlights')),
    can && toggle(`Only change “${l.name.slice(0, 28)}”`, only, v => { only = v; }), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel')));
}
function adjustPanel(l) {
  let from = l.adjust;
  const slide = (label, value, min, max, make) => {
    const near = v => { const r = Math.round(v); return Math.abs(r) <= (max - min) / 100 ? 0 : r; }; // easy to put back to the middle
    const row = range(label, value, min, max, v => signed(near(v)), v => { engine.tryAdjust(l, adj.clean(make(near(v)))); wake(); }, () => { const to = l.adjust; engine.setAdjust(l, from, to); from = to; wake(); });
    return row;
  };
  const again = () => layersAgain(), put = (a, i, v) => (a || [0, 0, 0]).map((x, k) => k === i ? v : x), a = () => l.adjust, box = [];
  if (from.kind === 'bright') box.push(slide('Brightness', from.b, -150, 150, v => ({ ...a(), b: v })), slide('Contrast', from.c, -50, 100, v => ({ ...a(), c: v })));
  if (from.kind === 'hue') {
    const names = { all: 'All colours', reds: 'Reds', yellows: 'Yellows', greens: 'Greens', cyans: 'Cyans', blues: 'Blues', magentas: 'Magentas' }, r = rangeNow, now = from[r] || [0, 0, 0];
    box.push(el('label', { class: 'row' }, el('span', {}, 'Change'), el('select', { 'aria-label': 'Which colours', onchange: e => { rangeNow = e.target.value; again(); } }, Object.entries(names).map(([k, t]) => el('option', { value: k, selected: k === r }, t + (from[k]?.some(v => v) ? ' •' : ''))))),
      slide('Hue', now[0], -180, 180, v => ({ ...a(), [r]: put(a()[r], 0, v) })), slide('Saturation', now[1], -100, 100, v => ({ ...a(), [r]: put(a()[r], 1, v) })), slide('Lightness', now[2], -100, 100, v => ({ ...a(), [r]: put(a()[r], 2, v) })));
  }
  if (from.kind === 'balance') {
    const t = toneNow, now = from[t];
    box.push(seg([['low', 'Shadows'], ['mid', 'Midtones'], ['high', 'Highlights']], t, v => { toneNow = v; again(); }), ...['Cyan to red', 'Magenta to green', 'Yellow to blue'].map((s, i) => slide(s, now[i], -100, 100, v => ({ ...a(), [t]: put(a()[t], i, v) }))),
      toggle('Keep the brightness', from.keep, v => { engine.setAdjust(l, l.adjust, { ...l.adjust, keep: v }); wake(); }));
  }
  return el('div', { class: 'adjust' }, box, !adj.idle(from) && el('button', { class: 'soft', style: { width: '100%' }, onclick: () => { engine.setAdjust(l, l.adjust, adj.fresh(from.kind)); wake(); } }, 'Back to no change'));
}
function dragLayer(ev, l) { // drop above or below another row, or onto the middle of a group
  ev.preventDefault();
  const g = ev.currentTarget, row = g.closest('.layer'); let drop = null;
  try { g.setPointerCapture(ev.pointerId); } catch {}
  row.classList.add('lift');
  const clear = () => document.querySelectorAll('.layer').forEach(r => r.classList.remove('over', 'under', 'into'));
  const box = $('rows');
  g.onpointermove = m => {
    clear(); drop = null;
    const R = box.getBoundingClientRect(); if (m.clientY < R.top + 24) box.scrollTop -= 10; else if (m.clientY > R.bottom - 24) box.scrollTop += 10;
    for (const r of box.querySelectorAll('.layer')) {
      const q = r.getBoundingClientRect(), x = engine.byId(r.dataset.row);
      if (m.clientY < q.top || m.clientY > q.bottom || x === l || engine.inside(x, l)) continue;
      const t = (m.clientY - q.top) / q.height, how = x.group && t > 0.3 && t < 0.75 ? 'into' : t < 0.5 ? 'over' : 'under';
      r.classList.add(how); drop = [x, how];
    }
  };
  g.onpointerup = g.onpointercancel = m => {
    g.onpointermove = g.onpointerup = g.onpointercancel = null; clear(); row.classList.remove('lift');
    if (!drop || m.type === 'pointercancel') return;
    const [x, how] = drop, up = engine.byId(x.parent) || null, kin = engine.children(up);
    if (how === 'into' || (how === 'under' && x.group && x.open)) engine.relocate(l, x, null); else if (how === 'over') engine.relocate(l, up, kin[kin.indexOf(x) + 1] || null); else engine.relocate(l, up, x);
    wake();
  };
}
async function thumbs() {
  const run = ++layRun;
  await null;
  const k = Math.min(112 / doc.w, 88 / doc.h), w = Math.max(1, Math.round(doc.w * k)), h = Math.max(1, Math.round(doc.h * k));
  for (const c of [...document.querySelectorAll('.layer canvas')]) {
    const l = engine.layers.find(x => x.id === (c.dataset.id || c.dataset.mask)), m = c.dataset.mask && l?.mask;
    if (!l || (c.dataset.mask && !m)) continue;
    const px = await engine.pixels(w, h, { k, only: m || l, clear: !!m });
    if (m) for (let i = 0; i < px.length; i += 4) { px[i] = px[i + 1] = px[i + 2] = 255 - px[i + 3]; px[i + 3] = 255; }
    if (run !== layRun) return;
    c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
  }
}
function morePanel() {
  const flag = (label, k, f) => toggle(label, settings[k], v => { settings[k] = v; keep(); bars(); f?.(v); });
  return [el('h2', {}, 'Settings'),
    range('Pencil pressure', settings.feel, -1, 1, v => v < -0.15 ? 'light' : v > 0.15 ? 'firm' : 'normal', v => { settings.feel = v; keep(); }),
    flag('Draw with a finger', 'finger'), flag('Left-handed layout', 'left', () => fit()), ...(isPad ? [flag('Turn the drawing with the iPad', 'swing', () => show('more', true)), ...(settings.swing ? [el('div', { class: 'row' }, el('span', {}, 'While it turns'), seg([['zoom', 'Steady 1'], ['plain', 'Steady 2'], ['fade', 'Fade']], settings.swingHow, v => { settings.swingHow = v; keep(); }))] : [])] : []),
    flag('Draw ahead of the tip', 'predict'), toggle('Record time-lapses', settings.lapse, recordLapse), flag('Show drawing speed', 'speed', () => { gaps = []; $('readout').textContent = ''; bars(); }),
    ...(isPad ? [] : [
      el('h3', {}, 'On this PC'),
      el('div', { class: 'row' }, el('span', {}, 'Layout'), seg([['auto', 'Auto'], ['desk', 'Mouse'], ['touch', 'Touch']], settings.layout, v => { settings.layout = v; keep(); layout(); drawDock(); bars(); fit(); if (panel !== 'more') show('more'); else show('more', true); })),
      el('div', { class: 'row' }, el('span', {}, 'Scrolling'), seg([['zoom', 'Zooms'], ['move', 'Moves']], settings.wheel, v => { settings.wheel = v; keep(); })),
      flag('Mouse lines vary with speed', 'mouseVaries'),
      el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: penCheck }, 'Check my pen or tablet')]),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: aimCheck }, 'Check the Pencil position'),
    el('button', { class: 'soft', style: { width: '100%', marginTop: '8px' }, onclick: help }, 'Gestures and shortcuts'),
    ...versionRow()];
}
function help() {
  if (desk) return shortcuts();
  const li = (a, b) => el('li', {}, el('b', {}, a), ' ' + b);
  dialog(el('h2', {}, isPad ? 'Getting around' : 'Gestures and shortcuts'), el('ul', {},
    li('Two-finger tap', 'to undo, three-finger tap to redo.'), li('Two fingers', 'to move, zoom and turn the paper.'), isPad && settings.swing && li('Turn the iPad', 'and the drawing turns with it, like paper on a table.'),
    li('Lean the Pencil over', 'to shade with the side of the lead.'), li('Tap the pencil again', 'for more pencils, charcoal, ink, FX (clouds, leaves, splatter and more), your own brushes and the brush editor.'),
    li('Smudge', 'blends pencil, charcoal and dry paint with your finger or a paper stump.'), li('Watercolour', 'stays wet, so colours keep mixing. Tap Dry before you paint a new layer of colour over it.'),
    li('Oil paint', 'is thick and never dries, so each stroke mixes with what is under it. Paint on a new layer to keep colours apart.'),
    li('The pen nib', 'has vector brushes, shapes and text. Pick lets you move, resize or recolour them later, and they stay sharp.'),
    li('Hold still', 'at the end of a line, circle or box to make it a clean one.'), li('Select', 'part of a layer to move, resize or fill it, or to keep your painting inside it.'),
    !isPad && li('Keys:', 'press ? for the full list.')),
    el('div', { class: 'end' }, el('button', { class: 'main', onclick: closeDialog }, 'Draw')));
}

/* ---------- names, export ---------- */
function ask(title, value, ok) {
  const f = el('input', { type: 'text', value, maxLength: 80, 'aria-label': title, onkeydown: e => { if (e.key === 'Enter') go(); } });
  const go = () => { const v = f.value.trim(); if (v) { closeDialog(); ok(v); } };
  dialog(el('h2', {}, title), f, el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: go }, 'Rename')));
  f.focus(); f.select();
}
const rename = d => ask('Rename drawing', d.name, async v => { if (doc && d.id === doc.id) { doc.name = v; doc.modified = Date.now(); changed(); } else { await store.patch(d.id, { name: v, modified: Date.now() }); await gallery(); sync(); } });
const renameLayer = l => ask('Rename layer', l.name, v => { l.name = v; changed(); });
const fileName = cleanName;

// The open drawing as a finished file.
async function render(ext) {
  if (ext === 'psd') return files.psd(await files.psdParts(engine, doc));
  if (ext === 'tiff') return files.tiff(engine, doc);
  return toBlob(await engine.pixels(doc.w, doc.h, { n: 1 }), doc.w, doc.h, ext === 'png' ? 'image/png' : 'image/jpeg', 0.95);
}
function exportDoc() {
  show(null); edit.finish(true);
  let fmt = 'png', paper = true, run = 0, file = null;
  const note = el('p', { style: { color: 'var(--dim)', marginTop: '12px' } }), go = el('button', { class: 'main', disabled: true }, 'Preparing…'), opt = el('div');
  const make = async () => {
    const me = ++run;
    file = null; go.disabled = true; go.textContent = 'Preparing…';
    opt.replaceChildren(...(fmt === 'png' ? [toggle('Include the paper', paper, v => { paper = v; make(); })] : []));
    note.textContent = { png: 'Best quality. Leave out the paper for a see-through background.', jpeg: 'Smaller file, good for sending.', psd: 'Opens in Photoshop and similar apps with its layers, groups, masks and blending. The paper is the bottom layer.', tiff: 'Full quality with extra depth of colour, for printing. One flat picture.', artapp: 'Keeps everything, wet paint and vector layers and the time-lapse included, so you can open it in ArtApp on another device or keep it as a backup.' }[fmt] + (fmt === 'psd' && engine.layers.some(l => l.vec) ? ' Vector lines, shapes and text become ordinary paint in it.' : '');
    try {
      let b;
      if (fmt === 'artapp') { await saveNow(true); if (failed) throw new Error('Not saved yet'); await film.flush(); b = await store.backup(doc.id, { film: true }); }
      else if (fmt === 'psd' || fmt === 'tiff') b = await render(fmt);
      else b = await toBlob(await engine.pixels(doc.w, doc.h, { clear: fmt === 'png' && !paper, n: 1 }), doc.w, doc.h, 'image/' + fmt, 0.95);
      if (me !== run) return;
      file = new File([b], `${fileName(doc.name)}.${{ jpeg: 'jpg', tiff: 'tif' }[fmt] || fmt}`, { type: b.type });
      go.disabled = false; go.textContent = isPad ? 'Save or share' : 'Save file';
    } catch (e) { if (me === run) { note.textContent = 'That did not work. ' + (e.message || ''); go.textContent = 'Save file'; } }
  };
  go.onclick = async () => {
    if (!file) return;
    if (isPad && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); closeDialog(); } catch (e) { if (e.name !== 'AbortError') download(file); } }
    else { download(file); closeDialog(); }
  };
  dialog(el('h2', {}, 'Save or share a copy'), seg([['png', 'PNG'], ['jpeg', 'JPEG'], ['psd', 'PSD'], ['tiff', 'TIFF'], ['artapp', 'ArtApp']], fmt, v => { fmt = v; make(); }), opt, note,
    el('button', { class: 'pickrow', onclick: () => filmPanel() }, icon('film'), el('span', {}, 'Time-lapse video', el('small', { style: { display: 'block', color: 'var(--dim)' } }, 'Watch this drawing being made'))),
    isPad && el('p', { style: { color: 'var(--dim)' } }, 'Choose Save to Files to put it in Google Drive or OneDrive, if you have their apps.'),
    el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), go));
  make();
}
// Recording stops by itself if it cannot keep up its files, for example when the device is full.
const film = new Recorder(e => toast(e.name === 'QuotaExceededError' ? 'Time-lapse stopped: this device is out of space. Your drawing is not affected.' : 'Time-lapse stopped for now. Your drawing is not affected.'));
function recordLapse(v) { settings.lapse = v; keep(); if (!v) film.halt(); else if (doc) film.begin(engine, doc); }
function filmPanel(how) { lapseDialog({ ...how, prefs: settings.lapseOut ||= {}, keep, rec: film, engine, doc, recording: () => settings.lapse, setRecording: recordLapse, give: giveFile, name: fileName(doc.name) + ' time-lapse', again: filmPanel }).catch(e => { console.error(e); toast(e.message || 'That did not work'); }); }
function download(f) { const u = URL.createObjectURL(f), a = el('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }

/* ---------- gallery ---------- */
let urls = [];
const SIZES = [['iPad screen', 2732, 2048], ['iPad screen, upright', 2048, 2732], ['Square', 2400, 2400], ['A4, upright', 2480, 3508], ['A4, wide', 3508, 2480], ['Small and quick', 1600, 1200]];
const MAXPX = 12.6e6;
let inBinNow = false;
async function gallery(bin = false) {
  inBinNow = bin;
  const g = $('gallery'), all = await store.list(), now = Date.now();
  if (doc) return;
  for (const d of all) if (d.deleted && now - d.deleted > 30 * 864e5) { forget(d); await store.remove(d.id); }
  const inBin = all.filter(d => d.deleted && now - d.deleted <= 30 * 864e5), docs = (bin ? inBin : all.filter(d => !d.deleted)).sort((a, b) => b.modified - a.modified);
  urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
  const when = t => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const card = d => {
    const im = el('img', { alt: '', draggable: false });
    if (d.thumb) { const u = URL.createObjectURL(new Blob([d.thumb], { type: 'image/jpeg' })); urls.push(u); im.src = u; }
    else { im.style.background = css(d.paper?.color || [1, 1, 1]); im.style.aspectRatio = `${d.w}/${d.h}`; im.style.height = '190px'; }
    return el('div', { class: 'card' }, el('button', { class: 'pic', 'aria-label': `${bin ? 'Put back' : 'Open'} ${d.name}`, onclick: () => bin ? back(d) : openDoc(d.id), oncontextmenu: () => { if (desk && !bin) menu(d); } }, im),
      el('div', { class: 'cap' }, el('div', {}, el('b', {}, d.name), el('small', {}, when(d.modified) + (cloud.on && !bin ? cloud.upToDate(d) ? ' · in your folder' : ' · waiting to upload' : ''))), bin ? el('button', { class: 'soft', style: { padding: '0 14px' }, onclick: () => back(d) }, 'Put back') : el('button', { 'aria-label': `More for ${d.name}`, onclick: () => menu(d) }, icon('more'))));
  };
  const away = o => el('div', { class: 'card' }, el('button', { class: 'pic away', 'aria-label': `Get ${o.name} from the cloud`, onclick: async ev => { const b = ev.currentTarget; if (b.disabled) return; b.disabled = true; b.lastChild.textContent = 'Getting it…'; try { const id = await fetchOther(o); await openDoc(id); } catch (e) { b.disabled = false; b.lastChild.textContent = 'Tap to get it'; toast(e.signIn ? 'Reconnect your cloud folder first' : e.message); } } }, icon('cloud'), el('span', {}, 'Tap to get it')),
    el('div', { class: 'cap' }, el('div', {}, el('b', {}, o.name), el('small', {}, when(o.at) + ' · only in your folder'))));
  const back = async d => { await store.patch(d.id, { deleted: 0 }); gallery(inBin.length > 1); };
  const [w, h] = settings.size;
  g.replaceChildren(
    el('header', {}, el('h1', {}, bin ? 'Recently deleted' : 'Drawings', el('small', { id: 'release' }, `Version ${RELEASE}`)),
      bin ? el('button', { class: 'soft', onclick: () => gallery() }, 'All drawings') : [inBin.length > 0 && el('button', { onclick: () => gallery(true) }, 'Recently deleted'), el('button', { id: 'gcloud', class: 'withicon', onclick: cloudPanel }, icon('cloud'), cloud.on ? 'Cloud folder' : 'Set up cloud folder'), el('button', { onclick: importFile }, 'Open a file'), el('button', { class: 'soft', onclick: pickSize }, 'Choose size'), el('button', { class: 'main', onclick: () => newDoc(w, h) }, 'New drawing')].filter(Boolean)),
    ...(isPad && !standalone ? [el('p', { class: 'note' }, 'Add ArtApp to your Home Screen before you draw anything you want to keep: tap Share, then Add to Home Screen. Drawings made here in Safari do not move across by themselves.')] : []),
    bin ? el('p', { class: 'note' }, 'Drawings here are removed for good 30 days after you delete them.') : '',
    docs.length || (!bin && cloud.others.length) ? el('div', { class: 'grid' }, docs.map(card), bin ? [] : cloud.others.map(away)) : el('div', { class: 'empty' }, bin ? 'Nothing here.' : [el('b', {}, 'A blank page is waiting'), `New drawing opens a ${w} × ${h} page straight away. Everything you draw saves by itself on this device.`]));
  g.hidden = false; cloudIcon();
  updateReady(); lookForNew();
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
const choose = (accept, ok) => { const f = el('input', { type: 'file', ...(accept && { accept }), onchange: () => f.files[0] && ok(f.files[0]) }); f.click(); }; // no filter for brush files: iPadOS would grey out .abr
const KINDS = '.artapp,.abr,.artbrushes,.psd,.tif,.tiff,image/*,application/octet-stream,image/vnd.adobe.photoshop';
let atWork = 0; // files being opened from the gallery
const importFile = () => choose(KINDS, openFile);
async function openFile(file) {
  if (isBrushes(file)) return takeBrushes(file);
  toast('Opening…', { keep: true }); atWork++;
  try {
    const sig = new TextDecoder('latin1').decode(await file.slice(0, 8).arrayBuffer()), base = cleanName(file.name.replace(/\.[^.]+$/, ''));
    if (sig === 'ARTAPP01') { await store.restore(file); await gallery(); toast('Drawing added'); sync(); return; }
    if (sig.startsWith('8BPS')) return await openPsd(await files.readPsd(file), base);
    const im = files.toPixels(await files.readPicture(file), 4096, 4096, MAXPX);
    await newDoc(im.width, im.height, { base, layers: [{ id: 'a1', name: 'Picture', opacity: 1, visible: true }] });
    if (!doc) return;
    engine.putImage(engine.layer, im); engine.compose(); wake(); await saveNow(true);
    if (photoPalette(im, base)) toast('A palette from this photo is with your colours');
  } catch (e) { console.warn(e); toast(e.message || 'That file could not be opened', { keep: true }); } finally { atWork--; }
}
async function openPsd(p, base) {
  if (p.w > 4096 || p.h > 4096 || p.w * p.h > MAXPX) throw new Error(`This PSD is ${p.w} × ${p.h}, which is too big to open here. About 3500 × 3500 is the most.`);
  if (p.w < 16 || p.h < 16) throw new Error('This PSD is too small to open.');
  const layers = [], images = [], walk = (list, parent) => { for (const l of list) { const id = 'p' + layers.length + store.newId(); if (l.group) walk(l.children, id); const o = { id, name: l.name, opacity: l.opacity, visible: l.visible, blend: l.blend, clip: l.clip, lock: l.lock, parent, ...(l.group && { group: true, open: l.open }), ...(l.adjust && { adjust: l.adjust }), ...(l.mask && { mask: { id: 'm' + id } }) }; layers.push(o); images.push([o, l]); } };
  walk(p.layers, null);
  const need = layers.reduce((n, l) => n + !(l.group || l.adjust) + !!l.mask, 0), most = maxLayers(p.w, p.h);
  let flat = false;
  if (need > most) {
    flat = await new Promise(ok => { let v = false; const d = dialog(el('h2', {}, 'Too many layers'), el('p', {}, `This PSD has ${need} layers and masks. At its size, ArtApp can hold ${most}. You can open it as one flat picture instead.`), el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { class: 'main', onclick: () => { v = true; closeDialog(); } }, 'Open as one picture'))); d.addEventListener('close', () => ok(v), { once: true }); });
    if (!flat) { hideToast(); return; }
    if (!p.flat) throw new Error('This PSD has no flat picture in it.');
  }
  const one = [{ id: 'a1', name: 'Picture', opacity: 1, visible: true }], paper = p.paper || { ...newPaper(), on: false, show: false, color: [1, 1, 1] };
  await newDoc(p.w, p.h, { base, paper, layers: flat || !layers.some(l => !l.group && !l.adjust) ? one : layers });
  if (!doc) return;
  if (flat || !layers.some(l => !l.group && !l.adjust)) { if (p.flat) engine.putImage(engine.layer, p.flat); }
  else for (const [o, l] of images) { const x = engine.byId(o.id); if (l.image) engine.putImage(x, l.image, l.x, l.y); if (l.mask) engine.putImage(x.mask, l.mask.image || { width: 1, height: 1, data: new Uint8Array(4).fill(l.mask.outside * 255) }, l.mask.x, l.mask.y, l.mask.outside); }
  engine.compose(); wake(); await saveNow(true);
  if (p.lost.length) dialog(el('h2', {}, 'Opened, with some differences'), el('p', {}, 'ArtApp does not have these, so the picture may look a little different:'), el('ul', {}, p.lost.map(x => el('li', {}, x))), el('div', { class: 'end' }, el('button', { class: 'main', onclick: closeDialog }, 'OK')));
}
function addPicture() { // a picture as a new layer, ready to place
  choose('image/*,.tif,.tiff', f => placePicture(f));
}
async function placePicture(f, own = false) { // own: a piece of this drawing, copied and pasted back
    try {
      const im = files.toPixels(await files.readPicture(f), doc.w, doc.h), name = cleanName(f.name.replace(/\.[^.]+$/, '')), ok = engine.addImage(name, im, Math.round((doc.w - im.width) / 2), Math.round((doc.h - im.height) / 2));
      if (!ok) return app.full();
      if (engine.sel) engine.setSel(null);
      const made = !own && photoPalette(im, name === 'image' ? 'Pasted picture' : name);
      wake(); await edit.begin(); if (made) toast('A palette from this photo is with your colours');
    } catch (e) { toast(e.message || 'That picture could not be opened'); }
}
let ownCopy = false; addEventListener('blur', () => { ownCopy = false; }); // after leaving, the clipboard may hold something else
arrivals(async f => { // pasted, or dropped on the window
  if ($('dlg').open || opening || input.stroke) return;
  if (isBrushes(f)) return takeBrushes(f);
  const whole = /\.(artapp|psd)$/i.test(f.name);
  if (doc && !whole) { edit.finish(true); return placePicture(f, ownCopy); }
  if (doc) { await closeDoc(); if (doc) return; }
  await openFile(f);
});
async function copyOut(cut) {
  if (engine.layer.bare) return toast('Choose a layer to copy from');
  const made = cutOut(engine);
  try {
    if (!await made) return toast('There is nothing here to copy');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': made })]);
    ownCopy = true;
    if (cut) { engine.clearLayer(); wake(); }
    toast(cut ? 'Cut' : 'Copied');
  } catch (e) { console.warn(e); toast('The picture could not be copied'); }
}

/* ---------- cloud folder ---------- */
let cloudT;
function cloudSoon() { if (cloud.on && doc) { clearTimeout(cloudT); cloudT = setTimeout(() => { if (doc && !input.stroke) sync(); else cloudSoon(); }, 60000); } } // a minute after you pause
// One at a time, so a drawing that is being closed waits until its layers have been read.
let reading = Promise.resolve();
const making = new Map(), spoilt = (d, k, e) => { console.warn('finished file', e); job(d, extOf(k), 'bad', { why: e.message }); };
const finished = d => reading = reading.then(() => makeFiles(d)).catch(e => console.warn('finished files', e));
async function makeFiles(d) { // the PSD and other files that go beside the working file
  if (engine.dead || engine.docId !== d.id) return;
  const mine = k => `${d.id}/${k}/${d.modified}`, want = (await missing(d)).filter(k => !making.has(mine(k)));
  for (const k of want) job(d, extOf(k), 'waiting');
  for (const k of want) {
    const at = { id: d.id, name: d.name, modified: d.modified }, key = mine(k);
    job(at, extOf(k), 'making'); await new Promise(r => setTimeout(r, 30)); // lets the window show it
    try { if (k === 'psd') { const parts = await within(files.psdParts(engine, d), 120000, 'Reading the layers'); later(at, k, files.psd(parts), key); } else later(at, k, Promise.resolve(await within(render(k), 120000, 'Making the ' + k.toUpperCase())), key); } catch (e) { spoilt(at, k, e); }
  }
}
function later(d, k, blob, key) {
  const p = within(blob, 180000, 'Making the ' + k.toUpperCase()).then(b => hold(d, extOf(k), b)).then(() => { job(d, extOf(k), 'waiting'); return sync(); }, e => { if (/too long/.test(e.message)) files.giveUp(); spoilt(d, k, e); }).finally(() => making.delete(key));
  making.set(key, p);
}
function cloudIcon() {
  const s = cloud.status, n = !cloud.on ? 'cloud' : s === 'signin' || s === 'lost' || s === 'trouble' ? 'cloudoff' : s === 'idle' && doc && cloud.upToDate(doc) ? 'clouddone' : 'cloud';
  for (const b of [$('cloud'), $('gcloud')]) if (b) { if (b.dataset.n !== n) { b.dataset.n = n; b.querySelector('svg').replaceWith(icon(n)); } b.classList.toggle('warn', n === 'cloudoff'); b.classList.toggle('going', cloud.on && s === 'working'); }
}
async function cloudNow() { // the drawing itself first, so it is safe before the slower files are made
  if (doc) {
    await within(saveNow(true), 60000, 'Saving on this device');
    const d = doc, want = await missing(d);
    if (!cloud.upToDate(d)) job(d, 'work', 'waiting');
    for (const k of want) job(d, extOf(k), 'waiting');
    await sync();
    if (cloud.status !== 'idle' || doc !== d) return;
    await finished(d);
  }
  await Promise.all(making.values()); await sync();
}
const cloudPanel = () => { show(null); cloudDialog({ now: cloudNow, changed: () => { cloudIcon(); if (!doc) gallery(); } }); };
let saidSignIn = false;
cloud.live = () => doc;
cloud.onstatus = () => { cloudIcon(); const lost = cloud.status === 'lost'; if ((lost || cloud.status === 'signin') && !saidSignIn) { saidSignIn = true; toast(lost ? 'ArtApp can’t reach your cloud folder. Everything is safe on this device.' : 'Your cloud folder needs a tap to reconnect. Everything is safe on this device.', { action: lost ? 'Choose folder' : 'Reconnect', run: cloudPanel }); } if (cloud.status === 'idle') saidSignIn = false; };
cloud.onpull = () => { if (!doc && !opening && !$('gallery').hidden) gallery(inBinNow); };
cloud.conflict = name => toast(`“${name}” had changed in two places, so both versions are here`, { keep: true });
beforeBackup(async id => { if (doc?.id === id) await saveNow(); });

/* ---------- keyboard ---------- */
let spring = null; // a tool key being held down: letting go returns to the tool before, if it was used
function sprung(up) {
  if (up && spring) spring.up = true;
  if (!spring || input.stroke || input.line) return;
  if (!up) spring.used = true;
  if (spring.up) { const s = spring; spring = null; if (s.used && s.from !== s.to && tool === s.to) setTool(s.from); }
}
function nextBrush(n) {
  const kind = kindOf(tool), list = shelf(kind); if (!list.length) return; const at = list.indexOf(chosen(kind)), b = list[at < 0 ? 0 : (at + n + list.length) % list.length];
  useBrush(b); sizeSay(b); if (app.at) app.ring(...app.at); if (panel === 'editor') show('editor', true);
}
function stepLayer(n) { const i = engine.active + n; if (i < 0 || i >= engine.layers.length) return; engine.active = i; engine.onMask = false; engine.compose(); changed(); wake(); toast(engine.layer.name); }
function swapColour() { const now = colorNow(), was = settings.recent.find(c => c !== now); if (!was) return toast('Draw with two colours first'); useColor(); takeColor(was); }
const addLayer = () => { const n = 1 + Math.max(0, ...engine.layers.map(x => +(/^Layer (\d+)$/.exec(x.name)?.[1] || 0))); if (engine.addLayer(`Layer ${n}`) === false) app.full(); wake(); };
const TOOLKEYS = { b: 'pencil', w: 'water', o: 'oil', e: 'eraser', m: 'smudge', g: 'fill', l: 'select', i: 'picker' };
const CTRL = {
  z: e => e.shiftKey ? app.redo() : app.undo(), y: () => app.redo(), s: () => exportDoc(), 0: () => fit(), '=': () => zoomBy(1.25), '+': () => zoomBy(1.25), '-': () => zoomBy(1 / 1.25), '_': () => zoomBy(1 / 1.25),
  a: () => { setTool('select'); engine.setSel(new Uint8Array(doc.w * doc.h).fill(255)); wake(); }, d: () => { engine.setSel(null); wake(); }, i: () => { if (engine.sel) { engine.setSel(engine.sel.data.map(v => 255 - v)); wake(); } },
  t: () => edit.begin(), j: () => { if ((engine.sel ? engine.copySelected() : engine.duplicateLayer()) === false) app.full(); wake(); }, g: () => { engine.groupLayer(); wake(); },
  e: () => { if (engine.mergeDown() === false) toast('There is no layer to merge into'); wake(); }, c: () => copyOut(false), x: () => copyOut(true),
};
const PLAIN = {
  v: () => edit.begin(), d: () => { engine.dry(); wake(); }, x: swapColour, f: () => $('clean').click(), '?': () => shortcuts(), f1: () => shortcuts(), ',': () => nextBrush(-1), '.': () => nextBrush(1),
  '[': () => app.setSize(brush().size < 10 ? brush().size - 0.5 : brush().size / 1.15, true), ']': () => app.setSize(brush().size < 10 ? brush().size + 0.5 : brush().size * 1.15, true),
  '+': () => zoomBy(1.25), '=': () => zoomBy(1.25), '-': () => zoomBy(1 / 1.25), pageup: () => stepLayer(1), pagedown: () => stepLayer(-1),
  delete: () => { engine.clearLayer(); wake(); }, backspace: () => { engine.clearLayer(); wake(); },
  s: () => { if (!desk) return; settings.side = !settings.side; keep(); toast(settings.side ? 'Shading with the side of the lead' : 'Drawing with the point'); if (panel === 'brush') show('brush', true); },
  u: () => show('guides'), h: guidesOnOff,
  escape: () => { if (guides.adjusting) guides.adjust(false); else if (quickOpen()) closeQuick(); else show(null); },
};
addEventListener('keydown', e => {
  if ($('dlg').open || e.target.closest?.('input[type=text],input[type=number],textarea')) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (!doc) { // the gallery
    if ($('gallery').hidden || opening) return;
    if (mod && k === 'o') { e.preventDefault(); importFile(); } else if (!mod && !e.altKey && k === 'n') { e.preventDefault(); newDoc(...settings.size); }
    return;
  }
  if (k === ' ') { if (e.target.closest?.('#quick,dialog') || (e.target.matches?.('button,input,select') && e.target.matches(':focus-visible') && !desk)) return; app.keys.space = true; document.body.classList.add('pan'); e.preventDefault(); return; }
  if (k === 'alt') { app.keys.alt = true; e.preventDefault(); return; }
  if (k === 'escape' && (input.stroke || input.line)) { e.preventDefault(); input.drop(); return; }
  if (input.stroke || input.line || opening) return;
  if (e.target.closest?.('select') && !mod) return;
  if (edit.moving && (mod ? !'zy0=+-_'.includes(k) : ['delete', 'backspace', 'd', 'pageup', 'pagedown'].includes(k))) edit.finish(true);
  if (!edit.moving && !mod && !e.altKey && objects.key(k, e)) { e.preventDefault(); return; }
  if (mod && objects.on && k === 'a') { e.preventDefault(); app.vector('pick'); objects.all(); return; }
  if (mod && objects.on && objects.at.length && 'dj'.includes(k)) { e.preventDefault(); if (k === 'j') { if (!e.repeat) objects.duplicate(); } else objects.drop(); return; }
  if (mod) { const f = !e.altKey && Object.hasOwn(CTRL, k) && CTRL[k]; if (f) { e.preventDefault(); if (!e.repeat || 'zy=+-_'.includes(k)) f(e); } return; }
  if (e.altKey) return;
  if (edit.warping) {
    if (k === '[' || k === ']') { e.preventDefault(); edit.bendSize(edit.bendy.size * (k === ']' ? 1.15 : 1 / 1.15)); return; }
    if (k === 'enter' || k === 'escape') { e.preventDefault(); if (!edit.rub) edit.finish(k === 'enter'); return; }
  } else if (edit.moving) {
    const step = e.shiftKey ? 10 : 1, d = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[k];
    if (d) { e.preventDefault(); edit.nudge(...d); return; }
    if (k === 'enter') { e.preventDefault(); edit.finish(true); return; } if (k === 'escape') { edit.finish(false); return; }
  }
  if (k === 'r') { app.keys.r = true; return; }
  if (k === 'l' && e.shiftKey) { if (!e.repeat) edit.liquify(); return; }
  if (k === 'n' && e.shiftKey) { if (!e.repeat) addLayer(); return; }
  if (/^\d$/.test(k)) { setStrength(k === '0' ? 1 : +k / 10); toast(`Strength ${pct(brush().opacity)}`); return; }
  if ('ptka'.includes(k)) { if (!e.repeat) app.vector({ p: 'brush', t: 'text', k: 'shape', a: 'pick' }[k]); return; }
  if (Object.hasOwn(TOOLKEYS, k)) { if (e.repeat || spring) return; const to = TOOLKEYS[k]; if (to !== 'picker') spring = { k, to, from: tool }; if (tool !== to) setTool(to); return; }
  if (Object.hasOwn(PLAIN, k)) { if (e.repeat && !'[]+-='.includes(k)) return; e.preventDefault(); PLAIN[k](); }
});
addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if (k === ' ') { app.keys.space = false; document.body.classList.remove('pan'); } if (k === 'r') app.keys.r = false;
  if (k === 'alt') { app.keys.alt = false; if (doc && desk) e.preventDefault(); } // otherwise Alt moves you to the browser's menu
  if (spring?.k === k) sprung(true);
});
addEventListener('blur', () => { app.keys = {}; spring = null; document.body.classList.remove('pan'); });
// After a mouse click, letters and Space go back to the drawing instead of the button that was clicked.
addEventListener('click', e => { const a = document.activeElement; if (desk && doc && e.detail && !$('dlg').open && a?.matches('button,input[type=range],input[type=checkbox]')) a.blur(); });

/* ---------- updates, start-up and recovery ---------- */
// A new version downloads by itself and then waits. With no drawing open it starts as soon as nothing is going on.
// With one open, an Update button appears beside its name: pressing it saves, restarts and opens the drawing again.
let reg = null, newer = false, going = false, updateT; // newer: a new version is ready. going: it is being started
const inHand = () => opening || closing || atWork || $('dlg').open || cloud.status === 'working';
function updateReady(now) {
  if (now) newer = true;
  $('update').hidden = !newer || !doc;
  clearTimeout(updateT);
  if (!newer || doc || going) return;
  if (inHand()) updateT = setTimeout(updateReady, 2000); else startNew();
}
function startNew() {
  going = opening = true; // so nothing can be opened or drawn in the last moment
  if (reg?.waiting) { reg.waiting.postMessage('update'); setTimeout(() => location.reload(), 5000); } else location.reload();
}
async function updateNow() {
  if (!doc) return updateReady();
  if (opening || recovering || engine.dead || input.stroke || input.line) return;
  show(null); clearTimeout(dryT); edit.finish(true); guides.adjust(false); held = false; opening = true;
  toast('Saving, then updating…', { keep: true });
  try {
    engine.wet?.rest(); await saveNow(true); await own.flush();
    if (failed || engine.dead || engine.moving || engine.sketching) throw new Error('not saved');
    await film.end(); startNew();
  } catch (e) { console.warn('update', e); opening = false; toast('This drawing is not saved yet, so ArtApp has not updated', { keep: true }); }
}
const askUpdate = () => dialog(el('h2', {}, 'An update is ready'), el('p', {}, 'ArtApp saves this drawing, restarts and opens it again. That takes a few seconds. You can’t undo earlier strokes afterwards.'),
  el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Later'), el('button', { class: 'main', onclick: () => { closeDialog(); updateNow(); } }, 'Update now')));
const lookForNew = () => { if (reg && !newer && !input.stroke) reg.update().catch(() => {}); };
function versionRow() {
  const say = el('p', { class: 'hint', id: 'version' }, `Version ${RELEASE}, from ${new Date(RELEASED).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`);
  const b = el('button', { class: 'soft', id: 'check', style: { width: '100%', marginTop: '8px' }, onclick: async () => {
    if (newer) return askUpdate();
    if (!reg) { say.textContent = 'ArtApp can’t check for updates in this window.'; return; }
    b.disabled = true; b.textContent = 'Checking…';
    try {
      await reg.update();
      const w = reg.installing;
      if (w) { b.textContent = 'Getting the update…'; await new Promise(r => { const f = () => { if (w.state !== 'installing') r(); }; w.addEventListener('statechange', f); f(); }); if (w.state === 'redundant') throw new Error('not downloaded'); }
      if (w || reg.waiting) { updateReady(true); say.textContent = 'An update is ready.'; } else say.textContent = 'You have the latest version.';
    } catch { say.textContent = 'ArtApp could not check. Is this device online?'; }
    b.disabled = false; b.textContent = newer ? 'Update ArtApp' : 'Check for updates';
  } }, newer ? 'Update ArtApp' : 'Check for updates');
  return [el('h3', {}, 'Updates'), say, b];
}
// Before a drawing opens: a version that was already downloaded starts now. Never twice in a row, in case it can't.
async function startWaiting() {
  try {
    if (!navigator.serviceWorker?.controller) return false;
    reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.waiting || sessionStorage.getItem('artapp-updating')) { sessionStorage.removeItem('artapp-updating'); return false; }
    sessionStorage.setItem('artapp-updating', '1');
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    startNew(); return true;
  } catch { return false; }
}
async function offline() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller;
  let done = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had || done) return; if (going) { done = true; location.reload(); } else updateReady(true); }); // not going: another window started it
  try {
    reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    const seen = w => w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) updateReady(true); });
    if (reg.waiting && had) updateReady(true);
    seen(reg.installing); reg.addEventListener('updatefound', () => seen(reg.installing));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) lookForNew(); });
    setInterval(() => { if (!document.hidden) lookForNew(); }, 20 * 60000);
  } catch (e) { console.warn('offline copy', e); }
}
const WHY = { 'no-webgpu': isPad ? 'It needs iPadOS 26 or later. Check Settings, General, Software Update.' : 'It needs an up-to-date Edge or Chrome.', 'no-adapter': 'The graphics chip is not available to this page. Close other tabs and try again.' };
function fail(e) { console.error(e); $('why').textContent = WHY[e.code] || 'Something went wrong while starting: ' + e.message; $('bad').hidden = false; }
$('again').onclick = () => location.reload();

async function startEngine() { engine = await Engine.create(cv); engine.onchange = changed; engine.onlost = recover; engine.onfont = err => { if (err) toast(err.message, { keep: true }); else { objects.refit(); edit.draw(); } wake(); }; }
let recovering = false;
async function recover() { // iPadOS can take the graphics chip away from an app in the background
  if (recovering) return;
  recovering = true;
  input.stroke = input.line = input.turn = input.sizing = input.pan = null; input.editing = null; edit.guide = null; app.flipped = held = false; guides.drag = null; guides.let(); document.body.classList.remove('busy');
  try {
    if (document.hidden) await new Promise(r => document.addEventListener('visibilitychange', r, { once: true }));
    const id = doc?.id;
    show(null); closeDialog();
    await startEngine();
    if (!id) return;
    while (closing) await new Promise(r => setTimeout(r, 50));
    for (let i = 0; i < 4; i++) { opening = false; if (engine.dead) await startEngine(); if (await openDoc(id, true) && !engine.dead) return; await new Promise(r => setTimeout(r, 300 * 3 ** i)); }
    doc = null; film.halt(); engine.close(); guides.close(); free(); ui.hidden = true; edit.sync(); // it is still on the device as it was last saved
    await gallery(); toast('That drawing could not be opened again just now. It is safe on this device, so try it from here.', { keep: true });
  } catch (e) { fail(e); } finally { recovering = false; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) own.flush(); if (document.hidden && doc) { input.drop(false); guides.stop(); edit.finish(true); saveNow(true).then(() => sync()); } else { viewDirty = true; wake(); if (!document.hidden && ['offline', 'trouble'].includes(cloud.status)) sync(); } });
addEventListener('pagehide', () => { own.flush(); if (doc) saveNow(); });
// Closing the window on a PC within a moment of the last stroke: ask first, which also gives the save time to finish.
addEventListener('beforeunload', e => { if (!desk || !doc || engine.dead) return; if (saving || [...engine.layers, ...engine.layers.map(l => l.mask)].some(l => l?.dirty?.size) || (engine.wet?.own && engine.wet.dirty.size)) { saveNow(); e.preventDefault(); } });

document.documentElement.classList.toggle('pad', isPad);
const objects = app.objects = new Objects(app), edit = app.edit = new Edit(app), guides = app.guides = new Guides(app), input = new Input(cv, app);
build(); layout(); $('dockLayers').addEventListener('pointerdown', () => { if (edit.moving || engine?.sketching) edit.finish(true); }, true);
if (!isPad) matchMedia('(any-hover:hover) and (any-pointer:fine)').addEventListener('change', () => { layout(); if (doc) { bars(); fit(); } });
(async () => {
  try {
    if (await startWaiting()) return;
    resize();
    await Promise.race([warm(store.extra), new Promise(r => setTimeout(r, 1500))]);
    await startEngine();
    addEventListener('resize', resize); addEventListener('orientationchange', () => { resize(); setTimeout(resize, 300); }); screen.orientation?.addEventListener?.('change', () => resize());
    new ResizeObserver(resize).observe(cv); for (const t of ['resize', 'scroll']) visualViewport?.addEventListener(t, settle); addEventListener('scroll', settle);
    addEventListener('focusout', () => { setTimeout(settle, 60); setTimeout(settle, 500); }); document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(settle, 60); });
    await own.load().catch(e => console.warn('brushes', e)); await Promise.all(['pencil', 'smudge', 'eraser', 'water', 'oil', 'vector'].map(k => own.ready(chosen(k)))); warmTip(chosen('pencil')); own.ready({}); for (const b of BUILTIN) own.ready(b);
    await fonts.load().catch(e => console.warn('fonts', e));
    navigator.storage?.persist?.().catch(() => {});
    const crashed = localStorage.getItem('artapp-opening'), id = (await store.list()).filter(d => d.open && !d.deleted).sort((a, b) => b.modified - a.modified)[0]?.id;
    localStorage.removeItem('artapp-opening');
    if (id && crashed !== id) await openDoc(id); else await gallery();
    offline(); sync(); setTimeout(() => finishWarm(store.extra), 1500);
  } catch (e) { fail(e); }
})();
if (location.hash === '#test') window.artapp = { app, get engine() { return engine; }, get doc() { return doc; }, get view() { return view; }, input, store, saveNow, settings, setTool, wake, find: id => find(id), own, takeBrushes, useBrush, show, openDoc, closeDoc, newDoc, TILE, edit, files, cloud, sync, openFile, render, film, filmPanel, recordLapse, guides, objects, fonts, exportDoc, cloudNow, gallery, layout, get desk() { return desk; }, get tool() { return tool; } };
