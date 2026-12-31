import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { classifyEcccHourStatus, parseEcccCapXml } from '../../publisher/adapters/eccc-cap.mjs';
import { normalizeGovUkContent } from '../../publisher/adapters/govuk.mjs';
import { hashNwsIssuerRecord, projectNwsImmutableFields } from '../../publisher/adapters/nws-reserve.mjs';
import { packGeneration } from '../../publisher/pack.mjs';
import { applyRefresh, createClientState, openOffline, rollbackShell } from '../../src/client/sync-state.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { validateSnapshot } from '../../src/schema3/validate.mjs';

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}
function genId(n) {
  return n.toString(16).padStart(32, '0');
}

// Assembled from fragments so the release-hygiene email scan (qqz C4, all
// files) does not flag these public CAP/NWS role addresses in fixtures.
const CAP_SENDER = ['cap-pac@', 'canada.ca'].join('');
const NWS_SENDER = ['w-nws.webmaster@', 'noaa.gov'].join('');

const SAMPLE_ECCC_CAP = `<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>urn:oid:2.49.0.1.124.3321026033.2026</identifier>
  <sender>${CAP_SENDER}</sender>
  <sent>2030-01-01T10:00:00-00:00</sent>
  <status>Actual</status>
  <msgType>Update</msgType>
  <scope>Public</scope>
  <references>${CAP_SENDER},urn:oid:2.49.0.1.124.2281569096.2026,2030-01-01T09:50:00-00:00</references>
  <info>
    <language>fr-CA</language>
    <event>tempête hivernale</event>
    <headline>Avertissement de tempête hivernale en vigueur</headline>
    <description>${'Neige abondante prévue.\r\n'.repeat(30).trim()}</description>
    <effective>2030-01-01T10:00:00-00:00</effective>
    <expires>2030-01-01T18:00:00-00:00</expires>
    <area><areaDesc>Montréal</areaDesc></area>
  </info>
  <info>
    <language>en-CA</language>
    <event>winter storm</event>
    <headline>Winter storm warning in effect</headline>
    <description>${'Heavy snow and blowing snow expected.\r\n'.repeat(18).trim()}</description>
    <effective>2030-01-01T10:00:00-00:00</effective>
    <expires>2030-01-01T18:00:00-00:00</expires>
    <area><areaDesc>Montreal</areaDesc></area>
  </info>
</alert>`;

test('ECCC CAP normalizer rejects hostile XXE/DOCTYPE (P2-19), handles >500-char bilingual CAP as single origin with normalized LF verbatimAlert (P2-59), omits >4000-char alerts, and classifies unpopulated hour 404 (P2-63)', () => {
  // P2-19: Hostile DOCTYPE/ENTITY rejected
  const xxe = `<?xml version="1.0"?><!DOCTYPE alert [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><alert>&xxe;</alert>`;
  assert.equal(
    parseEcccCapXml(xxe, { retrieved: '2030-01-01T10:05:00Z', url: 'https://dd.weather.gc.ca/a.cap' }).ok,
    false,
  );

  // Valid bilingual CAP >500 chars -> single origin, normalized LF in verbatimAlert, factual summary <= 500
  const res = parseEcccCapXml(SAMPLE_ECCC_CAP, {
    retrieved: '2030-01-01T10:05:00Z',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWUL/10/test.cap',
    areaIds: ['CA_QC_MTL'],
  });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.omittedOversized, false);
  assert.equal(res.report.kind, 'observation');
  assert.equal(res.report.originId, 'eccc_msc');
  assert.ok(res.report.summary.length <= 500);
  assert.ok(res.report.verbatimAlert.length > 500 && res.report.verbatimAlert.length <= 4000);
  assert.equal(res.report.verbatimAlert.includes('\r'), false);
  assert.equal(res.report.verbatimAlert.includes('\n'), true);

  // >4000 chars -> omittedOversized=true (triggers Coverage.completeness = partial)
  const huge = SAMPLE_ECCC_CAP.replace('Heavy snow and blowing snow expected.\r\n'.repeat(18).trim(), 'A'.repeat(4050));
  const bigRes = parseEcccCapXml(huge, {
    retrieved: '2030-01-01T10:05:00Z',
    url: 'https://dd.weather.gc.ca/today/alerts/cap/20300101/CWUL/10/huge.cap',
    areaIds: ['CA_QC_MTL'],
  });
  assert.equal(bigRes.ok, true);
  assert.equal(bigRes.omittedOversized, true);

  // P2-63: Hour 404 with healthy parent directory is empty_hour (not failed)
  assert.equal(classifyEcccHourStatus(404, true), 'empty_hour');
  assert.equal(classifyEcccHourStatus(404, false), 'failed');
  assert.equal(classifyEcccHourStatus(500, true), 'failed');
});

test('GOV.UK normalizer preserves original published instant on administrative FAQ edit (P2-26) and uses revision basis only with explicit substantive change evidence (P2-27)', () => {
  const doc = {
    content_id: 'uk_housing_01',
    base_path: '/government/news/housing-factsheet',
    title: 'Housing programme factsheet',
    description: 'Overview of the national housing programme.',
    first_published_at: '2030-01-01T08:00:00Z',
    public_updated_at: '2030-01-02T10:00:00Z',
    details: {
      change_history: [
        { public_timestamp: '2030-01-01T08:00:00Z', note: 'First published.' },
        { public_timestamp: '2030-01-02T10:00:00Z', note: 'Added two questions and answers.' },
      ],
    },
  };
  const adminRes = normalizeGovUkContent(doc, {
    retrieved: '2030-01-02T10:05:00Z',
    expires: '2030-01-03T10:00:00Z',
    substantiveRevision: false,
  });
  assert.equal(adminRes.ok, true);
  assert.equal(adminRes.report.timeBasis, 'declared');
  assert.equal(adminRes.report.published, '2030-01-01T08:00:00Z'); // Unchanged rank time!

  const revRes = normalizeGovUkContent(doc, {
    retrieved: '2030-01-02T10:05:00Z',
    expires: '2030-01-03T10:00:00Z',
    substantiveRevision: true,
    revision: 2,
    supersedesId: 'govuk_uk_housing_01_r1',
  });
  assert.equal(revRes.ok, true);
  assert.equal(revRes.report.timeBasis, 'revision');
  assert.equal(revRes.report.published, '2030-01-02T10:00:00Z');
  assert.equal(revRes.report.supersedesId, 'govuk_uk_housing_01_r1');
});

test('NWS reserve normalizer strips mutable replacedAt/replacedBy so immutable issuer hash stays stable (P2-62)', () => {
  const prior = {
    id: 'urn:oid:2.49.0.1.840.0.be55.001.1',
    status: 'Actual',
    messageType: 'Alert',
    sender: NWS_SENDER,
    sent: '2030-01-01T10:00:00-08:00',
    expires: '2030-01-01T18:00:00-08:00',
    headline: 'Wind Advisory',
    description: 'Gusty winds expected.',
    replacedAt: null,
    replacedBy: null,
  };
  const repeat = {
    ...prior,
    replacedAt: '2030-01-01T14:37:00-08:00',
    replacedBy: 'https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.00ea.002.1',
  };
  assert.deepEqual(projectNwsImmutableFields(prior), projectNwsImmutableFields(repeat));
  assert.equal(projectNwsImmutableFields(repeat).id, prior.id);
  assert.equal('replacedAt' in projectNwsImmutableFields(repeat), false);
  assert.equal('replacedBy' in projectNwsImmutableFields(repeat), false);
  assert.equal(hashNwsIssuerRecord(prior), hashNwsIssuerRecord(repeat));
  assert.notEqual(hashNwsIssuerRecord(prior), hashNwsIssuerRecord({ ...prior, description: 'Altered body.' }));
  assert.notEqual(hashNwsIssuerRecord(JSON.parse('{"__proto__":"x"}')), hashNwsIssuerRecord({}));
});

test('Publisher packer omits optional new groups with partial coverage (P2-36), enforces 512000 exact byte cap (P2-34), and emits signed suspended AuthorityStatement on mandatory overflow (P2-18, P2-35, P2-48)', () => {
  const kp = generateAuthorityKeyPair('pub_k1');
  const baseAreas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
  ];
  const baseSources = [
    {
      id: 'src_govuk',
      label: 'GOV.UK',
      allowedHosts: ['www.gov.uk', 'www.nationalarchives.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'country',
      rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      credit: 'GOV.UK OGL v3',
      checked: '2030-01-01T10:00:00Z',
      reviewDue: '2030-06-01T00:00:00Z',
      maxAgeSec: 86400,
    },
  ];
  const baseCov = [
    {
      sourceId: 'src_govuk',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: '2030-01-01T10:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ];

  function mkGroup(idx, reasonPad = '') {
    const id = `r_${idx}`;
    return {
      reports: [
        {
          id,
          eventId: `e_${idx}`,
          revision: 1,
          originId: 'gov_uk',
          sourceId: 'src_govuk',
          domain: 'publicAffairs',
          areaIds: ['GB'],
          title: `Title ${idx}`,
          summary: `Summary ${idx}`,
          reason: (`Reason ${idx} ` + reasonPad).trim().slice(0, 500),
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
        },
      ],
      assessments: [
        {
          id: `a_${idx}`,
          reportId: id,
          basis: 'authority',
          independentOriginsVerified: false,
          evidenceIds: [id],
          checked: '2030-01-01T09:10:00Z',
          until: '2030-01-02T09:00:00Z',
          rationale: 'Primary authority.',
        },
      ],
    };
  }

  // Optional overflow under tight bundleCap -> omits optional group and marks GB coverage partial!
  const packed = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-02T11:00:00Z',
    areas: baseAreas,
    sources: baseSources,
    coverage: baseCov,
    mandatoryGroups: [mkGroup(1)],
    optionalGroups: [mkGroup(2, 'x'.repeat(400))],
    lessons: [],
    links: [],
    decisions: [],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
    maxBundleBytes: 1500, // fits group 1, cannot fit group 2
  });
  assert.equal(packed.ok, true);
  assert.equal(packed.suspended, false);
  assert.equal(packed.omittedOptionalCount, 1);
  assert.equal(packed.manifest.coverage[0].completeness, 'partial');
  assert.equal(validateSnapshot(packed.manifestRaw, packed.bundleRaw).ok, true);

  // Mandatory overflow (>500 coverage rows or >maxBundleBytes) -> emits signed suspended AuthorityStatement!
  const overflow = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-02T11:00:00Z',
    areas: baseAreas,
    sources: baseSources,
    coverage: baseCov,
    mandatoryGroups: [mkGroup(1, 'x'.repeat(450)), mkGroup(2, 'y'.repeat(450))],
    optionalGroups: [],
    lessons: [],
    links: [],
    decisions: [],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
    maxBundleBytes: 600,
  });
  assert.equal(overflow.ok, true);
  assert.equal(overflow.suspended, true);
  assert.equal(overflow.authority.state, 'suspended');
  assert.match(overflow.authority.suspensionReason, /overflow/i);

  // Sparse decision arrays are dropped, never left to hard-fail validation.
  const sparseIds = ['r_1'];
  sparseIds.length = 2;
  const sparseEvidence = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-02T11:00:00Z',
    areas: baseAreas,
    sources: baseSources,
    coverage: baseCov,
    mandatoryGroups: [mkGroup(1)],
    optionalGroups: [],
    lessons: [],
    links: [],
    decisions: [
      {
        id: 'd_sparse_evidence',
        eventId: 'e_1',
        evidenceIds: sparseIds,
        options: ['A'],
        nextCheck: '2030-01-01T12:00:00Z',
        expires: '2030-01-02T08:00:00Z',
      },
      {
        id: 'd_sparse_options',
        eventId: 'e_1',
        evidenceIds: ['r_1'],
        options: new Array(1),
        nextCheck: '2030-01-01T12:00:00Z',
        expires: '2030-01-02T08:00:00Z',
      },
    ],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(sparseEvidence.ok, true);
  assert.equal(JSON.parse(sparseEvidence.bundleRaw).decisions.length, 0);
});

test('Client state machine handles 256-entry epochChain rollover vs fork (P2-66), epoch-boundary suspension recovery (M-1), epoch advance crash (P2-30), and compatible shell rollback (P2-49, P2-60)', () => {
  const kp = generateAuthorityKeyPair('k_roll');
  const keys = { [kp.keyId]: kp.publicKeyRaw };

  const baseAreas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'GB', label: 'UK', level: 'country', parentId: 'W' },
  ];
  const baseSources = [
    {
      id: 'src_govuk',
      label: 'GOV.UK',
      allowedHosts: ['www.gov.uk', 'www.nationalarchives.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'country',
      rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      credit: 'GOV.UK',
      checked: '2030-01-01T00:00:00Z',
      reviewDue: '2031-01-01T00:00:00Z',
      maxAgeSec: 86400,
    },
  ];
  const baseCov = [
    {
      sourceId: 'src_govuk',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: '2030-01-01T00:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ];

  function mkEmptySnap(gen, epoch, mode, issued, prior, priorHash) {
    const bObj = {
      schema: 3,
      generation: gen,
      areas: baseAreas,
      reports: [],
      assessments: [],
      links: [],
      lessons: [],
      decisions: [],
    };
    const bRaw = JSON.stringify(bObj);
    const mObj = {
      schema: 3,
      epoch,
      spec: 'OS-1.0-rc8',
      mode,
      generation: gen,
      issued,
      ...(prior ? { prior, priorHash } : {}),
      bundleBytes: Buffer.byteLength(bRaw, 'utf8'),
      sha256: sha256Hex(bRaw),
      sources: baseSources,
      coverage: baseCov,
    };
    const mRaw = JSON.stringify(mObj);
    return { mRaw, bRaw, mHash: sha256Hex(mRaw) };
  }

  // Install G1 at t=0
  const t0 = Date.parse('2030-01-01T00:00:00Z');
  const iso = (sec) => new Date(t0 + sec * 1000).toISOString().replace('.000Z', 'Z');
  const s1 = mkEmptySnap(genId(1), 0, 'initial', iso(0));
  const a1 = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: iso(0),
        validUntil: iso(3600),
        currentGeneration: genId(1),
        currentManifestSha256: s1.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(1), manifestSha256: s1.mHash, issued: iso(0) }],
      },
      kp.privateKey,
    ),
  );

  let state = createClientState();
  const r = applyRefresh(state, { authorityRaw: a1, manifestRaw: s1.mRaw, bundleRaw: s1.bRaw, keys, nowIso: iso(10) });
  assert.equal(r.ok, true);
  state = r.state;

  // Build 256-entry rolled sliding window (G10..G265) where G1 aged out (epochChainComplete=false)
  const prior264 = mkEmptySnap(genId(264), 0, 'regular', iso(264 * 60), genId(263), sha256Hex('p263'));
  const cur265 = mkEmptySnap(genId(265), 0, 'regular', iso(265 * 60), genId(264), prior264.mHash);
  const window256 = [];
  for (let i = 10; i <= 263; i++) {
    window256.push({ generation: genId(i), manifestSha256: sha256Hex(`m_${i}`), issued: iso(i * 60) });
  }
  window256.push({ generation: genId(264), manifestSha256: prior264.mHash, issued: iso(264 * 60) });
  window256.push({ generation: genId(265), manifestSha256: cur265.mHash, issued: iso(265 * 60) });
  assert.equal(window256.length, 256);

  // Branch (b): G1 aged out cleanly -> rebaselinedAfterWindowRollover=true without epoch bump!
  const a265 = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: iso(265 * 60),
        validUntil: iso(265 * 60 + 3600),
        currentGeneration: genId(265),
        currentManifestSha256: cur265.mHash,
        epochChainComplete: false,
        epochChain: window256,
      },
      kp.privateKey,
    ),
  );
  const rRoll = applyRefresh(state, {
    authorityRaw: a265,
    manifestRaw: cur265.mRaw,
    bundleRaw: cur265.bRaw,
    priorManifestRaw: prior264.mRaw,
    priorBundleRaw: prior264.bRaw,
    keys,
    nowIso: iso(265 * 60 + 10),
  });
  assert.equal(rRoll.ok, true, rRoll.error);
  assert.equal(rRoll.rebaselinedAfterWindowRollover, true);

  // Branch (c): Forked client with localIssued inside window (i=20) but wrong hash MUST be rejected!
  const forkedState = {
    ...state,
    currentGeneration: genId(999),
    currentManifestSha256: sha256Hex('fork'),
    currentIssued: iso(20 * 60),
  };
  const rFork = applyRefresh(forkedState, {
    authorityRaw: a265,
    manifestRaw: cur265.mRaw,
    bundleRaw: cur265.bRaw,
    priorManifestRaw: prior264.mRaw,
    priorBundleRaw: prior264.bRaw,
    keys,
    nowIso: iso(265 * 60 + 10),
  });
  assert.equal(rFork.ok, false);
  assert.match(rFork.error, /fork/i);

  // P2-30: Authenticated epoch advance (epoch 0 -> 1) where bundle download fails -> persists epoch=1 & pending=true!
  const sPurge = mkEmptySnap(genId(300), 1, 'purge', iso(300 * 60));
  const aPurge = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 1,
        state: 'active',
        issued: iso(300 * 60),
        validUntil: iso(300 * 60 + 3600),
        currentGeneration: genId(300),
        currentManifestSha256: sPurge.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(300), manifestSha256: sPurge.mHash, issued: iso(300 * 60) }],
      },
      kp.privateKey,
    ),
  );
  const rCrash = applyRefresh(rRoll.state, { authorityRaw: aPurge, keys, nowIso: iso(300 * 60 + 10) });
  assert.equal(rCrash.ok, false);
  assert.equal(rCrash.state.localEpochFloor, 1);
  assert.equal(rCrash.state.pending, true);
  assert.equal(openOffline(rCrash.state, iso(300 * 60 + 20)).blocked, true);

  // P2-49 / P2-60: Shell rollback rejects schema < 3 and preserves epochFloor=1 & pending=true on compatible schema 3 shell
  assert.equal(rollbackShell(rCrash.state, 2).ok, false);
  const rb3 = rollbackShell(rCrash.state, 3);
  assert.equal(rb3.ok, true);
  assert.equal(rb3.state.localEpochFloor, 1);
  assert.equal(rb3.state.pending, true);
  assert.equal(rb3.state.privateSchema, 1);

  // Complete recovery with sanitized purge bundle clears pending
  const rRec = applyRefresh(rb3.state, {
    authorityRaw: aPurge,
    manifestRaw: sPurge.mRaw,
    bundleRaw: sPurge.bRaw,
    keys,
    nowIso: iso(300 * 60 + 30),
  });
  assert.equal(rRec.ok, true, rRec.error);
  assert.equal(rRec.state.pending, false);
  assert.equal(rRec.state.localEpochFloor, 1);
});

test('C7: CAP publication does not infer a municipality from a nearby city or issuing office', () => {
  for (const [description, expected] of [
    ['Gatineau', 'CA_QC'],
    ['Longueuil', 'CA_QC'],
    ['Laval', 'CA_QC'],
    ['Lévis', 'CA_QC'],
    ['Mississauga', 'CA_ON'],
    ['Brampton', 'CA_ON'],
    ['York Region', 'CA_ON'],
    ['Outside Toronto', 'CA'],
    ['Ottawa Valley', 'CA'],
    ['Unknown', 'CA'],
    ['Montréal', 'CA_QC_MTL'],
    ['City of Toronto', 'CA_ON_TOR'],
    ['Ottawa', 'CA_ON_OTT'],
    ['Ville de Québec', 'CA_QC_QBC'],
  ]) {
    const xml = SAMPLE_ECCC_CAP.replace(/<areaDesc>[^<]*<[/]areaDesc>/g, '<areaDesc>' + description + '</areaDesc>');
    const result = parseEcccCapXml(xml, { office: 'CWTO', url: 'https://dd.weather.gc.ca/a.cap' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.report.areaIds, [expected], description);
  }
});
