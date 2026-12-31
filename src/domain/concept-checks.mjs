import { validateQuestionBank } from './exam-quiz.mjs';

const MAX_UNITS = 100;
const INVALID = Object.freeze({ error: 'INVALID' });

function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validStudyUnits(units) {
  if (!Array.isArray(units) || units.length === 0 || units.length > MAX_UNITS) return false;
  const seenIds = new Set();
  for (const unit of units) {
    if (!unit || typeof unit !== 'object' || Array.isArray(unit)) return false;
    if (!isNonBlankString(unit.id) || seenIds.has(unit.id)) return false;
    seenIds.add(unit.id);
    if (!isNonBlankString(unit.concept)) return false;
    if (!unit.check || typeof unit.check !== 'object' || Array.isArray(unit.check)) return false;
  }
  // Each unit's check must satisfy the objective-question bank rules;
  // synthesized ids are unique because unit ids are unique.
  const bank = units.map((unit) => ({
    id: `${unit.id}-check`,
    prompt: unit.check.prompt,
    options: unit.check.options,
    answer: unit.check.answer,
  }));
  return 'ok' in validateQuestionBank(bank);
}

/**
 * Validate caller-supplied study units: 1-100 units with unique
 * non-blank ids/concepts, each carrying an objective check valid
 * under the exam-quiz bank rules. Content is caller-owned.
 *
 * @param {unknown} units
 * @returns {{ok: true} | {error: 'INVALID'}}
 */
export function validateStudyUnits(units) {
  return validStudyUnits(units) ? { ok: true } : INVALID;
}

/**
 * Start a mastery-gated study session at the first unit.
 *
 * @param {Array<{id: string, concept: string, check: {prompt: string, options: string[], answer: string}}>} units
 * @returns {{status: 'active', index: 0, attempts: {}, completed: []} | {error: 'INVALID'}}
 */
export function startStudy(units) {
  if (!validStudyUnits(units)) return INVALID;
  return { status: 'active', index: 0, attempts: {}, completed: [] };
}

function validSessionShape(session, units) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) return false;
  if (session.status !== 'active' && session.status !== 'complete') return false;
  if (!Number.isInteger(session.index) || session.index < 0 || session.index > units.length) return false;
  if (session.status === 'complete' && session.index !== units.length) return false;
  if (session.status === 'active' && session.index >= units.length) return false;
  if (!session.attempts || typeof session.attempts !== 'object' || Array.isArray(session.attempts)) return false;
  if (!Array.isArray(session.completed) || session.completed.length !== session.index) return false;
  for (let i = 0; i < session.index; i++) {
    if (session.completed[i] !== units[i].id) return false;
  }
  for (const [unitId, count] of Object.entries(session.attempts)) {
    const position = units.findIndex((u) => u.id === unitId);
    if (position === -1 || position > session.index) return false;
    if (!Number.isInteger(count) || count < 1) return false;
  }
  return true;
}

/**
 * Answer the current unit's check. A wrong answer increments that
 * unit's attempt count and stays; a correct answer records the unit
 * completed and advances. Pure: returns a new session object.
 *
 * @param {Array<{id: string, concept: string, check: {prompt: string, options: string[], answer: string}}>} units
 * @param {{status: string, index: number, attempts: Record<string, number>, completed: string[]}} session
 * @param {string} choice one of the current check's options
 * @returns {{status: 'active' | 'complete', index: number, attempts: Record<string, number>, completed: string[]} | {error: 'INVALID'}}
 */
export function answerStudyCheck(units, session, choice) {
  if (!validStudyUnits(units) || !validSessionShape(session, units)) return INVALID;
  if (session.status !== 'active') return INVALID;
  const unit = units[session.index];
  if (typeof choice !== 'string' || !unit.check.options.includes(choice)) return INVALID;
  if (choice !== unit.check.answer) {
    return {
      status: 'active',
      index: session.index,
      attempts: {
        ...session.attempts,
        [unit.id]: (Object.hasOwn(session.attempts, unit.id) ? session.attempts[unit.id] : 0) + 1,
      },
      completed: [...session.completed],
    };
  }
  const index = session.index + 1;
  return {
    status: index === units.length ? 'complete' : 'active',
    index,
    attempts: { ...session.attempts },
    completed: [...session.completed, unit.id],
  };
}
