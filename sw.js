// Service worker: caches the app so it opens instantly and works offline.
// Bump VERSION whenever app files change so phones pick up the update.
const VERSION = 'leanlog-v2.4.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  'js/app.js', 'js/db.js', 'js/util.js', 'js/calc.js', 'js/charts.js', 'js/config.js', 'js/ai.js', 'js/sync.js', 'js/foods-data.js', 'js/foods-indb.js', 'js/foods-usda.js',
  'js/views/today.js', 'js/views/food.js', 'js/views/train.js', 'js/views/progress.js', 'js/views/photos.js',
  'js/views/settings.js', 'js/views/shared.js', 'js/views/review.js', 'js/views/aimeal.js', 'js/views/recipe.js', 'js/views/suggest.js', 'js/views/share.js', 'js/lock.js', 'js/views/mfp.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google, Open Food Facts: straight to network
  // Network first (so updates show up), fall back to cache when offline.
  // cache: 'no-cache' revalidates with the server instead of trusting the browser's HTTP cache.
  e.respondWith(
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
