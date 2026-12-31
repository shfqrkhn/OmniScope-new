import assert from 'node:assert/strict';
import test from 'node:test';
import { sentenceChunks, tokenizePassage, wordChoiceGame } from '../../src/domain/read-aloud.mjs';

const INVALID = { error: 'INVALID' };

test('P7 tokenize returns exact word spans preserving accents and apostrophes', () => {
  assert.deepEqual(tokenizePassage('Bonjour, élève! Ça va?'), {
    words: [
      { word: 'Bonjour', start: 0, end: 7 },
      { word: 'élève', start: 9, end: 14 },
      { word: 'Ça', start: 16, end: 18 },
      { word: 'va', start: 19, end: 21 },
    ],
  });
  assert.deepEqual(tokenizePassage("l'école est belle"), {
    words: [
      { word: "l'école", start: 0, end: 7 },
      { word: 'est', start: 8, end: 11 },
      { word: 'belle', start: 12, end: 17 },
    ],
  });
  assert.deepEqual(tokenizePassage('   '), INVALID);
  assert.deepEqual(tokenizePassage('?!'), INVALID);
  assert.deepEqual(tokenizePassage(42), INVALID);
});

test('P7 sentence chunks split after terminal punctuation with original offsets', () => {
  assert.deepEqual(sentenceChunks('Bonjour monde. Ça va? Oui!'), {
    chunks: [
      { start: 0, end: 14, text: 'Bonjour monde.' },
      { start: 15, end: 21, text: 'Ça va?' },
      { start: 22, end: 26, text: 'Oui!' },
    ],
  });
  assert.deepEqual(sentenceChunks('Bonjour monde'), {
    chunks: [{ start: 0, end: 13, text: 'Bonjour monde' }],
  });
  assert.deepEqual(sentenceChunks('  Bonjour monde.  '), {
    chunks: [{ start: 2, end: 16, text: 'Bonjour monde.' }],
  });
  assert.deepEqual(sentenceChunks(''), INVALID);
  assert.deepEqual(sentenceChunks(null), INVALID);
});

test('P7 word game builds seeded permutation from passage words', () => {
  const game = wordChoiceGame('le chat dort et le chien court', 'chat', 7);
  assert.equal(game.prompt, 'Find the word: chat');
  assert.equal(game.answer, 'chat');
  assert.deepEqual([...game.options].sort(), ['chat', 'dort', 'et', 'le']);
  assert.deepEqual(wordChoiceGame('le chat dort et le chien court', 'chat', 7), game);
  assert.deepEqual(wordChoiceGame('le chat dort', 'absent', 7), INVALID);
  assert.deepEqual(wordChoiceGame('le chat dort', 'chat', -1), INVALID);
  assert.deepEqual(wordChoiceGame('le chat dort et le chien court vite', 'chat', 7, 5).options.length, 6);
  assert.deepEqual(wordChoiceGame('le chat dort', 'chat', 7, 0), INVALID);
  assert.deepEqual(wordChoiceGame('le chat dort', 'chat', 7, 3), INVALID);
});
