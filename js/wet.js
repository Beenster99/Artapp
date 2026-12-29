// Live watercolour. While paint is wet it lives here, in its own fields, over the layer it was painted on.
//   A: water on the surface, and how far the paper has been wetted together with the kind of edge the stroke left (see EDGE in wetshaders.js)
//   P: paint moving in the water   D: paint that has settled   (both as light absorbed: red, green, blue, granulating share)
// The fields are half the picture's resolution. "view" is the layer with its wet paint, at full resolution, so
// drying is just a copy and never changes the look. Only tiles touched in the last few seconds are simulated.
import { STAMP, FADE, APPLY, FLOW, SETTLE, VIEW, HEIGHT, PACK, GATE } from './wetshaders.js';

export const TILE = 256, Q = 2, N = TILE / Q, STEP = 1 / 120, LIFE = 8, REACH = 110;
export const EDGE = 0.6; // the middle setting, and what paint saved before edges could be set was made with
const MAX_DABS = 4096, CELL = 24;
const uid = () => '~' + Math.random().toString(36).slice(2, 10);

export function wetPipes(d) {
  const mod = code => d.createShaderModule({ code }), comp = code => d.createComputePipeline({ layout: 'auto', compute: { module: mod(code), entryPoint: 'main' } });
  const st = mod(STAMP), fa = mod(FADE), ga = mod(GATE), max = { operation: 'max', srcFactor: 'one', dstFactor: 'one' }, fade = { srcFactor: 'zero', dstFactor: 'constant' };
  return {
    stamp: d.createRenderPipeline({ layout: 'auto', vertex: { module: st, entryPoint: 'vs' }, fragment: { module: st, entryPoint: 'fs', targets: [{ format: 'r16float', blend: { color: max, alpha: max } }] }, primitive: { topology: 'triangle-strip' } }),
    fade: d.createRenderPipeline({ layout: 'auto', vertex: { module: fa, entryPoint: 'full' }, fragment: { module: fa, entryPoint: 'fs', targets: [{ format: 'r16float', blend: { color: fade, alpha: fade } }] } }),
    gate: d.createRenderPipeline({ layout: 'auto', vertex: { module: ga, entryPoint: 'full' }, fragment: { module: ga, entryPoint: 'fs', targets: [{ format: 'r16float' }] } }),
    apply: comp(APPLY), flow: comp(FLOW), settle: comp(SETTLE), view: comp(VIEW), height: comp(HEIGHT), pack: comp(PACK),
  };
}

export class Wet {
  constructor(e, w, h) {
    this.e = e; this.dev = e.dev; this.w = w; this.h = h;
    const W = this.W = Math.ceil(w / Q), H = this.H = Math.ceil(h / Q);
    this.TX = Math.ceil(w / TILE); this.TY = Math.ceil(h / TILE);
    const X = GPUTextureUsage, tex = (f, a, b) => { const t = this.dev.createTexture({ size: [a, b], format: f, usage: X.TEXTURE_BINDING | X.COPY_SRC | X.COPY_DST | X.RENDER_ATTACHMENT | (f === 'r16float' ? 0 : X.STORAGE_BINDING) }); t.v = t.createView(); return t; };
    this.make = tex;
    const two = f => [tex(f, W, H), tex(f, W, H)];
    this.A = two('rg32float'); this.P = two('rgba16float'); this.D = two('rgba16float');
    this.a = this.p = this.d = 0; // which of each pair is current; both agree wherever nothing is moving
    this.mask = tex('r16float', W, H); this.was = tex('r16float', W, H); this.high = tex('rgba16float', W, H);
    this.view = tex('rgba16float', w, h); this.gate = tex('r16float', W, H); this.guarded = true; this.guard(null, null);
    const U = GPUBufferUsage, buf = (size, usage) => this.dev.createBuffer({ size, usage: usage | U.COPY_DST });
    this.stepU = buf(112, U.UNIFORM); this.brushU = buf(112, U.UNIFORM); this.dabs = buf(MAX_DABS * 32, U.STORAGE);
    const n = Math.max(4, this.TX * this.TY);
    this.list = buf(n * 4, U.STORAGE); this.some = buf(n * 4, U.STORAGE); this.on = buf(n * 4, U.STORAGE);
    this.active = new Map(); this.used = new Set(); this.dirty = new Set(); this.own = null; this.seed = 1;
  }
  destroy() { for (const t of [...this.A, ...this.P, ...this.D, this.mask, this.was, this.high, this.view, this.gate]) t.destroy(); for (const b of [this.stepU, this.brushU, this.dabs, this.list, this.some, this.on]) b.destroy(); }
  claim(layer) { if (!this.own) this.own = { layer, id: uid() }; }
  get busy() { return this.active.size > 0; }

  bind(p, res) { return this.e.bind(p, res); }
  run(enc, name, res, tiles, k = N / 8) { const c = enc.beginComputePass(); c.setPipeline(this.e.pipe[name]); c.setBindGroup(0, this.bind(name, res)); c.dispatchWorkgroups(k, k, tiles); c.end(); }
  code(t, last = false) { const [x, y] = t.split(',').map(Number); return x | y << 8 | (last ? 1 << 16 : 0); }
  uniforms(buf, b = {}, off = [0, 0], color = [1, 1, 1], still = false) {
    const p = this.e.paper, k = color.map(v => -Math.log(Math.max(0.018, v))), clean = b.clean || b.lift;
    const paperK = p.on ? p.amount : 0, sum = k[0] + k[1] + k[2];
    this.seed = (this.seed * 1.618 + 0.37) % 7;
    this.dev.queue.writeBuffer(buf, 0, new Float32Array([this.W, this.H, this.TX, STEP, k[0], k[1], k[2], sum / 3 * (b.gran ?? 0),
      b.water ?? 0, clean ? 0 : (b.opacity ?? 0) * 1.05, paperK, p.scale, b.grainOn ? b.grain : 0, b.grainScale ?? 1, off[0], off[1],
      b.lift ? (b.opacity ?? 1) : 0, b.shape ?? 0, this.seed, still ? 1 : 0, this.w, this.h, b.edge ?? EDGE, b.gran ?? 0, ...(this.own?.layer.blend === 'normal' ? p.color : [1, 1, 1]), 1])); // a normal layer has to carry the paper's tint in its own paint
  }

  // Keeps paint inside a selection, or inside what is already painted.
  guard(sel, inside) {
    if (!sel && !inside && !this.guarded) return;
    this.guarded = !!(sel || inside);
    const e = this.e, enc = this.dev.createCommandEncoder(), p = e.pass(enc, this.gate.v, 'clear');
    p.setPipeline(e.pipe.gate); p.setBindGroup(0, this.bind('gate', [e.uni([sel ? 1 : 0, inside ? 1 : 0, this.w, this.h]), sel ? sel.tex.v : e.blank1.v, inside ? inside.v : e.blank.v])); p.draw(3); p.end();
    this.dev.queue.submit([enc.finish()]);
  }

  // The paper as the water feels it. Runs whenever the paper changes.
  paper() {
    this.uniforms(this.stepU);
    const e = this.e, enc = this.dev.createCommandEncoder(), c = enc.beginComputePass();
    c.setPipeline(e.pipe.height); c.setBindGroup(0, this.bind('height', [this.stepU, e.paperMap.v, e.grain.v, e.repeat, this.high.v]));
    c.dispatchWorkgroups(Math.ceil(this.W / 8), Math.ceil(this.H / 8)); c.end();
    this.dev.queue.submit([enc.finish()]);
  }

  /* ---------- a stroke ---------- */
  begin(brush, color, ink = null) { // ink: the colours of a stroke that has several
    this.ink = ink; this.brush = brush; this.off = [Math.random() * 1024, Math.random() * 1024]; this.color = color;
    const enc = this.dev.createCommandEncoder();
    this.e.pass(enc, this.mask.v, 'clear').end(); this.e.pass(enc, this.was.v, 'clear').end();
    this.dev.queue.submit([enc.finish()]);
  }
  wake(tiles) { for (const t of tiles) { this.active.set(t, LIFE); this.used.add(t); this.dirty.add(t); } this.lists(); }
  lists() {
    const all = [...this.active], on = new Uint32Array(this.TX * this.TY);
    for (const [t] of all) { const [x, y] = t.split(',').map(Number); on[y * this.TX + x] = 1; }
    if (all.length) this.dev.queue.writeBuffer(this.list, 0, new Uint32Array(all.map(([t, left]) => this.code(t, left <= 0))));
    this.dev.queue.writeBuffer(this.on, 0, on);
  }
  // Marks from one screen update. Within a stroke, going over the same place adds nothing until the brush has had time to recharge.
  paint(dabs) {
    this.uniforms(this.brushU, this.brush, this.off, this.color);
    for (let i = 0; i < dabs.length; i += MAX_DABS) {
      const part = dabs.slice(i, i + MAX_DABS), f = new Float32Array(part.length * 8), enc = this.dev.createCommandEncoder(), e = this.e;
      part.forEach((v, j) => f.set(v, j * 8));
      this.dev.queue.writeBuffer(this.dabs, 0, f);
      let p = e.pass(enc, this.mask.v);
      p.setPipeline(e.pipe.fade); p.setBlendConstant([0.9945, 0.9945, 0.9945, 1]); p.draw(3); p.end();
      enc.copyTextureToTexture({ texture: this.mask }, { texture: this.was }, [this.W, this.H]);
      p = e.pass(enc, this.mask.v);
      p.setPipeline(e.pipe.stamp); p.setBindGroup(0, this.bind('stamp', [this.brushU, this.dabs, e.grainOf(this.brush).v, e.repeat])); p.draw(4, part.length); p.end();
      this.ink?.mark(enc, this.dabs, part.length, false); if (this.ink) { const [x, y, X, Y] = e.box(part, null).map(Math.round); this.ink.join(enc, x, y, X - x, Y - y); }
      const { A, P, D, a, p: q, d } = this;
      this.run(enc, 'apply', [this.brushU, this.list, A[a].v, P[q].v, D[d].v, this.mask.v, this.was.v, e.paperMap.v, e.grainOf(this.brush).v, e.repeat, A[1 - a].v, P[1 - q].v, D[1 - d].v, this.gate.v, (this.ink?.out || e.blank).v], this.active.size);
      this.a = 1 - a; this.p = 1 - q; this.d = 1 - d;
      this.dev.queue.submit([enc.finish()]);
    }
  }

  /* ---------- time passing ---------- */
  tick(steps) {
    if (!this.active.size) return false;
    for (const [t, left] of this.active) this.active.set(t, left - steps * STEP);
    this.lists();
    this.uniforms(this.stepU);
    const enc = this.dev.createCommandEncoder(), n = this.active.size;
    for (let i = 0; i < steps; i++) {
      const { A, P, a, p } = this;
      this.run(enc, 'flow', [this.stepU, this.list, this.on, A[a].v, P[p].v, this.high.v, A[1 - a].v, P[1 - p].v, this.gate.v], n);
      this.a = 1 - a; this.p = 1 - p;
      if (i % 2 === 0) { const { A, P, D, a, p, d } = this; this.run(enc, 'settle', [this.stepU, this.list, A[a].v, P[p].v, D[d].v, this.high.v, P[1 - p].v, D[1 - d].v], n); this.p = 1 - p; this.d = 1 - d; }
    }
    this.look(enc, this.list, n);
    const over = [...this.active].filter(x => x[1] <= 0).map(x => x[0]);
    this.level(enc, over);
    this.dev.queue.submit([enc.finish()]);
    for (const t of over) { this.active.delete(t); this.dirty.add(t); }
    return true;
  }
  level(enc, tiles) { // make both copies of each field agree
    for (const t of tiles) { const [x, y, w, h] = this.rect(t); for (const [T, i] of [[this.A, this.a], [this.P, this.p], [this.D, this.d]]) enc.copyTextureToTexture({ texture: T[i], origin: [x, y] }, { texture: T[1 - i], origin: [x, y] }, [w, h]); }
  }
  rect(t) { const [a, b] = t.split(',').map(Number), x = a * N, y = b * N; return [x, y, Math.min(N, this.W - x), Math.min(N, this.H - y)]; }
  look(enc, list, n) {
    if (n) this.run(enc, 'view', [this.stepU, list, this.base || this.own.layer.tex.v, this.A[this.a].v, this.P[this.p].v, this.D[this.d].v, this.e.paperMap.v, this.e.repeat, this.e.linear, this.view.v], n, TILE / 8);
  }
  show(tiles = this.used) { // redraw the full-resolution view of these tiles
    const l = [...tiles];
    if (!l.length || !(this.own || this.base)) return;
    this.uniforms(this.stepU);
    this.dev.queue.writeBuffer(this.some, 0, new Uint32Array(l.map(t => this.code(t))));
    const enc = this.dev.createCommandEncoder();
    this.look(enc, this.some, l.length);
    this.dev.queue.submit([enc.finish()]);
  }
  // Start on a layer: the view must match it everywhere, not only where paint is wet.
  adopt() { const enc = this.dev.createCommandEncoder(); enc.copyTextureToTexture({ texture: this.own.layer.tex }, { texture: this.view }, [this.w, this.h]); this.dev.queue.submit([enc.finish()]); }
  rest() { // stop all movement now; what is in the water settles where it is
    if (!this.active.size) return;
    for (const t of this.active.keys()) this.active.set(t, 0);
    this.tick(1);
  }
  empty() {
    const enc = this.dev.createCommandEncoder();
    for (const t of [...this.A, ...this.P, ...this.D]) this.e.pass(enc, t.v, 'clear').end();
    this.dev.queue.submit([enc.finish()]);
    this.active.clear(); this.used.clear(); this.dirty.clear(); this.own = null;
  }

  /* ---------- undo ---------- */
  grab(tiles) {
    const rows = Math.min(tiles.length, 32), cols = Math.ceil(tiles.length / rows), enc = this.dev.createCommandEncoder();
    const size = [cols * N, rows * N], atlas = [this.make('rg32float', ...size), this.make('rgba16float', ...size), this.make('rgba16float', ...size)];
    const now = [this.A[this.a], this.P[this.p], this.D[this.d]];
    tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); now.forEach((s, j) => enc.copyTextureToTexture({ texture: s, origin: [x, y] }, { texture: atlas[j], origin: [Math.floor(i / rows) * N, (i % rows) * N] }, [w, h])); });
    this.dev.queue.submit([enc.finish()]);
    return { tiles, rows, atlas, bytes: cols * rows * N * N * CELL };
  }
  put({ tiles, rows, atlas }) {
    const enc = this.dev.createCommandEncoder();
    tiles.forEach((t, i) => { const [x, y, w, h] = this.rect(t); [this.A, this.P, this.D].forEach((T, j) => T.forEach(to => enc.copyTextureToTexture({ texture: atlas[j], origin: [Math.floor(i / rows) * N, (i % rows) * N] }, { texture: to, origin: [x, y] }, [w, h]))); });
    this.dev.queue.submit([enc.finish()]);
  }

  /* ---------- saving ---------- */
  // One saved tile is settled and moving paint together, then how wet the paper is, side by side.
  async read(tiles) {
    if (!tiles.length) return [];
    const row = 2 * N * 8, size = row * N, PER = 32, d = this.dev, bufs = [], atlas = [], enc = d.createCommandEncoder();
    this.uniforms(this.stepU);
    for (let i = 0; i < tiles.length; i += PER) {
      const part = tiles.slice(i, i + PER), t = this.make('rgba16float', 2 * N, N * part.length), b = d.createBuffer({ size: size * part.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const l = d.createBuffer({ size: Math.max(16, part.length * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(l, 0, new Uint32Array(part.map(x => this.code(x))));
      this.run(enc, 'pack', [this.stepU, l, this.A[this.a].v, this.P[this.p].v, this.D[this.d].v, t.v], part.length);
      enc.copyTextureToBuffer({ texture: t }, { buffer: b, bytesPerRow: row }, [2 * N, N * part.length]);
      bufs.push(b); atlas.push(t, l);
    }
    d.queue.submit([enc.finish()]);
    const out = [];
    for (const b of bufs) { await b.mapAsync(GPUMapMode.READ); const all = b.getMappedRange(); for (let o = 0; o < b.size; o += size) out.push(new Uint32Array(all, o, size / 4).some(v => v) ? all.slice(o, o + size) : null); b.destroy(); }
    atlas.forEach(t => t.destroy());
    return out;
  }
  write(tile, bytes) {
    const [x, y, w, h] = this.rect(tile), row = 2 * N * 8, half = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2), a = new Float32Array(N * N * 2);
    const num = u => { const ex = u >> 10 & 31, m = u & 1023; return (u & 32768 ? -1 : 1) * (ex ? (1 + m / 1024) * 2 ** (ex - 15) : m / 1024 * 2 ** -14); };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const o = (j * 2 * N + N + i) * 4, damp = num(half[o]), mark = num(half[o + 1]);
      a[(j * N + i) * 2 + 1] = damp + 2 * (mark > 0 ? Math.round(mark) : mark < 0 || !damp ? 0 : 1 + 250 * EDGE);
    }
    for (const t of this.D) this.dev.queue.writeTexture({ texture: t, origin: [x, y] }, bytes, { bytesPerRow: row }, [w, h]);
    for (const t of this.A) this.dev.queue.writeTexture({ texture: t, origin: [x, y] }, a, { bytesPerRow: N * 8 }, [w, h]);
    this.used.add(tile);
  }
}
