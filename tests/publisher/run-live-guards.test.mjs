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
  acquirePublisherLock,
  assertLiveDrillAllowed,
  chainTsunamiReport,
  extractEcccCapFilenames,
  extractGovUkAlternateLinks,
  fetchEcccOffice,
  fetchGovUk,
  fetchTsunami,
  monotonicIssued,
  releasePublisherLock,
  reviewDueFor,
  runLiveDryRun,
  runPublisherPurge,
  safeFetchText,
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

test('qqz-L/B3: missing publisher state with orphaned artifacts refuses purge without key reuse', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-qqz-b3-'));
  try {
    mkdirSync(join(dir, 'public', 'manifests'), { recursive: true });
    const gen = '00000000000000000000000000000001';
    const raw = '{"schema":3,"orphaned":true}';
    writeFileSync(join(dir, 'public', 'manifests', `${gen}.json`), raw, 'utf8');
    writeFileSync(join(dir, 'public', 'authority.json'), '{"state":"active"}', 'utf8');
    await assert.rejects(
      runPublisherPurge({ liveDir: dir, env: { ...ACK, OMNISCOPE_PURGE_CONFIRM: 'purge-epoch-1' } }),
      /state missing|refusing/i,
    );
    assert.equal(existsSync(join(dir, 'signing-key.json')), false);
    assert.equal(readFileSync(join(dir, 'public', 'manifests', `${gen}.json`), 'utf8'), raw);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('P2-1: held GOV.UK edit does not advance the stored baseline; next run still holds', async () => {
  const original = govDoc(1);
  const priorReport = gov.normalizeGovUkContent(original, {
    retrieved: ISSUED,
    expires: '2030-01-03T15:00:00Z',
  }).report;
  const edited = { ...original, public_updated_at: '2030-01-01T14:00:00Z', details: { body: '<p>Claim two.</p>' } };
  const routes = {
    'https://www.gov.uk/search/news-and-communications.atom': atomWithLinks(['/news/pilot1']),
    'https://www.gov.uk/api/content/news/pilot1': edited,
  };
  const first = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom(routes),
    priorReports: [priorReport],
    priorDocs: { pilot1: original },
  });
  assert.equal(first.completeness, 'partial');
  assert.notEqual(first.fetchedDocs.pilot1?.details?.body, edited.details.body);
  const second = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom(routes),
    priorReports: [priorReport],
    priorDocs: first.fetchedDocs.pilot1 ? { pilot1: first.fetchedDocs.pilot1 } : { pilot1: original },
  });
  assert.equal(second.reports.length, 0);
  assert.equal(second.completeness, 'partial');
  assert.match(second.diagnostics.join(' '), /held for human review/);
});

test('P2-1: GOV.UK prior selection uses the highest revision tip', async () => {
  const original = govDoc(1);
  const rev1 = gov.normalizeGovUkContent(original, { retrieved: ISSUED, expires: '2030-01-03T15:00:00Z' }).report;
  const rev2 = gov.normalizeGovUkContent(original, {
    retrieved: ISSUED,
    expires: '2030-01-03T15:00:00Z',
    revision: 2,
    supersedesId: rev1.id,
    substantiveRevision: true,
    eventId: rev1.eventId,
  }).report;
  const withdrawn = {
    ...original,
    public_updated_at: '2030-01-01T14:00:00Z',
    withdrawn_notice: { withdrawn_at: '2030-01-01T14:00:00Z', explanation: 'Withdrawn fixture.' },
  };
  const res = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.gov.uk/search/news-and-communications.atom': atomWithLinks(['/news/pilot1']),
      'https://www.gov.uk/api/content/news/pilot1': withdrawn,
    }),
    priorReports: [rev1, rev2],
    priorDocs: { pilot1: original },
  });
  assert.equal(res.reports.length, 1);
  assert.equal(res.reports[0].revision, 3);
  assert.equal(res.reports[0].supersedesId, rev2.id);
});

test('P2-4: invalid newest tsunami entry does not resurrect the older bulletin as complete', async () => {
  const badNewest = `<entry><id>urn:9</id><title>Tsunami Warning</title><updated>2030-01-01T13:00:00Z</updated><summary>Tsunami Warning.</summary><link rel="alternate" href="https://example.org/evil"/></entry>`;
  const feed = `<feed><author><name>NOAA</name></author>${atomEntry('urn:1', '2030-01-01T10:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}${badNewest}</feed>`;
  const res = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': feed,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': feed,
    }),
  });
  assert.equal(res.reports.length, 0);
  assert.equal(res.completeness, 'partial');
});

test('P2-5: publisher lock rejects concurrent runs and is released after a run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-lock-'));
  const real = globalThis.fetch;
  try {
    writeFileSync(join(dir, 'publisher.lock'), 'held-by-other-run\n', 'utf8');
    await assert.rejects(runLiveDryRun({ liveDir: dir, env: ACK }), /lock/);
    rmSync(join(dir, 'publisher.lock'));
    globalThis.fetch = async () => new Response('', { status: 404 });
    await runLiveDryRun({ liveDir: dir, env: ACK });
    assert.equal(existsSync(join(dir, 'publisher.lock')), false);
  } finally {
    globalThis.fetch = real;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-4r: same-second invalid newest tsunami entry holds the series; untimestamped invalid entry also holds', async () => {
  const tieFeed = `<feed><author><name>NOAA</name></author>${atomEntry('urn:1', '2030-01-01T12:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}<entry><id>urn:2</id><title>Tsunami Warning</title><updated>2030-01-01T12:00:00Z</updated><summary>Tsunami Warning.</summary><link rel="alternate" href="https://example.org/evil"/></entry></feed>`;
  const tie = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': tieFeed,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': tieFeed,
    }),
  });
  assert.equal(tie.reports.length, 0);
  assert.equal(tie.completeness, 'partial');

  // Untimestamped invalid entry AFTER the valid bulletin in document order
  // cannot be newest: series publishes complete (position-aware hold, P2-3r).
  const untimestamped = `<feed><author><name>NOAA</name></author>${atomEntry('urn:1', '2030-01-01T10:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}<entry><id>urn:3</id><title>Tsunami Warning</title><summary>Tsunami Warning.</summary><link rel="alternate" href="https://example.org/evil"/></entry></feed>`;
  const held = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': untimestamped,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': untimestamped,
    }),
  });
  assert.equal(held.reports.length, 2);
  assert.equal(held.completeness, 'complete');

  // Tied valid bulletins (same second) with an untimestamped invalid entry
  // between them: position must not depend on bulletin-id ordering (P2-3r).
  const tied = `<feed><author><name>NOAA</name></author>${atomEntry('urn:b', '2030-01-01T12:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}<entry><id>urn:x</id><title>Tsunami Warning</title><summary>Tsunami Warning.</summary><link rel="alternate" href="https://example.org/evil"/></entry>${atomEntry('urn:a', '2030-01-01T12:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}</feed>`;
  const tiedHeld = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': tied,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': tied,
    }),
  });
  assert.equal(tiedHeld.reports.length, 0);
  assert.equal(tiedHeld.completeness, 'partial');
});

test('P2-1r: lock helpers — release never touches a successor lock; own release removes only own lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-lock-'));
  try {
    const lockPath = join(dir, 'publisher.lock');
    const token = acquirePublisherLock(lockPath);
    assert.equal(readFileSync(lockPath, 'utf8').trim(), token);
    // Successor replaces the lock content (displacement): our release is a no-op.
    const successor = `${process.pid}:successor0successor`;
    writeFileSync(lockPath, `${successor}\n`, 'utf8');
    releasePublisherLock(lockPath, token);
    assert.equal(readFileSync(lockPath, 'utf8').trim(), successor);
    // Wrong-token release is a no-op; correct-token release removes the lock.
    releasePublisherLock(lockPath, '9999:wrongwrongwrong1');
    assert.equal(readFileSync(lockPath, 'utf8').trim(), successor);
    releasePublisherLock(lockPath, successor);
    assert.equal(existsSync(lockPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-2r: release rejects path-traversal tokens without touching the lock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-lock-'));
  try {
    const lockPath = join(dir, 'publisher.lock');
    writeFileSync(lockPath, '1:/../pwned\n', 'utf8');
    releasePublisherLock(lockPath, '1:/../pwned');
    assert.equal(readFileSync(lockPath, 'utf8').trim(), '1:/../pwned');
    assert.equal(existsSync(join(dir, 'pwned')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-5r: dead-holder publisher lock is reclaimed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-lock-'));
  const real = globalThis.fetch;
  try {
    writeFileSync(join(dir, 'publisher.lock'), '999999999:deadbeef\n', 'utf8');
    globalThis.fetch = async () => new Response('', { status: 404 });
    const summary = await runLiveDryRun({ liveDir: dir, env: ACK });
    assert.equal(summary.ok, true);
    assert.equal(existsSync(join(dir, 'publisher.lock')), false);
  } finally {
    globalThis.fetch = real;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P2-3: packer drops structurally invalid decisions with partial coverage, never hard-fails', () => {
  const kp = generateAuthorityKeyPair('k_b6b');
  const baseReport = {
    id: 'r_1',
    eventId: 'e_1',
    revision: 1,
    originId: 'gov_uk',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Title 1',
    summary: 'Summary.',
    reason: 'Reason 1',
    url: 'https://www.gov.uk/news/1',
    timeBasis: 'declared',
    occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z',
    retrieved: '2030-01-01T09:05:00Z',
    expires: '2030-01-02T09:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  };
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
    mandatoryGroups: [
      {
        reports: [baseReport],
        assessments: [
          {
            id: 'a_1',
            reportId: 'r_1',
            basis: 'authority',
            independentOriginsVerified: false,
            evidenceIds: ['r_1'],
            checked: '2030-01-01T09:10:00Z',
            until: '2030-01-02T09:00:00Z',
            rationale: 'Primary authority.',
          },
        ],
      },
    ],
    optionalGroups: [],
    links: [],
    lessons: [],
    decisions: [
      {
        id: 'dec_empty',
        eventId: 'e_1',
        evidenceIds: [],
        options: ['Wait'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_wrong',
        eventId: 'e_other',
        evidenceIds: ['r_1'],
        options: ['Wait'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_unknown',
        eventId: 'e_1',
        evidenceIds: ['r_missing'],
        options: ['Wait'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_good',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: ['Wait and recheck'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_badorder',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: ['Wait'],
        nextCheck: '2030-01-01T10:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_badopt',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: [],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_extrakey',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: ['Wait'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
        bogus: 1,
      },
      null,
      {
        id: 'dec_good',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: ['Duplicate id'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_late',
        eventId: 'e_1',
        evidenceIds: ['r_missing'],
        options: ['Invalid first use of id'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
      {
        id: 'dec_late',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: ['Valid second use of id'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-02T09:00:00Z',
      },
    ],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(packed.ok, true, packed.error);
  assert.equal(packed.suspended, false);
  assert.deepEqual(
    packed.bundle.decisions.map((d) => d.id),
    ['dec_good', 'dec_late'],
  );
  assert.equal(packed.droppedDecisionCount, 9);
  assert.equal(packed.manifest.coverage[0].completeness, 'partial');
});

test('Purge: owner-confirmed epoch reset publishes sanitized baseline; unconfirmed/wrong confirm refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-purge-'));
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('', { status: 404 });
    await runLiveDryRun({ liveDir: dir, env: ACK });
    const state1 = JSON.parse(readFileSync(join(dir, 'publisher-state.json'), 'utf8'));
    assert.equal(state1.epoch, 0);
    await assert.rejects(runPublisherPurge({ liveDir: dir, env: ACK }), /purge-epoch-1/);
    await assert.rejects(
      runPublisherPurge({ liveDir: dir, env: { ...ACK, OMNISCOPE_PURGE_CONFIRM: 'purge-epoch-9' } }),
      /purge-epoch-1/,
    );
    const summary = await runPublisherPurge({
      liveDir: dir,
      env: { ...ACK, OMNISCOPE_PURGE_CONFIRM: 'purge-epoch-1' },
    });
    assert.equal(summary.epoch, 1);
    assert.equal(summary.mode, 'purge');
    const authority = JSON.parse(readFileSync(join(dir, 'public', 'authority.json'), 'utf8'));
    assert.equal(authority.epoch, 1);
    assert.equal(authority.state, 'active');
    assert.equal(authority.epochChain.length, 1);
    const manifest = JSON.parse(readFileSync(join(dir, 'public', 'current.json'), 'utf8'));
    assert.equal(manifest.mode, 'purge');
    assert.equal(manifest.epoch, 1);
    assert.equal(manifest.prior, undefined);
    const bundle = JSON.parse(readFileSync(join(dir, 'public', 'bundles', `${manifest.generation}.json`), 'utf8'));
    assert.deepEqual(bundle.reports, []);
    assert.equal(bundle.lessons.length, 12);
    const state2 = JSON.parse(readFileSync(join(dir, 'publisher-state.json'), 'utf8'));
    assert.equal(state2.epoch, 1);
    assert.deepEqual(state2.priorReports, []);
    assert.equal(existsSync(join(dir, 'publisher.lock')), false);
  } finally {
    globalThis.fetch = real;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('qqz-H/B1+B9: failed ECCC hour listings and timestamp exclusions mark coverage partial', async () => {
  const ecccFetcher = async (url) => {
    const u = String(url);
    if (/\/cap\/\d{8}\/CWUL\/$/.test(u)) return { status: 200, text: '' };
    if (/\/cap\/\d{8}\/CWUL\/\d{2}\/$/.test(u)) return { status: 500, text: '' };
    return { status: 404, text: '' };
  };
  const eccc = await fetchEcccOffice('CWUL', 'CA_QC', ISSUED, ISSUED, { fetcher: ecccFetcher });
  assert.equal(eccc.state, 'ok');
  assert.equal(eccc.completeness, 'partial');
  assert.equal(eccc.reports.length, 0);

  const futureDoc = govDoc(9, { first_published_at: '2030-01-01T16:00:00Z' });
  const gov = await fetchGovUk(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.gov.uk/search/news-and-communications.atom': atomWithLinks(['/news/pilot9']),
      'https://www.gov.uk/api/content/news/pilot9': futureDoc,
    }),
  });
  assert.equal(gov.completeness, 'partial');
  assert.match(gov.diagnostics.join(' '), /excluded by timestamp/);

  const futureFeed = `<feed><author><name>NOAA</name></author>${atomEntry('urn:9', '2030-01-01T16:00:00Z', 'Tsunami Warning issued', 'Tsunami Warning in effect.')}</feed>`;
  const tsunami = await fetchTsunami(ISSUED, ISSUED, {
    fetcher: fetcherFrom({
      'https://www.tsunami.gov/events/xml/PHEBAtom.xml': futureFeed,
      'https://www.tsunami.gov/events/xml/PAAQAtom.xml': '<feed></feed>',
    }),
  });
  assert.equal(tsunami.completeness, 'partial');
});

test('qqz P2-1: publisher fetch streams the byte cap instead of buffering the whole body, and rejects non-text types and non-443 ports', async () => {
  const realFetch = globalThis.fetch;
  const chunk = new Uint8Array(256 * 1024).fill(97);
  const streamOf = (chunks, headers = {}) =>
    new Response(
      new ReadableStream({
        start(ctrl) {
          for (const c of chunks) ctrl.enqueue(c);
          ctrl.close();
        },
      }),
      { status: 200, headers },
    );
  try {
    globalThis.fetch = async () => streamOf([chunk, chunk, chunk]);
    const over = await safeFetchText('https://www.gov.uk/feed.atom', ['www.gov.uk'], 512_000);
    assert.match(over.error, /byte cap/);
    assert.equal(over.text, '');

    globalThis.fetch = async () => streamOf([new TextEncoder().encode('<feed/>')], { 'content-type': 'image/png' });
    const typed = await safeFetchText('https://www.gov.uk/feed.atom', ['www.gov.uk'], 512_000);
    assert.match(typed.error, /content-type/);

    await assert.rejects(safeFetchText('https://www.gov.uk:8443/feed.atom', ['www.gov.uk']), /Disallowed/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('qqz V5: monotonicIssued refuses to future-date an authority beyond verifier clock skew', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omniscope-issued-'));
  try {
    const future = new Date(Date.now() + 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    assert.throws(() => monotonicIssued({ epochChain: [{ issued: future }], priorGeneration: null }, dir), /clock/);
    const recent = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const issued = monotonicIssued({ epochChain: [{ issued: recent }], priorGeneration: null }, dir);
    assert.equal(typeof issued, 'string');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
