// Small building blocks for the interface.
export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v; else if (k === 'style') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}
const P = {
  pencil: 'M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19l-4 1zM14.5 6.5l3 3',
  water: 'M12 3.500c3.500 4.300 6 7.300 6 10.700a6 6 0 01-12 0c0-3.400 2.500-6.400 6-10.700zM9 14.500a3 3 0 003 3',
  eraser: 'M8.5 19.5L3.8 14.8a1.6 1.6 0 010-2.3l8.7-8.7a1.6 1.6 0 012.3 0l5.4 5.4a1.6 1.6 0 010 2.3l-8 8H8.5zM8 8.4l7.5 7.5M12 19.5h8',
  picker: 'M13.5 6.5l4 4M11.5 8.5l4 4M17 3.8a2.2 2.2 0 013.2 3.2l-3 3-3.2-3.2 3-3zM12.5 9.5l-7 7L4 20l3.500-1.5 7-7',
  home: 'M4 5h6v6H4zM14 5h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3.500 12.500L12 17l8.500-4.500M3.500 16.500L12 21l8.500-4.500',
  paper: 'M5 3h9l5 5v13H5zM14 3v5h5M8.500 13h.01M12 12h.01M15 14h.01M9.500 16.500h.01M13 17h.01',
  share: 'M12 15V3M8 6.500L12 3l4 3.500M6 11H5v10h14V11h-1',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  more: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 7m-2 0a2 2 0 104 0 2 2 0 10-4 0M9 17m-2 0a2 2 0 104 0 2 2 0 10-4 0',
  clean: 'M3 3l18 18M10.500 6.200A9 9 0 0121 12a14 14 0 01-2.500 3.200M6.500 7.500A14 14 0 003 12s3.500 6 9 6a8.700 8.700 0 004-1',
  eye: 'M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6zM12 12m-2.600 0a2.600 2.600 0 105.200 0 2.600 2.600 0 10-5.200 0',
  shut: 'M4 10s3 4 8 4 8-4 8-4M6 13l-1.500 2.500M12 14v3M18 13l1.500 2.500',
  add: 'M12 5v14M5 12h14', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6',
  merge: 'M12 3v11M7.500 10l4.500 4.500 4.500-4.500M4 20h16', bin: 'M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13', wipe: 'M5 5h14v14H5zM9 9l6 6M15 9l-6 6',
  name: 'M4 20h16M6 16l1-4 8-8 3 3-8 8-4 1z',
  select: 'M4 8V5.500A1.500 1.500 0 015.500 4H8M11 4h2M16 4h2.500A1.500 1.500 0 0120 5.500V8M20 11v2M20 16v2.500a1.500 1.500 0 01-1.500 1.500H16M13 20h-2M8 20H5.500A1.500 1.500 0 014 18.500V16M4 13v-2',
  fill: 'M10 3l9 9-7.500 7.500a1.500 1.500 0 01-2 0L4 14a1.500 1.500 0 010-2l7.500-7.500M4 13h14M20.500 16c1 1.600 1.500 2.500 1.500 3.200a1.500 1.500 0 01-3 0c0-.700.500-1.600 1.500-3.200z',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3', group: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  oil: 'M3 21c.300-2.600 1-4.600 3-5.200 1.800-.500 3.500 1.200 3 3-.500 1.900-3 2.200-6 2.200zM8.300 15.200l3-4.200 2.600 2.300-3.900 3.400M11.300 11l6.200-7.300c1.200-1.400 3.500.600 2.300 2l-5.900 7.600',
  smudge: 'M9.500 13V5.200a1.700 1.700 0 013.400 0V11l4.300 1.100a2.300 2.300 0 011.700 2.600l-.600 3.300a4 4 0 01-3.900 3.200h-2.200a4 4 0 01-3.200-1.600L5.300 15a1.600 1.600 0 012.400-2.100l1.800 1.600M2.500 5.500c1.200-1.300 2.300 1.300 3.500 0M16.500 5.500c1.500-1.500 3 1.500 5 0', shutl: 'M14 7l-5 5 5 5',
  bright: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400', hue: 'M9 4.500a5 5 0 100 10 5 5 0 000-10zM15 4.500a5 5 0 110 10 5 5 0 010-10zM12 9.500a5 5 0 100 10 5 5 0 000-10z', balance: 'M12 4v16M7 20h10M4.500 7h15M4.500 7L2 13.500h5zM19.500 7L17 13.500h5z', bend: 'M4 5c5 0 3 7 8 7s3-7 8-7M4 12c5 0 3 7 8 7s3-7 8-7',
  mask: 'M4 5h16v14H4zM12 12m-4 0a4 4 0 108 0 4 4 0 10-8 0', clip: 'M7 4v9a3 3 0 003 3h9M15 12l4 4-4 4', invert: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 3v18M15 5v14M18 7.500v9', close: 'M6 6l12 12M18 6L6 18',
  flipx: 'M12 3v18M9 7l-6 10h6zM15 7l6 10h-6z', flipy: 'M3 12h18M7 9l10-6v6zM7 15l10 6v-6z', grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01', open: 'M7 10l5 5 5-5', shutg: 'M10 7l5 5-5 5', picture: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9h.01',
  vector: 'M12 3l5 9-3.200 7h-3.600L7 12zM12 3v8.500M12 14m-1.500 0a1.500 1.500 0 103 0 1.500 1.500 0 10-3 0M8 21.500h8', trim: 'M6 18m-2.500 0a2.500 2.500 0 105 0 2.500 2.500 0 10-5 0M18 18m-2.500 0a2.500 2.500 0 105 0 2.500 2.500 0 10-5 0M7.500 16L17 3.500M16.500 16L7 3.500',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4',
  guides: 'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l2.500 2.500M13 6l2 2',
  cloud: 'M7 18a4 4 0 01-.500-8A6 6 0 0118 9.500a4.300 4.300 0 01-.500 8.500z', clouddone: 'M7 18a4 4 0 01-.500-8A6 6 0 0118 9.500a4.300 4.300 0 01-.500 8.500zM9 13.500l2 2 4-4', cloudoff: 'M7 18a4 4 0 01-.500-8A6 6 0 0118 9.500a4.300 4.300 0 01-.500 8.500zM12 10v3M12 15.500h.01',
};
export function icon(n) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', P[n]); s.append(p); return s; }
export const ib = (id, name, label, onclick) => el('button', { id, title: label, 'aria-label': label, onclick }, icon(name));

let toastT;
export function toast(text, { action, run, keep } = {}) {
  clearTimeout(toastT);
  $('toast').replaceChildren(el('span', {}, text), ...(action ? [el('button', { onclick: () => { $('toast').hidden = true; run(); } }, action)] : []));
  $('toast').hidden = false;
  if (!keep) toastT = setTimeout(() => { $('toast').hidden = true; }, action ? 7000 : 2200);
}
export const hideToast = () => { $('toast').hidden = true; };
export function dialog(...kids) {
  const d = $('dlg');
  d.replaceChildren(...kids.flat().filter(Boolean));
  d.onclick = e => { if (e.target === d) d.close(); };
  if (!d.open) d.showModal();
  return d;
}
export const closeDialog = () => $('dlg').open && $('dlg').close();

export function range(label, value, min, max, show, oninput, onchange) {
  const out = el('output', {}, show(value));
  return el('label', { class: 'row' }, el('span', {}, label), el('input', { type: 'range', min, max, step: 'any', value, oninput: e => { const v = +e.target.value; out.textContent = show(v); oninput(v); }, onchange: e => onchange?.(+e.target.value) }), out);
}
export const toggle = (label, on, change) => el('label', { class: 'row' }, el('span', {}, label), el('input', { type: 'checkbox', role: 'switch', checked: on, onchange: e => change(e.target.checked) }));
export function seg(items, value, change) {
  const box = el('div', { class: 'seg' });
  const draw = v => box.replaceChildren(...items.map(([k, t]) => el('button', { type: 'button', 'aria-pressed': String(k === v), onclick: () => { draw(k); change(k); } }, t)));
  draw(value);
  return box;
}

// Vertical slider for the toolbar. curve: how values spread along it.
export function vslider(label, { get, set, min, max, curve = 1, show }) {
  const knob = el('b'), tip = el('u'), num = el('em'), box = el('div', { class: 'vs', tabindex: 0, role: 'slider', 'aria-label': label, title: label }, el('small', {}, label), el('i'), knob, num, tip);
  const pos = v => Math.pow((v - min()) / (max() - min()), 1 / curve), val = t => min() + (max() - min()) * Math.pow(Math.min(1, Math.max(0, t)), curve);
  const draw = () => { const v = get(), t = pos(v); knob.style.top = `calc(27px + ${1 - t} * (100% - 53px))`; tip.style.top = `calc(14px + ${1 - t} * (100% - 53px))`; num.textContent = show(v); tip.textContent = `${label} ${show(v)}`; box.setAttribute('aria-valuenow', Math.round(v * 100) / 100); box.setAttribute('aria-valuetext', show(v)); };
  const at = e => { const r = box.getBoundingClientRect(); set(val(1 - (e.clientY - r.top - 27) / (r.height - 53))); draw(); };
  box.addEventListener('pointerdown', e => { e.preventDefault(); box.setPointerCapture(e.pointerId); box.classList.add('go'); at(e); });
  box.addEventListener('pointermove', e => { if (box.classList.contains('go')) at(e); });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => box.classList.remove('go'));
  box.addEventListener('keydown', e => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); set(val(pos(get()) + d * 0.03)); draw(); } });
  box.draw = draw;
  return box;
}

/* ---------- colour ---------- */
export const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(' ')})`;
export const hex = c => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
export const unhex = s => { s = s.trim().replace(/^#/, ''); if (/^[\da-f]{3}$/i.test(s)) s = [...s].map(c => c + c).join(''); return /^[\da-f]{6}$/i.test(s) ? [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) / 255) : null; };
export const fromHsv = (h, s, v) => [5, 3, 1].map(n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); });
export const toHsv = ([r, g, b]) => { const v = Math.max(r, g, b), c = v - Math.min(r, g, b); const h = !c ? 0 : v === r ? ((g - b) / c + 6) % 6 : v === g ? (b - r) / c + 2 : (r - g) / c + 4; return [h / 6, v ? c / v : 0, v]; };

export function wheel(color, change) { // hue ring around a square of tints and shades
  const S = 520, R = 258, IN = 210, Q = 142, c = el('canvas', { id: 'wheel', width: S, height: S, 'aria-label': 'Colour wheel' }), g = c.getContext('2d');
  let hsv = toHsv(color), part = null;
  const ring = g.createConicGradient(-Math.PI / 2, S / 2, S / 2);
  for (let i = 0; i <= 12; i++) ring.addColorStop(i / 12, css(fromHsv(i / 12 % 1, 1, 1)));
  const dot = (x, y, col) => { g.beginPath(); g.arc(x, y, 17, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke(); g.lineWidth = 1.5; g.strokeStyle = '#0008'; g.beginPath(); g.arc(x, y, 21, 0, 7); g.stroke(); };
  const draw = () => {
    g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, (R + IN) / 2, 0, 2 * Math.PI); g.lineWidth = R - IN; g.strokeStyle = ring; g.stroke();
    const o = S / 2 - Q, a = g.createLinearGradient(o, 0, o + 2 * Q, 0), b = g.createLinearGradient(0, o, 0, o + 2 * Q);
    a.addColorStop(0, '#fff'); a.addColorStop(1, css(fromHsv(hsv[0], 1, 1))); b.addColorStop(0, '#0000'); b.addColorStop(1, '#000');
    g.fillStyle = a; g.fillRect(o, o, 2 * Q, 2 * Q); g.fillStyle = b; g.fillRect(o, o, 2 * Q, 2 * Q);
    const t = hsv[0] * 2 * Math.PI - Math.PI / 2, m = (R + IN) / 2;
    dot(S / 2 + Math.cos(t) * m, S / 2 + Math.sin(t) * m, css(fromHsv(hsv[0], 1, 1)));
    dot(o + hsv[1] * 2 * Q, o + (1 - hsv[2]) * 2 * Q, css(fromHsv(...hsv)));
  };
  const at = e => {
    const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * S - S / 2, y = (e.clientY - r.top) / r.height * S - S / 2;
    if (!part) part = Math.hypot(x, y) > (IN + Q * 1.1) / 2 && !(Math.abs(x) < Q + 8 && Math.abs(y) < Q + 8) ? 'ring' : 'square';
    if (part === 'ring') hsv[0] = ((Math.atan2(y, x) + Math.PI / 2) / (2 * Math.PI) + 1) % 1;
    else { hsv[1] = Math.min(1, Math.max(0, (x + Q) / (2 * Q))); hsv[2] = Math.min(1, Math.max(0, 1 - (y + Q) / (2 * Q))); }
    draw(); change(fromHsv(...hsv), false);
  };
  c.addEventListener('pointerdown', e => { e.preventDefault(); c.setPointerCapture(e.pointerId); part = null; at(e); });
  c.addEventListener('pointermove', e => { if (part) at(e); });
  c.addEventListener('pointerup', () => { if (part) { part = null; change(fromHsv(...hsv), true); } });
  c.addEventListener('pointercancel', () => { part = null; });
  c.show = col => { const n = toHsv(col); if (!n[1]) n[0] = hsv[0]; hsv = n; draw(); };
  draw();
  return c;
}
