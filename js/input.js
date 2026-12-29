// Pencil, finger and mouse handling, and the view (pan, zoom, rotate).
import { Stroke, trace } from './brushes.js';
import { recognise, pull } from './shapes.js';

export class View {
  constructor() { this.s = 1; this.r = 0; this.x = 0; this.y = 0; }
  copy() { return Object.assign(new View(), this); }
  toScreen(x, y) { const c = Math.cos(this.r) * this.s, n = Math.sin(this.r) * this.s; return [c * x - n * y + this.x, n * x + c * y + this.y]; }
  inverse() { const c = Math.cos(this.r) / this.s, n = Math.sin(this.r) / this.s; return { a: c, b: n, c: -n, d: c, x: -(c * this.x + n * this.y), y: n * this.x - c * this.y }; }
  toDoc(x, y) { const i = this.inverse(); return [i.a * x + i.b * y + i.x, i.c * x + i.d * y + i.y]; }
  spin(by, from, to) { const d = this.toDoc(...from); if (by) this.r = Math.atan2(Math.sin(this.r + by), Math.cos(this.r + by)); this.hold(d, ...to); } // turned about a point, which moves from one place on the screen to another
  hold(docPt, sx, sy) { const [a, b] = this.toScreen(...docPt); this.x += sx - a; this.y += sy - b; } // keep a point of the picture under a point of the screen
  fit(w, h, W, H, pad) {
    const turn = Math.round(this.r / (Math.PI / 2)) * Math.PI / 2, side = Math.abs(Math.sin(turn)) > 0.5;
    this.r = turn;
    const dw = side ? h : w, dh = side ? w : h;
    this.s = Math.min((W - pad.l - pad.r) / dw, (H - pad.t - pad.b) / dh);
    this.x = this.y = 0;
    this.hold([w / 2, h / 2], (pad.l + W - pad.r) / 2, (pad.t + H - pad.b) / 2);
  }
}

// Pressure and lean of a pen, as the brushes want them.
export function lean(e) {
  let alt = e.altitudeAngle, az = e.azimuthAngle, p = e.pressure;
  if (e.pointerType !== 'pen') { alt = Math.PI / 2; az = 0; p = 0.42; }
  else if (alt === undefined || (alt === Math.PI / 2 && (e.tiltX || e.tiltY))) {
    const a = Math.tan((e.tiltX || 0) * Math.PI / 180), b = Math.tan((e.tiltY || 0) * Math.PI / 180);
    alt = Math.atan(1 / Math.max(1e-6, Math.hypot(a, b))); az = Math.atan2(b, a);
  }
  return { p, alt, az: az || 0 };
}
const TAP_MS = 300, TAP_MOVE = 10;

// Paint that moves what is under it. It cannot be redrawn while it is being laid.
const isPaint = b => b.kind === 'water' || b.kind === 'oil';
export class Input {
  // app: {engine, view, brush(), color(), tool(), settings, on*...}
  constructor(cv, app) {
    this.cv = cv; this.app = app; this.touches = new Map(); this.stroke = null; this.gesture = null; this.penAt = -1e9; this.lead = []; this.last = null;
    this.stats = { co: 0, times: [] };
    cv.addEventListener('pointerdown', e => this.down(e));
    cv.addEventListener('pointermove', e => this.move(e));
    cv.addEventListener('pointerup', e => this.up(e, false));
    cv.addEventListener('pointercancel', e => this.up(e, true));
    cv.addEventListener('pointerleave', () => app.ring(null));
    cv.addEventListener('wheel', e => this.wheel(e), { passive: false });
    // The side buttons of a mouse go back a page in a browser, which would leave the drawing.
    for (const t of ['mousedown', 'mouseup', 'auxclick']) document.addEventListener(t, e => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
    for (const t of ['touchstart', 'touchmove', 'touchend']) cv.addEventListener(t, e => e.preventDefault(), { passive: false });
    for (const t of ['contextmenu', 'gesturestart', 'gesturechange', 'dblclick', 'selectstart']) document.addEventListener(t, e => { if (!e.target.closest?.('input,textarea')) e.preventDefault(); });
  }
  dpr() { return this.app.dpr; }
  // From the canvas as it really is on the screen, not the window size, which iPadOS sometimes reports wrongly.
  pt(e) { const b = this.app.box, c = this.cv; return [(e.clientX - b.left) * c.width / b.width, (e.clientY - b.top) * c.height / b.height]; }
  read(e) {
    const [x, y] = this.app.view.toDoc(...this.pt(e));
    let { p, alt, az } = lean(e), sham = false;
    if (e.pointerType === 'pen') { if (Math.abs(alt - Math.PI / 2) > 0.02) this.tilts = true; }
    if (this.app.side && (e.pointerType === 'mouse' || (e.pointerType === 'pen' && !this.tilts))) { alt = 0.4; az = 0.7; sham = true; } // no tilt here, so S leans the pencil over
    return { x, y, p, alt, az: (az || 0) - this.app.view.r, t: e.timeStamp, sham };
  }

  // A mouse has no pressure, so its line starts fine and gets lighter as it speeds up.
  mouse(q, e) {
    const m = this.speed, v = !m || e.timeStamp <= m.t ? null : Math.hypot(e.clientX - m.x, e.clientY - m.y) / (e.timeStamp - m.t);
    if (!m) this.speed = { x: e.clientX, y: e.clientY, t: e.timeStamp, p: 0.16 };
    else if (v !== null) { const want = 0.58 - 0.34 * Math.min(1, v / 2.4), k = 1 - Math.exp(-(e.timeStamp - m.t) / 50); Object.assign(m, { x: e.clientX, y: e.clientY, t: e.timeStamp, p: m.p + (want - m.p) * k }); }
    return { ...q, p: this.speed.p };
  }

  down(e) {
    const app = this.app;
    if (!app.ready()) return;
    if (!this.stroke) app.measure();
    if (app.closeQuick()) return; // a click outside the menu only closes it
    if (e.pointerType === 'mouse' && e.button > 2) { if (!this.stroke) { if (e.button === 3) app.undo(); else if (e.button === 4) app.redo(); } return; }
    if (e.pointerType === 'pen') { this.penAt = performance.now(); app.penSeen(); if (this.editing != null) { this.editing = null; app.edit.up(true); } if (app.guides.drag?.type === 'touch') app.guides.stop(true); if (this.gesture) this.endGesture(false); this.touches.clear(); if (this.stroke) this.finish(true); }
    if (e.pointerType === 'touch') {
      if (this.stroke?.type === 'pen' || performance.now() - this.penAt < 200) return; // a resting hand
      if (e.width > 90 || e.height > 90) return;
      if (!this.stroke && !this.touches.size && app.guides.grab(e)) { try { this.cv.setPointerCapture(e.pointerId); } catch {} return; }
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      try { this.cv.setPointerCapture(e.pointerId); } catch {}
      if (this.touches.size >= 2) {
        if (this.stroke) this.finish(true);
        if (this.pan) this.pan = null;
        if (this.editing != null) { this.editing = null; app.edit.up(true); }
        this.startGesture(); return;
      }
      this.touchAt = performance.now();
      if (!app.settings.finger && app.tool() !== 'picker' && (!app.edit.moving || app.edit.warping) && !app.guides.adjusting) return;
    }
    if (this.stroke) return;
    if (this.line || this.turn || this.sizing || this.pan) return;
    if (e.button === 2 && e.pointerType !== 'touch' && app.desk) { if (app.edit.warping) return; app.focusCanvas(); try { this.cv.setPointerCapture(e.pointerId); } catch {} this.sizing = { id: e.pointerId, x: e.clientX, y: e.clientY, size: app.brush().size, on: false }; return; }
    if (e.pointerType === 'mouse' && e.button === 2) return;
    if (e.pointerType !== 'touch' && e.button === 0 && !app.keys.r && !app.keys.space && !app.keys.alt && app.guides.grab(e)) { try { this.cv.setPointerCapture(e.pointerId); } catch {} return; }
    app.focusCanvas();
    try { this.cv.setPointerCapture(e.pointerId); } catch {}
    if (e.pointerType !== 'touch' && app.keys.r) { this.turn = { id: e.pointerId, a: this.angle(e), r: app.view.r }; return; }
    if ((e.pointerType === 'mouse' && e.button === 1) || (e.pointerType !== 'touch' && app.keys.space)) { e.preventDefault(); this.pan = { id: e.pointerId, p: this.pt(e) }; return; }
    if (app.guides.adjusting) { this.pan = { id: e.pointerId, p: this.pt(e) }; return; }
    if (e.pointerType === 'pen' && (e.button === 5 || e.buttons & 32) && !app.edit.moving) app.flip(true); // the eraser end of a pen
    if (app.edit.takes && !app.erasing) { if (app.edit.down(this.read(e), e.clientX, e.clientY, e)) this.editing = e.pointerId; return; }
    if ((app.tool() === 'picker' || app.keys.alt) && !app.erasing) { this.picking = e.pointerId; app.pick(e.clientX, e.clientY, false); return; }
    if (!app.canDraw()) { app.flip(false); return; }
    if (e.shiftKey && e.pointerType !== 'touch') { const q = this.read(e); this.line = { id: e.pointerId, a: q, b: q, p: q.p, x: e.clientX, y: e.clientY }; app.ring(null); return; }
    const brush = { ...app.brush() }, mouse = e.pointerType === 'mouse';
    if (mouse) { this.speed = null; brush.smoothing = Math.max(brush.smoothing, 0.35); }
    const aim = app.guides.start(this.read(e), e); if (aim) brush.smoothing = 0; // a guide steadies the line already
    this.stroke = { brush, aim, rec: aim || !app.settings.snapShape || brush.spray || brush.kind === 'smudge' ? null : [], still: { x: e.clientX, y: e.clientY, t: performance.now() }, id: e.pointerId, type: e.pointerType, s: new Stroke(brush, app.settings.feel), mouse: mouse && app.settings.mouseVaries, pred: [], t: 0 };
    app.engine.begin(brush, app.color(), app.many());
    this.put(this.feel(e));
    app.drawing(true); if (!mouse) app.ring(null);
    this.app.wake();
  }

  feel(e) { const q = this.read(e); return this.stroke.mouse ? this.mouse(q, e) : q; }
  // One pen position into the stroke, along a guide if there is one.
  put(q) { const k = this.stroke; if (!k.aim) { k.rec?.push(q); k.s.add(q); return; } for (const p of k.aim.add(q)) k.s.add(p); }
  paint(dabs) { this.app.engine.draw(this.app.guides.mirror(dabs)); }

  /* hold still at the end of a stroke to turn it into a clean shape */
  hold() {
    const k = this.stroke, app = this.app, now = performance.now();
    if (!k.rec || k.still.tried || now - k.still.t < (isPaint(k.brush) ? 900 : 600)) return;
    k.still.tried = true;
    const sh = recognise(k.rec.map(q => [q.x, q.y]), { turn: app.view.r, least: 36 * app.dpr / app.view.s });
    if (!sh) return;
    k.snap = { first: sh, now: sh, from: [k.s.raw.x, k.s.raw.y], x: k.still.x, y: k.still.y }; k.pred = [];
    this.shape(); app.snapped?.(sh.kind);
  }
  // Lays the clean shape in place of what was drawn, with the pressure it was drawn with.
  shape() {
    const k = this.stroke, app = this.app, g = app.engine, dabs = app.guides.mirror(trace(k.brush, app.settings.feel, k.snap.now.path, k.rec, k.s.salt));
    k.snap.due = false;
    if (isPaint(k.brush)) { if (!k.snap.off) g.cancel(); k.snap.off = false; g.begin(k.brush, app.color(), app.many()); g.draw(dabs); }
    else { g.drawTail([]); g.restroke(dabs); }
  }
  reshape(e) {
    const k = this.stroke, S = k.snap, app = this.app;
    if (!S.moved && Math.hypot(e.clientX - S.x, e.clientY - S.y) < 7) return;
    S.moved = true; S.now = pull(S.first, S.from, app.view.toDoc(...this.pt(e)), app.view.r); S.due = true;
    if (isPaint(k.brush)) { if (!S.off) { S.off = true; app.engine.cancel(); } app.edit.guide = S.now.path.pts.map(([x, y]) => ({ x, y })); app.edit.draw(); } // wet paint cannot be moved, so it goes down again when you let go
    app.wake();
  }
  angle(e) { return Math.atan2(e.clientY - innerHeight / 2, e.clientX - innerWidth / 2); }
  // Shift: a straight line, close to level, upright or a 15 degree step if you are near one.
  lineTo(e) {
    const L = this.line, q = this.read(e), r = this.app.view.r, from = L.a, d = Math.hypot(q.x - from.x, q.y - from.y), a = Math.atan2(q.y - from.y, q.x - from.x) + r, step = Math.PI / 12, near = Math.round(a / step) * step;
    L.far ||= Math.hypot(e.clientX - L.x, e.clientY - L.y) > 4; L.p = Math.max(L.p, q.p);
    L.b = Math.abs(a - near) < 0.035 ? { ...q, x: from.x + Math.cos(near - r) * d, y: from.y + Math.sin(near - r) * d } : q;
  }
  endLine(cancelled) {
    const app = this.app, L = this.line, last = this.last; this.line = null; app.edit.guide = null; app.edit.draw();
    const joined = !L.far && last?.doc === app.docId ? last : null;
    if (!cancelled && (L.far || joined)) this.straight(joined ? { ...L.a, x: joined.x, y: joined.y } : L.a, joined ? L.a : L.b, L.p);
    else if (!cancelled) this.straight(L.a, L.a, L.p);
    app.flip(false);
  }
  straight(a, b, p) {
    const app = this.app, g = app.engine, brush = { ...app.brush(), smoothing: 0 }, s = new Stroke(brush, app.settings.feel), n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6));
    const lay = d => g.draw(app.guides.mirror(d));
    g.begin(brush, app.color(), app.many()); app.drawing(true);
    for (let i = 0; i <= n; i++) { const t = i / n; s.add({ ...b, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p, t: i * 4 }); if (i % 100 === 99) lay(s.take()); }
    s.end(); lay(s.take()); g.commit(); this.last = { x: b.x, y: b.y, doc: app.docId }; app.drawing(false); app.wake();
  }

  move(e) {
    const app = this.app;
    if (app.swung()) app.measure(); // the iPad has turned, and the page hears of it later than the pen does
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (app.guides.moves(e)) return;
    if (this.touches.has(e.pointerId)) { const t = this.touches.get(e.pointerId); t.x = e.clientX; t.y = e.clientY; if (this.gesture) { this.moveGesture(); return; } }
    if (this.pan?.id === e.pointerId) { const p = this.pt(e); app.view.x += p[0] - this.pan.p[0]; app.view.y += p[1] - this.pan.p[1]; this.pan.p = p; app.moved(); return; }
    if (this.turn?.id === e.pointerId) { const v = app.view, c = [this.cv.width / 2, this.cv.height / 2], d = v.toDoc(...c); let r = this.turn.r + this.angle(e) - this.turn.a; const q = Math.round(r / (Math.PI / 2)) * Math.PI / 2; if (Math.abs(r - q) < 0.04) r = q; v.r = r; v.hold(d, ...c); app.moved(true); return; }
    if (this.sizing?.id === e.pointerId) { const z = this.sizing, dx = e.clientX - z.x; z.on ||= Math.hypot(dx, e.clientY - z.y) > 6; if (z.on) { app.setSize(z.size * Math.exp(dx / 140)); app.ring(z.x, z.y); } return; }
    if (this.line?.id === e.pointerId) { this.lineTo(e); app.edit.guide = [this.line.a, this.line.b]; app.edit.draw(); return; }
    if (this.editing === e.pointerId) { app.edit.drag(this.read(e), e); if (app.edit.warping && e.pointerType === 'mouse') app.ring(e.clientX, e.clientY); return; }
    if (this.picking === e.pointerId) { app.pick(e.clientX, e.clientY, false); return; }
    const k = this.stroke;
    if (!k) { if (e.pointerType !== 'touch' && !e.buttons) { if (e.pointerType === 'pen') app.penSeen(); app.ring(e.clientX, e.clientY); } return; }
    if (e.pointerId !== k.id) return;
    if (k.type === 'mouse') app.ring(e.clientX, e.clientY);
    if (k.snap) return this.reshape(e);
    if (Math.hypot(e.clientX - k.still.x, e.clientY - k.still.y) > 4) k.still = { x: e.clientX, y: e.clientY, t: performance.now() };
    let ev = e.getCoalescedEvents?.() || [];
    if (!ev.length) ev = [e];
    for (const c of ev) { if (c.timeStamp < k.t) continue; k.t = c.timeStamp; this.put(this.feel(c)); }
    k.pred = app.settings.predict ? (e.getPredictedEvents?.() || []).slice(0, 4).map(c => this.read(c)) : [];
    if (k.aim) k.pred = k.pred.map(q => k.aim.guess(q)).filter(Boolean);
    app.wake();
  }

  up(e, cancelled) {
    const app = this.app;
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (app.guides.release(e, cancelled)) return;
    if (this.pan?.id === e.pointerId) this.pan = null;
    if (this.turn?.id === e.pointerId) { this.turn = null; return; }
    if (this.sizing?.id === e.pointerId) { const z = this.sizing; this.sizing = null; if (!z.on && !cancelled) app.quick(e.clientX, e.clientY); return; }
    if (this.line?.id === e.pointerId) { if (!cancelled) this.lineTo(e); this.endLine(cancelled); return; }
    if (this.editing === e.pointerId) { this.editing = null; app.edit.up(cancelled); return; }
    if (this.picking === e.pointerId) { this.picking = null; app.pick(e.clientX, e.clientY, true); }
    if (this.touches.delete(e.pointerId) && this.gesture) { if (!this.touches.size) this.endGesture(!cancelled); else this.startPair(); return; }
    if (this.stroke?.id === e.pointerId) this.finish(cancelled && e.pointerType === 'touch');
  }
  drop(discard = true) { if (this.line) this.endLine(discard); if (this.stroke) this.finish(discard); } // whatever is being drawn: thrown away, or kept as it is
  // The iPad was turned: positions from before mean nothing now, so what was being drawn ends where it was.
  swing() { this.drop(false); this.touches.clear(); this.gesture = this.pan = this.turn = this.sizing = null; if (this.editing != null) { this.editing = null; this.app.edit.up(false); } }
  finish(discard) {
    const k = this.stroke, g = this.app.engine;
    if (k.snap) { if (!discard && k.snap.due) this.shape(); this.app.edit.guide = null; this.app.edit.draw(); }
    this.stroke = null; this.app.guides.let();
    if (discard) g.cancel();
    else {
      if (!k.snap) { for (const p of k.aim?.end() || []) k.s.add(p); if (k.s.raw) { k.s.end(); this.paint(k.s.take()); } }
      g.commit(); const at = k.snap ? k.snap.now.path.at(k.snap.now.path.total) : k.s.raw && [k.s.raw.x, k.s.raw.y]; if (at) this.last = { x: at[0], y: at[1], doc: this.app.docId };
    }
    this.app.flip(false); this.app.drawing(false); this.app.wake();
  }
  // Called once per screen update while something is being drawn.
  frame() {
    const k = this.stroke;
    if (!k) return;
    if (!k.snap) this.hold();
    if (k.snap) { if (k.snap.due && !k.snap.off) this.shape(); return; }
    this.paint(k.s.take());
    this.app.engine.drawTail(this.app.guides.mirror(k.s.tail(k.pred)));
  }

  /* two-finger pan, zoom and turn; quick taps for undo and redo */
  startGesture() {
    if (!this.gesture) this.gesture = { t: this.touchAt, max: 0, moved: false, from: this.app.view.copy() };
    this.gesture.max = Math.max(this.gesture.max, this.touches.size);
    this.startPair();
  }
  startPair() {
    const [a, b] = [...this.touches.values()], g = this.gesture;
    if (!a || !b) { g.pair = null; return; }
    g.pair = { d: Math.hypot(b.x - a.x, b.y - a.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), s: this.app.view.s, r: this.app.view.r, doc: this.app.view.toDoc((a.x + b.x) / 2 * this.dpr(), (a.y + b.y) / 2 * this.dpr()), turn: 0 };
  }
  moveGesture() {
    const g = this.gesture, all = [...this.touches.values()], [a, b] = all;
    if (!g.moved && all.some(t => Math.hypot(t.x - t.x0, t.y - t.y0) > TAP_MOVE)) { g.moved = true; this.startPair(); }
    if (!g.moved || !g.pair || !b) return;
    const p = g.pair, v = this.app.view, d = Math.hypot(b.x - a.x, b.y - a.y);
    let turn = Math.atan2(b.y - a.y, b.x - a.x) - p.ang;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (!p.turn && Math.abs(turn) > 0.12) p.turn = Math.sign(turn) * 0.12; // ignore small accidental twists
    v.s = Math.min(24, Math.max(0.05, p.s * d / p.d));
    let r = p.r + (p.turn ? turn - p.turn : 0);
    const q = Math.round(r / (Math.PI / 2)) * Math.PI / 2;
    if (Math.abs(r - q) < 0.05) r = q;
    v.r = r;
    v.hold(p.doc, (a.x + b.x) / 2 * this.dpr(), (a.y + b.y) / 2 * this.dpr());
    this.app.moved(true);
  }
  endGesture(tapOk) {
    const g = this.gesture; this.gesture = null;
    if (tapOk && !g.moved && performance.now() - g.t < TAP_MS) { if (g.max === 2) this.app.undo(); else if (g.max === 3) this.app.redo(); }
  }
  zoomAt(k, x, y) { const v = this.app.view, d = v.toDoc(x, y); v.s = Math.min(24, Math.max(0.05, v.s * k)); v.hold(d, x, y); this.app.moved(true); }
  wheel(e) {
    e.preventDefault();
    if (!this.app.ready() || this.stroke) return;
    const app = this.app, unit = e.deltaMode ? 30 : 1, v = app.view, [x, y] = this.pt(e), dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.altKey && app.edit.warping) return app.edit.bendSize(app.edit.bendy.size * Math.exp(-dy * 0.0012));
    if (e.altKey) return app.setSize(app.brush().size * Math.exp(-dy * 0.0012), true);
    if (e.shiftKey) { const d = v.toDoc(x, y); v.r += (dy || dx) * 0.001; v.hold(d, x, y); app.moved(); }
    else if (e.ctrlKey) this.zoomAt(Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01), x, y); // also what a touchpad pinch sends
    else if (app.settings.wheel === 'move') { v.x -= dx * this.dpr(); v.y -= dy * this.dpr(); app.moved(); }
    else { if (dx) { v.x -= dx * this.dpr(); app.moved(); } if (dy) this.zoomAt(Math.exp(-dy * 0.0015), x, y); }
  }
}
