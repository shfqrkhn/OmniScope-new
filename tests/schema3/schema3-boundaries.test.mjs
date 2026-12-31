import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { applyRefresh, createClientState } from '../../src/client/sync-state.mjs';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { MAX_BUNDLE_BYTES, validateSnapshot } from '../../src/schema3/validate.mjs';

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}
function genId(n) {
  return n.toString(16).padStart(32, '0');
}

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
    credit: 'GOV.UK',
    checked: '2030-01-01T10:00:00Z',
    reviewDue: '2031-01-01T00:00:00Z',
    maxAgeSec: 86400,
  },
];
const COV = [
  {
    sourceId: 'src_govuk',
    areaId: 'GB',
    domain: 'publicAffairs',
    checked: '2030-01-01T10:00:00Z',
    state: 'ok',
    completeness: 'complete',
  },
];

function mkSnap(gen, epoch, mode, issued, reports, assessments, prior, priorHash, sources = SOURCES) {
  const bRaw = JSON.stringify({
    schema: 3,
    generation: gen,
    areas: AREAS,
    reports,
    assessments,
    links: [],
    lessons: [],
    decisions: [],
  });
  const mRaw = JSON.stringify({
    schema: 3,
    epoch,
    spec: 'OS-1.0-rc8',
    mode,
    generation: gen,
    issued,
    ...(prior ? { prior, priorHash } : {}),
    bundleBytes: Buffer.byteLength(bRaw, 'utf8'),
    sha256: sha256Hex(bRaw),
    sources,
    coverage: COV,
  });
  return { mRaw, bRaw, mHash: sha256Hex(mRaw) };
}

test('P2-34: Exact 512000 UTF-8 bytes accepted and 512001 bytes with multibyte credit rejected', () => {
  const g1 = genId(1);
  // Build a bundle with lessons padded to land exactly on 512000 UTF-8 bytes
  const lessons = [];
  for (let i = 0; i < 95; i++) {
    lessons.push({
      id: `l_${i}`,
      prompt: 'P'.repeat(500),
      model: 'M'.repeat(500),
      level: 'beginner',
      credit: 'C'.repeat(500),
    });
  }
  const areas = [
    { id: 'W', label: 'World', level: 'world' },
    { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
  ];
  const makeBundle = (padBytes) => {
    const padArea = { id: 'a_pad', label: 'X'.repeat(padBytes), level: 'subdivision', parentId: 'GB' };
    return JSON.stringify({
      schema: 3,
      generation: g1,
      areas: [...areas, padArea],
      reports: [],
      assessments: [],
      links: [],
      lessons,
      decisions: [],
    });
  };
  let idx = 0;
  while (MAX_BUNDLE_BYTES - (Buffer.byteLength(makeBundle(1), 'utf8') - 1) > 480) {
    areas.push({ id: `a_${idx++}`, label: 'É'.repeat(200), level: 'subdivision', parentId: 'GB' });
  }
  const probe = makeBundle(1);
  const baseLen = Buffer.byteLength(probe, 'utf8') - 1;
  const needed = MAX_BUNDLE_BYTES - baseLen;
  assert.ok(needed >= 1 && needed <= 500, `Unexpected needed pad: ${needed}`);

  const exactRaw = makeBundle(needed);
  assert.equal(Buffer.byteLength(exactRaw, 'utf8'), MAX_BUNDLE_BYTES);
  const mExact = JSON.stringify({
    schema: 3,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: 'initial',
    generation: g1,
    issued: '2030-01-01T11:00:00Z',
    bundleBytes: MAX_BUNDLE_BYTES,
    sha256: sha256Hex(exactRaw),
    sources: SOURCES,
    coverage: COV,
  });
  assert.equal(validateSnapshot(mExact, exactRaw).ok, true);

  // 512001 bytes via multibyte UTF-8 character ('é' is 2 bytes vs 'X' 1 byte) MUST reject!
  const overRaw = exactRaw.replace('"X', '"é');
  assert.equal(Buffer.byteLength(overRaw, 'utf8'), MAX_BUNDLE_BYTES + 1);
  const mOver = JSON.stringify({
    schema: 3,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: 'initial',
    generation: g1,
    issued: '2030-01-01T11:00:00Z',
    bundleBytes: MAX_BUNDLE_BYTES + 1,
    sha256: sha256Hex(overRaw),
    sources: SOURCES,
    coverage: COV,
  });
  assert.equal(validateSnapshot(mOver, overRaw).ok, false);
});

test('P2-08, P2-09, P2-10, P2-55: Cross-generation anti-resurrection, disappearing active event rejection, and Assessment.id immutability', () => {
  const kp = generateAuthorityKeyPair('k_chain');
  const keys = { [kp.keyId]: kp.publicKeyRaw };

  const repA = {
    id: 'rA1',
    eventId: 'evtA',
    revision: 1,
    originId: 'gov_uk',
    sourceId: 'src_govuk',
    domain: 'publicAffairs',
    areaIds: ['GB'],
    title: 'Event A',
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
    impact: 2,
    reach: 2,
  };
  const asmtA = {
    id: 'aA1',
    reportId: 'rA1',
    basis: 'authority',
    independentOriginsVerified: false,
    evidenceIds: ['rA1'],
    checked: '2030-01-01T09:10:00Z',
    until: '2030-01-01T18:00:00Z',
    rationale: 'Primary authority.',
  };
  const repA2Withdrawn = {
    ...repA,
    id: 'rA2',
    revision: 2,
    supersedesId: 'rA1',
    timeBasis: 'revision',
    published: '2030-01-01T10:00:00Z',
    retrieved: '2030-01-01T10:05:00Z',
    expires: '2030-01-01T10:30:00Z',
    issuerState: 'withdrawn',
  };

  // G1 has rA1 + expired withdrawal rA2 (no assessment for withdrawn tip!)
  const s1 = mkSnap(genId(1), 0, 'initial', '2030-01-01T11:00:00Z', [repA, repA2Withdrawn], []);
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
        currentGeneration: genId(1),
        currentManifestSha256: s1.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(1), manifestSha256: s1.mHash, issued: '2030-01-01T11:00:00Z' }],
      },
      kp.privateKey,
    ),
  );

  let st = createClientState();
  const r1 = applyRefresh(st, {
    authorityRaw: a1,
    manifestRaw: s1.mRaw,
    bundleRaw: s1.bRaw,
    keys,
    nowIso: '2030-01-01T11:01:00Z',
  });
  assert.equal(r1.ok, true, r1.error);
  st = r1.state;

  // P2-08: G2 drops expired rA2 and retains only active rA1 -> MUST reject truncation/resurrection!
  const s2Trunc = mkSnap(genId(2), 0, 'regular', '2030-01-01T12:00:00Z', [repA], [asmtA], genId(1), s1.mHash);
  const a2Trunc = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T12:00:00Z',
        validUntil: '2030-01-02T12:00:00Z',
        currentGeneration: genId(2),
        currentManifestSha256: s2Trunc.mHash,
        epochChainComplete: true,
        epochChain: [
          { generation: genId(1), manifestSha256: s1.mHash, issued: '2030-01-01T11:00:00Z' },
          { generation: genId(2), manifestSha256: s2Trunc.mHash, issued: '2030-01-01T12:00:00Z' },
        ],
      },
      kp.privateKey,
    ),
  );
  const r2 = applyRefresh(st, {
    authorityRaw: a2Trunc,
    manifestRaw: s2Trunc.mRaw,
    bundleRaw: s2Trunc.bRaw,
    priorManifestRaw: s1.mRaw,
    priorBundleRaw: s1.bRaw,
    keys,
    nowIso: '2030-01-01T12:01:00Z',
  });
  assert.equal(r2.ok, false);
  assert.match(r2.error, /regression|truncation/i);

  // P2-09 & P2-55: Active event disappearing without withdrawal AND mutated Assessment.id rejected
  const sBase = mkSnap(genId(10), 0, 'initial', '2030-01-01T11:00:00Z', [repA], [asmtA]);
  const aBase = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T11:00:00Z',
        validUntil: '2030-01-02T11:00:00Z',
        currentGeneration: genId(10),
        currentManifestSha256: sBase.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(10), manifestSha256: sBase.mHash, issued: '2030-01-01T11:00:00Z' }],
      },
      kp.privateKey,
    ),
  );
  const stBase = applyRefresh(createClientState(), {
    authorityRaw: aBase,
    manifestRaw: sBase.mRaw,
    bundleRaw: sBase.bRaw,
    keys,
    nowIso: '2030-01-01T11:01:00Z',
  }).state;

  // Disappearing active event
  const sDrop = mkSnap(genId(11), 0, 'regular', '2030-01-01T12:00:00Z', [], [], genId(10), sBase.mHash);
  const aDrop = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T12:00:00Z',
        validUntil: '2030-01-02T12:00:00Z',
        currentGeneration: genId(11),
        currentManifestSha256: sDrop.mHash,
        epochChainComplete: true,
        epochChain: [
          { generation: genId(10), manifestSha256: sBase.mHash, issued: '2030-01-01T11:00:00Z' },
          { generation: genId(11), manifestSha256: sDrop.mHash, issued: '2030-01-01T12:00:00Z' },
        ],
      },
      kp.privateKey,
    ),
  );
  assert.equal(
    applyRefresh(stBase, {
      authorityRaw: aDrop,
      manifestRaw: sDrop.mRaw,
      bundleRaw: sDrop.bRaw,
      priorManifestRaw: sBase.mRaw,
      priorBundleRaw: sBase.bRaw,
      keys,
      nowIso: '2030-01-01T12:01:00Z',
    }).ok,
    false,
  );

  // Mutated Assessment bytes under reused Assessment.id
  const sMutAsmt = mkSnap(
    genId(12),
    0,
    'regular',
    '2030-01-01T12:00:00Z',
    [repA],
    [{ ...asmtA, rationale: 'Silently edited rationale.' }],
    genId(10),
    sBase.mHash,
  );
  const aMutAsmt = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T12:00:00Z',
        validUntil: '2030-01-02T12:00:00Z',
        currentGeneration: genId(12),
        currentManifestSha256: sMutAsmt.mHash,
        epochChainComplete: true,
        epochChain: [
          { generation: genId(10), manifestSha256: sBase.mHash, issued: '2030-01-01T11:00:00Z' },
          { generation: genId(12), manifestSha256: sMutAsmt.mHash, issued: '2030-01-01T12:00:00Z' },
        ],
      },
      kp.privateKey,
    ),
  );
  const rMut = applyRefresh(stBase, {
    authorityRaw: aMutAsmt,
    manifestRaw: sMutAsmt.mRaw,
    bundleRaw: sMutAsmt.bRaw,
    priorManifestRaw: sBase.mRaw,
    priorBundleRaw: sBase.bRaw,
    keys,
    nowIso: '2030-01-01T12:01:00Z',
  });
  assert.equal(rMut.ok, false);
  assert.match(rMut.error, /Assessment\.id/);
});

test('RC8 M-1: Epoch-boundary suspension permits same-epoch purge recovery while mid-epoch suspension rejects unauthorized same-epoch reset', () => {
  const kp = generateAuthorityKeyPair('k_m1');
  const keys = { [kp.keyId]: kp.publicKeyRaw };

  // Case 1: Epoch-boundary suspension (epoch=1, epochChain=[]) -> suspendedAtEpochBoundary=true -> allows epoch=1 mode=purge recovery!
  const aSuspBoundary = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 1,
        state: 'suspended',
        issued: '2030-01-01T12:00:00Z',
        validUntil: '2030-01-02T12:00:00Z',
        epochChainComplete: true,
        epochChain: [],
        suspensionReason: 'Epoch 1 boundary maintenance',
      },
      kp.privateKey,
    ),
  );
  const rSusp1 = applyRefresh(createClientState(), {
    authorityRaw: aSuspBoundary,
    keys,
    nowIso: '2030-01-01T12:01:00Z',
  });
  assert.equal(rSusp1.ok, true);
  assert.equal(rSusp1.state.suspendedAtEpochBoundary, true);

  const sPurge1 = mkSnap(genId(50), 1, 'purge', '2030-01-01T13:00:00Z', [], []);
  const aPurge1 = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 1,
        state: 'active',
        issued: '2030-01-01T13:00:00Z',
        validUntil: '2030-01-02T13:00:00Z',
        currentGeneration: genId(50),
        currentManifestSha256: sPurge1.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(50), manifestSha256: sPurge1.mHash, issued: '2030-01-01T13:00:00Z' }],
      },
      kp.privateKey,
    ),
  );
  const rRec1 = applyRefresh(JSON.parse(JSON.stringify(rSusp1.state)), {
    authorityRaw: aPurge1,
    manifestRaw: sPurge1.mRaw,
    bundleRaw: sPurge1.bRaw,
    keys,
    nowIso: '2030-01-01T13:01:00Z',
  });
  assert.equal(rRec1.ok, true, rRec1.error);
  assert.equal(rRec1.state.pending, false);

  // Case 2: Mid-epoch suspension (epoch=1, epochChain=[G50]) -> suspendedAtEpochBoundary=false -> MUST reject same-epoch purge reset!
  const aSuspMid = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 1,
        state: 'suspended',
        issued: '2030-01-01T14:00:00Z',
        validUntil: '2030-01-02T14:00:00Z',
        epochChainComplete: true,
        epochChain: [{ generation: genId(50), manifestSha256: sPurge1.mHash, issued: '2030-01-01T13:00:00Z' }],
        suspensionReason: 'Mid-epoch overflow',
      },
      kp.privateKey,
    ),
  );
  const rSusp2 = applyRefresh(rRec1.state, { authorityRaw: aSuspMid, keys, nowIso: '2030-01-01T14:01:00Z' });
  assert.equal(rSusp2.state.suspendedAtEpochBoundary, false);

  const sBadReset = mkSnap(genId(51), 1, 'purge', '2030-01-01T15:00:00Z', [], []);
  const aBadReset = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 1,
        state: 'active',
        issued: '2030-01-01T15:00:00Z',
        validUntil: '2030-01-02T15:00:00Z',
        currentGeneration: genId(51),
        currentManifestSha256: sBadReset.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(51), manifestSha256: sBadReset.mHash, issued: '2030-01-01T15:00:00Z' }],
      },
      kp.privateKey,
    ),
  );
  const rBad = applyRefresh(JSON.parse(JSON.stringify(rSusp2.state)), {
    authorityRaw: aBadReset,
    manifestRaw: sBadReset.mRaw,
    bundleRaw: sBadReset.bRaw,
    keys,
    nowIso: '2030-01-01T15:01:00Z',
  });
  assert.equal(rBad.ok, false);
  assert.match(rBad.error, /epoch-boundary/i);
});

test('Code-review regressions: forged mid-epoch empty suspension, suspend->fork bypass, unsigned unknownTime, and rollover ID equivocation are rejected', () => {
  const kp = generateAuthorityKeyPair('k_sec');
  const keys = { [kp.keyId]: kp.publicKeyRaw };

  // 1. Unsigned/tampered AuthorityStatement with future issued MUST NOT return unknownTime=true (sig verified BEFORE clock skew)
  const forgedFuture = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T20:00:00Z',
      validUntil: '2030-01-02T20:00:00Z',
      currentGeneration: genId(1),
      currentManifestSha256: sha256Hex('x'),
      epochChainComplete: true,
      epochChain: [{ generation: genId(1), manifestSha256: sha256Hex('x'), issued: '2030-01-01T20:00:00Z' }],
    },
    kp.privateKey,
  );
  const badSigFuture = { ...forgedFuture, epoch: 99 }; // invalid signature!
  const rForged = applyRefresh(createClientState(), {
    authorityRaw: JSON.stringify(badSigFuture),
    keys,
    nowIso: '2030-01-01T10:00:00Z',
  });
  assert.equal(rForged.ok, false);
  assert.notEqual(rForged.unknownTime, true);

  // 2. Establish active G1 in epoch 0
  const s1 = mkSnap(genId(1), 0, 'initial', '2030-01-01T11:00:00Z', [], []);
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
        currentGeneration: genId(1),
        currentManifestSha256: s1.mHash,
        epochChainComplete: true,
        epochChain: [{ generation: genId(1), manifestSha256: s1.mHash, issued: '2030-01-01T11:00:00Z' }],
      },
      kp.privateKey,
    ),
  );
  const st1 = applyRefresh(createClientState(), {
    authorityRaw: a1,
    manifestRaw: s1.mRaw,
    bundleRaw: s1.bRaw,
    keys,
    nowIso: '2030-01-01T11:05:00Z',
  }).state;

  // 3. Mid-epoch forged empty-chain suspension MUST be rejected (cannot forge suspendedAtEpochBoundary=true)
  const aForgedEmptySusp = JSON.stringify(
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
        epochChain: [],
        suspensionReason: 'Forged boundary',
      },
      kp.privateKey,
    ),
  );
  assert.equal(applyRefresh(st1, { authorityRaw: aForgedEmptySusp, keys, nowIso: '2030-01-01T12:05:00Z' }).ok, false);

  // 4. Legitimate mid-epoch suspension MUST retain same-epoch anchor so subsequent same-epoch forked chain is rejected!
  const aValidSusp = JSON.stringify(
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
        epochChain: [{ generation: genId(1), manifestSha256: s1.mHash, issued: '2030-01-01T11:00:00Z' }],
        suspensionReason: 'Temporary overflow',
      },
      kp.privateKey,
    ),
  );
  const stSusp = applyRefresh(st1, { authorityRaw: aValidSusp, keys, nowIso: '2030-01-01T12:05:00Z' }).state;
  assert.equal(stSusp.pending, true);

  // Attempt same-epoch recovery with forked epochChain [G_fork1, G_fork2] omitting G1 -> MUST reject!
  const sFork1 = mkSnap(genId(701), 0, 'initial', '2030-01-01T12:30:00Z', [], []);
  const sFork2 = mkSnap(genId(702), 0, 'regular', '2030-01-01T13:00:00Z', [], [], genId(701), sFork1.mHash);
  const aForkRec = JSON.stringify(
    signAuthorityStatement(
      {
        schema: 3,
        spec: 'OS-1.0-rc8',
        keyId: kp.keyId,
        epoch: 0,
        state: 'active',
        issued: '2030-01-01T13:00:00Z',
        validUntil: '2030-01-02T13:00:00Z',
        currentGeneration: genId(702),
        currentManifestSha256: sFork2.mHash,
        epochChainComplete: true,
        epochChain: [
          { generation: genId(701), manifestSha256: sFork1.mHash, issued: '2030-01-01T12:30:00Z' },
          { generation: genId(702), manifestSha256: sFork2.mHash, issued: '2030-01-01T13:00:00Z' },
        ],
      },
      kp.privateKey,
    ),
  );
  const rForkRec = applyRefresh(stSusp, {
    authorityRaw: aForkRec,
    manifestRaw: sFork2.mRaw,
    bundleRaw: sFork2.bRaw,
    priorManifestRaw: sFork1.mRaw,
    priorBundleRaw: sFork1.bRaw,
    keys,
    nowIso: '2030-01-01T13:05:00Z',
  });
  assert.equal(rForkRec.ok, false);
  assert.match(rForkRec.error, /fork/i);
});
