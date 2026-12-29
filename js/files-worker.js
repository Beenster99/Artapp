// Packs and unpacks PSD and TIFF files.
import { MODES } from './modes.js';
import { fromPsd } from './adjust.js';
const lib = async () => { const m = await import('./vendor/ag-psd.js'); m.initializeCanvas((w, h) => new OffscreenCanvas(w, h), (w, h) => new ImageData(w, h)); return m; };
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), unesc = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const pipe = async (data, S, how) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new S(how))).arrayBuffer());

const ops = {
  async psd({ width, height, children, imageData, icc, paper }) {
    const { writePsd } = await lib();
    const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:artapp="https://beenster99.github.io/Artapp/ns/" artapp:paper="${esc(JSON.stringify(paper))}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    return writePsd({ width, height, children, imageData, imageResources: { iccProfile: icc, xmpMetadata: xmp, resolutionInfo: { horizontalResolution: 264, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: 264, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' } } }, { noBackground: true });
  },
  async readPsd({ buf }) {
    const { readPsd } = await lib();
    let p;
    try { p = readPsd(buf, { useImageData: true, useRawThumbnail: true, skipThumbnail: true, skipLinkedFilesData: true, logMissingFeatures: false, imageResourcesWhitelist: ['xmpMetadata'] }); }
    catch (e) { throw new Error(/color mode/i.test(e.message) ? 'Only RGB and greyscale PSD files can be opened.' : /signature|size|version|end of file/i.test(e.message) ? 'This PSD file is damaged, or is not a PSD.' : 'This PSD could not be read. ' + e.message); }
    const lost = new Set(), eight = im => {
      if (!im) return null;
      const s = im.data; if (s instanceof Uint8Array || s instanceof Uint8ClampedArray) return { width: im.width, height: im.height, data: s };
      const o = new Uint8ClampedArray(s.length); if (s instanceof Uint16Array) for (let i = 0; i < s.length; i++) o[i] = s[i] / 257; else for (let i = 0; i < s.length; i++) o[i] = s[i] * 255;
      return { width: im.width, height: im.height, data: o };
    };
    const tree = list => (list || []).flatMap(l => {
      const adjust = l.adjustment && fromPsd(l.adjustment);
      if (l.adjustment && !adjust) { lost.add(`“${l.name || l.adjustment.type}”, a kind of adjustment ArtApp does not have`); return []; }
      if (l.adjustment?.colorize) lost.add('Colorize in Hue/Saturation');
      if (l.effects && !l.effects.disabled) lost.add('layer effects');
      if (l.vectorMask && !l.vectorMask.disable) lost.add('vector masks');
      if (l.text) lost.add('editable text (it is now paint)');
      let blend = l.blendMode || 'normal';
      if (blend !== 'pass through' && !MODES.includes(blend)) { lost.add(`the “${blend}” blend mode`); blend = 'normal'; }
      if (blend === 'pass through' && !l.children) blend = 'normal';
      const o = { name: l.name || 'Layer', opacity: (l.opacity ?? 1) * (l.fillOpacity ?? 1), visible: !l.hidden, blend, clip: !!l.clipping, lock: !!l.transparencyProtected, x: l.left || 0, y: l.top || 0, image: adjust ? null : eight(l.imageData), ...(adjust && { adjust }) };
      if (l.mask && !l.mask.disabled && !l.mask.fromVectorData) { const m = eight(l.mask.imageData); if (m || l.mask.defaultColor === 0) o.mask = { x: l.mask.left || 0, y: l.mask.top || 0, image: m, outside: (l.mask.defaultColor ?? 255) / 255 }; }
      if (l.children) { o.group = true; o.open = l.opened !== false; o.children = tree(l.children); o.image = null; }
      return [o];
    });
    let layers = tree(p.children), paper = null;
    const m = /artapp:paper="([^"]*)"/.exec(p.imageResources?.xmpMetadata || '') || /artapp:paper='([^']*)'/.exec(p.imageResources?.xmpMetadata || '');
    if (m) try { paper = JSON.parse(unesc(m[1])); } catch {}
    // Our own paper comes back as paper, unless it was painted on elsewhere.
    const s = layers[0];
    if (paper && s?.name === 'Paper' && s.image && s.visible && s.image.width === p.width && s.image.height === p.height && !s.mask) {
      const d = s.image.data, c = paper.color.map(v => v * 255); let same = true;
      for (let i = 0; i < d.length && same; i += 4) for (let j = 0; j < 3; j++) if (Math.abs(d[i + j] - c[j]) > 16) same = false;
      if (same) layers.shift(); else paper = { ...paper, on: false };
    } else paper = null;
    return { w: p.width, h: p.height, layers, paper, lost: [...lost], flat: eight(p.imageData) };
  },

  /* TIFF: 16 bits a channel, compressed without loss */
  async tiff({ w, h, rgb, icc }) {
    const ROWS = 256, strips = [];
    for (let y = 0; y < h; y += ROWS) {
      const n = Math.min(ROWS, h - y), s = rgb.slice(y * w * 3, (y + n) * w * 3);
      for (let r = 0; r < n; r++) for (let i = (r + 1) * w * 3 - 1; i >= r * w * 3 + 3; i--) s[i] -= s[i - 3];
      strips.push(await pipe(s, CompressionStream, 'deflate'));
    }
    const N = strips.length, tags = [], extra = [], count = 15; let free = 8 + 2 + count * 12 + 4;
    const add = (t, type, list) => { const size = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }[type], n = type === 5 ? list.length / 2 : list.length, b = new Uint8Array(Math.max(4, n * size)), v = new DataView(b.buffer); if (type === 7) b.set(list); else list.forEach((x, i) => type === 3 ? v.setUint16(i * 2, x, true) : v.setUint32(i * 4, x, true)); tags.push([t, type, n, b, n * size > 4]); };
    const put = o => { add(256, 4, [w]); add(257, 4, [h]); add(258, 3, [16, 16, 16]); add(259, 3, [8]); add(262, 3, [2]); add(273, 4, o); add(277, 3, [3]); add(278, 4, [ROWS]); add(279, 4, strips.map(s => s.length)); add(282, 5, [264, 1]); add(283, 5, [264, 1]); add(284, 3, [1]); add(296, 3, [2]); add(317, 3, [2]); add(34675, 7, icc); };
    put(Array(N).fill(0));
    let data = free + tags.reduce((a, t) => a + (t[4] ? t[3].length + (t[3].length & 1) : 0), 0); tags.length = 0;
    put(strips.map(s => { const o = data; data += s.length + (s.length & 1); return o; }));
    const out = new Uint8Array(data), v = new DataView(out.buffer);
    out.set([73, 73, 42, 0, 8, 0, 0, 0]); v.setUint16(8, count, true);
    tags.forEach(([t, type, n, b, far], i) => { const p = 10 + i * 12; v.setUint16(p, t, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, n, true); if (far) { v.setUint32(p + 8, free, true); out.set(b, free); free += b.length + (b.length & 1); } else out.set(b, p + 8); });
    for (const s of strips) { out.set(s, free); free += s.length + (s.length & 1); }
    return out.buffer;
  },
  // Photoshop brushes: their settings, tips as one byte a pixel, and the textures they use as lightness.
  async readAbr({ buf }) {
    const { readAbr, initializeCanvas } = await import('./vendor/ag-abr.js'); initializeCanvas((w, h) => new OffscreenCanvas(w, h), (w, h) => new ImageData(w, h));
    let a;
    try { a = readAbr(new Uint8Array(buf), { logMissingFeatures: false, totalMemoryLimit: 600e6 }); } catch (e) { throw new Error(/version/i.test(e.message) ? 'This kind of brush file cannot be read.' : 'This brush file is damaged, or is not a Photoshop brush file.'); }
    const patterns = a.patterns.filter(p => a.brushes.some(b => b.texture?.id === p.id)).map(p => { const { w, h } = p.bounds, light = new Uint8Array(w * h); for (let i = 0; i < light.length; i++) light[i] = p.data[i * 4] * 0.299 + p.data[i * 4 + 1] * 0.587 + p.data[i * 4 + 2] * 0.114; return { id: p.id, name: p.name, w, h, light }; });
    return { brushes: a.brushes, samples: a.samples.map(s => ({ id: s.id, w: s.bounds.w, h: s.bounds.h, data: s.alpha })), patterns };
  },
  async readTiff({ buf }) {
    const b = new Uint8Array(buf), v = new DataView(buf), le = b[0] === 73, T = {}, u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le), at = u32(4);
    for (let i = 0, n = u16(at); i < n; i++) { const p = at + 2 + i * 12, t = u16(p), type = u16(p + 2), k = u32(p + 4), s = { 1: 1, 3: 2, 4: 4 }[type]; if (!s) continue; const q = k * s > 4 ? u32(p + 8) : p + 8; T[t] = Array.from({ length: k }, (_, j) => s === 1 ? b[q + j] : s === 2 ? u16(q + j * 2) : u32(q + j * 4)); }
    const w = T[256][0], h = T[257][0], spp = T[277]?.[0] || 1, bits = T[258]?.[0] || 1, comp = T[259]?.[0] || 1, photo = T[262]?.[0], pred = T[317]?.[0] || 1, planar = T[284]?.[0] || 1;
    if (![8, 16].includes(bits) || planar !== 1 || photo > 2 || (T[339]?.[0] || 1) !== 1 || w * h > 1e8) throw new Error('This kind of TIFF cannot be opened. Save it as 8 or 16-bit RGB and try again.');
    const tiled = !!T[322], tw = tiled ? T[322][0] : w, th = tiled ? T[323][0] : T[278]?.[0] || h, off = T[324] || T[273], len = T[325] || T[279], B = bits / 8, out = new Uint8ClampedArray(w * h * 4), extra = T[338]?.[0], cols = Math.ceil(w / tw);
    for (let n = 0; n < off.length; n++) {
      const x0 = n % cols * tw, y0 = Math.floor(n / cols) * th, rows = tiled ? th : Math.min(th, h - y0), size = tw * rows * spp * B;
      let s = b.subarray(off[n], off[n] + len[n]);
      if (comp === 8 || comp === 32946) s = await pipe(s, DecompressionStream, 'deflate'); else if (comp === 5) s = lzw(s, size); else if (comp === 32773) s = bits_(s, size); else if (comp !== 1) throw new Error('This kind of TIFF compression cannot be opened.');
      const d = new DataView(s.buffer, s.byteOffset, s.byteLength), row = new Uint32Array(tw * spp), max = bits === 8 ? 1 : 257;
      for (let y = 0; y < rows && y0 + y < h; y++) {
        for (let i = 0; i < row.length; i++) { const o = (y * row.length + i) * B; row[i] = o + B > s.length ? 0 : B === 1 ? s[o] : d.getUint16(o, le); if (pred === 2 && i >= spp) row[i] = (row[i] + row[i - spp]) & (B === 1 ? 255 : 65535); }
        for (let x = 0; x < tw && x0 + x < w; x++) { const o = ((y0 + y) * w + x0 + x) * 4, i = x * spp, g = photo < 2; const a = (spp > (g ? 1 : 3)) && extra ? row[i + (g ? 1 : 3)] / max : 255;
          for (let j = 0; j < 3; j++) { let c = row[i + (g ? 0 : j)] / max; if (photo === 0) c = 255 - c; out[o + j] = extra === 1 && a ? c * 255 / a : c; } out[o + 3] = a; }
      }
    }
    return { width: w, height: h, data: out };
  },
};
function bits_(s, size) { const o = new Uint8Array(size); let p = 0; for (let i = 0; i < s.length && p < size;) { const n = s[i++] << 24 >> 24; if (n >= 0) { o.set(s.subarray(i, i + n + 1).subarray(0, size - p), p); i += n + 1; p += n + 1; } else if (n > -128) { o.fill(s[i++], p, p + 1 - n); p += 1 - n; } } return o; }
function lzw(s, size) {
  const o = new Uint8Array(size), from = new Int32Array(4097), len = new Int32Array(4097); let p = 0, bit = 0, n = 258, w = 9, last = -1;
  const read = () => { let c = 0; for (let i = 0; i < w; i++, bit++) c = c << 1 | (s[bit >> 3] >> (7 - (bit & 7)) & 1); return c; };
  while (p < size && bit + w <= s.length * 8) {
    const c = read(); if (c === 257) break; if (c === 256) { n = 258; w = 9; last = -1; continue; }
    const start = p;
    if (c < 256) o[p++] = c; else if (c < n) { for (let i = 0, f = from[c]; i < len[c] && p < size; i++) o[p++] = o[f + i]; } else { const l = p - last; for (let i = 0; i < l && p < size; i++) o[p++] = o[last + i]; if (p < size) o[p++] = o[last]; }
    if (last >= 0 && n < 4096) { from[n] = last; len[n] = start - last + 1; n++; if (n >= (1 << w) - 1 && w < 12) w++; }
    last = start;
  }
  return o;
}
onmessage = async ({ data: { id, op, args } }) => {
  try {
    const value = await ops[op](args), move = [], find = v => { if (v instanceof ArrayBuffer) move.push(v); else if (ArrayBuffer.isView(v)) { if (!move.includes(v.buffer)) move.push(v.buffer); } else if (v && typeof v === 'object') Object.values(v).forEach(find); };
    find(value); postMessage({ id, value }, move);
  } catch (e) { postMessage({ id, error: e.message || String(e) }); }
};
