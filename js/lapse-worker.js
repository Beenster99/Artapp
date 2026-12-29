// The slow half of time-lapse, away from the drawing: finds what changed, packs it, keeps it, and makes the film.
import { lapse } from './store.js';
import { mp4 } from './mp4.js';

let S = null; // the drawing being recorded: { id, W, H, last, meta }
const NEAR = 3; // differences this small are rounding, not paint
const jpeg = async (px, w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }); c.width = c.height = 1; return b.arrayBuffer(); };
const cutOf = (all, W, x, y, w, h) => { const out = new Uint8ClampedArray(w * h * 4); for (let j = 0; j < h; j++) out.set(all.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4); return out; };

const ops = {
  async start({ id, W, H, row, buf, at }) {
    const old = await lapse.meta(id), last = new Uint8ClampedArray(W * H * 4), src = new Uint8Array(buf);
    for (let y = 0; y < H; y++) last.set(src.subarray(y * row, y * row + W * 4), y * W * 4);
    const same = old?.W === W && old.H === H;
    S = { id, W, H, last, meta: same ? old : { W, H, at, seq: 0, steps: 0, bytes: 0 }, begun: false, redo: !!old && !same };
    return S.meta;
  },
  async frame({ box: [x, y, w, h], row, buf, n }) {
    const { W, H, last, meta, id } = S, src = new Uint8Array(buf), a32 = new Uint32Array(buf), b32 = new Uint32Array(last.buffer);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let j = 0; j < h; j++) for (let i = 0, p = j * row / 4, q = (y + j) * W + x; i < w; i++, p++, q++) {
      if (a32[p] === b32[q]) continue;
      const s = p * 4, t = q * 4;
      if (Math.abs(src[s] - last[t]) <= NEAR && Math.abs(src[s + 1] - last[t + 1]) <= NEAR && Math.abs(src[s + 2] - last[t + 2]) <= NEAR) continue;
      if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; y1 = j;
    }
    if (x1 < 0) return meta;
    const add = [];
    // How the page looked when it was opened comes first. It takes no time in the film unless the recording starts here.
    if (!S.begun) add.push({ x: 0, y: 0, w: W, h: H, n: meta.steps ? 0 : 1, b: await jpeg(last, W, H) });
    // Whole blocks of 16, as JPEG packs them, so no edges show.
    const X = Math.floor((x + x0) / 16) * 16, Y = Math.floor((y + y0) / 16) * 16, X1 = Math.min(x + w, Math.ceil((x + x1 + 1) / 16) * 16), Y1 = Math.min(y + h, Math.ceil((y + y1 + 1) / 16) * 16), bw = X1 - X, bh = Y1 - Y;
    for (let j = Y; j < Y1; j++) last.set(src.subarray((j - y) * row + (X - x) * 4, (j - y) * row + (X1 - x) * 4), (j * W + X) * 4);
    add.push({ x: X, y: Y, w: bw, h: bh, n, b: await jpeg(cutOf(last, W, X, Y, bw, bh), bw, bh) });
    const now = { ...meta }; for (const f of add) { f.seq = now.seq++; now.steps += f.n; now.bytes += f.b.byteLength; }
    try { if (S.redo) { await lapse.remove(id); S.redo = false; } await lapse.add(id, now, add); } catch (e) { S = null; throw e; }
    S.begun = true;
    return S.meta = now;
  },

  /* ---------- the film ---------- */
  async film({ id, seconds, fps, final }) {
    const { w, h, row, buf } = final, meta = await lapse.meta(id), keys = await lapse.keys(id);
    if (!meta || !keys.length) throw new Error('Nothing has been recorded yet.');
    const hold = Math.min(2 * fps, Math.floor(seconds * fps / 4)), moving = Math.max(1, Math.round(seconds * fps) - hold), total = keys.reduce((a, k) => a + lapse.steps(k), 0);
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }), maker = await encoder(w, h, fps), yuv = new Yuv(w, h);
    let next = 0, gone = 0, at = 0, ahead = [];
    try {
      for (let f = 0; f < moving; f++) {
        const upTo = total * (f + 1) / moving; let b = null;
        while (next < keys.length && (next === 0 || gone + lapse.steps(keys[next]) <= upTo + 1e-6)) {
          if (!ahead.length) ahead = await lapse.read(keys.slice(next, next + 24));
          const p = ahead.shift(); gone += lapse.steps(keys[next++]);
          let im; try { im = await createImageBitmap(new Blob([p.b], { type: 'image/jpeg' })); } catch { continue; } // one damaged piece does not spoil the film
          g.drawImage(im, p.x, p.y); im.close();
          b = b ? [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x + p.w), Math.max(b[3], p.y + p.h)] : [p.x, p.y, p.x + p.w, p.y + p.h];
        }
        if (b) yuv.take(g, ...b);
        await maker.add(yuv, at++);
        if (f % 5 === 0) postMessage({ part: at / (moving + hold) });
      }
      const px = new Uint8ClampedArray(w * h * 4), src = new Uint8Array(buf); for (let y = 0; y < h; y++) px.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
      g.putImageData(new ImageData(px, w, h), 0, 0); yuv.take(g, 0, 0, w, h); // the finished picture, straight from the drawing
      for (let f = 0; f < hold; f++) { await maker.add(yuv, at++); if (f % 5 === 0) postMessage({ part: at / (moving + hold) }); }
      const { frames, avcc } = await maker.end();
      return mp4({ w, h, fps, avcc, frames });
    } finally { maker.close(); }
  },
};

// The picture as video keeps it: brightness for every point, colour for every four. Done here so the colours are the same on every device (BT.709).
class Yuv {
  constructor(w, h) { this.w = w; this.h = h; this.data = new Uint8Array(w * h * 3 / 2); }
  take(g, x0, y0, x1, y1) {
    x0 &= ~1; y0 &= ~1; x1 = Math.min(this.w, x1 + 1 & ~1); y1 = Math.min(this.h, y1 + 1 & ~1);
    const { w, h, data } = this, bw = x1 - x0, px = g.getImageData(x0, y0, bw, y1 - y0).data, U = w * h, V = U + U / 4;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      let R = 0, G = 0, B = 0;
      for (let k = 0; k < 4; k++) { const X = x + (k & 1), Y = y + (k >> 1), i = ((Y - y0) * bw + X - x0) * 4, r = px[i], gr = px[i + 1], b = px[i + 2]; R += r; G += gr; B += b; data[Y * w + X] = 16.5 + 0.18259 * r + 0.61423 * gr + 0.06201 * b; }
      const c = (y >> 1) * (w >> 1) + (x >> 1);
      data[U + c] = 128.5 + (-0.10064 * R - 0.33857 * G + 0.43922 * B) / 4; data[V + c] = 128.5 + (0.43922 * R - 0.39894 * G - 0.04027 * B) / 4;
    }
  }
}
async function encoder(w, h, fps) {
  const none = () => new Error('This browser cannot make MP4 videos.');
  if (typeof VideoEncoder !== 'function') throw none();
  let config;
  for (const codec of ['avc1.640032', 'avc1.640033', 'avc1.640034', 'avc1.640028', 'avc1.4d0032', 'avc1.4d0028', 'avc1.42e032', 'avc1.42e028', 'avc1.42e01f']) {
    const c = { codec, width: w, height: h, framerate: fps, bitrate: Math.round(Math.max(2e6, w * h * fps * 0.13)), latencyMode: 'quality', avc: { format: 'avc' } };
    if ((await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) { config = c; break; }
  }
  if (!config) throw none();
  const frames = []; let avcc = null, bad = null;
  const e = new VideoEncoder({ output: (chunk, info) => { const d = info?.decoderConfig?.description; if (d && !avcc) avcc = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); frames.push({ data, key: chunk.type === 'key', at: Math.round(chunk.timestamp * fps / 1e6) }); }, error: x => { bad = x; } });
  e.configure(config);
  return {
    async add(yuv, i) {
      while (e.encodeQueueSize > 6 && !bad) await new Promise(r => setTimeout(r, 2));
      if (bad) throw bad;
      const f = new VideoFrame(yuv.data, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps), colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
      e.encode(f, { keyFrame: i % (fps * 2) === 0 }); f.close();
    },
    async end() { await e.flush(); if (bad) throw bad; if (!avcc || !frames.length) throw new Error('The video came out empty.'); return { frames, avcc }; },
    close() { if (e.state !== 'closed') e.close(); },
  };
}

let line = Promise.resolve(); // one thing at a time, in order
onmessage = ({ data: { id, op, args } }) => { line = line.then(async () => { try { postMessage({ id, value: await ops[op](args) }); } catch (e) { postMessage({ id, error: e?.message || String(e), name: e?.name }); } }); };
