const INVALID = Object.freeze({ error: 'INVALID' });

const MIN_LENGTH = 2;
const MAX_LENGTH = 6;
const MIN_COLORS = 2;
const MAX_COLORS = 10;

/**
 * @typedef {object} GuessRecord
 * @property {number[]} guess
 * @property {number} exact
 * @property {number} misplaced
 */

/**
 * @typedef {object} CodeGameState
 * @property {number} length
 * @property {number} colors
 * @property {number} maxGuesses
 * @property {number[]} secret
 * @property {GuessRecord[]} guesses
 * @property {'playing' | 'won' | 'lost'} status
 */

/**
 * Packet mulberry32 PRNG: small deterministic seeded generator.
 *
 * @param {number} seed unsigned 32-bit seed
 * @returns {() => number} next-value function returning [0, 1)
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Dense-array check for a code: every index present (Object.hasOwn)
 * with a non-negative integer cell.
 *
 * @param {unknown} code candidate code array
 * @param {number} length required length
 * @param {number} maxExclusive exclusive upper bound per cell
 * @returns {boolean}
 */
function isDenseCode(code, length, maxExclusive) {
  if (!Array.isArray(code) || code.length !== length) return false;
  for (let i = 0; i < code.length; i++) {
    if (!Object.hasOwn(code, i)) return false;
    if (!Number.isInteger(code[i]) || code[i] < 0 || code[i] >= maxExclusive) return false;
  }
  return true;
}

/**
 * Score a guess against a secret: exact position matches, plus
 * misplaced color matches counted with multiplicity over the
 * non-exact remainder (per-color minimum frequency).
 *
 * @param {number[]} secret code array of non-negative integers
 * @param {number[]} guess code array of the same length
 * @returns {{exact: number, misplaced: number} | {error: 'INVALID'}}
 */
export function scoreGuess(secret, guess) {
  if (!Array.isArray(secret) || !Array.isArray(guess)) return INVALID;
  if (secret.length !== guess.length || secret.length < 1) return INVALID;
  if (!isDenseCode(secret, secret.length, Number.POSITIVE_INFINITY)) return INVALID;
  if (!isDenseCode(guess, guess.length, Number.POSITIVE_INFINITY)) return INVALID;
  let exact = 0;
  /** @type {Map<number, number>} */
  const secretLeft = new Map();
  /** @type {Map<number, number>} */
  const guessLeft = new Map();
  for (let i = 0; i < secret.length; i++) {
    if (secret[i] === guess[i]) {
      exact++;
    } else {
      secretLeft.set(secret[i], (secretLeft.get(secret[i]) ?? 0) + 1);
      guessLeft.set(guess[i], (guessLeft.get(guess[i]) ?? 0) + 1);
    }
  }
  let misplaced = 0;
  for (const [color, count] of guessLeft) {
    misplaced += Math.min(count, secretLeft.get(color) ?? 0);
  }
  return { exact, misplaced };
}

/**
 * Create a new code-breaking game with a seeded secret.
 *
 * @param {number} seed integer 0..4294967295
 * @param {number} [length] integer 2..6 (default 4)
 * @param {number} [colors] integer 2..10 (default 6)
 * @returns {CodeGameState | {error: 'INVALID'}}
 */
export function createCodeGame(seed, length = 4, colors = 6) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) return INVALID;
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) return INVALID;
  if (!Number.isInteger(colors) || colors < MIN_COLORS || colors > MAX_COLORS) return INVALID;
  const rng = mulberry32(seed);
  /** @type {number[]} */
  const secret = [];
  for (let i = 0; i < length; i++) secret.push(Math.floor(rng() * colors));
  return { length, colors, maxGuesses: length * 3, secret, guesses: [], status: 'playing' };
}

/**
 * Structural + feedback-consistency validation for submitGuess:
 * recomputes every stored feedback line and the status derivation.
 *
 * @param {CodeGameState} state candidate state
 * @returns {boolean}
 */
function isValidState(state) {
  if (state === null || typeof state !== 'object') return false;
  if (!Number.isInteger(state.length) || state.length < MIN_LENGTH || state.length > MAX_LENGTH) return false;
  if (!Number.isInteger(state.colors) || state.colors < MIN_COLORS || state.colors > MAX_COLORS) return false;
  if (state.maxGuesses !== state.length * 3) return false;
  if (!isDenseCode(state.secret, state.length, state.colors)) return false;
  if (!Array.isArray(state.guesses) || state.guesses.length > state.maxGuesses) return false;
  for (let i = 0; i < state.guesses.length; i++) {
    if (!Object.hasOwn(state.guesses, i)) return false;
    const record = state.guesses[i];
    if (record === null || typeof record !== 'object') return false;
    if (!isDenseCode(record.guess, state.length, state.colors)) return false;
    const scored = scoreGuess(state.secret, record.guess);
    if ('error' in scored) return false;
    if (record.exact !== scored.exact || record.misplaced !== scored.misplaced) return false;
  }
  const won = state.guesses.length > 0 && state.guesses[state.guesses.length - 1].exact === state.length;
  for (let i = 0; i + 1 < state.guesses.length; i++) {
    if (state.guesses[i].exact === state.length) return false;
  }
  const expected = won ? 'won' : state.guesses.length === state.maxGuesses ? 'lost' : 'playing';
  return state.status === expected;
}

/**
 * Submit one guess purely: validates the state and guess, appends
 * the scored guess, and derives the new status. Input unmutated.
 *
 * @param {CodeGameState} state a game from createCodeGame/submitGuess
 * @param {number[]} guess code of integers 0..colors-1
 * @returns {CodeGameState | {error: 'INVALID'}}
 */
export function submitGuess(state, guess) {
  if (!isValidState(state)) return INVALID;
  if (state.status !== 'playing') return INVALID;
  if (!isDenseCode(guess, state.length, state.colors)) return INVALID;
  const scored = scoreGuess(state.secret, guess);
  if ('error' in scored) return INVALID;
  const guesses = [
    ...state.guesses.map((g) => ({ guess: [...g.guess], exact: g.exact, misplaced: g.misplaced })),
    { guess: [...guess], exact: scored.exact, misplaced: scored.misplaced },
  ];
  const status = scored.exact === state.length ? 'won' : guesses.length === state.maxGuesses ? 'lost' : 'playing';
  return {
    length: state.length,
    colors: state.colors,
    maxGuesses: state.maxGuesses,
    secret: [...state.secret],
    guesses,
    status,
  };
}
