// Writes an MP4 file holding one H.264 video and nothing else.
const text = s => [...s].map(c => c.charCodeAt(0)), u16 = v => [v >> 8 & 255, v & 255], u32 = v => [v >>> 24, v >> 16 & 255, v >> 8 & 255, v & 255];
const flat = parts => { const all = parts.map(p => p instanceof Uint8Array ? p : Uint8Array.from(p)), out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let at = 0; for (const p of all) { out.set(p, at); at += p.length; } return out; };
const box = (name, ...parts) => { const b = flat(parts); return flat([u32(b.length + 8), text(name), b]); };
const full = (name, version, flags, ...parts) => box(name, [version, flags >> 16 & 255, flags >> 8 & 255, flags & 255], ...parts);
const UNIT = [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 0, 0, 0];
const runs = list => { const out = []; for (const v of list) if (out.length && out.at(-1)[1] === v) out.at(-1)[0]++; else out.push([1, v]); return out; };

// frames: [{ data, key, at }] in the order the encoder gave them; at is the frame's place in the film. avcc: the encoder's own description of the stream.
export function mp4({ w, h, fps, avcc, frames, hevc = false }) { // hevc: H.265 instead
  const PER = fps, step = 512, scale = fps * step, n = frames.length, time = n * step;
  // Some encoders send frames out of order. Each then carries how far its showing time is from its place in the file.
  const late = frames.map((f, i) => f.at - i), shift = Math.max(0, -Math.min(...late.map(v => v), 0)), mixed = late.some(v => v !== 0);
  const chunks = []; for (let i = 0; i < n; i += PER) chunks.push(frames.slice(i, i + PER));
  const table = (name, rows, ...head) => full(name, 0, 0, ...head, u32(rows.length), rows.flatMap(r => r.flatMap(u32)));
  const moov = start => {
    let at = start; const offsets = chunks.map(c => { const o = at; for (const f of c) at += f.data.length; return o; }), last = chunks.at(-1).length;
    const avc1 = box(hevc ? 'hvc1' : 'avc1', [0, 0, 0, 0, 0, 0], u16(1), Array(16).fill(0), u16(w), u16(h), u32(0x480000), u32(0x480000), u32(0), u16(1), Array(32).fill(0), u16(24), [255, 255], box(hevc ? 'hvcC' : 'avcC', avcc), box('colr', text('nclx'), u16(1), u16(1), u16(1), [0]));
    const stbl = box('stbl', full('stsd', 0, 0, u32(1), avc1), table('stts', [[n, step]]), ...(mixed ? [table('ctts', runs(late.map(v => (v + shift) * step)))] : []), table('stss', frames.flatMap((f, i) => f.key ? [[i + 1]] : [])),
      table('stsc', chunks.length > 1 && last !== PER ? [[1, PER, 1], [chunks.length, last, 1]] : [[1, chunks[0].length, 1]]), full('stsz', 0, 0, u32(0), u32(n), frames.flatMap(f => u32(f.data.length))), table('stco', offsets.map(o => [o])));
    const minf = box('minf', full('vmhd', 0, 1, Array(8).fill(0)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl);
    const mdia = box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(scale), u32(time), u16(0x55c4), u16(0)), full('hdlr', 0, 0, u32(0), text('vide'), Array(12).fill(0), text('ArtApp\0')), minf);
    const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(time), Array(16).fill(0), UNIT, u32(w * 65536), u32(h * 65536));
    return box('moov', full('mvhd', 0, 0, u32(0), u32(0), u32(scale), u32(time), u32(0x10000), u16(0x100), Array(10).fill(0), UNIT, Array(24).fill(0), u32(2)),
      box('trak', tkhd, ...(mixed ? [box('edts', full('elst', 0, 0, u32(1), u32(time), u32(shift * step), u32(0x10000)))] : []), mdia));
  };
  const ftyp = box('ftyp', text('isom'), u32(512), text(hevc ? 'isomiso2hvc1mp41' : 'isomiso2avc1mp41')), size = frames.reduce((a, f) => a + f.data.length, 0), head = moov(0).length;
  return new Blob([ftyp, moov(ftyp.length + head + 8), flat([u32(size + 8), text('mdat')]), ...frames.map(f => f.data)], { type: 'video/mp4' }); // the index comes first, so the film can start before all of it has arrived
}
