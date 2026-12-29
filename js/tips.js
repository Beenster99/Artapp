// Brush tips and brush textures that are pictures: the ones that come with the app, and ones made from artwork or imported.
// A tip is {w, h, data}: one byte a pixel, 255 where it paints. A texture is a seamless 1024 x 1024 height map.
import { noise2 } from './textures.js';
import { FX, FX_NAMES } from './fx.js';

export const TIPS = new Map(), GRAINS = new Map(); // your own, by id, once loaded
const S = 256, smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const draw = f => { const data = new Uint8Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) data[y * S + x] = 255 * Math.min(1, Math.max(0, f((x + 0.5) / S * 2 - 1, (y + 0.5) / S * 2 - 1))); return fromMask(S, S, data); };
const n = (x, y, k, seed) => noise2(x * k + 40, y * k + 40, seed);
const MAKE = {
  rough: () => draw((x, y) => { const d = Math.hypot(x, y) + (n(x, y, 3, 1) - 0.5) * 0.45 + (n(x, y, 9, 2) - 0.5) * 0.3; return smooth(0.92, 0.35, d) * smooth(0.12, 0.62, n(x, y, 14, 3) * 0.6 + n(x, y, 30, 4) * 0.4 + 0.12) * (Math.hypot(x, y) < 0.98 ? 1 : 0); }),
  crumb: () => draw((x, y) => { const r = Math.hypot(x, y), g = n(x, y, 7, 11) * 0.55 + n(x, y, 17, 12) * 0.45; return smooth(0.98, 0.7, r + (n(x, y, 4, 13) - 0.5) * 0.4) * smooth(0.36, 0.54, g) * (0.55 + 0.45 * n(x, y, 28, 14)); }),
  stick: () => draw((x, y) => { const edge = 0.2 + (n(x, 0, 6, 21) - 0.5) * 0.05, a = Math.abs(y), v = smooth(edge, edge * 0.62, a) * smooth(0.985, 0.95, Math.abs(x) + (n(0, y, 5, 22) - 0.5) * 0.03); return v * (0.62 + 0.38 * smooth(0.25, 0.6, n(x, 0, 11, 23) * 0.6 + n(x, y, 24, 24) * 0.4)); }),
  square: () => draw((x, y) => { const j = (n(x, y, 8, 31) - 0.5) * 0.09, d = Math.max(Math.abs(x), Math.abs(y)) + j; return smooth(0.94, 0.86, d) * (0.6 + 0.4 * n(x, y, 22, 32)); }),
  bristle: () => draw((x, y) => { const a = smooth(0.95, 0.6, Math.hypot(x * 2.4, y)); return a * smooth(0.38, 0.62, n(0, y, 16, 41) * 0.65 + n(0, y, 36, 42) * 0.35) * (0.7 + 0.3 * n(x, y, 20, 43)); }),
  hairs: () => draw((x, y) => { const v = n(0, y, 20, 51) * 0.6 + n(0, y, 46, 52) * 0.4, end = 0.75 + (n(0, y, 26, 53) - 0.5) * 0.5; return smooth(0.3, 0.62, v) * smooth(1, 0.9, Math.abs(y) + n(0, y, 9, 54) * 0.06) * smooth(end, end - 0.25, Math.abs(x) * 3.3); }),
};
export const BUILT = { rough: 'Rough', crumb: 'Crumbly', stick: 'Stick edge', square: 'Square', bristle: 'Bristles', hairs: 'Split hairs', ...FX_NAMES };
Object.assign(MAKE, FX);
// Tips that hold four pictures. Each mark takes one of them.
export const FOUR = new Set(Object.keys(FX));
export const single = t => { if (!t?.cells) return t; const w = t.w / 2, h = t.h / 2, data = new Uint8Array(w * h); for (let y = 0; y < h; y++) data.set(t.data.subarray(y * t.w, y * t.w + w), y * w); return { w, h, data }; };
const made = {};
export const tip = id => id in MAKE ? made[id] ||= MAKE[id]() : TIPS.get(id);
export const GRAIN_NAMES = { lead: 'Very fine grain', grain: 'Fine grain', coarse: 'Coarse grain', canvas: 'Canvas', laid: 'Lines' };

// Smaller and smaller copies, so a big tip still looks right when the brush is small.
export function mips({ w, h, data }) {
  const out = [{ w, h, data }];
  while (w > 1 || h > 1) {
    const s = data, W = w, a = Math.max(1, w >> 1), b = Math.max(1, h >> 1), d = new Uint8Array(a * b);
    for (let y = 0; y < b; y++) for (let x = 0; x < a; x++) { const x1 = Math.min(W - 1, x * 2 + 1), y0 = y * 2 * W, y1 = Math.min(h - 1, y * 2 + 1) * W; d[y * a + x] = (s[y0 + x * 2] + s[y0 + x1] + s[y1 + x * 2] + s[y1 + x1] + 2) >> 2; }
    out.push({ w: a, h: b, data: d }); w = a; h = b; data = d;
  }
  return out;
}

/* ---------- from pictures ---------- */
const MOST = 1024;
const canvas = (w, h) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { willReadFrequently: true })]; };
export function fromMask(w, h, data) { // cut to its edges, no larger than 1024, with a clear border
  let a = w, b = h, c = -1, d = -1;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) if (data[i] > 5) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  if (c < 0) return null;
  const W = c - a + 1, H = d - b + 1, k = Math.min(1, (MOST - 4) / Math.max(W, H)), pw = Math.max(1, Math.round(W * k)), ph = Math.max(1, Math.round(H * k)), out = new Uint8Array((pw + 4) * (ph + 4));
  if (k === 1) for (let y = 0; y < H; y++) out.set(data.subarray((b + y) * w + a, (b + y) * w + a + W), (y + 2) * (pw + 4) + 2);
  else {
    const px = new ImageData(W, H); for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) px.data[i] = data[(b + y) * w + a + x];
    const [s, sg] = canvas(W, H), [, g] = canvas(pw, ph); sg.putImageData(px, 0, 0); g.imageSmoothingQuality = 'high'; g.drawImage(s, 0, 0, pw, ph);
    const q = g.getImageData(0, 0, pw, ph).data; for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) out[(y + 2) * (pw + 4) + x + 2] = q[(y * pw + x) * 4 + 3];
  }
  return { w: pw + 4, h: ph + 4, data: out };
}
const solid = im => { for (let i = 3; i < im.data.length; i += 4) if (im.data[i] < 250) return false; return true; };
// how: 'dark' paints most where the picture is darkest, 'shape' paints everything that is not see-through.
export function fromPicture(im, how, swap) {
  const n = im.width * im.height, out = new Uint8Array(n), p = im.data; let top = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) { const dark = how === 'shape' ? 255 : 255 - (p[j] * 0.299 + p[j + 1] * 0.587 + p[j + 2] * 0.114); out[i] = (swap ? 255 - dark : dark) * p[j + 3] / 255; if (out[i] > top) top = out[i]; }
  if (top > 5) for (let i = 0; i < n; i++) out[i] = Math.max(0, out[i] / top * 262 - 7); // full strength at its strongest, and nothing where the paper was nearly white
  return fromMask(im.width, im.height, out);
}
fromPicture.solid = solid;

// Any picture as a seamless texture. tiles: it already repeats without a seam. Otherwise it is mirrored so that it does.
export function toGrain(w, h, light, tiles) {
  const N = 1024, f = new Float32Array(N * N), nx = tiles ? Math.max(1, Math.round(N / w)) : 1, ny = tiles ? Math.max(1, Math.round(N / h)) : 1;
  const at = (x, y) => light[y * w + x], pick = (u, size) => { if (tiles) return ((u * size) % size + size) % size; const m = Math.abs(((u * 2) % 2)); return Math.min(size - 1, (m > 1 ? 2 - m : m) * size); };
  for (let y = 0; y < N; y++) { const v = pick(y / N * ny, h), y0 = Math.floor(v), y1 = tiles ? (y0 + 1) % h : Math.min(h - 1, y0 + 1), b = v - y0;
    for (let x = 0; x < N; x++) { const u = pick(x / N * nx, w), x0 = Math.floor(u), x1 = tiles ? (x0 + 1) % w : Math.min(w - 1, x0 + 1), a = u - x0; f[y * N + x] = (at(x0, y0) * (1 - a) + at(x1, y0) * a) * (1 - b) + (at(x0, y1) * (1 - a) + at(x1, y1) * a) * b; } }
  return f;
}
export const lightOf = im => { const n = im.width * im.height, out = new Uint8Array(n), p = im.data; for (let i = 0, j = 0; i < n; i++, j += 4) { const a = p[j + 3] / 255; out[i] = (p[j] * 0.299 + p[j + 1] * 0.587 + p[j + 2] * 0.114) * a + 255 * (1 - a); } return out; };

export function paintTip(cv, t, ink = [0.95, 0.94, 0.92]) { // a small picture of the tip
  if (!t) return cv;
  const [s, g] = canvas(t.w, t.h), px = new ImageData(t.w, t.h); for (let i = 0; i < t.data.length; i++) { for (let j = 0; j < 3; j++) px.data[i * 4 + j] = ink[j] * 255; px.data[i * 4 + 3] = t.data[i]; } g.putImageData(px, 0, 0);
  const c = cv.getContext('2d'), k = Math.min(1, cv.width / t.w, cv.height / t.h); c.clearRect(0, 0, cv.width, cv.height); c.imageSmoothingQuality = 'high'; c.drawImage(s, (cv.width - t.w * k) / 2, (cv.height - t.h * k) / 2, t.w * k, t.h * k);
  return cv;
}
