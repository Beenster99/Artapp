// Time-lapse: keeps a small picture of each change as you draw, and turns them into a film.
// The drawing always comes first. Only the part that changed is copied off the graphics chip, one copy at a time;
// everything slow happens in lapse-worker.js. If anything here fails, recording stops and the drawing carries on.
import { el, dialog, closeDialog, seg, toggle } from './ui.js';
import { lapse } from './store.js';
import { videoFor } from './encode.js';

const LONG = 1920, STROKE = 1000; // STROKE: how often a long stroke is caught half-way
const smallOf = (w, h) => { const k = Math.min(1, LONG / Math.max(w, h)), even = v => Math.max(2, Math.round(v * k / 2) * 2); return { W: even(w), H: even(h) }; };
// Recorded point for point, so a film can be as big as the drawing. The more a drawing has recorded, the further apart the pictures are taken, so a long painting cannot fill the device.
const gapFor = bytes => bytes < 160e6 ? 0 : bytes < 320e6 ? 2000 : bytes < 480e6 ? 6000 : bytes < 700e6 ? 20000 : 60000;

function helper(onpart) {
  const w = new Worker(new URL('lapse-worker.js', import.meta.url), { type: 'module' }), waiting = new Map(); let n = 0;
  const stop = e => { for (const x of waiting.values()) x.no(e); waiting.clear(); };
  w.onmessage = ({ data }) => { if (data.part != null) return onpart?.(data.part); const x = waiting.get(data.id); waiting.delete(data.id); if (data.error) x?.no(Object.assign(new Error(data.error), { name: data.name })); else x?.ok(data.value); };
  w.onerror = e => { e.preventDefault?.(); stop(new Error('The time-lapse part of ArtApp could not start.')); };
  return { ask: (op, args, move = []) => new Promise((ok, no) => { waiting.set(++n, { ok, no }); w.postMessage({ id: n, op, args }, move); }), end() { w.terminate(); stop(new Error('Stopped')); } };
}

export class Recorder {
  constructor(onfail) { this.onfail = onfail; this.meta = null; this.busy = null; this.timer = null; this.n = 0; this.last = 0; }
  get on() { return !!this.e; }
  begin(e, d) {
    this.halt();
    this.e = e; this.id = d.id; this.size = { W: d.w, H: d.h }; this.small = smallOf(d.w, d.h); this.k = 1; this.first = true; this.n = 0; this.last = 0; this.meta = null; this.were = new Map(); this.mark = null;
    this.shoot(true);
  }
  halt() { clearTimeout(this.timer); this.timer = null; this.e = null; this.busy = null; }
  // Something in the drawing changed.
  note() { if (!this.e) return; this.n++; this.due(); }
  due() { if (this.busy || this.timer || !this.e) return; this.timer = setTimeout(() => this.shoot(), Math.max(0, this.last + gapFor(this.meta?.bytes || 0) - performance.now())); }
  // Called on each screen update during a stroke, so that long strokes grow in the film instead of appearing all at once.
  tick(now, slow) { if (!this.e || this.busy || this.timer || slow || now - this.last < Math.max(this.hid?.length ? 2 * STROKE : STROKE, gapFor(this.meta?.bytes || 0))) return; this.n++; this.shoot(); }
  shoot(whole = false) {
    clearTimeout(this.timer); this.timer = null;
    const e = this.e;
    if (!e || this.busy || e.dead || e.moving || e.sketching) return;
    const live = () => { for (const t of e.live?.tiles || []) e.seen.add(t); }; live();
    const first = this.first, { W, H } = this.size, box = whole || first || e.seenAll ? [0, 0, W, H] : this.area(e.seen), n = Math.min(3, Math.max(1, this.n));
    this.first = false; this.n = 0; this.last = performance.now(); e.seen.clear(); live(); e.seenAll = false; // a stroke in progress is taken again when it is finished
    const hid = this.look(e);
    if (!box) return;
    const mark = this.mark; this.mark = null;
    const job = this.busy = (async () => {
      const { buf, row } = await e.snap(box, this.k, W, H);
      if (this.e !== e) return;
      this.tool ||= helper();
      const meta = await this.tool.ask(first ? 'start' : 'frame', first ? { id: this.id, W, H, small: this.small, row, buf, hid, at: Date.now() } : { box, row, buf, n, hid, mark }, [buf]);
      if (this.busy === job) this.meta = meta;
    })().catch(err => { if (this.busy !== job || e.dead) return; console.warn('time-lapse', err); this.halt(); this.onfail(err); }).finally(() => { if (this.busy === job) { this.busy = null; this.last = performance.now(); if (this.n) this.due(); } });
  }
  // Which layers are kept out, and whether one that used to show has just been hidden.
  look(e) {
    const now = new Map(), out = l => l.offFilm || (l.parent ? out(e.byId(l.parent)) : false);
    for (const l of e.layers) if (!l.group) now.set(l.id, { hid: out(l), any: !!l.adjust || e.marked(l) });
    const hid = this.hid = [...now].filter(([, v]) => v.hid).map(([id]) => id), was = id => this.were.get(id);
    if (hid.some(id => was(id) && !was(id).hid && was(id).any)) this.mark = 'cut'; else if (!hid.length && [...now.keys()].some(id => was(id)?.hid)) this.mark = 'whole';
    this.were = now;
    return hid;
  }
  area(tiles) { // the part of the small picture these tiles cover
    let b = null;
    const T = 256 * this.k, { W, H } = this.size;
    for (const t of tiles) { const [x, y] = t.split(',').map(Number); b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x + 1), Math.max(b[3], y + 1)] : [x, y, x + 1, y + 1]; }
    if (!b) return null;
    const lo = v => Math.max(0, Math.floor((v * T - 2) / 16) * 16), hi = (v, m) => Math.min(m, Math.ceil((v * T + 2) / 16) * 16), x = lo(b[0]), y = lo(b[1]), w = hi(b[2], W) - x, h = hi(b[3], H) - y;
    return w > 0 && h > 0 ? [x, y, w, h] : null;
  }
  // Catches anything not recorded yet. Never holds the app up for long.
  async flush(ms = 4000) {
    if (!this.e) return;
    const all = (async () => { while (this.busy) await this.busy; if (!this.e) return; this.shoot(true); while (this.busy) await this.busy; })();
    let t; await Promise.race([all, new Promise(r => { t = setTimeout(r, ms); })]); clearTimeout(t);
  }
  async end() { await this.flush(); this.halt(); }
}

/* ---------- the Time-lapse window ---------- */
const clock = s => s < 60 ? `${s} s` : `${Math.floor(s / 60)} min` + (s % 60 ? ` ${s % 60} s` : '');
const SHAPES = [['drawn', 'As drawn'], ['square', 'Square'], ['upright', 'Upright'], ['wide', 'Wide']], NAMES = ['Large', 'Medium', 'Small'], MOST = 4096;
const FRAMES = { mp4: { drawn: [1920, 1280, 854], square: [1440, 1080, 720], tall: [1920, 1280, 854] }, gif: { drawn: [800, 540, 320], square: [640, 480, 320], tall: [800, 540, 320] } };
const RATIO = { square: 1, upright: 9 / 16, wide: 16 / 9 };
// The sizes on offer for a recording of w by h: { W, H } of the film and { x, y, w, h }, where the drawing sits in it. It is never enlarged. The first video size keeps every point of the drawing.
export function framesFor(w, h, { kind = 'mp4', shape = 'drawn', fill = false } = {}) {
  const even = v => Math.max(16, Math.round(v / 2) * 2), r = RATIO[shape] || w / h, seen = new Set();
  const full = kind === 'mp4' ? [r >= 1 === (fill ? w / h < r : w / h > r) ? (r >= 1 ? w : h) : r >= 1 ? h * r : w / r] : [], names = kind === 'mp4' ? ['Full', ...NAMES] : NAMES;
  return [...full, ...FRAMES[kind][shape === 'drawn' || shape === 'square' ? shape : 'tall']].map((long, i) => {
    let W = r >= 1 ? long : long * r, H = r >= 1 ? long / r : long;
    const k = (fill ? Math.max : Math.min)(W / w, H / h), s = Math.min(1, k); W = even(W * s / k); H = even(H * s / k);
    if (shape === 'drawn') return { W, H, x: 0, y: 0, w: W, h: H, kind, name: names[i] };
    const s2 = (fill ? Math.max : Math.min)(W / w, H / h), dw = Math.round(w * s2), dh = Math.round(h * s2);
    return { W, H, x: Math.round((W - dw) / 2), y: Math.round((H - dh) / 2), w: dw, h: dh, kind, name: names[i] };
  }).filter(f => Math.max(f.W, f.H) <= MOST && !seen.has(f.W) && seen.add(f.W));
}

export async function lapseDialog({ rec, engine, doc, recording, setRecording, give, name, again, prefs, keep }) {
  const back = el('button', { onclick: closeDialog }, 'Close'), head = el('h2', {}, 'Time-lapse video');
  const d = dialog(head, el('p', {}, 'Getting the recording…'), el('div', { class: 'end' }, back));
  await rec.flush();
  const meta = await lapse.meta(doc.id).catch(() => null);
  if (!d.open || !head.isConnected) return;
  const flip = toggle('Record time-lapses', recording(), v => { setRecording(v); });
  let tool = null, url = null, file = null;
  const picks = el('div', { class: 'choices' }), bar = el('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Making the video', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, el('i')), film = el('video', { class: 'film', controls: true, playsInline: true, muted: true, loop: true, hidden: true }), still = el('img', { class: 'film', alt: 'The time-lapse', hidden: true }), note = el('p', { role: 'status' }), go = el('button', { class: 'main' });
  const drop = () => { tool?.end(); tool = null; if (url) URL.revokeObjectURL(url); url = file = null; film.removeAttribute('src'); still.removeAttribute('src'); film.hidden = still.hidden = bar.hidden = true; };
  if (!meta?.steps) { dialog(head, el('p', {}, recording() ? 'Nothing is recorded for this drawing yet. ArtApp records by itself while you draw, so make a few strokes and come back.' : 'Recording is switched off, so there is no video of this drawing.'), flip, el('div', { class: 'end' }, back)); return; }
  const P = { kind: 'mp4', shape: 'drawn', size: 'Large', fill: false, ...prefs }, fits = Math.abs(meta.W / meta.H / (doc.w / doc.h) - 1) < 0.01, w = fits ? doc.w : meta.W, h = fits ? doc.h : meta.H, soft = meta.W < w || !!meta.was?.length; let seconds = null, frame = null;
  // Full size is only offered where this device can make a video that big.
  const can = new Map(), key = f => f.W + 'x' + f.H; await Promise.all([...SHAPES.flatMap(([shape]) => [false, true].map(fill => framesFor(w, h, { shape, fill })[0]))].map(async f => { if (f && !can.has(key(f))) { can.set(key(f), null); can.set(key(f), await videoFor(f.W, f.H, 30)); } }));
  if (!d.open || !head.isConnected) return;
  if (!FRAMES[P.kind]) P.kind = 'mp4'; if (!SHAPES.some(s => s[0] === P.shape)) P.shape = 'drawn';
  const set = o => { Object.assign(P, o); Object.assign(prefs, P); keep(); draw(); };
  const row = (label, ...kids) => el('div', { class: 'choice' }, el('span', {}, label), ...kids);
  function draw() {
    const steps = meta.steps - (meta.cut ? meta.skip : 0), whole = Math.min(600, Math.max(4, Math.ceil(steps / 12) + 2)), gif = P.kind === 'gif', times = (gif ? [10, 20, 30] : [15, 30, 60]).filter(s => s !== whole);
    if (!gif || whole <= 30) times.push('all');
    if (!times.includes(seconds)) seconds = times.includes('all') && whole <= 30 ? 'all' : gif ? 20 : 30;
    const frames = framesFor(w, h, P).filter(f => f.name !== 'Full' || can.get(key(f))); frame = frames.find(f => f.name === P.size) || frames[P.size === 'Small' ? frames.length - 1 : 0];
    frame.seconds = seconds === 'all' ? whole : seconds; frame.steps = steps;
    picks.replaceChildren(...[
      row('File', seg([['mp4', 'Video (MP4)'], ['gif', 'GIF']], P.kind, v => set({ kind: v }))),
      row('Length', seg(times.map(t => [t, t === 'all' ? `Every step, ${clock(whole)}` : clock(t)]), seconds, v => { seconds = v; draw(); })),
      row('Shape', seg(SHAPES, P.shape, v => set({ shape: v }))),
      P.shape !== 'drawn' && toggle('Fill the frame', P.fill, v => set({ fill: v })),
      P.shape !== 'drawn' && el('p', { class: 'hint' }, P.fill ? 'The edges of the drawing are cut off to fit.' : 'The whole drawing shows, with paper colour around it.'),
      row('Size', seg(frames.map(f => [f.name, (f.name === 'Full' && P.shape === 'drawn' ? 'Full size, ' : '') + `${f.W} × ${f.H}`]), frame.name, v => set({ size: v }))),
      frame.name === 'Full' && soft && el('p', { class: 'hint' }, 'What was recorded before version 32 is a little softer at this size.'),
      frame.name === 'Full' && can.get(key(frame))?.codec.startsWith('hvc1') && el('p', { class: 'hint' }, 'This size needs a newer kind of video (HEVC), which some PCs cannot play.'),
      gif && el('p', { class: 'hint' }, 'A GIF plays by itself in messages and web pages, but has fewer colours and makes a bigger file than a video.'),
    ].filter(Boolean));
    drop(); go.disabled = steps <= 0; go.textContent = gif ? 'Make the GIF' : 'Make the video'; note.textContent = steps > 0 ? '' : 'Nothing has been drawn since you made a layer secret. Draw a little, then come back.';
  }
  const make = async () => {
    drop(); const t = tool = helper(p => { bar.firstChild.style.width = p * 100 + '%'; bar.setAttribute('aria-valuenow', Math.round(p * 100)); }), f = frame, gif = f.kind === 'gif', { seconds, steps, name: _, ...out } = f;
    go.disabled = true; go.textContent = gif ? 'Making the GIF…' : 'Making the video…'; note.textContent = ''; bar.firstChild.style.width = '0'; bar.hidden = false; d.scrollTop = d.scrollHeight;
    try {
      const { buf, row } = await engine.snap([0, 0, w, h], w / doc.w, w, h, true);
      const b = await t.ask('film', { id: doc.id, seconds, out, paper: `rgb(${engine.paper.color.map(v => Math.round(v * 255)).join()})`, from: meta.cut || 0, final: { w, h, row, buf } }, [buf]);
      if (tool !== t) return;
      drop(); file = new File([b], name + (gif ? '.gif' : '.mp4'), { type: gif ? 'image/gif' : 'video/mp4' }); url = URL.createObjectURL(b);
      if (gif) { still.src = url; still.hidden = false; } else { film.src = url; film.hidden = false; film.play?.().catch(() => {}); }
      note.textContent = `${f.W} × ${f.H}, ${(b.size / 1e6).toFixed(b.size < 1e7 ? 1 : 0)} MB.`; go.disabled = false; go.textContent = 'Save or share';
      const show = () => { if (file && d.open) d.scrollTop = d.scrollHeight; }; show(); (gif ? still : film).addEventListener(gif ? 'load' : 'loadedmetadata', show, { once: true }); // the picture and the Save button
    } catch (e) { if (tool !== t) return; draw(); note.textContent = 'That did not work. ' + e.message; }
  };
  go.onclick = async () => { if (!file) return make(); const f = file; if (await give(f) && file === f) closeDialog(); }; // closing lets go of the finished film; ArtApp keeps no copy
  const older = meta.at - doc.created > 60000;
  dialog(head, el('p', {}, meta.cut ? 'The video starts from when you made a layer secret, because that layer shows in what was recorded before.' : older ? `Recording began on ${new Date(meta.at).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. What was already on the page is there from the start.` : 'The finished picture stays on screen at the end.'), picks, flip,
    el('button', { class: 'quiet', onclick: () => sure() }, `Delete this recording (${Math.max(1, Math.round(meta.bytes / 1e6))} MB)`), film, still, bar, note, el('div', { class: 'end' }, back, go));
  draw(); d.addEventListener('close', drop, { once: true });
  const sure = () => { drop(); dialog(el('h2', {}, 'Delete the recording?'), el('p', {}, 'The drawing stays as it is. A new recording starts from how it looks now.'), el('div', { class: 'end' }, el('button', { onclick: () => again() }, 'Cancel'), el('button', { class: 'main', onclick: async () => { await rec.end(); await lapse.remove(doc.id); if (recording()) rec.begin(engine, doc); closeDialog(); } }, 'Delete'))); };
}
