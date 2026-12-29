// Things on a vector layer: strokes, filled areas, shapes and text. They are kept as geometry, so they can be moved, resized and
// changed without losing quality. The layer's pixels are drawn from them. Nothing here touches the graphics chip.
// Every object is plain data and is never changed in place: a change makes a new one.
//   all: {t, m, o, color, cuts?, clip?}  m: where it lies on the page. cuts: parts rubbed out. clip: the only part that shows.
//   stroke: p, n: points as x, y, radius (n 3) or x, y, radius along, radius across, angle (n 5)
//   area: r: outlines   shape: kind, w, h, sides, round, fill, line, width   text: text, font, size, bold, italic, align, lead, track, w, caps, up
import { css, isReady } from './fonts.js';

const TAU = Math.PI * 2, r2 = v => Math.round(v * 100) / 100, lerp = (a, b, t) => a + (b - a) * t;
export const ONE = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
export const mul = (p, q) => ({ a: p.a * q.a + p.b * q.c, b: p.a * q.b + p.b * q.d, c: p.c * q.a + p.d * q.c, d: p.c * q.b + p.d * q.d, x: p.a * q.x + p.b * q.y + p.x, y: p.c * q.x + p.d * q.y + p.y });
export const inv = m => { const k = m.a * m.d - m.b * m.c || 1e-9, a = m.d / k, b = -m.b / k, c = -m.c / k, d = m.a / k; return { a, b, c, d, x: -(a * m.x + b * m.y), y: -(c * m.x + d * m.y) }; };
export const put = (m, x, y) => [m.a * x + m.b * y + m.x, m.c * x + m.d * y + m.y];
const size = m => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1e-6;
export const KINDS = { line: 'Line', arrow: 'Arrow', rect: 'Box', oval: 'Oval', poly: 'Polygon', star: 'Star', heart: 'Heart', bubble: 'Speech' };
const flatKind = k => k === 'line' || k === 'arrow';

/* ---------- strokes ---------- */
const turn = (a, b) => { const d = b - a; return a + Math.atan2(Math.sin(d * 2), Math.cos(d * 2)) / 2; }; // a tip looks the same the other way round
export function pointed(dabs, taper) { // the end of the stroke runs out to a point
  const at = [0]; for (let i = 1; i < dabs.length; i++) at.push(at[i - 1] + Math.hypot(dabs[i][0] - dabs[i - 1][0], dabs[i][1] - dabs[i - 1][1]));
  const all = at.at(-1), wide = dabs.reduce((a, v) => Math.max(a, v[2], v[3]), 0), len = Math.min(all * 0.5, wide * 14 * taper); if (!(len > 2)) return dabs;
  return dabs.map((v, i) => { const t = Math.min(1, (all - at[i]) / len), k = 0.04 + 0.96 * t * (2 - t); return [v[0], v[1], v[2] * k, v[3] * k, ...v.slice(4)]; });
}
// Brush marks to points, leaving out the ones a smooth curve gives back by itself.
export function fromDabs(dabs, { taper = 0 } = {}) {
  let q = (taper ? pointed(dabs, taper) : dabs).map(v => [v[0], v[1], v[2], v[3], v[4]]);
  for (let i = 1; i < q.length; i++) q[i][4] = turn(q[i - 1][4], q[i][4]);
  const round = q.every(v => Math.abs(v[2] - v[3]) < 0.02), R = q.reduce((a, v) => Math.max(a, v[2], v[3]), 0), tol = Math.min(0.3, Math.max(0.08, R * 0.02));
  q = q.filter((v, i) => !i || i === q.length - 1 || Math.hypot(v[0] - q[i - 1][0], v[1] - q[i - 1][1]) > 0.05);
  q = thin(q.map(v => round ? v.slice(0, 3) : [v[0], v[1], v[2], v[3], v[4] * R]), tol);
  const p = q.flatMap(v => round ? v.map(r2) : [r2(v[0]), r2(v[1]), r2(v[2]), r2(v[3]), Math.round(v[4] / R * 1000) / 1000]);
  return { p, n: round ? 3 : 5 };
}
function thin(q, tol) {
  if (q.length < 3) return q;
  const keep = new Uint8Array(q.length); keep[0] = keep[q.length - 1] = 1; const todo = [[0, q.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop(), a = q[i], b = q[j]; let L = 0; for (let k = 0; k < a.length; k++) L += (b[k] - a[k]) ** 2;
    let far = tol * tol, at = -1;
    for (let m = i + 1; m < j; m++) { let t = 0; for (let k = 0; k < a.length; k++) t += (q[m][k] - a[k]) * (b[k] - a[k]); t = L ? Math.min(1, Math.max(0, t / L)) : 0; let d = 0; for (let k = 0; k < a.length; k++) d += (a[k] + (b[k] - a[k]) * t - q[m][k]) ** 2; if (d > far) { far = d; at = m; } }
    if (at > 0) { keep[at] = 1; todo.push([i, at], [at, j]); }
  }
  return q.filter((_, i) => keep[i]);
}
// A smooth line through points, which keeps real corners sharp. pts: arrays whose first two numbers are the place.
function smooth(pts, closed = false, step = 5) {
  const N = pts.length; if (N < 3) return pts;
  const P = i => pts[closed ? (i + N) % N : i], out = [pts[0]], D = pts[0].length, far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) || 1e-6;
  const slope = (i, from) => { // direction at a point, per unit of length
    const p = P(i), a = closed || i > 0 ? P(i - 1) : null, b = closed || i < N - 1 ? P(i + 1) : null, one = (u, v) => { const d = far(u, v); return u.map((x, k) => (v[k] - x) / d); };
    if (!a || !b) return a ? one(a, p) : one(p, b);
    const u = one(a, p), v = one(p, b); if (u[0] * v[0] + u[1] * v[1] < 0.72) return from ? v : u;
    const x = far(a, p), y = far(p, b); return u.map((q, k) => (q * y + v[k] * x) / (x + y));
  };
  for (let i = 0; i < (closed ? N : N - 1); i++) {
    const a = P(i), b = P(i + 1), L = far(a, b), n = Math.min(24, Math.ceil(L / step)); if (n < 2) { out.push(b); continue; }
    const u = slope(i, true), v = slope(i + 1, false), prev = closed || i ? far(P(i - 1), a) : L, next = closed || i + 2 < N ? far(b, P(i + 2)) : L, A = Math.min(L, prev * 2.5), B = Math.min(L, next * 2.5); // a short piece must not bend the long one beside it
    for (let j = 1; j <= n; j++) { const t = j / n, t2 = t * t, t3 = t2 * t, q = []; for (let k = 0; k < D; k++) q.push((2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * A * u[k] + (3 * t2 - 2 * t3) * b[k] + (t3 - t2) * B * v[k]); out.push(q); }
  }
  return out;
}
const points = g => { const q = []; for (let i = 0; i < g.p.length; i += g.n) q.push(g.p.slice(i, i + g.n)); return q; };
function poly(P, pts) { // always the same way round, so parts that overlap add up
  let A = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; A += p[0] * q[1] - q[0] * p[1]; }); if (A < 0) pts.reverse();
  pts.forEach((p, i) => i ? P.lineTo(p[0], p[1]) : P.moveTo(p[0], p[1])); P.closePath();
}
function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = list => { const h = []; for (const p of list) { while (h.length > 1) { const [a, b] = h.slice(-2); if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break; h.pop(); } h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half([...pts].reverse())];
}
function strokePath(g) {
  const P = new Path2D(), all = g.q || points(g), q = g.q || smooth(all, false, Math.max(1.5, Math.min(5, all.reduce((a, v) => Math.max(a, v[2]), 0) * 0.5))); // q: points that are smooth already
  if (g.n === 3) q.forEach(([x, y, r], i) => {
    r = Math.max(0.05, r); P.moveTo(x + r, y); P.arc(x, y, r, 0, TAU); if (!i) return;
    const [u, v, s0] = q[i - 1], s = Math.max(0.05, s0), d = Math.hypot(x - u, y - v); if (d <= Math.abs(r - s) + 1e-4) return;
    const a = Math.atan2(y - v, x - u), f = Math.acos((s - r) / d); poly(P, [[u, v, s, a + f], [x, y, r, a + f], [x, y, r, a - f], [u, v, s, a - f]].map(([X, Y, R, t]) => [X + Math.cos(t) * R, Y + Math.sin(t) * R]));
  }); else {
    const ring = ([x, y, a, b, t]) => { const c = Math.cos(t), s = Math.sin(t), K = Math.max(16, Math.min(64, Math.ceil(Math.max(a, b) * 0.9))); return Array.from({ length: K }, (_, i) => { const u = Math.max(0.05, a) * Math.cos(i * TAU / K), v = Math.max(0.05, b) * Math.sin(i * TAU / K); return [x + c * u - s * v, y + s * u + c * v]; }); };
    let was = ring(q[0]); if (q.length === 1) poly(P, was); for (let i = 1; i < q.length; i++) { const now = ring(q[i]); poly(P, hull([...was, ...now])); was = now; }
  }
  return P;
}

// The same stroke as one outline down one side and back up the other. Pieces laid over one another can show hairlines where they meet,
// so those are only used (as separate patches) where the line turns so tightly that the outline folds over itself.
function bodyOf(g) {
  const all = points(g), big = all.reduce((a, v) => Math.max(a, v[2]), 0), q = smooth(all, false, Math.max(1.5, Math.min(5, big * 0.5))).filter((v, i, a) => !i || Math.hypot(v[0] - a[i - 1][0], v[1] - a[i - 1][1]) > 0.02), N = q.length;
  if (N < 2) return [strokePath(g)];
  const edge = (v, t) => { // the furthest point of the tip in direction t
    if (g.n === 3) { const r = Math.max(0.05, v[2]); return [v[0] + r * Math.cos(t), v[1] + r * Math.sin(t)]; }
    const c = Math.cos(v[4]), s = Math.sin(v[4]), a = Math.max(0.05, v[2]), b = Math.max(0.05, v[3]), x = Math.cos(t - v[4]), y = Math.sin(t - v[4]), k = Math.hypot(a * x, b * y) || 1e-9, u = a * a * x / k, w = b * b * y / k; return [v[0] + c * u - s * w, v[1] + s * u + c * w];
  };
  const way = q.map((_, i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(N - 1, i + 1)], p = q[i], u = Math.atan2(p[1] - a[1], p[0] - a[0]), v = Math.atan2(b[1] - p[1], b[0] - p[0]); if (!i) return v; if (i === N - 1) return u; return u + Math.atan2(Math.sin(v - u), Math.cos(v - u)) / 2; });
  const L = q.map((v, i) => edge(v, way[i] - Math.PI / 2)), R = q.map((v, i) => edge(v, way[i] + Math.PI / 2)), K = Math.max(8, Math.min(40, Math.ceil(big))), P = new Path2D(), cap = (v, t) => { for (let i = 1; i < K; i++) P.lineTo(...edge(v, t + i * Math.PI / K)); };
  P.moveTo(...L[0]); for (let i = 1; i < N; i++) P.lineTo(...L[i]); cap(q[N - 1], way[N - 1] - Math.PI / 2); for (let i = N - 1; i >= 0; i--) P.lineTo(...R[i]); cap(q[0], way[0] + Math.PI / 2); P.closePath();
  const out = [P]; let run = null; const close = () => { if (run) out.push(strokePath({ n: g.n, q: run })); run = null; };
  for (let i = 1; i < N; i++) {
    const a = q[i - 1], b = q[i], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy), back = S => (S[i][0] - S[i - 1][0]) * dx + (S[i][1] - S[i - 1][1]) * dy < 0, bend = Math.abs(Math.atan2(Math.sin(way[i] - way[i - 1]), Math.cos(way[i] - way[i - 1])));
    if (back(L) || back(R) || bend > 0.5 || (g.n === 3 && Math.abs(b[2] - a[2]) > d * 0.7)) (run ||= [a]).push(b); else close();
  }
  close(); return out;
}

/* ---------- areas ---------- */
const pairs = r => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i], r[i + 1]]); return o; };
function areaPath(rings) { const P = new Path2D(); for (const r of rings) { smooth(pairs(r), true, 4).forEach((p, i) => i ? P.lineTo(p[0], p[1]) : P.moveTo(p[0], p[1])); P.closePath(); } return P; }
// Outlines of a filled or selected area. data: one byte a pixel. Holes run the other way round.
export function outline(data, w, h) {
  const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : data[y * w + x], on = (x, y) => at(x, y) > 127, seen = new Uint8Array(w * h), T = [[1, 0], [0, 1], [-1, 0], [0, -1]], out = [];
  for (let y0 = 0; y0 < h; y0++) for (let x0 = 0, k = y0 * w; x0 < w; x0++, k++) {
    if (data[k] < 128 || seen[k] || on(x0, y0 - 1)) continue;
    const ring = []; let x = x0, y = y0, d = 0;
    do { // walks round the edge, keeping the area on the right
      if (!d) seen[y * w + x] = 1;
      const [tx, ty] = T[d], nx = ty, ny = -tx, off = x + nx < 0 || y + ny < 0 || x + nx >= w || y + ny >= h, v = at(x, y), f = off ? 3 : (v - 127.5) / (v - at(x + nx, y + ny));
      ring.push([x + 0.5 + nx * f, y + 0.5 + ny * f]);
      if (on(x + tx + nx, y + ty + ny)) { x += tx + nx; y += ty + ny; d = (d + 3) % 4; } else if (on(x + tx, y + ty)) { x += tx; y += ty; } else d = (d + 1) % 4;
    } while (x !== x0 || y !== y0 || d);
    let A = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; A += p[0] * q[1] - q[0] * p[1]; }); if (Math.abs(A) < 5) continue;
    const m = ring.length >> 1, r = [...thin(ring.slice(0, m + 1), 0.4), ...thin([...ring.slice(m), ring[0]], 0.4).slice(1, -1)]; if (r.length > 2) out.push(r.flat().map(r2));
  }
  return out;
}

/* ---------- shapes ---------- */
function shapePts(it) { // the outline as points, for everything but curves that are drawn exactly
  const { w, h, kind } = it;
  if (kind === 'line') return [[0, 0], [w, 0]];
  if (kind === 'arrow') { const s = it.width / 2, H = Math.min(w * 0.6, Math.max(it.width * 3.4, 10)), k = H * 0.42; return [[0, -s], [w - H * 0.85, -s], [w - H, -k - s * 0.2], [w, 0], [w - H, k + s * 0.2], [w - H * 0.85, s], [0, s]]; }
  if (kind === 'oval') return Array.from({ length: 120 }, (_, i) => [w / 2 + Math.cos(i * TAU / 120) * w / 2, h / 2 + Math.sin(i * TAU / 120) * h / 2]);
  if (kind === 'poly' || kind === 'star') { // stretched to fill its box
    const n = it.sides, star = kind === 'star', N = star ? n * 2 : n, P = Array.from({ length: N }, (_, i) => { const t = -Math.PI / 2 + (star || n % 2 ? i : i + 0.5) * TAU / N, r = star && i % 2 ? 1 - it.round * 0.9 - 0.05 : 1; return [Math.cos(t) * r, Math.sin(t) * r]; });
    const X = P.map(p => p[0]), Y = P.map(p => p[1]), a = Math.min(...X), b = Math.max(...X), c = Math.min(...Y), d = Math.max(...Y); return P.map(p => [(p[0] - a) / (b - a) * w, (p[1] - c) / (d - c) * h]);
  }
  return [[0, 0], [w, 0], [w, h], [0, h]];
}
function shapePath(it) {
  const P = new Path2D(), { w, h, kind } = it;
  if (kind === 'oval') P.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, TAU);
  else if (kind === 'heart') { P.moveTo(w / 2, h); P.bezierCurveTo(w * 0.42, h * 0.86, 0, h * 0.62, 0, h * 0.3); P.bezierCurveTo(0, h * -0.02, w * 0.38, h * -0.12, w / 2, h * 0.2); P.bezierCurveTo(w * 0.62, h * -0.12, w, h * -0.02, w, h * 0.3); P.bezierCurveTo(w, h * 0.62, w * 0.58, h * 0.86, w / 2, h); P.closePath(); }
  else if (kind === 'rect' || kind === 'bubble') {
    const H = kind === 'bubble' ? h * 0.78 : h, r = it.round * Math.min(w, H) / 2, k = r * 0.4477; // a quarter circle
    P.moveTo(r, 0); P.lineTo(w - r, 0); P.bezierCurveTo(w - k, 0, w, k, w, r); P.lineTo(w, H - r); P.bezierCurveTo(w, H - k, w - k, H, w - r, H);
    if (kind === 'bubble') { const b = Math.max(r, w * 0.2), e = Math.min(w - r, b + w * 0.18); P.lineTo(e, H); P.lineTo(w * 0.14, h); P.lineTo(b, H); }
    P.lineTo(r, H); P.bezierCurveTo(k, H, 0, H - k, 0, H - r); P.lineTo(0, r); P.bezierCurveTo(0, k, k, 0, r, 0); P.closePath();
  } else { shapePts(it).forEach((p, i) => i ? P.lineTo(...p) : P.moveTo(...p)); if (kind !== 'line') P.closePath(); }
  return P;
}

/* ---------- text ---------- */
let ruler; const measure = () => ruler ||= document.createElement('canvas').getContext('2d');
let laid = new WeakMap(); export const forgetText = () => { laid = new WeakMap(); }; // when a font arrives
const small = 0.76;
export function layout(it) {
  let L = laid.get(it); if (L) return L;
  const g = measure(), S = it.size, gap = it.track * S, F = k => { g.font = css(it, S * k); };
  F(1); const f = g.measureText('Hg'), up = f.fontBoundingBoxAscent ?? S * 0.95, down = f.fontBoundingBoxDescent ?? S * 0.25, high = S * it.lead;
  const said = it.caps === 'all' ? it.text.toUpperCase() : it.text;
  const runs = s => { // pieces that can be drawn in one go: {s, k, w}
    const parts = it.caps === 'small' ? s.match(/[^\p{Ll}]+|\p{Ll}+/gu) || [] : s ? [s] : [], out = [];
    for (const p of parts) {
      const k = it.caps === 'small' && /^\p{Ll}/u.test(p) ? small : 1, t = k < 1 ? p.toUpperCase() : p; F(k);
      if (!it.track) { out.push({ s: t, k, w: g.measureText(t).width }); continue; }
      let was = 0, all = ''; for (const c of t) { all += c; const w = g.measureText(all).width; out.push({ s: c, k, w: w - was + gap }); was = w; } // keeps the font's own spacing between pairs
    }
    return out;
  };
  const wide = R => R.reduce((a, r) => a + r.w, 0) - (R.length ? gap : 0), draw = [];
  if (it.up) { // letters under one another, columns from right to left
    const cols = said.split('\n').map(s => [...s]), step = S * (1 + it.track), n = Math.max(1, ...cols.map(c => c.length)), W = cols.length * high, H = Math.max(S, n * step);
    F(1); cols.forEach((c, i) => { const x = W - (i + 0.5) * high, y0 = { left: 0, center: (H - c.length * step) / 2, right: H - c.length * step }[it.align]; c.forEach((s, j) => draw.push({ s, k: 1, x: x - g.measureText(s).width / 2, y: y0 + j * step + S * 0.86 })); });
    L = { w: W, h: H, draw };
  } else {
    const lines = [];
    for (const para of said.split('\n')) {
      if (it.w === null) { lines.push(runs(para)); continue; }
      let now = ''; const fits = s => wide(runs(s.trimEnd())) <= it.w + 0.5;
      for (let word of para.match(/\s*\S+|\s+$/g) || []) {
        if (fits(now + word)) { now += word; continue; }
        if (now) { lines.push(runs(now.trimEnd())); now = ''; word = word.trimStart(); }
        while (word && !fits(word)) { const c = [...word]; let n = c.length - 1; while (n > 1 && !fits(c.slice(0, n).join(''))) n--; if (n < 1) break; lines.push(runs(c.slice(0, n).join(''))); word = c.slice(n).join(''); } // a word longer than the box
        now = word;
      }
      lines.push(runs(now.trimEnd()));
    }
    const W = it.w ?? Math.max(S * 0.2, ...lines.map(wide));
    lines.forEach((R, i) => { let x = { left: 0, center: 0.5, right: 1 }[it.align] * (W - wide(R)); const y = i * high + (high - up - down) / 2 + up; for (const r of R) { draw.push({ s: r.s, k: r.k, x, y }); x += r.w; } });
    L = { w: W, h: lines.length * high, draw };
  }
  if (isReady(it)) laid.set(it, L);
  return L;
}

/* ---------- drawing ---------- */
const made = new WeakMap(), kept = (key, f) => { let v = made.get(key); if (!v) made.set(key, v = f()); return v; };
const bodies = new WeakMap(), body = it => { let b = bodies.get(it.p); if (!b) bodies.set(it.p, b = bodyOf(it)); return b; };
const pathOf = g => g.p ? kept(g.p, () => strokePath(g)) : g.r ? kept(g.r, () => areaPath(g.r)) : null;
const within = (g, m) => g.transform(m.a, m.c, m.b, m.d, m.x, m.y);
function plainly(g, it) { // in its own space
  if (it.t === 'stroke') { g.fillStyle = it.color; for (const P of body(it)) g.fill(P); return; }
  if (it.t === 'area') { g.fillStyle = it.color; g.fill(pathOf(it)); return; }
  if (it.t === 'text') { g.fillStyle = it.color; g.textBaseline = 'alphabetic'; for (const r of layout(it).draw) { g.font = css(it, it.size * r.k); g.fillText(r.s, r.x, r.y); } return; }
  const P = shapePath(it);
  if (it.kind === 'arrow') { g.fillStyle = it.line || it.fill; g.fill(P); return; }
  if (it.fill && it.kind !== 'line') { g.fillStyle = it.fill; g.fill(P); }
  if (it.line) { g.strokeStyle = it.line; g.lineWidth = it.width; g.lineJoin = it.kind === 'rect' && !it.round ? 'miter' : 'round'; g.lineCap = 'round'; g.stroke(P); }
}
let spare;
export function paint(g, it) { // g already has the page's transform
  const alone = it.cuts?.length || it.clip || (it.o < 1 && it.t !== 'area');
  if (!alone) { g.save(); g.globalAlpha = it.o; within(g, it.m); plainly(g, it); g.restore(); return; }
  const { width: w, height: h } = g.canvas; spare ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (spare.canvas.width < w || spare.canvas.height < h) { spare.canvas.width = Math.max(w, spare.canvas.width); spare.canvas.height = Math.max(h, spare.canvas.height); }
  const s = spare; s.setTransform(1, 0, 0, 1, 0, 0); s.globalCompositeOperation = 'source-over'; s.clearRect(0, 0, w, h); s.setTransform(g.getTransform()); within(s, it.m); plainly(s, it);
  if (it.clip) { s.globalCompositeOperation = 'destination-in'; s.fill(pathOf({ r: it.clip })); }
  s.globalCompositeOperation = 'destination-out'; for (const c of it.cuts || []) { s.save(); within(s, c.m); if (c.clip) s.clip(pathOf({ r: c.clip })); for (const P of c.p ? body(c) : [pathOf(c)]) s.fill(P); s.restore(); }
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = it.o; g.drawImage(s.canvas, 0, 0, w, h, 0, 0, w, h); g.restore();
}

/* ---------- where things are ---------- */
const grow = (b, p) => { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); return b; }, none = () => [1e9, 1e9, -1e9, -1e9];
export const join = list => list.reduce((a, b) => b ? a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b : a, null);
export const meet = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const extent = it => { // in its own space, as you see it
  if (it.r) return it.r.reduce((b, r) => pairs(r).reduce(grow, b), none());
  if (it.t === 'text') { const L = layout(it); return [0, 0, L.w, L.h]; }
  return [0, 0, it.w, flatKind(it.kind) ? 0 : it.h];
};
const boxes = new WeakMap();
function boxOf(g) { let b = boxes.get(g.p); if (!b) boxes.set(g.p, b = points(g).reduce((b, v) => { const r = g.n === 5 ? Math.max(v[2], v[3]) : v[2]; return grow(grow(b, [v[0] - r, v[1] - r]), [v[0] + r, v[1] + r]); }, none())); return b; }
export const local = it => it.p ? boxOf(it) : extent(it);
export function bounds(it) { // on the page, with room for everything that sticks out
  const [a, b, c, d] = local(it), s = it.t === 'text' ? it.size * 0.6 : it.t === 'shape' ? (it.kind === 'arrow' ? it.width * 3 + 10 : it.line ? it.width : 0) : 0;
  const B = [[a - s, b - s], [c + s, b - s], [a - s, d + s], [c + s, d + s]].reduce((o, p) => grow(o, put(it.m, ...p)), none()); return [B[0] - 2, B[1] - 2, B[2] + 2, B[3] + 2];
}
// The topmost thing at a place. reach: how far off a tap may be.
export function hit(items, x, y, reach = 0, only = null) {
  const g = measure(); g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i], b = bounds(it); if ((only && !only(it)) || x < b[0] - reach || y < b[1] - reach || x > b[2] + reach || y > b[3] + reach) continue;
    const [u, v] = put(inv(it.m), x, y), tol = reach / size(it.m), near = (P, w) => { g.lineWidth = w; g.lineCap = g.lineJoin = 'round'; return g.isPointInStroke(P, u, v); };
    if (it.clip && !g.isPointInPath(pathOf({ r: it.clip }), u, v)) continue;
    if (it.cuts?.some(c => g.isPointInPath(pathOf(c), ...put(inv(c.m), u, v)))) continue;
    if (it.t === 'text') { const L = layout(it); if (u >= -tol && v >= -tol && u <= L.w + tol && v <= L.h + tol) return i; continue; }
    if (it.t === 'shape') { const P = shapePath(it); if ((it.kind === 'arrow' || (it.fill && it.kind !== 'line')) && g.isPointInPath(P, u, v)) return i; if (near(P, (it.line ? it.width : 0) + tol * 2)) return i; continue; }
    const P = pathOf(it); if (g.isPointInPath(P, u, v) || (tol && near(P, tol * 2))) return i;
  }
  return -1;
}

/* ---------- changing things ---------- */
export const move = (it, m) => ({ ...it, m: mul(m, it.m) });
// After resizing, text gets a new font size and a shape new measurements, so lines and corners keep their thickness.
export function settle(it) {
  const m = it.m; if (it.cuts?.length || it.clip) return it; // what was rubbed out has to stay in place
  if (it.t === 'text') { const k = size(m); if (Math.abs(k - 1) < 1e-4) return it; const S = Math.min(4000, Math.max(2, it.size * k)), q = S / it.size; return { ...it, size: S, w: it.w === null ? null : it.w * q, m: { ...m, a: m.a / k, b: m.b / k, c: m.c / k, d: m.d / k } }; }
  if (it.t !== 'shape') return it;
  const u = Math.hypot(m.a, m.c) || 1e-6, v = Math.hypot(m.b, m.d) || 1e-6; if (Math.abs(u - 1) + Math.abs(v - 1) < 1e-4) return it;
  return { ...it, w: it.w * u, h: flatKind(it.kind) ? 0 : it.h * v, m: { ...m, a: m.a / u, c: m.c / u, b: m.b / v, d: m.d / v } };
}
export const recolour = (it, c, part = 'fill') => it.t !== 'shape' ? { ...it, color: c } : flatKind(it.kind) || !it.fill || (part === 'line' && it.line) ? { ...it, line: c } : { ...it, fill: c };
export const colourOf = (it, part = 'fill') => it.t !== 'shape' ? it.color : flatKind(it.kind) || !it.fill || (part === 'line' && it.line) ? it.line : it.fill;

// Rubs a stroke or area out of everything it touches. Things with nothing left are taken away.
let probe;
export function rubOut(items, cuts) { // cuts: [{p, n, m, clip} or {r, m}] on the page
  const g = probe ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true }), cutBox = cuts.map(c => bounds({ ...c, t: 'cut', m: c.m || ONE })); let any = false; g.canvas.width = g.canvas.height = 400;
  const some = () => { const d = g.getImageData(0, 0, 400, 400).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 24) return true; return false; };
  const out = items.flatMap(it => {
    const b = bounds(it), hits = cuts.filter((c, i) => meet(b, cutBox[i])); if (!hits.length) return [it];
    const k = Math.min(8, 396 / Math.max(b[2] - b[0], b[3] - b[1])), solid = { ...it, o: 1 }, show = (x, all) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 400, 400); if (all) g.setTransform(k, 0, 0, k, 2 - b[0] * k, 2 - b[1] * k); paint(g, x); };
    show(solid, true); g.globalCompositeOperation = 'destination-in'; // is any of it really touched?
    const T = g.getTransform(), P = new Path2D(); for (const c of hits) P.addPath(pathOf(c), new DOMMatrix(c.m ? [c.m.a, c.m.c, c.m.b, c.m.d, c.m.x, c.m.y] : undefined)); g.setTransform(T); g.fill(P); g.globalCompositeOperation = 'source-over';
    if (!some()) return [it];
    any = true; const back = inv(it.m), next = { ...it, cuts: [...it.cuts || [], ...hits.map(c => ({ ...c, m: mul(back, c.m || ONE) }))] };
    show({ ...next, o: 1 }, true); return some() ? [next] : [];
  });
  return any ? out : items;
}

/* ---------- trimming ---------- */
// Lines as they run, on the page: {q: points with their thickness, closed}
function runsOf(it) {
  if (it.t === 'stroke') return { q: smooth(points(it), false, 3), n: it.n, closed: false };
  if (it.t !== 'shape' || !it.line || it.kind === 'arrow') return null;
  const w = it.width / 2; let P = it.kind === 'line' ? shapePts(it) : null;
  if (!P) { P = it.kind === 'heart' || it.kind === 'bubble' || it.kind === 'rect' ? along(shapePath(it), it) : shapePts(it); }
  return { q: P.map(p => [p[0], p[1], w]), n: 3, closed: it.kind !== 'line' };
}
function along(_, it) { // curved shapes as points, walked the same way as shapePath
  const { w, h, kind } = it, out = [], bez = (a, b, c, d) => { for (let i = 1; i <= 14; i++) { const t = i / 14, v = 1 - t; out.push([0, 1].map(k => v * v * v * a[k] + 3 * v * v * t * b[k] + 3 * v * t * t * c[k] + t * t * t * d[k])); } };
  if (kind === 'heart') { const S = [[w / 2, h], [w * 0.42, h * 0.86], [0, h * 0.62], [0, h * 0.3], [0, h * -0.02], [w * 0.38, h * -0.12], [w / 2, h * 0.2], [w * 0.62, h * -0.12], [w, h * -0.02], [w, h * 0.3], [w, h * 0.62], [w * 0.58, h * 0.86], [w / 2, h]]; for (let i = 0; i < 12; i += 3) bez(S[i], S[i + 1], S[i + 2], S[i + 3]); return out; }
  const H = kind === 'bubble' ? h * 0.78 : h, r = it.round * Math.min(w, H) / 2, k = r * 0.4477, c = (a, b, d, e) => r ? (out.push(a), bez(a, b, d, e)) : out.push(e);
  c([w - r, 0], [w - k, 0], [w, k], [w, r]); c([w, H - r], [w, H - k], [w - k, H], [w - r, H]);
  if (kind === 'bubble') { const b = Math.max(r, w * 0.2), e = Math.min(w - r, b + w * 0.18); out.push([e, H], [w * 0.14, h], [b, H]); }
  c([r, H], [k, H], [0, H - k], [0, H - r]); c([0, r], [0, k], [k, 0], [r, 0]); return out;
}
// Takes away the piece of a line at a place, up to where other lines cross it. Gives the new list, or null.
export function trim(items, x, y, reach) {
  const at = hit(items, x, y, reach, it => !!runsOf(it)); if (at < 0) return null;
  const it = items[at], R = runsOf(it), page = q => q.map(p => put(it.m, p[0], p[1])), P = page(R.q); if (R.closed) P.push(P[0]);
  const len = [0]; for (let i = 1; i < P.length; i++) len.push(len[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const all = len.at(-1);
  const nearest = (u, v) => { let d = 1e9, s = 0; for (let i = 1; i < P.length; i++) { const [a, b] = P[i - 1], dx = P[i][0] - a, dy = P[i][1] - b, L = dx * dx + dy * dy, t = L ? Math.min(1, Math.max(0, ((u - a) * dx + (v - b) * dy) / L)) : 0, e = Math.hypot(a + dx * t - u, b + dy * t - v); if (e < d) { d = e; s = len[i - 1] + t * Math.sqrt(L); } } return { d, s }; };
  const cross = [], test = (Q, self) => { for (let i = 1; i < P.length; i++) for (let j = self ? i + 2 : 1; j < Q.length; j++) {
    const [a, b] = P[i - 1], [c, d] = P[i], [e, f] = Q[j - 1], [g, h] = Q[j]; if (Math.max(a, c) < Math.min(e, g) || Math.max(e, g) < Math.min(a, c) || Math.max(b, d) < Math.min(f, h) || Math.max(f, h) < Math.min(b, d)) continue;
    const D = (c - a) * (h - f) - (d - b) * (g - e); if (Math.abs(D) < 1e-9) continue; const t = ((e - a) * (h - f) - (f - b) * (g - e)) / D, u = ((e - a) * (d - b) - (f - b) * (c - a)) / D; if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    cross.push(len[i - 1] + t * (len[i] - len[i - 1])); if (self) cross.push(len[j - 1] + u * (len[j] - len[j - 1])); } };
  const mineR = Math.max(...R.q.map(v => v[2])) * size(it.m), B = bounds(it);
  items.forEach((o, i) => {
    if (i === at) return; const r = runsOf(o); if (!r || !meet(B, bounds(o))) return; const Q = r.q.map(p => put(o.m, p[0], p[1])); if (r.closed) Q.push(Q[0]); test(Q, false);
    if (!r.closed) for (const [k, e] of [[0, Q[0]], [r.q.length - 1, Q.at(-1)]]) { const n = nearest(...e); if (n.d < mineR + r.q[k][2] * size(o.m)) cross.push(n.s); } // a line that only just meets this one
  });
  if (R.closed) test(P, true), cross.splice(0, cross.length, ...cross.filter(s => s > 0.5 && s < all - 0.5)); else test(P, true);
  const s0 = nearest(x, y).s; cross.sort((a, b) => a - b);
  let lo = cross.filter(s => s < s0 - 0.01).at(-1), hi = cross.find(s => s > s0 + 0.01), keep;
  if (R.closed) { if (new Set(cross.map(s => s.toFixed(1))).size < 2) keep = []; else { lo ??= cross.at(-1) - all; hi ??= cross[0] + all; keep = [[hi, lo + all]]; } }
  else keep = [lo !== undefined && [0, lo], hi !== undefined && [hi, all]].filter(Boolean);
  const Q = R.closed ? [...R.q, R.q[0]] : R.q, spot = s => { let i = 1; while (i < len.length - 1 && len[i] < s) i++; const t = (s - len[i - 1]) / (len[i] - len[i - 1] || 1); return Q[i - 1].map((v, k) => lerp(v, Q[i][k], Math.min(1, Math.max(0, t)))); };
  const cut = (a, b) => { const o = [spot(R.closed ? a % all : a)]; for (const add of R.closed ? [0, all] : [0]) for (let i = 0; i < Q.length; i++) if (len[i] + add > a + 0.01 && len[i] + add < b - 0.01) o.push(Q[i]); o.push(spot(R.closed ? b % all || all : b)); return o; };
  const parts = keep.filter(([a, b]) => b - a > 1).map(([a, b]) => { const q = thin(cut(a, b), 0.08); return { t: 'stroke', m: it.m, o: it.o, color: it.t === 'shape' ? it.line : it.color, p: q.flat().map(v => Math.round(v * 1000) / 1000), n: R.n, ...(it.cuts && { cuts: it.cuts }), ...(it.clip && { clip: it.clip }) }; });
  const rest = it.t === 'shape' && it.fill ? [{ ...it, line: null }] : []; // the inside stays
  return items.toSpliced ? items.toSpliced(at, 1, ...rest, ...parts) : [...items.slice(0, at), ...rest, ...parts, ...items.slice(at + 1)];
}

/* ---------- reading back ---------- */
const num = (v, d, a = -1e6, b = 1e6) => typeof v === 'number' && isFinite(v) ? Math.min(b, Math.max(a, v)) : d, hexed = (v, d = '#000000') => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v : d;
const nums = (v, least, by) => Array.isArray(v) && v.length >= least && v.length % by === 0 && v.every(x => typeof x === 'number' && isFinite(x)), mat = m => ({ a: num(m?.a, 1), b: num(m?.b, 0), c: num(m?.c, 0), d: num(m?.d, 1), x: num(m?.x, 0), y: num(m?.y, 0) }), rings = r => Array.isArray(r) && r.length > 0 && r.every(x => nums(x, 6, 2));
const geom = g => g && ((g.n === 3 || g.n === 5) && nums(g.p, g.n, g.n) ? { p: g.p, n: g.n } : rings(g.r) ? { r: g.r } : null);
export function text(d = {}) { return { t: 'text', m: mat(d.m), o: num(d.o, 1, 0, 1), color: hexed(d.color), text: String(d.text ?? '').slice(0, 5000), font: String(d.font || 'Inter').slice(0, 80), size: num(d.size, 100, 1, 4000), bold: !!d.bold, italic: !!d.italic, align: ['left', 'center', 'right'].includes(d.align) ? d.align : 'left', lead: num(d.lead, 1.2, 0.5, 4), track: num(d.track, 0, -0.3, 2), w: d.w === null || d.w === undefined ? null : num(d.w, 100, 1), caps: ['all', 'small'].includes(d.caps) ? d.caps : 'none', up: !!d.up }; }
export function shape(d = {}) { const kind = Object.hasOwn(KINDS, d.kind) ? d.kind : 'rect', flat = flatKind(kind), fill = !flat && d.fill ? hexed(d.fill) : null; return { t: 'shape', kind, m: mat(d.m), o: num(d.o, 1, 0, 1), w: num(d.w, 10, 0.1), h: flat ? 0 : num(d.h, 10, 0.1), sides: Math.round(num(d.sides, 5, 3, 24)), round: num(d.round, 0, 0, 1), fill, line: d.line || !fill ? hexed(d.line || d.fill) : null, width: num(d.width, 6, 0.2, 2000) }; }
export function clean(list) { // what a drawing file says, or null if it is not a vector layer
  if (!Array.isArray(list)) return null;
  return list.flatMap(d => {
    if (!d || typeof d !== 'object') return []; const g = geom(d); let it;
    if (d.t === 'text') it = text(d); else if (d.t === 'shape') it = shape(d); else if (g) it = { t: g.p ? 'stroke' : 'area', m: mat(d.m), o: num(d.o, 1, 0, 1), color: hexed(d.color), ...g }; else return [];
    if (rings(d.clip)) it.clip = d.clip;
    const cuts = (Array.isArray(d.cuts) ? d.cuts : []).flatMap(c => { const k = geom(c); return k ? [{ ...k, m: mat(c.m), ...(rings(c.clip) && { clip: c.clip }) }] : []; }); if (cuts.length) it.cuts = cuts;
    return [it];
  });
}
