import assert from 'node:assert/strict';
import test from 'node:test';
import { answerStudyCheck, startStudy, validateStudyUnits } from '../../src/domain/concept-checks.mjs';

const INVALID = { error: 'INVALID' };

const unit = (id, overrides = {}) => ({
  id,
  concept: `Concept ${id}`,
  check: { prompt: `Check ${id}?`, options: ['yes', 'no'], answer: 'yes' },
  ...overrides,
});

const units = () => [unit('u1'), unit('u2')];

test('P5 study units validate including the 100-unit boundary', () => {
  assert.deepEqual(validateStudyUnits(units()), { ok: true });
  const hundred = Array.from({ length: 100 }, (_, i) => unit(`u${i}`));
  assert.deepEqual(validateStudyUnits(hundred), { ok: true });
  assert.deepEqual(validateStudyUnits(Array.from({ length: 101 }, (_, i) => unit(`u${i}`))), INVALID);
});

test('P5 study units reject malformed units and checks', () => {
  assert.deepEqual(validateStudyUnits([]), INVALID);
  assert.deepEqual(validateStudyUnits('nope'), INVALID);
  assert.deepEqual(validateStudyUnits([unit('u1'), unit('u1')]), INVALID);
  assert.deepEqual(validateStudyUnits([unit('u1', { concept: '  ' })]), INVALID);
  assert.deepEqual(validateStudyUnits([unit('u1', { id: ' ' })]), INVALID);
  assert.deepEqual(
    validateStudyUnits([unit('u1', { check: { prompt: 'p', options: ['a', 'b'], answer: 'z' } })]),
    INVALID,
  );
  assert.deepEqual(validateStudyUnits([unit('u1', { check: { prompt: 'p', options: ['a'], answer: 'a' } })]), INVALID);
  assert.deepEqual(
    validateStudyUnits([
      unit('u1', { check: { prompt: 'p', options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], answer: 'a' } }),
    ]),
    INVALID,
  );
});

test('P5 session gates advancement on correct checks and counts wrong attempts', () => {
  const us = units();
  const s0 = startStudy(us);
  assert.deepEqual(s0, { status: 'active', index: 0, attempts: {}, completed: [] });

  const wrong = answerStudyCheck(us, s0, 'no');
  assert.deepEqual(wrong, { status: 'active', index: 0, attempts: { u1: 1 }, completed: [] });

  const advanced = answerStudyCheck(us, wrong, 'yes');
  assert.deepEqual(advanced, { status: 'active', index: 1, attempts: { u1: 1 }, completed: ['u1'] });

  const done = answerStudyCheck(us, advanced, 'yes');
  assert.deepEqual(done, { status: 'complete', index: 2, attempts: { u1: 1 }, completed: ['u1', 'u2'] });

  assert.deepEqual(answerStudyCheck(us, done, 'yes'), INVALID);
  assert.deepEqual(answerStudyCheck(us, s0, 'maybe'), INVALID);
  assert.deepEqual(answerStudyCheck(us, s0, null), INVALID);
  assert.deepEqual(startStudy([]), INVALID);
  assert.deepEqual(startStudy([unit('u1', { concept: '' })]), INVALID);
});

test('P5 prototype-named unit ids keep numeric attempt counts', () => {
  const us = [unit('toString'), unit('__proto__')];
  const s0 = startStudy(us);
  const wrong1 = answerStudyCheck(us, s0, 'no');
  assert.deepEqual(wrong1, {
    status: 'active',
    index: 0,
    attempts: Object.fromEntries([['toString', 1]]),
    completed: [],
  });
  const advanced = answerStudyCheck(us, wrong1, 'yes');
  assert.deepEqual(advanced.attempts, Object.fromEntries([['toString', 1]]));
  const wrong2 = answerStudyCheck(us, advanced, 'no');
  assert.deepEqual(
    wrong2.attempts,
    Object.fromEntries([
      ['toString', 1],
      ['__proto__', 1],
    ]),
  );
  const done = answerStudyCheck(us, wrong2, 'yes');
  assert.equal(done.status, 'complete');
  assert.deepEqual(done.completed, ['toString', '__proto__']);
});

test('P5 hand-crafted inconsistent sessions are rejected', () => {
  const us = units();
  assert.deepEqual(
    answerStudyCheck(us, { status: 'active', index: 0, attempts: { u2: 1 }, completed: [] }, 'yes'),
    INVALID,
  );
  assert.deepEqual(
    answerStudyCheck(us, { status: 'active', index: 1, attempts: {}, completed: ['uX'] }, 'yes'),
    INVALID,
  );
  assert.deepEqual(
    answerStudyCheck(us, { status: 'active', index: 0, attempts: { u1: 0 }, completed: [] }, 'yes'),
    INVALID,
  );
});

test('P5 session transitions are pure over frozen inputs', () => {
  const frozenUnits = Object.freeze(
    units().map((u) =>
      Object.freeze({ ...u, check: Object.freeze({ ...u.check, options: Object.freeze([...u.check.options]) }) }),
    ),
  );
  const s0 = startStudy(frozenUnits);
  const frozenSession = Object.freeze({
    ...s0,
    attempts: Object.freeze({ ...s0.attempts }),
    completed: Object.freeze([...s0.completed]),
  });
  const next = answerStudyCheck(frozenUnits, frozenSession, 'no');
  assert.deepEqual(next, { status: 'active', index: 0, attempts: { u1: 1 }, completed: [] });
  assert.deepEqual(frozenSession, { status: 'active', index: 0, attempts: {}, completed: [] });
});
