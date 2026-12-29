// For the PC: the list of shortcuts, the right-click menu, the pen check, and pictures through the clipboard or dropped on the window.
import { $, el, dialog, closeDialog, range } from './ui.js';

export const KEYS = [
  ['Mouse', [['Scroll', 'zoom at the pointer'], ['Space + drag', 'move the paper (or middle button)'], ['R + drag', 'turn the paper (or Shift + scroll)'], ['Shift + drag', 'straight line'], ['Shift + click', 'line on from the last one'], ['Right-click', 'brushes and recent colours'], ['Right button + drag', 'brush size'], ['Alt + click', 'pick a colour'], ['Alt + scroll', 'brush size']]],
  ['Tools', [['B', 'pencils'], ['W', 'watercolour'], ['O', 'oil paint'], ['P', 'vector brushes'], ['K', 'shapes'], ['T', 'text'], ['A', 'pick lines, shapes and text'], ['E', 'eraser'], ['M', 'smudge'], ['G', 'fill'], ['L', 'select'], ['I', 'pick a colour'], ['V', 'move and resize'], ['Shift + L', 'liquify'], ['Hold B, W, O, E or M', 'use it, then go back'], [', and .', 'previous and next brush']]],
  ['Brush', [['[ and ]', 'smaller and bigger'], ['1 to 9, then 0', 'strength, 10% to 100%'], ['S', 'side of the pencil lead'], ['X', 'swap with the last colour'], ['D', 'dry the paint'], ['Hold still', 'at the end of a stroke to tidy a shape'], ['Esc while drawing', 'drop this stroke']]],
  ['Editing', [['Ctrl + Z', 'undo'], ['Ctrl + Y', 'redo'], ['Ctrl + C, X, V', 'copy, cut, paste a picture'], ['Delete', 'clear the layer or selection'], ['Ctrl + S', 'save or share a copy']]],
  ['Selecting', [['Shift + drag', 'add to the selection'], ['Alt + drag', 'take away from it'], ['Ctrl + A', 'select all'], ['Ctrl + D', 'deselect'], ['Ctrl + I', 'invert'], ['Arrow keys', 'nudge what is picked or moving, Shift for 10'], ['Enter or Esc', 'finish or cancel a move']]],
  ['Layers', [['Shift + N', 'new layer'], ['Page Up, Down', 'layer above or below'], ['Ctrl + J', 'copy the layer or selection'], ['Ctrl + G', 'group'], ['Ctrl + E', 'merge down']]],
  ['View', [['Ctrl + 0', 'fit to screen'], ['+ and −', 'zoom'], ['U', 'guides: rulers, symmetry, grids'], ['H', 'guides on or off'], ['F', 'hide or show the tools'], ['F11', 'full screen'], ['?', 'this list']]],
];
export function shortcuts() {
  const d = dialog(el('h2', {}, 'Mouse and keyboard'), el('div', { class: 'keys' }, KEYS.map(([t, list]) => el('section', {}, el('h3', {}, t), el('dl', {}, list.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]).flat())))),
    el('div', { class: 'end' }, el('button', { onclick: penCheck }, 'Check my pen'), el('button', { class: 'main', onclick: closeDialog }, 'Draw')));
  d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true });
}

// What the browser says about the pen, in words. seen: {type, low, high, tilt, eraser}
export function verdict(seen) {
  if (!seen.type) return 'Draw in the box with your pen, pressing lightly and then hard, and leaning it over.';
  if (seen.type === 'touch') return 'That was a finger. Try the pen.';
  if (seen.type === 'mouse') return 'This came through as a mouse, so there is no pressure or tilt. If it was a pen, open the tablet maker’s settings, change Use Windows Ink (it usually needs to be on), then restart the browser.';
  const press = seen.high - seen.low > 0.08, bits = [press ? 'Pressure works.' : 'No change in pressure yet. Press lightly, then hard. If it stays the same, change Use Windows Ink in the tablet maker’s settings.', seen.tilt > 8 ? 'Tilt works.' : 'No tilt seen. Lean the pen over; if nothing changes, this pen has none, and S shades with the side of the pencil instead.'];
  if (seen.eraser) bits.push('The eraser end works.');
  return bits.join(' ');
}
export function penCheck() {
  const seen = { type: null, low: 1, high: 0, tilt: 0, eraser: false }, cv = el('canvas', { width: 760, height: 300, class: 'pencheck', 'aria-label': 'Try your pen here' }), g = cv.getContext('2d'), now = el('p', { class: 'nums' }, ' '), says = el('p', {}, verdict(seen));
  let last = null;
  const on = e => {
    const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 760, y = (e.clientY - r.top) / r.height * 300, down = e.buttons > 0, tilt = Math.round(e.altitudeAngle !== undefined && e.altitudeAngle !== Math.PI / 2 ? 90 - e.altitudeAngle * 180 / Math.PI : Math.max(Math.abs(e.tiltX || 0), Math.abs(e.tiltY || 0)));
    if (!down) { last = null; return; }
    if (seen.type !== e.pointerType) Object.assign(seen, { type: e.pointerType, low: 1, high: 0, tilt: 0 });
    if (e.pressure > 0) { seen.low = Math.min(seen.low, e.pressure); seen.high = Math.max(seen.high, e.pressure); }
    seen.tilt = Math.max(seen.tilt, tilt); seen.eraser ||= !!(e.buttons & 32);
    if (last) { g.lineWidth = 1 + e.pressure * 22; g.lineCap = 'round'; g.strokeStyle = '#26262b'; g.beginPath(); g.moveTo(...last); g.lineTo(x, y); g.stroke(); }
    last = [x, y];
    now.textContent = `${{ pen: 'Pen', mouse: 'Mouse', touch: 'Finger' }[e.pointerType] || e.pointerType} · pressure ${Math.round(e.pressure * 100)}% · tilt ${tilt}°`; says.textContent = verdict(seen);
  };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {} last = null; on(e); });
  cv.addEventListener('pointermove', on); cv.addEventListener('pointerup', () => { last = null; });
  dialog(el('h2', {}, 'Check my pen'), cv, now, says, el('div', { class: 'end' }, el('button', { class: 'main', onclick: closeDialog }, 'Done')));
}

/* ---------- right-click menu ---------- */
let box = null;
export const quickOpen = () => !!box;
export function closeQuick() { box?.remove(); box = null; }
// o: {brushes, brush, choose, size, strength, colors, color, setColor, undo, redo, fit}
export function openQuick(x, y, o) {
  closeQuick();
  const row = el('div', { class: 'chips' }), sliders = el('div'), sws = el('div', { class: 'sws' });
  const draw = () => {
    const b = o.brush();
    row.replaceChildren(...o.brushes().map(k => el('button', { 'aria-pressed': String(k.id === b.id), onclick: () => { o.choose(k.id); draw(); } }, k.name)));
    sliders.replaceChildren(range('Size', Math.pow((b.size - b.min) / (b.max - b.min), 1 / 2.4), 0, 1, t => { const v = b.min + (b.max - b.min) * Math.pow(t, 2.4); return v < 10 ? v.toFixed(1) : String(Math.round(v)); }, t => o.size(b.min + (b.max - b.min) * Math.pow(t, 2.4))), range('Strength', b.opacity, 0.05, 1, v => Math.round(v * 100) + '%', o.strength));
    sws.replaceChildren(...o.colors().map(h => el('button', { 'aria-label': h.startsWith('m:') ? 'Several colours' : 'Colour ' + h, 'aria-pressed': String(h === o.color()), onclick: () => { o.setColor(h); closeQuick(); } }, el('span', { style: { background: o.look(h) } }))));
  };
  draw();
  const act = (t, f) => el('button', { onclick: () => { f(); closeQuick(); } }, t);
  box = el('div', { id: 'quick', class: 'sheet', role: 'dialog', 'aria-label': 'Brushes and colours' }, row, sliders, sws, el('div', { class: 'chips' }, act('Undo', o.undo), act('Redo', o.redo), act('Fit to screen', o.fit)));
  $('ui').append(box);
  const r = box.getBoundingClientRect();
  box.style.left = Math.max(8, Math.min(x + 6, innerWidth - r.width - 8)) + 'px'; box.style.top = Math.max(8, Math.min(y + 6, innerHeight - r.height - 8)) + 'px';
}

/* ---------- clipboard ---------- */
// The picture on the current layer (only the selected part, if something is selected), cut to its edges.
export async function cutOut(engine) {
  const { w, h } = engine, sel = engine.sel?.data, px = await engine.pixels(w, h, { n: 1, only: engine.layer, clear: true });
  let a = w, b = h, c = -1, d = -1;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { if (sel && sel[i] < 255) px[i * 4 + 3] = px[i * 4 + 3] * sel[i] / 255; if (px[i * 4 + 3]) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; } }
  if (c < 0) return null;
  const cv = new OffscreenCanvas(c - a + 1, d - b + 1); cv.getContext('2d').putImageData(new ImageData(px, w, h), -a, -b);
  return cv.convertToBlob({ type: 'image/png' });
}
// Pictures arriving by paste or by dropping a file on the window.
export function arrivals(take) {
  addEventListener('paste', e => { if (e.target.closest?.('input[type=text],input[type=number],textarea')) return; const f = [...(e.clipboardData?.files || [])][0]; if (f) { e.preventDefault(); take(f); } });
  const has = e => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragover', e => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; document.body.classList.add('drop'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  addEventListener('drop', e => { document.body.classList.remove('drop'); if (!has(e)) return; e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) take(f); });
}
