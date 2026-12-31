const INVALID = Object.freeze({ error: 'INVALID' });

const MIN_SIZE = 2;
const MAX_SIZE = 5;
const MAX_ATTEMPTS = 1000;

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
 * @param {number} size candidate board size
 * @returns {boolean} true when an integer in 2..5
 */
function isValidSize(size) {
  return Number.isInteger(size) && size >= MIN_SIZE && size <= MAX_SIZE;
}

/**
 * @param {unknown} board candidate board
 * @param {number} size validated board size
 * @returns {boolean} true when a boolean array of size*size cells
 */
function isValidBoard(board, size) {
  if (!Array.isArray(board) || board.length !== size * size) return false;
  for (let i = 0; i < board.length; i++) {
    if (!Object.hasOwn(board, i) || typeof board[i] !== 'boolean') return false;
  }
  return true;
}

/**
 * Toggle a cell and its orthogonal neighbors (no wrap).
 *
 * @param {boolean[]} board validated board
 * @param {number} size validated size
 * @param {number} index validated cell index
 * @returns {boolean[]} the new board
 */
function pressInternal(board, size, index) {
  const next = [...board];
  const x = index % size;
  const y = Math.floor(index / size);
  const toggled = [index];
  if (x > 0) toggled.push(index - 1);
  if (x < size - 1) toggled.push(index + 1);
  if (y > 0) toggled.push(index - size);
  if (y < size - 1) toggled.push(index + size);
  for (const cell of toggled) next[cell] = !next[cell];
  return next;
}

/**
 * Generate a solvable Lights Out board: seeded press inclusion per
 * cell (draw < 0.5) applied to the all-off board, redrawn from the
 * same PRNG stream until the press set is non-empty and the board
 * is not solved. The generating presses are returned as solution.
 *
 * @param {number} seed integer 0..4294967295
 * @param {number} [size] integer 2..5 (default 3)
 * @returns {{size: number, board: boolean[], solution: number[]} | {error: 'INVALID'}}
 */
export function createLightsOut(seed, size = 3) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) return INVALID;
  if (!isValidSize(size)) return INVALID;
  const rng = mulberry32(seed);
  const cells = size * size;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    /** @type {number[]} */
    const solution = [];
    for (let i = 0; i < cells; i++) {
      if (rng() < 0.5) solution.push(i);
    }
    let board = Array.from({ length: cells }, () => false);
    for (const index of solution) board = pressInternal(board, size, index);
    if (solution.length > 0 && board.some((cell) => cell)) {
      return { size, board, solution };
    }
  }
  return INVALID;
}

/**
 * Press one cell purely: toggles it and its orthogonal neighbors.
 *
 * @param {boolean[]} board validated board
 * @param {number} size integer 2..5
 * @param {number} index integer cell index
 * @returns {{board: boolean[]} | {error: 'INVALID'}}
 */
export function pressLight(board, size, index) {
  if (!isValidSize(size) || !isValidBoard(board, size)) return INVALID;
  if (!Number.isInteger(index) || index < 0 || index >= size * size) return INVALID;
  return { board: pressInternal(board, size, index) };
}

/**
 * Apply a sequence of presses purely (duplicate presses cancel).
 *
 * @param {boolean[]} board validated board
 * @param {number} size integer 2..5
 * @param {number[]} presses integer cell indices
 * @returns {{board: boolean[]} | {error: 'INVALID'}}
 */
export function applyPresses(board, size, presses) {
  if (!isValidSize(size) || !isValidBoard(board, size)) return INVALID;
  if (!Array.isArray(presses)) return INVALID;
  for (let i = 0; i < presses.length; i++) {
    if (!Object.hasOwn(presses, i) || !Number.isInteger(presses[i]) || presses[i] < 0 || presses[i] >= size * size) {
      return INVALID;
    }
  }
  let current = [...board];
  for (const index of presses) current = pressInternal(current, size, index);
  return { board: current };
}

/**
 * Report whether every cell is off.
 *
 * @param {boolean[]} board validated board
 * @param {number} size integer 2..5
 * @returns {{solved: boolean} | {error: 'INVALID'}}
 */
export function isSolved(board, size) {
  if (!isValidSize(size) || !isValidBoard(board, size)) return INVALID;
  return { solved: board.every((cell) => !cell) };
}
