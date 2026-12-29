// Time-lapse: keeps a small picture of each change as you draw, and turns them into a film.
// The drawing always comes first. Only the part that changed is copied off the graphics chip, one copy at a time;
// everything slow happens in lapse-worker.js. If anything here fails, recording stops and the drawing carries on.
import { el, dialog, closeDialog, seg, toggle } from './ui.js';
import { lapse } from './store.js';

const LONG = 1920, FPS = 30, STROKE = 1000; // STROKE: how often a long stroke is caught half-way
export const sizeOf = (w, h) => { const k = Math.min(1, LONG / Math.max(w, h)), even = v => Math.max(2, Math.round(v * k / 2) * 2); return { W: even(w), H: even(h) }; };
// The more a drawing has recorded, the further apart the pictures are taken, so a long painting cannot fill the device.
const gapFor = bytes => bytes < 80e6 ? 0 : bytes < 160e6 ? 2000 : bytes < 240e6 ? 6000 : bytes < 400e6 ? 20000 : 60000;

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
    this.e = e; this.id = d.id; this.size = sizeOf(d.w, d.h); this.k = this.size.W / d.w; this.first = true; this.n = 0; this.last = 0; this.meta = null;
    this.shoot(true);
  }
  halt() { clearTimeout(this.timer); this.timer = null; this.e = null; this.busy = null; }
  // Something in the drawing changed.
  note() { if (!this.e) return; this.n++; this.due(); }
  due() { if (this.busy || this.timer || !this.e) return; this.timer = setTimeout(() => this.shoot(), Math.max(0, this.last + gapFor(this.meta?.bytes || 0) - performance.now())); }
  // Called on each screen update during a stroke, so that long strokes grow in the film instead of appearing all at once.
  tick(now, slow) { if (!this.e || this.busy || this.timer || slow || now - this.last < Math.max(STROKE, gapFor(this.meta?.bytes || 0))) return; this.n++; this.shoot(); }
  shoot(whole = false) {
    clearTimeout(this.timer); this.timer = null;
    const e = this.e;
    if (!e || this.busy || e.dead || e.moving || e.sketching) return;
    const live = () => { for (const t of e.live?.tiles || []) e.seen.add(t); }; live();
    const first = this.first, { W, H } = this.size, box = whole || first || e.seenAll ? [0, 0, W, H] : this.area(e.seen), n = Math.min(3, Math.max(1, this.n));
    this.first = false; this.n = 0; this.last = performance.now(); e.seen.clear(); live(); e.seenAll = false; // a stroke in progress is taken again when it is finished
    if (!box) return;
    const job = this.busy = (async () => {
      const { buf, row } = await e.snap(box, this.k, W, H);
      if (this.e !== e) return;
      this.tool ||= helper();
      const meta = await this.tool.ask(first ? 'start' : 'frame', first ? { id: this.id, W, H, row, buf, at: Date.now() } : { box, row, buf, n }, [buf]);
      if (this.busy === job) this.meta = meta;
    })().catch(err => { if (this.busy !== job || e.dead) return; console.warn('time-lapse', err); this.halt(); this.onfail(err); }).finally(() => { if (this.busy === job) { this.busy = null; this.last = performance.now(); if (this.n) this.due(); } });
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
export async function lapseDialog({ rec, engine, doc, recording, setRecording, give, name, again }) {
  const back = el('button', { onclick: closeDialog }, 'Close'), head = el('h2', {}, 'Time-lapse video');
  const d = dialog(head, el('p', {}, 'Getting the recording…'), el('div', { class: 'end' }, back));
  await rec.flush();
  const meta = await lapse.meta(doc.id).catch(() => null);
  if (!d.open || !head.isConnected) return;
  const flip = toggle('Record time-lapses', recording(), v => { setRecording(v); });
  if (!meta?.steps) { dialog(head, el('p', {}, recording() ? 'Nothing is recorded for this drawing yet. ArtApp records by itself while you draw, so make a few strokes and come back.' : 'Recording is switched off, so there is no video of this drawing.'), flip, el('div', { class: 'end' }, back)); return; }
  const whole = Math.min(600, Math.max(4, Math.ceil(meta.steps / 12) + 2)); let seconds = whole <= 30 ? 'all' : 30, tool = null, url = null, file = null;
  const picks = el('div'), bar = el('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Making the video', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, el('i')), film = el('video', { class: 'film', controls: true, playsInline: true, muted: true, loop: true, hidden: true }), note = el('p', { role: 'status' }), go = el('button', { class: 'main' });
  const drop = () => { tool?.end(); tool = null; if (url) URL.revokeObjectURL(url); url = file = null; film.removeAttribute('src'); film.hidden = bar.hidden = true; };
  const idle = () => { drop(); go.disabled = false; go.textContent = 'Make the video'; note.textContent = ''; };
  const make = async () => {
    drop(); const t = tool = helper(p => { bar.firstChild.style.width = p * 100 + '%'; bar.setAttribute('aria-valuenow', Math.round(p * 100)); });
    go.disabled = true; go.textContent = 'Making the video…'; note.textContent = ''; bar.firstChild.style.width = '0'; bar.hidden = false;
    try {
      const { W: w, H: h } = meta, { buf, row } = await engine.snap([0, 0, w, h], w / doc.w, w, h, true);
      const b = await t.ask('film', { id: doc.id, seconds: seconds === 'all' ? whole : seconds, fps: FPS, final: { w, h, row, buf } }, [buf]);
      if (tool !== t) return;
      drop(); file = new File([b], name + '.mp4', { type: 'video/mp4' }); url = URL.createObjectURL(b); film.src = url; film.hidden = false; film.play?.().catch(() => {});
      note.textContent = `${w} × ${h}, ${(b.size / 1e6).toFixed(b.size < 1e7 ? 1 : 0)} MB.`; go.disabled = false; go.textContent = 'Save or share';
    } catch (e) { if (tool !== t) return; idle(); note.textContent = 'That did not work. ' + e.message; }
  };
  go.onclick = () => file ? give(file) : make();
  const sizes = [[15, '15 s'], [30, '30 s'], [60, '1 min'], ['all', `Every step, ${clock(whole)}`]].filter(([s]) => s === 'all' || s !== whole);
  picks.append(seg(sizes, seconds, v => { seconds = v; idle(); }));
  const late = meta.at - doc.created > 60000;
  dialog(head, el('p', {}, late ? `Recording began on ${new Date(meta.at).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. What was already on the page is there from the start.` : 'How long should it be? The finished picture stays on screen at the end.'), picks, film, bar, note, flip,
    el('button', { class: 'quiet', onclick: () => sure() }, `Delete this recording (${Math.max(1, Math.round(meta.bytes / 1e6))} MB)`), el('div', { class: 'end' }, back, go));
  idle(); d.addEventListener('close', drop, { once: true });
  const sure = () => { drop(); dialog(el('h2', {}, 'Delete the recording?'), el('p', {}, 'The drawing stays as it is. A new recording starts from how it looks now.'), el('div', { class: 'end' }, el('button', { onclick: again }, 'Cancel'), el('button', { class: 'main', onclick: async () => { await rec.end(); await lapse.remove(doc.id); if (recording()) rec.begin(engine, doc); closeDialog(); } }, 'Delete'))); };
}
