// Guides: a ruler or shape to draw along, symmetry, and grids. They lie over the picture and are never part of it.
// They work by steering strokes before they reach the paint, so every brush behaves the same with or without them.
import { $, el, seg, toggle, range, toast } from './ui.js';
import { Path, oval } from './shapes.js';
import { vanishing } from './vanish.js';

const NS = 'http://www.w3.org/2000/svg', TAU = Math.PI * 2, pct = v => Math.round(v * 100) + '%', deg = r => { let d = Math.round(r * 180 / Math.PI) % 180; if (d > 90) d -= 180; if (d <= -90) d += 180; return d + '°'; };
const AIDS = [['none', 'None'], ['ruler', 'Ruler'], ['circle', 'Circle'], ['square', 'Square'], ['poly', 'Polygon']], SYMS = [['off', 'Off'], ['lr', 'Across'], ['ud', 'Down'], ['both', 'Both'], ['round', 'Round']], GRIDS = [['off', 'Off'], ['square', 'Squares'], ['1', '1 point'], ['2', '2 point'], ['3', '3 point']];
const RULER = 200, BODY = 62; // half the length and the depth of the ruler on the screen
const known = (list, v) => list.some(x => x[0] === v), num = (v, d, a = -1e5, b = 1e5) => Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
const snapTurn = (r, tol = 0.03) => { const s = Math.PI / 12, n = Math.round(r / s) * s; return Math.abs(r - n) < tol ? n : r; };

export class Guides {
  // app: the same object the pointer code uses
  constructor(app) {
    this.app = app; this.g = null; this.drag = null; this.adjusting = false;
    this.svg = document.createElementNS(NS, 'svg'); this.svg.id = 'guides'; $('c').after(this.svg);
    this.svg.innerHTML = '<defs><clipPath id="gpage"><rect/></clipPath></defs><g class="page"><g clip-path="url(#gpage)"></g></g><g class="hands"></g>';
    this.pageG = this.svg.querySelector('.page'); this.lines = this.pageG.firstChild; this.hands = this.svg.querySelector('.hands');
  }
  get w() { return this.app.engine.w; } get h() { return this.app.engine.h; }
  get k() { return this.app.view.s / this.app.dpr; } // screen distance of one pixel of the picture
  get live() { return !!this.g && this.g.on; }
  get any() { const g = this.g; return !!g && (g.aid.kind !== 'none' || g.sym.kind !== 'off' || g.grid.kind !== 'off'); }
  get lit() { return this.live && this.any; }
  get usable() { return this.live && !this.app.edit.moving && !document.body.classList.contains('clean'); } // the handles are out

  /* ---------- kept with the drawing ---------- */
  fresh(w, h) {
    const m = Math.min(w, h), v = this.vps('2', w, h);
    return { on: true, aid: { kind: 'none', x: w / 2, y: h / 2, w: m * 0.25, h: m * 0.25, r: 0, sides: 6 }, sym: { kind: 'off', x: w / 2, y: h / 2, r: 0, n: 6, mirror: true }, grid: { kind: 'off', v, step: Math.round(m / 16), lines: 28, opacity: 0.5, follow: true } };
  }
  vps(kind, w = this.w, h = this.h) { return kind === '1' ? [[w / 2, h * 0.45], [w * 1.3, h * 0.45], [w / 2, h * 2.6]] : [[-w * 0.3, h * 0.42], [w * 1.3, h * 0.42], [w / 2, h * 2.6]]; }
  load(saved, w, h) { // anything missing or odd falls back to a sensible start
    const d = this.fresh(w, h), s = saved && typeof saved === 'object' ? saved : {}, a = s.aid || {}, y = s.sym || {}, q = s.grid || {};
    this.adjusting = false; this.drag = null; this.before = null;
    this.g = { on: s.on !== false,
      aid: { kind: known(AIDS, a.kind) ? a.kind : 'none', x: num(a.x, d.aid.x), y: num(a.y, d.aid.y), w: num(a.w, d.aid.w, 2), h: num(a.h, d.aid.h, 2), r: num(a.r, 0), sides: Math.round(num(a.sides, 6, 3, 12)) },
      sym: { kind: known(SYMS, y.kind) ? y.kind : 'off', x: num(y.x, d.sym.x), y: num(y.y, d.sym.y), r: num(y.r, 0), n: Math.round(num(y.n, 6, 2, 12)), mirror: y.mirror !== false },
      grid: { kind: known(GRIDS, q.kind) ? q.kind : 'off', v: d.grid.v.map((p, i) => [num(q.v?.[i]?.[0], p[0]), num(q.v?.[i]?.[1], p[1])]), step: num(q.step, d.grid.step, 4, 4096), lines: Math.round(num(q.lines, 28, 6, 80)), opacity: num(q.opacity, 0.5, 0.05, 1), follow: q.follow !== false } };
    this.draw();
  }
  close() { this.g = null; this.adjusting = false; this.drag = null; this.before = null; this.draw(); }
  save() { return this.g && JSON.parse(JSON.stringify(this.g)); }
  changed() { this.draw(); this.app.changed(); }

  /* ---------- symmetry ---------- */
  // Every copy of a stroke as [cos, sin, mirrored, turn]: the drawn one first.
  copies() {
    const y = this.g?.sym; if (!this.live || y.kind === 'off') return null;
    const n = y.kind === 'both' ? 2 : y.kind === 'round' ? y.n : 1, flip = y.kind !== 'round' || y.mirror, axis = y.r + (y.kind === 'ud' ? 0 : Math.PI / 2), out = [];
    for (let i = 0; i < n; i++) out.push({ a: i * TAU / n, flip: false });
    if (flip) for (let i = 0; i < n; i++) out.push({ a: 2 * axis + i * TAU / n, flip: true });
    return out.map(o => ({ ...o, c: Math.cos(o.a), s: Math.sin(o.a) }));
  }
  put(o, x, y) { const { x: X, y: Y } = this.g.sym, u = x - X, v = (y - Y) * (o.flip ? -1 : 1); return [X + o.c * u - o.s * v, Y + o.s * u + o.c * v]; }
  mirror(dabs) { // brush marks in, all their copies out
    const C = this.copies(); if (!C || !dabs.length) return dabs;
    const out = [];
    for (const o of C) for (const d of dabs) { const [x, y] = this.put(o, d[0], d[1]); out.push([x, y, d[2], d[3], o.flip ? o.a - d[4] : o.a + d[4], d[5], d[6], o.flip && d[7] >= 2 ? d[7] ^ 1 : d[7]]); }
    out.copies = C.length; return out;
  }
  spots(x, y) { const C = this.copies(); return C ? C.map(o => this.put(o, x, y)) : [[x, y]]; }

  /* ---------- drawing along something ---------- */
  outline() { // the shape as a path, in picture pixels
    const a = this.g.aid, c = Math.cos(a.r), s = Math.sin(a.r), P = (u, v) => [a.x + c * u - s * v, a.y + s * u + c * v];
    if (a.kind === 'circle') return new Path(oval(a.x, a.y, a.w, a.h, a.r, 0, 1, 240), { closed: true });
    if (a.kind === 'square') return new Path([P(-a.w, -a.h), P(a.w, -a.h), P(a.w, a.h), P(-a.w, a.h)], { closed: true, sharp: true });
    return new Path(Array.from({ length: a.sides }, (_, i) => { const t = -Math.PI / 2 + (i + (a.sides % 2 ? 0 : 0.5)) * TAU / a.sides; return P(Math.cos(t) * a.w, Math.sin(t) * a.h); }), { closed: true, sharp: true });
  }
  // Called as a stroke begins. Returns something that turns pen positions into guided ones, or null to draw freely.
  start(q, e) {
    if (!this.live) return null;
    const near = (e.pointerType === 'mouse' ? 14 : 26) / this.k, a = this.g.aid, G = this.g.grid;
    if (a.kind === 'ruler') {
      const c = Math.cos(a.r), s = Math.sin(a.r); if (Math.abs((q.y - a.y) * c - (q.x - a.x) * s) < near) return this.held(new Rail([a.x, a.y], [c, s]));
    } else if (a.kind !== 'none') { const p = this.outline(); if (p.near(q.x, q.y).d < near) return this.held(new Trace(p, 30 / this.k)); }
    if (G.kind !== 'off' && G.follow) return new Choose([q.x, q.y], this.ways(q.x, q.y), 9 / this.k);
    return null;
  }
  held(x) { this.svg.classList.add('held'); return x; }
  let() { this.svg.classList.remove('held'); }
  ways(x, y) { // the directions of the grid at a place
    const G = this.g.grid; if (G.kind === 'square') return [[1, 0], [0, 1]];
    const to = p => { const d = Math.hypot(p[0] - x, p[1] - y); return d < 1 ? [1, 0] : [(p[0] - x) / d, (p[1] - y) / d]; }, [a, b, c] = G.v;
    if (G.kind === '1') return [to(a), [1, 0], [0, 1]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, up = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    return [to(a), to(b), G.kind === '3' ? to(c) : up];
  }
  inside(x, y) { // for filling: the shape under this point, if any
    if (!this.live || ['none', 'ruler'].includes(this.g.aid.kind)) return null;
    const P = this.outline().pts; let odd = false; for (let i = 1; i < P.length; i++) { const [ax, ay] = P[i - 1], [bx, by] = P[i]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) odd = !odd; }
    return odd ? P : null;
  }

  /* ---------- handles ---------- */
  scr(x, y) { const [a, b] = this.app.view.toScreen(x, y), k = this.app.dpr; return [a / k, b / k]; }
  doc(x, y) { return this.app.view.toDoc(x * this.app.dpr, y * this.app.dpr); }
  grips() { // on the screen: {id, x, y, icon}
    const out = [], g = this.g; if (!this.usable) return out;
    if (this.adjusting) {
      if (g.sym.kind !== 'off') { const [x, y] = this.scr(g.sym.x, g.sym.y), r = this.app.view.r + g.sym.r + (g.sym.kind === 'ud' ? 0 : -Math.PI / 2); out.push({ id: 'sym', x, y, icon: 'move' }, { id: 'symturn', x: x + Math.cos(r) * 110, y: y + Math.sin(r) * 110, icon: 'turn' }); }
      if (+g.grid.kind) for (let i = 0; i < +g.grid.kind; i++) { const [x, y] = this.scr(...g.grid.v[i]); out.push({ id: 'v' + i, x, y, icon: 'dot', col: i }); }
      return out;
    }
    const a = g.aid; if (a.kind === 'none') return out;
    const [x, y] = this.scr(a.x, a.y), r = a.r + this.app.view.r, c = Math.cos(r), s = Math.sin(r), at = (u, v) => [x + c * u - s * v, y + s * u + c * v], G = (id, u, v, icon) => { const p = at(u, v); out.push({ id, x: p[0], y: p[1], icon, r }); };
    if (a.kind === 'ruler') { G('turnL', -RULER + 28, BODY / 2 + 2, 'turn'); G('turnR', RULER - 28, BODY / 2 + 2, 'turn'); return out; }
    const w = a.w * this.k, h = a.h * this.k, o = 38, box = a.kind === 'square' ? 1 : 0.72;
    G('turn', 0, -h - o, 'turn'); G('size', w * box + o * 0.75, h * box + o * 0.75, 'size'); G('wide', w + o, 0, 'wide'); G('tall', 0, h + o, 'tall'); if (Math.min(w, h) > 34 && this.app.tool() !== 'fill') G('move', 0, 0, 'move');
    return out;
  }
  hit(x, y, e) { // which handle is here
    let best = null, d = e.pointerType === 'mouse' ? 16 : e.pointerType === 'pen' ? 21 : 27;
    for (const h of this.grips()) { const r = Math.hypot(h.x - x, h.y - y); if (r < d) { d = r; best = h.id; } }
    if (!best && this.usable && !this.adjusting && this.g.aid.kind === 'ruler') { const a = this.g.aid, [X, Y] = this.scr(a.x, a.y), r = a.r + this.app.view.r, u = Math.cos(r) * (x - X) + Math.sin(r) * (y - Y), v = -Math.sin(r) * (x - X) + Math.cos(r) * (y - Y); if (Math.abs(u) < RULER && v > 12 && v < BODY + 4) best = 'move'; }
    return best;
  }
  grab(e) {
    if (this.drag) { // a second finger: move and turn with both
      if (e.pointerType !== 'touch' || this.drag.type !== 'touch' || this.drag.b || this.drag.id !== 'move') return this.drag.type === 'touch' && e.pointerType === 'touch';
      this.drag.b = { p: e.pointerId, x: e.clientX, y: e.clientY }; this.pair(); return true;
    }
    if (!this.usable) return false;
    const id = this.hit(e.clientX, e.clientY, e); if (!id) return false;
    this.drag = { id, type: e.pointerType, a: { p: e.pointerId, x: e.clientX, y: e.clientY }, b: null, from: this.save(), at: this.doc(e.clientX, e.clientY) };
    this.svg.classList.add('moving'); this.app.ring(null); return true;
  }
  pair() { const D = this.drag, { a, b } = D; D.from2 = this.save(); D.mid = this.doc((a.x + b.x) / 2, (a.y + b.y) / 2); D.ang = Math.atan2(b.y - a.y, b.x - a.x); D.far = Math.hypot(b.x - a.x, b.y - a.y) || 1; }
  moves(e) {
    const D = this.drag; if (!D) return false;
    const t = D.a.p === e.pointerId ? D.a : D.b?.p === e.pointerId ? D.b : null; if (!t) return false;
    t.x = e.clientX; t.y = e.clientY; if (D.b) this.both(); else this.pull(...this.doc(t.x, t.y)); this.draw(); return true;
  }
  both() {
    const D = this.drag, f = D.from2.aid, a = this.g.aid, m = this.doc((D.a.x + D.b.x) / 2, (D.a.y + D.b.y) / 2), t = Math.atan2(D.b.y - D.a.y, D.b.x - D.a.x) - D.ang, z = a.kind === 'ruler' ? 1 : Math.hypot(D.b.x - D.a.x, D.b.y - D.a.y) / D.far;
    a.r = snapTurn(f.r + t); const g = a.r - f.r, c = Math.cos(g) * z, s = Math.sin(g) * z, u = f.x - D.mid[0], v = f.y - D.mid[1]; a.x = m[0] + c * u - s * v; a.y = m[1] + s * u + c * v; a.w = f.w * z; a.h = f.h * z;
  }
  pull(x, y) {
    const D = this.drag, F = D.from, g = this.g, [X, Y] = D.at, dx = x - X, dy = y - Y, id = D.id;
    if (id === 'sym') { let nx = F.sym.x + dx, ny = F.sym.y + dy; const near = 7 / this.k; if (Math.abs(nx - this.w / 2) < near) nx = this.w / 2; if (Math.abs(ny - this.h / 2) < near) ny = this.h / 2; g.sym.x = nx; g.sym.y = ny; return; }
    if (id === 'symturn') { g.sym.r = snapTurn(F.sym.r + Math.atan2(y - F.sym.y, x - F.sym.x) - Math.atan2(Y - F.sym.y, X - F.sym.x)); return; }
    if (/^v\d/.test(id)) { const i = +id[1], v = F.grid.v[i], n = [num(v[0] + dx, 0), num(v[1] + dy, 0)]; if (g.grid.kind !== '1' && i < 2) { const o = g.grid.v[1 - i]; if (Math.abs(n[1] - o[1]) < Math.max(8 / this.k, Math.abs(n[0] - o[0]) * 0.012)) n[1] = o[1]; } g.grid.v[i] = n; return; } // a nearly level horizon becomes level
    const f = F.aid, a = g.aid, c = Math.cos(f.r), s = Math.sin(f.r), u = c * dx + s * dy, v = -s * dx + c * dy, least = 14 / this.k;
    if (id === 'move') { a.x = f.x + dx; a.y = f.y + dy; }
    else if (id === 'turnL' || id === 'turnR') { // the ruler turns about its far end, like a real one held down
      const o = (id === 'turnL' ? 1 : -1) * (RULER - 28) / this.k, px = f.x + c * o, py = f.y + s * o; a.r = snapTurn(f.r + Math.atan2(y - py, x - px) - Math.atan2(Y - py, X - px)); a.x = px - Math.cos(a.r) * o; a.y = py - Math.sin(a.r) * o;
    } else if (id === 'turn') a.r = snapTurn(f.r + Math.atan2(y - f.y, x - f.x) - Math.atan2(Y - f.y, X - f.x));
    else if (id === 'wide') { a.w = Math.max(least, f.w + u); if (Math.abs(a.w - f.h) < 5 / this.k) a.w = f.h; } else if (id === 'tall') { a.h = Math.max(least, f.h + v); if (Math.abs(a.h - f.w) < 5 / this.k) a.h = f.w; }
    else { const d = Math.hypot(f.w, f.h), z = Math.max(least / Math.min(f.w, f.h), 1 + (u * f.w + v * f.h) / (d * d)); a.w = f.w * z; a.h = f.h * z; }
  }
  release(e, cancelled) {
    const D = this.drag; if (!D) return false;
    if (D.b && (D.b.p === e.pointerId || D.a.p === e.pointerId)) { if (D.a.p === e.pointerId) D.a = D.b; D.b = null; D.from = this.save(); D.at = this.doc(D.a.x, D.a.y); return true; }
    if (D.a.p !== e.pointerId) return false;
    this.stop(cancelled); return true;
  }
  stop(back) { const D = this.drag; if (!D) return; this.drag = null; this.svg.classList.remove('moving'); if (back) this.g = D.from; this.changed(); } // back: it was a resting hand, not a drag
  // Moving symmetry and grids is a separate step, so their handles never lie under your drawing.
  adjust(on) {
    if (this.adjusting === on) return;
    const v = this.app.view; this.adjusting = on;
    if (on) {
      this.app.closePanel(); this.g.on = true; const k = +this.g.grid.kind; this.before = null;
      if (k) { // make room for points that lie off the page
        const lim = (v, m) => Math.min(m * 3.2, Math.max(-m * 2.2, v)), P = [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h], ...this.g.grid.v.slice(0, k).map(p => [lim(p[0], this.w), lim(p[1], this.h)])], S = P.map(p => this.scr(...p)), W = innerWidth, H = innerHeight;
        if (S.some(([x, y]) => x < 90 || y < 80 || x > W - 40 || y > H - 90)) { this.before = v.copy(); const xs = P.map(p => p[0]), ys = P.map(p => p[1]), d = this.app.dpr, a = Math.min(...xs), b = Math.min(...ys), w = Math.max(...xs) - a, h = Math.max(...ys) - b; v.fit(w, h, W * d, H * d, { t: 90 * d, b: 110 * d, l: 110 * d, r: 60 * d + (document.body.classList.contains('docked') ? 300 * d : 0) }); v.hold([w / 2 + a, h / 2 + b], ...v.toScreen(w / 2, h / 2)); this.app.moved(); }
      }
    } else if (this.before) { Object.assign(v, this.before); this.before = null; this.app.moved(); }
    this.draw(); this.app.edit.show(); this.app.bars();
  }
  reset() { // whatever is being adjusted goes back to the middle
    const g = this.g, d = this.fresh(this.w, this.h); Object.assign(g.sym, { x: d.sym.x, y: d.sym.y, r: 0 }); g.grid.v = this.vps(g.grid.kind); this.changed();
  }
  centre() { const a = this.g.aid, q = $('panel').getBoundingClientRect(), [x, y] = this.doc(q.width && q.left > innerWidth / 2 ? (q.left + 80) / 2 : q.width ? (q.right + innerWidth) / 2 : innerWidth / 2, innerHeight / 2); a.x = Math.min(this.w, Math.max(0, x)); a.y = Math.min(this.h, Math.max(0, y)); if (a.kind !== 'ruler') { const k = Math.min(innerWidth, innerHeight) * 0.22 / this.k / Math.max(a.w, a.h); a.w *= k; a.h *= k; } this.changed(); }

  /* ---------- what you see ---------- */
  draw() {
    const on = this.lit; this.svg.style.display = on ? '' : 'none'; if (!on) { this.lines.replaceChildren(); this.hands.replaceChildren(); return; }
    const g = this.g, { w, h } = this, part = [], R = this.svg.querySelector('rect'), n = v => v.toFixed(1), D = (cls, d) => part.push(`<path class="${cls}" d="${d}"/>`), ln = (p, q) => `M${n(p[0])} ${n(p[1])}L${n(q[0])} ${n(q[1])}`;
    R.setAttribute('width', w); R.setAttribute('height', h);
    const G = g.grid;
    if (G.kind !== 'off') {
      part.push(`<g opacity="${G.opacity}">`);
      if (G.kind === 'square') { let d = ''; for (let x = G.step; x < w; x += G.step) d += ln([x, 0], [x, h]); for (let y = G.step; y < h; y += G.step) d += ln([0, y], [w, y]); D('v0', d); }
      else {
        const V = G.v.slice(0, +G.kind), far = 4 * (w + h), C = [[0, 0], [w, 0], [w, h], [0, h]];
        V.forEach((p, i) => { // a fan of evenly spaced rays that just covers the page
          const inPage = p[0] > 0 && p[0] < w && p[1] > 0 && p[1] < h, mid = Math.atan2(h / 2 - p[1], w / 2 - p[0]), T = C.map(c => { const t = Math.atan2(c[1] - p[1], c[0] - p[0]) - mid; return Math.atan2(Math.sin(t), Math.cos(t)); });
          const a = inPage ? 0 : mid + Math.min(...T), b = inPage ? TAU : mid + Math.max(...T), L = far + Math.hypot(p[0], p[1]), N = inPage ? G.lines * 2 : G.lines; let d = ''; for (let j = 0; j < N; j++) { const t = a + (b - a) * (inPage ? j : j + 0.5) / N; d += ln(p, [p[0] + Math.cos(t) * L, p[1] + Math.sin(t) * L]); } D('v' + i, d);
        });
        const [a, b] = G.kind === '1' ? [G.v[0], [G.v[0][0] + 1, G.v[0][1]]] : G.v, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / L * 1e5, (b[1] - a[1]) / L * 1e5]; D('horizon', ln([a[0] - u[0], a[1] - u[1]], [a[0] + u[0], a[1] + u[1]]));
      }
      part.push('</g>');
    }
    const y = g.sym;
    if (y.kind !== 'off') {
      const rays = [], ax = y.r + (y.kind === 'ud' ? 0 : -Math.PI / 2), m = y.kind === 'round' ? y.n : y.kind === 'both' ? 4 : 2, all = y.kind === 'round' && y.mirror ? m * 2 : m; let d = '', e = '';
      for (let i = 0; i < all; i++) { const t = ax + i * TAU / all, p = ln([y.x, y.y], [y.x + Math.cos(t) * 3 * (w + h), y.y + Math.sin(t) * 3 * (w + h)]); if (all > m && i % 2) e += p; else d += p; }
      D('halo', d); D('axis', d); if (e) D('axis thin', e);
    }
    const a = g.aid;
    if (a.kind === 'ruler') { const c = Math.cos(a.r) * 1e5, s = Math.sin(a.r) * 1e5, d = ln([a.x - c, a.y - s], [a.x + c, a.y + s]); D('halo', d); D('edge', d); }
    else if (a.kind !== 'none') { const d = 'M' + this.outline().pts.map(p => p.map(n).join(' ')).join('L') + 'Z'; D('halo', d); D('edge', d); }
    this.lines.innerHTML = part.join(''); this.place();
  }
  place() { // the view moved: slide the lines and put the handles where they belong
    if (!this.lit) return;
    const v = this.app.view, k = this.app.dpr, c = Math.cos(v.r) * v.s / k, s = Math.sin(v.r) * v.s / k; this.pageG.setAttribute('transform', `matrix(${c} ${s} ${-s} ${c} ${v.x / k} ${v.y / k})`);
    const I = { move: 'M0-8V8M-8 0H8M-2.500-5.500L0-8l2.500 2.500M-2.500 5.500L0 8l2.500-2.500M-5.500-2.500L-8 0l2.500 2.500M5.500-2.500L8 0l-2.500 2.500', turn: 'M6.500-3A7 7 0 10 7 2M7.500-7v4.500H3', wide: 'M-8 0H8M-5-3l-3 3 3 3M5-3l3 3-3 3', tall: 'M0-8V8M-3-5l3-3 3 3M-3 5l3 3 3-3', size: 'M-6-6L6 6M-6-1.500V-6h4.500M6 1.500V6H1.500', dot: '' }, out = [], a = this.g.aid;
    if (this.usable && !this.adjusting && a.kind === 'ruler') { const [x, y] = this.scr(a.x, a.y), r = a.r + v.r, d = r * 180 / Math.PI, up = Math.cos(r) < -0.01 ? 180 : 0; out.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${d.toFixed(2)})"><rect class="body" x="${-RULER}" y="1" width="${RULER * 2}" height="${BODY}" rx="6"/><text transform="translate(0 ${BODY / 2 + 1}) rotate(${up})" text-anchor="middle" dominant-baseline="central">${deg(a.r)}</text></g>`); }
    for (const h of this.grips()) out.push(`<g class="grip${h.col === undefined ? '' : ' c' + h.col}" transform="translate(${h.x.toFixed(1)} ${h.y.toFixed(1)}) rotate(${['wide', 'tall', 'size'].includes(h.icon) ? (h.r * 180 / Math.PI).toFixed(1) : 0})"><circle r="${h.icon === 'dot' ? 11 : 15}"/><path d="${I[h.icon]}"/></g>`);
    this.hands.innerHTML = out.join('');
  }

  /* ---------- a grid from a picture ---------- */
  async fromPixels(px, w, h, k, x = 0, y = 0) { // k: picture pixels to page pixels; x, y: where it lies on the page
    await new Promise(r => setTimeout(r, 30)); // let the message show
    const f = vanishing(px, w, h); if (!f) return false;
    const G = this.g.grid, d = this.vps(f.kind); G.kind = f.kind; G.v = d.map((p, i) => f.v[i] ? [f.v[i][0] * k + x, f.v[i][1] * k + y] : p); this.g.on = true; this.changed(); return true;
  }
  async find(only) { // only: just the current layer
    const e = this.app.engine, k = Math.min(1, 800 / Math.max(e.w, e.h)), w = Math.round(e.w * k), h = Math.round(e.h * k); toast('Looking for straight lines…', { keep: true });
    const id = this.app.docId, px = await e.pixels(w, h, { k, ...(only ? { only: e.layer, clear: true } : {}) }); if (this.app.docId !== id) return;
    if (only) for (let i = 0; i < px.length; i += 4) { const a = px[i + 3] / 255; for (let j = 0; j < 3; j++) px[i + j] = px[i + j] * a + 255 * (1 - a); }
    this.found(await this.fromPixels(px, w, h, e.w / w));
  }
  found(ok) {
    if (ok) { this.adjust(true); toast({ 1: 'Found one vanishing point', 2: 'Found two vanishing points', 3: 'Found three vanishing points' }[this.g.grid.kind] + '. Drag the dots if a line is off.'); }
    else { const G = this.g.grid; if (!+G.kind) { G.kind = '2'; G.v = this.vps('2'); this.changed(); } this.adjust(true); toast('No clear straight lines in that picture. Drag the dots to match it by eye.', { keep: false }); }
  }

  /* ---------- the panel ---------- */
  panel(again) { // again: draw the panel afresh
    const g = this.g, a = g.aid, y = g.sym, G = g.grid, s = this.app.settings, set = f => v => { f(v); g.on = true; this.changed(); this.app.bars(); again(); }, soft = (t, f) => el('button', { class: 'soft', onclick: f }, t), more = (...k) => el('div', { class: 'pairs' }, k);
    return [el('h2', {}, 'Guides'),
      this.any && toggle(`Use guides${this.app.desk ? ' (H)' : ''}`, g.on, v => { g.on = v; this.changed(); this.app.bars(); again(); }),
      el('h3', {}, 'Ruler and shapes'), seg(AIDS, a.kind, set(v => { const was = a.kind; a.kind = v; if (v === 'none') return; if (was === 'none' || was === 'ruler' || v === 'ruler') this.centre(); if (v === 'ruler') a.r = 0; else if (was !== v) a.h = a.w; })),
      a.kind === 'poly' && range('Sides', a.sides, 3, 12, v => String(Math.round(v)), v => { a.sides = Math.round(v); this.draw(); }, () => this.changed()),
      a.kind !== 'none' && [el('p', { class: 'hint' }, a.kind === 'ruler' ? 'Start a stroke near the edge and it runs straight along it.' : 'Start near the line to trace it. Tap inside with Fill to fill it.'), more(soft('Bring to the middle', () => this.centre()))],
      el('h3', {}, 'Symmetry'), seg(SYMS, y.kind, set(v => { y.kind = v; })),
      y.kind === 'round' && [range('Parts', y.n, 2, 12, v => String(Math.round(v)), v => { y.n = Math.round(v); this.draw(); }, () => this.changed()), toggle('Mirror each part', y.mirror, v => { y.mirror = v; this.changed(); })],
      el('h3', {}, 'Grid'), seg(GRIDS, G.kind, set(v => { if (+v && !+G.kind || v === '1' || (G.kind === '1' && +v)) G.v = this.vps(v); G.kind = v; })),
      G.kind !== 'off' && [toggle('Strokes follow the grid', G.follow, v => { G.follow = v; this.changed(); }),
        G.kind === 'square' ? range('Square size', Math.sqrt(G.step), Math.sqrt(8), Math.sqrt(Math.min(this.w, this.h) / 2), v => String(Math.round(v * v)), v => { G.step = Math.round(v * v); this.draw(); }, () => this.changed()) : range('Lines', G.lines, 6, 80, v => String(Math.round(v)), v => { G.lines = Math.round(v); this.draw(); }, () => this.changed()),
        range('Visibility', G.opacity, 0.1, 1, pct, v => { G.opacity = v; this.draw(); }, () => this.changed())],
      (y.kind !== 'off' || +G.kind > 0) && more(soft(+G.kind && y.kind !== 'off' ? 'Move symmetry and grid' : +G.kind ? 'Move the vanishing points' : 'Move the symmetry line', () => this.adjust(true))),
      el('h3', {}, 'Perspective from a picture'), more(soft('Photo…', () => this.app.photoGrid()), soft('This layer', () => this.find(true)), soft('All layers', () => this.find(false))),
      el('h3', {}, 'Snap to shape'), toggle('Hold still to tidy a shape', s.snapShape, v => { s.snapShape = v; this.app.keep(); }),
      el('p', { class: 'hint' }, 'Draw a line, circle, triangle or box and keep the tip down. Move it to resize.')];
  }
}

/* ---------- what a guided stroke follows ---------- */
// Each has add(q): the guided places for a pen position; guess(q): one guided place for a predicted position, or null; end(): anything still owed.
class Rail { // a straight line without ends
  constructor(p, d) { this.p = p; this.d = d; }
  on(q) { const t = (q.x - this.p[0]) * this.d[0] + (q.y - this.p[1]) * this.d[1]; return { ...q, x: this.p[0] + this.d[0] * t, y: this.p[1] + this.d[1] * t }; }
  add(q) { return [this.on(q)]; } guess(q) { return this.on(q); } end() { return []; }
}
class Trace { // round the outline of a shape, corners included
  constructor(path, reach) { this.path = path; this.reach = reach; this.s = null; }
  add(q) {
    const P = this.path, was = this.s === null ? null : ((this.s % P.total) + P.total) % P.total, old = this.q; this.q = q;
    if (was === null) { this.s = P.near(q.x, q.y).s; const [x, y] = P.at(this.s); return [{ ...q, x, y }]; }
    const move = Math.hypot(q.x - old.x, q.y - old.y), to = was + P.gap(was, P.near(q.x, q.y, was, Math.min(P.total * 0.45, this.reach + move * 3)).s); if (Math.abs(to - was) < 0.05) return [];
    this.s = to; return P.steps(was, to).map(s => { const [x, y] = P.at(s), t = (s - was) / (to - was); return { ...q, x, y, p: old.p + (q.p - old.p) * t, t: old.t + (q.t - old.t) * t }; });
  }
  guess() { return null; } end() { return []; }
}
class Choose { // waits a moment to see which way you are going, then keeps to that direction of the grid
  constructor(p, ways, far) { this.p = p; this.ways = ways; this.far = far; this.wait = []; }
  add(q) {
    if (this.rail) return this.rail.add(q);
    this.wait.push(q); const x = q.x - this.p[0], y = q.y - this.p[1], d = Math.hypot(x, y); if (d < this.far) return [];
    let best = this.ways[0], c = -1; for (const w of this.ways) { const a = Math.abs(x * w[0] + y * w[1]) / d; if (a > c) { c = a; best = w; } }
    this.rail = new Rail(this.p, best); return this.wait.map(z => this.rail.on(z));
  }
  guess(q) { return this.rail ? this.rail.on(q) : null; }
  end() { return this.rail || !this.wait.length ? [] : [{ ...this.wait.reduce((a, b) => b.p > a.p ? b : a), x: this.p[0], y: this.p[1] }]; } // only a tap: leave a dot
}
