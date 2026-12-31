import assert from 'node:assert/strict';
import test from 'node:test';
import { createCodeGame, scoreGuess, submitGuess } from '../../src/domain/code-break.mjs';

const INVALID = { error: 'INVALID' };

test('P16 seeded secrets are exact', () => {
  assert.deepEqual(createCodeGame(100), {
    length: 4,
    colors: 6,
    maxGuesses: 12,
    secret: [1, 1, 3, 5],
    guesses: [],
    status: 'playing',
  });
  assert.deepEqual(createCodeGame(7).secret, [0, 0, 5, 4]);
  assert.deepEqual(createCodeGame(100, 3, 4), {
    length: 3,
    colors: 4,
    maxGuesses: 9,
    secret: [0, 1, 2],
    guesses: [],
    status: 'playing',
  });
  assert.deepEqual(createCodeGame(42, 6, 10).secret, [6, 4, 8, 6, 1, 5]);
  assert.deepEqual(createCodeGame(100), createCodeGame(100));
});

test('P16 scoring counts exact and misplaced with multiplicity', () => {
  assert.deepEqual(scoreGuess([0, 1, 2, 3], [0, 2, 1, 3]), { exact: 2, misplaced: 2 });
  assert.deepEqual(scoreGuess([0, 0, 1, 2], [0, 1, 1, 1]), { exact: 2, misplaced: 0 });
  assert.deepEqual(scoreGuess([0, 0, 1, 2], [1, 0, 0, 0]), { exact: 1, misplaced: 2 });
  assert.deepEqual(scoreGuess([1, 1, 3, 5], [1, 1, 3, 5]), { exact: 4, misplaced: 0 });
  assert.deepEqual(scoreGuess([1, 1, 3, 5], [5, 3, 1, 1]), { exact: 0, misplaced: 4 });
  assert.deepEqual(scoreGuess([0, 5], [5, 0]), { exact: 0, misplaced: 2 });
});

test('P16 guesses advance purely to win', () => {
  const start = createCodeGame(100);
  const before = JSON.stringify(start);
  const mid = submitGuess(start, [1, 1, 3, 4]);
  assert.deepEqual(mid.guesses, [{ guess: [1, 1, 3, 4], exact: 3, misplaced: 0 }]);
  assert.equal(mid.status, 'playing');
  assert.equal(JSON.stringify(start), before);
  const done = submitGuess(mid, [1, 1, 3, 5]);
  assert.equal(done.status, 'won');
  assert.equal(done.guesses.length, 2);
  assert.deepEqual(submitGuess(done, [1, 1, 3, 5]), INVALID);
});

test('P16 exhausting the guess budget loses', () => {
  let state = createCodeGame(100, 2, 6);
  assert.deepEqual(state.secret, [1, 1]);
  for (let i = 0; i < 5; i++) state = submitGuess(state, [0, 0]);
  assert.equal(state.status, 'playing');
  state = submitGuess(state, [0, 0]);
  assert.equal(state.status, 'lost');
  assert.equal(state.guesses.length, 6);
  assert.deepEqual(submitGuess(state, [1, 1]), INVALID);
});

test('P16 invalid seeds, codes, guesses, and tampered states are rejected', () => {
  assert.deepEqual(createCodeGame(-1), INVALID);
  assert.deepEqual(createCodeGame(4294967296), INVALID);
  assert.deepEqual(createCodeGame(1.5), INVALID);
  assert.deepEqual(createCodeGame('100'), INVALID);
  assert.deepEqual(createCodeGame(100, 1), INVALID);
  assert.deepEqual(createCodeGame(100, 7), INVALID);
  assert.deepEqual(createCodeGame(100, 4, 1), INVALID);
  assert.deepEqual(createCodeGame(100, 4, 11), INVALID);
  assert.deepEqual(scoreGuess([0, 1], [0]), INVALID);
  assert.deepEqual(scoreGuess([0, -1], [0, 0]), INVALID);
  assert.deepEqual(scoreGuess([0, 1.5], [0, 0]), INVALID);
  assert.deepEqual(scoreGuess('01', [0, 1]), INVALID);
  const game = createCodeGame(100);
  assert.deepEqual(submitGuess(game, [1, 1, 3]), INVALID);
  assert.deepEqual(submitGuess(game, [1, 1, 3, 6]), INVALID);
  assert.deepEqual(submitGuess(game, [1, 1, 3, -1]), INVALID);
  assert.deepEqual(submitGuess(game, '1135'), INVALID);
  assert.deepEqual(submitGuess(null, [1, 1, 3, 5]), INVALID);
  const tampered = {
    ...game,
    guesses: [{ guess: [0, 0, 0, 0], exact: 4, misplaced: 0 }],
    status: 'won',
  };
  assert.deepEqual(submitGuess(tampered, [1, 1, 3, 5]), INVALID);
  const sparse = { ...game, secret: new Array(4) };
  assert.deepEqual(submitGuess(sparse, [1, 1, 3, 5]), INVALID);
});
