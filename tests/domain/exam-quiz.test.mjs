import assert from 'node:assert/strict';
import test from 'node:test';
import { gradeQuiz, prepareQuiz, shuffleOptions, validateQuestionBank } from '../../src/domain/exam-quiz.mjs';

const INVALID = { error: 'INVALID' };

const bank = () => [
  { id: 'q1', prompt: 'Capital of France?', options: ['Paris', 'Lyon', 'Nice'], answer: 'Paris' },
  { id: 'q2', prompt: '2 + 2 = ?', options: ['3', '4'], answer: '4' },
];

test('P4 bank validation accepts valid banks including boundaries', () => {
  assert.deepEqual(validateQuestionBank(bank()), { ok: true });
  const maxed = Array.from({ length: 200 }, (_, i) => ({
    id: `q${i}`,
    prompt: `Question ${i}?`,
    options: ['a', 'b', 'c', 'd', 'e', 'f'],
    answer: 'a',
  }));
  assert.deepEqual(validateQuestionBank(maxed), { ok: true });
});

test('P4 bank validation rejects malformed banks', () => {
  assert.deepEqual(validateQuestionBank([]), INVALID);
  assert.deepEqual(validateQuestionBank('nope'), INVALID);
  const dupId = bank();
  dupId[1] = { ...dupId[1], id: 'q1' };
  assert.deepEqual(validateQuestionBank(dupId), INVALID);
  const dupOption = bank();
  dupOption[0] = { ...dupOption[0], options: ['Paris', 'Paris'] };
  assert.deepEqual(validateQuestionBank(dupOption), INVALID);
  const badAnswer = bank();
  badAnswer[0] = { ...badAnswer[0], answer: 'Madrid' };
  assert.deepEqual(validateQuestionBank(badAnswer), INVALID);
  const blankPrompt = bank();
  blankPrompt[0] = { ...blankPrompt[0], prompt: '  ' };
  assert.deepEqual(validateQuestionBank(blankPrompt), INVALID);
  const oneOption = bank();
  oneOption[0] = { ...oneOption[0], options: ['Paris'], answer: 'Paris' };
  assert.deepEqual(validateQuestionBank(oneOption), INVALID);
  const sevenOptions = bank();
  sevenOptions[0] = { ...sevenOptions[0], options: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], answer: 'a' };
  assert.deepEqual(validateQuestionBank(sevenOptions), INVALID);
  const tooMany = Array.from({ length: 201 }, (_, i) => ({
    id: `q${i}`,
    prompt: `Question ${i}?`,
    options: ['a', 'b'],
    answer: 'a',
  }));
  assert.deepEqual(validateQuestionBank(tooMany), INVALID);
});

test('P4 shuffle is deterministic, a permutation, and read-only', () => {
  const input = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f']);
  const first = shuffleOptions(input, 42);
  const second = shuffleOptions(input, 42);
  assert.deepEqual(first, second);
  assert.deepEqual([...first].sort(), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual([...input], ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.notDeepEqual(shuffleOptions(input, 1), shuffleOptions(input, 2));
  const sparseOptions = ['a', 'b'];
  sparseOptions.length = 3;
  assert.deepEqual(shuffleOptions(sparseOptions, 1), INVALID);
  assert.deepEqual(validateQuestionBank([{ id: 'q', prompt: 'p', options: sparseOptions, answer: 'a' }]), INVALID);
  assert.deepEqual(shuffleOptions(input, -1), INVALID);
  assert.deepEqual(shuffleOptions(input, 1.5), INVALID);
  assert.deepEqual(shuffleOptions(input, '42'), INVALID);
});

test('P4 grading scores prepared quizzes and rejects bad choices', () => {
  const prepared = prepareQuiz(bank(), 7);
  assert.equal(prepared.error, undefined);
  assert.equal(prepared.items.length, 2);
  assert.deepEqual(
    prepared.items.map((item) => [...item.options].sort()),
    [
      ['Lyon', 'Nice', 'Paris'],
      ['3', '4'],
    ],
  );
  assert.deepEqual(gradeQuiz(prepared.items, ['Paris', '4']), {
    correct: 2,
    total: 2,
    results: [
      { id: 'q1', correct: true },
      { id: 'q2', correct: true },
    ],
  });
  assert.deepEqual(gradeQuiz(prepared.items, ['Paris', null]), {
    correct: 1,
    total: 2,
    results: [
      { id: 'q1', correct: true },
      { id: 'q2', correct: false },
    ],
  });
  assert.deepEqual(gradeQuiz(prepared.items, ['Paris']), INVALID);
  assert.deepEqual(gradeQuiz(prepared.items, ['Paris', 'Madrid']), INVALID);
  const sparseOptions = ['A', 'C'];
  sparseOptions.length = 3;
  assert.deepEqual(gradeQuiz([{ id: 'q', options: sparseOptions, answer: undefined }], [undefined]), INVALID);
  assert.deepEqual(prepareQuiz([{ id: 'x', prompt: 'p', options: ['a'], answer: 'a' }], 1), INVALID);
  assert.deepEqual(prepareQuiz(bank(), -1), INVALID);
});

test('P4 preparation is seeded-deterministic and does not mutate the bank', () => {
  const frozen = Object.freeze(bank().map((q) => Object.freeze({ ...q, options: Object.freeze([...q.options]) })));
  const a = prepareQuiz(frozen, 7);
  const b = prepareQuiz(frozen, 7);
  assert.deepEqual(a, b);
  assert.deepEqual(
    frozen.map((q) => q.options),
    [
      ['Paris', 'Lyon', 'Nice'],
      ['3', '4'],
    ],
  );
});
