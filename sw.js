// Auditoria Interna 17025 – Parizotto Engenharia: cache para uso offline.
// Ao publicar uma nova versão, altere o número abaixo.
const CACHE = 'aud17025-v3';
const FILES = ['./', './index.html', './app.js', './req.js', './nit12.js', './manifest.webmanifest', './logo.webp',
  './docx.js', './jszip.min.js',
  './icon-192.png', './icon-512.png', './maskable-512.png', './apple-touch-icon.png', './favicon-64.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && (new URL(e.request.url).origin === location.origin || e.request.url.includes('fonts.g'))) {
        const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
