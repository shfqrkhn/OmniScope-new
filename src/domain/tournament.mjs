const INVALID = Object.freeze({ error: 'INVALID' });

const MAX_ENTRANTS = 64;

/**
 * @typedef {object} BracketMatch
 * @property {string} id
 * @property {number} round
 * @property {Array<string | null>} entrants
 * @property {string | null} winner
 */

/**
 * @typedef {object} BracketState
 * @property {string[]} entrants
 * @property {number} size
 * @property {number} rounds
 * @property {string | null} champion
 * @property {BracketMatch[]} matches
 */

/**
 * Standard recursive seeding order for a power-of-two bracket:
 * size 2 is `[1, 2]`; size 2m expands each seed s to `s, 2m+1-s`.
 *
 * @param {number} size power of two >= 2
 * @returns {number[]} seed slot order
 */
function seedOrder(size) {
  let order = [1, 2];
  let current = 2;
  while (current < size) {
    const next = current * 2;
    /** @type {number[]} */
    const expanded = [];
    for (const seed of order) expanded.push(seed, next + 1 - seed);
    order = expanded;
    current = next;
  }
  return order;
}

/**
 * @param {unknown} entrants candidate entrant list
 * @returns {string[] | null} trimmed unique names, or null when invalid
 */
function normalizeEntrants(entrants) {
  if (!Array.isArray(entrants) || entrants.length < 2 || entrants.length > MAX_ENTRANTS) return null;
  /** @type {string[]} */
  const names = [];
  const seen = new Set();
  for (const entrant of entrants) {
    if (typeof entrant !== 'string') return null;
    const name = entrant.trim();
    if (name.length === 0 || seen.has(name)) return null;
    seen.add(name);
    names.push(name);
  }
  return names;
}

/**
 * Build a single-elimination bracket: standard seeding into the
 * next power of two, byes (preset winners) for top seeds when the
 * field is not a power of two, propagated at build time.
 *
 * @param {string[]} entrantsInput 2..64 unique non-blank names (seed order)
 * @returns {BracketState | {error: 'INVALID'}}
 */
export function buildBracket(entrantsInput) {
  const entrants = normalizeEntrants(entrantsInput);
  if (entrants === null) return INVALID;
  let size = 1;
  while (size < entrants.length) size *= 2;
  const rounds = Math.log2(size);
  let current = seedOrder(size).map((seed) => (seed <= entrants.length ? entrants[seed - 1] : null));
  /** @type {Array<{id: string, round: number, entrants: Array<string | null>, winner: string | null}>} */
  const matches = [];
  for (let round = 1; round <= rounds; round++) {
    /** @type {Array<string | null>} */
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const a = current[i];
      const b = current[i + 1];
      const winner = round === 1 && a !== null && b === null ? a : round === 1 && a === null && b !== null ? b : null;
      matches.push({ id: `r${round}m${i / 2 + 1}`, round, entrants: [a, b], winner });
      next.push(winner);
    }
    current = next;
  }
  return { entrants, size, rounds, matches, champion: null };
}

/**
 * Structural validation for recordResult inputs: hand-crafted or
 * drifted bracket objects are rejected rather than trusted.
 *
 * @param {BracketState} bracket candidate bracket
 * @returns {boolean} true when the bracket shape is internally consistent
 */
function isValidBracket(bracket) {
  if (bracket === null || typeof bracket !== 'object') return false;
  const entrants = normalizeEntrants(bracket.entrants);
  if (entrants === null) return false;
  let size = 1;
  while (size < entrants.length) size *= 2;
  if (bracket.size !== size || bracket.rounds !== Math.log2(size)) return false;
  if (!Array.isArray(bracket.matches) || bracket.matches.length !== size - 1) return false;
  const names = new Set(entrants);
  let expected = 0;
  for (let round = 1; round <= size && expected < bracket.matches.length; round++) {
    const count = size / 2 ** round;
    for (let i = 0; i < count; i++) {
      const match = bracket.matches[expected++];
      if (match === null || typeof match !== 'object') return false;
      if (match.id !== `r${round}m${i + 1}` || match.round !== round) return false;
      if (!Array.isArray(match.entrants) || match.entrants.length !== 2) return false;
      for (const entrant of match.entrants) {
        if (entrant !== null && (typeof entrant !== 'string' || !names.has(entrant))) return false;
      }
      if (match.winner !== null && (typeof match.winner !== 'string' || !match.entrants.includes(match.winner))) {
        return false;
      }
    }
  }
  // Recompute expected occupants: round-1 slots from standard seeding,
  // later rounds from stored winners propagated forward. Round-1 byes
  // must be preset to the present entrant.
  let current = seedOrder(size).map((seed) => (seed <= entrants.length ? entrants[seed - 1] : null));
  let position = 0;
  for (let round = 1; round <= bracket.rounds; round++) {
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const match = bracket.matches[position++];
      if (match.entrants[0] !== current[i] || match.entrants[1] !== current[i + 1]) return false;
      if (round === 1) {
        const preset =
          current[i] !== null && current[i + 1] === null
            ? current[i]
            : current[i] === null && current[i + 1] !== null
              ? current[i + 1]
              : null;
        if (preset !== null && match.winner !== preset) return false;
      }
      next.push(match.winner);
    }
    current = next;
  }
  const final = bracket.matches[bracket.matches.length - 1];
  if (bracket.champion !== final.winner) return false;
  return true;
}

/**
 * Record a match result purely: returns a new bracket with the
 * winner propagated to the next match (or crowned champion when
 * the final match is decided). The input bracket is not mutated.
 *
 * @param {BracketState} bracket a bracket from buildBracket/recordResult
 * @param {string} matchId match identifier, e.g. 'r1m1'
 * @param {string} winner one of the match's present entrants
 * @returns {BracketState | {error: 'INVALID'}} the new bracket, or INVALID
 */
export function recordResult(bracket, matchId, winner) {
  if (!isValidBracket(bracket)) return INVALID;
  const matches = bracket.matches.map((m) => ({ ...m, entrants: [...m.entrants] }));
  const target = matches.find((m) => m.id === matchId);
  if (target === undefined || target.winner !== null) return INVALID;
  if (typeof winner !== 'string' || !target.entrants.includes(winner)) return INVALID;
  target.winner = winner;
  let champion = bracket.champion;
  if (target.round === bracket.rounds) {
    champion = winner;
  } else {
    const parsed = /^r(\d+)m(\d+)$/.exec(target.id);
    if (parsed === null) return INVALID;
    const round = Number(parsed[1]);
    const index = Number(parsed[2]);
    const next = matches.find((m) => m.id === `r${round + 1}m${Math.floor((index - 1) / 2) + 1}`);
    if (next === undefined) return INVALID;
    next.entrants[(index - 1) % 2] = winner;
  }
  return { ...bracket, entrants: [...bracket.entrants], matches, champion };
}
