/* Service worker: guarda la app en el teléfono para que abra sin conexión.
   Si cambiás index.html, subí el número de versión para forzar la actualización. */
const CACHE = 'money-manager-v10';
const ARCHIVOS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './manrope.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Archivos propios: responde desde la caché y actualiza en segundo plano.
// Las llamadas a la API (script.google.com) no pasan por acá.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const enCache = await cache.match(e.request, { ignoreSearch: true });
    const deRed = fetch(e.request)
      .then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; })
      .catch(() => enCache);
    return enCache || deRed;
  }));
});
