/**
 * P4 Uniform Static Shell Service Worker (public origin only — never shared with private workspace).
 * Caches ONLY uniform static public shell assets (never /public/* dynamic snapshots so
 * app.mjs explicitly distinguishes live verified refresh vs dated offline state / suspension).
 */
// Digest-stamped at build time (tools/sw-cache.mjs): any shell-asset change
// yields a new cache name so activate() purges the previous cache.
const CACHE_NAME = 'omniscope-public-v7-relative-__SW_CACHE_DIGEST__';
const SHELL_ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.mjs',
  'pinned-key.mjs',
  'manifest.webmanifest',
  'domain/selection.mjs',
  'schema3/jcs.mjs',
  'schema3/validate-core.mjs',
  'schema3/web-verify.mjs',
  'client/sync-core.mjs',
  'client/web-sync.mjs',
  'globe/globe.mjs',
  'globe/countries.json',
  'globe/labels.json',
  'globe/areas.json',
  'globe/cities.json',
  'globe/provinces.json',
  'vendor/maplibre-gl.mjs',
  'vendor/maplibre-gl-worker.mjs',
  'vendor/maplibre-gl.css',
];
const SHELL_ASSET_SET = new Set(SHELL_ASSETS);
const SCOPE_PATH = new URL(self.registration.scope).pathname;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Per-asset precache (qqz V7): one missing asset must not abort the
        // whole install silently. Failures are reported to open clients so
        // the page can warn that offline mode is incomplete.
        const results = await Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset)));
        const failed = SHELL_ASSETS.filter((_, i) => results[i].status === 'rejected');
        if (failed.length > 0) {
          const clients = await self.clients.matchAll({ type: 'window' });
          for (const client of clients) client.postMessage({ type: 'sw-precache-incomplete', failed });
        }
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // Only purge this app's own cache generations (qqz P2-2): never wipe
      // unrelated same-origin caches.
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('omniscope-public-') && k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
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
  // Never serve stale public/* JSON from SW cache; app.mjs manages verified offline state in sync-core.
  const relPath = url.pathname.startsWith(SCOPE_PATH) ? url.pathname.slice(SCOPE_PATH.length) : url.pathname;
  if (relPath.startsWith('public/')) {
    return;
  }
  event.respondWith(
    fetch(req)
      .then((res) => {
        // Runtime caching is allowlisted to the precached shell set (plus
        // the scope root) and awaited via waitUntil (qqz P2-2): arbitrary
        // same-origin 200s must not poison the offline cache.
        if (res.status === 200 && (SHELL_ASSET_SET.has(relPath) || relPath === '')) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)));
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const idx = await caches.match(new URL('index.html', self.location.href).href);
          if (idx) return idx;
        }
        return Response.error();
      }),
  );
});
