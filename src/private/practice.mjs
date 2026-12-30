const FOURTEEN_DAYS_MS = 14 * 24 * 3600 * 1000;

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
  return Number.isFinite(nowMs) && Number.isFinite(latestMs) && (nowMs - latestMs) >= FOURTEEN_DAYS_MS;
}

export function erasePrivateData() {
  return createPrivateState();
}
