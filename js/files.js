import { toPsd } from './adjust.js';
// Reading and writing picture files. The slow parts run in files-worker.js, away from the drawing.
let worker, n = 0;
const waiting = new Map();
function ask(op, args, move = []) {
  if (!worker) {
    worker = new Worker(new URL('files-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w.no(new Error(data.error)); else w.ok(data.value); };
    worker.onerror = e => { e.preventDefault?.(); for (const w of waiting.values()) w.no(new Error('The file part of ArtApp could not start.')); waiting.clear(); worker = null; };
  }
  return new Promise((ok, no) => { waiting.set(++n, { ok, no }); worker.postMessage({ id: n, op, args }, move); });
}
// Stops a job that never came back, so the next one starts afresh.
export function giveUp() { worker?.terminate(); worker = null; for (const w of waiting.values()) w.no(new Error('Stopped')); waiting.clear(); }
const TILE = 256;

/* ---------- colour profile (sRGB), so other software shows the same colours ---------- */
let icc;
export function profile() {
  if (icc) return icc;
  const asc = s => [...s].map(c => c.charCodeAt(0)), u32 = v => [v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255], pad = a => { while (a.length % 4) a.push(0); return a; };
  const xyz = (...v) => [...asc('XYZ '), 0, 0, 0, 0, ...v.flatMap(u32)], name = 'sRGB';
  const curve = [...asc('curv'), 0, 0, 0, 0, ...u32(1024)];
  for (let i = 0; i < 1024; i++) { const x = i / 1023, y = Math.round(65535 * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); curve.push(y >> 8, y & 255); }
  const parts = [['desc', pad([...asc('desc'), 0, 0, 0, 0, ...u32(name.length + 1), ...asc(name), 0, ...Array(78).fill(0)])], ['cprt', pad([...asc('text'), 0, 0, 0, 0, ...asc('Public domain'), 0])], ['wtpt', xyz(0xf351, 0x10000, 0x116cc)],
    ['rXYZ', xyz(0x6fa2, 0x38f5, 0x390)], ['gXYZ', xyz(0x6299, 0xb785, 0x18da)], ['bXYZ', xyz(0x24a0, 0xf84, 0xb6cf)], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve]];
  let at = 128 + 4 + parts.length * 12, body = [], seen = new Map(), table = [...u32(parts.length)];
  for (const [t, d] of parts) { if (!seen.has(d)) { seen.set(d, at); body.push(...d); at += d.length; } table.push(...asc(t), ...u32(seen.get(d)), ...u32(d.length)); }
  const head = [...u32(at), 0, 0, 0, 0, 2, 0x10, 0, 0, ...asc('mntrRGB XYZ '), 7, 0xe8, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, ...asc('acsp'), ...Array(28).fill(0), ...u32(0xf6d6), ...u32(0x10000), ...u32(0xd32d)];
  while (head.length < 128) head.push(0);
  return icc = new Uint8Array([...head, ...table, ...body]);
}
const crcTable = Array.from({ length: 256 }, (_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1; return i >>> 0; });
const crc = b => { let c = ~0; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
export async function tag(blob, type) { // marks a PNG or JPEG as sRGB, unless the browser already did
  const b = new Uint8Array(await blob.arrayBuffer());
  if (type === 'image/png') {
    const has = new TextDecoder('latin1').decode(b.subarray(0, 4096));
    if (has.includes('sRGB') || has.includes('iCCP')) return blob;
    const c = new Uint8Array(13), v = new DataView(c.buffer); v.setUint32(0, 1); c.set([115, 82, 71, 66, 0], 4); v.setUint32(9, crc(c.subarray(4, 9)));
    return new Blob([b.subarray(0, 33), c, b.subarray(33)], { type });
  }
  if (new TextDecoder('latin1').decode(b.subarray(0, 4096)).includes('ICC_PROFILE')) return blob;
  const p = profile(), h = new Uint8Array(18), len = 16 + p.length; h.set([0xff, 0xe2, len >> 8, len & 255]); h.set(new TextEncoder().encode('ICC_PROFILE\0'), 4); h.set([1, 1], 16);
  let at = 2; while (b[at] === 0xff && b[at + 1] === 0xe0) at += 2 + (b[at + 2] << 8 | b[at + 3]); // after the JFIF header
  return new Blob([b.subarray(0, at), h, p, b.subarray(at)], { type });
}

/* ---------- writing ---------- */
export async function tiff(e, d) { const rgb = await e.pixels(d.w, d.h, { n: 1, deep: true }); return new Blob([await ask('tiff', { w: d.w, h: d.h, rgb, icc: profile() }, [rgb.buffer])], { type: 'image/tiff' }); }

const area = (l, d) => { // the part of the page a layer has paint on
  let b = [1e9, 1e9, 0, 0];
  for (const t of l) { const [x, y] = t.split(',').map(Number); b = [Math.min(b[0], x * TILE), Math.min(b[1], y * TILE), Math.max(b[2], (x + 1) * TILE), Math.max(b[3], (y + 1) * TILE)]; }
  return l.size ? [b[0], b[1], Math.min(d.w, b[2]) - b[0], Math.min(d.h, b[3]) - b[1]] : null;
};
// Copies everything a PSD needs off the graphics chip. After this the drawing can be closed; the rest happens in the background.
export async function psdParts(e, d) {
  const move = [], grab = async (src, [x, y, w, h], mask) => {
    const px = await e.pixels(w, h, { origin: [x, y], only: src, clear: true, n: 1 });
    if (mask) for (let i = 0; i < px.length; i += 4) { px[i] = px[i + 1] = px[i + 2] = 255 - px[i + 3]; px[i + 3] = 255; }
    move.push(px.buffer); return { left: x, top: y, imageData: { width: w, height: h, data: px } };
  };
  const tree = async list => {
    const out = [];
    for (const l of list) {
      const o = { name: l.name, opacity: l.opacity, hidden: !l.visible, blendMode: l.blend, clipping: !!l.clip, transparencyProtected: !!l.lock }, used = e.isWet(l) ? new Set([...l.used, ...e.wet.used]) : l.used, at = area(used, d);
      if (l.group) { o.children = await tree(e.children(l)); o.opened = l.open; } else if (l.adjust) o.adjustment = toPsd(l.adjust); else if (at) Object.assign(o, await grab(l, at));
      if (l.mask) { const m = area(l.mask.used, d); o.mask = { defaultColor: 255, ...(m ? await grab(l.mask, m, true) : { left: 0, top: 0, imageData: { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) } }) }; }
      out.push(o);
    }
    return out;
  };
  const sheet = e.tex(d.w, d.h, 'rgba16float');
  e.comp().render(sheet, [], { paper: true, still: true });
  const children = [{ name: 'Paper', opacity: 1, blendMode: 'normal', ...await grab(sheet, [0, 0, d.w, d.h]) }, ...await tree(e.children(null))];
  sheet.destroy();
  const all = await e.pixels(d.w, d.h, { n: 1 });
  move.push(all.buffer);
  if (e.plain) { e.composer?.destroy(); e.composer = null; }
  return { args: { width: d.w, height: d.h, children, imageData: { width: d.w, height: d.h, data: all }, icc: profile(), paper: { ...e.paper } }, move };
}
export const psd = async ({ args, move }) => new Blob([await ask('psd', args, move)], { type: 'image/vnd.adobe.photoshop' });

/* ---------- reading ---------- */
export const readPsd = async file => { const b = await file.arrayBuffer(); return ask('readPsd', { buf: b }, [b]); };
export const readAbr = async file => { const b = await file.arrayBuffer(); return ask('readAbr', { buf: b }, [b]); };
export async function readPicture(file) { // any flat picture, as ordinary bytes
  const b = await file.arrayBuffer(), v = new Uint8Array(b, 0, Math.min(4, b.byteLength)), tif = (v[0] === 73 && v[1] === 73 && v[2] === 42) || (v[0] === 77 && v[1] === 77 && v[3] === 42);
  let own;
  if (tif) try { return await ask('readTiff', { buf: b }); } catch (e) { own = e; } // unusual kinds: the browser may still know them
  let im;
  try { im = await createImageBitmap(new Blob([b], { type: file.type })); } catch { throw own || new Error('This kind of file cannot be opened.'); }
  return im;
}
// Fits a picture inside w × h, never enlarging it.
export function toPixels(im, maxW, maxH, maxPx = Infinity) {
  const k = Math.min(1, maxW / im.width, maxH / im.height, Math.sqrt(maxPx / (im.width * im.height))), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
  if (im.data && k === 1) return im;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  if (im.data) { const s = document.createElement('canvas'); s.width = im.width; s.height = im.height; s.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0); g.drawImage(s, 0, 0, w, h); s.width = 0; }
  else g.drawImage(im, 0, 0, w, h);
  const out = g.getImageData(0, 0, w, h); c.width = 0;
  return out;
}
