import assert from 'node:assert/strict';
import test from 'node:test';
import { answerInterval, frequencyForMidi, intervalQuestion } from '../../src/domain/ear-drills.mjs';

const INVALID = { error: 'INVALID' };

test('P12 frequencies follow equal temperament exactly', () => {
  assert.deepEqual(frequencyForMidi(69), { frequency: 440 });
  assert.deepEqual(frequencyForMidi(57), { frequency: 220 });
  assert.deepEqual(frequencyForMidi(81), { frequency: 880 });
  assert.deepEqual(frequencyForMidi(60), { frequency: 261.6255653005986 });
  assert.deepEqual(frequencyForMidi(128), INVALID);
  assert.deepEqual(frequencyForMidi(-1), INVALID);
  assert.deepEqual(frequencyForMidi(69.5), INVALID);
  assert.deepEqual(frequencyForMidi('69'), INVALID);
  assert.deepEqual(frequencyForMidi(Number.NaN), INVALID);
});

test('P12 seeded questions are exact and deterministic', () => {
  assert.deepEqual(intervalQuestion(100), {
    baseMidi: 61,
    targetMidi: 64,
    baseFrequency: 277.1826309768721,
    targetFrequency: 329.6275569128699,
    intervalName: 'minor third',
    prompt: 'Which interval is this?',
    options: ['minor third', 'major third', 'tritone', 'perfect fourth'],
    answer: 'minor third',
  });
  assert.deepEqual(intervalQuestion(100, 69), {
    baseMidi: 69,
    targetMidi: 72,
    baseFrequency: 440,
    targetFrequency: 523.2511306011972,
    intervalName: 'minor third',
    prompt: 'Which interval is this?',
    options: ['minor third', 'perfect fourth', 'tritone', 'major third'],
    answer: 'minor third',
  });
  assert.deepEqual(intervalQuestion(42), intervalQuestion(42));
});

test('P12 generated questions satisfy the packet invariants', () => {
  const question = intervalQuestion(7);
  assert.equal(question.baseMidi, 57);
  assert.equal(question.targetMidi, 58);
  assert.equal(question.answer, 'minor second');
  assert.deepEqual([...question.options].sort(), ['major second', 'major third', 'minor second', 'minor third']);
  assert.equal(new Set(question.options).size, 4);
  assert.ok(question.options.includes(question.answer));
  assert.equal(question.targetMidi - question.baseMidi, 1);
});

test('P12 grading requires an in-options choice', () => {
  const question = intervalQuestion(100);
  assert.deepEqual(answerInterval(question, 'minor third'), { correct: true });
  assert.deepEqual(answerInterval(question, 'tritone'), { correct: false });
  assert.deepEqual(answerInterval(question, 'octave'), INVALID);
  assert.deepEqual(answerInterval(question, 42), INVALID);
  const sparseOptions = ['a', 'c'];
  sparseOptions.length = 3;
  assert.deepEqual(answerInterval({ options: sparseOptions, answer: 'a' }, 'a'), INVALID);
  assert.deepEqual(answerInterval(null, 'minor third'), INVALID);
  assert.deepEqual(answerInterval({}, 'minor third'), INVALID);
});

test('P12 invalid seeds and bases are rejected', () => {
  assert.deepEqual(intervalQuestion(-1), INVALID);
  assert.deepEqual(intervalQuestion(4294967296), INVALID);
  assert.deepEqual(intervalQuestion(1.5), INVALID);
  assert.deepEqual(intervalQuestion('7'), INVALID);
  assert.deepEqual(intervalQuestion(7, 20), INVALID);
  assert.deepEqual(intervalQuestion(7, 109), INVALID);
  assert.deepEqual(intervalQuestion(7, 69.5), INVALID);
  assert.deepEqual(intervalQuestion(7, '69'), INVALID);
});

test('P12 grading does not mutate the question', () => {
  const question = intervalQuestion(100);
  const before = JSON.stringify(question);
  answerInterval(question, 'major third');
  assert.equal(JSON.stringify(question), before);
});
