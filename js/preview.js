// Sample strokes for the brush panel and the try-out pad, made with the real brush on the real paper.
import { Stroke } from './brushes.js';
import { ready } from './mine.js';
import { FOUR } from './tips.js';
import { pointed } from './vector.js';

const wave = (W, H, n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n, i));
function usual(b, W, H) {
  if (b.kind === 'water') return wave(W, H, 60, (t, i) => ({ x: 34 + t * (W - 68), y: H / 2 + Math.sin(t * Math.PI * 2) * H * 0.12, p: 0.15 + 0.6 * Math.min(1, t * 2), alt: 1.1, az: 0.6, t: i * 8 }));
  if (b.kind === 'oil') return wave(W, H, 60, (t, i) => ({ x: 26 + t * (W - 52), y: H / 2 + Math.sin(t * Math.PI * 2) * H * 0.13, p: 0.12 + 0.6 * Math.min(1, t * 2.4), alt: 1.1, az: 0.6, t: i * 8 }));
  if (b.kind === 'smudge') return wave(W, H, 60, (t, i) => ({ x: W * 0.06 + t * W * 0.88, y: H / 2 + Math.sin(t * Math.PI * 2) * H * 0.1, p: 0.6, alt: 1.3, az: 0.6, t: i * 8 }));
  return wave(W, H, 60, (t, i) => ({ x: 24 + t * (W - 48), y: H / 2 + Math.sin(t * Math.PI * 2) * H * 0.2, p: 0.05 + 0.7 * Math.min(1, t * 2.4), alt: 1.1 - Math.min(1, Math.max(0, t - 0.5) * 4) * 0.62, az: 0.6, t: i * 8 }));
}
const run = (b, feel, pts) => { const s = new Stroke({ ...b, smoothing: 0 }, feel); s.salt = 7; pts.forEach(p => s.add(p)); s.end(); const d = s.take(); return b.kind === 'vector' && b.taper ? pointed(d, b.taper) : d; };

// strokes: what was drawn on the pad, or nothing for the usual wave. most: the largest size shown.
export async function sample(engine, brush, { W, H, color, round, strokes, most, feel = 0 }) {
  await ready(brush);
  const pc = engine.paper.color, b = { ...brush }, lists = strokes?.length ? strokes : [usual(b, W, H)];
  if (b.kind === 'water') {
    const under = (b.clean || b.lift) && { brush: { ...round, size: 80, opacity: 0.6, grainOn: false }, color, dabs: run({ ...round, size: 80 }, 0, usual(b, W, H)) };
    b.size = Math.min(b.size, b.spray ? H * 0.9 : most || 52);
    return engine.sampleWet(b, lists.flatMap(l => run(b, feel, l)), W, H, color, under);
  }
  if (b.kind === 'oil') { // over a band of another colour, to show how it mixes
    b.size = Math.min(b.size, most || H * 0.58); const base = new Uint8ClampedArray(W * H * 4), dark = color.map(v => v * 255), light = color[0] * 0.3 + color[1] * 0.6 + color[2] * 0.1 > 0.55, other = light ? [44, 82, 140] : [240, 196, 67];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / W, c = b.clean ? (u > 0.1 && u < 0.38 ? dark : u >= 0.38 && u < 0.6 ? other : u > 0.72 && u < 0.88 ? dark : null) : u > 0.58 && u < 0.7 ? other : null, i = (y * W + x) * 4; if (c) { base.set(c, i); base[i + 3] = 255; } }
    return engine.sampleOil(b, lists.map(l => run(b, feel, l)), W, H, base, color);
  }
  if (b.kind === 'smudge') { // bands of fresh paint to pull through
    b.size = Math.min(b.size, most || H * 0.6); const base = new Uint8ClampedArray(W * H * 4), dark = color.map(v => v * 255);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / W, k = (u > 0.12 && u < 0.26) || (u > 0.42 && u < 0.56) ? 1 : u > 0.72 && u < 0.86 ? 0.5 : 0, i = (y * W + x) * 4; for (let j = 0; j < 3; j++) base[i + j] = dark[j] * k; base[i + 3] = 255 * k; }
    return engine.sampleSmudge(b, lists.map(l => run(b, feel, l)), W, H, base);
  }
  const erase = b.kind === 'eraser';
  b.size = Math.min(b.size, most || (FOUR.has(b.tip) ? H * 0.8 : b.tip || b.round < 1 ? 56 : 34));
  const a = await engine.sample(b, lists.flatMap(l => run(b, feel, l)), W, H), out = new Uint8ClampedArray(W * H * 4), ink = erase ? pc : color, base = erase ? pc.map(v => v * 0.45) : pc;
  for (let i = 0; i < a.length; i++) { const k = a[i] / 255; for (let j = 0; j < 3; j++) out[i * 4 + j] = 255 * (base[j] * (1 - k) + ink[j] * k); out[i * 4 + 3] = 255; }
  return out;
}
export function put(cv, px, W, H) { cv.width = W; cv.height = H; cv.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0); }
