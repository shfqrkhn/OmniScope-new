import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createClientState,
  migrateLegacyCache,
  openOffline,
  applyVerifiedRefresh as refresh,
  rollbackShell,
} from '../../src/client/sync-core.mjs';

// Model the boundary after signature and snapshot checks. Keep independent inputs for disagreement tests.
const time = (n) => new Date(Date.UTC(2030, 0, 1, 0, 0, n)).toISOString().replace('.000', '');
const entry = (n) => ({
  generation: String(n).padStart(32, '0'),
  manifestSha256: String(n).padStart(64, '0'),
  issued: time(n),
});
const empty = {
  schema: 3,
  privateSchema: 1,
  localEpochFloor: 0,
  lastAuthorityIssued: null,
  pending: false,
  suspendedAt: null,
  suspendedEpoch: null,
  suspendedAtEpochBoundary: false,
  currentGeneration: null,
  currentManifestSha256: null,
  currentIssued: null,
  currentManifest: null,
  currentBundle: null,
};
function snapshot(n) {
  const { generation, issued } = entry(n);
  const manifest = {
    generation,
    issued,
    epoch: 0,
    spec: 'OS-1.0-rc8',
    mode: n === 1 ? 'initial' : 'regular',
    sources: [{ id: 's', reviewDue: time(50), maxAgeSec: 30 }],
  };
  if (n > 1) Object.assign(manifest, { prior: entry(n - 1).generation, priorHash: entry(n - 1).manifestSha256 });
  return {
    ok: true,
    manifest,
    bundle: {
      generation,
      reports: [
        { id: 'r', sourceId: 's', eventId: 'ev', originId: 'o', revision: 1, retrieved: time(0), expires: time(40) },
      ],
      assessments: [{ id: 'a', reportId: 'r' }],
      areas: [],
    },
  };
}
function baseline(n = 1) {
  return {
    ...empty,
    currentGeneration: entry(n).generation,
    currentManifestSha256: entry(n).manifestSha256,
    currentIssued: time(n),
    lastAuthorityIssued: time(n),
    currentManifest: snapshot(n).manifest,
    currentBundle: snapshot(n).bundle,
  };
}
function update(n = 2) {
  const statement = {
    epoch: 0,
    spec: 'OS-1.0-rc8',
    state: 'active',
    issued: time(n),
    currentGeneration: entry(n).generation,
    currentManifestSha256: entry(n).manifestSha256,
    epochChainComplete: true,
    epochChain: Array.from({ length: n }, (_, i) => entry(i + 1)),
  };
  return {
    authCheck: { ok: true, statement },
    hasManifestAndBundle: true,
    manifestHash: entry(n).manifestSha256,
    snap: snapshot(n),
    hasPrior: n > 1,
    priorHash: entry(n - 1).manifestSha256,
    priorSnap: n > 1 ? snapshot(n - 1) : null,
  };
}

test('P2-52/53: offline visibility requires a complete baseline and no recovery hold', () => {
  assert.deepEqual(createClientState(), empty);
  for (const value of [false, 'old', 1, null])
    assert.deepEqual(migrateLegacyCache(value), { quarantined: false, state: empty });
  for (const schema of [1, 2, 4])
    assert.deepEqual(migrateLegacyCache({ schema }), {
      quarantined: true,
      requiresTrustedBaseline: true,
      // qqz V2: quarantined state holds pending=true (trusted recovery hold).
      state: { ...empty, pending: true },
    });
  const s = baseline();
  assert.deepEqual(migrateLegacyCache(s), { quarantined: false, state: s });
  assert.deepEqual(rollbackShell(s, 3), { ok: true, state: s });
  for (const version of [2, 3.1, '3'])
    assert.deepEqual(rollbackShell(s, version), {
      ok: false,
      error: 'Incompatible shell cannot read schema 3 public state',
    });
  for (const key of ['currentManifest', 'currentBundle'])
    assert.deepEqual(openOffline({ ...s, [key]: null }), {
      blocked: true,
      datedOffline: false,
      reason: 'No cached public baseline',
    });
  assert.deepEqual(openOffline({ ...s, pending: true }), {
    blocked: true,
    datedOffline: false,
    reason: 'Pending trusted recovery',
  });
  assert.deepEqual(openOffline(s), {
    blocked: false,
    datedOffline: true,
    manifest: s.currentManifest,
    bundle: s.currentBundle,
  });
});

test('Regular update validates payload, prior linkage and complete state before committing', () => {
  const s = baseline();
  assert.deepEqual(refresh(empty, update(1)), { ok: true, rebaselinedAfterWindowRollover: false, state: s });
  assert.deepEqual(refresh(s, update(1)), { ok: true, idempotent: true, state: s });
  for (const n of [2, 3])
    assert.deepEqual(refresh(s, update(n)), { ok: true, rebaselinedAfterWindowRollover: false, state: baseline(n) });
  for (const [edit, reason] of [
    [(v) => (v.hasManifestAndBundle = false), /Missing manifest/],
    [(v) => (v.manifestHash = 'different'), /Manifest digest/],
    [(v) => (v.snap = null), /Snapshot validation failed/],
    [(v) => (v.snap = { ok: false, error: 'bad bundle' }), /bad bundle/],
    ...['epoch', 'spec', 'generation'].map((k) => [(v) => (v.snap.manifest[k] = 'other'), /cross-field/]),
    [(v) => (v.snap.bundle.generation = 'other'), /cross-field/],
    [(v) => (v.authCheck.statement.epochChain[1].issued = time(1)), /Manifest.issued/],
    [(v) => v.authCheck.statement.epochChain.shift(), /regular mode requires len/],
    [(v) => (v.hasPrior = false), /requires prior manifest/],
    [(v) => (v.priorHash = 'other'), /Prior manifest digest/],
    [(v) => (v.priorSnap = null), /Prior snapshot invalid: invalid/],
    [(v) => (v.priorSnap = { ok: false, error: 'bad prior' }), /Prior snapshot invalid: bad prior/],
    ...['epoch', 'generation', 'issued'].map((k) => [
      (v) => (v.priorSnap.manifest[k] = k === 'issued' ? time(2) : 'other'),
      /Prior manifest generation/,
    ]),
    ...['generation', 'manifestSha256', 'issued'].map((k) => [
      (v) => (v.authCheck.statement.epochChain[0][k] = 'other'),
      /does not match prior/,
    ]),
    [(v) => (v.snap.bundle.assessments[0].reportId = 'x'), /reused Assessment.id: a/],
    [(v) => (v.snap.bundle.reports[0].revision = 2), /reused Report.id: r/],
    [(v) => (v.snap.bundle.reports[0].id = 'new'), /Prior revision 1 missing/],
    [(v) => (v.snap.bundle.reports = []), /Active chain disappeared/],
    [
      (v) => v.priorSnap.bundle.reports.push({ ...v.priorSnap.bundle.reports[0], id: 'r2', revision: 2 }),
      /Revision regression/,
    ],
  ]) {
    const v = update();
    edit(v);
    const out = refresh(s, v);
    assert.equal(out.ok, false, String(edit));
    assert.match(out.error, reason);
    assert.deepEqual(out.state, { ...baseline(), lastAuthorityIssued: time(2) });
  }
  assert.deepEqual(s, baseline());
});

test('Suspensions preserve checkpoints within an epoch and clear them across epochs', () => {
  const s = baseline();
  const suspend = (patch = {}) => ({
    authCheck: {
      ok: true,
      statement: {
        epoch: 0,
        issued: time(2),
        state: 'suspended',
        epochChain: [entry(1)],
        epochChainComplete: true,
        ...patch,
      },
    },
  });
  const held = { ...s, pending: true, suspendedAt: time(2), lastAuthorityIssued: time(2), suspendedEpoch: 0 };
  assert.deepEqual(refresh(s, suspend()), { ok: true, suspended: true, state: held });
  for (const epochChain of [[], [entry(1)]]) {
    const next = {
      ...empty,
      localEpochFloor: 1,
      pending: true,
      suspendedAt: time(2),
      lastAuthorityIssued: time(2),
      suspendedEpoch: 1,
      suspendedAtEpochBoundary: !epochChain.length,
    };
    assert.deepEqual(refresh(s, suspend({ epoch: 1, epochChain })), { ok: true, suspended: true, state: next });
  }
  for (const [epochChain, reason] of [
    [[], /empty epochChain/],
    [[entry(2)], /checkpoint missing/],
    [[{ ...entry(1), issued: time(0) }], /equivocation/],
    [[{ ...entry(1), manifestSha256: 'other' }], /equivocation/],
  ]) {
    const out = refresh(s, suspend({ epochChain }));
    assert.equal(out.ok, false);
    assert.match(out.error, reason);
    assert.deepEqual(out.state, s);
  }
  const rollover = Array.from({ length: 256 }, (_, i) => entry(i + 2));
  assert.deepEqual(refresh(s, suspend({ issued: time(258), epochChain: rollover, epochChainComplete: false })), {
    ok: true,
    suspended: true,
    state: { ...held, lastAuthorityIssued: time(258), suspendedAt: time(258) },
  });
  const equal = refresh(
    s,
    suspend({
      issued: time(258),
      epochChain: [{ ...entry(2), issued: time(1) }, ...rollover.slice(1)],
      epochChainComplete: false,
    }),
  );
  assert.equal(equal.ok, false);
  assert.match(equal.error, /checkpoint missing/);
  const retry = update();
  retry.authCheck.statement.issued = time(3);
  const rejected = refresh(held, retry);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /suspension recovery requires/);
  assert.deepEqual(rejected.state, { ...held, lastAuthorityIssued: time(3) });
  assert.deepEqual(refresh(held, update(3)), { ok: true, rebaselinedAfterWindowRollover: false, state: baseline(3) });
});

test('Active chains cannot vanish before the earliest expiry, rights review or age limit', () => {
  for (const cutoff of ['expires', 'reviewDue', 'maxAgeSec']) {
    for (const seconds of [1, 2, 3]) {
      const v = update();
      const prev = v.priorSnap;
      if (cutoff === 'expires') prev.bundle.reports[0].expires = time(seconds);
      else v.snap.manifest.sources[0][cutoff] = cutoff === 'reviewDue' ? time(seconds) : seconds;
      v.snap.bundle.reports = [];
      v.snap.bundle.assessments = [];
      const out = refresh(empty, v);
      assert.equal(out.ok, seconds <= 2, cutoff + seconds);
      if (seconds > 2) assert.match(out.error, /Active chain disappeared/);
    }
  }
  const v = update();
  v.snap.manifest.sources = [];
  v.snap.bundle.reports = [];
  assert.match(refresh(empty, v).error, /Active chain disappeared/);
});

test('Missing, replayed and untrusted statements cannot advance state', () => {
  const s = baseline();
  assert.deepEqual(refresh(s, {}), { ok: false, state: s, error: 'Missing AuthorityStatement' });
  assert.deepEqual(refresh(s, { authCheck: { ok: false, unknownTime: true, error: 'clock' } }), {
    ok: false,
    unknownTime: true,
    state: s,
    error: 'clock',
  });
  assert.deepEqual(refresh(s, { authCheck: { ok: false, error: 'invalid' } }), {
    ok: false,
    state: s,
    error: 'invalid',
  });
  const old = update();
  old.authCheck.statement.issued = time(0);
  assert.match(refresh(s, old).error, /replay rejected/);
  const advanced = { ...s, localEpochFloor: 1 };
  assert.deepEqual(refresh(advanced, update()), {
    ok: false,
    state: advanced,
    error: 'AuthorityStatement epoch regression',
  });
  const interrupted = update();
  interrupted.authCheck.statement.epoch = 1;
  interrupted.hasManifestAndBundle = false;
  assert.deepEqual(refresh(s, interrupted), {
    ok: false,
    error: 'Missing manifest or bundle payload',
    state: { ...empty, pending: true, localEpochFloor: 1, lastAuthorityIssued: time(2) },
  });
});

test('Continuity distinguishes fork, rollover, idempotence and same-epoch reset', () => {
  const s = baseline();
  const reject = (state, v, reason) => {
    const out = refresh(state, v);
    assert.equal(out.ok, false);
    assert.match(out.error, reason);
    assert.deepEqual(out.state, { ...state, lastAuthorityIssued: v.authCheck.statement.issued });
  };
  for (const mode of ['initial', 'purge']) {
    const v = update();
    v.snap.manifest.mode = mode;
    reject(s, v, /requires len/);
    v.authCheck.statement.epochChain.shift();
    reject(s, v, /Unauthorized same-epoch/);
    v.authCheck.statement.epochChainComplete = false;
    reject(empty, v, /requires len/);
    v.authCheck.statement.epochChainComplete = true;
    const held = { ...empty, pending: true, suspendedAt: time(1), suspendedEpoch: 0 };
    reject(held, v, /only after epoch-boundary/);
    assert.equal(refresh({ ...held, suspendedAtEpochBoundary: true }, v).ok, true);
  }
  reject({ ...s, currentManifestSha256: 'other' }, update(1), /changed manifest bytes/);
  reject({ ...s, pending: true }, update(1), /Pending state/);
  reject({ ...s, currentIssued: time(2) }, update(2), /older or equal-time/);
  for (const key of ['issued', 'manifestSha256']) {
    const v = update(3);
    v.authCheck.statement.epochChain[0][key] = key === 'issued' ? time(0) : 'different';
    reject(s, v, /equivocation/);
  }
  const missing = update(3);
  missing.authCheck.statement.epochChain.shift();
  reject(s, missing, /continuity violation/);
  const rollover = update(257);
  rollover.authCheck.statement.epochChain.shift();
  rollover.authCheck.statement.epochChainComplete = false;
  assert.deepEqual(refresh(s, rollover), { ok: true, rebaselinedAfterWindowRollover: true, state: baseline(257) });
  reject({ ...s, currentIssued: time(2) }, rollover, /continuity violation/);
  const gap = update(3);
  gap.priorSnap.bundle.reports = [];
  gap.priorSnap.bundle.assessments = [];
  gap.snap.bundle.reports = [];
  gap.snap.bundle.assessments = [];
  reject(s, gap, /Active chain disappeared/);
  const reused = update(3);
  reused.priorSnap.bundle.assessments = [];
  reused.snap.bundle.assessments[0].reportId = 'unrelated';
  reject(s, reused, /reused Assessment.id/);
});

test('Recovery boundaries reject equal timestamps and unauthorised empty chains', () => {
  const s = {
    ...empty,
    localEpochFloor: 1,
    pending: true,
    suspendedAt: time(1),
    suspendedEpoch: 1,
    lastAuthorityIssued: time(1),
  };
  const auth = { epoch: 1, state: 'suspended', issued: time(2), epochChain: [], epochChainComplete: true };
  const bad = refresh(s, { authCheck: { ok: true, statement: auth } });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /empty epochChain/);
  assert.deepEqual(bad.state, s);
  const boundary = { ...s, suspendedAtEpochBoundary: true };
  assert.equal(refresh(boundary, { authCheck: { ok: true, statement: auth } }).suspended, true);
  const v = update(1);
  v.authCheck.statement.epoch = 1;
  v.snap.manifest.epoch = 1;
  assert.match(refresh(boundary, v).error, /suspension recovery requires/);
  v.authCheck.statement.issued = time(2);
  assert.match(refresh(boundary, v).error, /suspension recovery requires/);
  const late = update(2);
  late.authCheck.statement.issued = time(1);
  assert.match(refresh(baseline(), late).error, /Manifest.issued inconsistent/);
});

test('P2-52: a six-hour offline restart and failed authentication retain a dated snapshot', () => {
  const s = baseline();
  const later = time(21601);
  const expected = { blocked: false, datedOffline: true, manifest: s.currentManifest, bundle: s.currentBundle };
  assert.deepEqual(openOffline(JSON.parse(JSON.stringify(s)), later), expected);
  for (const authCheck of [undefined, { ok: false, error: 'invalid candidate' }]) {
    const out = refresh(s, { authCheck });
    assert.equal(out.ok, false);
    assert.equal(out.state.pending, false);
    assert.deepEqual(openOffline(out.state, later), expected);
  }
});

test('One unexpired prior revision keeps a chain mandatory even if the other expired', () => {
  const v = update();
  const previous = v.priorSnap.bundle.reports;
  previous.push({ ...previous[0], id: 'r2', revision: 2, expires: time(2) });
  v.snap.bundle.reports = [];
  v.snap.bundle.assessments = [];
  assert.match(refresh(empty, v).error, /Active chain disappeared/);
  v.snap.bundle.reports = structuredClone(previous);
  assert.equal(refresh(empty, v).ok, true);
  v.snap.bundle.reports.shift();
  assert.match(refresh(empty, v).error, /Prior revision 1 missing/);
});

test('Regular mode requires a prior even if the client has no local snapshot', () => {
  const v = update(3);
  v.authCheck.statement.epochChain = v.authCheck.statement.epochChain.slice(-2);
  assert.equal(refresh(empty, v).ok, true);
  v.snap.bundle.generation = 'unexpected';
  assert.match(refresh(empty, v).error, /cross-field mismatch/);
  const s = baseline();
  const suspended = { epoch: 0, state: 'suspended', issued: time(2), epochChain: [entry(1)], epochChainComplete: true };
  const resumed = refresh(empty, { authCheck: { ok: true, statement: suspended } });
  assert.equal(resumed.suspended, true);
  assert.equal(resumed.state.suspendedAtEpochBoundary, false);
  const held = refresh(s, { authCheck: { ok: true, statement: suspended } });
  assert.equal(held.state.currentGeneration, s.currentGeneration);
});
