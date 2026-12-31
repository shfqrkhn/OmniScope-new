const MAX_OPTIONS = 12;
const INVALID = Object.freeze({ error: 'INVALID' });

function validOptions(options) {
  if (!Array.isArray(options) || options.length === 0 || options.length > MAX_OPTIONS) return false;
  const seen = new Set();
  for (const option of options) {
    if (typeof option !== 'string' || option.trim().length === 0 || seen.has(option)) return false;
    seen.add(option);
  }
  return true;
}

/**
 * Every unordered pair of options exactly once, in input order:
 * for i < j, { a: options[i], b: options[j] }.
 *
 * @param {string[]} options
 * @returns {{pairs: Array<{a: string, b: string}>} | {error: 'INVALID'}}
 */
export function pairwiseSchedule(options) {
  if (!validOptions(options)) return INVALID;
  const pairs = [];
  for (let i = 0; i < options.length; i++) {
    for (let j = i + 1; j < options.length; j++) {
      pairs.push({ a: options[i], b: options[j] });
    }
  }
  return { pairs };
}

/**
 * Rank options by pairwise win counts: wins descending, ties keep
 * input order (so a win cycle resolves to input order). Duplicate
 * comparisons accumulate. Read-only over its inputs.
 *
 * @param {string[]} options
 * @param {Array<{a: string, b: string, winner: string}>} comparisons
 * @returns {{ranked: Array<{option: string, wins: number}>} | {error: 'INVALID'}}
 */
export function rankOptions(options, comparisons) {
  if (!validOptions(options) || !Array.isArray(comparisons)) return INVALID;
  const known = new Set(options);
  const wins = new Map(options.map((option) => [option, 0]));
  for (const comparison of comparisons) {
    if (!comparison || typeof comparison !== 'object' || Array.isArray(comparison)) return INVALID;
    const { a, b, winner } = comparison;
    if (!known.has(a) || !known.has(b) || a === b) return INVALID;
    if (winner !== a && winner !== b) return INVALID;
    wins.set(winner, wins.get(winner) + 1);
  }
  const ranked = options
    .map((option, index) => ({ option, wins: wins.get(option), index }))
    .sort((x, y) => y.wins - x.wins || x.index - y.index)
    .map(({ option, wins: count }) => ({ option, wins: count }));
  return { ranked };
}
