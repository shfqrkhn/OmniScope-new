// C5/B8: hygiene must assert the actual dist/ inventory against the build
// allow-list (generated edge files included), so an unexpected shipped file
// or a missing expected file fails instead of passing silently.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildDualOriginRelease } from '../../tools/build-release.mjs';
import { computeSwDigest, SW_SHELL_ASSETS, stampSwCacheName } from '../../tools/sw-cache.mjs';
import { distInventoryFailures, isLiveDist } from '../../tools/verify-release-hygiene.mjs';

test('C5: freshly built fixture dist matches the allow-list inventory exactly', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  try {
    buildDualOriginRelease({ distDir });
    assert.deepEqual(distInventoryFailures({ distDir, live: false }), []);
    assert.equal(isLiveDist(distDir), false);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('C5: unexpected and missing dist files are reported', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  try {
    buildDualOriginRelease({ distDir });
    writeFileSync(join(distDir, 'public-site', 'evil.mjs'), 'x');
    unlinkSync(join(distDir, 'private-site', 'app.mjs'));
    const failures = distInventoryFailures({ distDir, live: false });
    assert.ok(
      failures.some((f) => f.includes('evil.mjs') && f.includes('unexpected')),
      failures.join('\n'),
    );
    assert.ok(
      failures.some((f) => f.includes('private-site/app.mjs') && f.includes('missing')),
      failures.join('\n'),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('C5: live-mode inventory reads the data root public tree and live detection follows the pinned key', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  const dataRoot = mkdtempSync(join(tmpdir(), 'omniscope-data-'));
  try {
    buildDualOriginRelease({ distDir });
    cpSync(new URL('../../src/public/public', import.meta.url), join(dataRoot, 'public'), { recursive: true });
    const pinnedPath = join(distDir, 'public-site', 'pinned-key.mjs');
    const pinned = readFileSync(pinnedPath, 'utf8').replace("CLOCK_MODE = 'fixture'", "CLOCK_MODE = 'system'");
    writeFileSync(pinnedPath, pinned, 'utf8');
    // A real live build stamps sw.js AFTER copying the live pinned key
    // (qqz C2: pinned-key.mjs is a precached shell asset), so restamp here
    // to keep the simulation faithful.
    const swSrc = readFileSync(new URL('../../src/public/sw.js', import.meta.url), 'utf8');
    const swPairs = SW_SHELL_ASSETS.filter((r) => r !== './').map((r) => [
      r,
      readFileSync(join(distDir, 'public-site', r)),
    ]);
    writeFileSync(
      join(distDir, 'public-site', 'sw.js'),
      stampSwCacheName(swSrc, computeSwDigest(swPairs).slice(0, 16)),
      'utf8',
    );
    assert.equal(isLiveDist(distDir), true);
    assert.deepEqual(distInventoryFailures({ distDir, live: true, dataRoot }), []);
    writeFileSync(join(dataRoot, 'public', 'extra.json'), '{}');
    const failures = distInventoryFailures({ distDir, live: true, dataRoot });
    assert.ok(
      failures.some((f) => f.includes('extra.json')),
      failures.join('\n'),
    );
    assert.equal(existsSync(join(distDir, 'public-site', 'public', 'extra.json')), false);
    // P2-7: planted file under public/ in BOTH data root and dist (so the
    // set comparison alone passes) must fail the allow-list pattern check.
    writeFileSync(join(distDir, 'public-site', 'public', 'evil.json'), '{}');
    writeFileSync(join(dataRoot, 'public', 'evil.json'), '{}');
    const patterned = distInventoryFailures({ distDir, live: true, dataRoot });
    assert.ok(
      patterned.some((f) => f.includes('evil.json')),
      patterned.join('\n'),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('P2-7r: tampered dist index.html (built transform) fails drift check on both sites', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  try {
    buildDualOriginRelease({ distDir });
    assert.deepEqual(distInventoryFailures({ distDir, live: false }), []);
    writeFileSync(join(distDir, 'public-site', 'index.html'), '<html>tampered</html>');
    writeFileSync(join(distDir, 'private-site', 'index.html'), '<html>tampered</html>');
    const failures = distInventoryFailures({ distDir, live: false });
    assert.ok(
      failures.some((f) => f.includes('public-site/index.html') && f.includes('drift')),
      failures.join('\n'),
    );
    assert.ok(
      failures.some((f) => f.includes('private-site/index.html') && f.includes('drift')),
      failures.join('\n'),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test('P2-7r: dist copy whose source vanished is reported as stale copy', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  const emptyRoot = mkdtempSync(join(tmpdir(), 'omniscope-root-'));
  try {
    buildDualOriginRelease({ distDir });
    const failures = distInventoryFailures({ distDir, live: false, rootDir: emptyRoot });
    assert.ok(
      failures.some((f) => f.includes('stale copy')),
      failures.join('\n'),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
    rmSync(emptyRoot, { recursive: true, force: true });
  }
});

test('P2-7: tampered dist copy of a ledgered source fails inventory drift check', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-dist-'));
  try {
    buildDualOriginRelease({ distDir });
    assert.deepEqual(distInventoryFailures({ distDir, live: false }), []);
    writeFileSync(join(distDir, 'public-site', 'domain', 'selection.mjs'), '// tampered copy\n');
    const failures = distInventoryFailures({ distDir, live: false });
    assert.ok(
      failures.some((f) => f.includes('selection.mjs') && f.includes('drift')),
      failures.join('\n'),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});
