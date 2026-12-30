// H3: choosing a city shows its province alert, labelled as a wider-area notice.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { packGeneration } from '../../publisher/pack.mjs';
import { generateAuthorityKeyPair } from '../../src/schema3/authority.mjs';
import { writeRunRecord } from '../../tools/run-record.mjs';
import { createAlphaServers } from '../../tools/serve-alpha.mjs';

const kp = generateAuthorityKeyPair('ctx_test_k1');
const dataDir = mkdtempSync(join(tmpdir(), 'omniscope-ctx-'));
const pubDir = join(dataDir, 'public');
mkdirSync(join(pubDir, 'manifests'), { recursive: true });
mkdirSync(join(pubDir, 'bundles'), { recursive: true });
const packed = packGeneration({
  spec: 'OS-1.0-rc8',
  epoch: 0,
  mode: 'initial',
  generation: '00000000000000000000000000000001',
  issued: '2030-01-01T11:00:00Z',
  validUntil: '2030-01-03T11:00:00Z',
  areas: [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
    { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
    { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
    { id: 'CA_ON', label: 'Ontario', level: 'subdivision', parentId: 'CA' },
  ],
  sources: [
    {
      id: 'src_1',
      label: 'Src',
      allowedHosts: ['www.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'subdivision',
      rightsURL: 'https://www.gov.uk/rights',
      credit: 'Credit',
      checked: '2030-01-01T10:00:00Z',
      reviewDue: '2030-06-01T00:00:00Z',
      maxAgeSec: 86400,
    },
  ],
  coverage: [
    {
      sourceId: 'src_1',
      areaId: 'CA_QC',
      domain: 'hazards',
      checked: '2030-01-01T10:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
    {
      sourceId: 'src_1',
      areaId: 'CA_ON',
      domain: 'hazards',
      checked: '2030-01-01T10:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ],
  mandatoryGroups: [
    {
      reports: [
        {
          id: 'r1',
          eventId: 'e1',
          revision: 1,
          originId: 'o1',
          sourceId: 'src_1',
          domain: 'hazards',
          areaIds: ['CA_QC'],
          title: 'Province-wide storm warning',
          summary: 'Summary.',
          reason: 'Reason.',
          url: 'https://www.gov.uk/story',
          timeBasis: 'declared',
          occurred: '2030-01-01T09:00:00Z',
          published: '2030-01-01T09:00:00Z',
          retrieved: '2030-01-01T09:30:00Z',
          expires: '2030-01-02T09:00:00Z',
          kind: 'observation',
          issuerState: 'active',
          impact: 2,
          reach: 2,
        },
      ],
      assessments: [
        {
          id: 'a1',
          reportId: 'r1',
          basis: 'authority',
          independentOriginsVerified: false,
          evidenceIds: ['r1'],
          checked: '2030-01-01T10:00:00Z',
          until: '2030-01-02T09:00:00Z',
          rationale: 'Primary.',
        },
      ],
    },
  ],
  optionalGroups: [1, 2, 3, 4, 5].map((n) => {
    const report = {
      id: `gb${n}`,
      eventId: `egb${n}`,
      revision: 1,
      originId: `ogb${n}`,
      sourceId: 'src_1',
      domain: 'hazards',
      areaIds: ['CA_ON'],
      title: `Ontario notice ${n}`,
      summary: 'Summary.',
      reason: 'Reason.',
      url: 'https://www.gov.uk/story',
      timeBasis: 'declared',
      occurred: '2030-01-01T09:00:00Z',
      published: '2030-01-01T10:00:00Z',
      retrieved: '2030-01-01T10:30:00Z',
      expires: '2030-01-02T09:00:00Z',
      kind: 'observation',
      issuerState: 'active',
      impact: 3,
      reach: 3,
    };
    return {
      reports: [report],
      assessments: [
        {
          id: `agb${n}`,
          reportId: report.id,
          basis: 'authority',
          independentOriginsVerified: false,
          evidenceIds: [report.id],
          checked: '2030-01-01T10:45:00Z',
          until: '2030-01-02T09:00:00Z',
          rationale: 'Primary.',
        },
      ],
    };
  }),
  epochChainPrev: [],
  epochChainComplete: true,
  signingKey: kp,
});
assert.equal(packed.ok, true, JSON.stringify(packed));
writeFileSync(
  join(dataDir, 'pinned-key.mjs'),
  `export const CLOCK_MODE = 'fixture'; export const FIXTURE_CLOCK_ISO = '2030-01-01T12:00:00Z'; export const PINNED_KEYS = Object.freeze({ ${JSON.stringify(kp.keyId)}: ${JSON.stringify(kp.publicKeyRaw.toString('hex'))} });\n`,
);
writeFileSync(join(pubDir, 'authority.json'), packed.authorityRaw);
writeFileSync(join(pubDir, 'current.json'), packed.manifestRaw);
writeFileSync(join(pubDir, 'manifests', `${packed.manifest.generation}.json`), packed.manifestRaw);
writeFileSync(join(pubDir, 'bundles', `${packed.manifest.generation}.json`), packed.bundleRaw);

const servers = createAlphaServers({ dataRoot: dataDir, publicPort: 0, privatePort: 0 });
const { publicOrigin } = await servers.start();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.goto(publicOrigin);
  await page.locator('#area-select option').first().waitFor({ state: 'attached' });
  assert.doesNotMatch(await page.innerText('#view-world'), /Province-wide storm warning/);
  await page.locator('#globe-map[data-drawn]').waitFor({ state: 'attached' });
  const marked = async () => Object.values(JSON.parse(await page.getAttribute('#globe-map', 'data-drawn'))).flat();
  await page.click('[data-tab="place"]');
  await page.selectOption('#area-select', 'CA_QC_MTL');
  const local = await page.innerText('#place-list');
  assert.match(local, /No matching confirmed observations/);
  const wider = await page.innerText('#place-context');
  assert.match(wider, /wider area/i);
  assert.match(wider, /Province-wide storm warning/);
  assert.ok((await marked()).includes('r1'), 'a report listed for the place has no marker');
  await page.selectOption('#area-select', 'CA_QC');
  assert.match(await page.innerText('#place-list'), /Province-wide storm warning/);
  assert.equal(await page.locator('#place-context .card').count(), 0);
  console.log('Place context: province alert offered to its city, apart from local results.');
} finally {
  await browser.close();
  await servers.close();
  rmSync(dataDir, { recursive: true, force: true });
}
writeRunRecord('place-context', {
  status: 'PASS',
  executionKind: 'browser',
  browserEngine: 'chromium',
  details: {},
});
