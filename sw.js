// Keeps a copy of the app on the device, so it opens without a connection.
// VERSION is written by tools/stamp.mjs whenever any file changes.
const VERSION = '616b204b4f';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'js/main.js', 'js/ui.js', 'js/engine.js', 'js/shaders.js', 'js/wet.js', 'js/wetshaders.js', 'js/textures.js', 'js/brushes.js', 'js/input.js', 'js/store.js', 'js/compose.js', 'js/modes.js', 'js/adjust.js', 'js/liquify.js', 'js/many.js', 'js/swatches.js', 'js/layers.js', 'js/select.js', 'js/edit.js', 'js/desk.js', 'js/guides.js', 'js/shapes.js', 'js/vanish.js', 'js/files.js', 'js/files-worker.js', 'js/cloud.js', 'js/cloudui.js', 'js/config.js', 'js/callback.js', 'callback.html', 'js/tips.js', 'js/mine.js', 'js/smudge.js', 'js/oil.js', 'js/preview.js', 'js/editor.js', 'js/vendor/ag-abr.js', 'js/vendor/ag-psd.js', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const CACHE = 'artapp-' + VERSION;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('artapp-') && n !== CACHE).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
