const MAX_QUESTIONS = 200;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;
const INVALID = Object.freeze({ error: 'INVALID' });

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validQuestionBank(questions) {
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > MAX_QUESTIONS) return false;
  const seenIds = new Set();
  for (const q of questions) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) return false;
    if (!isNonBlankString(q.id) || seenIds.has(q.id)) return false;
    seenIds.add(q.id);
    if (!isNonBlankString(q.prompt)) return false;
    if (!Array.isArray(q.options) || q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) return false;
    const seenOptions = new Set();
    for (const option of q.options) {
      if (!isNonBlankString(option) || seenOptions.has(option)) return false;
      seenOptions.add(option);
    }
    if (!seenOptions.has(q.answer)) return false;
  }
  return true;
}

function validSeed(seed) {
  return Number.isInteger(seed) && seed >= 0 && seed <= 4294967295;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffledWith(options, rand) {
  const out = [...options];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Validate a caller-supplied question bank. Each question needs a
 * unique non-blank id and prompt, 2-6 unique non-blank options, and
 * an answer that is exactly one of those options. Question content
 * is caller-owned; this module never sources or stores it.
 *
 * @param {unknown} questions
 * @returns {{ok: true} | {error: 'INVALID'}}
 */
export function validateQuestionBank(questions) {
  return validQuestionBank(questions) ? { ok: true } : INVALID;
}

/**
 * Deterministic Fisher-Yates shuffle of a copy of `options` under a
 * mulberry32 stream seeded by `seed`. Input is never mutated.
 *
 * @param {string[]} options
 * @param {number} seed integer 0..4294967295
 * @returns {string[] | {error: 'INVALID'}}
 */
export function shuffleOptions(options, seed) {
  if (!Array.isArray(options) || !validSeed(seed)) return INVALID;
  const copy = [...options];
  if (copy.some((o) => !isNonBlankString(o))) return INVALID;
  return shuffledWith(copy, mulberry32(seed));
}

/**
 * Prepare a gradable quiz: validate the bank, then shuffle each
 * question's options from one seeded stream in bank order. Items
 * carry the answer for local grading; renderers must not display it.
 *
 * @param {Array<{id: string, prompt: string, options: string[], answer: string}>} questions
 * @param {number} seed integer 0..4294967295
 * @returns {{items: Array<{id: string, prompt: string, options: string[], answer: string}>} | {error: 'INVALID'}}
 */
export function prepareQuiz(questions, seed) {
  if (!validQuestionBank(questions) || !validSeed(seed)) return INVALID;
  const rand = mulberry32(seed);
  const items = questions.map((q) => ({
    id: q.id,
    prompt: q.prompt,
    options: shuffledWith(q.options, rand),
    answer: q.answer,
  }));
  return { items };
}

/**
 * Grade choices aligned by index against prepared items. A null
 * choice counts incorrect; any other value must be one of the
 * item's options.
 *
 * @param {Array<{id: string, options: string[], answer: string}>} items
 * @param {Array<string | null>} choices
 * @returns {{correct: number, total: number, results: Array<{id: string, correct: boolean}>} | {error: 'INVALID'}}
 */
export function gradeQuiz(items, choices) {
  if (!Array.isArray(items) || items.length === 0 || !Array.isArray(choices) || choices.length !== items.length) {
    return INVALID;
  }
  const results = [];
  let correct = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== 'object' || !Array.isArray(item.options) || typeof item.answer !== 'string') {
      return INVALID;
    }
    let denseOptions = true;
    for (let i = 0; i < item.options.length; i++) {
      if (!Object.hasOwn(item.options, i) || typeof item.options[i] !== 'string') denseOptions = false;
    }
    if (!denseOptions || !item.options.includes(item.answer)) {
      return INVALID;
    }
    const choice = choices[i];
    if (choice !== null && !item.options.includes(choice)) return INVALID;
    const isCorrect = choice === item.answer;
    if (isCorrect) correct++;
    results.push({ id: item.id, correct: isCorrect });
  }
  return { correct, total: items.length, results };
}
