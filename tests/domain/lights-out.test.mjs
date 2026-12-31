import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPresses, createLightsOut, isSolved, pressLight } from '../../src/domain/lights-out.mjs';

const INVALID = { error: 'INVALID' };
const OFF3 = [false, false, false, false, false, false, false, false, false];

test('P14 seeded generation is exact and solvable by construction', () => {
  assert.deepEqual(createLightsOut(100), {
    size: 3,
    board: [false, false, true, false, true, true, true, false, true],
    solution: [0, 1, 6, 8],
  });
  assert.deepEqual(createLightsOut(7), {
    size: 3,
    board: [false, false, false, false, true, true, false, false, false],
    solution: [0, 1, 5, 6, 7],
  });
  assert.deepEqual(createLightsOut(100, 4), {
    size: 4,
    board: [false, false, false, false, false, false, true, false, false, false, true, true, true, true, false, false],
    solution: [0, 1, 6, 8, 11, 12, 13, 14],
  });
  assert.deepEqual(createLightsOut(42, 2), {
    size: 2,
    board: [true, true, false, true],
    solution: [1],
  });
  const generated = createLightsOut(100);
  assert.deepEqual(isSolved(applyPresses(generated.board, 3, generated.solution).board, 3), { solved: true });
  assert.deepEqual(isSolved(generated.board, 3), { solved: false });
  assert.deepEqual(createLightsOut(100), createLightsOut(100));
});

test('P14 presses toggle self and orthogonal neighbors without wrap', () => {
  assert.deepEqual(pressLight(OFF3, 3, 4), {
    board: [false, true, false, true, true, true, false, true, false],
  });
  assert.deepEqual(pressLight(OFF3, 3, 0), {
    board: [true, true, false, true, false, false, false, false, false],
  });
  assert.deepEqual(pressLight(OFF3, 3, 2), {
    board: [false, true, true, false, false, true, false, false, false],
  });
  assert.deepEqual(pressLight(OFF3, 3, 8), {
    board: [false, false, false, false, false, true, false, true, true],
  });
  assert.deepEqual(applyPresses(OFF3, 3, [4, 4]), { board: OFF3 });
  assert.deepEqual(isSolved(OFF3, 3), { solved: true });
});

test('P14 presses are pure', () => {
  const board = [...OFF3];
  pressLight(board, 3, 4);
  applyPresses(board, 3, [0, 1]);
  assert.deepEqual(board, OFF3);
});

test('P14 sparse arrays never pass board or press validation (hostile-pass regression)', () => {
  assert.deepEqual(isSolved(new Array(9), 3), INVALID);
  assert.deepEqual(pressLight(new Array(9), 3, 0), INVALID);
  assert.deepEqual(applyPresses(OFF3, 3, new Array(1)), INVALID);
  const holed = [false, false, false, false, true, false, false, false];
  holed.length = 9;
  assert.deepEqual(isSolved(holed, 3), INVALID);
});

test('P14 invalid seeds, sizes, boards, and presses are rejected', () => {
  assert.deepEqual(createLightsOut(-1), INVALID);
  assert.deepEqual(createLightsOut(4294967296), INVALID);
  assert.deepEqual(createLightsOut(1.5), INVALID);
  assert.deepEqual(createLightsOut('100'), INVALID);
  assert.deepEqual(createLightsOut(100, 1), INVALID);
  assert.deepEqual(createLightsOut(100, 6), INVALID);
  assert.deepEqual(createLightsOut(100, 3.5), INVALID);
  assert.deepEqual(createLightsOut(100, null), INVALID);
  assert.deepEqual(pressLight(OFF3, 3, -1), INVALID);
  assert.deepEqual(pressLight(OFF3, 3, 9), INVALID);
  assert.deepEqual(pressLight(OFF3, 3, 1.5), INVALID);
  assert.deepEqual(pressLight([true, false], 3, 0), INVALID);
  assert.deepEqual(pressLight([0, false, false, false, false, false, false, false, false], 3, 0), INVALID);
  assert.deepEqual(pressLight(OFF3, 6, 0), INVALID);
  assert.deepEqual(applyPresses(OFF3, 3, 'x'), INVALID);
  assert.deepEqual(applyPresses(OFF3, 3, [9]), INVALID);
  assert.deepEqual(applyPresses(null, 3, [0]), INVALID);
  assert.deepEqual(isSolved(null, 3), INVALID);
  assert.deepEqual(isSolved(OFF3, 4), INVALID);
});
