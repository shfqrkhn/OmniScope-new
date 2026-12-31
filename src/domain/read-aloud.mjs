import { shuffleOptions, validateQuestionBank } from './exam-quiz.mjs';

const INVALID = Object.freeze({ error: 'INVALID' });
const WORD_RE = /[\p{L}][\p{L}\p{M}]*(?:['’][\p{L}][\p{L}\p{M}]*)*/gu;
const TERMINAL_RE = /[.!?]/;

/**
 * Tokenize a passage into word spans with exact offsets into the
 * original text. Words are letter sequences (Unicode letters and
 * combining marks) with internal apostrophes between letters;
 * punctuation and whitespace are excluded. Offsets are UTF-16
 * code-unit indices, matching String slice semantics.
 *
 * @param {string} text caller-supplied passage text
 * @returns {{words: Array<{word: string, start: number, end: number}>} | {error: 'INVALID'}}
 */
export function tokenizePassage(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return INVALID;
  const words = [];
  for (const match of text.matchAll(WORD_RE)) {
    words.push({ word: match[0], start: match.index, end: match.index + match[0].length });
  }
  return words.length > 0 ? { words } : INVALID;
}

/**
 * Split a passage into sentence chunks for read-aloud utterances.
 * A chunk ends just after terminal punctuation (. ! ?) that is
 * followed by whitespace or end of text; surrounding whitespace is
 * excluded from chunk spans. A trailing fragment without terminal
 * punctuation forms the final chunk.
 *
 * @param {string} text caller-supplied passage text
 * @returns {{chunks: Array<{start: number, end: number, text: string}>} | {error: 'INVALID'}}
 */
export function sentenceChunks(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return INVALID;
  const chunks = [];
  let start = 0;
  while (start < text.length && /\s/.test(text[start])) start++;
  for (let i = start; i < text.length; i++) {
    if (!TERMINAL_RE.test(text[i])) continue;
    if (i + 1 < text.length && !/\s/.test(text[i + 1])) continue;
    chunks.push({ start, end: i + 1, text: text.slice(start, i + 1) });
    start = i + 1;
    while (start < text.length && /\s/.test(text[start])) start++;
  }
  if (start < text.length) {
    let end = text.length;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end > start) chunks.push({ start, end, text: text.slice(start, end) });
  }
  return chunks.length > 0 ? { chunks } : INVALID;
}

/**
 * First-reading word-choice game derived from a passage: the target
 * word plus the first `distractorCount` other distinct passage
 * words (passage order), shuffled with the seeded P4 shuffle. The
 * resulting item always satisfies the P4 bank rules.
 *
 * @param {string} text caller-supplied passage text
 * @param {string} targetWord exact word occurring in the passage
 * @param {number} seed integer 0..4294967295
 * @param {number} [distractorCount] integer 1..5 (default 3)
 * @returns {{prompt: string, options: string[], answer: string} | {error: 'INVALID'}}
 */
export function wordChoiceGame(text, targetWord, seed, distractorCount = 3) {
  if (!Number.isInteger(distractorCount) || distractorCount < 1 || distractorCount > 5) return INVALID;
  const tokenized = tokenizePassage(text);
  if ('error' in tokenized) return INVALID;
  const words = tokenized.words.map((w) => w.word);
  if (typeof targetWord !== 'string' || !words.includes(targetWord)) return INVALID;
  const distractors = [];
  for (const word of words) {
    if (word === targetWord || distractors.includes(word)) continue;
    distractors.push(word);
    if (distractors.length === distractorCount) break;
  }
  if (distractors.length < distractorCount) return INVALID;
  const prompt = `Find the word: ${targetWord}`;
  const options = shuffleOptions([targetWord, ...distractors], seed);
  if (!Array.isArray(options)) return INVALID;
  const bank = validateQuestionBank([{ id: 'word-game', prompt, options, answer: targetWord }]);
  if ('error' in bank) return INVALID;
  return { prompt, options, answer: targetWord };
}
