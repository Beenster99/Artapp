// Writes an animated GIF. Each picture holds only what changed since the last one, with up to 255 colours of its own,
// so a drawing that grows bit by bit ends up with far more colours than one GIF picture can have.
const NEAR = 2; // smaller changes than this are left alone

// The best colours for these points: halves the box of colours with the most spread, again and again.
function palette(list, count) {
  const at = new Map(), cells = [];
  for (const c of list) { // colours that nearly match are counted together
    const r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255, k = r >> 2 << 12 | g >> 2 << 6 | b >> 2; let e = at.get(k);
    if (!e) { at.set(k, e = [0, 0, 0, 0]); cells.push(e); }
    e[0] += r; e[1] += g; e[2] += b; e[3]++;
  }
  for (const e of cells) { e[0] /= e[3]; e[1] /= e[3]; e[2] /= e[3]; }
  if (cells.length <= count) return cells;
  const look = cells => { // where to cut, and how much it helps
    const n = cells.reduce((a, e) => a + e[3], 0); let ax = 0, worst = -1;
    const mid = [0, 1, 2].map(i => cells.reduce((a, e) => a + e[i] * e[3], 0) / n);
    for (let i = 0; i < 3; i++) { let s = 0; for (const e of cells) s += (e[i] - mid[i]) ** 2 * Math.sqrt(e[3]); if (s > worst) { worst = s; ax = i; } } // the root keeps small bright details from being lost
    return { cells, ax, mid, gain: cells.length > 1 ? worst : -1 };
  };
  const boxes = [look(cells)];
  while (boxes.length < count) {
    let k = 0; for (let i = 1; i < boxes.length; i++) if (boxes[i].gain > boxes[k].gain) k = i;
    const b = boxes[k]; if (b.gain <= 0) break;
    const lo = [], hi = []; for (const e of b.cells) (e[b.ax] <= b.mid[b.ax] ? lo : hi).push(e);
    if (!lo.length || !hi.length) { b.gain = -1; continue; }
    boxes[k] = look(lo); boxes.push(look(hi));
  }
  return boxes.map(b => b.mid);
}

function lzw(px, out) { // px: colour numbers. Packs them the way GIF asks for.
  const block = new Uint8Array(255), SIZE = 1 << 14, keys = new Int32Array(SIZE), vals = new Int16Array(SIZE); let fill = 0, bits = 0, have = 0, size = 9, next = 258;
  const byte = b => { block[fill++] = b; if (fill === 255) { out.push(255, block); fill = 0; } }, put = c => { bits |= c << have; have += size; while (have >= 8) { byte(bits & 255); bits >>>= 8; have -= 8; } };
  keys.fill(-1); put(256); let cur = px[0];
  for (let i = 1; i < px.length; i++) {
    const c = px[i], key = cur << 8 | c; let h = Math.imul(key, 0x9e3779b1) >>> 18;
    while (keys[h] !== -1 && keys[h] !== key) h = (h + 1) % SIZE;
    if (keys[h] === key) { cur = vals[h]; continue; }
    put(cur);
    if (next < 4096) { keys[h] = key; vals[h] = next++; if (next - 1 === 1 << size && size < 12) size++; } else { put(256); keys.fill(-1); next = 258; size = 9; }
    cur = c;
  }
  put(cur); if (next === 1 << size && size < 12) size++; put(257); if (have) byte(bits & 255); if (fill) out.push(fill, block.subarray(0, fill)); out.push(0);
}

class Bytes { // grows as needed
  constructor() { this.b = new Uint8Array(1 << 20); this.n = 0; }
  push(...parts) { for (const p of parts) { const l = p.length ?? 1; if (this.n + l > this.b.length) { const b = new Uint8Array(Math.max(this.b.length * 2, this.n + l)); b.set(this.b); this.b = b; } if (p.length == null) this.b[this.n++] = p; else { this.b.set(p, this.n); this.n += l; } } }
}

export class Gif {
  constructor(w, h) {
    this.w = w; this.h = h; this.src = new Uint32Array(w * h); this.first = true; this.out = new Bytes(); this.wait = 0; this.when = 0;
    this.out.push([71, 73, 70, 56, 57, 97, w & 255, w >> 8, h & 255, h >> 8, 0x70, 0, 0], [0x21, 0xff, 11], [...'NETSCAPE2.0'].map(c => c.charCodeAt(0)), [3, 1, 0, 0, 0]); // plays over and over
  }
  // px: the pixels of the box [x, y, w, h], or null if nothing changed. time: how long it shows, in hundredths of a second.
  add(px, box, time) {
    const { w: W, src, first } = this; let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    if (px) {
      const [bx, by, bw, bh] = box, p = new Uint32Array(px.buffer, px.byteOffset, bw * bh), far = (a, b) => Math.abs((a & 255) - (b & 255)) > NEAR || Math.abs((a >> 8 & 255) - (b >> 8 & 255)) > NEAR || Math.abs((a >> 16 & 255) - (b >> 16 & 255)) > NEAR, fresh = new Uint8Array(bw * bh);
      for (let y = 0, i = 0; y < bh; y++) for (let x = 0; x < bw; x++, i++) { if (!first && (p[i] === src[(by + y) * W + bx + x] || !far(p[i], src[(by + y) * W + bx + x]))) continue; fresh[i] = 1; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
      if (x1 >= 0) this.write(p, fresh, bx, by, bw, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    }
    this.wait += time; const t = Math.min(65535, this.wait); this.out.b[this.when] = t & 255; this.out.b[this.when + 1] = t >> 8;
  }
  write(p, fresh, bx, by, bw, x0, y0, w, h) {
    const list = []; for (let y = 0; y < h; y++) for (let x = 0, i = (y0 + y) * bw + x0; x < w; x++, i++) if (fresh[i]) { list.push(p[i]); this.src[(by + y0 + y) * this.w + bx + x0 + x] = p[i]; }
    const pal = palette(list, 255), table = new Uint8Array(768), near = new Map(), idx = new Uint8Array(w * h); // number 0 is "leave what is there"
    pal.forEach((c, i) => { for (let j = 0; j < 3; j++) table[(i + 1) * 3 + j] = Math.round(c[j]); });
    const best = c => { const r = c & 255, g = c >> 8 & 255, b = c >> 16 & 255; let k = 0, d = 1e9; for (let i = 0; i < pal.length; i++) { const q = pal[i], e = (q[0] - r) ** 2 * .3 + (q[1] - g) ** 2 * .59 + (q[2] - b) ** 2 * .11; if (e < d) { d = e; k = i; } } return k + 1; };
    for (let y = 0, o = 0; y < h; y++) for (let x = 0, i = (y0 + y) * bw + x0; x < w; x++, i++, o++) if (fresh[i]) { const c = p[i], k = c & 0xfefefe; let v = near.get(k); if (!v) near.set(k, v = best(c)); idx[o] = v; }
    const X = bx + x0, Y = by + y0; this.wait = 0; this.when = this.out.n + 4;
    this.out.push([0x21, 0xf9, 4, 1 << 2 | 1, 0, 0, 0, 0, 0x2c, X & 255, X >> 8, Y & 255, Y >> 8, w & 255, w >> 8, h & 255, h >> 8, 0x87], table, 8);
    lzw(idx, this.out); this.first = false;
  }
  end() { this.out.push(0x3b); return new Blob([this.out.b.subarray(0, this.out.n)], { type: 'image/gif' }); }
}
