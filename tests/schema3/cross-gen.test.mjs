// qqz A-L1: cross-generation chain continuity (moved from sync-core to
// validate-core so the Private import path can enforce the same checks the
// public sync path already applied). A new generation that silently drops a
// still-active chain, regresses revisions, renumbers prior revisions, or
// reuses an id with mutated bytes must be rejected.
import assert from 'node:assert/strict';
import test from 'node:test';
import { crossGenApplies, verifyCrossGenChains } from '../../src/schema3/validate-core.mjs';
import { verifyCrossGenChains as verifyCrossGenChainsWeb } from '../../src/schema3/web-verify.mjs';

const SOURCE = { id: 's1', reviewDue: '2030-06-01T00:00:00Z', maxAgeSec: 2_592_000 };
const manifest = (issued) => ({ issued, sources: [SOURCE], generation: 'g', epoch: 1 });
const report = (overrides = {}) => ({
  id: 'r1',
  eventId: 'ev1',
  originId: 'o1',
  revision: 1,
  sourceId: 's1',
  retrieved: '2030-01-01T00:00:00Z',
  expires: '2030-03-01T00:00:00Z',
  ...overrides,
});
const bundle = (reports, assessments = []) => ({ reports, assessments });

test('qqz P1-1: crossGenApplies only for regular mode without an epoch advance over the checkpoint', () => {
  const cp = { generation: 'g1', epoch: 1 };
  assert.equal(crossGenApplies({ checkpoint: cp, authorityEpoch: 1, manifestMode: 'regular' }), true);
  assert.equal(crossGenApplies({ checkpoint: cp, authorityEpoch: 2, manifestMode: 'regular' }), false);
  assert.equal(crossGenApplies({ checkpoint: cp, authorityEpoch: 1, manifestMode: 'purge' }), false);
  assert.equal(crossGenApplies({ checkpoint: cp, authorityEpoch: 1, manifestMode: 'initial' }), false);
  assert.equal(crossGenApplies({ checkpoint: null, authorityEpoch: 1, manifestMode: 'regular' }), false);
  // Legacy checkpoint without epoch is same-epoch (chain-checker convention).
  assert.equal(crossGenApplies({ checkpoint: { generation: 'g1' }, authorityEpoch: 9, manifestMode: 'regular' }), true);
});

test('qqz A-L1: clean advance with an added revision verifies (and web-verify re-exports the same fn)', () => {
  assert.equal(verifyCrossGenChainsWeb, verifyCrossGenChains);
  const prev = bundle([report()]);
  const next = bundle([report(), report({ id: 'r2', revision: 2 })]);
  assert.deepEqual(
    verifyCrossGenChains(manifest('2030-01-02T00:00:00Z'), prev, manifest('2030-01-03T00:00:00Z'), next),
    {
      ok: true,
    },
  );
});

test('qqz A-L1: still-active chain disappearing without withdrawal/expiry is rejected', () => {
  const prev = bundle([report()]);
  const res = verifyCrossGenChains(
    manifest('2030-01-02T00:00:00Z'),
    prev,
    manifest('2030-01-03T00:00:00Z'),
    bundle([]),
  );
  assert.equal(res.ok, false);
  assert.match(res.error, /Active chain disappeared/);
});

test('qqz A-L1: chain whose reports all expired before next.issued may disappear', () => {
  const prev = bundle([report({ expires: '2030-01-02T12:00:00Z' })]);
  const res = verifyCrossGenChains(
    manifest('2030-01-02T00:00:00Z'),
    prev,
    manifest('2030-01-03T00:00:00Z'),
    bundle([]),
  );
  assert.deepEqual(res, { ok: true });
});

test('qqz A-L1: revision regression/truncation is rejected', () => {
  const prev = bundle([report(), report({ id: 'r2', revision: 2 })]);
  const res = verifyCrossGenChains(
    manifest('2030-01-02T00:00:00Z'),
    prev,
    manifest('2030-01-03T00:00:00Z'),
    bundle([report()]),
  );
  assert.equal(res.ok, false);
  assert.match(res.error, /Revision regression/);
});

test('qqz A-L1: prior revision renumbered under a different id is rejected', () => {
  const prev = bundle([report()]);
  const res = verifyCrossGenChains(
    manifest('2030-01-02T00:00:00Z'),
    prev,
    manifest('2030-01-03T00:00:00Z'),
    bundle([report({ id: 'rX' })]),
  );
  assert.equal(res.ok, false);
  assert.match(res.error, /missing or renumbered/);
});

test('qqz A-L1: mutated bytes under a reused Report.id are rejected', () => {
  const prev = bundle([report()]);
  const res = verifyCrossGenChains(
    manifest('2030-01-02T00:00:00Z'),
    prev,
    manifest('2030-01-03T00:00:00Z'),
    bundle([report({ expires: '2030-04-01T00:00:00Z' })]),
  );
  assert.equal(res.ok, false);
  assert.match(res.error, /Mutated bytes under reused Report\.id/);
});

test('qqz A-L1: mutated bytes under a reused Assessment.id are rejected', () => {
  const prev = bundle([report()], [{ id: 'a1', reportId: 'r1', verdict: 'accept' }]);
  const next = bundle([report()], [{ id: 'a1', reportId: 'r1', verdict: 'dispute' }]);
  const res = verifyCrossGenChains(manifest('2030-01-02T00:00:00Z'), prev, manifest('2030-01-03T00:00:00Z'), next);
  assert.equal(res.ok, false);
  assert.match(res.error, /Mutated bytes under reused Assessment\.id/);
});
