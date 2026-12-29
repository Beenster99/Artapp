// Swatches of several colours, and palettes taken from a picture.
import { el, dialog, closeDialog, range, hex } from './ui.js';
import { SIDE } from './many.js';

/* ---------- several colours in one swatch ---------- */
// Written as "m:" and the colours of a small square, so it can sit in any list of colours beside "#rrggbb".
export const isMany = s => typeof s === 'string' && s.startsWith('m:');
export const fromPixels = px => { let t = ''; for (let i = 0; i < SIDE * SIDE; i++) t += String.fromCharCode(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); return 'm:' + btoa(t); };
// Empty places take the average of the rest. False if there is nothing at all.
export function fillGaps(px) {
  const m = [0, 0, 0]; let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] >= 8) { n++; for (let j = 0; j < 3; j++) m[j] += px[i + j]; }
  if (n) for (let i = 0; i < px.length; i += 4) if (px[i + 3] < 8) for (let j = 0; j < 3; j++) px[i + j] = m[j] / n;
  return n > 0;
}
export function colorsOf(s) { try { const b = Uint8Array.from(atob(s.slice(2)), c => c.charCodeAt(0)); return b.length === SIDE * SIDE * 3 ? b : null; } catch { return null; } }
export const mean = s => { const b = colorsOf(s), o = [0, 0, 0]; if (!b) return o; for (let i = 0; i < b.length; i++) o[i % 3] += b[i]; return o.map(v => v / (b.length / 3) / 255); };
// How far the colours in it are from each other, 0 to 1. Close to none is really one colour.
export const spread = s => { const b = colorsOf(s), lo = [255, 255, 255], hi = [0, 0, 0]; if (!b) return 0; b.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); }); return Math.max(...hi.map((v, i) => v - lo[i])) / 255; };
const seen = new Map();
export function background(s) { // for showing any swatch
  if (!isMany(s)) return s;
  if (!seen.has(s)) {
    const b = colorsOf(s); if (!b) return '#888';
    const c = el('canvas', { width: SIDE, height: SIDE }), px = new ImageData(SIDE, SIDE); for (let i = 0; i < SIDE * SIDE; i++) px.data.set([b[i * 3], b[i * 3 + 1], b[i * 3 + 2], 255], i * 4);
    c.getContext('2d').putImageData(px, 0, 0); if (seen.size > 60) seen.clear(); seen.set(s, `url(${c.toDataURL()}) center/100% 100%`);
  }
  return seen.get(s);
}
// Every colour in it turned, made stronger or weaker, lighter or darker. All from -1 to 1.
export function shift(s, h, sat, light) {
  const b = colorsOf(s), px = new Uint8Array(SIDE * SIDE * 4), t = h * Math.PI, c = Math.cos(t), n = Math.sin(t);
  for (let i = 0; i < SIDE * SIDE; i++) {
    let [L, A, B] = lab([b[i * 3] / 255, b[i * 3 + 1] / 255, b[i * 3 + 2] / 255]); const k = sat < 0 ? 1 + sat : 1 + sat * 1.5;
    [A, B] = [(A * c - B * n) * k, (A * n + B * c) * k]; L = light < 0 ? L * (1 + light * 0.8) : L + (1 - L) * light * 0.8;
    unlab([L, A, B]).forEach((v, j) => { px[i * 4 + j] = Math.round(v * 255); });
  }
  return fromPixels(px);
}

/* ---------- colours as the eye spaces them (Oklab) ---------- */
const lin = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, gam = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
export function lab(c) {
  const [r, g, b] = c.map(lin), l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function unlab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(v => Math.min(1, Math.max(0, gam(Math.max(0, v)))));
}
const apart = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
// The n colours that say most about a picture: common ones, and small accents that stand apart from the rest.
export function palette(px, n) {
  const bins = new Map();
  for (let i = 0; i < px.length; i += 4) { if (px[i + 3] < 128) continue; const k = px[i] >> 3 << 10 | px[i + 1] >> 3 << 5 | px[i + 2] >> 3, b = bins.get(k) || [0, 0, 0, 0]; b[0] += px[i]; b[1] += px[i + 1]; b[2] += px[i + 2]; b[3]++; bins.set(k, b); }
  const pts = [...bins.values()].map(b => ({ c: lab([b[0], b[1], b[2]].map(v => v / b[3] / 255)), w: b[3] })); if (!pts.length) return [];
  const all = pts.reduce((a, p) => a + p.w, 0), keep = pts.filter(p => p.w > all * 0.00002), use = keep.length ? keep : pts;
  const mids = [use.reduce((a, p) => p.w > a.w ? p : a).c];
  while (mids.length < n) { let best = null, most = 0; for (const p of use) { const d = Math.min(...mids.map(m => apart(m, p.c))), v = d * p.w ** 0.4; if (d > 0.0009 && v > most) { most = v; best = p; } } if (!best) break; mids.push(best.c); }
  for (let r = 0; r < 8; r++) { const sums = mids.map(() => [0, 0, 0, 0]); for (const p of use) { let k = 0, d = 1e9; mids.forEach((m, i) => { const v = apart(m, p.c); if (v < d) { d = v; k = i; } }); const w = p.w ** 0.7, s = sums[k]; for (let j = 0; j < 3; j++) s[j] += p.c[j] * w; s[3] += w; } sums.forEach((s, i) => { if (s[3]) mids[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; }); }
  // Averages look washed out, so each is swapped for the commonest real colour among those nearest to it.
  const top = mids.map(() => null); for (const p of use) { let k = 0, d = 1e9; mids.forEach((m, i) => { const v = apart(m, p.c); if (v < d) { d = v; k = i; } }); if (!top[k] || p.w > top[k].w) top[k] = p; }
  mids.forEach((m, i) => { if (top[i]) mids[i] = top[i].c; });
  return [...new Set(mids.sort((a, b) => b[0] - a[0]).map(m => hex(unlab(m))))];
}

/* ---------- making a palette ---------- */
// im: {width, height, data}. ok({name, colors}) is called with what was chosen.
export function paletteDialog(im, name, ok) {
  let n = 8, extra = [], off = new Set(), found = palette(im.data, n);
  const c = el('canvas', { width: im.width, height: im.height, class: 'palpic', 'aria-label': 'The picture. Tap it to add a colour.' }), row = el('div', { class: 'sws' }), field = el('input', { type: 'text', value: name.slice(0, 40), maxLength: 40, 'aria-label': 'Name' }), save = el('button', { class: 'main' }, 'Keep palette');
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
  const list = () => [...new Set([...found, ...extra])].filter(h => !off.has(h));
  const draw = () => { row.replaceChildren(...list().map(h => el('button', { 'aria-label': `Leave out ${h}`, title: 'Leave out', onclick: () => { off.add(h); extra = extra.filter(x => x !== h); draw(); } }, el('span', { style: { background: h } })))); save.disabled = !list().length; };
  c.addEventListener('pointerdown', e => { const r = c.getBoundingClientRect(), x = Math.min(im.width - 1, Math.floor((e.clientX - r.left) / r.width * im.width)), y = Math.min(im.height - 1, Math.floor((e.clientY - r.top) / r.height * im.height)), i = (y * im.width + x) * 4, h = hex([im.data[i], im.data[i + 1], im.data[i + 2]].map(v => v / 255)); off.delete(h); if (!list().includes(h) && extra.length < 24) extra.push(h); draw(); });
  save.onclick = () => { closeDialog(); ok({ name: field.value.trim() || 'Palette', colors: list() }); };
  draw();
  dialog(el('h2', {}, 'Palette from this picture'), c, el('p', {}, 'Tap the picture to add a colour. Tap a colour to leave it out.'), range('Colours', n, 3, 20, v => String(Math.round(v)), v => { const m = Math.round(v); if (m !== n) { n = m; found = palette(im.data, n); off = new Set(); draw(); } }), row, field,
    el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), save));
}
