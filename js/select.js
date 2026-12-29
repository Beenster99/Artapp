// Selections as plain bytes, one per pixel, 255 where selected.
const surface = (w, h) => { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }); return [c, c.getContext('2d', { willReadFrequently: true })]; };

// pts: [[x, y], ...] in picture coordinates. kind: lasso, box or oval (box and oval use the first and last point).
export function shape(kind, pts, w, h) {
  const [, g] = surface(w, h), [a, b] = [pts[0], pts.at(-1)];
  g.fillStyle = '#000'; g.beginPath();
  if (kind === 'box') g.rect(Math.round(Math.min(a[0], b[0])), Math.round(Math.min(a[1], b[1])), Math.round(Math.abs(a[0] - b[0])), Math.round(Math.abs(a[1] - b[1])));
  else if (kind === 'oval') g.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(a[0] - b[0]) / 2, Math.abs(a[1] - b[1]) / 2, 0, 0, 7);
  else pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.fill();
  const px = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3];
  return out;
}
export function combine(old, add, how) { // how: new, add or take
  if (!old) return how === 'take' ? null : add;
  if (how === 'new') return add;
  const out = new Uint8Array(add.length);
  for (let i = 0; i < out.length; i++) out[i] = how === 'add' ? Math.max(old[i], add[i]) : Math.min(old[i], 255 - add[i]);
  return out;
}
export const invert = d => d.map(v => 255 - v);
export const everything = (w, h) => new Uint8Array(w * h).fill(255);

// The connected area of similar colour around a point. tol: 0 to 1. grow: pixels to creep under the edges, so fills leave no pale rim.
export function similar(px, w, h, x, y, tol, grow = 0) {
  let out = new Uint8Array(w * h);
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return out;
  const s = (y * w + x) * 4, [r, g, b, a] = [px[s], px[s + 1], px[s + 2], px[s + 3]], lim = tol * 255;
  const ok = i => !out[i] && Math.abs(px[i * 4] - r) <= lim && Math.abs(px[i * 4 + 1] - g) <= lim && Math.abs(px[i * 4 + 2] - b) <= lim && Math.abs(px[i * 4 + 3] - a) <= lim;
  const todo = [y * w + x];
  while (todo.length) {
    const i = todo.pop();
    if (!ok(i)) continue;
    const row = Math.floor(i / w) * w;
    let l = i, e = i;
    while (l > row && ok(l - 1)) l--;
    while (e < row + w - 1 && ok(e + 1)) e++;
    let up = false, down = false;
    for (let j = l; j <= e; j++) {
      out[j] = 255;
      if (row) { const o = ok(j - w); if (o && !up) todo.push(j - w); up = o; }
      if (row + w < w * h) { const o = ok(j + w); if (o && !down) todo.push(j + w); down = o; }
    }
  }
  for (let n = 0; n < grow; n++) {
    const was = out; out = was.slice();
    const v = n === grow - 1 ? 128 : 255; // the outermost pixel is soft
    for (let q = 0; q < h; q++) for (let p = 0; p < w; p++) { const i = q * w + p; if (was[i] < 255 && ((p && was[i - 1] === 255) || (p < w - 1 && was[i + 1] === 255) || (q && was[i - w] === 255) || (q < h - 1 && was[i + w] === 255))) out[i] = v; }
  }
  return out;
}
