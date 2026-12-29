// Pencils, and the code that turns pen positions into brush marks.
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// size: line width in canvas pixels. dark: the darkest it can get. width: how gently the texture fades in (hard pencils are smoother).
export const PENCILS = [
  { id: '2h', name: '2H', note: 'Hard and pale', size: 2.6, dark: 0.55, flow: 0.62, soft: 0.45, width: 1.1, grain: 0.5 },
  { id: 'hb', name: 'HB', note: 'Everyday sketching', size: 3.4, dark: 0.8, flow: 0.72, soft: 0.5, width: 1, grain: 0.6 },
  { id: '2b', name: '2B', note: 'Soft line', size: 4.4, dark: 0.9, flow: 0.8, soft: 0.55, width: 0.9, grain: 0.65 },
  { id: '4b', name: '4B', note: 'Dark shading', size: 6, dark: 0.96, flow: 0.85, soft: 0.6, width: 0.8, grain: 0.7 },
  { id: '8b', name: '8B', note: 'Broad and black', size: 10, dark: 1, flow: 1, soft: 0.65, width: 0.7, grain: 0.8 },
].map(b => ({ ...b, kind: 'pencil', min: 1, max: 80, side: 7, opacity: 1, grainOn: true, grainScale: 1, smoothing: 0.15 }));

export const ERASERS = [
  { id: 'soft', name: 'Soft eraser', note: 'Lifts tone gently', size: 60, dark: 1, flow: 0.35, soft: 1, width: 0.9, grain: 0.5 },
  { id: 'hard', name: 'Hard eraser', note: 'Clean edge', size: 36, dark: 1, flow: 1, soft: 0.08, width: 0.8, grain: 0.5 },
].map(b => ({ ...b, kind: 'eraser', min: 3, max: 400, side: 1, opacity: 1, grainOn: false, grainScale: 1, smoothing: 0.1 }));

// feel: -1 (soft touch) to 1 (firm touch)
export const pressureCurve = (p, feel) => Math.pow(1 - Math.pow(1 - clamp(p, 0, 1), 1.6), Math.pow(2, feel * 0.9));

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, p: (a.p + b.p) / 2, alt: (a.alt + b.alt) / 2, az: b.az });
const jitter = i => { const s = Math.sin(i * 127.1 + 3.7) * 43758.5453; return s - Math.floor(s) - 0.5; };

export class Stroke {
  constructor(brush, feel = 0) {
    this.b = brush; this.feel = feel;
    this.pts = []; this.out = []; this.st = { d: 0, i: 0 };
    this.at = null; this.raw = null; this.peak = null; this.length = 0;
  }
  // pt: {x, y, p, alt, az, t} in canvas pixels, radians and milliseconds
  add(pt) {
    const q = { ...pt, p: pressureCurve(pt.p, this.feel) };
    const last = this.pts[this.pts.length - 1];
    if (last) {
      const dt = clamp(q.t - this.raw.t, 0, 60), tau = this.b.smoothing * this.b.smoothing * 220;
      this.raw = q;
      const k = tau > 0.5 ? 1 - Math.exp(-dt / tau) : 1;
      this.push({ ...q, x: lerp(last.x, q.x, k), y: lerp(last.y, q.y, k) });
    } else { this.raw = q; this.push(q); }
    if (!this.peak || q.p > this.peak.p) this.peak = q;
  }
  push(q) {
    const P = this.pts, l = P[P.length - 1];
    if (l) {
      const move = Math.hypot(l.x - q.x, l.y - q.y);
      if (move < 0.05 && Math.abs(l.p - q.p) < 0.004) return;
      this.length += move;
    }
    P.push(q);
    const n = P.length;
    if (n === 1) { this.at = q; this.out.push(this.dab(q, 0).v); }
    else if (n >= 3) { const m = mid(P[n - 2], P[n - 1]); this.seg(this.at, P[n - 2], m, this.out, this.st); this.at = m; }
    if (n > 8) P.splice(0, 4);
  }
  take() { const o = this.out; this.out = []; return o; }
  // The part between the last settled position and the tip, plus predicted positions. Redrawn every frame.
  tail(predicted = []) {
    const out = [], st = { ...this.st }, l = this.pts[this.pts.length - 1];
    if (!l || this.pts.length < 2) return out;
    this.seg(this.at, l, l, out, st);
    let a = l;
    const r = this.raw;
    for (const p of [r, ...predicted.map(z => ({ ...r, x: z.x, y: z.y }))]) {
      if (Math.hypot(p.x - a.x, p.y - a.y) < 0.05) continue;
      this.seg(a, a, p, out, st); a = p;
    }
    return out;
  }
  end() {
    const l = this.pts[this.pts.length - 1];
    if (this.length < 2) { for (let i = 0; i < 4; i++) this.out.push(this.dab({ ...this.peak, p: Math.max(0.3, this.peak.p) }, i).v); return; }
    this.seg(this.at, l, l, this.out, this.st);
    const r = this.raw;
    if (Math.hypot(r.x - l.x, r.y - l.y) > 0.3) this.seg(l, l, r, this.out, this.st);
  }
  seg(a, c, b, out, st) { // curve from a to b with control c, evenly spaced marks
    const len = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
    const n = Math.max(1, Math.ceil(len / 0.5));
    let lx = a.x, ly = a.y;
    for (let i = 1; i <= n; i++) {
      const t = i / n, v = 1 - t;
      const x = v * v * a.x + 2 * v * t * c.x + t * t * b.x, y = v * v * a.y + 2 * v * t * c.y + t * t * b.y;
      st.d += Math.hypot(x - lx, y - ly); lx = x; ly = y;
      if (st.d < 0.5) continue;
      const g = this.dab({ x, y, p: lerp(a.p, b.p, t), alt: lerp(a.alt, b.alt, t), az: b.az }, st.i);
      if (st.d >= g.gap) { st.d = 0; st.i++; out.push(g.v); }
    }
  }
  dab(q, i) {
    const b = this.b, p = q.p;
    if (b.kind === 'eraser') {
      const r = b.size / 2 * lerp(0.6, 1.1, p);
      return { gap: Math.max(0.5, r * 0.14), v: [q.x, q.y, r, r, 0, b.flow * lerp(0.25, 1, p), b.soft, 0] };
    }
    const t = 1 - smooth(0.38, 0.72, q.alt); // 0 on the point, 1 on the side of the lead
    const ry = Math.max(0.55, b.size / 2 * lerp(0.62, 1.2, p) * lerp(1, b.side, t)), rx = ry * lerp(1, 2, t);
    const flow = b.flow * lerp(0.08 + 0.92 * p, 0.012 + 0.16 * p, t) * (1 + jitter(i) * 0.3);
    // On its side, the lead touches the paper from the tip back towards your hand.
    const back = rx * 0.7 * t;
    return { gap: Math.max(0.5, ry * 0.25), v: [q.x + Math.cos(q.az) * back, q.y + Math.sin(q.az) * back, rx, ry, q.az, Math.min(0.95, flow), lerp(b.soft, 0.9, t), 0] };
  }
}
