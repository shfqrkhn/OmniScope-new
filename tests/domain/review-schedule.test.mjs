import assert from 'node:assert/strict';
import test from 'node:test';
import { dueAt, isDueAt, nextReview, validateReviewState } from '../../src/domain/review-schedule.mjs';

const INVALID = { error: 'INVALID' };

test('P6 ladder first-rep floors and again reset', () => {
  assert.deepEqual(nextReview({ intervalDays: 0, reps: 0 }, 'hard'), { intervalDays: 1, reps: 1 });
  assert.deepEqual(nextReview({ intervalDays: 0, reps: 0 }, 'good'), { intervalDays: 1, reps: 1 });
  assert.deepEqual(nextReview({ intervalDays: 0, reps: 0 }, 'easy'), { intervalDays: 2, reps: 1 });
  assert.deepEqual(nextReview({ intervalDays: 30, reps: 4 }, 'again'), { intervalDays: 0, reps: 0 });
});

test('P6 ladder growth multipliers and 365-day cap', () => {
  assert.deepEqual(nextReview({ intervalDays: 10, reps: 3 }, 'hard'), { intervalDays: 12, reps: 4 });
  assert.deepEqual(nextReview({ intervalDays: 10, reps: 3 }, 'good'), { intervalDays: 15, reps: 4 });
  assert.deepEqual(nextReview({ intervalDays: 10, reps: 3 }, 'easy'), { intervalDays: 20, reps: 4 });
  assert.deepEqual(nextReview({ intervalDays: 7, reps: 1 }, 'hard'), { intervalDays: 8, reps: 2 });
  assert.deepEqual(nextReview({ intervalDays: 7, reps: 1 }, 'good'), { intervalDays: 11, reps: 2 });
  assert.deepEqual(nextReview({ intervalDays: 300, reps: 5 }, 'easy'), { intervalDays: 365, reps: 6 });
  assert.deepEqual(nextReview({ intervalDays: 365, reps: 9 }, 'good'), { intervalDays: 365, reps: 10 });
});

test('P6 invalid states and grades are rejected', () => {
  assert.deepEqual(validateReviewState({ intervalDays: 0, reps: 0 }), { ok: true });
  assert.deepEqual(nextReview({ intervalDays: 0, reps: 0 }, 'meh'), INVALID);
  assert.deepEqual(nextReview({ intervalDays: -1, reps: 0 }, 'good'), INVALID);
  assert.deepEqual(nextReview({ intervalDays: 1, reps: 1.5 }, 'good'), INVALID);
  assert.deepEqual(nextReview(null, 'good'), INVALID);
  assert.deepEqual(validateReviewState({ intervalDays: 1 }), INVALID);
  assert.deepEqual(nextReview({ intervalDays: 1, reps: Number.MAX_SAFE_INTEGER }, 'good'), INVALID);
  assert.deepEqual(nextReview({ intervalDays: 1, reps: Number.MAX_SAFE_INTEGER }, 'again'), {
    intervalDays: 0,
    reps: 0,
  });
  assert.deepEqual(validateReviewState({ intervalDays: 366, reps: 0 }), INVALID);
  assert.deepEqual(nextReview({ intervalDays: 366, reps: 0 }, 'good'), INVALID);
  assert.deepEqual(dueAt({ intervalDays: 365, reps: 1 }, '9999-12-31T00:00:00Z'), INVALID);
});

test('P6 due instants are last-plus-interval with due-at-now counting as due', () => {
  assert.equal(dueAt({ intervalDays: 2, reps: 1 }, '2030-01-01T12:00:00Z'), '2030-01-03T12:00:00Z');
  assert.equal(dueAt({ intervalDays: 0, reps: 0 }, '2030-01-01T12:00:00Z'), '2030-01-01T12:00:00Z');
  assert.equal(isDueAt({ intervalDays: 2, reps: 1 }, '2030-01-01T12:00:00Z', '2030-01-03T12:00:00Z'), true);
  assert.equal(isDueAt({ intervalDays: 2, reps: 1 }, '2030-01-01T12:00:00Z', '2030-01-03T11:59:59Z'), false);
  assert.deepEqual(dueAt({ intervalDays: 1, reps: 1 }, '2030-02-30T12:00:00Z'), INVALID);
  assert.deepEqual(isDueAt({ intervalDays: 1, reps: 1 }, '2030-01-01T12:00:00Z', 'bad'), INVALID);
});

test('P6 transitions are pure over frozen inputs', () => {
  const state = Object.freeze({ intervalDays: 10, reps: 3 });
  assert.deepEqual(nextReview(state, 'good'), { intervalDays: 15, reps: 4 });
  assert.deepEqual(state, { intervalDays: 10, reps: 3 });
});
