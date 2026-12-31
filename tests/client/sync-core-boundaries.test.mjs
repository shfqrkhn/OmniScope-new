import assert from 'node:assert/strict';
import test from 'node:test';

import { packGeneration } from '../../publisher/pack.mjs';
import {
  applyRefresh,
  createClientState,
  migrateLegacyCache,
  openOffline,
  rollbackShell,
} from '../../src/client/sync-state.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';

function makeFixtureEnv(kp) {
  const areas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'GB', label: 'UK', level: 'country', parentId: 'W' },
  ];
  const sources = [
    {
      id: 'src_1',
      label: 'Src',
      allowedHosts: ['www.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'country',
      rightsURL: 'https://www.gov.uk/rights',
      credit: 'Credit',
      checked: '2030-01-01T09:00:00Z',
      reviewDue: '2030-06-01T00:00:00Z',
      maxAgeSec: 86400,
    },
  ];
  const coverage = [
    {
      sourceId: 'src_1',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: '2030-01-01T09:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ];
  const rep1 = {
    id: 'r1',
    eventId: 'e1',
    revision: 1,
    originId: 'o1',
    sourceId: 'src_1',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Story 1',
    summary: 'Summary 1',
    reason: 'Reason 1',
    url: 'https://www.gov.uk/1',
    timeBasis: 'declared',
    occurred: '2030-01-01T08:00:00Z',
    published: '2030-01-01T08:00:00Z',
    retrieved: '2030-01-01T08:30:00Z',
    expires: '2030-01-02T08:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  };
  const asmt1 = {
    id: 'a1',
    reportId: 'r1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['r1'],
    checked: '2030-01-01T09:00:00Z',
    until: '2030-01-02T08:00:00Z',
    rationale: 'Primary',
  };
  return { areas, sources, coverage, rep1, asmt1, keys: { [kp.keyId]: kp.publicKeyRaw } };
}

test('sync-core covers legacy migration, rollbackShell, openOffline, cross-gen mutations, idempotency, and error guards', () => {
  const kp = generateAuthorityKeyPair('sc_bound_k1');
  const { areas, sources, coverage, rep1, asmt1, keys } = makeFixtureEnv(kp);

  // migrateLegacyCache branches
  assert.equal(migrateLegacyCache(null).quarantined, false);
  assert.equal(migrateLegacyCache({ schema: 1 }).quarantined, true);
  assert.equal(migrateLegacyCache({ schema: 2 }).quarantined, true);
  assert.equal(migrateLegacyCache({ schema: 99 }).quarantined, true);
  const s3 = createClientState();
  assert.equal(migrateLegacyCache(s3).quarantined, false);

  // rollbackShell branches
  assert.equal(rollbackShell(s3, 2).ok, false);
  assert.equal(rollbackShell(s3, 3.5).ok, false);
  assert.equal(rollbackShell(s3, 3).ok, true);

  // openOffline empty & pending
  assert.equal(openOffline(s3, '2030-01-01T12:00:00Z').blocked, true);
  assert.equal(openOffline({ ...s3, pending: true }, '2030-01-01T12:00:00Z').blocked, true);

  // Missing authority / transport error
  assert.equal(applyRefresh(s3, { transportError: 'offline' }).ok, false);
  assert.equal(applyRefresh(s3, {}).ok, false);

  // Pack G1
  const g1 = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: '00000000000000000000000000000001',
    issued: '2030-01-01T10:00:00Z',
    validUntil: '2030-01-03T10:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [rep1], assessments: [asmt1] }],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(g1.ok, true);

  // Missing manifest/bundle or hash mismatch
  assert.equal(applyRefresh(s3, { authorityRaw: g1.authorityRaw, keys, nowIso: '2030-01-01T10:30:00Z' }).ok, false);
  assert.equal(
    applyRefresh(s3, {
      authorityRaw: g1.authorityRaw,
      manifestRaw: '{}',
      bundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T10:30:00Z',
    }).ok,
    false,
  );

  // Commit G1
  const r1 = applyRefresh(s3, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T10:30:00Z',
  });
  assert.equal(r1.ok, true);
  const st = r1.state;

  // RC8 P2-65 and P2-30. A signed mismatch must only advance the floor for a newer epoch.
  for (const epoch of [0, 1]) {
    const stmt = JSON.parse(g1.authorityRaw);
    delete stmt.signature;
    stmt.epoch = epoch;
    stmt.issued = '2030-01-01T10:01:00Z';
    stmt.currentGeneration = '00000000000000000000000000000002';
    stmt.epochChain[0].generation = stmt.currentGeneration;
    const before = structuredClone(st);
    const rejected = applyRefresh(st, {
      authorityRaw: JSON.stringify(signAuthorityStatement(stmt, kp.privateKey)),
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T10:30:00Z',
    });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /cross-field mismatch/);
    assert.deepEqual(st, before);
    if (epoch === 0) {
      // MPES 6.2 advances the replay timestamp on every verified statement.
      assert.deepEqual(rejected.state, { ...before, lastAuthorityIssued: stmt.issued });
    } else {
      const restored = JSON.parse(JSON.stringify(rejected.state));
      assert.equal(restored.lastAuthorityIssued, stmt.issued);
      assert.equal(restored.localEpochFloor, 1);
      assert.equal(restored.pending, true);
      assert.equal(restored.currentBundle, null);
      assert.equal(restored.currentManifest, null);
      assert.equal(openOffline(restored, '2030-01-01T10:31:00Z').blocked, true);
    }
  }

  // Idempotent same generation succeeds cleanly
  const rIdem = applyRefresh(st, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys,
    nowIso: '2030-01-01T10:35:00Z',
  });
  assert.equal(rIdem.ok, true);
  assert.equal(rIdem.idempotent, true);

  // Pending state cannot clear on unchanged generation
  const rIdemPending = applyRefresh(
    { ...st, pending: true },
    {
      authorityRaw: g1.authorityRaw,
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T10:35:00Z',
    },
  );
  assert.equal(rIdemPending.ok, false);

  // Epoch regression rejected
  const higherEpochState = { ...st, localEpochFloor: 2 };
  assert.equal(
    applyRefresh(higherEpochState, {
      authorityRaw: g1.authorityRaw,
      manifestRaw: g1.manifestRaw,
      bundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T10:35:00Z',
    }).ok,
    false,
  );

  // Higher-epoch suspension clears prior-epoch anchor
  const suspEpoch1 = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 1,
      state: 'suspended',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-03T11:00:00Z',
      epochChainComplete: true,
      epochChain: [],
      suspensionReason: 'Epoch 1 boundary suspension',
    },
    kp.privateKey,
  );
  const rSusp1 = applyRefresh(st, {
    authorityRaw: JSON.stringify(suspEpoch1),
    keys,
    nowIso: '2030-01-01T11:05:00Z',
  });
  assert.equal(rSusp1.ok, true);
  assert.equal(rSusp1.suspended, true);
  assert.equal(rSusp1.state.localEpochFloor, 1);
  assert.equal(rSusp1.state.currentGeneration, null);
  assert.equal(rSusp1.state.suspendedAtEpochBoundary, true);

  // G2 regular missing prior rejected
  const g2 = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'regular',
    generation: '00000000000000000000000000000002',
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [rep1], assessments: [asmt1] }],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(g2.ok, true);
  assert.equal(
    applyRefresh(st, {
      authorityRaw: g2.authorityRaw,
      manifestRaw: g2.manifestRaw,
      bundleRaw: g2.bundleRaw,
      keys,
      nowIso: '2030-01-01T11:10:00Z',
    }).ok,
    false,
  );
  assert.equal(
    applyRefresh(st, {
      authorityRaw: g2.authorityRaw,
      manifestRaw: g2.manifestRaw,
      bundleRaw: g2.bundleRaw,
      priorManifestRaw: '{}',
      priorBundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T11:10:00Z',
    }).ok,
    false,
  );

  // Mutated Report bytes under reused Report.id rejected
  const mutatedRep1 = { ...rep1, title: 'Silently edited title' };
  const g2Mut = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'regular',
    generation: '00000000000000000000000000000003',
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [mutatedRep1], assessments: [asmt1] }],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(
    applyRefresh(st, {
      authorityRaw: g2Mut.authorityRaw,
      manifestRaw: g2Mut.manifestRaw,
      bundleRaw: g2Mut.bundleRaw,
      priorManifestRaw: g1.manifestRaw,
      priorBundleRaw: g1.bundleRaw,
      keys,
      nowIso: '2030-01-01T11:10:00Z',
    }).ok,
    false,
  );

  // Unauthorized same-epoch initial reset rejected
  const g1Reset = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: '00000000000000000000000000000009',
    issued: '2030-01-01T11:00:00Z',
    validUntil: '2030-01-03T11:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [rep1], assessments: [asmt1] }],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey: kp,
  });
  assert.equal(
    applyRefresh(st, {
      authorityRaw: g1Reset.authorityRaw,
      manifestRaw: g1Reset.manifestRaw,
      bundleRaw: g1Reset.bundleRaw,
      keys,
      nowIso: '2030-01-01T11:10:00Z',
    }).ok,
    false,
  );
});
