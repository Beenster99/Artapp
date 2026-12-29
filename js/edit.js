// Selecting, filling, and moving things: the outline you draw, the box with handles, and the bar at the bottom.
import { $, el, icon, toast, seg, toggle, range } from './ui.js';
import { shape, combine, invert, everything, similar } from './select.js';

const NS = 'http://www.w3.org/2000/svg', pct = v => Math.round(v * 100) + '%';
const mul = (p, q) => ({ a: p.a * q.a + p.b * q.c, b: p.a * q.b + p.b * q.d, c: p.c * q.a + p.d * q.c, d: p.c * q.b + p.d * q.d, x: p.a * q.x + p.b * q.y + p.x, y: p.c * q.x + p.d * q.y + p.y });
const put = (m, [x, y]) => [m.a * x + m.b * y + m.x, m.c * x + m.d * y + m.y];
const about = ([x, y], m) => mul({ a: 1, b: 0, c: 0, d: 1, x, y }, mul({ x: 0, y: 0, ...m }, { a: 1, b: 0, c: 0, d: 1, x: -x, y: -y }));

export class Edit {
  constructor(app) {
    this.app = app; this.svg = document.createElementNS(NS, 'svg'); this.svg.id = 'over'; $('c').after(this.svg);
    this.bar = el('div', { id: 'ctx', hidden: true }); document.body.append(this.bar);
    this.how = 'new'; this.box = null; this.path = null;
  }
  get e() { return this.app.engine; }
  get moving() { return !!this.e?.moving; }
  get takes() { return this.moving || ['select', 'fill'].includes(this.app.tool()); }
  wake() { this.e.dirty = true; this.app.wake(); }

  /* ---------- pointer ---------- */
  down(q, sx, sy, ev) { // q: the point on the picture; sx, sy: on the screen
    this.mode = ev?.shiftKey ? 'add' : ev?.altKey ? 'take' : this.how; // Shift and Alt win over the buttons, for this drag
    this.start = q; this.at = [q.x, q.y];
    if (this.moving) { this.grip = this.hit(sx, sy); this.from = this.m; return true; }
    if (this.app.tool() === 'fill') { this.pour(q.x, q.y); return false; }
    if (this.app.settings.sel === 'wand') { this.wand(q.x, q.y); return false; }
    this.path = [[q.x, q.y]]; this.far = 0; this.draw();
    return true;
  }
  drag(q, ev) {
    this.shift = !!ev?.shiftKey;
    if (this.moving) { if (this.grip) this.pull(q); return; }
    if (!this.path) return;
    const [x, y] = this.path.at(-1), d = Math.hypot(q.x - x, q.y - y);
    if (d * this.app.view.s < 1) return;
    this.far = Math.max(this.far, Math.hypot(q.x - this.start.x, q.y - this.start.y) * this.app.view.s / this.app.dpr);
    this.path.push([q.x, q.y]); this.draw();
  }
  up(cancelled) {
    const p = this.path; this.path = null; this.grip = null;
    if (this.moving) { if (cancelled && this.from) this.set(this.from); this.draw(); return; }
    this.draw();
    if (!p || cancelled) return;
    if (this.far < 6) { if (this.mode === 'new') this.e.setSel(null); }
    else this.e.setSel(combine(this.e.sel?.data, shape(this.app.settings.sel, p, this.e.w, this.e.h), this.mode));
    this.show(); this.wake();
  }
  async wand(x, y) {
    const how = this.mode, e = this.e, s = this.app.settings, px = await e.pixels(e.w, e.h, { n: 1, ...(s.fillAll ? {} : { only: e.layer, clear: true }) });
    e.setSel(combine(e.sel?.data, similar(px, e.w, e.h, x, y, s.tol), how)); this.show(); this.wake();
  }
  async pour(x, y) {
    const e = this.e, s = this.app.settings, G = this.app.guides;
    if (x < 0 || y < 0 || x >= e.w || y >= e.h || !this.app.canDraw()) return;
    const guide = G.inside(x, y), at = G.spots(x, y).filter(([u, v]) => u >= 0 && v >= 0 && u < e.w && v < e.h);
    if (e.sel && !e.sel.data[Math.floor(y) * e.w + Math.floor(x)]) return toast('That is outside the selection');
    const copies = guide && G.copies(), px = guide ? null : await e.pixels(e.w, e.h, { n: 1, ...(s.fillAll ? {} : { only: e.layer, clear: true }) });
    let d = null; const add = m => { d = combine(d, m, 'add'); };
    if (guide) for (const o of copies || [null]) add(shape('lasso', o ? guide.map(p => G.put(o, ...p)) : guide, e.w, e.h)); // the inside of a shape guide, whatever is drawn there
    else for (const [u, v] of at) if (!d || !d[Math.floor(v) * e.w + Math.floor(u)]) add(similar(px, e.w, e.h, u, v, s.tol, 2));
    if (e.sel) for (let i = 0; i < d.length; i++) d[i] = Math.min(d[i], e.sel.data[i]);
    e.fill(d, s.color); this.app.used(); this.wake();
  }

  /* ---------- move, turn and resize ---------- */
  async begin() {
    if (this.moving || !this.app.ready()) return;
    const e = this.e;
    this.starting = true; const ok = this.app.canDraw(); this.starting = false; // a whole group can be moved, though not painted on
    if (!ok) return;
    await this.app.settle();
    try { this.box = await e.beginMove(); } catch (x) { return toast(x.message); }
    if (!this.box) return toast('There is nothing here to move');
    this.m = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 }; this.app.closePanel(); this.show(); this.app.bars(); this.wake();
  }
  set(m) { this.m = m; this.e.move(m); this.draw(); this.wake(); }
  finish(keepIt) { if (!this.moving) return; this.e.endMove(keepIt); this.box = null; this.show(); this.app.bars(); this.wake(); }
  corners() { const [a, b, c, d] = this.box; return [[a, b], [c, b], [c, d], [a, d]]; }
  mid() { const [a, b, c, d] = this.box; return [(a + c) / 2, (b + d) / 2]; }
  spots() { // handles, on the screen
    const v = this.app.view, k = this.app.dpr, S = p => { const [x, y] = v.toScreen(...put(this.m, p)); return [x / k, y / k]; }, C = this.corners(), half = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const out = C.map((p, i) => ({ kind: 'corner', i, p: S(p) })); for (let i = 0; i < 4; i++) out.push({ kind: 'side', i, p: S(half(C[i], C[(i + 1) % 4])) });
    const top = out[4].p, c = S(this.mid()), n = Math.hypot(top[0] - c[0], top[1] - c[1]) || 1;
    out.push({ kind: 'turn', p: [top[0] + (top[0] - c[0]) / n * 38, top[1] + (top[1] - c[1]) / n * 38], from: top });
    return out;
  }
  hit(x, y) {
    let best = null, d = 26;
    for (const h of this.spots()) { const r = Math.hypot(h.p[0] - x, h.p[1] - y); if (r < d) { d = r; best = h; } }
    return best || { kind: 'move' };
  }
  pull(q) {
    const g = this.grip, s = [this.start.x, this.start.y], p = [q.x, q.y], C = this.corners(), f = this.from;
    if (g.kind === 'move') { const dx = p[0] - s[0], dy = p[1] - s[1]; return this.set({ ...f, x: f.x + (Math.abs(dx) < 1e-9 ? 0 : Math.round(dx)), y: f.y + Math.round(dy) }); } // whole pixels, so nothing blurs
    if (g.kind === 'turn') {
      const c = put(f, this.mid()); let t = Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(s[1] - c[1], s[0] - c[0]);
      const now = Math.atan2(f.c, f.a), step = Math.PI / 12, near = Math.round((now + t) / step) * step; if (Math.abs(now + t - near) < 0.03) t = near - now;
      return this.set(mul(about(c, { a: Math.cos(t), b: -Math.sin(t), c: Math.sin(t), d: Math.cos(t) }), f));
    }
    // Resize from the opposite corner or side, measured along the box's own directions.
    const half = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], hold = g.kind === 'corner' ? C[(g.i + 2) % 4] : half(C[(g.i + 2) % 4], C[(g.i + 3) % 4]), grab = g.kind === 'corner' ? C[g.i] : half(C[g.i], C[(g.i + 1) % 4]);
    const det = f.a * f.d - f.b * f.c, X = p[0] - s[0], Y = p[1] - s[1], dx = (f.d * X - f.b * Y) / det, dy = (-f.c * X + f.a * Y) / det, w = grab[0] - hold[0], h = grab[1] - hold[1];
    const lim = v => Math.abs(v) < 0.01 ? 0.01 * (Math.sign(v) || 1) : v;
    let kx = w ? lim((w + dx) / w) : 1, ky = h ? lim((h + dy) / h) : 1;
    if (g.kind === 'corner' && this.app.settings.keepShape !== !!this.shift) kx = ky = lim(((w + dx) * w + (h + dy) * h) / (w * w + h * h));
    this.set(mul(f, about(hold, { a: kx, b: 0, c: 0, d: ky })));
  }
  nudge(x, y) { this.set({ ...this.m, x: this.m.x + x, y: this.m.y + y }); }
  spin(m) { this.set(mul(this.m, about(this.mid(), m))); }

  /* ---------- what you see ---------- */
  draw() { // called whenever the view moves too
    const v = this.app.view, k = this.app.dpr, S = p => v.toScreen(...p).map(n => (n / k).toFixed(1)).join(' '), part = [];
    if (this.moving) {
      const line = 'M' + this.corners().map(p => S(put(this.m, p))).join('L') + 'Z', H = this.spots(), t = H.at(-1);
      part.push(`<path class="edge" d="${line}"/><path class="edge in" d="${line}"/><path class="edge in" d="M${t.from.join(' ')}L${t.p.join(' ')}"/>`);
      for (const h of H) part.push(h.kind === 'side' ? `<rect x="${h.p[0] - 6}" y="${h.p[1] - 6}" width="12" height="12" rx="3"/>` : `<circle cx="${h.p[0]}" cy="${h.p[1]}" r="${h.kind === 'turn' ? 9 : 8}"/>`);
    } else if (this.path?.length > 1) {
      const p = this.path, a = p[0], b = p.at(-1), kind = this.app.settings.sel; let d;
      if (kind === 'lasso') d = 'M' + p.map(S).join('L') + 'Z';
      else if (kind === 'box') d = 'M' + [a, [b[0], a[1]], b, [a[0], b[1]]].map(S).join('L') + 'Z';
      else { const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], rx = Math.abs(a[0] - b[0]) / 2, ry = Math.abs(a[1] - b[1]) / 2; d = 'M' + Array.from({ length: 48 }, (_, i) => S([c[0] + rx * Math.cos(i * Math.PI / 24), c[1] + ry * Math.sin(i * Math.PI / 24)])).join('L') + 'Z'; }
      part.push(`<path class="edge" d="${d}"/><path class="edge in" d="${d}"/>`);
    }
    if (this.guide) { const d = 'M' + this.guide.map(q => S([q.x, q.y])).join('L'); part.push(`<path class="edge" d="${d}"/><path class="edge in" d="${d}"/>`); }
    this.svg.innerHTML = part.join('');
  }
  sync() { if (this.box && !this.moving) this.box = null; this.show(); } // after an undo, or when the tool changes
  show() {
    this.app.guides?.place(); // its handles step aside while something is being moved
    const s = this.app.settings, e = this.e, t = this.app.tool(), b = (ic, label, f, off) => el('button', { disabled: !!off, onclick: f }, icon(ic), label), save = this.app.keep;
    this.draw();
    let kids = null;
    if (!this.app.open()) kids = null;
    else if (this.app.guides.adjusting) kids = [el('div', { class: 'line' }, el('span', {}, 'Drag the dots to move the guides'), el('button', { class: 'soft', onclick: () => this.app.guides.reset() }, 'Reset'), el('button', { class: 'main', onclick: () => this.app.guides.adjust(false) }, 'Done'))];
    else if (this.moving) {
      kids = [el('div', { class: 'line' }, b('flipx', 'Flip across', () => this.spin({ a: -1, b: 0, c: 0, d: 1 })), b('flipy', 'Flip down', () => this.spin({ a: 1, b: 0, c: 0, d: -1 })), b('redo', 'Turn 90°', () => this.spin({ a: 0, b: -1, c: 1, d: 0 })),
        toggle('Keep shape', s.keepShape, v => { s.keepShape = v; save(); }), el('button', { class: 'soft', onclick: () => this.finish(false) }, 'Cancel'), el('button', { class: 'main', onclick: () => this.finish(true) }, 'Done'))];
    } else if (t === 'select') {
      const act = f => () => { f(); this.show(); this.wake(); };
      kids = [el('div', { class: 'line' }, seg([['lasso', 'Lasso'], ['box', 'Box'], ['oval', 'Oval'], ['wand', 'Wand']], s.sel, v => { s.sel = v; save(); this.show(); }), seg([['new', 'New'], ['add', 'Add'], ['take', 'Take away']], this.how, v => { this.how = v; })),
        s.sel === 'wand' && this.look(),
        el('div', { class: 'line' }, b('move', 'Move', () => this.begin()), ...(e.sel ? [b('copy', 'To new layer', act(() => { if (e.copySelected() === false) this.app.full(); }), e.layer.group), b('fill', 'Fill', act(() => { if (this.app.canDraw()) { e.fill(e.sel.data, s.color); this.app.used(); } }), e.layer.group), b('wipe', 'Clear', act(() => e.clearLayer()), e.layer.group), b('mask', 'Mask', act(() => { if (e.addMask() === false) this.app.full(); }), !!e.layer.mask)] : [b('layers', 'Layer’s paint', async () => { e.setSel(await e.layerSel()); this.show(); this.wake(); }, e.layer.group)]),
          b('invert', e.sel ? 'Invert' : 'All', act(() => e.setSel(e.sel ? invert(e.sel.data) : everything(e.w, e.h)))), e.sel && b('close', 'Deselect', act(() => e.setSel(null))))];
    } else if (t === 'fill') kids = [el('div', { class: 'line' }, el('b', {}, 'Tap an area to fill it'), e.sel && el('span', {}, 'Stays inside the selection')), this.look()];
    else if (e.sel) kids = [el('div', { class: 'line' }, el('span', {}, 'Painting stays inside the selection'), el('button', { class: 'soft', onclick: () => { e.setSel(null); this.show(); this.wake(); } }, 'Deselect'))];
    else if (e.onMask && e.layer?.mask) kids = [el('div', { class: 'line' }, el('span', {}, 'On the mask: the eraser hides, the pencil brings back'), el('button', { class: 'soft', onclick: () => { e.onMask = false; this.app.changed(); this.show(); this.wake(); } }, 'Back to the layer'))];
    this.bar.hidden = !kids;
    this.bar.replaceChildren(...(kids || []).filter(Boolean));
  }
  look() {
    const s = this.app.settings, save = this.app.keep;
    return el('div', { class: 'line' }, range('Colour range', s.tol, 0, 0.6, pct, v => { s.tol = v; }, save), toggle('Look at all layers', s.fillAll, v => { s.fillAll = v; save(); }));
  }
}
