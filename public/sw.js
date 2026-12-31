// Keeps a copy of the site so it opens with no connection.
// Always prefers the live version, so updates show up on the next visit.
const CACHE = 'pfeffer-3';
const FILES = [
  '/', '/lora.woff2', '/lora-bold.woff2', '/hand.woff2', '/wood.webp', '/manifest.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !FILES.includes(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const live = fetch(e.request).then(async (r) => {
      if (r.ok) await cache.put(url.pathname, r.clone());
      return r;
    });
    const stored = await cache.match(url.pathname);
    if (!stored) return live;
    // On a bad signal, stop waiting after three seconds.
    const slow = new Promise((r) => setTimeout(r, 3000, stored));
    return Promise.race([live.then((r) => (r.ok ? r : stored), () => stored), slow]);
  })());
});
