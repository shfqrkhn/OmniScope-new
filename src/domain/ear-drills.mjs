const INVALID = Object.freeze({ error: 'INVALID' });

const INTERVAL_NAMES = [
  'minor second',
  'major second',
  'minor third',
  'major third',
  'perfect fourth',
  'tritone',
  'perfect fifth',
  'minor sixth',
  'major sixth',
  'minor seventh',
  'major seventh',
  'octave',
];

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
 * Equal-temperament frequency for a MIDI note number.
 *
 * @param {number} midi integer 0..127
 * @returns {{frequency: number} | {error: 'INVALID'}}
 */
export function frequencyForMidi(midi) {
  if (!Number.isInteger(midi) || midi < 0 || midi > 127) return INVALID;
  return { frequency: 440 * 2 ** ((midi - 69) / 12) };
}

/**
 * Generate a deterministic interval-identification question. The
 * interval index is drawn first from the seeded PRNG; the base
 * note (57–69 when omitted) is drawn next. Options are the correct
 * interval name plus the next three cyclic names, shuffled by the
 * same PRNG stream.
 *
 * @param {number} seed integer 0..4294967295
 * @param {number} [baseMidi] integer 21..108
 * @returns {{baseMidi: number, targetMidi: number, baseFrequency: number, targetFrequency: number, intervalName: string, prompt: string, options: string[], answer: string} | {error: 'INVALID'}}
 */
export function intervalQuestion(seed, baseMidi) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) return INVALID;
  if (baseMidi !== undefined && (!Number.isInteger(baseMidi) || baseMidi < 21 || baseMidi > 108)) return INVALID;
  const rng = mulberry32(seed);
  const index = Math.floor(rng() * 12);
  const base = baseMidi !== undefined ? baseMidi : 57 + Math.floor(rng() * 13);
  const target = base + index + 1;
  const options = [0, 1, 2, 3].map((offset) => INTERVAL_NAMES[(index + offset) % 12]);
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = options[i];
    options[i] = options[j];
    options[j] = tmp;
  }
  const baseFrequency = 440 * 2 ** ((base - 69) / 12);
  const targetFrequency = 440 * 2 ** ((target - 69) / 12);
  return {
    baseMidi: base,
    targetMidi: target,
    baseFrequency,
    targetFrequency,
    intervalName: INTERVAL_NAMES[index],
    prompt: 'Which interval is this?',
    options,
    answer: INTERVAL_NAMES[index],
  };
}

/**
 * Grade an interval answer against a generated question.
 *
 * @param {{options: string[], answer: string}} question generated question
 * @param {string} choice one of the question's options
 * @returns {{correct: boolean} | {error: 'INVALID'}}
 */
export function answerInterval(question, choice) {
  if (question === null || typeof question !== 'object') return INVALID;
  if (!Array.isArray(question.options)) return INVALID;
  for (let i = 0; i < question.options.length; i++) {
    if (!Object.hasOwn(question.options, i) || typeof question.options[i] !== 'string') return INVALID;
  }
  if (typeof question.answer !== 'string' || !question.options.includes(question.answer)) return INVALID;
  if (typeof choice !== 'string' || !question.options.includes(choice)) return INVALID;
  return { correct: choice === question.answer };
}
