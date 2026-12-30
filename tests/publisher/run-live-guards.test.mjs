// B1/B2/B3/B4/B5/B6/B7 guards (qqz red-team slice B): live dry-run requires an
// explicit drill acknowledgement, drill sources never claim reviewed primary
// authority, GOV.UK withdrawals chain, tsunami bulletins supersede/cancel,
// truncations mark coverage partial, the generation sequence is reserved
// before publish, and the packer drops decisions citing omitted evidence.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as gov from '../../publisher/adapters/govuk.mjs';
import { packGeneration } from '../../publisher/pack.mjs';
import {
  assertLiveDrillAllowed,
  chainTsunamiReport,
  extractEcccCapFilenames,
  extractGovUkAlternateLinks,
  fetchEcccOffice,
  fetchGovUk,
  fetchTsunami,
  reviewDueFor,
  runLiveDryRun,
  tipAssessableAt,
  verifyPriorManifestOnDisk,
} from '../../publisher/run-live.mjs';
import { generateAuthorityKeyPair } from '../../src/schema3/authority.mjs';

const ISSUED = '2030-01-01T15:00:00Z';
const ACK = { OMNISCOPE_LIVE_DRILL_ACK: 'local-dry-run-only' };
const sha256Hex = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

test('B1: live fetch is gated on explicit drill acknowledgement, before any key/state writes', async () => {
  assert.throws(() => assertLiveDrillAllowed({}), /acknowledge this local drill/);
  assert.doesNotThrow(() => assertLiveDrillAllowed(ACK));
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-b1-'));
  try {
    await assert.rejects(runLiveDryRun({ liveDir: dir, env: {} }), /acknowledge this local drill/);
    assert.equal(existsSync(join(dir, 'signing-key.json')), false);
    assert.equal(existsSync(join(dir, 'publisher-state.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B1: pending sources get a 24h drill expiry, never a fabricated review horizon', () => {
  assert.equal(reviewDueFor('src_eccc', ISSUED), '2030-01-02T15:00:00Z');
  assert.equal(reviewDueFor('src_tsunami', ISSUED), '2030-01-02T15:00:00Z');
  assert.equal(reviewDueFor('src_govuk', ISSUED), '2030-01-02T15:00:00Z');
});

test('B7: only in-time active tips are assessable (expired successor cannot brick the pack)', () => {
  const base = { issuerState: 'active', expires: '2030-01-01T16:00:00Z' };
  assert.equal(tipAssessableAt(base, Date.parse('2030-01-01T15:00:00Z')), true);
  assert.equal(tipAssessableAt(base, Date.parse('2030-01-01T16:00:00Z')), false);
  assert.equal(tipAssessableAt({ ...base, issuerState: 'withdrawn' }, Date.parse('2030-01-01T15:00:00Z')), false);
});

test('B5: prior manifest hash is verified against disk; missing signing key after publish refuses rotation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-b5-'));
  try {
    mkdirSync(join(dir, 'public', 'manifests'), { recursive: true });
    const priorGen = '00000000000000000000000000000001';
    const raw = '{"schema":3}';
    writeFileSync(join(dir, 'public', 'manifests', `${priorGen}.json`), raw, 'utf8');
    assert.equal(verifyPriorManifestOnDisk(dir, priorGen, sha256Hex(raw)), true);
    assert.equal(verifyPriorManifestOnDisk(dir, priorGen, sha256Hex('other')), false);
    writeFileSync(
      join(dir, 'publisher-state.json'),
      JSON.stringify({
        priorGeneration: priorGen,
        priorManifestHash: sha256Hex(raw),
        epoch: 0,
        generationSeq: 1,
        epochChain: [],
        epochChainComplete: true,
        priorReports: [],
        priorAssessments: [],
      }),
      'utf8',
    );
    await assert.rejects(runLiveDryRun({ liveDir: dir, env: ACK }), /[Ss]igning key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const govDoc = (n, extra = {}) => ({
  content_id: `pilot${n}`,
  base_path: `/news/pilot${n}`,
  title: `Fixture ${n}`,
  description: `Fixture description ${n}`,
  document_type: 'press_release',
  first_published_at: '2030-01-01T08:00:00Z',
  public_updated_at: '2030-01-01T08:00:00Z',
  details: { body: '<p>Claim one.</p>' },
  ...extra,
});
const atomWithLinks = (paths) =>
  `<feed>${paths.map((p) => `<entry><link rel="alternate" href="https://www.gov.uk${p}"/></entry>`).join('')}</feed>`;
const fetcherFrom = (routes) => async (url) => {
  const body = routes[String(url)];
  if (body === undefined) return { status: 404, text: '' };
  return { status: 200, text: typeof body === 'string' ? body : JSON.stringify(body) };
};

test('B4: GOV.UK link extraction counts eligible items; truncation and zero-link feeds are partial', async () => {
  const paths = Array.from({ length: 7 }, (_, i) => `/news/pilot${i + 1}`);
  assert.equal(extractGovUkAlternateLinks(atomWithLinks([...paths, paths[0]])).length, 7);
  const routes = { 'https://www.gov.uk/search/news-and-communications.atom': atomWithLinks(paths) };
  for (const p of paths.slice(0, 5)) routes[`https://www.gov.uk/api/content${p}`] = govDoc(p.slice(6));
  const res = await fetchGovUk(ISSUED, ISSUED, { fetcher: fetcherFrom(routes) });
  assert.equal(res.reports.length, 5);
  assert.equal(res.completeness, 'partial');

  const empty = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom({ 'https://www.gov.uk/search/news-and-communications.atom': '<feed></feed>' }),
  });
  assert.equal(empty.state, 'ok');
  assert.equal(empty.completeness, 'partial');
  assert.equal(empty.reports.length, 0);
});

test('B2: GOV.UK withdrawal chains onto the tracked prior revision; substantive edits hold as partial', async () => {
  const original = govDoc(1);
  const priorReport = gov.normalizeGovUkContent(original, {
    retrieved: ISSUED,
    expires: '2030-01-03T15:00:00Z',
  }).report;
  const withdrawn = {
    ...original,
    public_updated_at: '2030-01-01T14:00:00Z',
    withdrawn_notice: { withdrawn_at: '2030-01-01T14:00:00Z', explanation: 'Withdrawn fixture.' },
  };
  const routes = {
    'https://www.gov.uk/search/news-and-communications.atom': atomWithLinks(['/news/pilot1']),
    'https://www.gov.uk/api/content/news/pilot1': withdrawn,
  };
  const res = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom(routes),
    priorReports: [priorReport],
    priorDocs: { pilot1: original },
  });
  assert.equal(res.reports.length, 1);
  assert.equal(res.reports[0].issuerState, 'withdrawn');
  assert.equal(res.reports[0].revision, 2);
  assert.equal(res.reports[0].supersedesId, priorReport.id);
  assert.ok(res.fetchedDocs.pilot1);

  const edited = { ...original, public_updated_at: '2030-01-01T14:00:00Z', details: { body: '<p>Claim two.</p>' } };
  const res2 = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom({ ...routes, 'https://www.gov.uk/api/content/news/pilot1': edited }),
    priorReports: [priorReport],
    priorDocs: { pilot1: original },
  });
  assert.equal(res2.reports.length, 0);
  assert.equal(res2.completeness, 'partial');
  assert.match(res2.diagnostics.join(' '), /held for human review/);
});

const atomEntry = (id, updated, title, summary) =>
  `<entry><id>${id}</id><title>${title}</title><updated>${updated}</updated><summary>${summary}</summary><link rel="alternate" href="https://www.tsunami.gov/events/PHEB/x.txt"/></entry>`;
const tsunamiReport = (overrides = {}) => ({
  id: 'tsunami_aaa',
  eventId: 'evt_tsunami_PHEB',
  revision: 1,
  originId: 'noaa_nws_tsunami',
  sourceId: 'src_tsunami',
  domain: 'hazards',
  areaIds: ['W'],
  title: 'Tsunami Warning issued',
  summary: 'Tsunami Warning in effect.',
  reason: 'Official bulletin.',
  url: 'https://www.tsunami.gov/events/PHEB/x.txt',
  timeBasis: 'declared',
  occurred: '2030-01-01T10:00:00Z',
  published: '2030-01-01T10:00:00Z',
  retrieved: '2030-01-01T10:05:00Z',
  expires: '2030-01-08T10:00:00Z',
  kind: 'observation',
  issuerState: 'active',
  impact: 3,
  reach: 3,
  ...overrides,
});

test('B3: tsunami series chaining — fresh, update, cancel, stale, lone no-threat', () => {
  const fresh = chainTsunamiReport(tsunamiReport(), null, { isCancellation: false });
  assert.equal(fresh.action, 'fresh');
  const prior = tsunamiReport({ id: 'tsunami_aaa', revision: 1 });
  const update = chainTsunamiReport(
    tsunamiReport({ id: 'tsunami_bbb', published: '2030-01-01T11:00:00Z', occurred: '2030-01-01T11:00:00Z' }),
    prior,
    { isCancellation: false },
  );
  assert.equal(update.action, 'chain');
  assert.equal(update.report.revision, 2);
  assert.equal(update.report.supersedesId, 'tsunami_aaa');
  assert.equal(update.report.issuerState, 'active');
  const cancel = chainTsunamiReport(
    tsunamiReport({
      id: 'tsunami_ccc',
      title: 'No tsunami threat',
      summary: 'No tsunami threat.',
      published: '2030-01-01T12:00:00Z',
      occurred: '2030-01-01T12:00:00Z',
    }),
    prior,
    { isCancellation: true },
  );
  assert.equal(cancel.action, 'chain');
  assert.equal(cancel.report.issuerState, 'withdrawn');
  const stale = chainTsunamiReport(tsunamiReport({ published: '2030-01-01T09:00:00Z' }), prior, {
    isCancellation: false,
  });
  assert.equal(stale.action, 'skip');
  const lone = chainTsunamiReport(tsunamiReport({ title: 'No tsunami threat' }), null, { isCancellation: true });
  assert.equal(lone.action, 'skip');
});

test('B3/B4: tsunami fetch uses latest bulletin per feed; parse failure marks partial', async () => {
  const feed = `<feed><author><name>NOAA</name></author>${atomEntry('urn:1', '2030-01-01T10:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}${atomEntry('urn:2', '2030-01-01T12:00:00Z', 'No tsunami threat', 'No tsunami threat.')}</feed>`;
  const ok = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': feed,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': '<feed></feed>',
    }),
  });
  assert.equal(ok.state, 'ok');
  assert.equal(ok.completeness, 'partial');
  const entry = ok.reports.find((r) => r.series === 'PHEB');
  assert.ok(entry);
  assert.equal(entry.report.title, 'No tsunami threat');
  assert.equal(entry.isCancellation, true);
  assert.equal(entry.report.eventId, 'evt_tsunami_PHEB');
});

test('B4: ECCC hour listing truncation beyond the examined cap marks coverage partial', async () => {
  assert.deepEqual(extractEcccCapFilenames('<a href="b.cap">x</a><a href="a.cap">y</a><a href="../evil.cap">z</a>'), [
    'b.cap',
    'a.cap',
  ]);
  const listing = Array.from({ length: 5 }, (_, i) => `<a href="f${i}.cap">x</a>`).join('');
  const capXml = (id) =>
    `<?xml version="1.0"?><alert><identifier>${id}</identifier><sender>s</sender><sent>2030-01-01T10:00:00Z</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><language>en-CA</language><event>wind</event><headline>H ${id}</headline><severity>Severe</severity><urgency>Expected</urgency><expires>2030-01-02T10:00:00Z</expires><area><areaDesc>Montreal</areaDesc></area></info></alert>`;
  const fetcher = async (url) => {
    const u = String(url);
    if (/\/cap\/\d{8}\/CWUL\/$/.test(u)) return { status: 200, text: '' };
    if (/\/cap\/\d{8}\/CWUL\/\d{2}\/$/.test(u)) return { status: 200, text: listing };
    const m = u.match(/\/(\w+)\.cap$/);
    if (m) return { status: 200, text: capXml(m[1]) };
    return { status: 404, text: '' };
  };
  const res = await fetchEcccOffice('CWUL', 'CA_QC', ISSUED, ISSUED, { fetcher });
  assert.equal(res.completeness, 'partial');
  assert.ok(res.reports.length <= 3);
});

test('B6: packer drops decisions citing omitted optional evidence instead of failing the generation', () => {
  const kp = generateAuthorityKeyPair('k_b6');
  const mkReport = (idx, pad = '') => ({
    id: `r_${idx}`,
    eventId: `e_${idx}`,
    revision: 1,
    originId: 'gov_uk',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: `Title ${idx}`,
    summary: 'Summary.',
    reason: `Reason ${idx} ${pad}`.trim().slice(0, 500),
    url: `https://www.gov.uk/news/${idx}`,
    timeBasis: 'declared',
    occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z',
    retrieved: '2030-01-01T09:05:00Z',
    expires: '2030-01-02T09:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  });
  const mkAsmt = (idx) => ({
    id: `a_${idx}`,
    reportId: `r_${idx}`,
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: [`r_${idx}`],
    checked: '2030-01-01T09:10:00Z',
    until: '2030-01-02T09:00:00Z',
    rationale: 'Primary authority.',
  });
  const packed = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: '00000000000000000000000000000001',
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-02T11:00:00Z',
    areas: [
      { id: 'W', label: 'World', level: 'world' },
      { id: 'GB', label: 'UK', level: 'country', parentId: 'W' },
    ],
    sources: [
      {
        id: 'src_govuk',
        label: 'GOV.UK',
        allowedHosts: ['www.gov.uk'],
        isPrimaryAuthority: true,
        reportingGranularity: 'country',
        rightsURL: 'https://www.gov.uk/licence',
        credit: 'GOV.UK',
        checked: '2030-01-01T09:00:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
    ],
    coverage: [
      {
        sourceId: 'src_govuk',
        areaId: 'GB',
        domain: 'publicAffairs',
        checked: '2030-01-01T10:00:00Z',
        state: 'ok',
        completeness: 'complete',
      },
    ],
    mandatoryGroups: [{ reports: [mkReport(1)], assessments: [mkAsmt(1)] }],
    optionalGroups: [{ reports: [mkReport(2, 'x'.repeat(400))], assessments: [mkAsmt(2)] }],
    links: [],
    lessons: [],
    decisions: [
      {
        id: 'dec_2',
        eventId: 'e_2',
        evidenceIds: ['r_2'],
        options: ['Wait and recheck'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
    ],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
    maxBundleBytes: 1500,
  });
  assert.equal(packed.ok, true, packed.error);
  assert.equal(packed.suspended, false);
  assert.equal(packed.droppedDecisionCount, 1);
  assert.deepEqual(packed.bundle.decisions, []);
  assert.equal(packed.manifest.coverage[0].completeness, 'partial');
});
