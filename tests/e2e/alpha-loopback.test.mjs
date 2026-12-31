import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  auditPrivateDocumentHtml,
  buildPrivateWorkspaceHeaders,
  compareOutboundTraffic,
} from '../../src/privacy/isolation-policy.mjs';
import { lockDownPrivateNetwork } from '../../src/private/runtime-lockdown.mjs';
import { FIXTURE_CLOCK_ISO, PINNED_KEYS } from '../../src/public/pinned-key.mjs';
import { parseStrictJson } from '../../src/schema3/jcs.mjs';
import { sha256HexWeb, verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

test('Loopback dual-origin: Public origin verifies signed fixture, blocks query/Range, and emits uniform traffic', async () => {
  const servers = createAlphaServers({ publicPort: 0, privatePort: 0 });
  const { publicOrigin } = await servers.start();
  try {
    // 1. All public shell modules load 200 OK
    const shellPaths = [
      '/index.html',
      '/styles.css',
      '/app.mjs',
      '/sw.js',
      '/pinned-key.mjs',
      '/manifest.webmanifest',
      '/domain/selection.mjs',
      '/schema3/jcs.mjs',
      '/schema3/validate-core.mjs',
      '/schema3/web-verify.mjs',
      '/client/sync-core.mjs',
      '/client/web-sync.mjs',
    ];
    let totalShellBytes = 0;
    for (const p of shellPaths) {
      const res = await fetch(`${publicOrigin}${p}`);
      assert.equal(res.status, 200, `Expected 200 for public ${p}`);
      assert.equal(res.headers.get('accept-ranges'), 'none');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      totalShellBytes += (await res.arrayBuffer()).byteLength;
    }
    // 300 KiB is an optimization-phase target (constitution rule 4): reported, not blocking.
    if (totalShellBytes >= 300 * 1024) console.warn(`Shell bytes ${totalShellBytes} exceed the 300 KiB target`);

    // The globe is loaded after the list and budgeted separately (see the hygiene gate).
    for (const p of [
      '/globe/globe.mjs',
      '/globe/countries.json',
      '/globe/labels.json',
      '/vendor/maplibre-gl.mjs',
      '/vendor/maplibre-gl-worker.mjs',
      '/vendor/maplibre-gl.css',
    ]) {
      const res = await fetch(`${publicOrigin}${p}`);
      assert.equal(res.status, 200, `Expected 200 for public ${p}`);
    }

    // 2. End-to-end Web Crypto Ed25519 + SHA-256 verification over HTTP
    const fetchBriefing = async () => {
      const trace = [];
      const getText = async (path) => {
        trace.push({ method: 'GET', path, headers: {} });
        const r = await fetch(`${publicOrigin}${path}`);
        assert.equal(r.status, 200, `Expected 200 for ${path}`);
        return r.text();
      };
      const authRaw = await getText('/public/authority.json');
      const auth = await verifyAuthorityWebCrypto(authRaw, PINNED_KEYS, FIXTURE_CLOCK_ISO);
      assert.equal(auth.ok, true, auth.error);

      const manRaw = await getText('/public/current.json');
      assert.equal(await sha256HexWeb(manRaw), auth.statement.currentManifestSha256);
      const manParsed = parseStrictJson(manRaw, 64_000);
      assert.equal(manParsed.ok, true);

      const bunRaw = await getText(`/public/bundles/${manParsed.value.generation}.json`);
      assert.equal(await sha256HexWeb(bunRaw), manParsed.value.sha256);
      const bunParsed = parseStrictJson(bunRaw, 512_000);
      assert.equal(bunParsed.ok, true);
      return { trace, manifest: manParsed.value, bundle: bunParsed.value };
    };

    const profileA = await fetchBriefing();
    const profileB = await fetchBriefing();
    assert.equal(compareOutboundTraffic(profileA.trace, profileB.trace).ok, true);
    assert.ok(profileA.bundle.reports.length >= 4);
    assert.ok(profileA.bundle.lessons.length >= 3);

    // 3. Public origin rejects query-string & HTTP Range on /public/*
    const qRes = await fetch(`${publicOrigin}/public/current.json?area=CA_QC_MTL`);
    assert.equal(qRes.status, 400);
    const rangeRes = await fetch(`${publicOrigin}/public/current.json`, {
      headers: { Range: 'bytes=0-63' },
    });
    assert.equal(rangeRes.status, 416);
  } finally {
    await servers.close();
  }
});

test('Loopback dual-origin: Private origin enforces network-denied CSP headers, zero HTML violations, and rejects POST', async () => {
  const servers = createAlphaServers({ publicPort: 0, privatePort: 0 });
  const { privateOrigin } = await servers.start();
  try {
    const expectedHeaders = buildPrivateWorkspaceHeaders();
    const privatePaths = [
      '/index.html',
      '/styles.css',
      '/app.mjs',
      '/runtime-lockdown.mjs',
      '/lib/practice.mjs',
      '/lib/lessons.mjs',
      '/lib/crypto-backup.mjs',
      '/lib/storage.mjs',
      '/domain/selection.mjs',
      '/domain/decision-rank.mjs',
      '/domain/exam-quiz.mjs',
      '/domain/concept-checks.mjs',
      '/domain/review-schedule.mjs',
      '/domain/read-aloud.mjs',
      '/domain/text-convert.mjs',
      '/domain/chart-series.mjs',
      '/domain/unit-convert.mjs',
      '/domain/text-codec.mjs',
      '/domain/ear-drills.mjs',
      '/domain/tournament.mjs',
      '/domain/lights-out.mjs',
      '/domain/drawing.mjs',
      '/domain/code-break.mjs',
      '/schema3/jcs.mjs',
      '/schema3/validate-core.mjs',
      '/schema3/web-verify.mjs',
      '/schema3/provenance-web.mjs',
      '/pinned-key.mjs',
    ];

    let privateHtml = '';
    for (const p of privatePaths) {
      const res = await fetch(`${privateOrigin}${p}`);
      assert.equal(res.status, 200, `Expected 200 for private ${p}`);
      for (const [k, v] of Object.entries(expectedHeaders)) {
        assert.equal(res.headers.get(k.toLowerCase()), v, `Header ${k} mismatch on ${p}`);
      }
      if (p === '/index.html') privateHtml = await res.text();
    }

    const audit = auditPrivateDocumentHtml(privateHtml);
    assert.equal(audit.ok, true, `Private HTML violations: ${audit.violations.join(', ')}`);

    const postRes = await fetch(`${privateOrigin}/index.html`, { method: 'POST', body: '{}' });
    assert.equal(postRes.status, 405);
  } finally {
    await servers.close();
  }
});

test('P5 runtime network lockdown neutralizes fetch, XHR, WebSocket, EventSource, and sendBeacon', async () => {
  const fakeWindow = {
    fetch: () => Promise.resolve('leaked'),
    XMLHttpRequest: class {},
    WebSocket: class {},
    EventSource: class {},
    navigator: { sendBeacon: () => true },
  };
  const res = lockDownPrivateNetwork(fakeWindow);
  assert.equal(res.ok, true);
  assert.equal(res.locked.length, 5);

  await assert.rejects(() => fakeWindow.fetch('https://example.com'), /Blocked/);
  assert.throws(() => new fakeWindow.XMLHttpRequest(), /Blocked/);
  assert.throws(() => new fakeWindow.WebSocket('wss://example.com'), /Blocked/);
  assert.throws(() => new fakeWindow.EventSource('https://example.com'), /Blocked/);
  assert.throws(() => fakeWindow.navigator.sendBeacon('https://example.com', 'x'), /Blocked/);
});

test('Browser portability & static accessibility checks across Public and Private shells', () => {
  const browserFiles = [
    'src/public/app.mjs',
    'src/public/sw.js',
    'src/public/pinned-key.mjs',
    'src/private/app.mjs',
    'src/private/runtime-lockdown.mjs',
    'src/private/practice.mjs',
    'src/private/lessons.mjs',
    'src/private/crypto-backup.mjs',
    'src/client/storage.mjs',
    'src/client/sync-core.mjs',
    'src/client/web-sync.mjs',
    'src/domain/selection.mjs',
    'src/schema3/jcs.mjs',
    'src/schema3/validate-core.mjs',
    'src/schema3/web-verify.mjs',
  ];
  for (const rel of browserFiles) {
    const src = readFileSync(resolve(ROOT, rel), 'utf8');
    assert.equal(/\bfrom\s+['"]node:/.test(src), false, `Forbidden node: import in ${rel}`);
    assert.equal(/\bBuffer\./.test(src), false, `Forbidden Node Buffer reference in ${rel}`);
  }

  for (const htmlRel of ['src/public/index.html', 'src/private/index.html']) {
    const html = readFileSync(resolve(ROOT, htmlRel), 'utf8');
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<header>/);
    assert.match(html, /<main id="main-content" tabindex="-1">/);
    assert.match(html, /role="status" aria-live="polite"/);
    assert.match(html, /class="skip-link"/);
    assert.match(html, /<nav\b[^>]*aria-label=/);
  }
  const privHtml = readFileSync(resolve(ROOT, 'src/private/index.html'), 'utf8');
  assert.match(privHtml, /lang="fr"/);

  for (const cssRel of ['src/public/styles.css', 'src/private/styles.css']) {
    const css = readFileSync(resolve(ROOT, cssRel), 'utf8');
    assert.match(css, /min-height:\s*44px/);
    assert.match(css, /min-width:\s*44px/);
    assert.match(css, /:focus-visible/);
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /forced-colors:\s*active/);
    assert.match(css, /overflow-wrap:\s*anywhere/);
  }
  const pubCss = readFileSync(resolve(ROOT, 'src/public/styles.css'), 'utf8');
  assert.match(pubCss, /summary\s*\{[\s\S]*min-height:\s*44px/);
  const privCss = readFileSync(resolve(ROOT, 'src/private/styles.css'), 'utf8');
  assert.match(privCss, /input\[type="file"\][\s\S]*overflow:\s*hidden/);
  assert.match(privCss, /\.check-row span[\s\S]*min-width:\s*0/);
});
