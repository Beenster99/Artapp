// Seamless 1024 x 1024 height maps, made from filtered noise so there is no visible grid.
// Heights are spread evenly between 0 and 1, so a threshold of 0.3 always means "70% of the paper".
const N = 1024;

function noise(seed) {
  const a = new Float32Array(N * N);
  let s = seed >>> 0;
  for (let i = 0; i < a.length; i++) {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    a[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5;
  }
  return a;
}

function box(src, r) { // wrap-around box blur, both directions
  const w = 2 * r + 1, tmp = new Float32Array(N * N), out = new Float32Array(N * N), M = N - 1;
  for (let y = 0; y < N; y++) {
    const o = y * N;
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += src[o + (x & M)];
    for (let x = 0; x < N; x++) { tmp[o + x] = sum / w; sum += src[o + ((x + r + 1) & M)] - src[o + ((x - r) & M)]; }
  }
  const col = new Float32Array(N);
  for (let y = -r; y <= r; y++) { const o = (y & M) * N; for (let x = 0; x < N; x++) col[x] += tmp[o + x]; }
  for (let y = 0; y < N; y++) {
    const o = y * N, a = ((y + r + 1) & M) * N, b = ((y - r) & M) * N;
    for (let x = 0; x < N; x++) { out[o + x] = col[x] / w; col[x] += tmp[a + x] - tmp[b + x]; }
  }
  return out;
}
const blur = (a, r) => r ? box(box(box(a, r), r), r) : a;

function band(seed, small, large) { // features between the two sizes, unit strength
  const n = noise(seed), a = blur(n, small), b = blur(a, large);
  let v = 0;
  for (let i = 0; i < a.length; i++) { a[i] -= b[i]; v += a[i] * a[i]; }
  const k = 1 / Math.sqrt(v / a.length);
  for (let i = 0; i < a.length; i++) a[i] *= k;
  return a;
}

const RECIPES = {
  fine: [[1, 0, 2, 0.6], [2, 1, 4, 0.75], [3, 4, 14, 0.35]],
  medium: [[4, 0, 3, 0.45], [5, 2, 7, 0.85], [6, 6, 22, 0.4]],
  rough: [[7, 0, 3, 0.5], [8, 4, 12, 0.85], [9, 10, 32, 0.45]],
  grain: [[10, 0, 1, 0.6], [11, 1, 3, 0.55], [12, 7, 24, 0.45]],
  coarse: [[13, 0, 2, 0.45], [14, 2, 7, 0.8], [15, 8, 26, 0.5]],
};
// Graphite: single specks that just touch their neighbours, and nothing larger. Measured against Fresco's Fine grain pencil.
function specks() {
  const n = noise(16 * 7919), s = band(17 * 7919, 1, 3), px = new Uint8Array(N * N), M = N - 1;
  // Heights gather around the middle rather than being spread evenly, so the last white flecks are few and small.
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = x + 1 & M, Y = (y + 1 & M) * N; px[y * N + x] = Math.min(255, Math.max(0, 127.5 + 54 * ((n[y * N + x] + n[y * N + X] + n[Y + x] + n[Y + X]) * 1.46 + s[y * N + x] * 0.54))); }
  return px;
}
const WOVEN = { // brush textures with a pattern: 128 threads or 64 lines across
  canvas: (x, y, r) => { const u = x / 8, v = y / 8, a = Math.sin(Math.PI * u) ** 2, b = Math.sin(Math.PI * v) ** 2, over = (Math.floor(u) + Math.floor(v)) & 1; return (over ? a * (0.6 + 0.4 * b) : b * (0.6 + 0.4 * a)) + r * 0.16; },
  laid: (x, y, r) => Math.sin(Math.PI * 2 * y / 16) * 0.5 + r * 0.3,
};

// Spreads any set of heights evenly between 0 and 1.
export function even(f) {
  let lo = Infinity, hi = -Infinity; for (const v of f) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const B = 4096, count = new Uint32Array(B), k = (B - 1) / Math.max(1e-9, hi - lo), out = new Uint8Array(f.length);
  for (const v of f) count[(v - lo) * k | 0]++;
  const rank = new Float32Array(B); let sum = 0; for (let i = 0; i < B; i++) { rank[i] = (sum + count[i] / 2) / f.length; sum += count[i]; }
  for (let i = 0; i < f.length; i++) out[i] = 255 * rank[(f[i] - lo) * k | 0];
  return out;
}
// Smooth noise between 0 and 1 at any point, for making brush tips.
export function noise2(x, y, seed) {
  const X = Math.floor(x), Y = Math.floor(y), s = t => t * t * (3 - 2 * t), u = s(x - X), v = s(y - Y);
  const r = (a, b) => { let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(seed, 1274126177) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
  return (r(X, Y) * (1 - u) + r(X + 1, Y) * u) * (1 - v) + (r(X, Y + 1) * (1 - u) + r(X + 1, Y + 1) * u) * v;
}

// Working these out takes a moment, long enough to notice, so each is made once, away from the drawing, and then kept on the device.
// Raise KEPT if a recipe changes.
const NAMES = [...Object.keys(RECIPES), ...Object.keys(WOVEN), 'lead'], KEPT = 'map1/', ready = new Map();
export async function warm(box) { // box: { get, put }, from store.js
  await Promise.all(NAMES.map(async n => { const v = await box.get(KEPT + n).catch(() => null); if (v?.byteLength === N * N) ready.set(n, new Uint8Array(v)); }));
}
export function finishWarm(box) {
  const left = NAMES.filter(n => !ready.has(n)); if (!left.length) return Promise.resolve();
  return new Promise(ok => {
    const w = new Worker(new URL('textures-worker.js', import.meta.url), { type: 'module' }), end = () => { w.terminate(); ok(); }; let n = left.length;
    w.onerror = e => { e.preventDefault?.(); end(); }; // they are worked out when they are needed, as before
    w.onmessage = ({ data: { name, px } }) => { ready.set(name, px); box.put(KEPT + name, px.buffer).catch(e => console.warn('paper', e)).finally(() => { if (!--n) end(); }); };
    w.postMessage(left);
  });
}
export function heightMap(name) {
  if (ready.has(name)) return ready.get(name);
  if (name === 'lead') return specks();
  if (WOVEN[name]) { const m = band(name.length * 7919, 1, 6), f = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) f[y * N + x] = WOVEN[name](x, y, m[y * N + x]); return even(f); }
  const out = new Float32Array(N * N);
  let power = 0;
  for (const [seed, a, b, k] of RECIPES[name]) {
    const m = band(seed * 7919, a, b);
    for (let i = 0; i < out.length; i++) out[i] += m[i] * k;
    power += k * k;
  }
  const px = new Uint8Array(N * N), z = 1.702 / Math.sqrt(power);
  for (let i = 0; i < px.length; i++) px[i] = 255 / (1 + Math.exp(-out[i] * z));
  return px;
}
