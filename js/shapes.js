// Plain geometry for the guides: paths a stroke can follow, and turning a rough shape into a clean one. Nothing here touches the screen.
const TAU = Math.PI * 2, lerp = (a, b, t) => a + (b - a) * t, dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// A line through points. sharp: every point is a corner to pass through exactly.
export class Path {
  constructor(pts, { closed = false, sharp = false } = {}) {
    this.pts = closed ? [...pts, pts[0]] : pts; this.closed = closed; this.sharp = sharp;
    this.len = [0]; for (let i = 1; i < this.pts.length; i++) this.len.push(this.len[i - 1] + dist(this.pts[i - 1], this.pts[i]));
    this.total = this.len.at(-1);
  }
  at(s) {
    if (this.closed) s = ((s % this.total) + this.total) % this.total; else s = Math.min(this.total, Math.max(0, s));
    let a = 0, b = this.len.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.len[m] <= s) a = m; else b = m; }
    const t = (s - this.len[a]) / (this.len[b] - this.len[a] || 1), p = this.pts[a], q = this.pts[b];
    return [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
  }
  gap(from, to) { let d = to - from; if (this.closed) { d %= this.total; if (d > this.total / 2) d -= this.total; if (d < -this.total / 2) d += this.total; } return d; } // the short way round
  // The nearest place on the path. near and reach keep it from jumping across to another side.
  near(x, y, near = null, reach = Infinity) {
    let best = Infinity, s = near ?? 0;
    for (let i = 1; i < this.pts.length; i++) {
      const [ax, ay] = this.pts[i - 1], [bx, by] = this.pts[i], L = this.len[i] - this.len[i - 1]; if (!L) continue;
      let t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (L * L))), at = this.len[i - 1] + t * L;
      if (near !== null) { const g = this.gap(near, at); if (Math.abs(g) > reach) { const lim = near + Math.sign(g) * reach, h = this.gap(this.len[i - 1], lim); if (h < 0 || h > L) continue; at = this.len[i - 1] + h; t = h / L; } }
      const d = Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y);
      if (d < best) { best = d; s = at; }
    }
    return { s, d: best };
  }
  // Places to pass through on the way from one spot to another, as distances along the path.
  steps(from, to, gap = 3) {
    const d = to - from, n = Math.max(1, Math.ceil(Math.abs(d) / gap)), out = [];
    for (let i = 1; i <= n; i++) out.push(from + d * i / n);
    if (this.sharp) for (const c of this.len) for (const turn of this.closed ? [-1, 0, 1, 2] : [0]) { const v = c + turn * this.total; if ((v - from) * (v - to) < 0) out.push(v - 0.4, v, v + 0.4); }
    return out.sort((a, b) => d < 0 ? b - a : a - b).filter(v => (v - from) * (v - to) <= 0);
  }
}
export const oval = (x, y, a, b, r, start = 0, dir = 1, n = 180) => { const c = Math.cos(r), s = Math.sin(r); return Array.from({ length: n }, (_, i) => { const t = start + dir * i / n * TAU, u = a * Math.cos(t), v = b * Math.sin(t); return [x + c * u - s * v, y + s * u + c * v]; }); };

/* ---------- recognising a drawn shape ---------- */
function even(pts, n) { const p = new Path(pts); return Array.from({ length: n }, (_, i) => p.at(p.total * i / (n - 1))); }
const off = ([x, y], [ax, ay], [bx, by]) => { const L = (bx - ax) ** 2 + (by - ay) ** 2, t = L ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L)) : 0; return Math.hypot(ax + (bx - ax) * t - x, ay + (by - ay) * t - y); };
const spin = (p, [cx, cy], a) => { const c = Math.cos(a), s = Math.sin(a), x = p[0] - cx, y = p[1] - cy; return [cx + c * x - s * y, cy + s * x + c * y]; };
function corners(loop, tol) { // the few points that describe a closed outline
  const n = loop.length; let a = 0, b = 0, far = -1;
  const c = [loop.reduce((s, p) => s + p[0], 0) / n, loop.reduce((s, p) => s + p[1], 0) / n];
  loop.forEach((p, i) => { const d = dist(p, c); if (d > far) { far = d; a = i; } }); far = -1; loop.forEach((p, i) => { const d = dist(p, loop[a]); if (d > far) { far = d; b = i; } });
  const keep = new Set([a, b]), split = (i, j) => { let w = -1, k = -1; for (let m = i + 1; m < j; m++) { const d = off(loop[m % n], loop[i % n], loop[j % n]); if (d > w) { w = d; k = m; } } if (w > tol) { keep.add(k % n); split(i, k); split(k, j); } };
  if (a > b) [a, b] = [b, a]; split(a, b); split(b, a + n);
  let q = [...keep].sort((x, y) => x - y).map(i => loop[i]);
  for (let again = true; again && q.length > 3;) { again = false; for (let i = 0; i < q.length; i++) { const p = q[(i + q.length - 1) % q.length], m = q[i], r = q[(i + 1) % q.length], t = Math.abs(Math.atan2((m[0] - p[0]) * (r[1] - m[1]) - (m[1] - p[1]) * (r[0] - m[0]), (m[0] - p[0]) * (r[0] - m[0]) + (m[1] - p[1]) * (r[1] - m[1]))); if (t < 0.38) { q.splice(i, 1); again = true; break; } } }
  return q;
}
const miss = (loop, path) => loop.reduce((s, p) => s + path.near(...p).d, 0) / loop.length;
const cross = (p, u, q, v) => { const d = u[0] * v[1] - u[1] * v[0], t = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / d; return [p[0] + u[0] * t, p[1] + u[1] * t]; };
function sharpen(loop, q) { // each side becomes the best straight line through its points, and corners are where those lines meet
  const n = loop.length, idx = q.map(c => loop.indexOf(c)), sides = idx.map((i, k) => {
    const j = idx[(k + 1) % idx.length], m = ((j - i + n) % n) || n, P = []; for (let t = Math.floor(m * 0.15); t <= Math.ceil(m * 0.85); t++) P.push(loop[(i + t) % n]);
    const x = P.reduce((s, p) => s + p[0], 0) / P.length, y = P.reduce((s, p) => s + p[1], 0) / P.length; let a = 0, b = 0, c = 0; for (const p of P) { a += (p[0] - x) ** 2; b += (p[0] - x) * (p[1] - y); c += (p[1] - y) ** 2; }
    const r = Math.atan2(2 * b, a - c) / 2; return [[x, y], [Math.cos(r), Math.sin(r)]];
  });
  return q.map((c, k) => { const m = cross(...sides[(k + q.length - 1) % q.length], ...sides[k]); return isFinite(m[0] + m[1]) && dist(m, c) < dist(q[0], q[1]) * 0.35 ? m : c; });
}
const level = (a, tol) => { const q = Math.round(a / (Math.PI / 2)) * Math.PI / 2; return Math.abs(a - q) < tol ? q : a; };

// raw: [x, y] points of the stroke. turn: how far the paper is turned on the screen. least: the smallest shape worth tidying.
// Returns {kind, path, mid} or null if it is not clearly a shape.
export function recognise(raw, { turn = 0, least = 40 } = {}) {
  if (raw.length < 3) return null;
  const all = new Path(raw), a = raw[0], b = raw.at(-1), end = dist(a, b);
  if (all.total < least) return null;
  const P = even(raw, 96), bend = Math.max(...P.map(p => off(p, a, b)));
  if (end > all.total * 0.86 && bend < end * 0.07) {
    const r = Math.atan2(b[1] - a[1], b[0] - a[0]), q = level(r + turn, 0.06) - turn;
    return { kind: 'line', mid: a, path: new Path([a, [a[0] + Math.cos(q) * end, a[1] + Math.sin(q) * end]], { sharp: true }) };
  }
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]), size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (size < least) return null;
  // Closed? The ends may stop short of each other or run past.
  let cut = [0, 95], gap = end; for (let i = 0; i < 16; i++) for (let j = 80; j < 96; j++) { const d = dist(P[i], P[j]); if (d < gap * 0.6) { gap = d; cut = [i, j]; } }
  if (gap > size * 0.2) return null;
  const loop = even([...P.slice(cut[0], cut[1] + 1), P[cut[0]]], 121).slice(0, -1), N = loop.length;
  let A = 0, X = 0, Y = 0; for (let i = 0; i < N; i++) { const [x, y] = loop[i], [u, v] = loop[(i + 1) % N], c = x * v - u * y; A += c / 2; X += (x + u) * c / 6; Y += (y + v) * c / 6; }
  if (Math.abs(A) < size * size * 0.03) return null;
  X /= A; Y /= A; let xx = 0, xy = 0, yy = 0;
  for (let i = 0; i < N; i++) { const x = loop[i][0] - X, y = loop[i][1] - Y, u = loop[(i + 1) % N][0] - X, v = loop[(i + 1) % N][1] - Y, c = x * v - u * y; xx += (x * x + x * u + u * u) * c / 12; yy += (y * y + y * v + v * v) * c / 12; xy += (x * v + 2 * x * y + 2 * u * v + u * y) * c / 24; }
  xx /= A; yy /= A; xy /= A;
  const m = (xx + yy) / 2, k = Math.hypot((xx - yy) / 2, xy), dir = Math.sign(A), mid = [X, Y];
  let ra = 2 * Math.sqrt(m + k), rb = 2 * Math.sqrt(Math.max(1e-6, m - k)), r = Math.atan2(2 * xy, xx - yy) / 2;
  if (rb / ra > 0.86) { ra = rb = Math.sqrt(ra * rb); r = 0; } else r = level(r + turn, 0.1) - turn;
  const begin = spin(a, mid, -r), start = Math.atan2((begin[1] - Y) / rb, (begin[0] - X) / ra), round = { kind: ra === rb ? 'circle' : 'oval', mid, path: new Path(oval(X, Y, ra, rb, r, start, dir), { closed: true }) };
  let q = corners(loop, size * 0.055), flat = null;
  if (q.length >= 3 && q.length <= 8) {
    q = sharpen(loop, q); const n = q.length, turnAt = i => { const p = q[(i + n - 1) % n], c = q[i], s = q[(i + 1) % n]; return Math.abs(Math.atan2((c[0] - p[0]) * (s[1] - c[1]) - (c[1] - p[1]) * (s[0] - c[0]), (c[0] - p[0]) * (s[0] - c[0]) + (c[1] - p[1]) * (s[1] - c[1]))); };
    const sides = q.map((p, i) => dist(p, q[(i + 1) % n])), mean = sides.reduce((x, y) => x + y) / n, same = Math.max(...sides) / Math.min(...sides) < 1.28, turns = q.map((_, i) => turnAt(i)), regular = same && turns.every(t => Math.abs(t - TAU / n) < 0.3), c = [q.reduce((s, p) => s + p[0], 0) / n, q.reduce((s, p) => s + p[1], 0) / n];
    let kind = n === 3 ? 'triangle' : 'polygon';
    if (n === 4 && turns.every(t => Math.abs(t - Math.PI / 2) < 0.3)) { // a rectangle, square if nearly so
      let s = 0, o = 0; q.forEach((p, i) => { const t = q[(i + 1) % 4], g = Math.atan2(t[1] - p[1], t[0] - p[0]) * 4; s += Math.sin(g) * sides[i]; o += Math.cos(g) * sides[i]; });
      const g = level(Math.atan2(s, o) / 4 + turn, 0.12) - turn, u = q.map(p => spin(p, c, -g)); let w = u.reduce((s, p) => s + Math.abs(p[0] - c[0]), 0) / 4, h = u.reduce((s, p) => s + Math.abs(p[1] - c[1]), 0) / 4; if (w / h > 0.88 && w / h < 1.14) w = h = Math.sqrt(w * h);
      q = u.map(p => spin([c[0] + Math.sign(p[0] - c[0]) * w, c[1] + Math.sign(p[1] - c[1]) * h], c, g)); kind = w === h ? 'square' : 'rectangle';
    } else if (regular) { // equal sides
      const R = mean / 2 / Math.sin(Math.PI / n), w = Math.sign((q[1][0] - q[0][0]) * (q[2][1] - q[1][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[1][0])); let s = 0, o = 0; q.forEach((p, i) => { const g = Math.atan2(p[1] - c[1], p[0] - c[0]) - w * i * TAU / n; s += Math.sin(g); o += Math.cos(g); });
      const step = Math.PI / n, g0 = Math.atan2(s, o) + turn, base = Math.PI / 2, near = base + Math.round((g0 - base) / step) * step, g = (Math.abs(g0 - near) < 0.12 ? near : g0) - turn; q = q.map((_, i) => [c[0] + Math.cos(g + w * i * TAU / n) * R, c[1] + Math.sin(g + w * i * TAU / n) * R]);
    }
    let first = 0; q.forEach((p, i) => { if (dist(p, a) < dist(q[first], a)) first = i; });
    flat = { kind, mid: c, path: new Path([...q.slice(first), ...q.slice(0, first)], { closed: true, sharp: true }) };
  }
  const e1 = miss(loop, round.path) / size, e2 = flat ? miss(loop, flat.path) / size : 1, best = e2 < e1 * (q.length > 4 ? 0.45 : 0.9) ? flat : round;
  if (Math.min(e1, e2) > 0.032 || all.total > best.path.total * 1.4) return null; // a scribble, or something with more to it
  return best;
}
// The same shape, moved so that the point you hold follows the pen.
export function pull(sh, from, to, turn = 0) {
  const p = sh.path;
  if (sh.kind === 'line') { const a = p.pts[0], L = dist(a, to), r = Math.atan2(to[1] - a[1], to[0] - a[0]) + turn, step = Math.PI / 12, n = Math.round(r / step) * step, g = (Math.abs(r - n) < 0.035 ? n : r) - turn; return { ...sh, path: new Path([a, [a[0] + Math.cos(g) * L, a[1] + Math.sin(g) * L]], { sharp: true }) }; }
  const [x, y] = sh.mid, k = Math.max(0.05, dist(to, sh.mid) / (dist(from, sh.mid) || 1)); let g = Math.atan2(to[1] - y, to[0] - x) - Math.atan2(from[1] - y, from[0] - x); g = Math.atan2(Math.sin(g), Math.cos(g)); if (Math.abs(g) < 0.08) g = 0;
  const c = Math.cos(g) * k, s = Math.sin(g) * k, pts = (p.closed ? p.pts.slice(0, -1) : p.pts).map(([u, v]) => [x + c * (u - x) - s * (v - y), y + s * (u - x) + c * (v - y)]);
  return { ...sh, path: new Path(pts, { closed: p.closed, sharp: p.sharp }) };
}
