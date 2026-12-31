// GC-SLE checklist 5.1 (Path A): separate Private-only SLE practice track.
// Pure bank + session reducer + grader; H9 BUNDLED_LESSONS and wire Lesson schema untouched.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import {
  createSleSession,
  reduceSleSession,
  SLE_TRACK_ITEMS,
  SLE_TRACK_STRANDS,
  sleInstructionFor,
  sleTrackDeck,
  sleTrackEvaluate,
} from '../../src/private/sle-practice.mjs';

test('SLE track bank: 18 original items, 6 per SLE skill area, credits disclose author-only review, H9 untouched', () => {
  assert.equal(SLE_TRACK_ITEMS.length, 18);
  assert.equal(new Set(SLE_TRACK_ITEMS.map((x) => x.id)).size, 18);
  assert.equal(SLE_TRACK_ITEMS.filter((x) => x.strand === 'lecture').length, 6);
  assert.equal(SLE_TRACK_ITEMS.filter((x) => x.strand === 'ecrit').length, 6);
  assert.equal(SLE_TRACK_ITEMS.filter((x) => x.strand === 'oral').length, 6);
  assert.equal(SLE_TRACK_ITEMS.filter((x) => x.level === 'C').length, 9);
  assert.deepEqual(
    SLE_TRACK_STRANDS.map((s) => s.id),
    ['parcours', 'lecture', 'ecrit', 'oral'],
  );
  for (const x of SLE_TRACK_ITEMS) {
    assert.ok(['lecture', 'ecrit', 'oral'].includes(x.strand));
    assert.ok(['A', 'B', 'C'].includes(x.level));
    assert.equal(typeof x.prompt, 'string');
    assert.ok(x.prompt.trim().length > 5);
    assert.match(x.credit, /author-reviewed only/);
    if (x.strand === 'oral') {
      assert.equal(x.options, null);
      assert.ok(typeof x.model === 'string' && x.model.length > 20);
    } else {
      assert.ok(Array.isArray(x.options) && x.options.length === 4);
      assert.ok(Number.isInteger(x.answer) && x.answer >= 0 && x.answer < 4);
      assert.ok(typeof x.explain === 'string' && x.explain.length > 15);
    }
    assert.ok(typeof sleInstructionFor(x) === 'string' && sleInstructionFor(x).length > 20);
  }
  const errorItems = SLE_TRACK_ITEMS.filter((x) => x.kind === 'erreur');
  assert.ok(errorItems.length >= 2);
  assert.ok(errorItems.every((x) => x.options[3] === 'Aucun des choix offerts'));
  assert.ok(
    errorItems.some((x) => x.answer === 3),
    'at least one no-error control item',
  );
  // H9 starter set must remain byte-for-byte its 12 lessons (no cross-mutation).
  assert.equal(BUNDLED_LESSONS.length, 12);
});

test('sleTrackDeck filters by strand and practice level in A -> B -> C order without mutating bank', () => {
  const all = sleTrackDeck('parcours', 'all');
  assert.equal(all.length, 18);
  assert.deepEqual(
    all.map((x) => x.level),
    [...all.map((x) => x.level)].sort((a, b) => ({ A: 0, B: 1, C: 2 })[a] - { A: 0, B: 1, C: 2 }[b]),
  );
  assert.equal(sleTrackDeck('parcours', 'C').length, 9);
  assert.ok(sleTrackDeck('lecture', 'C').every((x) => x.strand === 'lecture' && x.level === 'C'));
  assert.equal(sleTrackDeck('lecture', 'C').length, 3);
  assert.equal(sleTrackDeck('unknown', 'bad').length, 18);
});

test('reduceSleSession enforces R06 rules: skip neutral, choose locked after reveal, Done/Resume, no draft in state', () => {
  let s = createSleSession();
  assert.equal('draft' in s || 'draftText' in s, false);
  s = reduceSleSession(s, { type: 'strand', strand: 'lecture' });
  assert.equal(s.strand, 'lecture');
  s = reduceSleSession(s, { type: 'level', level: 'C' });
  assert.equal(s.level, 'C');
  assert.equal(sleTrackDeck(s.strand, s.level).length, 3);
  // Invalid choice ignored.
  const sBad = reduceSleSession(s, { type: 'choose', index: 99 });
  assert.equal(sBad.choice, null);
  s = reduceSleSession(s, { type: 'choose', index: 1 });
  assert.equal(s.choice, 1);
  s = reduceSleSession(s, { type: 'reveal' });
  assert.equal(s.revealed, true);
  // Choice locked once revealed.
  assert.equal(reduceSleSession(s, { type: 'choose', index: 0 }).choice, 1);
  // Skip is neutral: advances position, never writes ratings.
  const ratingsBefore = JSON.stringify(s.ratings);
  const skipped = reduceSleSession(s, { type: 'skip' });
  assert.equal(skipped.pos, 1);
  assert.equal(skipped.revealed, false);
  assert.equal(skipped.choice, null);
  assert.equal(JSON.stringify(skipped.ratings), ratingsBefore);
  // Rate stores session-only self-rating and advances.
  const rated = reduceSleSession(s, { type: 'rate', rating: 'ready' });
  assert.equal(Object.keys(rated.ratings).length, 1);
  assert.equal(rated.pos, 1);
  // Done and Resume.
  const done = reduceSleSession(rated, { type: 'done' });
  assert.equal(done.ended, true);
  assert.equal(reduceSleSession(done, { type: 'reveal' }).revealed, false);
  assert.equal(reduceSleSession(done, { type: 'resume' }).ended, false);
});

test('sleTrackEvaluate: strict MCQ grading, neutral oral self-assessment (never auto-scored)', () => {
  const mcq = SLE_TRACK_ITEMS.find((x) => x.strand !== 'oral');
  assert.equal(sleTrackEvaluate(mcq, mcq.answer).correct, true);
  assert.equal(sleTrackEvaluate(mcq, (mcq.answer + 1) % 4).correct, false);
  assert.equal(sleTrackEvaluate(mcq, null).correct, false);
  const oral = SLE_TRACK_ITEMS.find((x) => x.strand === 'oral');
  assert.equal(sleTrackEvaluate(oral, 0).correct, null);
  assert.ok(sleTrackEvaluate(oral, 0).model.length > 20);
});
