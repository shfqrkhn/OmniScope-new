const FOURTEEN_DAYS_MS = 14 * 24 * 3600 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UTC_SEC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const isValidId = (v) => typeof v === 'string' && ID_RE.test(v);
const isUtcSec = (v) => {
  if (typeof v !== 'string' || !UTC_SEC_RE.test(v)) return false;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === v;
};

function cloneLogical(state) {
  return {
    preferences: { ...state.preferences },
    practice: state.practice.map((r) => ({ ...r })),
    offerPauseChoice: Boolean(state.offerPauseChoice),
  };
}

export function createPrivateState() {
  return {
    preferences: {
      schema: 1,
      adaptation: false,
      paused: false,
      skips: 0,
    },
    practice: [],
    offerPauseChoice: false,
    sessionUndo: null,
  };
}

/**
 * Completion counts for the CURRENT lesson pool (GC-SLE checklist 5.2).
 * When an imported bundle replaces `lessons` with fewer or disjoint lessons,
 * total completed records from an older pool must not inflate the X/Y count
 * (previously rendered e.g. "Completed lessons: 5/3").
 */
export function practiceCompletionInPool(practice, lessons) {
  const pool = Array.isArray(lessons) ? lessons : [];
  const poolIds = new Set();
  for (const l of pool) {
    if (l && typeof l === 'object' && typeof l.id === 'string') poolIds.add(l.id);
  }
  const doneIds = new Set();
  if (Array.isArray(practice)) {
    for (const r of practice) {
      if (r && typeof r === 'object' && typeof r.lessonId === 'string' && poolIds.has(r.lessonId)) {
        doneIds.add(r.lessonId);
      }
    }
  }
  return {
    done: doneIds.size,
    total: pool.length,
    totalRecords: Array.isArray(practice) ? practice.length : 0,
  };
}

export function recordPracticeAction(state, action) {
  const prevSnapshot = cloneLogical(state);
  const next = {
    preferences: { ...state.preferences },
    practice: state.practice.map((r) => ({ ...r })),
    offerPauseChoice: false,
    sessionUndo: prevSnapshot,
  };

  if (action.type === 'skip') {
    if (next.preferences.adaptation) {
      next.preferences.skips = Math.min(2, next.preferences.skips + 1);
      if (next.preferences.skips >= 2) {
        next.offerPauseChoice = true;
      }
    }
    if (action.lessonId) next.preferences.lessonId = action.lessonId;
    return next;
  }

  if (action.type === 'done') {
    // Draft text (action.draftText) is intentionally NEVER stored per R06 / MPES §6.
    next.preferences.skips = 0;
    next.preferences.paused = false;
    next.preferences.lessonId = action.lessonId;
    const rating = action.rating === 'ready' ? 'ready' : 'repeat';
    const existingIdx = next.practice.findIndex((r) => r.lessonId === action.lessonId);
    const row = { lessonId: action.lessonId, last: action.nowIso, rating };
    if (existingIdx >= 0) next.practice[existingIdx] = row;
    else next.practice.push(row);
    return next;
  }

  if (action.type === 'pause' && next.preferences.adaptation) {
    next.preferences.paused = true;
    return next;
  }

  return next;
}

export function toggleAdaptation(state, enabled) {
  const prevSnapshot = cloneLogical(state);
  const nextPrefs = { ...state.preferences, adaptation: Boolean(enabled) };
  if (!enabled) {
    // Disabling adaptation erases derived skips & paused without discarding intentional practice history.
    nextPrefs.skips = 0;
    nextPrefs.paused = false;
  }
  return {
    preferences: nextPrefs,
    practice: state.practice.map((r) => ({ ...r })),
    offerPauseChoice: false,
    sessionUndo: prevSnapshot,
  };
}

export function undoLastSessionAction(state) {
  if (!state.sessionUndo) return state;
  return {
    preferences: { ...state.sessionUndo.preferences },
    practice: state.sessionUndo.practice.map((r) => ({ ...r })),
    offerPauseChoice: Boolean(state.sessionUndo.offerPauseChoice),
    sessionUndo: null,
  };
}

export function checkLongAbsence(state, nowIso) {
  if (!state.practice || state.practice.length === 0) return false;
  const nowMs = Date.parse(nowIso);
  const latestMs = Math.max(...state.practice.map((r) => Date.parse(r.last)));
  return Number.isFinite(nowMs) && Number.isFinite(latestMs) && nowMs - latestMs >= FOURTEEN_DAYS_MS;
}

export function erasePrivateData() {
  return createPrivateState();
}

// Stored shapes are untrusted (quota/tamper/corruption): keep only rows and
// preference fields that satisfy the schema-1 contract, else fresh defaults.
export function sanitizeStoredPrivateState(value) {
  const fresh = createPrivateState();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fresh;

  let preferences = fresh.preferences;
  const p = value.preferences;
  if (
    p &&
    typeof p === 'object' &&
    !Array.isArray(p) &&
    p.schema === 1 &&
    typeof p.adaptation === 'boolean' &&
    typeof p.paused === 'boolean' &&
    Number.isInteger(p.skips) &&
    p.skips >= 0 &&
    p.skips <= 2
  ) {
    preferences = { schema: 1, adaptation: p.adaptation, paused: p.paused, skips: p.skips };
    if (isValidId(p.savedAreaId)) preferences.savedAreaId = p.savedAreaId;
    if (isValidId(p.lessonId)) preferences.lessonId = p.lessonId;
  }

  const practice = [];
  const seen = new Set();
  if (Array.isArray(value.practice)) {
    for (const row of value.practice) {
      if (practice.length >= 500) break;
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      if (!isValidId(row.lessonId) || seen.has(row.lessonId)) continue;
      if (!isUtcSec(row.last)) continue;
      if (row.rating !== 'repeat' && row.rating !== 'ready') continue;
      seen.add(row.lessonId);
      practice.push({ lessonId: row.lessonId, last: row.last, rating: row.rating });
    }
  }

  return { preferences, practice, offerPauseChoice: false, sessionUndo: null };
}
