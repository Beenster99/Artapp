// The brush editor, making brushes from artwork, and bringing brushes in from files.
import { el, icon, range, toggle, seg, dialog, closeDialog, toast } from './ui.js';
import { BUILT, GRAIN_NAMES, tip, fromPicture, paintTip, lightOf } from './tips.js';
import * as mine from './mine.js';
import { sample, put } from './preview.js';
import { lean } from './input.js';

const pct = v => Math.round(v * 100) + '%', times = v => (v < 1 ? pct(v) : v.toFixed(1) + '×');
const pick = (label, options, value, change) => { const s = el('select', { 'aria-label': label, onchange: () => change(s.value) }, options.map(([k, t]) => el('option', { value: k, selected: k === value }, t))); return el('label', { class: 'row' }, el('span', {}, label), s); };
const strokes = []; // what is on the try-out pad. It stays while you change settings, so the same marks show each change.
let padFor = null;

// c: {b, engine, color, round, feel, set(k, v), again(), back(), changed, reset(), saveAs(), rename(v), share(), remove(), use(kind), choosePicture(ok), paper(on), openPaper(), more, setMore(v), smooth}
export function editorPanel(c) {
  const { b, engine } = c, oil = b.kind === 'oil', vec = b.kind === 'vector', dry = b.kind !== 'water' && !oil && !vec, inky = b.inky && b.kind !== 'smudge', off = v => v < 0.005 ? 'off' : pct(v), W = 600, H = 230;
  if (padFor !== b.id) { strokes.length = 0; padFor = b.id; }
  const pad = el('canvas', { class: 'pad', width: W, height: H, 'aria-label': 'Try the brush here' }), hint = el('span', { class: 'padhint' }, b.kind === 'smudge' ? 'Smudge here to try it' : oil ? 'Paint here to try it' : 'Draw here to try it'), wipe = el('button', { class: 'soft padclear', hidden: !strokes.length, onclick: () => { strokes.length = 0; wipe.hidden = true; hint.hidden = false; redo(); } }, 'Clear');
  hint.hidden = strokes.length > 0;
  let busy = false, again = false, cur = null;
  const redo = async () => {
    if (busy) { again = true; return; }
    busy = true;
    try { do { again = false; if (engine.dead || !engine.w) return; const px = await sample(engine, b, { W, H, color: c.color(), round: c.round, strokes: strokes.map(s => s.slice()), most: H * 0.85, feel: strokes.length ? c.feel : 0 }); if (pad.isConnected) put(pad, px, W, H); } while (again); } catch (e) { console.warn('pad', e); } finally { busy = false; }
  };
  const at = e => { const r = pad.getBoundingClientRect(), o = lean(e); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H, ...o, t: e.timeStamp }; };
  pad.addEventListener('pointerdown', e => { if (cur || e.button) return; e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch {} cur = { id: e.pointerId, pts: [at(e)] }; strokes.push(cur.pts); if (strokes.length > 12) strokes.shift(); hint.hidden = true; wipe.hidden = false; redo(); });
  pad.addEventListener('pointermove', e => { if (cur?.id !== e.pointerId) return; const all = e.getCoalescedEvents?.() || []; for (const x of all.length ? all : [e]) cur.pts.push(at(x)); if (dry || vec) redo(); });
  for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, e => { if (cur?.id === e.pointerId) { cur = null; redo(); } });
  const set = (k, v) => { c.set(k, v); said.hidden = !c.changed(); redo(); }, R = (label, k, a, z, show = pct) => range(label, b[k], a, z, show, v => set(k, v));
  const said = el('div', { class: 'changed', hidden: !c.changed() }, el('span', {}, 'Changed'), el('button', { class: 'soft', id: 'undoBrush', onclick: c.reset }, b.own ? 'Back to how it was made' : `Back to the original`));
  const name = b.own ? el('input', { type: 'text', value: b.name, maxLength: 60, 'aria-label': 'Brush name', onchange: e => c.rename(e.target.value.trim()), onkeydown: e => { if (e.key === 'Enter') e.target.blur(); } }) : el('h2', {}, b.name);
  setTimeout(redo);

  const picture = ok => c.choosePicture(ok), sel = tip(b.tip), stick = b.tip || b.round < 1;
  const tipKinds = [['round', 'Round'], ...Object.entries(BUILT), ...(b.tip?.startsWith('my-') ? [[b.tip, 'My picture']] : []), ['new', 'From a picture…']];
  const grains = [...Object.entries(GRAIN_NAMES), ...(b.grainMap?.startsWith('my-') ? [[b.grainMap, b.grainName || 'My texture']] : []), ['new', 'From a picture…']];
  const texture = vec ? [el('p', { class: 'hint' }, 'Vector lines have clean edges, so they carry no brush or paper texture. That is what lets them be resized without losing quality.')] : [el('h3', {}, 'Texture'),
    toggle('Brush texture', b.grainOn, v => { set('grainOn', v); c.again(); }),
    b.grainOn && !oil && pick('Pattern', grains, b.grainMap || 'grain', async v => { if (v !== 'new') { set('grainMap', v); return; } c.again(); picture(async im => { const i = await mine.addGrain({ w: im.width, h: im.height, tiles: false, data: lightOf(im) }); b.grainName = 'My picture'; set('grainMap', i); c.again(); }); }),
    b.grainOn && R('Amount', 'grain', 0.05, 1), b.grainOn && R(oil ? 'Bristle size' : 'Grain size', 'grainScale', 0.2, 4),
    dry || oil ? toggle('Feels the paper', b.paperOn !== false, v => { set('paperOn', v); c.again(); }) : toggle('Paper texture', engine.paper.on, v => { c.paper(v); redo(); }),
    (dry || oil) && b.paperOn !== false && !engine.paper.on && el('p', { class: 'hint' }, 'This drawing’s paper is smooth, so there is nothing to feel yet. ', el('button', { class: 'soft', onclick: c.openPaper }, 'Choose paper'))];
  const basics = vec ? [R('Pressure changes size', 'pSize', 0, 1), R('Pointed ends', 'taper', 0, 1, v => v < 0.005 ? 'off' : pct(v)), R('Thins with speed', 'speed', 0, 1, v => v < 0.005 ? 'off' : pct(v)), R('Rough edge', 'jSize', 0, 1, v => v < 0.005 ? 'off' : pct(v)),
    el('h3', {}, 'Nib'), R('Roundness', 'round', 0.05, 1), range('Angle', b.angle, -180, 180, v => Math.round(v) + '°', v => set('angle', v)), el('div', { class: 'row' }, el('span', {}, 'Turns with'), seg([['none', 'Nothing'], ['stroke', 'Stroke'], ['pen', 'Pencil']], b.follow, v => set('follow', v)))]
    : oil ? [!b.clean && R('Paint on the brush', 'opacity', 0.05, 1), !b.clean && R('Mixes with the canvas', 'mix', 0, 1), R('Thickness', 'thick', 0, 1), !b.clean && R('Runs out', 'dry', 0, 1, v => v < 0.005 ? 'never' : pct(v)), !b.clean && toggle('Fresh paint for every stroke', b.reload !== false, v => set('reload', v)),
    R('Pressure changes size', 'pSize', 0, 1), R('Pressure changes strength', 'pFlow', 0, 1),
    el('h3', {}, 'Tip'), R('Square ends', 'shape', 0, 1), R('Tip thickness', 'thin', 0.05, 1), el('div', { class: 'row' }, el('span', {}, 'Turns with'), seg([['none', 'Nothing'], ['stroke', 'Stroke'], ['pen', 'Pencil']], b.follow, v => set('follow', v)))]
    : b.kind === 'water' ? [!b.clean && !b.lift && R('Edge', 'edge', 0, 1, v => v < 0.005 ? 'soft' : pct(v)), !b.clean && !b.lift && R('Granulation', 'gran', 0, 1), R('Softness of the brush', 'soft', 0, 1), R('Pressure changes size', 'press', 0, 1), !!b.shape && R('Tip thickness', 'thin', 0.05, 1), !!b.shape && toggle('Tip turns with the stroke', b.turn, v => set('turn', v))]
    : [!b.tip && R('Soft edge', 'soft', 0, 1), R(b.kind === 'smudge' ? 'Firmness' : inky ? 'Ink on the brush' : 'Paint in each mark', 'flow', 0.02, 1), R('Pressure changes size', 'pSize', 0, 1), R(inky ? 'Light touch is drier' : 'Pressure changes strength', 'pFlow', 0, 1), inky && [R('Runs out', 'dry', 0, 1, v => v < 0.005 ? 'never' : pct(v)), R('Rough edge', 'rough', 0, 1, off), R('Thins with speed', 'speed', 0, 1, off), R('Pointed start', 'taper', 0, 1, off)], !inky && b.kind !== 'eraser' && range('Wider when you lean', b.side, 1, 12, v => v < 1.05 ? 'off' : v.toFixed(1) + '×', v => set('side', v))];
  const more = dry && el('details', { class: 'morebrush', open: c.more, ontoggle: e => c.setMore(e.target.open) }, el('summary', {}, 'More: tip, spacing, scatter'),
    el('h3', {}, 'Tip'), b.tip && paintTip(el('canvas', { class: 'tipview', width: 176, height: 128, 'aria-label': 'The brush tip' }), sel),
    pick('Shape', tipKinds, b.tip || 'round', v => { if (v === 'new') { c.again(); picture(im => tipDialog(im, async ({ tip: t }) => { const i = await mine.addTip(t); c.set('aspect', t.w / t.h); set('tip', i); c.again(); }, { named: false })); return; } const t = tip(v); c.set('aspect', t ? t.w / t.h : 1); set('tip', v === 'round' ? undefined : v); c.again(); }),
    R('Roundness', 'round', 0.05, 1), inky && !b.tip && R('Square ends', 'shape', 0, 1), range('Angle', b.angle, -180, 180, v => Math.round(v) + '°', v => set('angle', v)),
    el('div', { class: 'row' }, el('span', {}, 'Turns with'), seg([['none', 'Nothing'], ['stroke', 'Stroke'], ['pen', 'Pencil']], b.follow, v => set('follow', v))),
    el('h3', {}, 'Marks'), range('Spacing', Math.sqrt(b.gap ?? (inky ? 0.05 : { pencil: 0.125, eraser: 0.07, smudge: 0.06 }[b.kind])), Math.sqrt(0.02), 2, v => pct(v * v), v => set('gap', v * v)),
    b.kind !== 'smudge' && [R('Scatter', 'scatter', 0, 3), range('Marks at a time', b.count, 1, 8, v => String(Math.round(v)), v => set('count', Math.round(v)))],
    el('h3', {}, 'Randomness'), R('Size', 'jSize', 0, 1), R('Angle', 'jAngle', 0, 1), R('Strength', 'jFlow', 0, 1), toggle('Flip some marks', b.jFlip, v => set('jFlip', v)));
  return [el('div', { class: 'edhead' }, el('button', { id: 'edback', class: 'withicon', onclick: c.back }, icon('shutl'), 'Brushes'), !b.own && name), b.own && name, el('div', { class: 'padbox' }, pad, hint, wipe), said,
    ...basics, ...texture, more,
    el('h3', {}, 'Line'), R('Smoothing', 'smoothing', 0, 1),
    b.own && dry && el('div', { class: 'row' }, el('span', {}, 'Use it to'), seg([['pencil', 'Draw'], ['smudge', 'Smudge'], ['eraser', 'Erase']], b.kind, c.use)),
    el('div', { class: 'pairs' }, el('button', { class: 'soft', id: 'saveAs', onclick: c.saveAs }, b.own ? 'Make a copy' : 'Save as a new brush'), b.own && el('button', { class: 'soft', onclick: c.share }, 'Save to a file'), b.own && el('button', { class: 'soft', id: 'dropBrush', onclick: c.remove }, 'Delete')),
    !b.own && el('p', { class: 'hint' }, `Changes are kept in ${b.name}. “Save as a new brush” moves them to a brush of your own and puts ${b.name} back as it was.`)];
}

/* ---------- a brush from a picture ---------- */
export function tipDialog(im, ok, { named = true, name = 'My brush' } = {}) {
  const flat = fromPicture.solid(im); let how = 'dark', swap = false, line = true, t = null;
  const cv = el('canvas', { class: 'tipbig', width: 720, height: 420, 'aria-label': 'What the brush will print' }), bad = el('p', { hidden: true }, 'Nothing here would leave a mark. Try the other choice.'), field = el('input', { type: 'text', value: name, maxLength: 60, 'aria-label': 'Brush name' }), go = el('button', { class: 'main', onclick: () => { closeDialog(); ok({ tip: t, name: field.value.trim() || 'My brush', line }); } }, named ? 'Make the brush' : 'Use this tip');
  const draw = () => { t = fromPicture(im, how, swap); bad.hidden = !!t; go.disabled = !t; if (t) paintTip(cv, t); else cv.getContext('2d').clearRect(0, 0, 720, 420); };
  draw();
  dialog(el('h2', {}, named ? 'New brush from artwork' : 'New tip'), cv, bad,
    !flat && seg([['dark', 'Dark parts paint most'], ['shape', 'Whole shape paints']], how, v => { how = v; draw(); }), toggle('Swap light and dark', swap, v => { swap = v; draw(); }),
    named && [el('h3', {}, 'A stroke leaves'), seg([['line', 'A smooth line'], ['stamps', 'Separate prints']], 'line', v => { line = v === 'line'; }), el('h3', {}, 'Name'), field],
    el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Cancel'), go));
}

/* ---------- brushes from a file ---------- */
export async function importBrushes(file, done) {
  toast('Reading brushes…', { keep: true });
  let r; try { r = await mine.readFile(file); } catch (e) { console.warn(e); toast(e.message || 'That file could not be read', { keep: true }); return; }
  toast(`${r.brushes.length} found`);
  const on = new Set(r.brushes), say = el('p'), go = el('button', { class: 'main' });
  const count = () => { go.disabled = !on.size; go.textContent = on.size === 1 ? 'Add 1 brush' : `Add ${on.size} brushes`; all.textContent = on.size ? 'Choose none' : 'Choose all'; };
  const cells = r.brushes.map(x => { const cv = el('canvas', { width: 120, height: 88 }), b = el('button', { class: 'cell', 'aria-pressed': 'true', title: x.def.name, onclick: () => { if (on.delete(x)) b.setAttribute('aria-pressed', 'false'); else { on.add(x); b.setAttribute('aria-pressed', 'true'); } count(); } }, cv, el('span', {}, x.def.name)); if (x.tip || BUILT[x.def.tip]) paintTip(cv, x.tip || tip(x.def.tip)); else { const g = cv.getContext('2d'), k = 1 - x.def.soft * 0.9, f = g.createRadialGradient(0, 0, 30 * k, 0, 0, 32); f.addColorStop(0, '#f4f2ee'); f.addColorStop(1, '#f4f2ee00'); g.translate(60, 44); g.rotate(x.def.angle * Math.PI / 180); g.scale(1, x.def.round); g.fillStyle = f; g.beginPath(); g.arc(0, 0, 32, 0, 7); g.fill(); } return b; });
  const all = el('button', { onclick: () => { const v = !on.size; on.clear(); if (v) r.brushes.forEach(x => on.add(x)); cells.forEach(b => b.setAttribute('aria-pressed', String(v))); count(); } });
  if (r.notes.length) say.textContent = 'Close to Photoshop, but not identical. ' + r.notes.join('. ') + '.'; else say.hidden = true;
  go.onclick = async () => {
    go.disabled = true; go.textContent = 'Adding…'; const pics = new Map(), added = [];
    const once = async (pic, f) => { if (!pic) return null; if (!pics.has(pic)) pics.set(pic, await f(pic)); return pics.get(pic); }; // brushes that share a texture share one copy of it
    try {
      for (const x of [...r.brushes].reverse()) { if (!on.has(x)) continue; const d = { ...x.def }, t = await once(x.tip, mine.addTip), g = await once(x.grain, mine.addGrain); if (t) { d.tip = t; d.aspect = x.tip.w / x.tip.h; } if (g) d.grainMap = g; added.unshift(await mine.add(d)); }
      closeDialog(); done(added); toast(added.length === 1 ? 'Brush added' : `${added.length} brushes added`);
    } catch (e) { console.warn(e); closeDialog(); done(added); toast(e?.name === 'QuotaExceededError' ? 'This device is out of space for ArtApp.' : 'Not every brush could be added.', { keep: true }); }
  };
  const d = dialog(el('h2', {}, 'Add brushes'), say, el('div', { class: 'cells' }, cells), el('div', { class: 'end' }, r.brushes.length > 1 && all, el('button', { onclick: closeDialog }, 'Cancel'), go));
  d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true }); count();
}
