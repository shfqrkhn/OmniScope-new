/**
 * P4 Uniform Static Shell Service Worker (public origin only — never shared with private workspace).
 * Caches ONLY uniform static public shell assets (never /public/* dynamic snapshots so
 * app.mjs explicitly distinguishes live verified refresh vs dated offline state / suspension).
 */
const CACHE_NAME = 'omniscope-public-v6-icons';
const SHELL_ASSETS = [
  '/',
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
  '/globe/globe.mjs',
  '/globe/countries.json',
  '/globe/labels.json',
  '/globe/areas.json',
  '/globe/cities.json',
  '/globe/provinces.json',
  '/vendor/maplibre-gl.mjs',
  '/vendor/maplibre-gl-worker.mjs',
  '/vendor/maplibre-gl.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.search || req.headers.has('range')) {
    return;
  }
  // Never serve stale /public/* JSON from SW cache; app.mjs manages verified offline state in sync-core.
  if (url.pathname.startsWith('/public/')) {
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
      .catch(async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const idx = await caches.match('/index.html');
          if (idx) return idx;
        }
        return Response.error();
      }),
  );
});
