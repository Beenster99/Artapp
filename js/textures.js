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
};

export function heightMap(name) {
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
