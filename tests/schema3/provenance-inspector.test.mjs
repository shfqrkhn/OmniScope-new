import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { inspectProvenance } from '../../src/schema3/provenance.mjs';
import { inspectProvenanceWeb } from '../../src/schema3/provenance-web.mjs';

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
    ],
    ...overrides,
  };
}

function makeChain() {
  const kp = generateAuthorityKeyPair('prov_k1');
  const g1 = genId(1);
  const bundleRaw = JSON.stringify(makeBaseBundle(g1));
  const manifestRaw = JSON.stringify(makeBaseManifest(g1, bundleRaw));
  const manifestSha256 = sha256Hex(manifestRaw);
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
      currentManifestSha256: manifestSha256,
      epochChainComplete: true,
      epochChain: [{ generation: g1, manifestSha256, issued: '2030-01-01T11:00:00Z' }],
    },
    kp.privateKey,
  );
  return {
    kp,
    keys: { [kp.keyId]: kp.publicKeyRaw },
    nowIso: '2030-01-01T12:00:00Z',
    authorityRaw: JSON.stringify(stmt),
    manifestRaw,
    bundleRaw,
    stmt,
  };
}

const check = (result, name) => result.checks.find((c) => c.name === name);

test('provenance inspector accepts a valid authority+manifest+bundle chain', () => {
  const f = makeChain();
  const r = inspectProvenance(
    { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: f.bundleRaw },
    f.keys,
    f.nowIso,
  );
  assert.equal(r.verdict, 'valid');
  assert.deepEqual(
    r.checks.map((c) => c.name),
    ['authority', 'manifest-schema', 'manifest-digest', 'authority-manifest', 'chain', 'bundle'],
  );
  assert.equal(check(r, 'authority').ok, true);
  assert.equal(check(r, 'authority').state, 'active');
  assert.equal(check(r, 'manifest-schema').ok, true);
  assert.equal(check(r, 'manifest-digest').ok, true);
  assert.equal(check(r, 'authority-manifest').ok, true);
  assert.equal(check(r, 'chain').ok, true);
  assert.equal(check(r, 'bundle').ok, true);
});

test('provenance inspector rejects expired and tampered authority statements', () => {
  const f = makeChain();
  const expired = inspectProvenance(
    { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: f.bundleRaw },
    f.keys,
    '2030-01-03T12:00:00Z',
  );
  assert.equal(expired.verdict, 'invalid');
  assert.equal(check(expired, 'authority').ok, false);
  assert.match(check(expired, 'authority').error, /expired/);

  const tampered = JSON.stringify({ ...f.stmt, epoch: 1 });
  const bad = inspectProvenance({ authorityRaw: tampered }, f.keys, f.nowIso);
  assert.equal(bad.verdict, 'invalid');
  assert.equal(check(bad, 'authority').ok, false);
});

test('provenance inspector flags manifest digest mismatch and chain breaks independently', () => {
  const f = makeChain();
  const g2 = genId(2);
  const otherManifestRaw = JSON.stringify(makeBaseManifest(g2, f.bundleRaw));
  const mismatch = inspectProvenance({ authorityRaw: f.authorityRaw, manifestRaw: otherManifestRaw }, f.keys, f.nowIso);
  assert.equal(check(mismatch, 'authority').ok, true);
  assert.equal(check(mismatch, 'manifest-digest').ok, false);
  assert.equal(mismatch.verdict, 'invalid');

  const chainStmt = signAuthorityStatement(
    {
      ...f.stmt,
      epochChain: [
        {
          generation: f.stmt.currentGeneration,
          manifestSha256: f.stmt.currentManifestSha256,
          issued: '2030-01-01T10:00:00Z',
        },
      ],
    },
    f.kp.privateKey,
  );
  const chainBreak = inspectProvenance(
    { authorityRaw: JSON.stringify(chainStmt), manifestRaw: f.manifestRaw },
    f.keys,
    f.nowIso,
  );
  assert.equal(check(chainBreak, 'manifest-digest').ok, true);
  assert.equal(check(chainBreak, 'chain').ok, false);
  assert.equal(chainBreak.verdict, 'invalid');
});

test('provenance inspector surfaces suspended state and missing/unknown authority', () => {
  const f = makeChain();
  const susp = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 1,
      state: 'suspended',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-03T11:00:00Z',
      epochChainComplete: true,
      epochChain: [],
      suspensionReason: 'Epoch 1 boundary suspension',
    },
    f.kp.privateKey,
  );
  const r = inspectProvenance({ authorityRaw: JSON.stringify(susp) }, f.keys, '2030-01-01T12:00:00Z');
  assert.equal(check(r, 'authority').ok, true);
  assert.equal(check(r, 'authority').state, 'suspended');
  assert.equal(r.verdict, 'valid');

  const missing = inspectProvenance({}, f.keys, f.nowIso);
  assert.equal(missing.verdict, 'invalid');
  assert.equal(check(missing, 'authority').ok, false);
  assert.equal(check(missing, 'authority').error, 'Missing AuthorityStatement');

  const unknown = inspectProvenance({ authorityRaw: f.authorityRaw }, {}, f.nowIso);
  assert.equal(unknown.verdict, 'invalid');
  assert.equal(check(unknown, 'authority').ok, false);
});

test('provenance inspector flags tampered bundle and is read-only', () => {
  const f = makeChain();
  const tamperedBundle = f.bundleRaw.replace('Montreal', 'M0ntreal');
  const r = inspectProvenance(
    { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: tamperedBundle },
    f.keys,
    f.nowIso,
  );
  assert.equal(check(r, 'bundle').ok, false);
  assert.equal(r.verdict, 'invalid');

  const frozenKeys = Object.freeze({ ...f.keys });
  const before = JSON.stringify(frozenKeys);
  const input = Object.freeze({
    authorityRaw: f.authorityRaw,
    manifestRaw: f.manifestRaw,
    bundleRaw: f.bundleRaw,
  });
  const ok = inspectProvenance(input, frozenKeys, f.nowIso, Object.freeze({}));
  assert.equal(ok.verdict, 'valid');
  assert.equal(JSON.stringify(frozenKeys), before);
  assert.equal(input.authorityRaw, f.authorityRaw);
  assert.equal(input.manifestRaw, f.manifestRaw);
  assert.equal(input.bundleRaw, f.bundleRaw);
});

test('provenance inspector flags signed authority/manifest cross-field mismatch', () => {
  const f = makeChain();
  const g2 = genId(2);
  const bundle2Raw = JSON.stringify(makeBaseBundle(g2));
  const manifest2Raw = JSON.stringify(makeBaseManifest(g2, bundle2Raw));
  const stmt = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-02T11:00:00Z',
      currentGeneration: f.stmt.currentGeneration,
      currentManifestSha256: sha256Hex(manifest2Raw),
      epochChainComplete: true,
      epochChain: [
        {
          generation: f.stmt.currentGeneration,
          manifestSha256: sha256Hex(manifest2Raw),
          issued: '2030-01-01T11:00:00Z',
        },
      ],
    },
    f.kp.privateKey,
  );
  const r = inspectProvenance(
    { authorityRaw: JSON.stringify(stmt), manifestRaw: manifest2Raw, bundleRaw: bundle2Raw },
    f.keys,
    f.nowIso,
  );
  assert.equal(check(r, 'authority').ok, true);
  assert.equal(check(r, 'manifest-digest').ok, true);
  assert.equal(check(r, 'chain').ok, true);
  assert.equal(check(r, 'bundle').ok, true);
  assert.equal(check(r, 'authority-manifest').ok, false);
  assert.equal(r.verdict, 'invalid');
});

test('provenance inspector rejects unknown manifest and authority fields', () => {
  const f = makeChain();
  const bloated = { ...makeBaseManifest(f.stmt.currentGeneration, f.bundleRaw), bogusField: 1 };
  const bloatedRaw = JSON.stringify(bloated);
  const stmt = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-02T11:00:00Z',
      currentGeneration: f.stmt.currentGeneration,
      currentManifestSha256: sha256Hex(bloatedRaw),
      epochChainComplete: true,
      epochChain: [
        { generation: f.stmt.currentGeneration, manifestSha256: sha256Hex(bloatedRaw), issued: '2030-01-01T11:00:00Z' },
      ],
    },
    f.kp.privateKey,
  );
  const r = inspectProvenance({ authorityRaw: JSON.stringify(stmt), manifestRaw: bloatedRaw }, f.keys, f.nowIso);
  assert.equal(check(r, 'authority').ok, true);
  assert.equal(check(r, 'manifest-schema').ok, false);
  assert.match(check(r, 'manifest-schema').error, /Manifest keys invalid/);
  assert.equal(r.verdict, 'invalid');

  const bogusAuthority = signAuthorityStatement({ ...f.stmt, bogusField: 1 }, f.kp.privateKey);
  const rb = inspectProvenance({ authorityRaw: JSON.stringify(bogusAuthority) }, f.keys, f.nowIso);
  assert.equal(check(rb, 'authority').ok, false);
  assert.equal(rb.verdict, 'invalid');
});

test('provenance inspector gives suspended-specific failure when a manifest is presented', () => {
  const f = makeChain();
  const susp = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 1,
      state: 'suspended',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-03T11:00:00Z',
      epochChainComplete: true,
      epochChain: [],
      suspensionReason: 'Epoch 1 boundary suspension',
    },
    f.kp.privateKey,
  );
  const r = inspectProvenance(
    { authorityRaw: JSON.stringify(susp), manifestRaw: f.manifestRaw },
    f.keys,
    '2030-01-01T12:00:00Z',
  );
  assert.equal(check(r, 'authority').ok, true);
  assert.equal(check(r, 'authority').state, 'suspended');
  assert.equal(check(r, 'manifest-digest').ok, false);
  assert.match(check(r, 'manifest-digest').error, /[Ss]uspended/);
  assert.equal(r.verdict, 'invalid');
});

function makeRegularChain() {
  const kp = generateAuthorityKeyPair('prov_reg_k1');
  const keys = { [kp.keyId]: kp.publicKeyRaw };
  const g1 = genId(1);
  const g2 = genId(2);
  const bundle1Raw = JSON.stringify(makeBaseBundle(g1));
  const manifest1Raw = JSON.stringify(makeBaseManifest(g1, bundle1Raw));
  const digest1 = sha256Hex(manifest1Raw);
  const bundle2Raw = JSON.stringify(makeBaseBundle(g2));
  const manifest2 = makeBaseManifest(g2, bundle2Raw, {
    mode: 'regular',
    issued: '2030-01-01T13:00:00Z',
    prior: g1,
    priorHash: digest1,
  });
  const manifest2Raw = JSON.stringify(manifest2);
  const digest2 = sha256Hex(manifest2Raw);
  const stmt = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T14:00:00Z',
      validUntil: '2030-01-03T14:00:00Z',
      currentGeneration: g2,
      currentManifestSha256: digest2,
      epochChainComplete: true,
      epochChain: [
        { generation: g1, manifestSha256: digest1, issued: '2030-01-01T11:00:00Z' },
        { generation: g2, manifestSha256: digest2, issued: '2030-01-01T13:00:00Z' },
      ],
    },
    kp.privateKey,
  );
  return { kp, keys, g1, g2, digest1, digest2, bundle2Raw, manifest2Raw, authorityRaw: JSON.stringify(stmt) };
}

test('provenance inspector accepts regular-mode chain and rejects checkpoint equivocation', () => {
  const f = makeRegularChain();
  const ok = inspectProvenance(
    { authorityRaw: f.authorityRaw, manifestRaw: f.manifest2Raw, bundleRaw: f.bundle2Raw },
    f.keys,
    '2030-01-01T15:00:00Z',
  );
  assert.equal(ok.verdict, 'valid');
  assert.equal(check(ok, 'chain').ok, true);

  const continuity = inspectProvenance(
    {
      authorityRaw: f.authorityRaw,
      manifestRaw: f.manifest2Raw,
      checkpoint: { generation: f.g1, manifestSha256: f.digest1, issued: '2030-01-01T11:00:00Z' },
    },
    f.keys,
    '2030-01-01T15:00:00Z',
  );
  assert.equal(check(continuity, 'chain').ok, true);

  const equivocation = inspectProvenance(
    {
      authorityRaw: f.authorityRaw,
      manifestRaw: f.manifest2Raw,
      checkpoint: { generation: f.g2, manifestSha256: '0'.repeat(64), issued: '2030-01-01T13:00:00Z' },
    },
    f.keys,
    '2030-01-01T15:00:00Z',
  );
  assert.equal(check(equivocation, 'chain').ok, false);
  assert.match(check(equivocation, 'chain').error, /equivocation/);
  assert.equal(equivocation.verdict, 'invalid');
});

test('provenance inspector forwards opts and propagates device-clock skew', () => {
  const f = makeChain();
  const wrongSpec = inspectProvenance({ authorityRaw: f.authorityRaw }, f.keys, f.nowIso, {
    expectedSpec: 'OS-9.9-wrong',
  });
  assert.equal(check(wrongSpec, 'authority').ok, false);
  assert.match(check(wrongSpec, 'authority').error, /spec mismatch/);

  const skewed = inspectProvenance({ authorityRaw: f.authorityRaw }, f.keys, '2030-01-01T10:00:00Z');
  assert.equal(check(skewed, 'authority').ok, false);
  assert.equal(check(skewed, 'authority').unknownTime, true);
  assert.equal(skewed.verdict, 'invalid');
});

test('provenance web twin accepts a valid chain and rejects expired authority', async () => {
  const f = makeChain();
  const hexKeys = { [f.kp.keyId]: f.kp.publicKeyRaw.toString('hex') };
  const ok = await inspectProvenanceWeb(
    { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: f.bundleRaw },
    hexKeys,
    f.nowIso,
  );
  assert.equal(ok.verdict, 'valid');
  assert.deepEqual(
    ok.checks.map((c) => c.name),
    ['authority', 'manifest-schema', 'manifest-digest', 'authority-manifest', 'chain', 'bundle'],
  );
  assert.equal(check(ok, 'authority').state, 'active');

  const expired = await inspectProvenanceWeb({ authorityRaw: f.authorityRaw }, hexKeys, '2030-01-03T12:00:00Z');
  assert.equal(check(expired, 'authority').ok, false);
  assert.match(check(expired, 'authority').error, /expired/);
  assert.equal(expired.verdict, 'invalid');
});

test('provenance web twin flags cross-field mismatch, suspended manifest, and checkpoint equivocation', async () => {
  const f = makeChain();
  const hexKeys = { [f.kp.keyId]: f.kp.publicKeyRaw.toString('hex') };
  const g2 = genId(2);
  const bundle2Raw = JSON.stringify(makeBaseBundle(g2));
  const manifest2Raw = JSON.stringify(makeBaseManifest(g2, bundle2Raw));
  const crossStmt = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 0,
      state: 'active',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-02T11:00:00Z',
      currentGeneration: f.stmt.currentGeneration,
      currentManifestSha256: sha256Hex(manifest2Raw),
      epochChainComplete: true,
      epochChain: [
        {
          generation: f.stmt.currentGeneration,
          manifestSha256: sha256Hex(manifest2Raw),
          issued: '2030-01-01T11:00:00Z',
        },
      ],
    },
    f.kp.privateKey,
  );
  const cross = await inspectProvenanceWeb(
    { authorityRaw: JSON.stringify(crossStmt), manifestRaw: manifest2Raw, bundleRaw: bundle2Raw },
    hexKeys,
    f.nowIso,
  );
  assert.equal(check(cross, 'authority-manifest').ok, false);
  assert.equal(cross.verdict, 'invalid');

  const susp = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: f.kp.keyId,
      epoch: 1,
      state: 'suspended',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-03T11:00:00Z',
      epochChainComplete: true,
      epochChain: [],
      suspensionReason: 'Epoch 1 boundary suspension',
    },
    f.kp.privateKey,
  );
  const suspResult = await inspectProvenanceWeb(
    { authorityRaw: JSON.stringify(susp), manifestRaw: f.manifestRaw },
    hexKeys,
    '2030-01-01T12:00:00Z',
  );
  assert.equal(check(suspResult, 'authority').state, 'suspended');
  assert.match(check(suspResult, 'manifest-digest').error, /[Ss]uspended/);
  assert.equal(suspResult.verdict, 'invalid');

  const reg = makeRegularChain();
  const regHexKeys = { [reg.kp.keyId]: reg.kp.publicKeyRaw.toString('hex') };
  const equivocation = await inspectProvenanceWeb(
    {
      authorityRaw: reg.authorityRaw,
      manifestRaw: reg.manifest2Raw,
      checkpoint: { generation: reg.g2, manifestSha256: '0'.repeat(64), issued: '2030-01-01T13:00:00Z' },
    },
    regHexKeys,
    '2030-01-01T15:00:00Z',
  );
  assert.equal(check(equivocation, 'chain').ok, false);
  assert.match(check(equivocation, 'chain').error, /equivocation/);
  assert.equal(equivocation.verdict, 'invalid');
});

test('provenance web twin stays total when WebCrypto verification throws', async () => {
  const f = makeChain();
  const hexKeys = { [f.kp.keyId]: f.kp.publicKeyRaw.toString('hex') };
  const noKeys = await inspectProvenanceWeb({ authorityRaw: f.authorityRaw }, null, f.nowIso);
  assert.equal(check(noKeys, 'authority').ok, false);
  assert.equal(noKeys.verdict, 'invalid');

  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
  try {
    const r = await inspectProvenanceWeb(
      { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: f.bundleRaw },
      hexKeys,
      f.nowIso,
    );
    assert.equal(check(r, 'authority').ok, false);
    assert.match(check(r, 'authority').error, /unavailable/);
    assert.equal(check(r, 'bundle').ok, false);
    assert.match(check(r, 'bundle').error, /unavailable/);
    assert.equal(r.verdict, 'invalid');
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }

  // Digest-only failure: authority still verifies, manifest digest is unavailable.
  const subtle = globalThis.crypto.subtle;
  const originalDigest = subtle.digest;
  subtle.digest = async () => {
    throw new Error('stubbed digest failure');
  };
  try {
    const r = await inspectProvenanceWeb(
      { authorityRaw: f.authorityRaw, manifestRaw: f.manifestRaw, bundleRaw: f.bundleRaw },
      hexKeys,
      f.nowIso,
    );
    assert.equal(check(r, 'authority').ok, true);
    assert.equal(check(r, 'manifest-digest').ok, false);
    assert.match(check(r, 'manifest-digest').error, /unavailable/);
    assert.equal(check(r, 'bundle').ok, false);
    assert.match(check(r, 'bundle').error, /unavailable/);
    assert.equal(r.verdict, 'invalid');
  } finally {
    subtle.digest = originalDigest;
  }
});
