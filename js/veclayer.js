// Vector layers in the engine. layer.vec is the list of objects (see vector.js); the layer's pixels are drawn from it, so everything
// else treats it as an ordinary layer. Anything that changes the pixels by other means calls flat() first, which makes it one.
import * as V from './vector.js';
import * as fonts from './fonts.js';
import { TILE } from './wet.js';

const SIDE = 1024, bundle = list => list.length > 1 ? { kind: 'group', list, bytes: list.reduce((a, e) => a + (e.bytes || 0), 0) } : list[0];
const hex = c => '#' + c.slice(0, 3).map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

export const VectorActions = {
  /* ---------- pixels from objects ---------- */
  showVec(l, items) { // draws only what differs
    const was = l.vec || [], old = new Set(was), now = new Set(items), box = [...was.filter(i => !now.has(i)), ...items.filter(i => !old.has(i))].map(V.bounds);
    const a = was.filter(i => now.has(i)), b = items.filter(i => old.has(i)); let i = 0, j = a.length; while (i < j && a[i] === b[i]) i++; while (j > i && a[j - 1] === b[j - 1]) j--; box.push(...a.slice(i, j).map(V.bounds)); // the ones that changed places
    l.vec = items; if (box.length) this.drawVec(l, V.join(box));
  },
  drawVec(l, box = [0, 0, this.w, this.h]) {
    const x0 = Math.max(0, Math.floor(box[0])), y0 = Math.max(0, Math.floor(box[1])), x1 = Math.min(this.w, Math.ceil(box[2])), y1 = Math.min(this.h, Math.ceil(box[3])); if (x1 <= x0 || y1 <= y0) return;
    if (!this.sheet) { const c = document.createElement('canvas'); c.width = c.height = SIDE; this.sheet = c.getContext('2d', { willReadFrequently: true }); this.sheetTex = this.dev.createTexture({ size: [SIDE, SIDE], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }); }
    const g = this.sheet, items = l.vec.map(it => [it, V.bounds(it)]), near = new Set();
    for (const [it] of items) if (it.t === 'text' && !fonts.isReady(it)) this.await(l, it);
    // The sheets always lie in the same places and things are drawn on them whole, so an edge comes out the same whichever part is asked for.
    for (let Y = Math.floor(y0 / SIDE) * SIDE; Y < y1; Y += SIDE) for (let X = Math.floor(x0 / SIDE) * SIDE; X < x1; X += SIDE) {
      const x = Math.max(X, x0), y = Math.max(Y, y0), w = Math.min(X + SIDE, x1) - x, h = Math.min(Y + SIDE, y1) - y, part = [x, y, x + w, y + h];
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, SIDE, SIDE); g.setTransform(1, 0, 0, 1, -X, -Y);
      for (const [it, b] of items) if (V.meet(b, part)) V.paint(g, it);
      this.dev.queue.writeTexture({ texture: this.sheetTex }, g.getImageData(x - X, y - Y, w, h).data, { bytesPerRow: w * 4 }, [w, h]);
      const enc = this.dev.createCommandEncoder(), p = this.pass(enc, l.tex.v); p.setPipeline(this.pipe.place); p.setBindGroup(0, this.bind('place', [this.uni([x, y, 0, 0]), this.sheetTex.createView()]));
      p.setScissorRect(x, y, w, h); p.draw(3); p.end(); this.dev.queue.submit([enc.finish()]);
    }
    for (let y = Math.floor(y0 / TILE); y * TILE < y1; y++) for (let x = Math.floor(x0 / TILE); x * TILE < x1; x++) { const t = x + ',' + y; near.add(t); l.used.add(t); l.dirty.add(t); }
    if (this.composer && !this.shown(l)) this.composer.whole = true;
    this.changed(near);
  },
  await(l, it) { // text whose font is still loading is drawn again once it is here
    fonts.ready(it).then(() => { V.forgetText(); if (!this.dead && this.layers.includes(l) && l.vec?.includes(it)) { this.drawVec(l, V.bounds(it)); this.onfont?.(); this.compose(); this.onchange(); } }, e => this.onfont?.(e));
  },

  /* ---------- steps that can be undone ---------- */
  vecStep(l, to, from = l.vec) {
    const go = v => { this.showVec(l, v); const i = this.layers.indexOf(l); if (i >= 0) { this.active = i; this.onMask = false; } };
    this.showVec(l, to); return { kind: 'op', redo: () => go(to), undo: () => go(from), bytes: 0 };
  },
  setVec(l, to) { if (to !== l.vec) this.finish(this.vecStep(l, to)); },
  flat(l) { const v = l.vec; return this.act(() => { l.vec = null; }, () => { l.vec = v; }); }, // from now on it is paint
  toPaint() { const l = this.layer; if (l.vec) this.finish(this.flat(l)); },
  vecName(vec) { const w = vec ? 'Vector' : 'Layer'; return `${w} ${1 + Math.max(0, ...this.layers.map(x => +(new RegExp(`^${w} (\\d+)$`).exec(x.name)?.[1] || 0)))}`; },
  vecFits(vec) { const l = this.layer; return !!l.vec === vec || this.blankLayer(l) || this.room(); }, // is there a layer of this kind, or space for one?
  blankLayer(l) { return !l.bare && !this.isWet(l) && (l.vec ? !l.vec.length : !l.used.size); },
  // Vector brushes need a vector layer and paint needs an ordinary one. An empty layer changes kind; otherwise a new one goes on top.
  kindOfLayer(vec) {
    const l = this.layer; if (!!l.vec === vec) return [];
    if (this.blankLayer(l)) { const was = l.vec, to = vec ? [] : null, look = [l.blend, l.lock]; return [this.act(() => { l.vec = to; if (vec) { l.blend = l.blend === 'multiply' ? 'normal' : l.blend; l.lock = false; } }, () => { l.vec = was; [l.blend, l.lock] = look; })]; }
    const n = this.makeLayer({ name: this.vecName(vec), vec: vec ? [] : null }), step = this.arrange(() => { this.insert(n, l); n.clip = !!l.clip; }, [n]);
    this.compose(); return [step];
  },
  // Something being made or changed on the page. It shows at once, and becomes one undo step at the end.
  sketch() { if (this.sketching) return this.sketching; const pre = this.kindOfLayer(true), l = this.layer; return this.sketching = { pre, l, base: l.vec }; },
  sketchTo(items) { this.showVec(this.sketching.l, items); this.dirty = true; },
  endSketch(keep) {
    const s = this.sketching; if (!s) return false; this.sketching = null; const now = s.l.vec;
    if (keep && now !== s.base) { const step = this.vecStep(s.l, now, s.base); this.record(bundle([...s.pre, step])); this.compose(); this.onchange(); return true; }
    this.showVec(s.l, s.base); for (const e of [...s.pre].reverse()) this.drop(this.step(e, -1)); this.compose(); this.onchange(); return false;
  },

  /* ---------- brush, eraser and fill ---------- */
  // Marks as they are laid, kept apart for each copy that symmetry makes.
  noteVec(dabs) { const v = this.live?.vec; if (!v || !dabs.length) return; const n = dabs.copies || 1, k = dabs.length / n; for (let i = 0; i < n; i++) (v[i] ||= []).push(...dabs.slice(i * k, (i + 1) * k)); },
  clipNow() { return this.sel ? V.outline(this.sel.data, this.w, this.h) : null; },
  afterStroke(s) { // the list of objects once this stroke is part of it
    const l = s.target, clip = this.clipNow(), lines = s.vec.filter(d => d?.length).map(d => V.fromDabs(d, { taper: s.brush.taper || 0 }));
    if (s.brush.kind === 'eraser') return V.rubOut(l.vec, lines.map(g => ({ ...g, m: V.ONE, ...(clip && { clip }) })));
    return [...l.vec, ...lines.map(g => ({ t: 'stroke', m: V.ONE, o: s.color[3], color: hex(s.color), ...g, ...(clip && { clip }) }))];
  },
  fillVec(l, data, color, at) { // at: where it was tapped. The colour goes under the lines, but over a fill that is already there.
    const r = V.outline(data, this.w, this.h); if (!r.length) return;
    const it = { t: 'area', r, m: V.ONE, o: 1, color: hex(color) }, under = at ? V.hit(l.vec, ...at, 0, x => x.t === 'area' || (x.t === 'shape' && x.fill)) : l.vec.length - 1;
    this.setVec(l, [...l.vec.slice(0, under + 1), it, ...l.vec.slice(under + 1)]);
  },
  tapVec(l, x, y, color) { // a tap right on a line or some text gives it the colour instead
    const i = V.hit(l.vec, x, y, 0, it => it.t !== 'area' && !(it.t === 'shape' && it.fill)); if (i < 0) return false;
    if (V.colourOf(l.vec[i]) !== hex(color)) this.setVec(l, l.vec.with(i, V.recolour(l.vec[i], hex(color)))); return true;
  },
  clearVec(l) { this.setVec(l, this.sel ? V.rubOut(l.vec, [{ r: this.clipNow(), m: V.ONE }]) : []); },
};
