// Tips for the FX brushes. Each is four different pictures on one square sheet, two by two, and every mark takes one of them
// at random, so a stroke does not repeat itself. All drawn here from noise and simple shapes.
import { noise2 } from './textures.js';

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); }, { PI, sin, cos, sqrt, abs, hypot } = Math;
const dice = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// f(x, y, seed, r) for every point from -1 to 1. Nothing may reach the edge, or the pictures would run into each other.
function fromNoise(S, f) {
  const N = S * 2, data = new Uint8Array(N * N);
  for (let c = 0; c < 4; c++) { const r = dice(c * 77 + 5), set = f(c * 40, r), X = (c & 1) * S, Y = (c >> 1) * S; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1, e = smooth(0.98, 0.9, abs(u)) * smooth(0.98, 0.9, abs(v)); data[(Y + y) * N + X + x] = e ? 255 * e * Math.min(1, Math.max(0, set(u, v))) : 0; } }
  return { w: N, h: N, data, cells: 2 };
}
// draw(g, r, which): g is a canvas from -1 to 1. How strongly it paints is the opacity left behind.
function fromShapes(S, draw) {
  const N = S * 2, g = new OffscreenCanvas(N, N).getContext('2d', { willReadFrequently: true });
  for (let c = 0; c < 4; c++) { g.save(); g.translate((c & 1) * S + S / 2, (c >> 1) * S + S / 2); g.scale(S / 2, S / 2); g.beginPath(); g.rect(-0.98, -0.98, 1.96, 1.96); g.clip(); g.fillStyle = g.strokeStyle = '#000'; g.lineCap = g.lineJoin = 'round'; draw(g, dice(c * 131 + 9), c); g.restore(); }
  const px = g.getImageData(0, 0, N, N).data, data = new Uint8Array(N * N); for (let i = 0; i < data.length; i++) data[i] = px[i * 4 + 3];
  return { w: N, h: N, data, cells: 2 };
}
const layers = (x, y, k, seed, n) => { let v = 0, a = 0.5, t = 0; for (let i = 0; i < n; i++) { v += a * noise2(x * k + 60, y * k + 60, seed + i); t += a; a *= 0.5; k *= 2.03; } return v / t; };
const puffs = (x, y, k, seed, n) => { let v = 0, a = 0.5, t = 0; for (let i = 0; i < n; i++) { v += a * abs(2 * noise2(x * k + 60, y * k + 60, seed + i) - 1); t += a; a *= 0.5; k *= 2.1; } return v / t; }; // rounded lumps with creases between them
const disc = (g, x, y, r, a = 1) => { g.globalAlpha = a; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
const within = r => { const a = r() * 2 * PI, d = sqrt(r()); return [cos(a) * d, sin(a) * d]; };

function leaf(g, x, y, a, len, wide, tone, r) { // from its stalk, with a lighter half and a midrib left clear
  const bend = (r() - 0.5) * 0.3 * len;
  g.save(); g.translate(x, y); g.rotate(a);
  for (const side of [-1, 1]) { g.globalAlpha = side < 0 ? tone : tone * 0.72; g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(len * 0.25, side * wide * 1.25, len * 0.7, side * wide * 0.9 + bend * 0.5, len, bend); g.quadraticCurveTo(len * 0.5, bend * 0.25 + side * wide * 0.05, 0, 0); g.fill(); }
  g.restore();
}
function blot(g, x, y, r0, r, spikes) { // a drop of ink that landed hard
  const n = spikes, at = i => 2 * PI * i / n, R = Array.from({ length: n }, () => r0 * (0.82 + 0.3 * r())); for (let i = 0; i < n; i++) if (r() < 0.3) R[i] *= 1.25 + r() * 0.6;
  g.globalAlpha = 1; g.beginPath();
  for (let i = 0; i <= n; i++) { const j = i % n, k = (i + 1) % n, a = at(j), b = at(j + 1), p = [x + cos(a) * R[j], y + sin(a) * R[j]], q = [x + cos(b) * R[k], y + sin(b) * R[k]], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; if (i) g.quadraticCurveTo(...p, ...m); else g.moveTo(...m); }
  g.fill();
}

export const FX = {
  cloud: () => fromNoise(256, (s, r) => {
    const lumps = Array.from({ length: 8 }, (_, i) => { const t = i / 7 * 2 - 1; return [t * 0.56, 0.2 - (1 - t * t) * 0.34 * (0.4 + r()), 0.2 + 0.24 * (1 - t * t) * (0.6 + r() * 0.5)]; });
    return (x, y) => { const wx = x + (layers(x, y, 3, s + 1, 3) - 0.5) * 0.3, wy = y + (layers(x, y, 3, s + 5, 3) - 0.5) * 0.3; let d = -9; for (const [a, b, q] of lumps) d = Math.max(d, 1 - hypot(wx - a, (wy - b) * (wy > b ? 1.35 : 1)) / q); return smooth(-0.12, 0.42, d + (puffs(wx, wy, 4.2, s + 9, 4) - 0.3) * 0.6) * (0.5 + 0.5 * smooth(0.05, 0.5, puffs(wx, wy, 3.4, s + 14, 4))) * smooth(0.96, 0.6, hypot(x, y)); };
  }),
  mist: () => fromNoise(192, s => (x, y) => { const wx = x + (layers(x, y, 1.6, s + 1, 2) - 0.5) * 0.7, wy = y + (layers(x, y, 1.6, s + 4, 2) - 0.5) * 0.5; return smooth(0.95, 0.1, hypot(x, y * 1.25)) * smooth(0.24, 0.78, layers(wx, wy * 1.7, 2, s + 7, 4)); }),
  wisp: () => fromNoise(320, s => (x, y) => { // thin sheets of smoke, folded, brighter along each fold
    const wx = x + (layers(x, y, 1.1, s + 1, 2) - 0.5) * 0.9, wy = y + (layers(x, y, 1.2, s + 5, 2) - 0.5) * 1.3, fold = (k, q, p) => { const f = noise2(wx * k * 0.3 + 70, wy * k + 70, s + q) * 2.6, t = f - Math.floor(f); return smooth(0, 0.16, t) * (1 - t) ** p; };
    return smooth(0.95, 0.15, hypot(x, y * 1.2)) * (0.55 * fold(1.7, 11, 1.8) + 0.3 * fold(3.1, 12, 2.4) + 0.12 * layers(wx, wy * 3, 2, s + 8, 3));
  }),
  dust: () => { // put straight on the sheet: thousands of canvas circles are slow
    const S = 512, N = S * 2, data = new Uint8Array(N * N);
    for (let c = 0; c < 4; c++) { const r = dice(c * 131 + 9); for (let i = 0; i < 3400; i++) {
      const [x, y] = within(r), s = 0.9 + 4.2 * r() ** 7, a = 90 + 165 * r(); if (r() < hypot(x, y) ** 1.5) continue;
      const X = (x * 0.94 + 1) * S / 2, Y = (y * 0.94 + 1) * S / 2; for (let v = Math.floor(Y - s - 1); v <= Y + s + 1; v++) for (let u = Math.floor(X - s - 1); u <= X + s + 1; u++) { const k = ((c >> 1) * S + v) * N + (c & 1) * S + u, w = a * Math.min(1, Math.max(0, s + 0.5 - hypot(u + 0.5 - X, v + 0.5 - Y))); if (w > data[k]) data[k] = w; }
    } }
    return { w: N, h: N, data, cells: 2 };
  },
  foliage: () => fromShapes(384, (g, r) => { const L = Array.from({ length: 58 }, () => { const a = r() * 2 * PI, d = r() ** 0.75; return [cos(a) * d, sin(a) * d]; }).sort((a, b) => hypot(...a) - hypot(...b)); for (const [x, y] of L) { const len = 0.16 + 0.1 * r(), a = Math.atan2(y, x) + (r() - 0.5) * 3.2; g.globalCompositeOperation = 'destination-out'; g.save(); g.translate(x * 0.66, y * 0.66); g.rotate(a); g.globalAlpha = 0.6; g.beginPath(); g.ellipse(len / 2, 0, len * 0.56, len * 0.33, 0, 0, 7); g.fill(); g.restore(); g.globalCompositeOperation = 'source-over'; leaf(g, x * 0.66, y * 0.66, a, len, len * 0.3, 0.72 + 0.28 * r(), r); } }),
  leaf: () => fromShapes(512, (g, r, c) => { const wide = [0.36, 0.24, 0.46, 0.17][c]; g.lineWidth = 0.035; g.globalAlpha = 0.9; g.beginPath(); g.moveTo(-0.9, 0.05); g.quadraticCurveTo(-0.75, 0.03, -0.62, 0); g.stroke(); leaf(g, -0.64, 0, 0, 1.5, wide, 1, r); g.globalCompositeOperation = 'destination-out'; g.lineWidth = 0.011; g.globalAlpha = 0.5; for (let i = 1; i < 7; i++) for (const s of [-1, 1]) { const x = -0.55 + i * 0.17; g.beginPath(); g.moveTo(x, 0); g.quadraticCurveTo(x + 0.13, s * wide * 0.4, x + 0.24, s * wide * 0.85); g.stroke(); } }),
  grass: () => fromShapes(512, (g, r) => { for (let i = 0; i < 22; i++) { const t = r() * 2 - 1, x = t * 0.42, h = (0.75 + 1.05 * r()) * (1 - t * t * 0.35), lean = t * 0.42 + (r() - 0.5) * 0.4, w = 0.018 + 0.026 * r(), y = 0.93 - r() * 0.16, ex = Math.max(-0.95, Math.min(0.95, x + lean)), ey = y - h; g.globalAlpha = 0.55 + 0.45 * r(); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x - w * 1.6 + lean * 0.12, y - h * 0.62, ex, ey); g.quadraticCurveTo(x + w * 1.6 + lean * 0.16, y - h * 0.6, x, y); g.fill(); } const f = g.createLinearGradient(0, 0.35, 0, 0.92); f.addColorStop(0, '#0000'); f.addColorStop(1, '#000'); g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 1; g.fillStyle = f; g.fillRect(-1, 0.3, 2, 0.7); }),
  splat: () => fromShapes(512, (g, r, c) => {
    const big = [0.34, 0.2, 0.27, 0.13][c]; blot(g, 0, 0, big, r, 22);
    for (let i = 0; i < 34; i++) { const a = r() * 2 * PI, d = big + (0.9 - big) * r() ** 0.8, s = 0.008 + 0.05 * r() ** 3 * (1.2 - d); g.save(); g.translate(cos(a) * d, sin(a) * d); g.rotate(a); g.beginPath(); g.ellipse(0, 0, Math.min(0.96 - d, s * (1 + 1.6 * r())), s, 0, 0, 7); g.fill(); g.restore(); if (i < 6) { g.lineWidth = s * 0.5; g.beginPath(); g.moveTo(cos(a) * big * 0.8, sin(a) * big * 0.8); g.lineTo(cos(a) * d * 0.8, sin(a) * d * 0.8); g.stroke(); } }
  }),
  speckle: () => fromShapes(512, (g, r) => { for (let i = 0; i < 60; i++) { const [x, y] = within(r), s = 0.006 + 0.045 * r() ** 5; g.beginPath(); g.ellipse(x * 0.9, y * 0.9, s * (1 + r() * 0.5), s, r() * 3, 0, 7); g.fill(); } }),
  rain: () => fromShapes(512, (g, r) => { for (let i = 0; i < 13; i++) { const x = (r() * 2 - 1) * 0.9, h = 0.22 + 0.5 * r(), y = -0.94 + r() * (1.88 - h), w = 0.005 + 0.007 * r(), f = g.createLinearGradient(0, y, 0, y + h); f.addColorStop(0, '#0000'); f.addColorStop(0.8, '#000'); f.addColorStop(1, '#0008'); g.globalAlpha = 0.35 + 0.65 * r(); g.fillStyle = f; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y + h - w); g.arc(x, y + h - w, w, 0, PI); g.fill(); } }),
  snow: () => fromShapes(384, (g, r) => { for (let i = 0; i < 26; i++) { const [x, y] = within(r), s = 0.014 + 0.075 * r() ** 3, X = x * 0.86, Y = y * 0.86, f = g.createRadialGradient(X, Y, 0, X, Y, s); f.addColorStop(0, '#000'); f.addColorStop(s > 0.05 ? 0.3 : 0.6, '#000c'); f.addColorStop(1, '#0000'); g.fillStyle = f; disc(g, X, Y, s, 0.5 + 0.5 * r()); } }),
  spark: () => fromShapes(512, (g, r, c) => {
    const f = g.createRadialGradient(0, 0, 0, 0, 0, 0.6); f.addColorStop(0, '#000c'); f.addColorStop(0.18, '#0005'); f.addColorStop(0.5, '#0001'); f.addColorStop(1, '#0000'); g.fillStyle = f; disc(g, 0, 0, 0.6);
    g.fillStyle = '#000'; const ray = (a, len, w) => { g.save(); g.rotate(a); for (let i = 0; i < 4; i++) { g.rotate(PI / 2); g.beginPath(); g.moveTo(0, -w); g.quadraticCurveTo(len * 0.25, -w * 0.3, len, 0); g.quadraticCurveTo(len * 0.25, w * 0.3, 0, w); g.fill(); } g.restore(); };
    if (c > 1) g.scale(0.62, 1); ray(0, 0.95, 0.075); if (c % 2) ray(PI / 4, 0.42, 0.055); disc(g, 0, 0, 0.085);
  }),
};
export const FX_NAMES = { cloud: 'Clouds', mist: 'Mist', wisp: 'Wisps', dust: 'Dust', foliage: 'Foliage', leaf: 'Leaves', grass: 'Grass', splat: 'Splatter', speckle: 'Speckle', rain: 'Rain', snow: 'Snow', spark: 'Sparkle' };
