import assert from 'node:assert/strict';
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
