import assert from 'node:assert/strict';
import test from 'node:test';
import { packGeneration } from '../../publisher/pack.mjs';
import { applyRefreshWeb, migrateLegacyCache, openOffline } from '../../src/client/web-sync.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';

function makeBaseParams(kp) {
  const areas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
  ];
  const sources = [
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
  const coverage = [
    {
      sourceId: 'src_govuk',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: '2030-01-01T10:00:00Z',
      state: 'ok',
      completeness: 'complete',
    },
  ];
  const rep1 = {
    id: 'rep_1',
    eventId: 'evt_1',
    revision: 1,
    originId: 'gov_uk',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Initial release',
    summary: 'Initial release summary.',
    reason: 'Primary release.',
    url: 'https://www.gov.uk/government/news/initial',
    timeBasis: 'declared',
    occurred: '2030-01-01T09:00:00Z',
    published: '2030-01-01T09:00:00Z',
    retrieved: '2030-01-01T09:30:00Z',
    expires: '2030-01-02T09:00:00Z',
    kind: 'observation',
    issuerState: 'active',
    impact: 2,
    reach: 2,
  };
  const asmt1 = {
    id: 'asmt_1',
    reportId: 'rep_1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_1'],
    checked: '2030-01-01T10:00:00Z',
    until: '2030-01-02T09:00:00Z',
    rationale: 'Primary authority.',
  };
  return { areas, sources, coverage, rep1, asmt1, kp };
}

test('Browser Web Crypto sync (applyRefreshWeb): G1 -> G2 regular sync, offline view, replay rejection, and suspension block', async () => {
  const kp = generateAuthorityKeyPair('web_sync_k1');
  const pinnedHex = { [kp.keyId]: kp.publicKeyRaw.toString('hex') };
  const { areas, sources, coverage, rep1, asmt1 } = makeBaseParams(kp);

  // Legacy cache quarantine
  const migrated = migrateLegacyCache({ schema: 2, anything: true });
  assert.equal(migrated.quarantined, true);
  let state = migrated.state;

  // Generation 1 (initial)
  const g1 = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'initial',
    generation: '00000000000000000000000000000001',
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
  assert.equal(g1.ok, true);

  const r1 = await applyRefreshWeb(state, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: pinnedHex,
    nowIso: '2030-01-01T12:00:00Z',
    expectedSpec: 'OS-1.0-rc8',
  });
  assert.equal(r1.ok, true, r1.error);
  state = r1.state;
  assert.equal(state.currentGeneration, '00000000000000000000000000000001');

  // Generation 2 (regular)
  const rep2 = {
    ...rep1,
    id: 'rep_2',
    eventId: 'evt_2',
    title: 'Second release',
    url: 'https://www.gov.uk/government/news/second',
    occurred: '2030-01-01T12:00:00Z',
    published: '2030-01-01T12:00:00Z',
    retrieved: '2030-01-01T12:15:00Z',
    expires: '2030-01-02T12:00:00Z',
  };
  const asmt2 = {
    id: 'asmt_2',
    reportId: 'rep_2',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rep_2'],
    checked: '2030-01-01T12:30:00Z',
    until: '2030-01-02T12:00:00Z',
    rationale: 'Primary authority.',
  };
  const g2 = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: 0,
    mode: 'regular',
    generation: '00000000000000000000000000000002',
    prior: g1.manifest.generation,
    priorHash: g1.authority.currentManifestSha256,
    issued: '2030-01-01T13:00:00Z',
    validUntil: '2030-01-03T13:00:00Z',
    areas,
    sources,
    coverage,
    mandatoryGroups: [{ reports: [rep1], assessments: [asmt1] }],
    optionalGroups: [{ reports: [rep2], assessments: [asmt2] }],
    epochChainPrev: g1.authority.epochChain,
    epochChainComplete: g1.authority.epochChainComplete,
    signingKey: kp,
  });
  assert.equal(g2.ok, true);

  const r2 = await applyRefreshWeb(state, {
    authorityRaw: g2.authorityRaw,
    manifestRaw: g2.manifestRaw,
    bundleRaw: g2.bundleRaw,
    priorManifestRaw: g1.manifestRaw,
    priorBundleRaw: g1.bundleRaw,
    keys: pinnedHex,
    nowIso: '2030-01-01T13:30:00Z',
    expectedSpec: 'OS-1.0-rc8',
  });
  assert.equal(r2.ok, true, r2.error);
  state = r2.state;
  assert.equal(state.currentGeneration, '00000000000000000000000000000002');

  // Replay of G1 rejected once at G2
  const replay = await applyRefreshWeb(state, {
    authorityRaw: g1.authorityRaw,
    manifestRaw: g1.manifestRaw,
    bundleRaw: g1.bundleRaw,
    keys: pinnedHex,
    nowIso: '2030-01-01T14:00:00Z',
    expectedSpec: 'OS-1.0-rc8',
  });
  assert.equal(replay.ok, false);
  assert.match(replay.error, /replay rejected/i);

  // Transport error retains dated offline snapshot without setting pending
  const offlineErr = await applyRefreshWeb(state, { transportError: 'Network offline' });
  assert.equal(offlineErr.ok, false);
  const viewOffline = openOffline(offlineErr.state, '2030-01-01T14:00:00Z');
  assert.equal(viewOffline.blocked, false);
  assert.equal(viewOffline.manifest.generation, '00000000000000000000000000000002');

  // Authenticated suspension blocks offline display durably
  const susp = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 0,
      state: 'suspended',
      issued: '2030-01-01T15:00:00Z',
      validUntil: '2030-01-03T15:00:00Z',
      epochChainComplete: true,
      epochChain: g2.authority.epochChain,
      suspensionReason: 'Emergency test suspension',
    },
    kp.privateKey,
  );
  const rSusp = await applyRefreshWeb(state, {
    authorityRaw: JSON.stringify(susp),
    keys: pinnedHex,
    nowIso: '2030-01-01T15:05:00Z',
    expectedSpec: 'OS-1.0-rc8',
  });
  assert.equal(rSusp.ok, true);
  assert.equal(rSusp.suspended, true);
  assert.equal(openOffline(rSusp.state, '2030-01-01T15:10:00Z').blocked, true);
});
