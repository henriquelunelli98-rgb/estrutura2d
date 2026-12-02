/* Estrutura 2D — service worker (app offline).
   Estratégia "rede primeiro": com internet, busca sempre a versão mais nova publicada e guarda uma cópia;
   sem internet, usa a cópia guardada. Assim cada atualização no GitHub chega sozinha ao abrir o app online. */
const CACHE = 'estrutura2d-v1';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/style.css',
  './js/core.js', './js/perfis.js', './js/buckling.js', './js/solver.js', './js/calcs.js', './js/render.js',
  './js/examples.js', './js/wizcore.js', './js/app.js', './js/modules.js', './js/pwa.js',
  './icons/icon.svg', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const net = await fetch(req, { cache: 'no-cache' });
      if (net && net.ok) cache.put(req, net.clone());
      return net;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
