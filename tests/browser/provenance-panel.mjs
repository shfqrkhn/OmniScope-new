import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright';
import { packGeneration } from '../../publisher/pack.mjs';
import { generateAuthorityKeyPair } from '../../src/schema3/authority.mjs';
import { getWorkspaceBinding, writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const servers = createAlphaServers({ distMode: true, publicPort: 0, privatePort: 0 });
const { privateOrigin } = await servers.start();
console.log(getWorkspaceBinding().artifactSha256);

const key = generateAuthorityKeyPair('prov_panel_k1');
const load = (name) =>
  JSON.parse(readFileSync(new URL(`../../dist/public-site/public/${name}`, import.meta.url), 'utf8'));
const fixtureManifest = load('current.json');
const fixtureBundle = load(`bundles/${fixtureManifest.generation}.json`);
const packed = packGeneration({
  spec: 'OS-1.0-rc8',
  epoch: 0,
  mode: 'initial',
  generation: 'a'.repeat(32),
  issued: '2030-01-01T11:00:00Z',
  validUntil: '2030-01-02T11:00:00Z',
  areas: fixtureBundle.areas,
  sources: fixtureManifest.sources,
  coverage: fixtureManifest.coverage,
  mandatoryGroups: [{ reports: fixtureBundle.reports, assessments: fixtureBundle.assessments }],
  lessons: fixtureBundle.lessons,
  decisions: fixtureBundle.decisions,
  links: fixtureBundle.links,
  epochChainPrev: [],
  epochChainComplete: true,
  signingKey: key,
});
assert.ok(packed.ok && !packed.suspended, packed.error ?? 'fixture pack failed');
const snapshotBuffer = Buffer.from(
  JSON.stringify({ authorityRaw: packed.authorityRaw, manifestRaw: packed.manifestRaw, bundleRaw: packed.bundleRaw }),
  'utf8',
);

try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const ctx = await browser.newContext();
      const outbound = [];
      await ctx.route('**/*', (route) => {
        const req = route.request();
        if (new URL(req.url()).origin === privateOrigin && req.method() === 'GET') return route.continue();
        outbound.push(req.method());
        return route.abort();
      });
      await ctx.route(`${privateOrigin}/pinned-key.mjs`, (r) =>
        r.fulfill({
          contentType: 'text/javascript',
          body:
            "export const CLOCK_MODE='fixture',FIXTURE_CLOCK_ISO='2030-01-01T12:00:00Z',PINNED_KEYS=" +
            JSON.stringify({ [key.keyId]: key.publicKeyRaw.toString('hex') }),
        }),
      );
      const page = await ctx.newPage();
      await page.goto(privateOrigin, { waitUntil: 'networkidle' });
      await page.click('[data-tab="place"]');

      await page.click('#btn-inspect-provenance');
      await page.waitForFunction(
        () => document.querySelector('#provenance-summary')?.textContent.includes('verdict: invalid'),
        null,
        { timeout: 5000 },
      );
      assert.match(await page.innerText('#provenance-results'), /Missing AuthorityStatement/);

      await page.setInputFiles('#snapshot-file', {
        name: 'snapshot.json',
        mimeType: 'application/json',
        buffer: snapshotBuffer,
      });
      await page.waitForFunction(
        () => document.querySelector('#snapshot-status')?.textContent.includes('Verified imported snapshot'),
        null,
        { timeout: 7000 },
      );
      // A successful import clears any stale provenance verdict.
      assert.equal(await page.evaluate(() => document.querySelector('#provenance-summary').textContent), '');
      assert.equal(await page.evaluate(() => document.querySelector('#provenance-results').childElementCount), 0);

      await page.click('#btn-inspect-provenance');
      await page.waitForFunction(
        () => document.querySelector('#provenance-summary')?.textContent.includes('verdict: valid'),
        null,
        { timeout: 5000 },
      );
      const resultsText = await page.innerText('#provenance-results');
      assert.match(resultsText, /authority: ok/);
      assert.match(resultsText, /manifest-digest: ok/);
      assert.match(resultsText, /chain: ok/);
      assert.match(resultsText, /bundle: ok/);

      // A same-epoch suspension recorded in the import floor (e.g. by
      // another tab) must fail the chain stage on the next inspection.
      const manifestSha256 = createHash('sha256').update(packed.manifestRaw, 'utf8').digest('hex');
      await page.evaluate((floor) => localStorage.setItem('omniscope_private_import_floor_v1', JSON.stringify(floor)), {
        localEpochFloor: 0,
        lastAuthorityIssued: '2030-01-01T11:00:00Z',
        checkpoint: { generation: 'a'.repeat(32), manifestSha256, issued: '2030-01-01T11:00:00Z', epoch: 0 },
        suspension: { suspendedAt: '2030-01-01T11:30:00Z', suspendedEpoch: 0, suspendedAtEpochBoundary: false },
      });
      await page.click('#btn-inspect-provenance');
      await page.waitForFunction(
        () => document.querySelector('#provenance-summary')?.textContent.includes('verdict: invalid'),
        null,
        { timeout: 5000 },
      );
      assert.match(await page.innerText('#provenance-results'), /chain: failed/);

      // A rejected import must clear the stale provenance verdict.
      await page.setInputFiles('#snapshot-file', {
        name: 'bogus.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{"bogus":true}', 'utf8'),
      });
      await page.waitForFunction(
        () => document.querySelector('#snapshot-status')?.textContent.includes('Rejected snapshot'),
        null,
        { timeout: 7000 },
      );
      assert.equal(await page.evaluate(() => document.querySelector('#provenance-summary').textContent), '');
      assert.equal(await page.evaluate(() => document.querySelector('#provenance-results').childElementCount), 0);
      assert.deepEqual(outbound, []);
      console.log(engine.name(), 'provenance panel missing/invalid/valid inspection passed');
      await ctx.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await servers.close();
}
writeRunRecord('provenance-panel', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: { engines: ['chromium', 'webkit'] },
});
