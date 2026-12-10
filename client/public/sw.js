/* Plex Manager: keeps the app itself available offline so copies kept in the browser can play.
   Network first; the cached copy is only used when the server can't be reached. API calls and
   video are never cached here. */
const CACHE = 'ppm-shell-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const page = r.mode === 'navigate';
  if (!page && !u.pathname.startsWith('/assets/')) return;
  const key = page ? '/' : r;
  e.respondWith(
    fetch(r)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(key).then((m) => m || Response.error())),
  );
});
