import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { applyRefresh, createClientState, migrateLegacyCache, openOffline } from '../../src/client/sync-state.mjs';
import {
  generateAuthorityKeyPair,
  signAuthorityStatement,
  verifyAuthorityStatement,
} from '../../src/schema3/authority.mjs';
import { canonicalizeJcs, parseStrictJson } from '../../src/schema3/jcs.mjs';
import { projectSnapshot, validateSnapshot } from '../../src/schema3/validate.mjs';

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function genId(n) {
  return n.toString(16).padStart(32, '0');
}

function makeBaseBundle(generation, overrides = {}) {
  return {
    schema: 3,
    generation,
    areas: [
      { id: 'W', label: 'World', level: 'world' },
      { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
      { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
      { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
      { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
    ],
    reports: [
      {
        id: 'rep_wx1',
        eventId: 'evt_wx1',
        revision: 1,
        originId: 'eccc_msc',
        sourceId: 'src_eccc',
        domain: 'hazards',
        areaIds: ['CA_QC_MTL'],
        title: 'Freezing rain warning for Montreal',
        summary: 'Freezing rain warning | ECCC CWUL | Montreal | 2030-01-01T10:00:00Z to 2030-01-01T18:00:00Z',
        verbatimAlert: 'Freezing rain expected.\nSurfaces will become icy and slippery.',
        reason: 'Official primary weather warning affecting municipal transport.',
        url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWUL/10/test.cap',
        timeBasis: 'declared',
        occurred: '2030-01-01T10:00:00Z',
        published: '2030-01-01T10:00:00Z',
        retrieved: '2030-01-01T10:05:00Z',
        expires: '2030-01-01T18:00:00Z',
        kind: 'observation',
        issuerState: 'active',
        impact: 3,
        reach: 1,
      },
      {
        id: 'rep_uk1',
        eventId: 'evt_uk1',
        revision: 1,
        originId: 'gov_uk_mhclg',
        sourceId: 'src_govuk',
        domain: 'publicAffairs',
        areaIds: ['GB'],
        title: 'National housing policy release',
        summary: 'Official departmental release summarizing national housing measures.',
        reason: 'National policy announcement by primary department.',
        url: 'https://www.gov.uk/government/news/sample-release',
        timeBasis: 'declared',
        occurred: '2030-01-01T09:00:00Z',
        published: '2030-01-01T09:00:00Z',
        retrieved: '2030-01-01T09:10:00Z',
        expires: '2030-01-02T09:00:00Z',
        kind: 'observation',
        issuerState: 'active',
        impact: 2,
        reach: 2,
      },
    ],
    assessments: [
      {
        id: 'asmt_wx1',
        reportId: 'rep_wx1',
        basis: 'authority',
        independentOriginsVerified: false,
        evidenceIds: ['rep_wx1'],
        checked: '2030-01-01T10:10:00Z',
        until: '2030-01-01T18:00:00Z',
        rationale: 'Verified primary CAP authority ECCC MSC.',
      },
      {
        id: 'asmt_uk1',
        reportId: 'rep_uk1',
        basis: 'authority',
        independentOriginsVerified: false,
        evidenceIds: ['rep_uk1'],
        checked: '2030-01-01T10:10:00Z',
        until: '2030-01-02T09:00:00Z',
        rationale: 'Verified primary authority GOV.UK.',
      },
    ],
    links: [],
    lessons: [
      {
        id: 'fr_01',
        prompt: 'Bonjour, comment allez-vous?',
        model: 'Hello, how are you?',
        level: 'beginner',
        credit: 'OmniScope bundled starter lesson',
      },
    ],
    decisions: [
      {
        id: 'dec_wx1',
        eventId: 'evt_wx1',
        evidenceIds: ['rep_wx1'],
        options: ['Check road conditions before travel'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-01T18:00:00Z',
      },
    ],
    ...overrides,
  };
}

function makeBaseManifest(generation, bundleJson, overrides = {}) {
  const bundleBytes = Buffer.byteLength(bundleJson, 'utf8');
  return {
    schema: 3,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: 'initial',
    generation,
    issued: '2030-01-01T11:00:00Z',
    bundleBytes,
    sha256: sha256Hex(bundleJson),
    sources: [
      {
        id: 'src_eccc',
        label: 'ECCC MSC CAP',
        allowedHosts: ['dd.weather.gc.ca', 'eccc-msc.github.io'],
        isPrimaryAuthority: true,
        reportingGranularity: 'subdivision',
        rightsURL: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
        credit: 'Environment and Climate Change Canada',
        checked: '2030-01-01T10:05:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
      {
        id: 'src_govuk',
        label: 'GOV.UK News',
        allowedHosts: ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'],
        isPrimaryAuthority: true,
        reportingGranularity: 'country',
        rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
        credit: 'GOV.UK / Open Government Licence v3',
        checked: '2030-01-01T10:05:00Z',
        reviewDue: '2030-06-01T00:00:00Z',
        maxAgeSec: 86400,
      },
    ],
    coverage: [
      {
        sourceId: 'src_eccc',
        areaId: 'CA_QC',
        domain: 'hazards',
        checked: '2030-01-01T10:05:00Z',
        state: 'ok',
        completeness: 'complete',
      },
      {
        sourceId: 'src_govuk',
        areaId: 'GB',
        domain: 'publicAffairs',
        checked: '2030-01-01T10:05:00Z',
        state: 'ok',
        completeness: 'complete',
      },
    ],
    ...overrides,
  };
}

test('JCS canonicalization sorts keys lexicographically and strict JSON rejects duplicate keys', () => {
  assert.equal(canonicalizeJcs({ b: 1, a: { d: true, c: [2, 1] } }), '{"a":{"c":[2,1],"d":true},"b":1}');
  const dup = parseStrictJson('{"a":1,"a":2}', 1024);
  assert.equal(dup.ok, false);
  const big = parseStrictJson('{"a":"' + 'x'.repeat(200) + '"}', 100);
  assert.equal(big.ok, false);
});

test('AuthorityStatement Ed25519 signing and verification enforce JCS preimage, canonical 86-char base64url, <=48h freshness, and fullness invariant', () => {
  const kp = generateAuthorityKeyPair('key_2030_01');
  const g1 = genId(1);
  const b1 = JSON.stringify(makeBaseBundle(g1));
  const m1 = JSON.stringify(makeBaseManifest(g1, b1));
  const m1Hash = sha256Hex(m1);

  const stmt = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-02T11:00:00Z',
      currentGeneration: g1,
      currentManifestSha256: m1Hash,
      epochChainComplete: true,
      epochChain: [{ generation: g1, manifestSha256: m1Hash, issued: '2030-01-01T11:00:00Z' }],
    },
    kp.privateKey,
  );

  assert.match(stmt.signature, /^[A-Za-z0-9_-]{85}[AQgw]$/);

  const ok = verifyAuthorityStatement(JSON.stringify(stmt), { [kp.keyId]: kp.publicKeyRaw }, '2030-01-01T12:00:00Z');
  assert.equal(ok.ok, true);

  // Tampered payload fails signature
  const tampered = { ...stmt, epoch: 1 };
  assert.equal(
    verifyAuthorityStatement(JSON.stringify(tampered), { [kp.keyId]: kp.publicKeyRaw }, '2030-01-01T12:00:00Z').ok,
    false,
  );

  // Non-canonical 86th base64url character fails (P2-65)
  const badPad = { ...stmt, signature: stmt.signature.slice(0, 85) + 'B' };
  assert.equal(
    verifyAuthorityStatement(JSON.stringify(badPad), { [kp.keyId]: kp.publicKeyRaw }, '2030-01-01T12:00:00Z').ok,
    false,
  );

  // validUntil > 48h after issued fails (P2-65)
  const tooLong = signAuthorityStatement(
    {
      ...stmt,
      validUntil: '2030-01-03T11:00:01Z',
    },
    kp.privateKey,
  );
  assert.equal(
    verifyAuthorityStatement(JSON.stringify(tooLong), { [kp.keyId]: kp.publicKeyRaw }, '2030-01-01T12:00:00Z').ok,
    false,
  );

  // epochChainComplete === false with len < 256 fails (P2-66 / RC7 H1)
  const badFull = signAuthorityStatement(
    {
      ...stmt,
      epochChainComplete: false,
    },
    kp.privateKey,
  );
  assert.equal(
    verifyAuthorityStatement(JSON.stringify(badFull), { [kp.keyId]: kp.publicKeyRaw }, '2030-01-01T12:00:00Z').ok,
    false,
  );
});

test('Schema 3 snapshot validation enforces verbatimAlert LF rule, ReportingGranularity, strict active-tip Assessments, and Decision bounds', () => {
  const g1 = genId(1);
  const bObj = makeBaseBundle(g1);
  const bJson = JSON.stringify(bObj);
  const mObj = makeBaseManifest(g1, bJson);
  const mJson = JSON.stringify(mObj);

  const ok = validateSnapshot(mJson, bJson);
  assert.equal(ok.ok, true, ok.error);

  // Projection at 12:00Z includes wx1 and uk1 in World, wx1 in CA_QC_MTL via subdivision ancestor coverage!
  const proj = projectSnapshot(ok.manifest, ok.bundle, '2030-01-01T12:00:00Z', 'CA_QC_MTL');
  assert.equal(proj.ok, true);
  assert.deepEqual(proj.world, ['evt_wx1', 'evt_uk1']);
  assert.deepEqual(proj.place, ['evt_wx1']);
  assert.equal(proj.decisions.length, 1);

  // P2-58: Clock skew >5 min behind issued fails closed
  const skewed = projectSnapshot(ok.manifest, ok.bundle, '2030-01-01T10:54:59Z', 'CA_QC_MTL');
  assert.equal(skewed.unknownTime, true);
  assert.deepEqual(skewed.world, []);
  assert.deepEqual(skewed.decisions, []);

  // P2-59: \n rejected outside verbatimAlert, \r rejected inside verbatimAlert, non-hazard verbatimAlert rejected
  const lfInTitle = makeBaseBundle(g1);
  lfInTitle.reports[0].title = 'Line1\nLine2';
  const lfJson = JSON.stringify(lfInTitle);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, lfJson)), lfJson).ok, false);

  const crInVerbatim = makeBaseBundle(g1);
  crInVerbatim.reports[0].verbatimAlert = 'Line1\r\nLine2';
  const crJson = JSON.stringify(crInVerbatim);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, crJson)), crJson).ok, false);

  const nonHazVerbatim = makeBaseBundle(g1);
  nonHazVerbatim.reports[1].verbatimAlert = 'Not allowed on publicAffairs';
  const nhJson = JSON.stringify(nonHazVerbatim);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, nhJson)), nhJson).ok, false);

  // P2-57: Coverage row coarser than Source.reportingGranularity rejected atomically
  const badGranM = makeBaseManifest(g1, bJson);
  badGranM.coverage[0].areaId = 'CA'; // country is coarser than subdivision
  assert.equal(validateSnapshot(JSON.stringify(badGranM), bJson).ok, false);

  // P2-67 / RC8 M-3: Assessment on issuerState === 'disputed' tip forbidden
  const dispB = makeBaseBundle(g1);
  dispB.reports[0].issuerState = 'disputed';
  const dispJson = JSON.stringify(dispB);
  const disputedResult = validateSnapshot(JSON.stringify(makeBaseManifest(g1, dispJson)), dispJson);
  assert.equal(disputedResult.ok, false);
  assert.match(disputedResult.error, /Assessment forbidden.*issuer-disputed/);

  // P2-68: Decision.expires > evidence.expires, nextCheck < issued, and nextCheck > expires rejected atomically
  const badDecB = makeBaseBundle(g1);
  badDecB.decisions[0].expires = '2030-01-01T18:00:01Z';
  const bdJson = JSON.stringify(badDecB);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, bdJson)), bdJson).ok, false);

  const earlyCheckB = makeBaseBundle(g1);
  earlyCheckB.decisions[0].nextCheck = '2030-01-01T10:59:59Z';
  const ecJson = JSON.stringify(earlyCheckB);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, ecJson)), ecJson).ok, false);

  const lateCheckB = makeBaseBundle(g1);
  lateCheckB.decisions[0].nextCheck = '2030-01-01T18:00:01Z';
  const lcJson = JSON.stringify(lateCheckB);
  assert.equal(validateSnapshot(JSON.stringify(makeBaseManifest(g1, lcJson)), lcJson).ok, false);

  // P2-67: Forecast cannot corroborate an observation
  const kindMismatchB = makeBaseBundle(g1);
  const fcst = {
    ...kindMismatchB.reports[0],
    id: 'rep_fcst_corrob',
    originId: 'org_fcst',
    kind: 'forecast',
    validFrom: '2030-01-01T10:00:00Z',
    validTo: '2030-01-01T19:00:00Z',
  };
  delete fcst.occurred;
  kindMismatchB.reports.push(fcst);
  kindMismatchB.assessments[0] = {
    ...kindMismatchB.assessments[0],
    basis: 'corroborated',
    independentOriginsVerified: true,
    evidenceIds: ['rep_wx1', 'rep_fcst_corrob'],
  };
  kindMismatchB.assessments.push({
    ...kindMismatchB.assessments[0],
    id: 'asmt_fcst',
    reportId: 'rep_fcst_corrob',
    basis: 'unverified',
    independentOriginsVerified: false,
    evidenceIds: [],
  });
  const kmJson = JSON.stringify(kindMismatchB);
  const kmRes = validateSnapshot(JSON.stringify(makeBaseManifest(g1, kmJson)), kmJson);
  assert.equal(kmRes.ok, false);
  assert.match(kmRes.error, /Report\.kind/);

  // P2-48: >500 coverage rows rejected atomically by validateSnapshot (compact rows keep manifest <= 64000 bytes)
  const overCovM = makeBaseManifest(g1, bJson);
  overCovM.coverage = Array.from({ length: 501 }, () => ({}));
  const overCovRes = validateSnapshot(JSON.stringify(overCovM), bJson);
  assert.equal(overCovRes.ok, false);
  assert.match(overCovRes.error, /coverage cap/i);
});

test('Offline 3-origin corroboration keeps confirmed when 1 of 3 expires while Decision suppresses immediately (P2-56)', () => {
  const g1 = genId(1);
  const bObj = makeBaseBundle(g1, {
    reports: [
      {
        id: 'rA',
        eventId: 'evt1',
        revision: 1,
        originId: 'orgA',
        sourceId: 'src_govuk',
        domain: 'publicAffairs',
        areaIds: ['GB'],
        title: 'Claim A',
        summary: 'Summary A',
        reason: 'Reason A',
        url: 'https://www.gov.uk/a',
        timeBasis: 'declared',
        occurred: '2030-01-01T09:00:00Z',
        published: '2030-01-01T09:00:00Z',
        retrieved: '2030-01-01T09:05:00Z',
        expires: '2030-01-01T18:00:00Z',
        kind: 'observation',
        issuerState: 'active',
        impact: 3,
        reach: 2,
      },
      {
        id: 'rB',
        eventId: 'evt1',
        revision: 1,
        originId: 'orgB',
        sourceId: 'src_govuk',
        domain: 'publicAffairs',
        areaIds: ['GB'],
        title: 'Claim B',
        summary: 'Summary B',
        reason: 'Reason B',
        url: 'https://www.gov.uk/b',
        timeBasis: 'declared',
        occurred: '2030-01-01T09:00:00Z',
        published: '2030-01-01T09:00:00Z',
        retrieved: '2030-01-01T09:05:00Z',
        expires: '2030-01-01T13:00:00Z',
        kind: 'observation',
        issuerState: 'active',
        impact: 2,
        reach: 2,
      },
      {
        id: 'rC',
        eventId: 'evt1',
        revision: 1,
        originId: 'orgC',
        sourceId: 'src_govuk',
        domain: 'publicAffairs',
        areaIds: ['GB'],
        title: 'Claim C',
        summary: 'Summary C',
        reason: 'Reason C',
        url: 'https://www.gov.uk/c',
        timeBasis: 'declared',
        occurred: '2030-01-01T09:00:00Z',
        published: '2030-01-01T09:00:00Z',
        retrieved: '2030-01-01T09:05:00Z',
        expires: '2030-01-01T18:00:00Z',
        kind: 'observation',
        issuerState: 'active',
        impact: 2,
        reach: 2,
      },
    ],
    assessments: [
      {
        id: 'aA',
        reportId: 'rA',
        basis: 'corroborated',
        independentOriginsVerified: true,
        evidenceIds: ['rA', 'rB', 'rC'],
        checked: '2030-01-01T10:00:00Z',
        until: '2030-01-01T18:00:00Z',
        rationale: 'Three independent origins verified.',
      },
      {
        id: 'aB',
        reportId: 'rB',
        basis: 'corroborated',
        independentOriginsVerified: true,
        evidenceIds: ['rB', 'rA'],
        checked: '2030-01-01T10:00:00Z',
        until: '2030-01-01T13:00:00Z',
        rationale: 'Corroborated by orgA.',
      },
      {
        id: 'aC',
        reportId: 'rC',
        basis: 'corroborated',
        independentOriginsVerified: true,
        evidenceIds: ['rC', 'rA'],
        checked: '2030-01-01T10:00:00Z',
        until: '2030-01-01T18:00:00Z',
        rationale: 'Corroborated by orgA.',
      },
    ],
    decisions: [
      {
        id: 'd1',
        eventId: 'evt1',
        evidenceIds: ['rA', 'rB'],
        options: ['Monitor updates'],
        nextCheck: '2030-01-01T12:30:00Z',
        expires: '2030-01-01T13:00:00Z',
      },
    ],
  });
  const bJson = JSON.stringify(bObj);
  const mObj = makeBaseManifest(g1, bJson);
  mObj.sources[1].isPrimaryAuthority = false;
  const ok = validateSnapshot(JSON.stringify(mObj), bJson);
  assert.equal(ok.ok, true, ok.error);

  // At 12:00Z: corroborated and decision active
  const p1 = projectSnapshot(ok.manifest, ok.bundle, '2030-01-01T12:00:00Z', 'GB');
  assert.deepEqual(p1.world, ['evt1']);
  assert.equal(p1.decisions.length, 1);

  // At 13:00Z: rB expired -> rA STILL corroborated via rA + rC (>=2 origins), Decision suppressed!
  const p2 = projectSnapshot(ok.manifest, ok.bundle, '2030-01-01T13:00:00Z', 'GB');
  assert.deepEqual(p2.world, ['evt1']);
  assert.equal(p2.decisions.length, 0);
});

test('Client sync state enforces Decision 1A offline view, pre-suspension replay defense, epoch-boundary recovery (M-1), and legacy quarantine (P2-52, P2-53, P2-65)', () => {
  // Legacy schema 1 & 2 quarantine (P2-32, P2-53)
  assert.equal(migrateLegacyCache({ schema: 1 }).quarantined, true);
  assert.equal(migrateLegacyCache({ schema: 2 }).quarantined, true);

  const kp = generateAuthorityKeyPair('k1');
  const keys = { [kp.keyId]: kp.publicKeyRaw };
  let state = createClientState();

  const g1 = genId(1);
  const b1 = JSON.stringify(makeBaseBundle(g1));
  const m1 = JSON.stringify(makeBaseManifest(g1, b1, { issued: '2030-01-01T11:00:00Z' }));
  const m1Hash = sha256Hex(m1);
  const a1 = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T11:00:00Z',
        validUntil: '2030-01-02T11:00:00Z',
        currentGeneration: g1,
        currentManifestSha256: m1Hash,
        epochChainComplete: true,
        epochChain: [{ generation: g1, manifestSha256: m1Hash, issued: '2030-01-01T11:00:00Z' }],
      },
      kp.privateKey,
    ),
  );

  const r1 = applyRefresh(state, {
    authorityRaw: a1,
    manifestRaw: m1,
    bundleRaw: b1,
    keys,
    nowIso: '2030-01-01T11:05:00Z',
  });
  assert.equal(r1.ok, true, r1.error);
  state = r1.state;

  // Decision 1A / P2-52: Offline open >=6h later & unauthenticated refresh failure retain dated snapshot without setting pending!
  const off = openOffline(state, '2030-01-01T20:00:00Z');
  assert.equal(off.blocked, false);
  assert.equal(off.datedOffline, true);
  assert.equal(state.pending, false);

  const netErr = applyRefresh(state, { transportError: 'TIMEOUT', keys, nowIso: '2030-01-01T20:05:00Z' });
  assert.equal(netErr.ok, false);
  assert.equal(netErr.state.pending, false);
  assert.equal(openOffline(netErr.state, '2030-01-01T20:06:00Z').blocked, false);

  // Authenticated suspension sets pending=true, hides public bytes, and records suspendedAt + suspendedAtEpochBoundary=false (RC8 M-1)
  const aSusp = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'suspended',
        issued: '2030-01-01T12:00:00Z',
        validUntil: '2030-01-02T12:00:00Z',
        epochChainComplete: true,
        epochChain: [{ generation: g1, manifestSha256: m1Hash, issued: '2030-01-01T11:00:00Z' }],
        suspensionReason: 'Mandatory coverage overflow',
      },
      kp.privateKey,
    ),
  );
  const rSusp = applyRefresh(state, { authorityRaw: aSusp, keys, nowIso: '2030-01-01T12:05:00Z' });
  assert.equal(rSusp.ok, true);
  state = rSusp.state;
  assert.equal(state.pending, true);
  assert.equal(state.suspendedAtEpochBoundary, false);
  assert.equal(openOffline(state, '2030-01-01T12:06:00Z').blocked, true);

  // RC7 H2 / P2-65: Replaying pre-suspension signed AuthorityStatement a1 within 48h MUST fail and keep pending=true!
  const replay = applyRefresh(state, {
    authorityRaw: a1,
    manifestRaw: m1,
    bundleRaw: b1,
    keys,
    nowIso: '2030-01-01T12:10:00Z',
  });
  assert.equal(replay.ok, false);
  assert.equal(replay.state.pending, true);
});

function auditSnapshot(bundle, configure = () => {}) {
  const raw = JSON.stringify(bundle);
  const manifest = makeBaseManifest(bundle.generation, raw);
  configure(manifest);
  return validateSnapshot(JSON.stringify(manifest), raw);
}
test('C4 thirty syndicated formats do not establish independent corroboration', () => {
  const bundle = makeBaseBundle(genId(1));
  const original = bundle.reports[1];
  const copies = Array.from({ length: 30 }, (_, i) => ({
    ...original,
    id: 'copy_' + i,
    url: original.url + '/' + i + (i % 2 ? '.pdf' : '.html'),
  }));
  bundle.reports.push(...copies);
  const rejected = auditSnapshot(bundle);
  assert.match(rejected.error, /Duplicate .*revision/);
  for (const copy of copies) copy.originId = 'unknown_' + copy.id;
  bundle.assessments[1] = {
    ...bundle.assessments[1],
    basis: 'corroborated',
    independentOriginsVerified: true,
    evidenceIds: [original.id, ...copies.map((c) => c.id)],
  };
  assert.match(auditSnapshot(bundle).error, /unknown_ origin/);
});
test('C4 partial coverage supports known reports only, unknown areas never inherit', () => {
  const bundle = makeBaseBundle(genId(1));
  const partial = auditSnapshot(bundle, (m) => {
    m.coverage[0].completeness = 'partial';
  });
  assert.equal(partial.ok, true, partial.error);
  const view = projectSnapshot(partial.manifest, partial.bundle, '2030-01-01T12:00:00Z', 'CA_QC_MTL');
  assert.deepEqual(view.place, ['evt_wx1']);
  assert.equal(partial.manifest.coverage[0].completeness, 'partial');
  assert.equal(projectSnapshot(partial.manifest, partial.bundle, '2030-01-01T12:00:00Z', 'missing').ok, false);
  bundle.reports[0].areaIds = ['missing'];
  assert.match(auditSnapshot(bundle).error, /area/i);
});
test('C4 loss of assessment support suppresses advice before the independent decision cutoff', () => {
  const bundle = makeBaseBundle(genId(1));
  bundle.assessments[0].until = '2030-01-01T12:00:00Z';
  const data = auditSnapshot(bundle);
  assert.equal(data.ok, true, data.error);
  const bytes = JSON.stringify(data.bundle);
  for (const [time, count] of [
    ['11:59:59', 1],
    ['12:00:00', 0],
    ['12:00:01', 0],
  ]) {
    const view = projectSnapshot(data.manifest, data.bundle, '2030-01-01T' + time + 'Z', 'CA_QC_MTL');
    assert.equal(view.decisions.length, count);
    assert.equal(view.place.length, count);
    assert.equal(JSON.stringify(data.bundle), bytes);
  }
});
test('C4 two-sided contradiction suppresses advice and clears when counterevidence expires', () => {
  const bundle = makeBaseBundle(genId(1));
  const other = {
    ...bundle.reports[0],
    eventId: 'evt_counter',
    id: 'counter',
    title: 'Opposing fixture',
    summary: 'Opposing fixture',
    expires: '2030-01-01T13:00:00Z',
  };
  bundle.reports.push(other);
  bundle.assessments.push({
    ...bundle.assessments[0],
    id: 'a_counter',
    reportId: other.id,
    evidenceIds: [other.id],
    until: other.expires,
  });
  bundle.links.push({
    fromEventId: 'evt_wx1',
    toEventId: other.eventId,
    relation: 'contradicts',
    evidenceIds: ['rep_wx1', 'counter'],
    explanation: 'Synthetic conflicting reports.',
  });
  const data = auditSnapshot(bundle);
  assert.equal(data.ok, true, data.error);
  const bytes = JSON.stringify(data.bundle);
  const view = (t) => projectSnapshot(data.manifest, data.bundle, '2030-01-01T' + t + 'Z', 'CA_QC_MTL');
  const disputed = view('12:59:59');
  assert.deepEqual([...disputed.disputed].sort(), ['evt_counter', 'evt_wx1']);
  assert.deepEqual(disputed.place, []);
  assert.deepEqual(disputed.decisions, []);
  const clear = view('13:00:00');
  assert.deepEqual(clear.disputed, []);
  assert.deepEqual(clear.place, ['evt_wx1']);
  assert.equal(clear.decisions.length, 1);
  assert.equal(JSON.stringify(data.bundle), bytes);
});
test('C4 uncovered known area stays unverified and explicit dispute survives expired contradiction', () => {
  const bundle = makeBaseBundle(genId(1));
  bundle.areas.push({ id: 'CA_ON', label: 'Ontario', level: 'subdivision', parentId: 'CA' });
  const uncovered = {
    ...bundle.reports[0],
    id: 'rep_on1',
    eventId: 'evt_on1',
    areaIds: ['CA_ON'],
    title: 'Uncovered Ontario fixture',
  };
  bundle.reports.push(uncovered);
  bundle.assessments.push({
    ...bundle.assessments[0],
    id: 'asmt_on1',
    reportId: uncovered.id,
    evidenceIds: [uncovered.id],
  });
  assert.match(auditSnapshot(bundle).error, /covered evidence/);
  bundle.assessments[bundle.assessments.length - 1] = {
    ...bundle.assessments[bundle.assessments.length - 1],
    basis: 'unverified',
    evidenceIds: [],
  };

  // Explicit disputed assessment on evt_wx1 paired with a shorter-lived contradicts link (P2-12)
  const alt = {
    ...bundle.reports[0],
    id: 'rep_wx1_alt',
    originId: 'org_alt',
    title: 'Conflicting origin report',
    expires: '2030-01-01T15:00:00Z',
  };
  const counter = {
    ...bundle.reports[0],
    eventId: 'evt_counter2',
    id: 'counter2',
    title: 'Short opposing event',
    expires: '2030-01-01T13:00:00Z',
  };
  bundle.reports.push(alt, counter);
  bundle.assessments[0] = {
    ...bundle.assessments[0],
    basis: 'disputed',
    evidenceIds: [alt.id],
  };
  bundle.assessments.push(
    {
      ...bundle.assessments[0],
      id: 'asmt_alt',
      reportId: alt.id,
      basis: 'unverified',
      evidenceIds: [],
      until: alt.expires,
    },
    {
      ...bundle.assessments[0],
      id: 'asmt_counter2',
      reportId: counter.id,
      basis: 'authority',
      evidenceIds: [counter.id],
      until: counter.expires,
    },
  );
  bundle.links.push({
    fromEventId: 'evt_wx1',
    toEventId: counter.eventId,
    relation: 'contradicts',
    evidenceIds: ['rep_wx1', counter.id],
    explanation: 'Synthetic cross-event conflict alongside explicit dispute.',
  });

  // A3 (MPES §6): a Decision citing disputed-basis evidence fails validation outright.
  const withDecision = auditSnapshot(bundle);
  assert.equal(withDecision.ok, false);
  assert.match(withDecision.error, /Decision evidence lacks a current authority\/corroborated assessment/);
  bundle.decisions = [];

  const data = auditSnapshot(bundle);
  assert.equal(data.ok, true, data.error);
  const bytes = JSON.stringify(data.bundle);
  const at12 = projectSnapshot(data.manifest, data.bundle, '2030-01-01T12:00:00Z', 'CA_ON');
  assert.deepEqual(at12.place, []);
  assert.equal(at12.world.includes('evt_on1'), false);
  assert.deepEqual([...at12.disputed].sort(), ['evt_counter2', 'evt_wx1']);
  assert.deepEqual(at12.decisions, []);

  // At 13:00Z counter2 expires -> contradicts link drops, explicit dispute on evt_wx1 remains
  const at13 = projectSnapshot(data.manifest, data.bundle, '2030-01-01T13:00:00Z', 'CA_QC_MTL');
  assert.deepEqual(at13.disputed, ['evt_wx1']);
  assert.deepEqual(at13.place, []);
  assert.deepEqual(at13.decisions, []);

  // At 15:00Z alt expires -> explicit dispute degrades to unverified (never silently confirmed)
  const at15 = projectSnapshot(data.manifest, data.bundle, '2030-01-01T15:00:00Z', 'CA_QC_MTL');
  assert.deepEqual(at15.disputed, []);
  assert.deepEqual(at15.place, []);
  assert.deepEqual(at15.decisions, []);
  assert.equal(JSON.stringify(data.bundle), bytes);
});

test('P2 projection threads current-window forecasts and excludes future windows', () => {
  const g1 = genId(1);
  const forecastReport = (validFrom, validTo, expires) => ({
    id: 'rep_fc1',
    eventId: 'evt_fc1',
    revision: 1,
    originId: 'eccc_msc',
    sourceId: 'src_eccc',
    domain: 'hazards',
    areaIds: ['CA_QC_MTL'],
    title: 'Outlook: freezing rain risk developing overnight in Montreal',
    summary: 'Forecast outlook for potential freezing rain overnight; kept separate from observed headlines.',
    reason: 'Forecast weather outlook requiring separate non-headline display.',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWUL/10/outlook.cap',
    timeBasis: 'declared',
    published: '2030-01-01T10:30:00Z',
    retrieved: '2030-01-01T11:00:00Z',
    expires,
    validFrom,
    validTo,
    kind: 'forecast',
    issuerState: 'active',
    impact: 2,
    reach: 1,
  });
  const forecastAssessment = {
    id: 'asmt_fc1',
    reportId: 'rep_fc1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_fc1'],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-01T18:00:00Z',
    rationale: 'Primary ECCC weather outlook.',
  };

  const currentBundle = makeBaseBundle(g1);
  currentBundle.reports.push(forecastReport('2030-01-01T11:00:00Z', '2030-01-01T14:00:00Z', '2030-01-01T13:30:00Z'));
  currentBundle.assessments.push(forecastAssessment);
  const currentJson = JSON.stringify(currentBundle);
  const current = validateSnapshot(JSON.stringify(makeBaseManifest(g1, currentJson)), currentJson);
  assert.equal(current.ok, true, current.error);
  const proj = projectSnapshot(current.manifest, current.bundle, '2030-01-01T12:00:00Z', 'CA_QC_MTL');
  assert.equal(proj.ok, true, proj.error);
  assert.deepEqual(proj.world, ['evt_wx1', 'evt_uk1']);
  assert.deepEqual(proj.forecast, ['rep_fc1']);

  const futureBundle = makeBaseBundle(g1);
  futureBundle.reports.push(forecastReport('2030-01-01T13:00:00Z', '2030-01-01T16:00:00Z', '2030-01-01T15:00:00Z'));
  futureBundle.assessments.push(forecastAssessment);
  const futureJson = JSON.stringify(futureBundle);
  const future = validateSnapshot(JSON.stringify(makeBaseManifest(g1, futureJson)), futureJson);
  assert.equal(future.ok, true, future.error);
  const futureProj = projectSnapshot(future.manifest, future.bundle, '2030-01-01T12:00:00Z', 'CA_QC_MTL');
  assert.equal(futureProj.ok, true, futureProj.error);
  assert.deepEqual(futureProj.forecast, []);

  // Multi-origin same event: confirmed A (impact 2) is the representative,
  // not unverified B (impact 3) — projection returns A's report id.
  const multiBundle = makeBaseBundle(g1);
  multiBundle.reports.push(forecastReport('2030-01-01T11:00:00Z', '2030-01-01T14:00:00Z', '2030-01-01T13:30:00Z'));
  multiBundle.reports.push({
    ...forecastReport('2030-01-01T11:00:00Z', '2030-01-01T14:00:00Z', '2030-01-01T13:30:00Z'),
    id: 'rep_fc2',
    originId: 'eccc_msc_alt',
    impact: 3,
  });
  multiBundle.assessments.push(forecastAssessment, {
    id: 'asmt_fc2',
    reportId: 'rep_fc2',
    basis: 'unverified',
    independentOriginsVerified: false,
    evidenceIds: [],
    checked: '2030-01-01T10:30:00Z',
    until: '2030-01-01T18:00:00Z',
    rationale: 'Unverified alternate outlook.',
  });
  const multiJson = JSON.stringify(multiBundle);
  const multi = validateSnapshot(JSON.stringify(makeBaseManifest(g1, multiJson)), multiJson);
  assert.equal(multi.ok, true, multi.error);
  const multiProj = projectSnapshot(multi.manifest, multi.bundle, '2030-01-01T12:00:00Z', 'CA_QC_MTL');
  assert.equal(multiProj.ok, true, multiProj.error);
  assert.deepEqual(multiProj.forecast, ['rep_fc1']);
});
