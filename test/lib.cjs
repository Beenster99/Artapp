// Shared helpers: starts a server and a browser with a software graphics chip, and draws with a pretend pen.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/node22/lib/node_modules/playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const here = path.join(__dirname, '..'), types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
exports.serve = (root = here) => new Promise(r => { const s = http.createServer((q, a) => { let f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (f.endsWith('/')) f += 'index.html'; fs.readFile(f, (e, d) => { a.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'text/plain', 'cache-control': 'no-store' }); a.end(d); }); }).listen(0, () => r(s)); });
const args = ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--use-angle=vulkan', '--enable-features=Vulkan', '--use-vulkan=swiftshader'];
exports.browser = dir => chromium.launchPersistentContext(dir, { args, viewport: { width: 1366, height: 1024 }, deviceScaleFactor: 1, hasTouch: true });
// Most parts test the touch layout, which is the iPad's. layout: 'desk' tests the PC's.
exports.page = async (ctx, url, layout = 'touch') => { const p = await ctx.newPage(); await p.addInitScript(l => { try { const k = 'artapp-settings', s = JSON.parse(localStorage.getItem(k)) || {}; s.layout = l; if (!localStorage.getItem(k)) Object.assign(s, { pencil: 'hb', onePencil: true }); /* most parts were written for the HB */ localStorage.setItem(k, JSON.stringify(s)); } catch {} }, layout); p.errors = []; p.on('pageerror', e => p.errors.push(e.stack || e.message)); p.on('console', m => { if (m.type() === 'error') { p.errors.push(m.text()); if (process.env.DEBUG) console.log('  !', m.text().slice(0, 160)); } }); await p.goto(url + '#test'); return p; };
// pts: [x, y, pressure, altitude] in picture coordinates
exports.pen = (p, pts, o = {}) => p.evaluate(async ({ pts, o }) => {
  const { app } = window.artapp, c = document.getElementById('c'), type = o.type || 'pen';
  const ev = (n, q, i) => { const [x, y] = app.view.toScreen(q[0], q[1]); const e = new PointerEvent(n, { pointerId: o.id || 5, pointerType: type, clientX: x / app.dpr, clientY: y / app.dpr, pressure: q[2] ?? .4, button: n === 'pointermove' ? -1 : 0, buttons: n === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true, altitudeAngle: q[3] ?? 1.05, azimuthAngle: q[4] ?? .7 }); Object.defineProperty(e, 'timeStamp', { value: 1000 + i * 4 }); c.dispatchEvent(e); };
  ev('pointerdown', pts[0], 0);
  for (let i = 1; i < pts.length; i++) { ev('pointermove', pts[i], i); if (o.slow && i % o.slow === 0) await new Promise(requestAnimationFrame); }
  if (!o.keep) ev('pointerup', pts[pts.length - 1], pts.length);
}, { pts, o });
exports.png = async (p, file, a = {}) => {
  const b64 = await p.evaluate(async a => { const { engine: e, doc: d } = window.artapp, w = a.w || d.w, h = a.h || d.h; const px = await e.pixels(w, h, { origin: a.origin, k: a.k, clear: a.clear }); const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0); const u = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }, a);
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
};
// A fingerprint of the picture, for checking that undo and reopening give back exactly the same thing.
exports.sum = p => p.evaluate(async () => { const { engine: e, doc: d } = window.artapp; const h = await crypto.subtle.digest('SHA-256', await e.pixels(d.w, d.h, { n: 1 })); return [...new Uint8Array(h)].slice(0, 8).map(x => x.toString(16)).join(''); });
exports.line = (x0, y0, x1, y1, p0, p1, alt = 1.05, n = 60, wob = 0) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + Math.sin(t * 14) * wob, p0 + (p1 - p0) * t, alt]; });
