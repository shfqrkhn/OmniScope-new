/**
 * Digest-versioned public service-worker cache naming (qqz C2).
 *
 * src/public/sw.js declares CACHE_NAME with the __SW_CACHE_DIGEST__
 * placeholder. The release builder stamps a SHA-256 digest (first 16 hex
 * chars) computed over every shell asset the worker precaches, so any shell
 * change yields a new cache name and the previous cache is purged on
 * activate — no hand-bumped version literals to forget. Hygiene recomputes
 * the digest from dist and verifies the stamped worker byte-for-byte.
 */
import crypto from 'node:crypto';

const SW_CACHE_PLACEHOLDER = '__SW_CACHE_DIGEST__';

/** Shell assets precached by src/public/sw.js (must match its literal list). */
export const SW_SHELL_ASSETS = [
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

/** Digest over [relativePath, content] pairs, in the given (list) order. */
export function computeSwDigest(pairs) {
  const hash = crypto.createHash('sha256');
  for (const [rel, content] of pairs) {
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    hash.update(`${rel}\0${buf.byteLength}\0`);
    hash.update(buf);
    hash.update('\n');
  }
  return hash.digest('hex');
}

export function stampSwCacheName(swText, digest) {
  if (!swText.includes(SW_CACHE_PLACEHOLDER)) {
    throw new Error(`Service worker source is missing the ${SW_CACHE_PLACEHOLDER} cache-digest placeholder`);
  }
  return swText.replaceAll(SW_CACHE_PLACEHOLDER, digest);
}

/** Extract the string literals of the SHELL_ASSETS array declared in sw.js. */
export function swShellListFromSource(swText) {
  const m = swText.match(/const SHELL_ASSETS = \[([\s\S]*?)\];/);
  if (!m) throw new Error('SHELL_ASSETS declaration not found in service worker source');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
