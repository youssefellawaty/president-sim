// Service worker: makes the app installable and keeps a copy for offline use.
// Network-first so a new version always wins when the phone is online.
const CACHE = 'president-v3';
const SHELL = [
  '/', '/index.html', '/style.css', '/app.js', '/manifest.webmanifest',
  '/vendor/maplibre-gl.js', '/vendor/maplibre-gl.css',
  '/icons/icon-192.png', '/icons/icon-512.png',
  '/data/world.geojson', '/data/egypt-governorates.geojson',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isData = url.pathname.startsWith('/data/') || url.pathname.startsWith('/vendor/') || url.pathname.startsWith('/icons/');
  if (isData) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
    return;
  }
  e.respondWith(
    fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return r;
    }).catch(() => caches.match(e.request)),
  );
});
