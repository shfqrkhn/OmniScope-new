// A2: private snapshot import must enforce the same mode/chain, prior-linkage,
// checkpoint-equivocation, and post-suspension rules as the sync state machine.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSnapshotChain } from '../../src/schema3/validate-core.mjs';

const G1 = '00000000000000000000000000000001';
const G2 = '00000000000000000000000000000002';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

const manifestRegular = {
  mode: 'regular',
  epoch: 1,
  generation: G2,
  prior: G1,
  priorHash: SHA_A,
  issued: '2030-01-01T12:00:00Z',
};
const authRegular = {
  epoch: 1,
  issued: '2030-01-01T12:30:00Z',
  epochChainComplete: true,
  currentGeneration: G2,
  currentManifestSha256: SHA_B,
  epochChain: [
    { generation: G1, manifestSha256: SHA_A, issued: '2030-01-01T10:00:00Z' },
    { generation: G2, manifestSha256: SHA_B, issued: '2030-01-01T12:00:00Z' },
  ],
};

test('A2: regular happy path passes', () => {
  const res = checkSnapshotChain({ manifest: manifestRegular, authority: authRegular, manifestSha256: SHA_B });
  assert.equal(res.ok, true, res.error);
});

test('A2: regular mode with one-entry chain is rejected', () => {
  const auth = { ...authRegular, epochChain: [authRegular.epochChain[1]] };
  const res = checkSnapshotChain({ manifest: manifestRegular, authority: auth, manifestSha256: SHA_B });
  assert.equal(res.ok, false);
  assert.match(res.error, /regular/);
});

test('A2: initial/purge mode requires one-entry complete chain', () => {
  const manifest = { ...manifestRegular, mode: 'purge', prior: undefined, priorHash: undefined };
  const res = checkSnapshotChain({ manifest, authority: authRegular, manifestSha256: SHA_B });
  assert.equal(res.ok, false);
  assert.match(res.error, /purge/);
  const okRes = checkSnapshotChain({
    manifest,
    authority: { ...authRegular, epochChain: [authRegular.epochChain[1]] },
    manifestSha256: SHA_B,
  });
  assert.equal(okRes.ok, true, okRes.error);
});

test('A2: epochChain[-2] must match prior + priorHash', () => {
  const auth = {
    ...authRegular,
    epochChain: [{ ...authRegular.epochChain[0], manifestSha256: SHA_B }, authRegular.epochChain[1]],
  };
  const res = checkSnapshotChain({ manifest: manifestRegular, authority: auth, manifestSha256: SHA_B });
  assert.equal(res.ok, false);
  assert.match(res.error, /epochChain\[-2\]/);
});

test('A2: checkpoint equivocation (same generation, changed bytes; same issued, forked generation)', () => {
  const sameGen = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: { generation: G2, manifestSha256: SHA_A, issued: '2030-01-01T12:00:00Z' },
  });
  assert.equal(sameGen.ok, false);
  const forked = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: { generation: G1, manifestSha256: SHA_A, issued: '2030-01-01T12:00:00Z' },
  });
  assert.equal(forked.ok, false);
});

test('A2: same-epoch suspension recovery requires strictly later issued stamps', () => {
  const suspension = { suspendedAt: '2030-01-01T12:00:00Z', suspendedEpoch: 1, suspendedAtEpochBoundary: true };
  const equal = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    suspension,
  });
  assert.equal(equal.ok, false);
  assert.match(equal.error, /suspendedAt/);
});

test('A2: purge recovery after non-boundary suspension is rejected; after boundary allowed', () => {
  const manifestPurge = { mode: 'purge', epoch: 1, generation: G2, issued: '2030-01-01T13:00:00Z' };
  const authPurge = {
    epoch: 1,
    issued: '2030-01-01T13:30:00Z',
    epochChainComplete: true,
    currentGeneration: G2,
    currentManifestSha256: SHA_B,
    epochChain: [{ generation: G2, manifestSha256: SHA_B, issued: '2030-01-01T13:00:00Z' }],
  };
  const nonBoundary = checkSnapshotChain({
    manifest: manifestPurge,
    authority: authPurge,
    manifestSha256: SHA_B,
    suspension: { suspendedAt: '2030-01-01T11:00:00Z', suspendedEpoch: 1, suspendedAtEpochBoundary: false },
  });
  assert.equal(nonBoundary.ok, false);
  assert.match(nonBoundary.error, /boundary/);
  const boundary = checkSnapshotChain({
    manifest: manifestPurge,
    authority: authPurge,
    manifestSha256: SHA_B,
    suspension: { suspendedAt: '2030-01-01T11:00:00Z', suspendedEpoch: 1, suspendedAtEpochBoundary: true },
  });
  assert.equal(boundary.ok, true, boundary.error);
});

test('P2-2: checkpoint must appear exactly in epochChain (same-epoch continuity)', () => {
  const exact = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: { generation: G1, manifestSha256: SHA_A, issued: '2030-01-01T10:00:00Z', epoch: 1 },
  });
  assert.equal(exact.ok, true, exact.error);

  const absent = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: {
      generation: '00000000000000000000000000000009',
      manifestSha256: SHA_A,
      issued: '2030-01-01T10:00:00Z',
      epoch: 1,
    },
  });
  assert.equal(absent.ok, false);
  assert.match(absent.error, /epochChain|continuity/);

  const equivocated = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: { generation: G1, manifestSha256: SHA_B, issued: '2030-01-01T10:00:00Z', epoch: 1 },
  });
  assert.equal(equivocated.ok, false);
});

test('P2-2: same-epoch fork with non-monotonic issued is rejected; aged-out checkpoint rebaselines', () => {
  const staleIssued = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: { generation: G1, manifestSha256: SHA_A, issued: '2030-01-01T12:00:00Z', epoch: 1 },
  });
  assert.equal(staleIssued.ok, false);

  const agedOut = checkSnapshotChain({
    manifest: manifestRegular,
    authority: { ...authRegular, epochChainComplete: false },
    manifestSha256: SHA_B,
    checkpoint: {
      generation: '00000000000000000000000000000009',
      manifestSha256: SHA_A,
      issued: '2030-01-01T09:00:00Z',
      epoch: 1,
    },
  });
  assert.equal(agedOut.ok, true, agedOut.error);
});

test('P2-2r: future-epoch checkpoint does NOT skip continuity', () => {
  const res = checkSnapshotChain({
    manifest: manifestRegular,
    authority: authRegular,
    manifestSha256: SHA_B,
    checkpoint: {
      generation: '00000000000000000000000000000009',
      manifestSha256: SHA_A,
      issued: '2030-01-01T10:00:00Z',
      epoch: 5,
    },
  });
  assert.equal(res.ok, false);
  assert.match(res.error, /epochChain|continuity/);
});

test('P2-6r: lax checkpoint epochs (-1, 0.5, future+aged-out) never skip continuity', () => {
  for (const epoch of [-1, 0.5]) {
    const res = checkSnapshotChain({
      manifest: manifestRegular,
      authority: authRegular,
      manifestSha256: SHA_B,
      checkpoint: {
        generation: '00000000000000000000000000000009',
        manifestSha256: SHA_A,
        issued: '2030-01-01T10:00:00Z',
        epoch,
      },
    });
    assert.equal(res.ok, false, `epoch ${epoch}`);
  }
  const futureAgedOut = checkSnapshotChain({
    manifest: manifestRegular,
    authority: { ...authRegular, epochChainComplete: false },
    manifestSha256: SHA_B,
    checkpoint: {
      generation: '00000000000000000000000000000009',
      manifestSha256: SHA_A,
      issued: '2030-01-01T09:00:00Z',
      epoch: 5,
    },
  });
  assert.equal(futureAgedOut.ok, false);
});

test('P2-2: epoch-advanced checkpoint does not block initial-mode import', () => {
  const manifestPurge = { mode: 'purge', epoch: 2, generation: G2, issued: '2030-01-01T13:00:00Z' };
  const authPurge = {
    epoch: 2,
    issued: '2030-01-01T13:30:00Z',
    epochChainComplete: true,
    currentGeneration: G2,
    currentManifestSha256: SHA_B,
    epochChain: [{ generation: G2, manifestSha256: SHA_B, issued: '2030-01-01T13:00:00Z' }],
  };
  const res = checkSnapshotChain({
    manifest: manifestPurge,
    authority: authPurge,
    manifestSha256: SHA_B,
    checkpoint: { generation: G1, manifestSha256: SHA_A, issued: '2030-01-01T10:00:00Z', epoch: 1 },
  });
  assert.equal(res.ok, true, res.error);
});
