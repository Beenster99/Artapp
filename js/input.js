// Pencil, finger and mouse handling, and the view (pan, zoom, rotate).
import { Stroke } from './brushes.js';

export class View {
  constructor() { this.s = 1; this.r = 0; this.x = 0; this.y = 0; }
  copy() { return Object.assign(new View(), this); }
  toScreen(x, y) { const c = Math.cos(this.r) * this.s, n = Math.sin(this.r) * this.s; return [c * x - n * y + this.x, n * x + c * y + this.y]; }
  inverse() { const c = Math.cos(this.r) / this.s, n = Math.sin(this.r) / this.s; return { a: c, b: n, c: -n, d: c, x: -(c * this.x + n * this.y), y: n * this.x - c * this.y }; }
  toDoc(x, y) { const i = this.inverse(); return [i.a * x + i.b * y + i.x, i.c * x + i.d * y + i.y]; }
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

const TAP_MS = 300, TAP_MOVE = 10;

export class Input {
  // app: {engine, view, brush(), color(), tool(), settings, on*...}
  constructor(cv, app) {
    this.cv = cv; this.app = app; this.touches = new Map(); this.stroke = null; this.gesture = null; this.penAt = -1e9; this.lead = [];
    this.stats = { co: 0, times: [] };
    cv.addEventListener('pointerdown', e => this.down(e));
    cv.addEventListener('pointermove', e => this.move(e));
    cv.addEventListener('pointerup', e => this.up(e, false));
    cv.addEventListener('pointercancel', e => this.up(e, true));
    cv.addEventListener('pointerleave', () => app.ring(null));
    cv.addEventListener('wheel', e => this.wheel(e), { passive: false });
    for (const t of ['touchstart', 'touchmove', 'touchend']) cv.addEventListener(t, e => e.preventDefault(), { passive: false });
    for (const t of ['contextmenu', 'gesturestart', 'gesturechange', 'dblclick', 'selectstart']) document.addEventListener(t, e => { if (!e.target.closest?.('input,textarea')) e.preventDefault(); });
  }
  dpr() { return this.app.dpr; }
  pt(e) { return [e.clientX * this.dpr(), e.clientY * this.dpr()]; }
  read(e) {
    const [x, y] = this.app.view.toDoc(...this.pt(e));
    let alt = e.altitudeAngle, az = e.azimuthAngle, p = e.pressure;
    if (e.pointerType !== 'pen') { alt = Math.PI / 2; az = 0; p = 0.42; }
    else if (alt === undefined || (alt === Math.PI / 2 && (e.tiltX || e.tiltY))) {
      const a = Math.tan((e.tiltX || 0) * Math.PI / 180), b = Math.tan((e.tiltY || 0) * Math.PI / 180);
      alt = Math.atan(1 / Math.max(1e-6, Math.hypot(a, b))); az = Math.atan2(b, a);
    }
    return { x, y, p, alt, az: (az || 0) - this.app.view.r, t: e.timeStamp };
  }

  down(e) {
    const app = this.app;
    if (!app.ready()) return;
    if (e.pointerType === 'pen') { this.penAt = performance.now(); app.penSeen(); if (this.editing != null) { this.editing = null; app.edit.up(true); } if (this.gesture) this.endGesture(false); this.touches.clear(); if (this.stroke) this.finish(true); }
    if (e.pointerType === 'touch') {
      if (this.stroke?.type === 'pen' || performance.now() - this.penAt < 200) return; // a resting hand
      if (e.width > 90 || e.height > 90) return;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      try { this.cv.setPointerCapture(e.pointerId); } catch {}
      if (this.touches.size >= 2) {
        if (this.stroke) this.finish(true);
        if (this.pan) this.pan = null;
        if (this.editing != null) { this.editing = null; app.edit.up(true); }
        this.startGesture(); return;
      }
      this.touchAt = performance.now();
      if (!app.settings.finger && app.tool() !== 'picker' && !app.edit.moving) return;
    }
    if (this.stroke) return;
    if (e.pointerType === 'mouse' && e.button === 2) return;
    app.focusCanvas();
    try { this.cv.setPointerCapture(e.pointerId); } catch {}
    if (e.pointerType === 'mouse' && (e.button === 1 || app.keys.space)) { e.preventDefault(); this.pan = { id: e.pointerId, p: this.pt(e) }; return; }
    if (app.edit.takes) { if (app.edit.down(this.read(e), e.clientX, e.clientY)) this.editing = e.pointerId; return; }
    if (app.tool() === 'picker' || app.keys.alt) { this.picking = e.pointerId; app.pick(e.clientX, e.clientY, false); return; }
    if (!app.canDraw()) return;
    const brush = { ...app.brush() };
    this.stroke = { id: e.pointerId, type: e.pointerType, s: new Stroke(brush, app.settings.feel), pred: [], t: 0 };
    app.engine.begin(brush, app.color());
    this.stroke.s.add(this.read(e));
    app.drawing(true); app.ring(null);
    this.app.wake();
  }

  move(e) {
    const app = this.app;
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (this.touches.has(e.pointerId)) { const t = this.touches.get(e.pointerId); t.x = e.clientX; t.y = e.clientY; if (this.gesture) { this.moveGesture(); return; } }
    if (this.pan?.id === e.pointerId) { const p = this.pt(e); app.view.x += p[0] - this.pan.p[0]; app.view.y += p[1] - this.pan.p[1]; this.pan.p = p; app.moved(); return; }
    if (this.editing === e.pointerId) { app.edit.drag(this.read(e)); return; }
    if (this.picking === e.pointerId) { app.pick(e.clientX, e.clientY, false); return; }
    const k = this.stroke;
    if (!k) { if (e.pointerType !== 'touch' && !e.buttons) { if (e.pointerType === 'pen') app.penSeen(); app.ring(e.clientX, e.clientY); } return; }
    if (e.pointerId !== k.id) return;
    let ev = e.getCoalescedEvents?.() || [];
    if (!ev.length) ev = [e];
    for (const c of ev) { if (c.timeStamp < k.t) continue; k.t = c.timeStamp; k.s.add(this.read(c)); }
    k.pred = app.settings.predict ? (e.getPredictedEvents?.() || []).slice(0, 4).map(c => this.read(c)) : [];
    app.wake();
  }

  up(e, cancelled) {
    const app = this.app;
    if (e.pointerType === 'pen') this.penAt = performance.now();
    if (this.pan?.id === e.pointerId) this.pan = null;
    if (this.editing === e.pointerId) { this.editing = null; app.edit.up(cancelled); return; }
    if (this.picking === e.pointerId) { this.picking = null; app.pick(e.clientX, e.clientY, true); }
    if (this.touches.delete(e.pointerId) && this.gesture) { if (!this.touches.size) this.endGesture(!cancelled); else this.startPair(); return; }
    if (this.stroke?.id === e.pointerId) this.finish(cancelled && e.pointerType === 'touch');
  }
  finish(discard) {
    const k = this.stroke, g = this.app.engine;
    this.stroke = null;
    if (discard) g.cancel(); else { k.s.end(); g.draw(k.s.take()); g.commit(); }
    this.app.drawing(false); this.app.wake();
  }
  // Called once per screen update while something is being drawn.
  frame() {
    const k = this.stroke;
    if (!k) return;
    this.app.engine.draw(k.s.take());
    this.app.engine.drawTail(k.s.tail(k.pred));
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
    const unit = e.deltaMode ? 30 : 1, v = this.app.view, [x, y] = this.pt(e);
    if (e.shiftKey) { const d = v.toDoc(x, y); v.r += (e.deltaY || e.deltaX) * unit * 0.001; v.hold(d, x, y); this.app.moved(); }
    else this.zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), x, y);
  }
}
