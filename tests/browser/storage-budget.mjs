import { readFileSync } from 'node:fs';
import { packGeneration } from '../../publisher/pack.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';

async function changedGeneration(browser, origin) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const key = generateAuthorityKeyPair('local_trial');
  const load = (name) =>
    JSON.parse(readFileSync(new URL('../../dist/public-site/public/' + name, import.meta.url), 'utf8'));
  const initial = load('authority.json');
  const manifest = load('current.json');
  const bundle = load('bundles/' + manifest.generation + '.json');
  const next = packGeneration({
    spec: manifest.spec,
    epoch: manifest.epoch,
    mode: 'regular',
    generation: 'f'.repeat(32),
    issued: '2030-01-01T11:30:00Z',
    validUntil: '2030-01-02T11:30:00Z',
    prior: manifest.generation,
    priorHash: initial.currentManifestSha256,
    areas: bundle.areas,
    sources: manifest.sources,
    coverage: manifest.coverage,
    mandatoryGroups: [{ reports: bundle.reports, assessments: bundle.assessments }],
    lessons: bundle.lessons,
    decisions: bundle.decisions,
    links: bundle.links,
    epochChainPrev: initial.epochChain,
    epochChainComplete: true,
    signingKey: key,
  });
  assert.ok(next.ok && !next.suspended);
  const first = signAuthorityStatement({ ...initial, keyId: key.keyId }, key.privateKey);
  let advance = false;
  await ctx.addInitScript(instrument);
  await ctx.route(origin + '/pinned-key.mjs', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body:
        "export const CLOCK_MODE='fixture',FIXTURE_CLOCK_ISO='2030-01-01T12:00:00Z',PINNED_KEYS=" +
        JSON.stringify({ [key.keyId]: key.publicKeyRaw.toString('hex') }),
    }),
  );
  await ctx.route(origin + '/public/authority.json', (r) =>
    r.fulfill({ contentType: 'application/json', body: advance ? next.authorityRaw : JSON.stringify(first) }),
  );
  await ctx.route(origin + '/public/current.json', (r) =>
    advance ? r.fulfill({ contentType: 'application/json', body: next.manifestRaw }) : r.continue(),
  );
  await ctx.route(origin + '/public/bundles/' + next.manifest.generation + '.json', (r) =>
    r.fulfill({ contentType: 'application/json', body: next.bundleRaw }),
  );
  const page = await ctx.newPage();
  await page.goto(origin, { waitUntil: 'networkidle' });
  const generation = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('omniscope_public_sync_v3'))?.currentGeneration);
  assert.equal(await generation(), manifest.generation);
  advance = true;
  await page.evaluate(() => {
    window.meter.writes = [];
    window.meter.received = 0;
    window.meter.requests = 0;
  });
  await page.click('#btn-refresh');
  await page.waitForFunction(() => window.meter.writes.length > 0, null, { timeout: 7000 });
  assert.equal(await generation(), next.manifest.generation);
  const result = await measure(page);
  assert.equal(result.requests, 5);
  await ctx.close();
  return result;
}

import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

// Logical payload byte counts only. No values leave the in-page instrument.
function instrument() {
  const bytes = (s) => new TextEncoder().encode(s).length;
  const sizes = () => {
    let utf8 = 0,
      utf16 = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i),
        v = localStorage.getItem(k);
      utf8 += bytes(k) + bytes(v);
      utf16 += 2 * (k.length + v.length);
    }
    return { utf8, utf16 };
  };
  const meter = { writes: [], received: 0, requests: 0, sizes };
  window.meter = meter;
  const text = Response.prototype.text;
  Response.prototype.text = async function () {
    const s = await text.call(this);
    if (this.url.startsWith(location.origin + '/public/')) {
      meter.received += bytes(s);
      meter.requests++;
    }
    return s;
  };
  const write = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (this !== localStorage) return write.call(this, k, v);
    const before = sizes().utf8,
      incoming = bytes(k) + bytes(v);
    write.call(this, k, v);
    meter.writes.push({ before, incoming, after: sizes().utf8, received: meter.received });
  };
}
async function measure(page) {
  return page.evaluate(async () => {
    const entries = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const path = new URL(request.url).pathname;
        const response = await cache.match(request);
        entries.push({ path, bytes: (await response.arrayBuffer()).byteLength });
      }
    }
    const m = window.meter;
    const cacheBytes = entries.reduce((n, e) => n + e.bytes, 0);
    return {
      local: m.sizes(),
      entries,
      cacheBytes,
      requests: m.requests,
      received: m.received,
      writes: m.writes,
      peakWritePayload: Math.max(0, ...m.writes.map((w) => w.before + w.incoming + w.received)),
    };
  });
}
const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { publicOrigin, privateOrigin } = await servers.start();
const results = { artifact: getWorkspaceBinding().artifactSha256, engines: {} };
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const ctx = await browser.newContext();
      await ctx.addInitScript(instrument);
      const page = await ctx.newPage();
      await page.goto(publicOrigin, { waitUntil: 'networkidle' });
      await page.waitForFunction(() =>
        document.querySelector('#status-live').textContent.includes('Signature verified'),
      );
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 });
      const cold = await measure(page);
      assert.ok(cold.writes.length && cold.received && cold.local.utf8);
      assert.ok(cold.entries.some((e) => e.path === '/index.html'));
      await page.evaluate(() => {
        window.meter.received = 0;
        window.meter.requests = 0;
        window.meter.writes = [];
      });
      await page.click('#btn-refresh');
      await page.waitForFunction(
        () =>
          window.meter.writes.length > 0 &&
          document.querySelector('#status-live').textContent.includes('Signature verified'),
      );
      const refresh = await measure(page);
      assert.equal(refresh.local.utf8, cold.local.utf8);
      assert.ok(refresh.requests >= 3);
      assert.equal(refresh.cacheBytes, cold.cacheBytes);
      assert.ok(refresh.entries.every((e) => !e.path.startsWith('/public/')));
      const priv = await ctx.newPage();
      await priv.goto(privateOrigin, { waitUntil: 'networkidle' });
      await priv.click('[data-tab="practice"]');
      await priv.selectOption('#level-filter', 'all');
      const ids = await priv.locator('#lesson-select option').evaluateAll((options) => options.map((o) => o.value));
      assert.equal(ids.length, 12);
      for (const id of ids) {
        await priv.selectOption('#lesson-select', id);
        await priv.click('#btn-rate-ready');
      }
      // PERSIST_PRIVATE is off until the P5 real-device audit (G0): completing
      // every lesson leaves zero persisted private writes this session.
      assert.equal(await priv.evaluate(() => localStorage.getItem('omniscope_private_v1')), null);
      const practice = await measure(priv);
      assert.equal(practice.entries.length, 0);
      assert.equal(practice.writes.length, 0);
      results.engines[engine.name()] = {
        cold,
        refresh,
        practice,
        changed: await changedGeneration(browser, publicOrigin),
      };
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('storage-budget', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: Object.keys(results.engines) },
});
console.log(JSON.stringify(results, null, 2));
