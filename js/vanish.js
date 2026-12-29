// Finds the vanishing points in a photo: straight edges first, then the points most of them lead to.
// px: RGBA bytes. Returns {kind: '1' | '2' | '3', v: [[x, y], ...]} in the picture's own pixels, or null when no clear lines are found.

export function edges(px, w, h) { // straight edges as {x, y (middle), ux, uy (direction), len}
  const n = w * h, raw = new Float32Array(n), g = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.59 + px[i * 4 + 2] * 0.11;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; g[i] = (raw[i] * 4 + (raw[i - 1] + raw[i + 1] + raw[i - w] + raw[i + w]) * 2 + raw[i - w - 1] + raw[i - w + 1] + raw[i + w - 1] + raw[i + w + 1]) / 16; }
  const mag = new Float32Array(n), cx = new Float32Array(n), cy = new Float32Array(n), order = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x, gx = g[i + 1] - g[i - 1], gy = g[i + w] - g[i - w], m = Math.hypot(gx, gy); if (m < 7) continue; mag[i] = m; cx[i] = -gy / m; cy[i] = gx / m; order.push(i); }
  order.sort((a, b) => mag[b] - mag[a]);
  const used = new Uint8Array(n), out = [], least = Math.max(w, h) * 0.03, near = Math.cos(0.36);
  for (const seed of order) {
    if (used[seed]) continue;
    let sx = cx[seed], sy = cy[seed]; const area = [seed]; used[seed] = 1;
    for (let k = 0; k < area.length; k++) { const i = area[k], L = Math.hypot(sx, sy); for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (!used[j] && mag[j] && (cx[j] * sx + cy[j] * sy) / L > near) { used[j] = 1; area.push(j); sx += cx[j]; sy += cy[j]; } }
    if (area.length < least) continue;
    let W = 0, x = 0, y = 0; for (const i of area) { const m = mag[i]; W += m; x += m * (i % w); y += m * Math.floor(i / w); } x /= W; y /= W;
    let a = 0, b = 0, c = 0; for (const i of area) { const m = mag[i], u = i % w - x, v = Math.floor(i / w) - y; a += m * u * u; b += m * u * v; c += m * v * v; }
    const r = Math.atan2(2 * b, a - c) / 2, ux = Math.cos(r), uy = Math.sin(r); let lo = 0, hi = 0, wide = 0; for (const i of area) { const u = i % w - x, v = Math.floor(i / w) - y, t = u * ux + v * uy; if (t < lo) lo = t; if (t > hi) hi = t; wide = Math.max(wide, Math.abs(v * ux - u * uy)); }
    const len = hi - lo; if (len < least || wide * 2 > Math.max(3.5, len * 0.12)) continue;
    out.push({ x: x + ux * (lo + hi) / 2, y: y + uy * (lo + hi) / 2, ux, uy, len });
  }
  return out.sort((a, b) => b.len - a.len).slice(0, 500);
}

export function vanishing(px, w, h) {
  const M = Math.max(w, h), S = edges(px, w, h).map(s => ({ x: (s.x - w / 2) / M, y: (s.y - h / 2) / M, ux: s.ux, uy: s.uy, len: s.len / M }));
  if (S.length < 8) return null;
  for (const s of S) s.l = [-s.uy, s.ux, s.uy * s.x - s.ux * s.y]; // the line it lies on
  const miss = (s, v) => { const tx = v[0] - v[2] * s.x, ty = v[1] - v[2] * s.y, d = Math.hypot(tx, ty); return d < 1e-6 ? 0 : Math.abs(s.ux * ty - s.uy * tx) / d; };
  const slack = s => 0.012 + 0.0009 / s.len, score = (v, list) => { let t = 0; for (const s of list) { const e = miss(s, v) / slack(s); if (e < 3) t += s.len * Math.exp(-e * e / 2); } return t; };
  const meet = (p, q) => { const v = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], m = Math.hypot(...v); return m < 1e-9 ? null : v.map(x => x / m); };
  const flat = v => Math.abs(v[2]) > 0.12 * Math.hypot(v[0], v[1]) ? [v[0] / v[2], v[1] / v[2]] : null; // null: so far away that its lines are parallel
  const find = (list, ok, more = []) => {
    let best = null, top = 0; const L = list.slice(0, 110), test = v => { if (!v || !ok(v)) return; const t = score(v, list); if (t > top) { top = t; best = v; } };
    more.forEach(test); for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) test(meet(L[i].l, L[j].l));
    if (!best) return null;
    for (let k = 0; k < 4; k++) { // settle it on the lines that agree
      const f = flat(best); if (!f) break; let a = 0, b = 0, c = 0, p = 0, q = 0;
      for (const s of list) { const e = miss(s, best) / slack(s); if (e > 2.5) continue; const d = Math.hypot(f[0] - s.x, f[1] - s.y) + 0.05, m = s.len * Math.exp(-e * e / 2) / (d * d), [x, y, z] = s.l; a += m * x * x; b += m * x * y; c += m * y * y; p -= m * x * z; q -= m * y * z; }
      const D = a * c - b * b; if (Math.abs(D) < 1e-12) break; const v = [(p * c - q * b) / D, (a * q - b * p) / D, 1]; if (!ok(v) || score(v, list) < top * 0.98) break; best = v; top = Math.max(top, score(v, list));
    }
    return { v: best, at: flat(best), score: top, by: list.filter(s => miss(s, best) < 2.2 * slack(s)) };
  };
  const sum = l => l.reduce((t, s) => t + s.len, 0), all = sum(S);
  // Upright edges first: they lead straight up, or to a point far above or below.
  const steep = S.filter(s => Math.abs(s.ux) < 0.42 * Math.abs(s.uy)), up = steep.length > 5 ? find(steep, v => { const f = flat(v); return f ? Math.abs(f[1]) > 0.9 && Math.abs(f[0]) < 0.45 * Math.abs(f[1]) : Math.abs(v[0]) < 0.12 * Math.abs(v[1]); }, [[0, 1, 0]]) : null;
  const rest = S.filter(s => !up || !up.by.includes(s) || Math.abs(s.ux) > 0.3), side = v => { const f = flat(v); return f ? Math.abs(f[1]) < 1.1 : Math.abs(v[1]) < 0.35 * Math.abs(v[0]); };
  if (rest.length < 4) return null;
  const one = find(rest, side, [[1, 0, 0]]);
  if (!one || one.by.length < 4 || one.score < all * 0.05) return null;
  // The second lies on the same, nearly level, horizon, and has to make sense for a real camera.
  const left = rest.filter(s => !one.by.includes(s)), partner = v => {
    if (!side(v)) return false; const f = flat(v), o = one.at;
    if (f && o) { const F = -(f[0] * o[0] + f[1] * o[1]); return Math.abs(f[1] - o[1]) < 0.18 * Math.abs(f[0] - o[0]) && F > 0.12 && F < 20; }
    return o || f ? Math.abs((o || f)[0]) < 0.75 : false;
  };
  const two = left.length > 3 ? find(left, partner, [[1, 0, 0]]) : null, good = two && two.by.length > 3 && two.score > Math.max(all * 0.025, one.score * 0.12);
  const back = p => [Math.round((p[0] * M + w / 2) * 10) / 10, Math.round((p[1] * M + h / 2) * 10) / 10], near = p => p && Math.hypot(...p) < 8;
  let a = one.at, b = good ? two.at : null;
  if (!near(a)) { a = b; b = null; } if (!near(b)) b = null;
  if (!a) return null;
  if (!b && Math.abs(a[0]) > 0.4) b = [-0.77 / a[0], a[1]]; // only one side of a building shows: place the other where an ordinary lens would put it
  if (!b) return { kind: '1', v: [back(a)], lines: S.length };
  if (a[0] > b[0]) [a, b] = [b, a];
  const third = up?.at && Math.abs(up.at[1]) < 3.2 && up.by.length > 5 ? up.at : null;
  return { kind: third ? '3' : '2', v: [back(a), back(b), ...(third ? [back(third)] : [])], lines: S.length };
}
