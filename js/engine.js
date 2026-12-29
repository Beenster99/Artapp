// The painting engine: layers, live stroke, undo and everything that touches the graphics chip.
import { AGAIN, DAB, NIB, PRINT, RESOLVE, COMMIT, COMMIT_MANY, LAYER, SHOW, FLAT } from './shaders.js';
import { Wet, wetPipes, REACH, TILE } from './wet.js';
import { heightMap } from './textures.js';
import { tip, single, mips, GRAINS } from './tips.js';
import { reach, creep, fills } from './brushes.js';
import { clean as cleanAdjust } from './adjust.js';
import { Ink, manyPipes } from './many.js';
import { LiquifyActions, liquifyPipes } from './liquify.js';
import { Smudge, smudgePipes } from './smudge.js';
import { Oil, oilPipes, relief } from './oil.js';
import { Composer, composePipes } from './compose.js';
import { LayerActions, layerPipes } from './layers.js';
import { VectorActions } from './veclayer.js';
import { clean as cleanVec } from './vector.js';

export { TILE };
const BPP = 8, MAX_DABS = 8192, HIGH = 4096; // the thickest paint that can be kept is 16 pixels
const LAYER_BUDGET = 600e6, UNDO_BUDGET = 350e6, UNDO_STEPS = 100;
const half = u => { const e = u >> 10 & 31, m = u & 1023; return e ? (1 + m / 1024) * 2 ** (e - 15) : m / 1024 * 2 ** -14; };
let halves;
const halfTable = () => { if (!halves) { halves = new Uint16Array(65536); for (let i = 0; i < 0x7c00; i++) halves[i] = Math.round(Math.min(1, half(i)) * 65535); } return halves; };
const uid = () => Math.random().toString(36).slice(2, 10);
export const maxLayers = (w, h) => Math.max(3, Math.min(20, Math.floor(LAYER_BUDGET / (w * h * BPP)) - 2)); // masks count too

export class Engine {
  constructor() { this.docId = null; this.layers = []; this.active = 0; this.undoStack = []; this.redoStack = []; this.maps = {}; this.seen = new Set(); this.seenAll = true; this.onchange = () => {}; this.onlost = () => {}; }

  static async create(canvas) {
    if (!navigator.gpu) throw Object.assign(new Error('no-webgpu'), { code: 'no-webgpu' });
    const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!ad) throw Object.assign(new Error('no-adapter'), { code: 'no-adapter' });
    const e = new Engine();
    e.dev = await ad.requestDevice();
    e.dev.lost.then(i => { if (!e.dead) { e.dead = true; e.onlost(i.message || i.reason); } });
    e.dev.onuncapturederror = x => { e.error = e.error || x.error.message; console.error('GPU:', x.error.message); };
    e.canvas = canvas; e.ctx = canvas.getContext('webgpu');
    e.fmt = navigator.gpu.getPreferredCanvasFormat();
    e.ctx.configure({ device: e.dev, format: e.fmt, alphaMode: 'opaque' });
    e.setup();
    return e;
  }

  setup() {
    const d = this.dev, U = GPUBufferUsage;
    const mod = code => d.createShaderModule({ code });
    const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const build = { color: { srcFactor: 'one', dstFactor: 'one-minus-src' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
    const cut = { color: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one-minus-src-alpha' } };
    const within = { color: { srcFactor: 'dst-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
    const rp = (m, vs, format, blend, topology = 'triangle-list') => d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: vs }, fragment: { module: m, entryPoint: 'fs', targets: [{ format, blend }] }, primitive: { topology } });
    const most = { color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' }, alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' } }; // ink marks do not add up
    const nib = mod(NIB), dab = mod(DAB), print = mod(PRINT), res = mod(RESOLVE), com = mod(COMMIT), com2 = mod(COMMIT_MANY), lay = mod(LAYER), show = mod(SHOW);
    this.pipe = {
      dab: rp(dab, 'vs', 'r16float', build, 'triangle-strip'),
      dabEven: rp(dab, 'vs', 'r16float', most, 'triangle-strip'),
      print: rp(print, 'vs', 'r16float', build, 'triangle-strip'),
      nib: rp(nib, 'vs', 'r16float', most, 'triangle-strip'), nibPrint: rp(print, 'vs', 'r16float', most, 'triangle-strip'),
      resolve: rp(res, 'full', 'r16float'),
      paint: rp(com, 'full', 'rgba16float', over), erase: rp(com, 'full', 'rgba16float', cut),
      layer: rp(lay, 'full', 'rgba16float', over),
      inside: rp(com, 'full', 'rgba16float', within), paintMany: rp(com2, 'full', 'rgba16float', over), insideMany: rp(com2, 'full', 'rgba16float', within),
      screen: rp(show, 'full', this.fmt), again: rp(mod(AGAIN), 'full', this.fmt), file: rp(show, 'full', 'rgba8unorm'), deep: rp(show, 'full', 'rgba16float'),
    };
    // Layers that filter light (multiply) are flattened as two parts: colour added, and how much of each channel gets through.
    const fl = mod(FLAT), pair = (fs, a, b) => d.createRenderPipeline({ layout: 'auto', vertex: { module: fl, entryPoint: 'full' }, fragment: { module: fl, entryPoint: fs, targets: [a, b].filter(Boolean) } });
    const f16 = { format: 'rgba16float' }, times = { srcFactor: 'zero', dstFactor: 'src' }, plus = { srcFactor: 'one', dstFactor: 'one' };
    this.pipe.filter = pair('through', { ...f16, blend: { color: times, alpha: { srcFactor: 'zero', dstFactor: 'src-alpha' } } }, { ...f16, blend: { color: times, alpha: times } });
    this.pipe.plus = pair('added', { ...f16, blend: { color: plus, alpha: plus } }, { ...f16, writeMask: 0 });
    this.pipe.join = pair('join', f16);
    Object.assign(this.pipe, wetPipes(d), composePipes(d), layerPipes(d), smudgePipes(d), liquifyPipes(d), manyPipes(d), oilPipes(d));
    this.linear = d.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.nearest = d.createSampler({}); this.mipped = d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' }); this.tips = new Map();
    this.repeat = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const mk = (size, usage) => d.createBuffer({ size, usage: usage | U.COPY_DST });
    this.dabUni = mk(16, U.UNIFORM); this.resUni = mk(64, U.UNIFORM); this.showUni = mk(128, U.UNIFORM);
    this.dabBuf = mk(MAX_DABS * 32, U.STORAGE); this.tailBuf = mk(MAX_DABS * 32, U.STORAGE);
    this.blank = this.tex(1, 1, 'rgba16float'); this.blank1 = this.tex(1, 1, 'r16float');
    this.white = this.tex(1, 1, 'r8unorm'); d.queue.writeTexture({ texture: this.white }, new Uint8Array([255]), {}, [1, 1]);
    this.grain = this.map('grain');
  }

  tex(w, h, format) {
    const X = GPUTextureUsage;
    const t = this.dev.createTexture({ size: [w, h], format, usage: X.TEXTURE_BINDING | X.COPY_SRC | X.COPY_DST | X.RENDER_ATTACHMENT });
    t.v = t.createView();
    return t;
  }
  map(name) {
    if (this.maps[name]) return this.maps[name];
    const t = this.dev.createTexture({ size: [1024, 1024], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.dev.queue.writeTexture({ texture: t }, GRAINS.has(name) ? GRAINS.get(name) : heightMap(name), { bytesPerRow: 1024 }, [1024, 1024]);
    t.v = t.createView();
    return this.maps[name] = t;
  }
  grainOf(b) { const n = b.grainMap || 'grain'; return this.map(n.startsWith('my-') && !GRAINS.has(n) ? 'grain' : n); }
  // The picture a brush uses as its tip, or nothing for a plain round one.
  // one: only the first picture, where a tip has several.
  tipOf(b, one) {
    if (!b.tip) return null;
    const key = one ? b.tip + '~1' : b.tip; let t = this.tips.get(key);
    if (!t) {
      const src = one ? single(tip(b.tip)) : tip(b.tip); if (!src) return null;
      const L = mips(src);
      t = this.dev.createTexture({ size: [src.w, src.h], mipLevelCount: L.length, format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      L.forEach((m, mipLevel) => this.dev.queue.writeTexture({ texture: t, mipLevel }, m.data, { bytesPerRow: m.w }, [m.w, m.h]));
      t.v = t.createView();
      if (this.tips.size > 40) { const [k, old] = [...this.tips].find(([k]) => k !== this.live?.brush.tip); old.destroy(); this.tips.delete(k); }
      this.tips.set(key, t);
    }
    return t;
  }
  uni(arr) { const b = this.dev.createBuffer({ size: arr.length * 4, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true }); new Float32Array(b.getMappedRange()).set(arr); b.unmap(); return b; }
  bind(p, res) { return this.dev.createBindGroup({ layout: this.pipe[p].getBindGroupLayout(0), entries: res.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) }); }
  pass(enc, view, loadOp = 'load') { return enc.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: 'store', clearValue: [0, 0, 0, 0] }] }); }

  /* ---------- drawing (document) ---------- */
  open({ w, h, layers, active = 0, paper }) {
    this.close();
    this.w = w; this.h = h;
    this.stroke = this.tex(w, h, 'r16float'); this.tail = this.tex(w, h, 'r16float'); this.tone = this.tex(w, h, 'r16float');
    this.dev.queue.writeBuffer(this.dabUni, 0, new Float32Array([w, h, 0, 0]));
    this.setPaper(paper);
    this.layers = (layers?.length ? layers : [{ name: 'Layer 1' }]).map(l => this.makeLayer(l));
    for (const l of this.layers) if (l.parent && !this.byId(l.parent)?.group) l.parent = null;
    this.active = Math.min(active, this.layers.length - 1);
    this.compose();
  }
  close() {
    this.docId = null;
    this.pre = this.sketching = null;
    const past = [...this.undoStack, ...this.redoStack];
    this.undoStack = []; this.redoStack = [];
    for (const e of past) this.drop(e);
    if (this.moving) { for (const p of this.moving.parts) p.orig.destroy(); this.moving.free?.(); this.moving = null; }
    this.sel?.tex.destroy(); this.sel = null; this.onMask = false;
    for (const l of this.layers) this.bin(l);
    for (const k of ['composer', 'stroke', 'tail', 'tone', 'below', 'above', 'belowT', 'aboveT', 'wet', 'smear', 'oil', 'ink']) { this[k]?.destroy(); this[k] = null; }
    this.layers = []; this.live = null; this.tailOn = false;
    this.unsnap(); this.unfilm(); this.front?.destroy(); this.front = this.part = null;
  }
  makeLayer({ id = uid(), name = 'Layer', opacity = 1, visible = true, blend = 'normal', group = false, open = true, parent = null, clip = false, lock = false, offFilm = false, mask = null, adjust = null, vec = null } = {}) { // offFilm: left out of the time-lapse
    adjust = group ? null : cleanAdjust(adjust);
    const bare = group || !!adjust; // no paint of its own
    return { bare, adjust, vec: bare ? null : cleanVec(vec), id, name, opacity, visible, blend, group, open, parent, clip, lock, offFilm, mask: mask && this.makeMask(mask.id), tex: bare ? this.blank : this.tex(this.w, this.h, 'rgba16float'), used: new Set(), dirty: new Set(), high: null, raised: new Set() }; // high, raised: how thick oil paint is, and the tiles that have some
  }
  bin(l) { if (!l.bare) l.tex.destroy(); l.high?.destroy(); l.mask?.tex.destroy(); }
  comp() { return this.composer = this.composer || new Composer(this); }
  get limit() { return maxLayers(this.w, this.h); }
  get layer() { return this.layers[this.active]; }
  setPaper(p) { this.paper = p; this.seenAll = true; this.paperMap = this.map(p.type); if (this.wet) { this.wet.paper(); this.wet.show(); this.dirty = true; } }
  isWet(l) { return !!l && this.wet?.own?.layer === l; }
  look(l) { return this.isWet(l) ? this.wet.view : l.tex; } // the layer as it appears, wet paint included
  marked(l) { return l.used.size > 0 || this.isWet(l); }
  // some: only these places look different, and nothing else does.
  changed(tiles, some = false) { for (const t of tiles) this.seen.add(t); if (!this.plain) this.comp().touch(tiles); if (some) this.nearTiles(tiles); else this.dirty = true; }
  // While you paint, only the part of the screen around the brush is drawn again (see render). dirty: all of it. part: a box on the picture.
  near(b) { if (b) this.part = this.part ? [Math.min(b[0], this.part[0]), Math.min(b[1], this.part[1]), Math.max(b[2], this.part[2]), Math.max(b[3], this.part[3])] : [...b]; }
  nearTiles(tiles) { let b = null; for (const t of tiles) { const [x, y] = t.split(',').map(Number); b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + 1), Math.max(b[3], y + 1)] : [x, y, x + 1, y + 1]; } this.near(b?.map(v => v * TILE)); }

  // Flattened copies of what is under and over the layer you are drawing on, so the
  // cost of a stroke does not grow with the number of layers.
  compose() {
    this.seenAll = true;
    if (this.wet?.own && !this.isWet(this.layer)) this.wet.rest();
    if (!this.plain) { // groups, masks, clipping or other blend modes: see compose.js
      for (const k of ['below', 'above', 'belowT', 'aboveT']) { this[k]?.destroy(); this[k] = null; }
      this.comp().refresh(); this.dirty = true; return;
    }
    this.composer?.destroy(); this.composer = null;
    const enc = this.dev.createCommandEncoder();
    const flat = (key, list) => {
      const T = key + 'T';
      list = list.filter(l => l.visible && l.opacity > 0 && this.marked(l));
      const mul = list.some(l => l.blend === 'multiply');
      if (!mul) { this[T]?.destroy(); this[T] = null; }
      if (!list.length) { this[key]?.destroy(); this[key] = null; return; }
      this[key] = this[key] || this.tex(this.w, this.h, 'rgba16float');
      if (mul) this[T] = this[T] || this.tex(this.w, this.h, 'rgba16float');
      this.flatten(enc, list, this[key], this[T]);
    };
    flat('below', this.layers.slice(0, this.active)); flat('above', this.layers.slice(this.active + 1));
    this.dev.queue.submit([enc.finish()]);
    this.dirty = true;
  }
  flatten(enc, list, C, T) {
    const clear = (t, v) => ({ view: t.v, loadOp: 'clear', storeOp: 'store', clearValue: [v, v, v, v] });
    const p = enc.beginRenderPass({ colorAttachments: [clear(C, 0), ...(T ? [clear(T, 1)] : [])] });
    for (const l of list) {
      const u = this.uni([l.opacity, l.blend === 'multiply' ? 1 : 0, 0, 0]);
      for (const k of T ? ['filter', 'plus'] : ['layer']) { p.setPipeline(this.pipe[k]); p.setBindGroup(0, this.bind(k, [u, this.look(l).v])); p.draw(3); }
    }
    p.end();
  }

  /* ---------- live stroke ---------- */
  textureUni(b, off, sel = this.sel, over = [0, 0, 0, 0, 0, 0]) {
    const p = this.paper;
    return new Float32Array([p.on && b.paperOn !== false ? p.amount * (b.bite ?? 1) : 0, p.scale * (b.tooth || 1), b.grainOn ? b.grain : 0, b.grainScale, off[0], off[1], b.width || 0.9, sel ? 1 : 0, b.inky ? 1 : b.even ? 0.25 : 0, creep(b), ...over]);
  }
  // many: the patch of colours to paint with, if there are several (see many.js)
  begin(brush, color, many = null) {
    this.pre = [];
    if (!(this.onMask && this.layer.mask)) { if (brush.kind === 'vector') this.pre.push(...this.kindOfLayer(true)); else if (['pencil', 'water', 'oil'].includes(brush.kind)) this.pre.push(...this.kindOfLayer(false)); }
    if (this.layer.vec && brush.kind === 'eraser' && !this.onMask) brush = { ...brush, soft: 0, flow: 1, pFlow: 0, jFlow: 0, opacity: 1, tip: null, grainOn: false, paperOn: false, scatter: 0, count: 1, inky: false }; // things are rubbed out cleanly
    const several = many;
    if (!many || !['pencil', 'water'].includes(brush.kind) || brush.clean || brush.lift || (this.onMask && this.layer.mask)) { many = null; this.ink?.destroy(); this.ink = null; }
    else { this.ink = this.ink || new Ink(this, this.w, this.h); this.ink.begin(many, color); }
    if (brush.kind !== 'smudge') { this.smear?.destroy(); this.smear = null; }
    if (brush.kind !== 'oil') { this.oil?.destroy(); this.oil = null; }
    if (brush.kind === 'water') return this.beginWet(brush, color);
    if (this.isWet(this.layer)) this.pre.push(this.dryNow()); // pencil, eraser and smudge work on dry paint
    if (brush.kind === 'smudge') return this.beginSmudge(brush);
    if (brush.kind === 'oil') return this.beginOil(brush, color, several);
    // Brush texture shifts with each stroke, so passes build up. Paper texture stays put, as real paper does.
    // Even pencils keep it in place too, so going over a firm mark finds the same grains and changes nothing.
    const erase = brush.kind === 'eraser', onMask = this.onMask && this.layer.mask, l = this.layer;
    // On a mask, brushes bring the layer back and the eraser hides it.
    this.live = { brush, color: [...(onMask ? [0, 0, 0] : color), brush.dark * brush.opacity], tiles: new Set(), target: onMask || l, mode: erase !== !!onMask ? 2 : l.lock && !onMask && !l.vec ? 3 : 1, ink: this.ink, vec: l.vec && !onMask ? [] : null };
    this.region = null; this.tailBox = null;
    this.under = { v: this.live.target.tex.v, ink: this.ink }; // what a pencil finds there decides how much darker it can make it
    this.dev.queue.writeBuffer(this.resUni, 0, this.textureUni(brush, brush.even ? [0, 0] : [Math.random() * 1024, Math.random() * 1024], this.sel, fills(brush) && !onMask ? [brush.dark, this.live.mode === 3 ? 1 : 0, ...color, this.ink ? 1 : 0] : undefined));
    this.dirty = true;
  }
  drawDabs(enc, view, buf, uni, dabs, load, brush, ink = null) {
    const t = brush && this.tipOf(brush), pipe = brush?.inky ? (t ? 'nibPrint' : 'nib') : brush?.even ? (t ? 'nibPrint' : 'dabEven') : t ? 'print' : 'dab';
    if (dabs.length) {
      const f = new Float32Array(dabs.length * 8);
      dabs.forEach((v, i) => f.set(v, i * 8));
      this.dev.queue.writeBuffer(buf, 0, f);
    }
    const p = this.pass(enc, view, load);
    if (dabs.length) { p.setPipeline(this.pipe[pipe]); p.setBindGroup(0, this.bind(pipe, t ? [uni, buf, t.v, this.mipped] : [uni, buf])); p.draw(4, dabs.length); }
    p.end();
    ink?.mark(enc, buf, dabs.length, load === 'clear');
  }
  draw(dabs) {
    if (!this.live || !dabs.length) return;
    if (this.live.smudge) return this.drawSmudge(dabs);
    if (this.live.wet) return this.drawWet(dabs);
    this.noteVec(dabs);
    const far = creep(this.live.brush); for (const v of dabs) this.touch(this.live.tiles, v[0], v[1], reach(v) + 2 + far);
    this.region = this.box(dabs, this.region);
    for (let i = 0; i < dabs.length; i += MAX_DABS) {
      const enc = this.dev.createCommandEncoder();
      this.drawDabs(enc, this.stroke.v, this.dabBuf, this.dabUni, dabs.slice(i, i + MAX_DABS), 'load', this.live.brush, this.live.ink);
      this.dev.queue.submit([enc.finish()]);
    }
    this.near(this.box(dabs, null));
  }
  // Replaces everything in the live stroke. Not for wet paint, which has already moved.
  restroke(dabs) {
    const s = this.live; if (!s || s.wet) return;
    const was = new Set(s.tiles); if (s.vec) s.vec = []; this.wipe(); s.tiles.clear(); this.changed(was); this.draw(dabs);
  }
  drawTail(dabs) {
    if ((!dabs.length && !this.tailOn) || this.live?.wet) return;
    const enc = this.dev.createCommandEncoder();
    this.drawDabs(enc, this.tail.v, this.tailBuf, this.dabUni, dabs.slice(0, MAX_DABS), 'clear', this.live?.brush, this.live?.ink);
    this.dev.queue.submit([enc.finish()]);
    this.tailOn = dabs.length > 0;
    const b = this.box(dabs, null); this.near(b); this.near(this.tailBox);
    for (const x of [b, this.tailBox]) if (x) this.region = this.region ? [Math.min(x[0], this.region[0]), Math.min(x[1], this.region[1]), Math.max(x[2], this.region[2]), Math.max(x[3], this.region[3])] : x;
    this.tailBox = b;
  }
  box(dabs, b) {
    b = b ? [...b] : [1e9, 1e9, -1e9, -1e9]; const far = 3 + creep(this.live?.brush);
    for (const v of dabs) { const r = reach(v) + far; if (v[0] - r < b[0]) b[0] = v[0] - r; if (v[1] - r < b[1]) b[1] = v[1] - r; if (v[0] + r > b[2]) b[2] = v[0] + r; if (v[1] + r > b[3]) b[3] = v[1] + r; }
    return b[2] < b[0] ? null : b;
  }
  resolve(enc) { // refresh the tone wherever the stroke changed
    const b = this.region;
    this.region = null;
    if (!b) return;
    const x = Math.max(0, Math.floor(b[0])), y = Math.max(0, Math.floor(b[1])), w = Math.min(this.w, Math.ceil(b[2])) - x, h = Math.min(this.h, Math.ceil(b[3])) - y;
    if (w <= 0 || h <= 0) return;
    this.ink?.join(enc, x, y, w, h);
    const p = this.pass(enc, this.tone.v);
    p.setPipeline(this.pipe.resolve); p.setBindGroup(0, this.bind('resolve', [this.resUni, this.stroke.v, this.tail.v, this.paperMap.v, this.grainOf(this.live ? this.live.brush : this.lastBrush).v, this.repeat, this.sel?.tex.v || this.blank1.v, this.under.v, this.under.ink?.out.v || this.blank.v]));
    p.setScissorRect(x, y, w, h); p.draw(3); p.end();
    if (!this.plain) { const near = new Set(); for (let j = Math.floor(y / TILE); j * TILE < y + h; j++) for (let i = Math.floor(x / TILE); i * TILE < x + w; i++) near.add(i + ',' + j); this.changed(near, true); }
  }
  touch(set, x, y, r) {
    const X = Math.ceil(this.w / TILE) - 1, Y = Math.ceil(this.h / TILE) - 1;
    const x0 = Math.max(0, Math.floor((x - r) / TILE)), x1 = Math.min(X, Math.floor((x + r) / TILE));
    const y0 = Math.max(0, Math.floor((y - r) / TILE)), y1 = Math.min(Y, Math.floor((y + r) / TILE));
    for (let b = y0; b <= y1; b++) for (let a = x0; a <= x1; a++) set.add(a + ',' + b);
  }
  commit() {
    const s = this.live;
    if (!s) return;
    if (s.smudge) return this.commitSmudge();
    if (s.wet) return this.commitWet();
    this.drawTail([]);
    this.live = null; this.lastBrush = s.brush;
    if (s.vec) { const to = this.afterStroke(s); if (to !== s.target.vec) this.recordAll(this.vecStep(s.target, to)); else this.recordAll(); this.changed(s.tiles); this.wipe(); this.onchange(); return; }
    const l = s.target, k = [, 'paint', 'erase', 'inside'][s.mode] + (s.ink ? 'Many' : '');
    const tiles = s.mode > 1 ? [...s.tiles].filter(t => l.used.has(t)) : [...s.tiles];
    if (tiles.length) {
      this.recordAll(this.snapshot(l, tiles));
      const enc = this.dev.createCommandEncoder();
      this.resolve(enc);
      const p = this.pass(enc, l.tex.v);
      p.setPipeline(this.pipe[k]); p.setBindGroup(0, this.bind(k, [this.uni(s.color), this.tone.v, ...(s.ink ? [s.ink.out.v] : [])]));
      for (const t of tiles) { const [x, y, w, h] = this.rect(t); p.setScissorRect(x, y, w, h); p.draw(3); }
      p.end();
      this.dev.queue.submit([enc.finish()]);
      for (const t of tiles) { l.used.add(t); l.dirty.add(t); }
    }
    this.changed(s.tiles);
    if (tiles.length); else if (this.pre?.length) this.recordAll();
    this.wipe();
    this.onchange();
  }
  // One undo step for the stroke and anything it caused first, such as drying the paint under it.
  recordAll(...more) {
    const list = [...this.pre || [], ...more];
    this.pre = null;
    if (list.length) this.record(list.length > 1 ? { kind: 'group', list, bytes: list.reduce((a, e) => a + e.bytes, 0) } : list[0]);
  }
  cancel() {
    const s = this.live, pre = this.pre;
    this.live = this.pre = null;
    if (!s) return;
    if (!s.wet) { this.wipe(); this.changed(s.tiles); }
    for (const e of [...(s.smudge ? [...s.snaps].reverse() : s.wet ? [s.entry] : []), ...[...pre].reverse()]) this.drop(this.step(e, -1));
    if (s.smudge) s.by.forget?.();
    if (s.wet || pre.length) this.compose();
  }

  /* ---------- smudge ---------- */
  // Works straight on the layer. Each tile is kept as it was before the stroke first reaches it, for undo.
  beginSmudge(brush) {
    const l = this.onMask && this.layer.mask || this.layer;
    this.smear = this.smear || new Smudge(this, this.w, this.h);
    this.smear.begin(brush, { sel: this.sel?.tex, lock: l === this.layer && l.lock });
    this.live = { wet: true, smudge: true, by: this.smear, brush, target: l, tiles: new Set(), snaps: [] };
    this.dirty = true;
  }
  // Oil paint goes about it the same way, and also keeps how thick the paint is.
  beginOil(brush, color, many) {
    const l = this.layer;
    this.raise(l); this.oil = this.oil || new Oil(this, this.w, this.h);
    this.oil.begin(brush, { layer: l, color, many, sel: this.sel?.tex, lock: l.lock });
    this.live = { wet: true, smudge: true, by: this.oil, brush, target: l, tiles: new Set(), snaps: [] };
    this.dirty = true;
  }
  raise(l) { return l.high = l.high || relief(this, this.w, this.h); }
  // Paint moved or replaced by something else keeps its look, but its ridges are now only a picture of ridges.
  settle(l, tiles) { if (!l.high) return; const z = new Float32Array(TILE * TILE); for (const t of tiles) if (l.raised.delete(t)) { const [x, y, w, h] = this.rect(t); this.dev.queue.writeTexture({ texture: l.high, origin: [x, y] }, z, { bytesPerRow: TILE * 4 }, [w, h]); } }
  drawSmudge(dabs) {
    const { target: l, tiles, snaps, by } = this.live, near = new Set(), oil = by === this.oil, R = oil ? 0 : by.R + 1;
    for (const v of dabs) this.touch(near, v[0], v[1], R || Math.hypot(v[2], v[3]) + 4);
    const fresh = [...near].filter(t => !tiles.has(t));
    if (fresh.length) { snaps.push(this.snapshot(l, fresh)); by.load(l.tex, fresh.map(t => this.rect(t))); for (const t of fresh) tiles.add(t); }
    by.paint(dabs);
    let where = [...near].map(t => this.rect(t));
    if (oil) { // only where the brush has been, so the rest is not touched at all
      const b = [1e9, 1e9, -1e9, -1e9]; for (const v of dabs) { const r = Math.hypot(v[2], v[3]) + 3; b[0] = Math.min(b[0], v[0] - r); b[1] = Math.min(b[1], v[1] - r); b[2] = Math.max(b[2], v[0] + r); b[3] = Math.max(b[3], v[1] + r); }
      where = where.map(([x, y, w, h]) => { const X = Math.max(x, Math.floor(b[0])), Y = Math.max(y, Math.floor(b[1])); return [X, Y, Math.min(x + w, Math.ceil(b[2])) - X, Math.min(y + h, Math.ceil(b[3])) - Y]; });
      for (const t of near) l.raised.add(t);
    }
    by.store(l.tex, where);
    for (const t of near) { l.used.add(t); l.dirty.add(t); }
    this.changed(near, true);
  }
  commitSmudge() { const s = this.live; this.live = null; this.recordAll(...s.snaps); this.onchange(); }

  /* ---------- watercolour ---------- */
  ensureWet() { if (!this.wet) { this.wet = new Wet(this, this.w, this.h); this.wet.paper(); } return this.wet; }
  beginWet(brush, color) {
    const w = this.ensureWet(), l = this.layer;
    if (w.own && !this.isWet(l)) { this.pre.push(this.dryNow()); this.compose(); }
    if (l.blend === 'normal' && !this.marked(l)) this.pre.push(this.act(() => this.blendTo(l, 'multiply'), () => this.blendTo(l, 'normal'))); // paint on a fresh layer lets the drawing below show through
    const entry = { kind: 'wet', own: w.own, chunks: [], has: new Set(), bytes: 0 };
    if (!w.own) { w.claim(l); w.adopt(); }
    this.live = { wet: true, brush, entry };
    this.remember(entry, w.active.keys());
    w.guard(this.sel, l.lock ? this.look(l) : null);
    w.begin(brush, color, this.ink);
    this.dirty = true;
  }
  remember(entry, tiles) { // keep each tile as it was before this stroke first reached it
    const fresh = [...tiles].filter(t => !entry.has.has(t));
    if (!fresh.length) return;
    const c = this.wet.grab(fresh);
    for (const t of fresh) entry.has.add(t);
    entry.chunks.push(c); entry.bytes += c.bytes;
  }
  drawWet(dabs) {
    const near = new Set();
    for (const v of dabs) this.touch(near, v[0], v[1], Math.max(v[2], v[3]) + REACH);
    this.remember(this.live.entry, near);
    this.wet.wake(near);
    this.wet.paint(dabs);
    this.changed(near, true);
  }
  commitWet() { const s = this.live; this.live = null; this.recordAll(s.entry); this.onchange(); }
  // Called once per screen update. Returns true while paint is still moving.
  flow(steps) {
    if (!this.wet?.busy) return false;
    this.changed([...this.wet.active.keys()], true); this.wet.tick(steps);
    if (!this.wet.busy) { this.dirty = true; if (!this.live) this.onchange(); } // the glint of standing water goes
    return true;
  }
  // Fixes the wet paint into its layer. The picture looks exactly the same afterwards.
  dryNow() {
    const w = this.wet, l = w.own.layer;
    w.rest();
    const tiles = [...w.used], entry = { kind: 'wet', own: w.own, chunks: [], has: new Set(), bytes: 0 };
    if (!tiles.length) { w.empty(); return entry; }
    this.remember(entry, tiles);
    const snap = this.snapshot(l, tiles), enc = this.dev.createCommandEncoder();
    for (const t of tiles) { const [x, y, a, b] = this.rect(t); enc.copyTextureToTexture({ texture: w.view, origin: [x, y] }, { texture: l.tex, origin: [x, y] }, [a, b]); l.used.add(t); l.dirty.add(t); }
    this.dev.queue.submit([enc.finish()]);
    w.empty(); this.changed(tiles);
    return { kind: 'group', list: [entry, snap], bytes: snap.bytes + entry.bytes };
  }
  // auto: dried by itself, so undo should take back the last stroke rather than the drying.
  dry(auto = false) {
    if (!this.wet?.own || this.live) return false;
    const e = this.dryNow(), last = auto && !this.redoStack.length && this.undoStack.pop();
    this.record(last ? { kind: 'group', list: [last, e], bytes: last.bytes + e.bytes } : e);
    this.compose(); this.onchange();
    return true;
  }
  swapWet(e) {
    const w = this.ensureWet(), now = { kind: 'wet', own: w.own, chunks: [], has: new Set(), bytes: 0 };
    for (const t of w.active.keys()) if (!e.has.has(t)) w.active.set(t, Math.min(w.active.get(t), 1));
    this.remember(now, e.has);
    for (const c of e.chunks) { w.put(c); c.atlas.forEach(t => t.destroy()); }
    const same = w.own === e.own;
    w.own = e.own;
    if (!w.own) { w.active.clear(); w.used.clear(); w.dirty.clear(); w.lists(); return now; }
    this.active = Math.max(0, this.layers.indexOf(w.own.layer));
    if (!same) w.adopt();
    w.wake(e.has); w.show();
    return now;
  }
  wipe() {
    const enc = this.dev.createCommandEncoder();
    this.pass(enc, this.stroke.v, 'clear').end(); this.pass(enc, this.tail.v, 'clear').end(); this.pass(enc, this.tone.v, 'clear').end();
    if (this.live?.ink) this.ink.wipe();
    this.dev.queue.submit([enc.finish()]);
    this.tailOn = false; this.region = this.tailBox = null; this.dirty = true;
  }

  /* ---------- undo ---------- */
  rect(t) { const [a, b] = t.split(',').map(Number), x = a * TILE, y = b * TILE; return [x, y, Math.min(TILE, this.w - x), Math.min(TILE, this.h - y)]; }
  snapshot(layer, tiles) {
    const rows = Math.min(tiles.length, 16), cols = Math.ceil(tiles.length / rows);
    const atlas = this.tex(cols * TILE, rows * TILE, 'rgba16float'), enc = this.dev.createCommandEncoder();
    tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); enc.copyTextureToTexture({ texture: layer.tex, origin: [x, y] }, { texture: atlas, origin: [Math.floor(i / rows) * TILE, (i % rows) * TILE] }, [w, h]); });
    let high = null, up = layer.raised ? tiles.filter(t => layer.raised.has(t)) : []; // and how thick the paint was, where there was any
    if (up.length) { high = this.tex(cols * TILE, rows * TILE, 'r32float'); this.copyHigh(enc, layer.high, high, tiles, rows, true); }
    this.dev.queue.submit([enc.finish()]);
    return { kind: 'tiles', layer, tiles, atlas, rows, high, up, bytes: cols * rows * TILE * TILE * (BPP + (high ? 4 : 0)) };
  }
  copyHigh(enc, from, to, tiles, rows, out) { tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t), a = [x, y], b = [Math.floor(i / rows) * TILE, (i % rows) * TILE]; enc.copyTextureToTexture({ texture: from, origin: out ? a : b }, { texture: to, origin: out ? b : a }, [w, h]); }); }
  swap(e) { // put the snapshot back, keeping what it replaces so it can be swapped again
    const now = this.snapshot(e.layer, e.tiles), enc = this.dev.createCommandEncoder();
    e.tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); enc.copyTextureToTexture({ texture: e.atlas, origin: [Math.floor(i / e.rows) * TILE, (i % e.rows) * TILE] }, { texture: e.layer.tex, origin: [x, y] }, [w, h]); e.layer.dirty.add(t); e.layer.used.add(t); });
    if (e.high) { this.raise(e.layer); this.copyHigh(enc, e.high, e.layer.high, e.tiles, e.rows, false); for (const t of e.tiles) e.layer.raised.delete(t); for (const t of e.up) e.layer.raised.add(t); }
    else if (now.high) this.settle(e.layer, e.tiles);
    this.dev.queue.submit([enc.finish()]);
    e.atlas.destroy(); e.high?.destroy();
    return now;
  }
  record(e) {
    const lost = this.redoStack;
    this.redoStack = [];
    this.undoStack.push(e);
    for (const r of lost) this.drop(r);
    let sum = this.undoStack.reduce((a, x) => a + (x.bytes || 0), 0);
    while (this.undoStack.length > 1 && (this.undoStack.length > UNDO_STEPS || sum > UNDO_BUDGET)) { const o = this.undoStack.shift(); sum -= o.bytes || 0; this.drop(o); }
  }
  drop(e) {
    if (e.kind === 'tiles') { e.atlas.destroy(); e.high?.destroy(); }
    else if (e.kind === 'wet') e.chunks.forEach(c => c.atlas.forEach(t => t.destroy()));
    else if (e.kind === 'group') e.list.forEach(x => this.drop(x));
    else for (const l of e.held || []) { // a mask counts as held by the layer that has it
      const alive = x => this.layers.some(y => y === x || y.mask === x) || [...this.undoStack, ...this.redoStack].some(s => this.holds(s, x));
      if (!l.bare && !alive(l)) { l.tex.destroy(); l.high?.destroy(); }
      if (l.mask && !alive(l.mask)) l.mask.tex.destroy();
    }
  }
  holds(e, l) { return e.kind === 'group' ? e.list.some(x => this.holds(x, l)) : !!e.held?.some(x => x === l || x.mask === l); }
  step(e, dir) {
    if (e.kind === 'tiles') { const i = this.layers.findIndex(l => l === e.layer || l.mask === e.layer); if (i >= 0) { this.active = i; this.onMask = !!e.layer.isMask; } return this.swap(e); }
    if (e.kind === 'wet') return this.swapWet(e);
    if (e.kind === 'group') { const L = dir < 0 ? [...e.list].reverse() : e.list, done = L.map(x => this.step(x, dir)); return { ...e, list: dir < 0 ? done.reverse() : done }; }
    e[dir < 0 ? 'undo' : 'redo']();
    return e;
  }
  undo() { this.endMove(false); this.endSketch(false); this.cancel(); const e = this.undoStack.pop(); if (!e) return false; this.redoStack.push(this.step(e, -1)); this.compose(); this.onchange(); return true; }
  redo() { this.endMove(false); this.endSketch(false); this.cancel(); const e = this.redoStack.pop(); if (!e) return false; this.undoStack.push(this.step(e, 1)); this.compose(); this.onchange(); return true; }

  /* ---------- layers ---------- */
  act(redo, undo, held) { redo(); const e = { kind: 'op', redo, undo, held, bytes: 0 }; return e; }
  finish(e) { this.record(e); this.compose(); this.onchange(); }

  /* ---------- showing and exporting ---------- */
  showData(inv, scale, o) {
    const l = this.layer, whole = !this.plain, s = this.live && !this.live.wet && !o.still && !whole ? this.live : null, p = this.paper;
    const n = o.n || Math.max(1, Math.min(6, Math.ceil(1 / scale / 1.6)));
    return new Float32Array([inv.a, inv.b, inv.c, inv.d, inv.x, inv.y, this.w, this.h, ...(s ? s.color : [0, 0, 0, 0]),
      ...p.color, 1, ...(o.desk ? [...o.desk, 1] : [0, 0, 0, 0]),
      s ? s.mode : 0, whole ? 1 : l.visible ? l.opacity : 0, p.on && p.show ? Math.min(1.4, p.amount * 1.2) : 0, p.scale, n, o.clear ? 1 : 0, scale, (!whole && l.blend === 'multiply' ? 1 : 0) + (this.belowT ? 2 : 0) + (this.aboveT ? 4 : 0) + (o.desk && this.wet?.busy && this.isWet(l) && l.visible ? 8 : 0) + (o.desk && this.sel && (!this.moving || this.moving.warp) ? 16 : 0) + (s?.ink ? 32 : 0)]);
  }
  showPass(enc, pipe, view, uni, near, only, cut, load = 'clear') { // cut: [w, h] from the corner, or [x, y, w, h]
    const src = only ? (only.v ? only : this.look(only)) : this.plain ? this.look(this.layer) : this.comp().current();
    const p = this.pass(enc, view, load), z = this.blank.v;
    p.setPipeline(this.pipe[pipe]);
    p.setBindGroup(0, this.bind(pipe, [uni, near ? this.nearest : this.linear, this.repeat, only ? z : this.below?.v || z, src.v, only ? z : this.above?.v || z, only ? this.blank1.v : this.tone.v, this.paperMap.v, only ? z : this.belowT?.v || z, only ? z : this.aboveT?.v || z, !only && this.wet?.own ? this.wet.A[this.wet.a].v : z, this.sel?.tex.v || this.blank1.v, !only && this.live?.ink ? this.live.ink.out.v : z]));
    if (cut) p.setScissorRect(...(cut.length > 2 ? cut : [0, 0, ...cut]));
    p.draw(3); p.end();
  }
  // The screen has to be handed a whole new picture every time. While paint is going down, a copy of the last one is kept,
  // the place around the brush is worked out again in it, and the rest is only copied. moved: the view is not where it was.
  render(view, desk, moved = true) {
    const W = this.canvas.width, H = this.canvas.height, busy = !!this.live || !!this.wet?.busy, part = this.part;
    let whole = this.dirty || moved, cut = null;
    this.dirty = false; this.part = null;
    if (this.front && (!busy || this.front.width !== W || this.front.height !== H)) { if (!busy) this.frontOld = true; else { this.front.destroy(); this.front = null; } }
    if (busy && !this.front) { this.front = this.tex(W, H, this.fmt); whole = true; }
    if (this.frontOld && busy) { whole = true; this.frontOld = false; }
    if (!whole && busy) {
      const P = part && [[part[0], part[1]], [part[2], part[1]], [part[0], part[3]], [part[2], part[3]]].map(p => view.toScreen(...p)), pad = 3 + 10 * view.s; // standing water shows a few pixels further
      const lo = i => Math.max(0, Math.floor(Math.min(...P.map(p => p[i])) - pad)), hi = (i, m) => Math.min(m, Math.ceil(Math.max(...P.map(p => p[i])) + pad)), x = P ? lo(0) : 0, y = P ? lo(1) : 0;
      cut = P ? [x, y, hi(0, W) - x, hi(1, H) - y] : [0, 0, 0, 0];
    }
    this.dev.queue.writeBuffer(this.showUni, 0, this.showData(view.inverse(), view.s, { desk }));
    let enc = this.dev.createCommandEncoder();
    if (this.live) { this.resolve(enc); if (!this.plain) this.dev.queue.submit([enc.finish()]), enc = this.dev.createCommandEncoder(); }
    if (!cut || (cut[2] > 0 && cut[3] > 0)) {
      const to = this.ctx.getCurrentTexture().createView();
      this.showPass(enc, 'screen', busy ? this.front.v : to, this.showUni, view.s >= 3, null, cut, cut ? 'load' : 'clear');
      if (busy) { const p = this.pass(enc, to, 'clear'); p.setPipeline(this.pipe.again); p.setBindGroup(0, this.bind('again', [this.front.v])); p.draw(3); p.end(); }
    }
    this.dev.queue.submit([enc.finish()]);
  }
  // Part of a small copy of the picture, for the time-lapse: as it is now, a stroke in progress included.
  // One texture and one buffer are used over and over. While they are busy, or if alone is set, the copy gets its own.
  async snap([x, y, w, h], k, W, H, alone = false) {
    const make = () => ({ W, H, t: this.tex(W, H, 'rgba8unorm'), b: this.dev.createBuffer({ size: Math.ceil(W / 64) * 256 * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) });
    if (this.snaps?.out) alone = true; else if (!alone && this.snaps && (this.snaps.W !== W || this.snaps.H !== H)) this.unsnap();
    const s = alone ? make() : this.snaps ||= make(), row = Math.ceil(w / 64) * 256, data = this.showData({ a: 1 / k, b: 0, c: 0, d: 1 / k, x: x / k, y: y / k }, k, {}), only = this.layers.some(l => l.offFilm) ? this.filmed([x / k, y / k, (x + w) / k, (y + h) / k], 3 + 2 / k) : this.unfilm();
    if (only) { data[20] = 0; data[21] = 1; data[27] = 0; } // already put together
    const uni = this.uni(data), enc = this.dev.createCommandEncoder();
    s.out = true;
    this.showPass(enc, 'file', s.t.v, uni, false, only, [w, h]);
    enc.copyTextureToBuffer({ texture: s.t }, { buffer: s.b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]); uni.destroy();
    await s.b.mapAsync(GPUMapMode.READ, 0, row * h);
    const buf = s.b.getMappedRange(0, row * h).slice(0);
    if (alone) { s.t.destroy(); s.b.destroy(); } else { s.b.unmap(); s.out = false; }
    return { buf, row };
  }
  unsnap() { this.snaps?.t.destroy(); this.snaps?.b.destroy(); this.snaps = null; }
  // The picture without the layers that are kept out of the time-lapse. Only the part that is needed is put together.
  filmed([x0, y0, x1, y1], pad) {
    if (!this.filmComp) { this.filmComp = new Composer(this); this.filmComp.film = true; this.filmT = this.tex(this.w, this.h, 'rgba16float'); }
    const lo = v => Math.max(0, Math.floor((v - pad) / TILE)), hi = (v, m) => Math.min(Math.ceil(m / TILE), Math.ceil((v + pad) / TILE)), tiles = [];
    for (let y = lo(y0); y < hi(y1, this.h); y++) for (let x = lo(x0); x < hi(x1, this.w); x++) tiles.push(x + ',' + y);
    this.filmComp.render(this.filmT, this.children(null), { tiles });
    return this.filmT;
  }
  unfilm() { this.filmComp?.destroy(); this.filmT?.destroy(); this.filmComp = this.filmT = null; return null; }
  // Pixels of the picture as plain RGBA bytes. origin and k choose the area and zoom.
  async pixels(w, h, { origin = [0, 0], k = 1, clear = false, only = null, deep = false } = {}) { // only: one layer, group or mask by itself. deep: 16 bits a channel
    const t = this.tex(w, h, deep ? 'rgba16float' : 'rgba8unorm'), inv = { a: 1 / k, b: 0, c: 0, d: 1 / k, x: origin[0], y: origin[1] };
    const data = this.showData(inv, k, { clear, still: true });
    let temp = null;
    if (only?.group || (!only && clear && !this.plain)) { temp = this.tex(this.w, this.h, 'rgba16float'); this.comp().render(temp, this.children(only), { paper: false, still: true }); only = temp; }
    if (only) { data[20] = 0; data[21] = 1; data[27] = 0; } // just the pixels, without the layer's own opacity or blending
    const enc = this.dev.createCommandEncoder();
    this.showPass(enc, deep ? 'deep' : 'file', t.v, this.uni(data), false, only);
    const size = deep ? 8 : 4, row = Math.ceil(w * size / 256) * 256, b = this.dev.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]);
    temp?.destroy(); // only once the copy is on its way
    await b.mapAsync(GPUMapMode.READ);
    if (deep) { const v = new Uint16Array(b.getMappedRange()), out = new Uint16Array(w * h * 3), T = halfTable(); for (let y = 0, o = 0; y < h; y++) for (let x = 0, i = y * row / 2; x < w; x++, i += 4) { out[o++] = T[v[i]]; out[o++] = T[v[i + 1]]; out[o++] = T[v[i + 2]]; } b.destroy(); t.destroy(); return out; }
    const src = new Uint8Array(b.getMappedRange()), out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) out.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
    b.destroy(); t.destroy();
    if (clear) for (let i = 0; i < out.length; i += 4) { const a = out[i + 3]; if (a && a < 255) { out[i] = out[i] * 255 / a; out[i + 1] = out[i + 1] * 255 / a; out[i + 2] = out[i + 2] * 255 / a; } }
    return out;
  }
  // from: one layer. Its own colour is taken, whatever its opacity, blending, mask or the layers over it. Null where it is empty.
  async pick(x, y, from = null) { const p = await this.pixels(1, 1, { origin: [Math.floor(x), Math.floor(y)], ...(from && { only: from, clear: true }) }); return from && p[3] < 8 ? null : [p[0] / 255, p[1] / 255, p[2] / 255]; }

  // A sample stroke for the brush panel, using the real brush and the real paper.
  async sample(brush, dabs, w, h) {
    if (dabs.length > MAX_DABS) dabs = dabs.slice(-MAX_DABS);
    const t = this.tex(w, h, 'r16float'), tone = this.tex(w, h, 'r16float'), out = this.tex(w, h, 'rgba16float'), enc = this.dev.createCommandEncoder();
    this.drawDabs(enc, t.v, this.tailBuf, this.uni([w, h, 0, 0]), dabs, 'clear', brush);
    const r = this.pass(enc, tone.v, 'clear');
    r.setPipeline(this.pipe.resolve); r.setBindGroup(0, this.bind('resolve', [this.uni([...this.textureUni(brush, [0, 0], false)]), t.v, this.blank1.v, this.paperMap.v, this.grainOf(brush).v, this.repeat, this.blank1.v, this.blank.v, this.blank.v])); r.draw(3); r.end();
    const p = this.pass(enc, out.v, 'clear');
    p.setPipeline(this.pipe.paint); p.setBindGroup(0, this.bind('paint', [this.uni([1, 1, 1, brush.dark * brush.opacity]), tone.v])); p.draw(3); p.end();
    const row = Math.ceil(w * 8 / 256) * 256, b = this.dev.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: out }, { buffer: b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const v = new DataView(b.getMappedRange()), a = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { a[y * w + x] = 255 * half(v.getUint16(y * row + x * 8 + 6, true)); }
    b.destroy(); t.destroy(); tone.destroy(); out.destroy();
    return a;
  }

  // Smudging, tried out on some fresh paint. base: premultiplied colours, four bytes a pixel.
  async sampleSmudge(brush, strokes, w, h, base) {
    const s = new Smudge(this, w, h), row = Math.ceil(w * 8 / 256) * 256, d = this.dev, half1 = v => { if (!v) return 0; const e = Math.floor(Math.log2(v)); return (e + 15) << 10 | Math.round((v / 2 ** e - 1) * 1024); }, T = Uint16Array.from({ length: 256 }, (_, i) => half1(i / 255)), f = new Uint16Array(w * h * 4);
    for (let i = 0; i < f.length; i++) f[i] = T[base[i]];
    d.queue.writeTexture({ texture: s.work }, f, { bytesPerRow: w * 8 }, [w, h]);
    for (const dabs of strokes) { s.begin(brush, {}); s.paint(dabs); }
    const b = d.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = d.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: s.work }, { buffer: b, bytesPerRow: row }, [w, h]); d.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const v = new Uint16Array(b.getMappedRange()), out = new Uint8ClampedArray(w * h * 4), pc = this.paper.color;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * row / 2) + x * 4, o = (y * w + x) * 4, a = half(v[i + 3]); for (let j = 0; j < 3; j++) out[o + j] = 255 * (half(v[i + j]) + pc[j] * (1 - a)); out[o + 3] = 255; }
    b.destroy(); s.destroy();
    return out;
  }

  // And for oil, on canvas or over some paint that is already there.
  async sampleOil(brush, strokes, w, h, base, color, many) {
    const o = new Oil(this, w, h), layer = { tex: this.tex(w, h, 'rgba16float'), high: relief(this, w, h) }, row = Math.ceil(w * 8 / 256) * 256, d = this.dev, all = [[0, 0, w, h]], src = this.tex(w, h, 'rgba8unorm');
    d.queue.writeTexture({ texture: src }, base, { bytesPerRow: w * 4 }, [w, h]); o.layer = { high: layer.high }; o.light('lightOff', src, o.work, all);
    for (const dabs of strokes) { o.begin(brush, { layer, color, many }); o.salt = 7; o.paint(dabs); }
    o.layer = layer; o.store(layer.tex, all);
    const b = d.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = d.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: layer.tex }, { buffer: b, bytesPerRow: row }, [w, h]); d.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const v = new Uint16Array(b.getMappedRange()), out = new Uint8ClampedArray(w * h * 4), pc = this.paper.color;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * row / 2) + x * 4, k = (y * w + x) * 4, a = half(v[i + 3]); for (let j = 0; j < 3; j++) out[k + j] = 255 * (half(v[i + j]) + pc[j] * (1 - a)); out[k + 3] = 255; }
    b.destroy(); src.destroy(); layer.tex.destroy(); layer.high.destroy(); o.destroy();
    return out;
  }

  // The same for watercolour: a real wash on a scrap of the real paper, left to run for a moment.
  async sampleWet(brush, dabs, w, h, color, under) {
    const s = new Wet(this, w, h), base = this.tex(w, h, 'rgba16float'), tiles = [];
    for (let y = 0; y < s.TY; y++) for (let x = 0; x < s.TX; x++) tiles.push(x + ',' + y);
    s.base = base.v; s.paper(); s.wake(tiles);
    if (under) { s.begin({ ...under.brush }, under.color); s.paint(under.dabs); s.tick(24); }
    s.begin(brush, color);
    for (let i = 0; i < dabs.length; i += 60) { s.paint(dabs.slice(i, i + 60)); s.tick(4); }
    for (let i = 0; i < 6; i++) s.tick(24);
    const row = Math.ceil(w * 8 / 256) * 256, b = this.dev.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = this.dev.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: s.view }, { buffer: b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const v = new Uint16Array(b.getMappedRange()), out = new Uint8ClampedArray(w * h * 4), pc = this.paper.color;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * row / 2) + x * 4, o = (y * w + x) * 4, a = half(v[i + 3]); for (let j = 0; j < 3; j++) out[o + j] = 255 * pc[j] * (half(v[i + j]) + 1 - a); out[o + 3] = 255; }
    b.destroy(); base.destroy(); s.destroy();
    return out;
  }

  /* ---------- saving ---------- */
  // Runs something that uses the graphics chip and gives back [what came of it, the fault if there was one]. By itself the chip only leaves a note and hands back empty paint,
  // which must never be taken for a page with nothing on it. Everything fn asks of the chip has to be asked before it first waits.
  async careful(fn) {
    const d = this.dev; if (this.noScopes || !d.pushErrorScope) return [await fn(), null];
    let out, bad; d.pushErrorScope('out-of-memory'); d.pushErrorScope('validation');
    try { out = fn(); } finally { bad = [d.popErrorScope(), d.popErrorScope()].map(p => p.catch(() => null)); }
    const v = await out, e = await Promise.race([Promise.all(bad), new Promise(r => setTimeout(r, 3000))]);
    if (!e) this.noScopes = true; // no answer: do without from now on
    const x = e?.find(Boolean); return [v, x ? Object.assign(new Error('The graphics chip reported a fault: ' + x.message), { memory: typeof GPUOutOfMemoryError !== 'undefined' && x instanceof GPUOutOfMemoryError }) : null];
  }
  // Reads tiles as raw half-float pixels. All tiles are copied at the same instant.
  async readTiles(want) { // [{layer, tile}]
    const PER = 32, row = TILE * BPP, size = row * TILE, enc = this.dev.createCommandEncoder(), bufs = [];
    want.forEach(({ layer, tile }, i) => {
      if (i % PER === 0) bufs.push(this.dev.createBuffer({ size: size * Math.min(PER, want.length - i), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
      const [x, y, w, h] = this.rect(tile);
      enc.copyTextureToBuffer({ texture: layer.tex, origin: [x, y] }, { buffer: bufs[bufs.length - 1], offset: (i % PER) * size, bytesPerRow: row }, [w, h]);
    });
    this.dev.queue.submit([enc.finish()]);
    const out = [];
    for (const [n, b] of bufs.entries()) {
      await b.mapAsync(GPUMapMode.READ);
      const all = b.getMappedRange();
      for (let i = 0; i < Math.min(PER, want.length - n * PER); i++) {
        const words = new Uint32Array(all, i * size, size / 4);
        out.push(words.some(v => v) ? all.slice(i * size, (i + 1) * size) : null);
      }
      b.destroy();
    }
    return out;
  }
  // The thickness of oil paint, one tile at a time: 16 bits a point, high bytes first and then low ones, which pack smaller.
  async readHigh(want) { // [{layer, tile}]
    if (!want.length) return [];
    const row = TILE * 4, size = row * TILE, b = this.dev.createBuffer({ size: size * want.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = this.dev.createCommandEncoder(), n = TILE * TILE;
    want.forEach(({ layer, tile }, i) => { if (!layer.raised.has(tile)) return; const [x, y, w, h] = this.rect(tile); enc.copyTextureToBuffer({ texture: layer.high, origin: [x, y] }, { buffer: b, offset: i * size, bytesPerRow: row }, [w, h]); });
    this.dev.queue.submit([enc.finish()]); await b.mapAsync(GPUMapMode.READ);
    const all = b.getMappedRange(), out = want.map((_, i) => { const f = new Float32Array(all, i * size, n), o = new Uint8Array(n * 2); let any = 0; for (let k = 0; k < n; k++) { const v = Math.min(65535, Math.max(0, Math.round(f[k] * HIGH))); any |= v; o[k] = v >> 8; o[n + k] = v & 255; } return any ? o.buffer : null; });
    b.destroy(); return out;
  }
  writeHigh(layer, tile, data) {
    const n = TILE * TILE, f = new Float32Array(n), [x, y, w, h] = this.rect(tile); if (data.length !== n * 2) throw new Error('bad tile');
    for (let k = 0; k < n; k++) f[k] = (data[k] << 8 | data[n + k]) / HIGH;
    this.dev.queue.writeTexture({ texture: this.raise(layer), origin: [x, y] }, f, { bytesPerRow: TILE * 4 }, [w, h]); layer.raised.add(tile);
  }
  writeTile(layer, tile, data) {
    const [x, y, w, h] = this.rect(tile);
    this.dev.queue.writeTexture({ texture: layer.tex, origin: [x, y] }, data, { bytesPerRow: TILE * BPP }, [w, h]);
    layer.used.add(tile);
  }
}
Object.defineProperties(Engine.prototype, { ...Object.getOwnPropertyDescriptors(LayerActions), ...Object.getOwnPropertyDescriptors(LiquifyActions), ...Object.getOwnPropertyDescriptors(VectorActions) });
