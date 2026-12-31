// C1: a receipt-bound run record must have been recorded on a clean tree,
// for the same build variant and browser engine, inside a 24h freshness
// window, and (for mutation) above the 85% gate — else STALE, never PASS.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadBoundRun } from '../../tools/generate-receipt.mjs';

const COMMIT = 'a'.repeat(40);
const ARTIFACT = 'b'.repeat(64);
const NOW = Date.parse('2030-01-01T12:00:00Z');
const freshTs = (minsAgo) => new Date(NOW - minsAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

function fixtureRoot(records) {
  const root = mkdtempSync(join(tmpdir(), 'omniscope-receipt-'));
  mkdirSync(join(root, 'tmp', 'runs'), { recursive: true });
  for (const [runId, rec] of Object.entries(records)) {
    writeFileSync(join(root, 'tmp', 'runs', `${runId}.json`), JSON.stringify(rec), 'utf8');
  }
  return root;
}

const base = (overrides = {}) => ({
  runId: 'node-suite',
  status: 'PASS',
  gitCommitSha: COMMIT,
  testedArtifactSha256: ARTIFACT,
  workingTreeClean: true,
  buildVariant: 'fixture-web',
  timestampUtc: freshTs(30),
  details: {},
  ...overrides,
});
const opts = { expectedVariant: 'fixture-web', nowMs: NOW };

test('C1: clean, fresh, variant-matching record stays bound', () => {
  const root = fixtureRoot({ 'node-suite': base() });
  try {
    const res = loadBoundRun('node-suite', COMMIT, ARTIFACT, { ...opts, rootDir: root });
    assert.equal(res.status, 'PASS');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('C1: dirty-tree, stale, future, and variant-mismatched records are STALE', () => {
  const root = fixtureRoot({
    a: base({ runId: 'a', workingTreeClean: false }),
    b: base({ runId: 'b', timestampUtc: freshTs(60 * 25) }),
    c: base({ runId: 'c', timestampUtc: new Date(NOW + 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z') }),
    d: base({ runId: 'd', buildVariant: 'live-dry-run-web' }),
  });
  try {
    for (const id of ['a', 'b', 'c', 'd']) {
      assert.equal(loadBoundRun(id, COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE', id);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('C1: engine mismatch and sub-gate mutation records are STALE', () => {
  const root = fixtureRoot({
    'chromium-mcp-qa': base({ runId: 'chromium-mcp-qa', browserEngine: 'webkit' }),
    'stryker-core-mutation': base({ runId: 'stryker-core-mutation', details: { mutationScorePct: 80 } }),
  });
  try {
    assert.equal(loadBoundRun('chromium-mcp-qa', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
    assert.equal(loadBoundRun('stryker-core-mutation', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
    const okRoot2 = fixtureRoot({
      'stryker-core-mutation': base({ runId: 'stryker-core-mutation', details: { mutationScorePct: 91 } }),
    });
    try {
      assert.equal(
        loadBoundRun('stryker-core-mutation', COMMIT, ARTIFACT, { ...opts, rootDir: okRoot2 }).status,
        'PASS',
      );
    } finally {
      rmSync(okRoot2, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('C1: missing record is NOT_RUN; commit mismatch stays STALE', () => {
  const root = fixtureRoot({ x: base({ runId: 'x', gitCommitSha: 'c'.repeat(40) }) });
  try {
    assert.equal(loadBoundRun('missing', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'NOT_RUN');
    assert.equal(loadBoundRun('x', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('qqz-H/C3: copied runId, wrong executionKind, and stale details are rejected/stripped', () => {
  const root = fixtureRoot({
    'r08-privacy': base({ runId: 'node-suite' }),
    'node-suite': base({ executionKind: 'browser' }),
    dirty: base({ runId: 'dirty', workingTreeClean: false, details: { mutationScorePct: 99, missedTargets: ['x'] } }),
  });
  try {
    assert.equal(loadBoundRun('r08-privacy', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
    assert.equal(loadBoundRun('node-suite', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
    const staleRow = loadBoundRun('dirty', COMMIT, ARTIFACT, { ...opts, rootDir: root });
    assert.equal(staleRow.status, 'STALE');
    assert.equal(staleRow.details, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('C1: dual-engine records must list both engines in details', () => {
  const root = fixtureRoot({
    'practice-flow': base({ runId: 'practice-flow', details: { engines: ['chromium'] } }),
    'storage-budget': base({ runId: 'storage-budget', details: { engines: ['chromium', 'webkit'] } }),
  });
  try {
    assert.equal(loadBoundRun('practice-flow', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'STALE');
    assert.equal(loadBoundRun('storage-budget', COMMIT, ARTIFACT, { ...opts, rootDir: root }).status, 'PASS');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
