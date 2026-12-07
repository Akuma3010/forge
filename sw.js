// Service worker : met l'application en cache pour qu'elle s'ouvre sans réseau.
// Augmenter VERSION à chaque mise à jour des fichiers.
const VERSION = 'forge-v1.2.2';
const FILES = [
  './', './index.html', './manifest.webmanifest', './app.css',
  './app.js', './db.js', './store.js', './stats.js', './charts.js',
  './util.js', './seed.js', './icons.js', './foods.js', './nutrition.js', './sync.js', './config.js',
  './apple-touch-icon.png', './icon-192.png', './icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Réponse immédiate depuis le cache, puis mise à jour en arrière-plan
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then(res => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});
