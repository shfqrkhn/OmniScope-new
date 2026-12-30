/**
 * P4 Uniform Static Cache Service Worker (public origin only — never shared with private workspace).
 * Caches only uniform static public assets; rejects HTTP Range and query-string fetches.
 */
const CACHE_NAME = 'omniscope-public-v3-alpha2';
const SHELL_ASSETS = [
  '/index.html',
  '/styles.css',
  '/app.mjs',
  '/pinned-key.mjs',
  '/manifest.webmanifest',
  '/domain/selection.mjs',
  '/schema3/jcs.mjs',
  '/schema3/validate-core.mjs',
  '/schema3/web-verify.mjs',
  '/client/sync-core.mjs',
  '/client/web-sync.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.search || req.headers.has('range')) {
    return;
  }
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
