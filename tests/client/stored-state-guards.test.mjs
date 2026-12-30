// A4: schema-3 cached client state is shape-validated on migration/load;
// malformed scalar fields or timestamps quarantine to a fresh state with
// requiresTrustedBaseline instead of flowing into offline display.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createClientState, migrateLegacyCache } from '../../src/client/sync-core.mjs';

const validCache = () => ({
  ...createClientState(),
  localEpochFloor: 2,
  lastAuthorityIssued: '2030-01-01T10:00:00Z',
  currentGeneration: '00000000000000000000000000000001',
  currentManifestSha256: 'a'.repeat(64),
  currentIssued: '2030-01-01T10:00:00Z',
  currentManifest: { generation: '00000000000000000000000000000001' },
  currentBundle: { reports: [], assessments: [] },
});

test('A4: plausible schema-3 cache passes through migration', () => {
  const res = migrateLegacyCache(validCache());
  assert.equal(res.quarantined, false);
  assert.equal(res.state.localEpochFloor, 2);
});

test('A4: fresh state is plausible', () => {
  const res = migrateLegacyCache(createClientState());
  assert.equal(res.quarantined, false);
});

test('A4: malformed scalar fields quarantine', () => {
  for (const patch of [
    { localEpochFloor: '2' },
    { localEpochFloor: -1 },
    { pending: 'yes' },
    { currentGeneration: 42 },
    { currentManifestSha256: 'not-hex' },
    { lastAuthorityIssued: 'not-a-date' },
    { suspendedAt: '2030-99-99T99:99:99Z' },
    { currentIssued: 123 },
    { suspendedAtEpochBoundary: 'true' },
    { suspendedEpoch: 'x' },
  ]) {
    const res = migrateLegacyCache({ ...validCache(), ...patch });
    assert.equal(res.quarantined, true, JSON.stringify(patch));
    assert.equal(res.requiresTrustedBaseline, true);
    assert.deepEqual(res.state, createClientState());
  }
});

test('A4: malformed cached manifest/bundle shapes quarantine', () => {
  for (const patch of [
    { currentManifest: 'x' },
    { currentManifest: {} },
    { currentBundle: { reports: 'no', assessments: [] } },
    { currentBundle: null, currentManifest: { generation: 'g' } },
  ]) {
    const res = migrateLegacyCache({ ...validCache(), ...patch });
    assert.equal(res.quarantined, true, JSON.stringify(patch));
  }
});
