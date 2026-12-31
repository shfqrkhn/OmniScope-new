const MAX_INTERVAL_DAYS = 365;
const INVALID = Object.freeze({ error: 'INVALID' });
const GRADES = new Set(['again', 'hard', 'good', 'easy']);
const UTC_SEC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function parseUtcSec(value) {
  if (typeof value !== 'string' || !UTC_SEC_RE.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace('.000Z', 'Z') === value ? ms : null;
}

function validState(state) {
  return (
    !!state &&
    typeof state === 'object' &&
    !Array.isArray(state) &&
    Number.isSafeInteger(state.intervalDays) &&
    state.intervalDays >= 0 &&
    state.intervalDays <= MAX_INTERVAL_DAYS &&
    Number.isSafeInteger(state.reps) &&
    state.reps >= 0
  );
}

/**
 * Validate a review state {intervalDays, reps}: safe integers with
 * intervalDays within the 365-day ladder cap. Caller-owned state;
 * nothing is persisted here.
 *
 * @param {unknown} state
 * @returns {{ok: true} | {error: 'INVALID'}}
 */
export function validateReviewState(state) {
  return validState(state) ? { ok: true } : INVALID;
}

/**
 * Next review state under the packet ladder (original constants,
 * not FSRS): again resets to due-now; otherwise the interval grows
 * by the grade multiplier (hard 1.2, good 1.5, easy 2.0) with
 * first-repetition floors (hard/good 1 day, easy 2 days), capped
 * at 365 days. Pure: inputs are never mutated.
 *
 * @param {{intervalDays: number, reps: number}} state
 * @param {'again' | 'hard' | 'good' | 'easy'} grade
 * @returns {{intervalDays: number, reps: number} | {error: 'INVALID'}}
 */
export function nextReview(state, grade) {
  if (!validState(state) || !GRADES.has(grade)) return INVALID;
  if (grade === 'again') return { intervalDays: 0, reps: 0 };
  const reps = state.reps + 1;
  if (!Number.isSafeInteger(reps)) return INVALID;
  if (state.reps === 0) return { intervalDays: grade === 'easy' ? 2 : 1, reps };
  const multiplier = grade === 'hard' ? 1.2 : grade === 'good' ? 1.5 : 2;
  const grown = Math.max(1, Math.round(state.intervalDays * multiplier));
  return { intervalDays: Math.min(MAX_INTERVAL_DAYS, grown), reps };
}

/**
 * Due instant for a state last reviewed at `lastIso` (UTC seconds):
 * last + intervalDays (0 days is due at the last-review instant).
 *
 * @param {{intervalDays: number, reps: number}} state
 * @param {string} lastIso
 * @returns {string | {error: 'INVALID'}}
 */
export function dueAt(state, lastIso) {
  if (!validState(state)) return INVALID;
  const lastMs = parseUtcSec(lastIso);
  if (lastMs === null) return INVALID;
  const due = new Date(lastMs + state.intervalDays * 86400000);
  if (!Number.isFinite(due.getTime()) || due.getUTCFullYear() > 9999) return INVALID;
  return due.toISOString().replace('.000Z', 'Z');
}

/**
 * Whether the due instant has been reached at `nowIso`
 * (due-at-now counts as due).
 *
 * @param {{intervalDays: number, reps: number}} state
 * @param {string} lastIso
 * @param {string} nowIso
 * @returns {boolean | {error: 'INVALID'}}
 */
export function isDueAt(state, lastIso, nowIso) {
  if (!validState(state)) return INVALID;
  const lastMs = parseUtcSec(lastIso);
  const nowMs = parseUtcSec(nowIso);
  if (lastMs === null || nowMs === null) return INVALID;
  return nowMs >= lastMs + state.intervalDays * 86400000;
}
