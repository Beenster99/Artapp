// The painting engine: layers, live stroke, undo and everything that touches the graphics chip.
import { DAB, RESOLVE, COMMIT, LAYER, SHOW } from './shaders.js';
import { heightMap } from './textures.js';

export const TILE = 256;
const BPP = 8, MAX_DABS = 8192;
const LAYER_BUDGET = 600e6, UNDO_BUDGET = 350e6, UNDO_STEPS = 100;
const uid = () => Math.random().toString(36).slice(2, 10);
export const maxLayers = (w, h) => Math.max(3, Math.min(20, Math.floor(LAYER_BUDGET / (w * h * BPP)) - 2));

export class Engine {
  constructor() { this.layers = []; this.active = 0; this.undoStack = []; this.redoStack = []; this.maps = {}; this.onchange = () => {}; this.onlost = () => {}; }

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
    const rp = (m, vs, format, blend, topology = 'triangle-list') => d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: vs }, fragment: { module: m, entryPoint: 'fs', targets: [{ format, blend }] }, primitive: { topology } });
    const dab = mod(DAB), res = mod(RESOLVE), com = mod(COMMIT), lay = mod(LAYER), show = mod(SHOW);
    this.pipe = {
      dab: rp(dab, 'vs', 'r16float', build, 'triangle-strip'),
      resolve: rp(res, 'full', 'r16float'),
      paint: rp(com, 'full', 'rgba16float', over), erase: rp(com, 'full', 'rgba16float', cut),
      layer: rp(lay, 'full', 'rgba16float', over),
      screen: rp(show, 'full', this.fmt), file: rp(show, 'full', 'rgba8unorm'),
    };
    this.linear = d.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.nearest = d.createSampler({});
    this.repeat = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    const mk = (size, usage) => d.createBuffer({ size, usage: usage | U.COPY_DST });
    this.dabUni = mk(16, U.UNIFORM); this.resUni = mk(32, U.UNIFORM); this.showUni = mk(128, U.UNIFORM);
    this.dabBuf = mk(MAX_DABS * 32, U.STORAGE); this.tailBuf = mk(MAX_DABS * 32, U.STORAGE);
    this.blank = this.tex(1, 1, 'rgba16float'); this.blank1 = this.tex(1, 1, 'r16float');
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
    this.dev.queue.writeTexture({ texture: t }, heightMap(name), { bytesPerRow: 1024 }, [1024, 1024]);
    t.v = t.createView();
    return this.maps[name] = t;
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
    this.active = Math.min(active, this.layers.length - 1);
    this.compose();
  }
  close() {
    for (const e of [...this.undoStack, ...this.redoStack]) this.drop(e);
    this.undoStack = []; this.redoStack = [];
    for (const l of this.layers) l.tex.destroy();
    for (const k of ['stroke', 'tail', 'tone', 'below', 'above']) { this[k]?.destroy(); this[k] = null; }
    this.layers = []; this.live = null; this.tailOn = false;
  }
  makeLayer({ id = uid(), name = 'Layer', opacity = 1, visible = true } = {}) {
    return { id, name, opacity, visible, tex: this.tex(this.w, this.h, 'rgba16float'), used: new Set(), dirty: new Set() };
  }
  get limit() { return maxLayers(this.w, this.h); }
  get layer() { return this.layers[this.active]; }
  setPaper(p) { this.paper = p; this.paperMap = this.map(p.type); }

  // Flattened copies of what is under and over the layer you are drawing on, so the
  // cost of a stroke does not grow with the number of layers.
  compose() {
    const enc = this.dev.createCommandEncoder();
    const flat = (key, list) => {
      list = list.filter(l => l.visible && l.opacity > 0 && l.used.size);
      if (!list.length) { this[key]?.destroy(); this[key] = null; return; }
      this[key] = this[key] || this.tex(this.w, this.h, 'rgba16float');
      const p = this.pass(enc, this[key].v, 'clear');
      p.setPipeline(this.pipe.layer);
      for (const l of list) { p.setBindGroup(0, this.bind('layer', [this.uni([l.opacity, 0, 0, 0]), l.tex.v])); p.draw(3); }
      p.end();
    };
    flat('below', this.layers.slice(0, this.active)); flat('above', this.layers.slice(this.active + 1));
    this.dev.queue.submit([enc.finish()]);
    this.dirty = true;
  }

  /* ---------- live stroke ---------- */
  textureUni(b, off) {
    const p = this.paper;
    return new Float32Array([p.on ? p.amount : 0, p.scale, b.grainOn ? b.grain : 0, b.grainScale, off[0], off[1], b.width, 0]);
  }
  begin(brush, color) {
    // Brush texture shifts with each stroke, so passes build up. Paper texture stays put, as real paper does.
    this.live = { brush, color: [...color, brush.dark * brush.opacity], tiles: new Set() };
    this.region = null; this.tailBox = null;
    this.dev.queue.writeBuffer(this.resUni, 0, this.textureUni(brush, [Math.random() * 1024, Math.random() * 1024]));
    this.dirty = true;
  }
  drawDabs(enc, view, buf, uni, dabs, load) {
    if (dabs.length) {
      const f = new Float32Array(dabs.length * 8);
      dabs.forEach((v, i) => f.set(v, i * 8));
      this.dev.queue.writeBuffer(buf, 0, f);
    }
    const p = this.pass(enc, view, load);
    if (dabs.length) { p.setPipeline(this.pipe.dab); p.setBindGroup(0, this.bind('dab', [uni, buf])); p.draw(4, dabs.length); }
    p.end();
  }
  draw(dabs) {
    if (!this.live || !dabs.length) return;
    for (const v of dabs) this.touch(this.live.tiles, v[0], v[1], Math.max(v[2], v[3]) + 2);
    this.region = this.box(dabs, this.region);
    for (let i = 0; i < dabs.length; i += MAX_DABS) {
      const enc = this.dev.createCommandEncoder();
      this.drawDabs(enc, this.stroke.v, this.dabBuf, this.dabUni, dabs.slice(i, i + MAX_DABS), 'load');
      this.dev.queue.submit([enc.finish()]);
    }
    this.dirty = true;
  }
  drawTail(dabs) {
    if (!dabs.length && !this.tailOn) return;
    const enc = this.dev.createCommandEncoder();
    this.drawDabs(enc, this.tail.v, this.tailBuf, this.dabUni, dabs.slice(0, MAX_DABS), 'clear');
    this.dev.queue.submit([enc.finish()]);
    this.tailOn = dabs.length > 0; this.dirty = true;
    const b = this.box(dabs, null);
    for (const x of [b, this.tailBox]) if (x) this.region = this.region ? [Math.min(x[0], this.region[0]), Math.min(x[1], this.region[1]), Math.max(x[2], this.region[2]), Math.max(x[3], this.region[3])] : x;
    this.tailBox = b;
  }
  box(dabs, b) {
    b = b ? [...b] : [1e9, 1e9, -1e9, -1e9];
    for (const v of dabs) { const r = Math.max(v[2], v[3]) + 3; if (v[0] - r < b[0]) b[0] = v[0] - r; if (v[1] - r < b[1]) b[1] = v[1] - r; if (v[0] + r > b[2]) b[2] = v[0] + r; if (v[1] + r > b[3]) b[3] = v[1] + r; }
    return b[2] < b[0] ? null : b;
  }
  resolve(enc) { // refresh the tone wherever the stroke changed
    const b = this.region;
    this.region = null;
    if (!b) return;
    const x = Math.max(0, Math.floor(b[0])), y = Math.max(0, Math.floor(b[1])), w = Math.min(this.w, Math.ceil(b[2])) - x, h = Math.min(this.h, Math.ceil(b[3])) - y;
    if (w <= 0 || h <= 0) return;
    const p = this.pass(enc, this.tone.v);
    p.setPipeline(this.pipe.resolve); p.setBindGroup(0, this.bind('resolve', [this.resUni, this.stroke.v, this.tail.v, this.paperMap.v, this.grain.v, this.repeat]));
    p.setScissorRect(x, y, w, h); p.draw(3); p.end();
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
    this.drawTail([]);
    this.live = null;
    const l = this.layer, erase = s.brush.kind === 'eraser';
    const tiles = erase ? [...s.tiles].filter(t => l.used.has(t)) : [...s.tiles];
    if (tiles.length) {
      this.record(this.snapshot(l, tiles));
      const enc = this.dev.createCommandEncoder();
      this.resolve(enc);
      const p = this.pass(enc, l.tex.v), k = erase ? 'erase' : 'paint';
      p.setPipeline(this.pipe[k]); p.setBindGroup(0, this.bind(k, [this.uni(s.color), this.tone.v]));
      for (const t of tiles) { const [x, y, w, h] = this.rect(t); p.setScissorRect(x, y, w, h); p.draw(3); }
      p.end();
      this.dev.queue.submit([enc.finish()]);
      for (const t of tiles) { l.used.add(t); l.dirty.add(t); }
    }
    this.wipe();
    if (tiles.length) this.onchange();
  }
  cancel() { if (this.live) { this.live = null; this.wipe(); } }
  wipe() {
    const enc = this.dev.createCommandEncoder();
    this.pass(enc, this.stroke.v, 'clear').end(); this.pass(enc, this.tail.v, 'clear').end(); this.pass(enc, this.tone.v, 'clear').end();
    this.dev.queue.submit([enc.finish()]);
    this.tailOn = false; this.region = this.tailBox = null; this.dirty = true;
  }

  /* ---------- undo ---------- */
  rect(t) { const [a, b] = t.split(',').map(Number), x = a * TILE, y = b * TILE; return [x, y, Math.min(TILE, this.w - x), Math.min(TILE, this.h - y)]; }
  snapshot(layer, tiles) {
    const rows = Math.min(tiles.length, 16), cols = Math.ceil(tiles.length / rows);
    const atlas = this.tex(cols * TILE, rows * TILE, 'rgba16float'), enc = this.dev.createCommandEncoder();
    tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); enc.copyTextureToTexture({ texture: layer.tex, origin: [x, y] }, { texture: atlas, origin: [Math.floor(i / rows) * TILE, (i % rows) * TILE] }, [w, h]); });
    this.dev.queue.submit([enc.finish()]);
    return { kind: 'tiles', layer, tiles, atlas, rows, bytes: cols * rows * TILE * TILE * BPP };
  }
  swap(e) { // put the snapshot back, keeping what it replaces so it can be swapped again
    const now = this.snapshot(e.layer, e.tiles), enc = this.dev.createCommandEncoder();
    e.tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); enc.copyTextureToTexture({ texture: e.atlas, origin: [Math.floor(i / e.rows) * TILE, (i % e.rows) * TILE] }, { texture: e.layer.tex, origin: [x, y] }, [w, h]); e.layer.dirty.add(t); e.layer.used.add(t); });
    this.dev.queue.submit([enc.finish()]);
    e.atlas.destroy();
    return now;
  }
  record(e) {
    for (const r of this.redoStack) this.drop(r);
    this.redoStack = [];
    this.undoStack.push(e);
    let sum = this.undoStack.reduce((a, x) => a + (x.bytes || 0), 0);
    while (this.undoStack.length > 1 && (this.undoStack.length > UNDO_STEPS || sum > UNDO_BUDGET)) { const o = this.undoStack.shift(); sum -= o.bytes || 0; this.drop(o); }
  }
  drop(e) {
    if (e.kind === 'tiles') e.atlas.destroy();
    else if (e.kind === 'group') e.list.forEach(x => this.drop(x));
    else for (const l of e.held || []) if (!this.layers.includes(l)) l.tex.destroy();
  }
  step(e, dir) {
    if (e.kind === 'tiles') { const i = this.layers.indexOf(e.layer); if (i >= 0) this.active = i; return this.swap(e); }
    if (e.kind === 'group') { const L = dir < 0 ? [...e.list].reverse() : e.list, done = L.map(x => this.step(x, dir)); return { ...e, list: dir < 0 ? done.reverse() : done }; }
    e[dir < 0 ? 'undo' : 'redo']();
    return e;
  }
  undo() { this.cancel(); const e = this.undoStack.pop(); if (!e) return false; this.redoStack.push(this.step(e, -1)); this.compose(); this.onchange(); return true; }
  redo() { this.cancel(); const e = this.redoStack.pop(); if (!e) return false; this.undoStack.push(this.step(e, 1)); this.compose(); this.onchange(); return true; }

  /* ---------- layers ---------- */
  put(l, i) { this.layers.splice(i, 0, l); this.active = i; for (const t of l.used) l.dirty.add(t); }
  take(l) { const i = this.layers.indexOf(l); this.layers.splice(i, 1); this.active = Math.max(0, Math.min(this.active, this.layers.length - 1)); return i; }
  act(redo, undo, held) { redo(); const e = { kind: 'op', redo, undo, held, bytes: 0 }; return e; }
  finish(e) { this.record(e); this.compose(); this.onchange(); }
  addLayer(name) {
    if (this.layers.length >= this.limit) return false;
    const l = this.makeLayer({ name }), i = this.active + 1, was = this.active;
    this.finish(this.act(() => this.put(l, i), () => { this.take(l); this.active = was; }, [l]));
    return true;
  }
  removal(l) {
    const i = this.layers.indexOf(l);
    const e = this.act(() => { this.take(l); this.active = Math.max(0, i - 1); }, () => this.put(l, i), [l]);
    e.bytes = this.w * this.h * BPP;
    return e;
  }
  deleteLayer() { if (this.layers.length < 2) return false; this.finish(this.removal(this.layer)); return true; }
  duplicateLayer() {
    if (this.layers.length >= this.limit) return false;
    const s = this.layer, l = this.makeLayer({ name: s.name + ' copy', opacity: s.opacity }), i = this.active + 1, enc = this.dev.createCommandEncoder();
    enc.copyTextureToTexture({ texture: s.tex }, { texture: l.tex }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]);
    l.used = new Set(s.used);
    this.finish(this.act(() => this.put(l, i), () => { this.take(l); this.active = i - 1; }, [l]));
    return true;
  }
  moveLayer(by) {
    const i = this.active, j = i + by;
    if (j < 0 || j >= this.layers.length) return;
    const go = (a, b) => () => { const [l] = this.layers.splice(a, 1); this.layers.splice(b, 0, l); this.active = b; };
    this.finish(this.act(go(i, j), go(j, i)));
  }
  clearLayer() {
    const l = this.layer, tiles = [...l.used];
    if (!tiles.length) return;
    this.record(this.snapshot(l, tiles));
    const enc = this.dev.createCommandEncoder(); this.pass(enc, l.tex.v, 'clear').end(); this.dev.queue.submit([enc.finish()]);
    for (const t of tiles) l.dirty.add(t);
    this.dirty = true; this.onchange();
  }
  mergeDown() {
    if (this.active < 1) return;
    const up = this.layer, lo = this.layers[this.active - 1], tiles = [...new Set([...up.used, ...lo.used])], list = [];
    if (tiles.length) {
      list.push(this.snapshot(lo, tiles));
      // The lower layer's own opacity is baked in, so the picture looks the same afterwards.
      const t = this.tex(this.w, this.h, 'rgba16float'), enc = this.dev.createCommandEncoder(), p = this.pass(enc, t.v, 'clear');
      p.setPipeline(this.pipe.layer);
      for (const l of [lo, up]) if (l.visible) { p.setBindGroup(0, this.bind('layer', [this.uni([l.opacity, 0, 0, 0]), l.tex.v])); p.draw(3); }
      p.end();
      enc.copyTextureToTexture({ texture: t }, { texture: lo.tex }, [this.w, this.h]);
      this.dev.queue.submit([enc.finish()]); t.destroy();
      for (const k of tiles) { lo.used.add(k); lo.dirty.add(k); }
    }
    const was = [lo.opacity, lo.visible], show = lo.visible || up.visible;
    list.push(this.act(() => { lo.opacity = 1; lo.visible = show; }, () => { [lo.opacity, lo.visible] = was; }));
    list.push(this.removal(up));
    this.finish({ kind: 'group', list, bytes: list.reduce((a, e) => a + e.bytes, 0) });
  }
  setOpacity(l, from, to) { this.finish(this.act(() => { l.opacity = to; }, () => { l.opacity = from; })); }

  /* ---------- showing and exporting ---------- */
  showData(inv, scale, o) {
    const l = this.layer, s = this.live && !o.still ? this.live : null, p = this.paper;
    const n = o.n || Math.max(1, Math.min(6, Math.ceil(1 / scale / 1.6)));
    return new Float32Array([inv.a, inv.b, inv.c, inv.d, inv.x, inv.y, this.w, this.h, ...(s ? s.color : [0, 0, 0, 0]),
      ...p.color, 1, ...(o.desk ? [...o.desk, 1] : [0, 0, 0, 0]),
      s ? (s.brush.kind === 'eraser' ? 2 : 1) : 0, l.visible ? l.opacity : 0, p.on && p.show ? Math.min(1.4, p.amount * 1.2) : 0, p.scale, n, o.clear ? 1 : 0, scale, 0]);
  }
  showPass(enc, pipe, view, uni, near, only) {
    const p = this.pass(enc, view, 'clear'), z = this.blank.v;
    p.setPipeline(this.pipe[pipe]);
    p.setBindGroup(0, this.bind(pipe, [uni, near ? this.nearest : this.linear, this.repeat, only ? z : this.below?.v || z, (only || this.layer).tex.v, only ? z : this.above?.v || z, only ? this.blank1.v : this.tone.v, this.paperMap.v]));
    p.draw(3); p.end();
  }
  render(view, desk) {
    this.dirty = false;
    this.dev.queue.writeBuffer(this.showUni, 0, this.showData(view.inverse(), view.s, { desk }));
    const enc = this.dev.createCommandEncoder();
    if (this.live) this.resolve(enc);
    this.showPass(enc, 'screen', this.ctx.getCurrentTexture().createView(), this.showUni, view.s >= 3);
    this.dev.queue.submit([enc.finish()]);
  }
  // Pixels of the picture as plain RGBA bytes. origin and k choose the area and zoom.
  async pixels(w, h, { origin = [0, 0], k = 1, clear = false, only = null } = {}) {
    const t = this.tex(w, h, 'rgba8unorm'), inv = { a: 1 / k, b: 0, c: 0, d: 1 / k, x: origin[0], y: origin[1] };
    const data = this.showData(inv, k, { clear, still: true });
    if (only) data[21] = 1;
    const enc = this.dev.createCommandEncoder();
    this.showPass(enc, 'file', t.v, this.uni(data), false, only);
    const row = Math.ceil(w * 4 / 256) * 256, b = this.dev.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(b.getMappedRange()), out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) out.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
    b.destroy(); t.destroy();
    if (clear) for (let i = 0; i < out.length; i += 4) { const a = out[i + 3]; if (a && a < 255) { out[i] = out[i] * 255 / a; out[i + 1] = out[i + 1] * 255 / a; out[i + 2] = out[i + 2] * 255 / a; } }
    return out;
  }
  async pick(x, y) { const p = await this.pixels(1, 1, { origin: [Math.floor(x), Math.floor(y)] }); return [p[0] / 255, p[1] / 255, p[2] / 255]; }

  // A sample stroke for the brush panel, using the real brush and the real paper.
  async sample(brush, dabs, w, h) {
    const t = this.tex(w, h, 'r16float'), tone = this.tex(w, h, 'r16float'), out = this.tex(w, h, 'rgba16float'), enc = this.dev.createCommandEncoder();
    this.drawDabs(enc, t.v, this.tailBuf, this.uni([w, h, 0, 0]), dabs.slice(0, MAX_DABS), 'clear');
    const r = this.pass(enc, tone.v, 'clear');
    r.setPipeline(this.pipe.resolve); r.setBindGroup(0, this.bind('resolve', [this.uni([...this.textureUni(brush, [0, 0])]), t.v, this.blank1.v, this.paperMap.v, this.grain.v, this.repeat])); r.draw(3); r.end();
    const p = this.pass(enc, out.v, 'clear');
    p.setPipeline(this.pipe.paint); p.setBindGroup(0, this.bind('paint', [this.uni([1, 1, 1, brush.dark * brush.opacity]), tone.v])); p.draw(3); p.end();
    const row = Math.ceil(w * 8 / 256) * 256, b = this.dev.createBuffer({ size: row * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: out }, { buffer: b, bytesPerRow: row }, [w, h]);
    this.dev.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const v = new DataView(b.getMappedRange()), a = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = v.getUint16(y * row + x * 8 + 6, true), e = u >> 10 & 31, m = u & 1023; a[y * w + x] = 255 * (e ? (1 + m / 1024) * 2 ** (e - 15) : m / 1024 * 2 ** -14); }
    b.destroy(); t.destroy(); tone.destroy(); out.destroy();
    return a;
  }

  /* ---------- saving ---------- */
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
  writeTile(layer, tile, data) {
    const [x, y, w, h] = this.rect(tile);
    this.dev.queue.writeTexture({ texture: layer.tex, origin: [x, y] }, data, { bytesPerRow: TILE * BPP }, [w, h]);
    layer.used.add(tile);
  }
}
