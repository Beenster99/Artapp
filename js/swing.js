// Holding the drawing still while iPadOS turns the page.
// iPadOS spins the whole page into its new place over about 0.4 s. The page already has its new shape by then and the drawing
// is already turned back in it, so the drawing is moved against the spin, step for step: on the glass the two cancel out.
// What iPadOS does is taken from WebKit's source (WKWebViewIOS.mm, _beginAnimatedResizeWithUpdates), not measured.
const MS = 400, LEAD = 40, STEPS = 24; // LEAD: how far the spin has got when the first picture of ours is seen
const curve = x => { let lo = 0, hi = 1, t = x; for (let i = 0; i < 24; i++) { t = (lo + hi) / 2; if (1.26 * (1 - t) * (1 - t) * t + 1.74 * (1 - t) * t * t + t * t * t < x) lo = t; else hi = t; } return 3 * (1 - t) * t * t + t * t * t; }; // ease-in-out
export const quarter = by => { const a = Math.atan2(Math.sin(by), Math.cos(by)); return Math.abs(Math.abs(a) - Math.PI / 2) < 0.01 ? a : 0; };
// Where the page is, p of the way through: its turn, its size, and its zoom, which goes from the old page's width to the new one's.
export const spin = (from, to, by, p, zoom) => ({ a: by * (1 - p), w: from.width + (to.width - from.width) * p, h: from.height + (to.height - from.height) * p, k: zoom ? 1 + (from.width / to.width - 1) * (1 - p) : 1 });
export function against(from, to, by, p, zoom) {
  const s = spin(from, to, by, p, zoom);
  return `scale(${1 / s.k}) translate(${s.w / 2}px,${s.h / 2}px) rotate(${-s.a}rad) translate(${-to.width / 2}px,${-to.height / 2}px)`;
}
let on = [];
export const swinging = () => on.some(a => a.playState === 'running');
export function stopSwing() { for (const a of on) a.cancel(); on = []; }
// how: 'zoom' and 'plain' hold the drawing still, for the two ways a page can be turned; 'fade' hides it until the turn is over.
export function hold(parts, from, to, by, how, late = 0) {
  stopSwing();
  if (!by || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const a = quarter(by);
  if (how === 'fade' || !a) { on = parts.map(e => e.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.7 }, { opacity: 1, offset: 1 }], { duration: 640 })); return; }
  const frames = Array.from({ length: STEPS + 1 }, (_, i) => ({ transformOrigin: '0 0', transform: against(from, to, a, curve(i / STEPS), how === 'zoom') }));
  on = parts.map(e => { const m = e.animate(frames, { duration: MS }); m.currentTime = LEAD + late; return m; });
}
