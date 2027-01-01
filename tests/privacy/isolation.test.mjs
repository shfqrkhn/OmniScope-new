import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  auditPrivateDocumentHtml,
  buildPrivateWorkspaceHeaders,
  compareOutboundTraffic,
} from '../../src/privacy/isolation-policy.mjs';

test('Private workspace headers enforce network-denied CSP, no-referrer, COOP/COEP, and zero permissions', () => {
  const h = buildPrivateWorkspaceHeaders();
  assert.match(h['Content-Security-Policy'], /default-src 'none'/);
  assert.match(h['Content-Security-Policy'], /connect-src 'none'/);
  assert.match(h['Content-Security-Policy'], /form-action 'none'/);
  assert.match(h['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(h['Referrer-Policy'], 'no-referrer');
  assert.equal(h['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(h['Cross-Origin-Embedder-Policy'], 'require-corp');
  assert.match(h['Permissions-Policy'], /geolocation=\(\)/);
  assert.match(h['Permissions-Policy'], /microphone=\(\)/);
});

test('Static HTML audit passes clean self-contained private shell and rejects external links, forms, iframes, and remote scripts', () => {
  const cleanHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OmniScope Practice</title></head><body><main><h1>Practice</h1><p>Citation: dd.weather.gc.ca</p></main></body></html>`;
  assert.equal(auditPrivateDocumentHtml(cleanHtml).ok, true);

  const leakyAnchor = `<html><body><a href="https://example.com/leak?area=CA_QC">Open</a></body></html>`;
  assert.equal(auditPrivateDocumentHtml(leakyAnchor).ok, false);

  const leakyForm = `<html><body><form action="https://example.com"><input name="p"></form></body></html>`;
  assert.equal(auditPrivateDocumentHtml(leakyForm).ok, false);

  const leakyScript = `<html><body><script src="https://cdn.example.com/app.js"></script></body></html>`;
  assert.equal(auditPrivateDocumentHtml(leakyScript).ok, false);

  const leakyFrame = `<html><body><iframe src="https://example.com"></iframe></body></html>`;
  assert.equal(auditPrivateDocumentHtml(leakyFrame).ok, false);
});

test('Two-profile outbound traffic comparator passes identical public traffic and catches instrumented canary/Range/header leaks (R08 positive leak control)', () => {
  const commonTraffic = [
    { method: 'GET', path: '/public/authority.json', headers: { accept: 'application/json' } },
    { method: 'GET', path: '/public/current.json', headers: { accept: 'application/json' } },
    {
      method: 'GET',
      path: '/public/bundles/00000000000000000000000000000001.json',
      headers: { accept: 'application/json' },
    },
  ];

  // Identical public requests across two profiles with different private areas/practice state -> PASS
  assert.equal(compareOutboundTraffic(commonTraffic, commonTraffic).ok, true);

  // Positive leak detector control 1: region-specific URL query canary MUST FAIL
  const leakyQuery = [
    ...commonTraffic,
    { method: 'GET', path: '/public/current.json?area=CA_QC_MTL', headers: { accept: 'application/json' } },
  ];
  assert.equal(compareOutboundTraffic(commonTraffic, leakyQuery).ok, false);

  // Positive leak detector control 2: HTTP Range byte-offset leak MUST FAIL
  const leakyRange = [
    commonTraffic[0],
    commonTraffic[1],
    { method: 'GET', path: commonTraffic[2].path, headers: { accept: 'application/json', range: 'bytes=0-4095' } },
  ];
  assert.equal(compareOutboundTraffic(commonTraffic, leakyRange).ok, false);

  // Positive leak detector control 3: a __proto__ header must not vanish
  // during normalization and mask a cross-profile difference.
  const protoLeak = [
    commonTraffic[0],
    commonTraffic[1],
    {
      method: 'GET',
      path: commonTraffic[2].path,
      headers: { accept: 'application/json', ...JSON.parse('{"__proto__":"secret"}') },
    },
  ];
  assert.equal(compareOutboundTraffic(commonTraffic, protoLeak).ok, false);
});

function extractCspArray(source, marker) {
  const idx = source.indexOf(marker);
  assert.ok(idx >= 0, `CSP block marker found: ${marker}`);
  const open = source.indexOf('[', idx);
  const close = source.indexOf('].join', open);
  assert.ok(open > 0 && close > open);
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => (m[1] !== undefined ? m[1] : m[2]));
}

test('GH Pages public meta CSP enforces exact header CSP directives minus header-only frame-ancestors before any resource tag', () => {
  const html = readFileSync(new URL('../../src/public/index.html', import.meta.url), 'utf8');
  const buildSrc = readFileSync(new URL('../../tools/build-release.mjs', import.meta.url), 'utf8');
  const serveSrc = readFileSync(new URL('../../tools/serve-alpha.mjs', import.meta.url), 'utf8');

  const buildCsp = extractCspArray(buildSrc, "'Content-Security-Policy': [");
  const serveCsp = extractCspArray(serveSrc, 'const DEFAULT_PUBLIC_CSP = [');
  assert.deepEqual(serveCsp, buildCsp, 'serve-alpha and build-release header CSP arrays stay in sync');
  assert.ok(buildCsp.includes("frame-ancestors 'none'"));

  const metaTag = (html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*>/) || [''])[0];
  assert.ok(
    metaTag,
    'public index.html carries meta http-equiv CSP for hosts that ignore _headers/vercel.json (GitHub Pages)',
  );
  const contentMatch = metaTag.match(/content="([^"]+)"/);
  assert.ok(contentMatch, 'meta CSP has content attribute');
  const metaDirectives = contentMatch[1]
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const expectedMeta = buildCsp.filter((d) => !d.startsWith('frame-ancestors'));
  assert.deepEqual(
    metaDirectives.slice().sort(),
    expectedMeta.slice().sort(),
    'meta CSP equals header CSP minus header-only frame-ancestors',
  );
  assert.ok(
    !metaDirectives.some((d) => d.startsWith('frame-ancestors')),
    'frame-ancestors not claimed inside meta CSP (ignored by spec)',
  );
  for (const d of [
    "default-src 'none'",
    "script-src 'self'",
    "connect-src 'self'",
    "require-trusted-types-for 'script'",
    'trusted-types default',
    "base-uri 'none'",
    "form-action 'none'",
  ]) {
    assert.ok(metaDirectives.includes(d), `meta CSP includes ${d}`);
  }

  const metaIdx = html.indexOf('http-equiv="Content-Security-Policy"');
  assert.ok(
    metaIdx > 0 && metaIdx < html.indexOf('<link'),
    'meta CSP precedes all link tags so styles/modulepreloads are covered',
  );
  assert.ok(metaIdx < html.indexOf('<script'), 'meta CSP precedes all script tags');
  const referrerTag = (html.match(/<meta[^>]*name="referrer"[^>]*>/) || [''])[0];
  assert.ok(
    referrerTag && referrerTag.includes('content="no-referrer"'),
    'meta referrer no-referrer enforces Referrer-Policy on GitHub Pages',
  );
  assert.ok(html.indexOf('name="referrer"') < html.indexOf('<link'), 'meta referrer precedes link/script fetches');
});

test('Public static markup initial safety controls and fixture script policy resolution contract', () => {
  const html = readFileSync(new URL('../../src/public/index.html', import.meta.url), 'utf8');
  for (const id of ['btn-export-bundle', 'btn-zoom-in', 'btn-zoom-out', 'btn-whole-world']) {
    const tag = (html.match(new RegExp('<button[^>]*id="' + id + '"[^>]*>')) || [''])[0];
    assert.ok(tag, `button ${id} exists in static HTML`);
    assert.match(tag, /\bdisabled\b/, `${id} starts disabled in static HTML before async targets are ready`);
  }
  const fixtureTag = (html.match(/<p[^>]*id="fixture-notice"[^>]*>/) || [''])[0];
  assert.ok(fixtureTag, 'persistent fixture-notice element exists');
  assert.doesNotMatch(fixtureTag, /\bhidden\b/, 'fixture notice visible by default (works before JS and for skimmers)');
  const fixtureText = html.slice(
    html.indexOf('id="fixture-notice"'),
    html.indexOf('</p>', html.indexOf('id="fixture-notice"')),
  );
  assert.match(fixtureText, /Synthetic fixture/);
  assert.match(fixtureText, /not live/i);

  const appSrc = readFileSync(new URL('../../src/public/app.mjs', import.meta.url), 'utf8');
  const policyStart = appSrc.indexOf("createPolicy('default'");
  assert.ok(policyStart > 0);
  const policyBody = appSrc.slice(policyStart, appSrc.indexOf('});', policyStart));
  assert.ok(
    policyBody.includes('createScriptURL') &&
      policyBody.includes('document.baseURI') &&
      policyBody.includes('SCRIPT_URLS.has('),
    'createScriptURL resolves via document.baseURI against strict allowlist',
  );
  assert.ok(
    !policyBody.includes('location.origin'),
    'createScriptURL must not resolve against origin root (breaks subpath sw.js)',
  );
  assert.ok(
    appSrc.includes("'fixture-notice'") && appSrc.includes("CLOCK_MODE !== 'fixture'"),
    'fixture notice hidden in non-fixture (live dry-run) mode',
  );
  assert.ok(
    appSrc.includes("CLOCK_MODE === 'fixture'") && appSrc.includes('Verbatim synthetic fixture text'),
    'verbatim label distinguished in fixture mode',
  );
});
