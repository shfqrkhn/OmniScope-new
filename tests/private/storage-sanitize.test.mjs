// A4: stored private state is shape-validated on load; corrupt rows are
// dropped/quarantined to fresh defaults instead of crashing boot render.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrivateState, sanitizeStoredPrivateState } from '../../src/private/practice.mjs';

const validRow = { lessonId: 'fr_01', last: '2030-01-01T12:00:00Z', rating: 'ready' };

test('A4: valid stored state survives verbatim', () => {
  const stored = {
    preferences: { schema: 1, adaptation: true, paused: false, skips: 1, savedAreaId: 'CA_QC', lessonId: 'fr_02' },
    practice: [validRow],
  };
  const clean = sanitizeStoredPrivateState(stored);
  assert.deepEqual(clean.preferences, stored.preferences);
  assert.deepEqual(clean.practice, [validRow]);
});

test('A4: garbage shapes quarantine to fresh state', () => {
  for (const bad of [null, undefined, 42, 'x', [], { preferences: 'no', practice: 'no' }]) {
    const clean = sanitizeStoredPrivateState(bad);
    assert.deepEqual(clean.preferences, createPrivateState().preferences);
    assert.deepEqual(clean.practice, []);
  }
});

test('A4: invalid preference fields fall back per-field, extras stripped', () => {
  const clean = sanitizeStoredPrivateState({
    preferences: { schema: 1, adaptation: 'yes', paused: false, skips: 99, savedAreaId: 42, evil: true },
    practice: [],
  });
  assert.deepEqual(clean.preferences, { schema: 1, adaptation: false, paused: false, skips: 0 });
});

test('A4: invalid practice rows dropped, duplicates keep first, valid kept', () => {
  const clean = sanitizeStoredPrivateState({
    preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
    practice: [
      { lessonId: 'fr_01', last: 'not-a-date', rating: 'ready' },
      { lessonId: 7, last: '2030-01-01T12:00:00Z', rating: 'ready' },
      validRow,
      { ...validRow, last: '2030-01-02T12:00:00Z' },
      { lessonId: 'fr_03', last: '2030-99-99T99:99:99Z', rating: 'ready' },
      { lessonId: 'fr_04', last: '2030-01-01T12:00:00Z', rating: 'superb' },
      null,
    ],
  });
  assert.deepEqual(clean.practice, [validRow]);
});
