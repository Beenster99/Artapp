// The slow half of time-lapse, away from the drawing: finds what changed, packs it, keeps it, and makes the film.
import { lapse } from './store.js';
import { mp4 } from './mp4.js';
import { Gif } from './gif.js';
import { videoFor } from './encode.js';

let S = null; // the drawing being recorded: { id, W, H, last, meta }
const NEAR = 3; // differences this small are rounding, not paint
const jpeg = async (px, w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }); c.width = c.height = 1; return b.arrayBuffer(); };
const cutOf = (all, W, x, y, w, h) => { const out = new Uint8ClampedArray(w * h * 4); for (let j = 0; j < h; j++) out.set(all.subarray(((y + j) * W + x) * 4, ((y + j) * W + x + w) * 4), j * w * 4); return out; };

// Everything up to a cut was recorded while a layer that is now hidden still showed. A film can start from there.
const marked = (meta, mark, hid, now = { ...meta }) => { now.hid = hid; if (mark === 'cut') { now.cut = now.seq; now.skip = now.steps; } else if (mark === 'whole') { delete now.cut; delete now.skip; } return now; };

const ops = {
  // small: the size recordings had before version 32. One of those carries on in full size, and was says how much of it is small.
  async start({ id, W, H, small, row, buf, at, hid }) {
    const old = await lapse.meta(id), last = new Uint8ClampedArray(W * H * 4), src = new Uint8Array(buf);
    for (let y = 0; y < H; y++) last.set(src.subarray(y * row, y * row + W * 4), y * W * 4);
    const grown = !!old && !(old.W === W && old.H === H) && old.W === small.W && old.H === small.H, same = grown || (old?.W === W && old.H === H);
    if (grown) Object.assign(old, { W, H, was: [...(old.was || []), [old.seq, old.W, old.H]] });
    S = { id, W, H, last, meta: same ? old : { W, H, at, seq: 0, steps: 0, bytes: 0 }, begun: false, redo: !!old && !same, cut: same && old.steps > 0 && hid.some(l => !old.hid?.includes(l)) };
    return S.meta;
  },
  // hid: the layers kept out. mark: 'cut' if one that used to show has just been hidden, 'whole' if they all show again.
  async frame({ box: [x, y, w, h], row, buf, n, hid, mark }) {
    const { W, H, last, meta, id } = S, src = new Uint8Array(buf), a32 = new Uint32Array(buf), b32 = new Uint32Array(last.buffer);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let j = 0; j < h; j++) for (let i = 0, p = j * row / 4, q = (y + j) * W + x; i < w; i++, p++, q++) {
      if (a32[p] === b32[q]) continue;
      const s = p * 4, t = q * 4;
      if (Math.abs(src[s] - last[t]) <= NEAR && Math.abs(src[s + 1] - last[t + 1]) <= NEAR && Math.abs(src[s + 2] - last[t + 2]) <= NEAR) continue;
      if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; y1 = j;
    }
    if (x1 < 0) {
      if (mark && meta.steps) { const now = marked(meta, mark, hid); await lapse.add(id, now, []); S.meta = now; }
      return S.meta;
    }
    const add = [];
    // How the page looked when it was opened comes first. It takes no time in the film unless the recording starts here.
    if (!S.begun) add.push({ x: 0, y: 0, w: W, h: H, n: meta.steps ? 0 : 1, b: await jpeg(last, W, H) });
    // Whole blocks of 16, as JPEG packs them, so no edges show.
    const X = Math.floor((x + x0) / 16) * 16, Y = Math.floor((y + y0) / 16) * 16, X1 = Math.min(x + w, Math.ceil((x + x1 + 1) / 16) * 16), Y1 = Math.min(y + h, Math.ceil((y + y1 + 1) / 16) * 16), bw = X1 - X, bh = Y1 - Y;
    for (let j = Y; j < Y1; j++) last.set(src.subarray((j - y) * row + (X - x) * 4, (j - y) * row + (X1 - x) * 4), (j * W + X) * 4);
    add.push({ x: X, y: Y, w: bw, h: bh, n, b: await jpeg(cutOf(last, W, X, Y, bw, bh), bw, bh) });
    const now = { ...meta }; for (const f of add) { f.seq = now.seq++; now.steps += f.n; now.bytes += f.b.byteLength; if (S.cut && f === add[0]) marked(now, 'cut', hid, now); }
    marked(now, mark, hid, now);
    try { if (S.redo) { await lapse.remove(id); S.redo = false; } await lapse.add(id, now, add); } catch (e) { S = null; throw e; }
    S.begun = true; S.cut = false;
    return S.meta = now;
  },

  /* ---------- the film ---------- */
  // out: { kind, W, H, x, y, w, h }: the size of the film, and where the drawing sits in it. paper: the colour around it. from: pieces shown at once, before the film starts.
  async film({ id, seconds, final, out, paper, from = 0 }) {
    const { w, h, row, buf } = final, meta = await lapse.meta(id), keys = await lapse.keys(id), sizeAt = i => meta.was?.find(v => i < v[0])?.slice(1) || [meta.W, meta.H];
    if (!keys.length) throw new Error('Nothing has been recorded yet.');
    const make = out.kind === 'gif' ? await gifMaker(out.W, out.H) : await mp4Maker(out.W, out.H), fps = make.fps, frames = Math.round(seconds * fps);
    const hold = Math.min(Math.round(2 * fps), Math.floor(frames / 4)), moving = Math.max(1, frames - hold), total = keys.slice(from).reduce((a, k) => a + lapse.steps(k), 0);
    const canvas = (w, h) => { const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); g.fillStyle = paper; g.fillRect(0, 0, w, h); return g; };
    const g = canvas(w, h), same = out.W === w && out.H === h && !out.x && !out.y && out.w === w && out.h === h, o = same ? g : canvas(out.W, out.H); o.imageSmoothingQuality = 'high';
    // Brings part of the film up to date, and says which part that was.
    const place = b => {
      if (same) return b;
      const kx = out.w / w, ky = out.h / h, x0 = Math.max(0, Math.floor(out.x + b[0] * kx) - 3), y0 = Math.max(0, Math.floor(out.y + b[1] * ky) - 3), x1 = Math.min(out.W, Math.ceil(out.x + b[2] * kx) + 3), y1 = Math.min(out.H, Math.ceil(out.y + b[3] * ky) + 3);
      if (x1 <= x0 || y1 <= y0) return null; // it was cropped away
      o.save(); o.beginPath(); o.rect(x0, y0, x1 - x0, y1 - y0); o.clip(); o.drawImage(g.canvas, out.x, out.y, out.w, out.h); o.restore();
      return [x0, y0, x1, y1];
    };
    let next = 0, gone = 0, ahead = [];
    const tell = f => { if (f % 5 === 0) postMessage({ part: f / frames }); };
    try {
      for (let f = 0; f < moving; f++) {
        const upTo = total * (f + 1) / moving; let b = f ? null : [0, 0, w, h];
        while (next < keys.length && (next < Math.max(1, from) || gone + lapse.steps(keys[next]) <= upTo + 1e-6)) {
          if (!ahead.length) ahead = await lapse.read(keys.slice(next, next + 24));
          const p = ahead.shift(), size = sizeAt(next), kx = w / size[0], ky = h / size[1]; if (next >= from) gone += lapse.steps(keys[next]); next++;
          let im; try { im = await createImageBitmap(new Blob([p.b], { type: 'image/jpeg' })); } catch { continue; } // one damaged piece does not spoil the film
          const x0 = Math.floor(p.x * kx), y0 = Math.floor(p.y * ky), x1 = Math.min(w, Math.ceil((p.x + p.w) * kx)), y1 = Math.min(h, Math.ceil((p.y + p.h) * ky));
          if (kx === 1 && ky === 1) g.drawImage(im, p.x, p.y); else g.drawImage(im, p.x * kx, p.y * ky, p.w * kx, p.h * ky);
          im.close(); b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1];
        }
        if (b && f) b = place(b); else if (b) { place(b); b = [0, 0, out.W, out.H]; } // the first picture includes the edges
        await make.add(o, b, f); tell(f);
      }
      const px = new Uint8ClampedArray(w * h * 4), src = new Uint8Array(buf); for (let y = 0; y < h; y++) px.set(src.subarray(y * row, y * row + w * 4), y * w * 4);
      g.putImageData(new ImageData(px, w, h), 0, 0); const last = place([0, 0, w, h]); // the finished picture, straight from the drawing
      for (let f = 0; f < hold; f++) { await make.add(o, f ? null : last, moving + f); tell(moving + f); }
      return await make.end();
    } finally { make.close(); }
  },
};

async function mp4Maker(w, h) {
  const fps = 30, maker = await encoder(w, h, fps), yuv = new Yuv(w, h);
  return { fps, async add(g, b, i) { if (b) yuv.take(g, ...b); await maker.add(yuv, i); }, async end() { const { frames, avcc } = await maker.end(); return mp4({ w, h, fps, avcc, frames, hevc: maker.hevc }); }, close: () => maker.close() };
}
async function gifMaker(w, h) { // players only keep time in steps of a hundredth, and slow down anything too quick
  const gif = new Gif(w, h), TIME = 8;
  return { fps: 100 / TIME, async add(g, b) { gif.add(b && g.getImageData(b[0], b[1], b[2] - b[0], b[3] - b[1]).data, b && [b[0], b[1], b[2] - b[0], b[3] - b[1]], TIME); }, async end() { return gif.end(); }, close() {} };
}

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
  const config = await videoFor(w, h, fps);
  if (!config) throw none();
  const frames = []; let avcc = null, bad = null;
  const e = new VideoEncoder({ output: (chunk, info) => { const d = info?.decoderConfig?.description; if (d && !avcc) avcc = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)); const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data); frames.push({ data, key: chunk.type === 'key', at: Math.round(chunk.timestamp * fps / 1e6) }); }, error: x => { bad = x; } });
  e.configure(config);
  return {
    hevc: config.codec.startsWith('hvc1'),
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
