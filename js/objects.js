// The shape, text and pick tools of a vector layer: drawing shapes, typing text, and picking things up again to change them.
import { $, el, icon, toast, seg, toggle, range, hex, unhex } from './ui.js';
import { Edit } from './edit.js';
import * as V from './vector.js';
import * as fonts from './fonts.js';

const pct = v => Math.round(v * 100) + '%', off = v => v < 0.005 ? 'off' : pct(v), E = Edit.prototype, hyp = Math.hypot;
const flat = it => it.t === 'shape' && (it.kind === 'line' || it.kind === 'arrow');
export const SHAPE = { kind: 'rect', fill: true, line: false, width: 10, sides: 5, round: 0, part: 'fill', other: '#212125' };
export const TEXT = { font: 'Inter', size: 120, bold: false, italic: false, align: 'left', lead: 1.2, track: 0, caps: 'none', up: false };

export class Objects {
  constructor(app) { this.app = app; this.at = []; this.l = this.seen = this.box = this.words = null; this.several = this.trimming = false; this.pane = el('div', { id: 'words', hidden: true }); document.body.append(this.pane); }
  get e() { return this.app.engine; }
  get mode() { return this.app.tool() === 'vector' ? this.app.settings.vmode : 'brush'; }
  get on() { return this.mode !== 'brush'; }
  get items() { return this.at.map(i => this.l.vec[i]); }
  get one() { return this.at.length === 1 ? this.l.vec[this.at[0]] : null; }
  get prefs() { const s = this.app.settings; return s.shape = { ...SHAPE, ...s.shape }; }
  get type() { const s = this.app.settings; return s.text = { ...TEXT, ...s.text }; }
  colour() { return hex(this.app.settings.color); }
  wake() { this.e.dirty = true; this.app.wake(); }
  show() { this.app.edit.show(); }

  /* ---------- what is picked ---------- */
  choose(l, at) { this.l = at.length ? l : null; this.at = [...at].sort((a, b) => a - b); this.seen = this.l?.vec; this.refit(); this.show(); }
  drop() { if (this.at.length) this.choose(null, []); }
  refit() { // the frame round what is picked
    this.m = V.ONE; this.box = null; if (!this.at.length) return; const it = this.one;
    if (it) { this.m = it.m; const b = V.local(it); this.box = [b[0], b[1], Math.max(b[2], b[0] + 0.5), Math.max(b[3], b[1] + 0.5)]; } else this.box = V.join(this.items.map(V.bounds));
  }
  sync() { // after an undo, or when something else changed the layer
    if (this.e?.sketching || !this.at.length) return;
    if (!this.app.open() || this.e.layer !== this.l || !this.l.vec || !this.on) { this.at = []; this.l = this.box = null; return; }
    if (this.l.vec === this.seen) return;
    if (this.l.vec.length !== this.seen.length) { this.at = []; this.l = this.box = null; return; } this.seen = this.l.vec; this.refit();
  }

  /* ---------- changing what is picked ---------- */
  // f makes the new object from the old one. It shows at once; settle() makes it one undo step.
  put(list) { this.e.sketch(); this.e.sketchTo(list); this.seen = this.l.vec; }
  change(f, done = true) { if (!this.at.length) return; const now = this.l.vec, at = new Set(this.at); this.put(now.map((it, i) => at.has(i) ? f(it) : it)); this.refit(); this.app.edit.draw(); this.wake(); if (done) this.settle(); }
  settle() { clearTimeout(this.soonT); if (this.words || !this.e?.sketching) return; this.seen = this.e.sketching.l.vec; this.e.endSketch(true); }
  soon() { clearTimeout(this.soonT); this.soonT = setTimeout(() => this.settle(), 700); } // for the colour wheel, which never says when it is finished
  finish(keep = true) { // everything that is half done, before something else starts
    clearTimeout(this.soonT); this.grip = this.rub = this.fresh = this.net = null; if (this.words) return this.endWords(keep);
    if (this.e?.sketching) { if (keep) this.settle(); else { this.e.endSketch(false); this.at = []; this.l = this.box = null; } }
  }
  recolour(done = false) { // a colour was chosen while something is picked
    if (!this.on || !this.at.length) return; const c = this.colour(), part = this.prefs.part;
    if (this.items.every(it => V.colourOf(it, part) === c)) return;
    this.change(it => V.recolour(it, c, part), done); if (!done) this.soon();
  }
  remove() { const l = this.l, at = new Set(this.at); if (!at.size) return; this.finish(); this.at = []; this.e.setVec(l, l.vec.filter((_, i) => !at.has(i))); this.drop(); this.show(); this.wake(); }
  duplicate() {
    if (!this.at.length) return; this.finish(); const l = this.l, d = 24 * this.app.dpr / this.app.view.s, n = l.vec.length, made = this.items.map(it => V.move(it, { ...V.ONE, x: d, y: d }));
    this.seen = [...l.vec, ...made]; this.e.setVec(l, this.seen); this.choose(l, made.map((_, i) => n + i)); this.wake();
  }
  order(dir) { // past the next thing that it touches
    this.finish(); const l = this.l, v = l.vec, at = new Set(this.at), mine = V.join(this.items.map(V.bounds)), rest = v.map((it, i) => [it, i]).filter(([, i]) => !at.has(i)), low = Math.min(...this.at), top = Math.max(...this.at);
    let k = dir > 0 ? rest.findIndex(([it, i]) => i > top && V.meet(V.bounds(it), mine)) : rest.findLastIndex(([it, i]) => i < low && V.meet(V.bounds(it), mine));
    if (k < 0) k = dir > 0 ? rest.length : 0; else if (dir > 0) k++;
    const list = rest.map(x => x[0]), to = [...list.slice(0, k), ...this.items, ...list.slice(k)]; if (to.every((it, i) => it === v[i])) return toast(dir > 0 ? 'It is already in front' : 'It is already at the back');
    const at2 = this.at.map((_, i) => k + i); this.seen = to; this.e.setVec(l, to); this.choose(l, at2); this.wake();
  }
  all() { this.finish(); const l = this.e.layer; if (l.vec?.length) this.choose(l, l.vec.map((_, i) => i)); else toast('There are no vector lines, shapes or text on this layer'); }

  /* ---------- handles ---------- */
  corners() { return E.corners.call(this); }
  mid() { return E.mid.call(this); }
  S(p) { const [x, y] = this.app.view.toScreen(...V.put(this.m, ...p)), k = this.app.dpr; return [x / k, y / k]; }
  frame() { // the four corners on the screen, a little way outside so that small things can still be grabbed
    const C = this.corners().map(p => this.S(p)), c = [(C[0][0] + C[2][0]) / 2, (C[0][1] + C[2][1]) / 2], u = [C[1][0] - C[0][0], C[1][1] - C[0][1]], v = [C[3][0] - C[0][0], C[3][1] - C[0][1]], w = hyp(...u) || 1, h = hyp(...v) || 1;
    const a = Math.max(w / 2 + 7, 34) / w, b = Math.max(h / 2 + 7, 34) / h; return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [c[0] + u[0] * a * i + v[0] * b * j, c[1] + u[1] * a * i + v[1] * b * j]);
  }
  spots() {
    const it = this.one; if (it && flat(it)) return [[0, 0], [it.w, 0]].map((p, i) => ({ kind: 'end', i, p: this.S(p) }));
    const C = this.frame(), half = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], out = C.map((p, i) => ({ kind: 'corner', i, p }));
    for (let i = 0; i < 4; i++) if (it?.t !== 'text' || (i % 2 && !it.up)) out.push({ kind: 'side', i, p: half(C[i], C[(i + 1) % 4]) });
    const top = half(C[0], C[1]), c = half(C[0], C[2]), n = hyp(top[0] - c[0], top[1] - c[1]) || 1; out.push({ kind: 'turn', p: [top[0] + (top[0] - c[0]) / n * 38, top[1] + (top[1] - c[1]) / n * 38], from: top }); return out;
  }
  grab(x, y) { let best = null, d = 24; if (this.at.length) for (const h of this.spots()) { const r = hyp(h.p[0] - x, h.p[1] - y); if (r < d) { d = r; best = h; } } return best; }
  within(x, y) { // inside the frame, on the screen
    if (!this.at.length || (this.one && flat(this.one))) return false; const C = this.frame(); return C.every((p, i) => { const q = C[(i + 1) % 4], s = (C[1][0] - C[0][0]) * (C[3][1] - C[0][1]) - (C[1][1] - C[0][1]) * (C[3][0] - C[0][0]); return ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) * Math.sign(s) >= 0; });
  }
  set(m) { // called by pull, spin and nudge
    const it = this.orig[0]; this.m = m; const make = (o, k) => V.settle(this.orig.length === 1 ? { ...it, m } : V.move(o, m)), at = new Map(this.at.map((i, k) => [i, make(this.orig[k], k)]));
    this.put(this.l.vec.map((o, i) => at.get(i) || o)); this.app.edit.draw(); this.wake();
  }
  hold() { this.orig = this.items; this.refit(); this.from = this.m; }
  spin(m) { this.hold(); E.spin.call(this, m); this.refit(); this.settle(); this.app.edit.draw(); }
  nudge(x, y) { this.hold(); E.nudge.call(this, x, y); this.refit(); this.settle(); this.app.edit.draw(); }
  pull(q) {
    const g = this.grip, it = this.orig[0], S = this.app.settings;
    if (g.kind === 'end') { // the ends of a line move by themselves
      const P = [V.put(this.from, 0, 0), V.put(this.from, it.w, 0)]; P[g.i] = this.level(P[1 - g.i], [P[g.i][0] + q.x - this.start.x, P[g.i][1] + q.y - this.start.y]);
      const k = hyp(this.from.a, this.from.c) || 1, w = Math.max(0.1, hyp(P[1][0] - P[0][0], P[1][1] - P[0][1])), t = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]), c = Math.cos(t) * k, s = Math.sin(t) * k;
      this.put(this.l.vec.with(this.at[0], { ...it, w: w / k, m: { a: c, b: -s, c: s, d: c, x: P[0][0], y: P[0][1] } })); this.refit(); this.app.edit.draw(); this.wake(); return;
    }
    if (it.t === 'text' && this.orig.length === 1 && g.kind === 'side') { // how wide the text may run
      const d = V.put({ ...V.inv(this.from), x: 0, y: 0 }, q.x - this.start.x, q.y - this.start.y)[0], was = V.layout(it).w, w = Math.max(it.size * 0.6, was + (g.i === 1 ? d : -d));
      this.put(this.l.vec.with(this.at[0], { ...it, w, m: g.i === 1 ? it.m : V.mul(it.m, { ...V.ONE, x: was - w }) })); this.refit(); this.app.edit.draw(); this.wake(); return;
    }
    if (g.kind === 'corner' && this.orig.some(o => o.t === 'text')) this.shift = !S.keepShape; // text is never squashed by its corners
    E.pull.call(this, q);
  }
  level(a, b) { // close to level, upright or a 15 degree step, as with a straight line
    const r = this.app.view.r, d = hyp(b[0] - a[0], b[1] - a[1]), t = Math.atan2(b[1] - a[1], b[0] - a[0]) + r, step = Math.PI / 12, near = Math.round(t / step) * step; return Math.abs(t - near) < 0.035 || this.shift ? [a[0] + Math.cos(near - r) * d, a[1] + Math.sin(near - r) * d] : b;
  }

  /* ---------- pointer ---------- */
  near() { return 11 * this.app.dpr / this.app.view.s; }
  find(q, only) { // the topmost thing here, on this layer first
    const e = this.e, l = e.layer, look = x => { const i = V.hit(x.vec, q.x, q.y, 0, only), j = i < 0 ? V.hit(x.vec, q.x, q.y, this.near(), only) : i; return j < 0 ? null : [x, j]; };
    if (l.vec && !e.onMask && e.shown(l)) { const h = look(l); if (h) return h; }
    for (const x of [...e.layers].reverse()) if (x !== l && x.vec && e.shown(x)) { const h = look(x); if (h) return h; } return null;
  }
  go(l) { const e = this.e; if (e.layer === l && !e.onMask) return; e.active = e.layers.indexOf(l); e.onMask = false; e.compose(); this.app.changed(); }
  down(q, sx, sy, ev) {
    this.start = q; this.shift = !!ev?.shiftKey; this.far = 0; this.p0 = [sx, sy]; this.tapped = null; const add = this.several || !!ev?.shiftKey, mode = this.mode;
    if (this.words) { const g = this.grab(sx, sy) || (this.within(sx, sy) && { kind: 'move' }); if (!g) { this.endWords(true); return false; } this.hold(); this.grip = g; return true; }
    this.settle();
    if (this.trimming && mode === 'pick') { if (!this.app.canDraw(true)) return false; this.rub = true; this.trimAt(q); return true; }
    const g = this.grab(sx, sy); if (g) { this.hold(); this.grip = g; return true; }
    if (mode === 'pick') {
      const h = this.find(q); this.twice = h && this.lastTap && this.lastTap[0] === h[1] && performance.now() - this.lastTap[1] < 400;
      if (!add && this.within(sx, sy)) { this.hold(); this.grip = { kind: 'move' }; this.tapped = h || [null]; return true; }
      if (!h) { this.net = [q.x, q.y, q.x, q.y]; return true; }
      const [l, i] = h, mine = this.l === l && this.at.includes(i); this.go(l);
      if (!mine) this.choose(l, add && this.l === l ? [...this.at, i] : [i]); else if (add) this.tapped = 'out';
      this.pickedAt = i; this.hold(); this.grip = { kind: 'move' }; return true;
    }
    this.fresh = { a: [q.x, q.y] }; return true;
  }
  drag(q, ev) {
    this.shift = !!ev?.shiftKey; if (ev) this.far = Math.max(this.far, hyp(ev.clientX - this.p0[0], ev.clientY - this.p0[1]));
    if (this.rub) return this.trimAt(q);
    if (this.net) { this.net[2] = q.x; this.net[3] = q.y; this.app.edit.draw(); return; }
    if (this.far < 5) return;
    if (this.grip) return this.pull(q);
    if (this.fresh) this.mode === 'shape' ? this.stretch(q) : this.frameText(q);
  }
  up(cancelled) {
    const f = this.fresh, g = this.grip, net = this.net, rub = this.rub; this.fresh = this.grip = this.net = this.rub = null;
    if (rub) { if (cancelled) this.e.endSketch(false); else this.settle(); this.show(); this.wake(); return; }
    if (cancelled) { if (g && this.orig) { if (this.words) { const at = new Map(this.at.map((i, k) => [i, this.orig[k]])); this.put(this.l.vec.map((o, i) => at.get(i) || o)); } else this.e.endSketch(false); this.seen = this.l?.vec; if (this.l) this.refit(); } else if (f?.made) { this.e.endSketch(false); this.at = []; this.l = this.box = null; } this.show(); this.wake(); return; }
    if (g) {
      if (this.far >= 5) { this.refit(); this.settle(); }
      else if (this.tapped === 'out') this.choose(this.l, this.at.filter(i => i !== this.pickedAt));
      else if (this.tapped) { const [l, i] = this.tapped; if (!l) this.drop(); else { this.go(l); this.choose(l, [i]); } }
      if (this.mode === 'pick' && this.far < 5 && this.one && g.kind === 'move' && !this.words) { if (this.twice && this.one.t === 'text') { this.lastTap = null; return this.openWords(); } this.lastTap = [this.at[0], performance.now()]; if (this.one.t === 'shape') this.readShape(this.one); }
      if (this.words) this.drawWords(); this.show(); return;
    }
    if (net) {
      if (this.far < 5) { if (!this.several) this.drop(); this.show(); return; } const l = this.e.layer, b = [Math.min(net[0], net[2]), Math.min(net[1], net[3]), Math.max(net[0], net[2]), Math.max(net[1], net[3])];
      const got = l.vec && !this.e.onMask ? l.vec.flatMap((it, i) => { const c = V.bounds(it); return c[0] + 2 >= b[0] && c[1] + 2 >= b[1] && c[2] - 2 <= b[2] && c[3] - 2 <= b[3] ? [i] : []; }) : [];
      this.choose(l, this.several && this.l === l ? [...new Set([...this.at, ...got])] : got); if (!got.length) toast('Nothing on this layer is all inside that box'); return;
    }
    if (!f) return;
    if (this.mode === 'shape') { if (f.made) return this.endShape(); const h = this.find({ x: f.a[0], y: f.a[1] }, it => it.t === 'shape'); if (h) { this.go(h[0]); this.choose(h[0], [h[1]]); this.readShape(this.one); } else { this.drop(); this.show(); if (!this.toldDrag) { this.toldDrag = true; toast('Drag to draw a shape'); } } return; }
    if (this.mode === 'text') { this.app.edit.draw(); this.placeText(f); }
  }

  /* ---------- shapes ---------- */
  stretch(q) {
    const f = this.fresh, s = this.prefs, r = this.app.view.r, c = Math.cos(r), n = Math.sin(r); if (f.no) return;
    if (!f.made) { const ok = this.app.canDraw(); this.fresh = f; if (!ok) { f.no = true; return; } const sk = this.e.sketch(); f.base = sk.base; f.made = true; f.clip = this.e.clipNow(); this.at = []; this.l = sk.l; }
    const [ax, ay] = f.a, line = s.kind === 'line' || s.kind === 'arrow', now = this.colour(), fill = s.fill && !line ? (s.part === 'fill' || !s.line ? now : s.other) : null, stroke = line || s.line || !s.fill ? (line || s.part === 'line' || !s.fill ? now : s.other) : null; let it;
    if (line) { const b = this.level([ax, ay], [q.x, q.y]), w = Math.max(0.1, hyp(b[0] - ax, b[1] - ay)), t = Math.atan2(b[1] - ay, b[0] - ax); it = { w, m: { a: Math.cos(t), b: -Math.sin(t), c: Math.sin(t), d: Math.cos(t), x: ax, y: ay } }; }
    else {
      let u = c * (q.x - ax) - n * (q.y - ay), v = n * (q.x - ax) + c * (q.y - ay); const U = Math.abs(u), W = Math.abs(v), m = Math.max(U, W);
      if (this.shift || Math.abs(U - W) < m * 0.06) { u = m * (Math.sign(u) || 1); v = m * (Math.sign(v) || 1); } // nearly square means square
      const x = Math.min(0, u), y = Math.min(0, v); it = { w: Math.max(0.5, Math.abs(u)), h: Math.max(0.5, Math.abs(v)), m: { a: c, b: n, c: -n, d: c, x: ax + c * x + n * y, y: ay - n * x + c * y } };
    }
    it = V.shape({ ...s, ...it, fill, line: stroke, o: 1 });
    const G = this.app.guides, all = (G.copies() || [null]).map(o => { if (!o) return it; const [X, Y] = G.put(o, 0, 0), [a, b] = G.put(o, 1, 0), [d, g] = G.put(o, 0, 1); return V.move(it, { a: a - X, b: d - X, c: b - Y, d: g - Y, x: X, y: Y }); });
    const list = all.map(o => f.clip ? { ...o, clip: f.clip.map(ring => { const k = V.inv(o.m), out = []; for (let i = 0; i < ring.length; i += 2) out.push(...V.put(k, ring[i], ring[i + 1])); return out; }) } : o);
    this.e.sketchTo([...f.base, ...list]); f.n = list.length; this.wake();
  }
  endShape() {
    const sk = this.e.sketching, l = sk.l, n = l.vec.length; this.seen = l.vec; const made = sk.pre.length && this.e.layer.vec.length === 1 && this.e.layers.length > 1; this.e.endSketch(true); this.app.used();
    this.choose(l, [n - 1]); if (made) this.app.newLayerSay?.(); this.wake();
  }
  readShape(it) { const s = this.prefs; if (it.t !== 'shape') return; Object.assign(s, { kind: it.kind, width: Math.round(it.width * 10) / 10, sides: it.sides, round: it.round }); if (!flat(it)) { s.fill = !!it.fill; s.line = !!it.line; } const part = s.part, oth = V.colourOf(it, part === 'fill' ? 'line' : 'fill'); if (oth) s.other = oth; this.app.takeColor(V.colourOf(it, part)); this.app.keep(); }
  shapes(f, done) { if (this.items.some(it => it.t === 'shape')) this.change(it => it.t === 'shape' ? f(it) : it, done); }
  shapeBar() {
    const s = this.prefs, some = this.items.filter(it => it.t === 'shape'), kind = some[0]?.kind || s.kind, line = kind === 'line' || kind === 'arrow', keep = this.app.keep, set = (k, v, done) => { s[k] = v; this.shapes(it => ({ ...it, [k]: v }), done); }, slide = (t, k, a, b, say, f = v => v) => range(t, s[k], a, b, say, v => set(k, f(v), false), () => { this.settle(); keep(); });
    const both = (fill, ln) => { if (!fill && !ln) { if (s.fill) ln = true; else fill = true; } s.fill = fill; s.line = ln; if (!(fill && ln)) s.part = fill ? 'fill' : 'line'; keep(); const c = this.colour(); this.shapes(it => flat(it) ? it : { ...it, fill: fill ? it.fill || c : null, line: ln ? it.line || (it.fill === s.other ? c : s.other) : null }); this.show(); };
    const wide = v => Math.max(0.5, Math.round(400 * Math.pow(v, 2.2) * 2) / 2);
    return [!line && el('div', { class: 'line' }, toggle('Inside', s.fill, v => both(v, s.line)), toggle('Outline', s.line, v => both(s.fill, v)),
      s.fill && s.line && seg([['fill', 'Colour the inside'], ['line', 'Colour the outline']], s.part, v => { const now = this.colour(), it = some[0], next = it ? V.colourOf(it, v) : s.other; s.part = v; s.other = now; this.app.takeColor(next); keep(); this.show(); })),
      el('div', { class: 'sliders' }, (line || s.line) && range('Thickness', Math.pow(s.width / 400, 1 / 2.2), 0, 1, v => String(wide(v)), v => set('width', wide(v), false), () => { this.settle(); keep(); }),
        (kind === 'poly' || kind === 'star') && slide(kind === 'star' ? 'Points' : 'Sides', 'sides', 3, 16, v => String(Math.round(v)), Math.round), (kind === 'rect' || kind === 'bubble') && slide('Round corners', 'round', 0, 1, off), kind === 'star' && slide('Sharpness', 'round', 0, 0.9, pct))];
  }

  /* ---------- text ---------- */
  frameText(q) { const f = this.fresh, r = this.app.view.r, u = Math.cos(r) * (q.x - f.a[0]) - Math.sin(r) * (q.y - f.a[1]); f.w = u; f.b = [q.x, q.y]; this.app.edit.draw(); }
  placeText(f) {
    const h = !f.w && this.find({ x: f.a[0], y: f.a[1] }, it => it.t === 'text'); if (h) { this.go(h[0]); this.choose(h[0], [h[1]]); return this.openWords(); }
    if (!this.app.canDraw()) return; const s = this.type, r = this.app.view.r, c = Math.cos(r), n = Math.sin(r), long = f.w && Math.abs(f.w) > s.size * 0.6, dx = long ? Math.min(0, f.w) : 0, dy = long ? 0 : -s.size * 0.6;
    const it = V.text({ ...s, text: '', w: long && !s.up ? Math.abs(f.w) : null, color: this.colour(), m: { a: c, b: n, c: -n, d: c, x: f.a[0] + c * dx + n * dy, y: f.a[1] - n * dx + c * dy } });
    const sk = this.e.sketch(); this.madeLayer = sk.pre.length && this.e.layers.length > 1 && !sk.base.length; this.l = sk.l; this.e.sketchTo([...sk.base, it]); this.at = [sk.base.length]; this.seen = sk.l.vec; this.refit(); this.openWords(true);
  }
  openWords(isNew = false) {
    const it = this.one; if (it?.t !== 'text') return; this.e.sketch(); this.words = { isNew }; this.app.closePanel(); if (!isNew) { const { text, m, w, color, o, t, cuts, clip, ...look } = it; Object.assign(this.type, look); this.app.takeColor(color); }
    this.area = el('textarea', { rows: 2, placeholder: 'Type here', 'aria-label': 'Text', value: it.text, spellcheck: true, oninput: () => this.retext({ text: this.area.value.slice(0, 5000) }), onkeydown: e => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); this.endWords(true); } } });
    this.tools = el('div', { class: 'tools' }); this.pane.replaceChildren(el('div', { class: 'top' }, this.area, el('div', { class: 'ends' }, el('button', { class: 'main', id: 'wordsDone', onclick: () => this.endWords(true) }, 'Done'), el('button', { class: 'soft', onclick: () => this.endWords(false) }, 'Cancel'))), this.tools);
    this.drawWords(); this.pane.hidden = false; document.body.classList.add('typing'); this.area.focus({ preventScroll: true }); if (!isNew) this.area.setSelectionRange(it.text.length, it.text.length); this.show(); this.wake();
  }
  retext(d) { // keeps the side it is lined up with in place while it grows
    const it = this.one; if (!it) return; let to = { ...it, ...d }; const k = to.up ? 1 : { left: 0, center: 0.5, right: 1 }[to.align]; if (to.up) to.w = null;
    if (to.w === null && it.w === null && to.up === it.up) { const dx = (V.layout(it).w - V.layout(to).w) * k; if (dx) to = { ...to, m: V.mul(to.m, { ...V.ONE, x: dx }) }; }
    this.change(() => to, false);
  }
  drawWords() {
    const it = this.one, s = this.type, save = this.app.keep; if (!it) return; const put = (d, again = true) => { Object.assign(s, d); save(); this.retext(d); if (again) this.drawWords(); };
    const flag = (label, k, title, style) => el('button', { class: 'soft flag', 'aria-pressed': String(it[k]), title, 'aria-label': title, style, onclick: () => put({ [k]: !it[k] }) }, label), own = fonts.mine.some(f => f.name === it.font), big = v => Math.max(4, Math.round(1200 * Math.pow(v, 2.2)));
    const pick = el('select', { 'aria-label': 'Font', id: 'font', onchange: e => { if (e.target.value === '+') { this.drawWords(); return this.addFont(); } put({ font: e.target.value }); } }, !fonts.known(it.font) && el('option', { value: it.font, selected: true }, `${it.font} (not on this device)`), fonts.groups().map(([g, list]) => el('optgroup', { label: g }, list.map(n => el('option', { value: n, selected: n === it.font }, n)))), el('option', { value: '+' }, 'Add a font file…'));
    this.tools.replaceChildren(el('div', { class: 'line' }, pick, own && el('button', { class: 'soft', title: `Remove ${it.font} from this device`, onclick: () => { const n = it.font; fonts.remove(n).then(() => { put({ font: 'Inter' }); toast(`${n} removed from this device`); }); } }, 'Remove'), flag('B', 'bold', 'Bold', { fontWeight: 800 }), flag('I', 'italic', 'Italic', { fontStyle: 'italic' }), !it.up && seg([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], it.align, v => put({ align: v })), seg([['none', 'Aa'], ['all', 'AA'], ['small', 'Aᴀ']], it.caps, v => put({ caps: v }))),
      el('div', { class: 'sliders' }, range('Size', Math.pow(Math.min(1, it.size / 1200), 1 / 2.2), 0, 1, v => String(big(v)), v => put({ size: big(v) }, false)), range('Letter spacing', it.track, -0.1, 0.6, v => { const n = Math.round(v * 100); return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n); }, v => put({ track: Math.abs(v) < 0.008 ? 0 : v }, false)), range(it.up ? 'Column spacing' : 'Line spacing', it.lead, 0.7, 2.5, pct, v => put({ lead: v }, false)), toggle('Vertical', it.up, v => put({ up: v }))));
    for (const b of this.tools.querySelectorAll('button')) for (const t of ['pointerdown', 'mousedown']) b.addEventListener(t, e => e.preventDefault()); // so the on-screen keyboard stays
  }
  addFont() { const f = el('input', { type: 'file', onchange: async () => { if (!f.files[0]) return; try { const n = await fonts.addFile(f.files[0]); if (this.words) { this.type.font = n; this.app.keep(); this.retext({ font: n }); this.drawWords(); } toast(`${n} added`); } catch (e) { toast(e.message, { keep: true }); } } }); f.click(); }
  endWords(keep) {
    const w = this.words; if (!w) return; this.words = null; this.pane.hidden = true; document.body.classList.remove('typing'); if (this.pane.contains(document.activeElement)) document.activeElement.blur(); const it = this.one, l = this.l, blank = !it?.text.trim();
    if (keep && blank && !w.isNew) { const at = this.at[0]; this.put(l.vec.filter((_, i) => i !== at)); this.at = []; }
    const ok = keep && !(blank && w.isNew); this.seen = l.vec; const i = this.at; this.at = []; this.e.endSketch(ok); if (ok) this.app.used();
    if (this.e.layers.includes(l) && l.vec && i.length && l.vec[i[0]] && !(w.isNew && !ok)) this.choose(l, i); else { this.l = this.box = null; } if (ok && w.isNew && this.madeLayer) this.app.newLayerSay?.(); this.madeLayer = false; this.show(); this.wake();
  }

  /* ---------- trimming ---------- */
  trimAt(q) {
    const e = this.e, l = e.layer; if (!l.vec) { this.rub = null; return toast('Choose a vector layer to trim lines on'); }
    const to = V.trim(l.vec, q.x, q.y, this.near() * 0.8); if (!to) return; this.at = []; this.box = null; e.sketch(); e.sketchTo(to); this.l = null; this.seen = l.vec; this.app.edit.draw(); this.wake();
  }

  /* ---------- what you see ---------- */
  parts() { // drawn over the picture
    const out = [], line = p => 'M' + p.map(q => q.map(n => n.toFixed(1)).join(' ')).join('L'), edge = d => out.push(`<path class="edge" d="${d}"/><path class="edge in" d="${d}"/>`), S = (x, y) => { const [a, b] = this.app.view.toScreen(x, y), k = this.app.dpr; return [a / k, b / k]; };
    const n = this.net; if (n) edge(line([S(n[0], n[1]), S(n[2], n[1]), S(n[2], n[3]), S(n[0], n[3])]) + 'Z');
    const f = this.fresh; if (f?.b && this.mode === 'text') { const a = S(...f.a), b = S(...f.b); edge(line([a, [b[0], a[1]], b, [a[0], b[1]]]) + 'Z'); }
    if (!this.on || !this.at.length || !this.box) return out;
    const H = this.spots(), t = H.at(-1); if (t.kind === 'turn') { edge(line(this.frame()) + 'Z'); out.push(`<path class="edge in" d="${line([t.from, t.p])}"/>`); }
    if (this.at.length > 1) for (const it of this.items) { const b = V.bounds(it); out.push(`<path class="edge in" d="${line([S(b[0], b[1]), S(b[2], b[1]), S(b[2], b[3]), S(b[0], b[3])])}Z"/>`); }
    for (const h of H) out.push(h.kind === 'side' ? `<rect x="${h.p[0] - 6}" y="${h.p[1] - 6}" width="12" height="12" rx="3"/>` : `<circle cx="${h.p[0]}" cy="${h.p[1]}" r="${h.kind === 'turn' ? 9 : 8}"/>`);
    return out;
  }
  setMode(v) { this.finish(); const s = this.app.settings; s.vmode = v; this.trimming = false; this.app.keep(); if (v !== 'pick') { this.at = []; this.l = this.box = null; } this.app.bars(); this.app.ring(null); this.show(); this.wake(); }
  bar() {
    const mode = this.mode, one = this.one, b = (ic, label, f, x) => el('button', { disabled: !!x, title: label, onclick: f }, icon(ic), label), modes = seg([['brush', 'Brush'], ['shape', 'Shape'], ['text', 'Text'], ['pick', 'Pick']], mode, v => this.setMode(v)); modes.id = 'vmode';
    if (this.words) return null;
    const kids = [], top = [modes], small = (ic, label, f) => el('button', { title: label, 'aria-label': label, onclick: f }, icon(ic));
    const acts = () => el('div', { class: 'line' }, one?.t === 'text' && b('name', 'Edit text', () => this.openWords()), b('copy', 'Copy', () => this.duplicate()), b('bin', 'Delete', () => this.remove()), b('up', 'Forward', () => this.order(1)), b('down', 'Back', () => this.order(-1)), small('flipx', 'Flip across', () => this.spin({ a: -1, b: 0, c: 0, d: 1 })), small('flipy', 'Flip down', () => this.spin({ a: 1, b: 0, c: 0, d: -1 })), !(one && (flat(one) || one.t === 'text')) && toggle('Keep shape', this.app.settings.keepShape, v => { this.app.settings.keepShape = v; this.app.keep(); }));
    if (mode === 'shape') kids.push(seg(Object.entries(V.KINDS), this.prefs.kind, v => { this.prefs.kind = v; this.app.keep(); this.drop(); this.show(); }), ...this.shapeBar()), one && top.push(b('copy', 'Copy', () => this.duplicate()), b('bin', 'Delete', () => this.remove()));
    else if (mode === 'text') { const f = this.type; kids.push(one?.t === 'text' ? el('div', { class: 'line' }, b('name', 'Edit text', () => this.openWords()), b('copy', 'Copy', () => this.duplicate()), b('bin', 'Delete', () => this.remove())) : el('p', { class: 'hint' }, `Tap where the text should go, or drag a box for it to fill. ${f.font}, size ${Math.round(f.size)}.`)); }
    else if (mode === 'pick') {
      top.push(toggle('Choose several', this.several, v => { this.several = v; }), b('invert', 'All', () => this.all()), el('button', { id: 'trim', class: this.trimming ? 'lit' : '', 'aria-pressed': String(this.trimming), onclick: () => { this.finish(); this.drop(); this.trimming = !this.trimming; this.show(); } }, icon('trim'), 'Trim lines'));
      if (this.trimming) kids.push(el('p', { class: 'hint' }, 'Tap or rub over a piece of line. It goes, up to where other lines cross it.'));
      else if (!this.at.length) kids.push(el('p', { class: 'hint' }, 'Tap a line, shape or text to move, resize or recolour it, or drag a box around several.'));
      else {
        const clear = range('Opacity', this.items[0].o, 0.05, 1, pct, v => this.change(it => ({ ...it, o: v }), false), () => this.settle()), more = one?.t === 'shape' ? this.shapeBar().filter(Boolean) : [el('div', { class: 'sliders' })]; more.at(-1).append(clear); kids.push(acts(), ...more);
      }
    }
    if (this.e.sel && mode === 'brush') kids.push(el('div', { class: 'line' }, el('span', {}, 'Drawing stays inside the selection'), el('button', { class: 'soft', onclick: () => { this.e.setSel(null); this.show(); this.wake(); } }, 'Deselect')));
    const box = kids.find(k => k?.className === 'sliders'); if (box) box.style.gridTemplateColumns = `repeat(${Math.min(3, box.children.length)}, minmax(0, 280px))`;
    return [top.length > 1 ? el('div', { class: 'line' }, top) : modes, ...kids.filter(Boolean)];
  }
  key(k, e) { // true if it was used
    if (!this.on) return false; if (!this.at.length) { if (k === 'escape' && this.trimming) { this.trimming = false; this.show(); return true; } return false; }
    const n = e.shiftKey ? 10 : 1, d = { arrowleft: [-n, 0], arrowright: [n, 0], arrowup: [0, -n], arrowdown: [0, n] }[k];
    if (d) { this.nudge(...d); return true; } if (k === 'delete' || k === 'backspace') { this.remove(); return true; } if (k === 'escape') { this.finish(); this.drop(); this.show(); return true; } if (k === 'enter' && this.one?.t === 'text') { this.openWords(); return true; }
    return false;
  }
}
