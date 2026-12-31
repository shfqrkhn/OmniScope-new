// qqz C2: the public service worker cache name must be digest-versioned at
// build time. Any shell-asset change produces a new CACHE_NAME, so activate
// purges the previous cache instead of serving stale shell assets under a
// hand-bumped literal. The shared shell list must match sw.js exactly.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildDualOriginRelease } from '../../tools/build-release.mjs';
import { computeSwDigest, SW_SHELL_ASSETS, stampSwCacheName, swShellListFromSource } from '../../tools/sw-cache.mjs';
import { distInventoryFailures } from '../../tools/verify-release-hygiene.mjs';

test('qqz C2: stampSwCacheName replaces the placeholder exactly once and refuses unstamped sources', () => {
  const stamped = stampSwCacheName("const CACHE_NAME = 'omniscope-public-v7-relative-__SW_CACHE_DIGEST__';", 'abc123');
  assert.equal(stamped, "const CACHE_NAME = 'omniscope-public-v7-relative-abc123';");
  assert.throws(() => stampSwCacheName("const CACHE_NAME = 'omniscope-public-v7-relative';", 'abc123'), /placeholder/);
});

test('qqz C2: digest is deterministic and changes with any shell-asset content', () => {
  const a = [
    ['index.html', '<html>a</html>'],
    ['app.mjs', 'one'],
  ];
  const b = [
    ['index.html', '<html>a</html>'],
    ['app.mjs', 'two'],
  ];
  assert.equal(computeSwDigest(a), computeSwDigest(a));
  assert.notEqual(computeSwDigest(a), computeSwDigest(b));
  assert.match(computeSwDigest(a), /^[0-9a-f]{64}$/);
});

test('convergence D3: SW precache settles per-asset and notifies clients; activate only purges own caches; runtime puts are allowlisted and awaited', () => {
  const swText = readFileSync(new URL('../../src/public/sw.js', import.meta.url), 'utf8');
  assert.match(swText, /Promise\.allSettled/, 'precache must settle per asset, not all-or-nothing addAll');
  assert.match(swText, /sw-precache-incomplete/, 'precache failures must notify clients');
  assert.match(swText, /k\.startsWith\('omniscope-public-'\)/, 'activate must only delete own-prefix caches');
  assert.match(swText, /SHELL_ASSET_SET\.has\(relPath\)/, 'runtime cache puts must be allowlisted to shell assets');
  assert.match(swText, /event\.waitUntil\(caches\.open\(CACHE_NAME\)/, 'runtime puts must be awaited via waitUntil');
  const appText = readFileSync(new URL('../../src/public/app.mjs', import.meta.url), 'utf8');
  assert.match(appText, /sw-precache-incomplete/, 'public app must surface precache-incomplete notices');
});

test('qqz C2: shared shell list matches the SHELL_ASSETS declared in sw.js', () => {
  const swText = readFileSync(new URL('../../src/public/sw.js', import.meta.url), 'utf8');
  assert.deepEqual(swShellListFromSource(swText), SW_SHELL_ASSETS);
});

test('qqz C2: built sw.js carries a digest cache name recomputed from dist shell assets', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-sw-'));
  try {
    buildDualOriginRelease({ distDir });
    const pub = join(distDir, 'public-site');
    const swText = readFileSync(join(pub, 'sw.js'), 'utf8');
    assert.ok(!swText.includes('__SW_CACHE_DIGEST__'), 'placeholder must be stamped out');
    const m = swText.match(/const CACHE_NAME = 'omniscope-public-v7-relative-([0-9a-f]{16})';/);
    assert.ok(m, 'CACHE_NAME must be digest-versioned');
    const pairs = SW_SHELL_ASSETS.filter((rel) => rel !== './').map((rel) => [rel, readFileSync(join(pub, rel))]);
    assert.equal(computeSwDigest(pairs).slice(0, 16), m[1]);
    assert.deepEqual(distInventoryFailures({ distDir }), []);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});
