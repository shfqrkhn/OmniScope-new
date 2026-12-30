import assert from 'node:assert/strict';
import test from 'node:test';
import { packGeneration } from '../../publisher/pack.mjs';
import { applyRefresh, createClientState, openOffline, rollbackShell } from '../../src/client/sync-state.mjs';
import { applyRefreshWeb } from '../../src/client/web-sync.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { projectSnapshot } from '../../src/schema3/validate-core.mjs';

const SPEC = 'OS-1.0-rc8';
const AREAS = [
  { id: 'W', label: 'World', level: 'world' },
  { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
];
const SOURCES = [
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
const COVERAGE = [
  {
    sourceId: 'src_govuk',
    areaId: 'GB',
    domain: 'publicAffairs',
    checked: '2030-01-01T10:00:00Z',
    state: 'ok',
    completeness: 'complete',
  },
];

function genId(n) {
  return String(n).padStart(32, '0');
}

function mkGroup(idx, issuedBase = '2030-01-01T09:00:00Z', expires = '2030-01-02T09:00:00Z', pad = '') {
  const id = `rep_${idx}`;
  return {
    reports: [
      {
        id,
        eventId: `evt_${idx}`,
        revision: 1,
        originId: 'gov_uk',
        sourceId: 'src_govuk',
        domain: 'publicAffairs',
        areaIds: ['GB'],
        title: `Synthetic release ${idx}`,
        summary: `Summary ${idx}.`,
        reason: `Reason ${idx} ${pad}`.trim().slice(0, 500),
        url: `https://www.gov.uk/government/news/c6-${idx}`,
        timeBasis: 'declared',
        occurred: issuedBase,
        published: issuedBase,
        retrieved: issuedBase,
        expires,
        kind: 'observation',
        issuerState: 'active',
        impact: 2,
        reach: 2,
      },
    ],
    assessments: [
      {
        id: `asmt_${idx}`,
        reportId: id,
        basis: 'authority',
        independentOriginsVerified: false,
        evidenceIds: [id],
        checked: issuedBase,
        until: expires,
        rationale: 'Primary authority.',
      },
    ],
  };
}

function nodeKeys(...kps) {
  return Object.fromEntries(kps.map((k) => [k.keyId, k.publicKeyRaw]));
}
function webKeys(...kps) {
  return Object.fromEntries(kps.map((k) => [k.keyId, k.publicKeyRaw.toString('hex')]));
}

test('C6 capacity drill: optional overflow marks partial; mandatory overflow suspends clean and returning clients', () => {
  const kp = generateAuthorityKeyPair('c6_cap_k1');
  const keys = nodeKeys(kp);

  // Optional overflow -> partial coverage admitted by both clean and returning clients
  const g1 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    optionalGroups: [mkGroup(2, '2030-01-01T09:00:00Z', '2030-01-02T09:00:00Z', 'x'.repeat(450))],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
    maxBundleBytes: 1500,
  });
  assert.equal(g1.ok, true);
  assert.equal(g1.suspended, false);
  assert.equal(g1.manifest.coverage[0].completeness, 'partial');

  const cleanG1 = applyRefresh(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T11:05:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(cleanG1.ok, true, cleanG1.error);
  const returning = cleanG1.state;

  // Mandatory overflow -> signed suspended AuthorityStatement
  const gSusp = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'regular',
    generation: genId(2),
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T12:00:00Z',
    validUntil: '2030-01-03T12:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1, '2030-01-01T09:00:00Z', '2030-01-02T09:00:00Z', 'a'.repeat(450)), mkGroup(3)],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: kp,
    maxBundleBytes: 700,
  });
  assert.equal(gSusp.ok, true);
  assert.equal(gSusp.suspended, true);

  for (const baseState of [createClientState(), returning]) {
    const rSusp = applyRefresh(baseState, {
      authorityRaw: gSusp.authorityRaw,
      keys,
      nowIso: '2030-01-01T12:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(rSusp.ok, true, rSusp.error);
    assert.equal(rSusp.state.pending, true);
    assert.equal(openOffline(rSusp.state, '2030-01-01T12:06:00Z').blocked, true);
    // Replay of pre-suspension g1 must fail and retain pending=true
    const replay = applyRefresh(rSusp.state, {
      authorityRaw: g1.authorityRaw,
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T12:07:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(replay.ok, false);
    assert.equal(replay.state.pending, true);
  }
});

test('C6 outage and offline recovery drill: clean install stays unavailable while returning client keeps dated view and recovers', () => {
  const kp = generateAuthorityKeyPair('c6_out_k1');
  const keys = nodeKeys(kp);
  const g1 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1, '2030-01-01T09:00:00Z', '2030-01-01T18:00:00Z')],
    decisions: [
      {
        id: 'dec_1',
        eventId: 'evt_1',
        evidenceIds: ['rep_1'],
        options: ['Check official page'],
        nextCheck: '2030-01-01T14:00:00Z',
        expires: '2030-01-01T18:00:00Z',
      },
    ],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });

  // Clean install during outage
  const cleanOutage = applyRefresh(createClientState(), {
    transportError: 'HTTP_503',
    keys,
    nowIso: '2030-01-01T11:05:00Z',
  });
  assert.equal(cleanOutage.ok, false);
  assert.equal(cleanOutage.state.pending, false);
  assert.equal(openOffline(cleanOutage.state, '2030-01-01T11:06:00Z').blocked, true);

  // Returning client during outage + 72h offline expiry without byte mutation
  let returning = applyRefresh(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T11:05:00Z',
    expectedSpec: SPEC,
  }).state;
  const retOutage = applyRefresh(returning, {
    transportError: 'TIMEOUT',
    keys,
    nowIso: '2030-01-01T13:00:00Z',
  });
  assert.equal(retOutage.ok, false);
  assert.equal(retOutage.state.pending, false);
  const offBefore = openOffline(retOutage.state, '2030-01-01T13:01:00Z');
  assert.equal(offBefore.blocked, false);
  assert.equal(offBefore.datedOffline, true);

  const bytesBefore = JSON.stringify(offBefore.bundle);
  const proj72h = projectSnapshot(offBefore.manifest, offBefore.bundle, '2030-01-04T11:00:00Z', 'GB');
  assert.equal(proj72h.ok, true);
  assert.deepEqual(proj72h.world, []);
  assert.deepEqual(proj72h.decisions, []);
  assert.equal(JSON.stringify(offBefore.bundle), bytesBefore);

  // Online recovery after outage
  const g2 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'regular',
    generation: genId(2),
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T15:00:00Z',
    validUntil: '2030-01-03T15:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1, '2030-01-01T09:00:00Z', '2030-01-01T18:00:00Z')],
    optionalGroups: [mkGroup(2, '2030-01-01T14:00:00Z', '2030-01-02T14:00:00Z')],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: kp,
  });
  const recovered = applyRefresh(retOutage.state, {
    authorityRaw: g2.authorityRaw,
    manifestRaw: g2.manifestRaw,
    bundleRaw: g2.bundleRaw,
    priorManifestRaw: g1.manifestRaw,
    priorBundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T15:05:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(recovered.ok, true, recovered.error);
  returning = recovered.state;
  assert.equal(returning.currentGeneration, genId(2));
});

test('C6 epoch advance crash and recovery drill: epoch 0 -> crashed epoch 1 blocks offline until sanitized purge', () => {
  const kp = generateAuthorityKeyPair('c6_ep_k1');
  const keys = nodeKeys(kp);
  const g1 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  const returning = applyRefresh(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T11:05:00Z',
    expectedSpec: SPEC,
  }).state;

  const gPurge = packGeneration({
    spec: SPEC,
    epoch: 1,
    mode: 'purge',
    generation: genId(10),
    issued: '2030-01-01T13:00:00Z',
    validUntil: '2030-01-03T13:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(10, '2030-01-01T12:00:00Z', '2030-01-02T12:00:00Z')],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(gPurge.ok, true);

  // Returning client receives authenticated epoch=1 statement, but bundle fetch fails (crash/truncation)
  const crashed = applyRefresh(returning, {
    authorityRaw: gPurge.authorityRaw,
    manifestRaw: gPurge.manifestRaw,
    bundleRaw: '{"truncated":true',
    keys,
    nowIso: '2030-01-01T13:05:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(crashed.ok, false);
  assert.equal(crashed.state.localEpochFloor, 1);
  assert.equal(crashed.state.pending, true);
  assert.equal(crashed.state.currentBundle, null);
  assert.equal(openOffline(crashed.state, '2030-01-01T13:06:00Z').blocked, true);

  // Epoch-0 replay rejected after epoch floor moved to 1
  const oldReplay = applyRefresh(crashed.state, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T13:07:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(oldReplay.ok, false);
  assert.match(oldReplay.error, /epoch regression/i);

  // Both crashed returning client and clean install recover cleanly on sanitized epoch-1 purge
  for (const st of [crashed.state, createClientState()]) {
    const rec = applyRefresh(st, {
      authorityRaw: gPurge.authorityRaw,
      manifestRaw: gPurge.manifestRaw,
      bundleRaw: gPurge.bundleRaw,
      keys,
      nowIso: '2030-01-01T13:10:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(rec.ok, true, rec.error);
    assert.equal(rec.state.pending, false);
    assert.equal(rec.state.localEpochFloor, 1);
    assert.equal(rec.state.currentGeneration, genId(10));
  }
});

test('C6 key rotation, pin rollout, stale-pin fallback and shell rollback drill (Node and Web Crypto)', async () => {
  const k1 = generateAuthorityKeyPair('rot_k1');
  const k2 = generateAuthorityKeyPair('rot_k2');

  const g1 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: k1,
  });

  // Publisher switches signing key to k2 for G2
  const g2 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'regular',
    generation: genId(2),
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T12:00:00Z',
    validUntil: '2030-01-03T12:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    optionalGroups: [mkGroup(2, '2030-01-01T11:30:00Z', '2030-01-02T11:30:00Z')],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: k2,
  });

  // G3 also signed by k2 after k1 is retired from pins
  const g3 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'regular',
    generation: genId(3),
    prior: g2.manifest.generation,
    priorHash: g2.authority.currentManifestSha256,
    issued: '2030-01-01T13:00:00Z',
    validUntil: '2030-01-03T13:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1), mkGroup(2, '2030-01-01T11:30:00Z', '2030-01-02T11:30:00Z')],
    epochChainPrev: g2.authority.epochChain,
    epochChainComplete: true,
    signingKey: k2,
  });

  // Test both Node sync-state and Browser Web Crypto sync-state
  for (const mode of ['node', 'web']) {
    const run = (st, input) =>
      mode === 'node' ? Promise.resolve(applyRefresh(st, input)) : applyRefreshWeb(st, input);
    const pinK1 = mode === 'node' ? nodeKeys(k1) : webKeys(k1);
    const pinOverlap = mode === 'node' ? nodeKeys(k1, k2) : webKeys(k1, k2);
    const pinK2 = mode === 'node' ? nodeKeys(k2) : webKeys(k2);

    // Returning client installs G1 with k1
    const r1 = await run(createClientState(), {
      authorityRaw: g1.authorityRaw,
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys: pinK1,
      nowIso: '2030-01-01T11:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(r1.ok, true, r1.error);

    // Un-upgraded client (only k1 pinned) fails closed on k2-signed G2 and keeps dated G1 offline
    const stalePin = await run(r1.state, {
      authorityRaw: g2.authorityRaw,
      manifestRaw: g2.manifestRaw,
      bundleRaw: g2.bundleRaw,
      priorManifestRaw: g1.manifestRaw,
      priorBundleRaw: g1.bundleRaw,
      keys: pinK1,
      nowIso: '2030-01-01T12:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(stalePin.ok, false);
    assert.equal(stalePin.state.pending, false);
    assert.equal(openOffline(stalePin.state, '2030-01-01T12:06:00Z').blocked, false);
    assert.equal(stalePin.state.currentGeneration, genId(1));

    // Upgraded client with overlap pins {k1, k2} transitions seamlessly from G1(k1) -> G2(k2)
    const r2 = await run(r1.state, {
      authorityRaw: g2.authorityRaw,
      manifestRaw: g2.manifestRaw,
      bundleRaw: g2.bundleRaw,
      priorManifestRaw: g1.manifestRaw,
      priorBundleRaw: g1.bundleRaw,
      keys: pinOverlap,
      nowIso: '2030-01-01T12:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(r2.ok, true, r2.error);
    assert.equal(r2.state.currentGeneration, genId(2));

    // Clean install with overlap pins {k1, k2} accepts G2 directly (with G1 prior)
    const cleanG2 = await run(createClientState(), {
      authorityRaw: g2.authorityRaw,
      manifestRaw: g2.manifestRaw,
      bundleRaw: g2.bundleRaw,
      priorManifestRaw: g1.manifestRaw,
      priorBundleRaw: g1.bundleRaw,
      keys: pinOverlap,
      nowIso: '2030-01-01T12:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(cleanG2.ok, true, cleanG2.error);

    // After retiring k1 -> pins {k2}: k1-signed G1 rejected, k2-signed G3 accepted
    const retiredReject = await run(createClientState(), {
      authorityRaw: g1.authorityRaw,
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys: pinK2,
      nowIso: '2030-01-01T13:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(retiredReject.ok, false);

    const r3 = await run(r2.state, {
      authorityRaw: g3.authorityRaw,
      manifestRaw: g3.manifestRaw,
      bundleRaw: g3.bundleRaw,
      priorManifestRaw: g2.manifestRaw,
      priorBundleRaw: g2.bundleRaw,
      keys: pinK2,
      nowIso: '2030-01-01T13:05:00Z',
      expectedSpec: SPEC,
    });
    assert.equal(r3.ok, true, r3.error);
    assert.equal(r3.state.currentGeneration, genId(3));

    // Compatible shell rollback preserves floor/generation; incompatible shell (schema 2) fails closed
    const rolledOk = rollbackShell(r3.state, 3);
    assert.equal(rolledOk.ok, true);
    assert.equal(rolledOk.state.currentGeneration, genId(3));
    assert.equal(rolledOk.state.lastAuthorityIssued, '2030-01-01T13:00:00Z');
    assert.equal(rollbackShell(r3.state, 2).ok, false);
  }
});

test('C6 stale clock and clock-skew drill: >5m behind marks unknownTime without state mutation; expired statement keeps dated offline view', async () => {
  const kp = generateAuthorityKeyPair('c6_clk_k1');
  const g1 = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'initial',
    generation: genId(1),
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });

  // Exact 5-minute behind boundary (10:55:00Z) accepted in both Node and Web Crypto
  const atBoundaryNode = applyRefresh(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: nodeKeys(kp),
    nowIso: '2030-01-01T10:55:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(atBoundaryNode.ok, true, atBoundaryNode.error);

  const atBoundaryWeb = await applyRefreshWeb(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: webKeys(kp),
    nowIso: '2030-01-01T10:55:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(atBoundaryWeb.ok, true, atBoundaryWeb.error);

  // 5m01s behind (10:54:59Z): fails with unknownTime=true and leaves state untouched
  const skewClean = await applyRefreshWeb(createClientState(), {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: webKeys(kp),
    nowIso: '2030-01-01T10:54:59Z',
    expectedSpec: SPEC,
  });
  assert.equal(skewClean.ok, false);
  assert.equal(skewClean.unknownTime, true);
  assert.equal(skewClean.state.lastAuthorityIssued, null);
  assert.equal(skewClean.state.pending, false);

  // Stale clock past 48h validUntil (2030-01-03T11:00:00Z) on returning client rejects refresh but preserves dated offline view
  const expiredRefresh = await applyRefreshWeb(atBoundaryWeb.state, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: webKeys(kp),
    nowIso: '2030-01-03T11:00:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(expiredRefresh.ok, false);
  assert.match(expiredRefresh.error, /expired/i);
  assert.equal(expiredRefresh.state.pending, false);
  assert.equal(openOffline(expiredRefresh.state, '2030-01-03T11:00:01Z').blocked, false);

  // Mid-epoch suspension + strictly newer regular recovery vs rejected same-epoch purge
  const suspMid = signAuthorityStatement(
    {
      schema: 3,
      spec: SPEC,
      keyId: kp.keyId,
      epoch: 0,
      state: 'suspended',
      issued: '2030-01-01T12:00:00Z',
      validUntil: '2030-01-03T12:00:00Z',
      epochChainComplete: true,
      epochChain: g1.authority.epochChain,
      suspensionReason: 'Mid-epoch drill',
    },
    kp.privateKey,
  );
  const rSusp = await applyRefreshWeb(atBoundaryWeb.state, {
    authorityRaw: JSON.stringify(suspMid),
    keys: webKeys(kp),
    nowIso: '2030-01-01T12:05:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(rSusp.ok, true);
  assert.equal(rSusp.state.pending, true);
  assert.equal(rSusp.state.suspendedAtEpochBoundary, false);

  const g2AfterSusp = packGeneration({
    spec: SPEC,
    epoch: 0,
    mode: 'regular',
    generation: genId(2),
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T12:30:00Z',
    validUntil: '2030-01-03T12:30:00Z',
    areas: AREAS,
    sources: SOURCES,
    coverage: COVERAGE,
    mandatoryGroups: [mkGroup(1)],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: kp,
  });
  const rRec = await applyRefreshWeb(rSusp.state, {
    authorityRaw: g2AfterSusp.authorityRaw,
    manifestRaw: g2AfterSusp.manifestRaw,
    bundleRaw: g2AfterSusp.bundleRaw,
    priorManifestRaw: g1.manifestRaw,
    priorBundleRaw: g1.bundleRaw,
    keys: webKeys(kp),
    nowIso: '2030-01-01T12:35:00Z',
    expectedSpec: SPEC,
  });
  assert.equal(rRec.ok, true, rRec.error);
  assert.equal(rRec.state.pending, false);
});
