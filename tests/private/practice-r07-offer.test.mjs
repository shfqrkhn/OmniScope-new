import assert from 'node:assert/strict';
import test from 'node:test';

import {
  checkLongAbsence,
  createFrenchOfferState,
  createPrivateState,
  longAbsenceRestart,
  recordPracticeAction,
  reduceFrenchOfferState,
  removePracticeEntry,
  resetLearnedPreferences,
  sanitizeStoredPrivateState,
  toggleAdaptation,
  undoLastSessionAction,
  updatePracticeRating,
} from '../../src/private/practice.mjs';

function ratedState() {
  let s = createPrivateState();
  s = recordPracticeAction(s, {
    type: 'done',
    lessonId: 'fr_01',
    rating: 'ready',
    nowIso: '2030-01-01T10:00:00Z',
    draftText: 'SECRET_DRAFT',
  });
  s = recordPracticeAction(s, { type: 'done', lessonId: 'fr_02', rating: 'repeat', nowIso: '2030-01-02T10:00:00Z' });
  s = recordPracticeAction(s, { type: 'done', lessonId: 'fr_03', rating: 'ready', nowIso: '2030-01-03T10:00:00Z' });
  s = {
    ...s,
    preferences: { ...s.preferences, lessonId: 'fr_02', savedAreaId: 'CA', skips: 2, paused: true, adaptation: true },
    offerPauseChoice: true,
  };
  return s;
}

test('5.4 updatePracticeRating edits learned rating without touching timestamp, undoable, no-op on unknown id', () => {
  const s = ratedState();
  assert.strictEqual(updatePracticeRating(s, 'fr_99', 'ready'), s, 'unknown lessonId returns input state unchanged');
  const before = s.practice.find((r) => r.lessonId === 'fr_02');
  assert.equal(before.rating, 'repeat');
  const out = updatePracticeRating(s, 'fr_02', 'ready');
  assert.notStrictEqual(out, s);
  const row = out.practice.find((r) => r.lessonId === 'fr_02');
  assert.deepEqual(
    row,
    { lessonId: 'fr_02', last: '2030-01-02T10:00:00Z', rating: 'ready' },
    'rating updated, timestamp preserved',
  );
  assert.equal(out.practice.length, 3);
  assert.equal(s.practice[1].rating, 'repeat', 'input state not mutated');
  assert.equal(out.sessionUndo !== null, true);
  // Deep snapshot isolation:
  out.sessionUndo.practice[1].rating = 'ready';
  assert.equal(s.practice[1].rating, 'repeat');
  const undone = undoLastSessionAction(updatePracticeRating(s, 'fr_02', 'ready'));
  assert.deepEqual(undone.practice, s.practice);
  assert.equal(undone.sessionUndo, null);
  // Any non-'ready' rating maps to 'repeat':
  const backToRepeat = updatePracticeRating(out, 'fr_02', 'weird-input');
  assert.equal(backToRepeat.practice.find((r) => r.lessonId === 'fr_02').rating, 'repeat');
});

test('5.4 removePracticeEntry removes one row, clears lessonId pointer only when matching, preserves savedAreaId, undoable', () => {
  const s = ratedState(); // preferences.lessonId === 'fr_02'
  assert.strictEqual(removePracticeEntry(s, 'missing_id'), s);
  const out = removePracticeEntry(s, 'fr_02');
  assert.deepEqual(
    out.practice.map((r) => r.lessonId),
    ['fr_01', 'fr_03'],
  );
  assert.equal(Object.hasOwn(out.preferences, 'lessonId'), false, 'matching current-lesson pointer removed');
  assert.equal(out.preferences.savedAreaId, 'CA', 'explicit place setting preserved');
  assert.deepEqual(
    s.practice.map((r) => r.lessonId),
    ['fr_01', 'fr_02', 'fr_03'],
    'input not mutated',
  );
  const undone = undoLastSessionAction(out);
  assert.deepEqual(undone.practice, s.practice, 'undo restores removed row');
  assert.equal(undone.preferences.lessonId, 'fr_02');

  // Removing a row that is NOT current lessonId keeps lessonId pointer:
  const other = removePracticeEntry(s, 'fr_03');
  assert.equal(other.preferences.lessonId, 'fr_02');
});

test('5.4 resetLearnedPreferences resets adaptation & learned state completely while keeping savedAreaId, undoable and draft-free', () => {
  const s = ratedState();
  const out = resetLearnedPreferences(s);
  assert.deepEqual(out.preferences, { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: 'CA' });
  assert.deepEqual(out.practice, []);
  assert.equal(out.offerPauseChoice, false);
  assert.ok(out.sessionUndo, 'reset snapshot saved for undo');
  assert.doesNotMatch(JSON.stringify(out), /SECRET_DRAFT/);
  assert.doesNotMatch(JSON.stringify(out), /streak|debt/i);
  assert.deepEqual(s.practice.length, 3, 'input untouched');

  // Without savedAreaId, preferences contain no savedAreaId key (exact createPrivateState prefs shape):
  const noArea = { ...s, preferences: { schema: 1, adaptation: true, paused: false, skips: 1, lessonId: 'fr_01' } };
  const outNoArea = resetLearnedPreferences(noArea);
  assert.deepEqual(outNoArea.preferences, { schema: 1, adaptation: false, paused: false, skips: 0 });
  assert.equal(Object.hasOwn(outNoArea.preferences, 'savedAreaId'), false);

  // Undo restores previous learned rows and adaptation ON:
  const undone = undoLastSessionAction(out);
  assert.deepEqual(undone.practice, s.practice);
  assert.equal(undone.preferences.adaptation, true);
  assert.equal(undone.preferences.skips, 2);
});

test('5.4 longAbsenceRestart resets skip/lesson position with zero debt, keeps history, preserves adaptation choice, undoable', () => {
  const s = ratedState(); // latest practice last 2030-01-03T10:00:00Z
  const later = '2030-01-20T10:00:00Z';
  assert.equal(checkLongAbsence(s, later), true);
  for (const adapt of [true, false]) {
    const base = { ...s, preferences: { ...s.preferences, adaptation: adapt } };
    const r = longAbsenceRestart(base);
    assert.equal(r.preferences.adaptation, adapt, 'explicit adaptation opt-in choice preserved');
    assert.equal(r.preferences.skips, 0);
    assert.equal(r.preferences.paused, false);
    assert.equal(Object.hasOwn(r.preferences, 'lessonId'), false, 'lesson position reset');
    assert.equal(r.preferences.savedAreaId, 'CA', 'place setting preserved');
    assert.deepEqual(r.practice, s.practice, 'learned history rows not wiped by restart');
    assert.equal(r.offerPauseChoice, false);
    assert.ok(r.sessionUndo, 'restart undoable');
    assert.doesNotMatch(JSON.stringify(r.preferences), /streak|debt|overdue/i);
    const u = undoLastSessionAction(r);
    assert.equal(u.preferences.skips, 2);
    assert.equal(u.preferences.lessonId, 'fr_02');
    assert.equal(u.preferences.paused, true);
  }
  // State keys exact createPrivateState shape preserved (no new keys leaked into persisted shape):
  assert.deepEqual(Object.keys(longAbsenceRestart(s)).sort(), Object.keys(createPrivateState()).sort());
});

test('2.4 createFrenchOfferState & reduceFrenchOfferState: consent-gated, French-only, 2 skips -> one choice at NEXT voluntary visit, dismiss never nags, pause/resume, done/stop', () => {
  const s0 = createFrenchOfferState();
  assert.deepEqual(s0, {
    consent: false,
    skips: 0,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  });

  // Null/garbage state and invalid actions handled safely and purely:
  assert.deepEqual(reduceFrenchOfferState(null, null), s0);
  assert.deepEqual(reduceFrenchOfferState(undefined, { type: 'bogus' }), s0);
  assert.deepEqual(reduceFrenchOfferState(Object.freeze({ ...s0 }), { type: 'noop' }), s0);

  // No consent -> no counting even after 3 French offer skips:
  let st = s0;
  for (let i = 0; i < 3; i++) st = reduceFrenchOfferState(st, { type: 'skip-offer', activity: 'french' });
  assert.equal(st.skips, 0);
  assert.equal(st.pauseChoiceVisible, false);
  assert.equal(st.pendingPauseAtNextVisit, false);

  // Non-French offers never counted even with consent (count only French offers):
  st = reduceFrenchOfferState(st, { type: 'consent', granted: true });
  assert.equal(st.consent, true);
  for (const act of ['news', 'place', '', undefined, 42]) {
    st = reduceFrenchOfferState(st, { type: 'skip-offer', activity: act });
  }
  assert.equal(st.skips, 0);

  // One French offer skip -> 1 skip, no prompt:
  st = reduceFrenchOfferState(st, { type: 'skip-offer', activity: 'french' });
  assert.equal(st.skips, 1);
  assert.equal(st.pendingPauseAtNextVisit, false);
  assert.equal(st.pauseChoiceVisible, false);

  // Second -> pending queued for next visit, NOT visible yet; third skip capped and still not visible:
  st = reduceFrenchOfferState(st, { type: 'skip-offer', activity: 'french' });
  assert.equal(st.skips, 2);
  assert.equal(st.pendingPauseAtNextVisit, true);
  assert.equal(st.pauseChoiceVisible, false);
  st = reduceFrenchOfferState(st, { type: 'skip-offer', activity: 'french' });
  assert.equal(st.skips, 2);
  assert.equal(st.pauseChoiceVisible, false);

  // Next voluntary visit shows one choice and stays until answered:
  st = reduceFrenchOfferState(st, { type: 'visit' });
  assert.equal(st.pauseChoiceVisible, true);
  assert.equal(st.pendingPauseAtNextVisit, false);
  assert.equal(st.choiceShownThisRound, true);
  const stAgain = reduceFrenchOfferState(st, { type: 'visit' });
  assert.deepEqual(stAgain, st);

  // Accept pause -> offersPaused true, choice hidden; skipping while paused not counted:
  const paused = reduceFrenchOfferState(st, { type: 'offer-pause-choice', pause: true });
  assert.equal(paused.offersPaused, true);
  assert.equal(paused.pauseChoiceVisible, false);
  const afterPausedSkip = reduceFrenchOfferState(paused, { type: 'skip-offer', activity: 'french' });
  assert.equal(afterPausedSkip.skips, paused.skips);
  assert.equal(afterPausedSkip.pauseChoiceVisible, false);

  // Resume -> clears pause and skip state:
  const resumed = reduceFrenchOfferState(paused, { type: 'resume-offers' });
  assert.deepEqual(resumed, {
    consent: true,
    skips: 0,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  });

  // Dismiss path -> choice hidden, no re-nag on repeated visits, 2 fresh skips needed before one new choice:
  let dis = resumed;
  dis = reduceFrenchOfferState(dis, { type: 'skip-offer', activity: 'french' });
  dis = reduceFrenchOfferState(dis, { type: 'skip-offer', activity: 'french' });
  dis = reduceFrenchOfferState(dis, { type: 'visit' });
  assert.equal(dis.pauseChoiceVisible, true);
  dis = reduceFrenchOfferState(dis, { type: 'offer-pause-choice', pause: false });
  assert.equal(dis.pauseChoiceVisible, false);
  assert.equal(dis.offersPaused, false);
  assert.equal(dis.skips, 0);
  assert.deepEqual(
    reduceFrenchOfferState(dis, { type: 'visit' }),
    dis,
    'dismissed choice does not reappear on later visits',
  );
  dis = reduceFrenchOfferState(dis, { type: 'skip-offer', activity: 'french' });
  dis = reduceFrenchOfferState(dis, { type: 'skip-offer', activity: 'french' });
  dis = reduceFrenchOfferState(dis, { type: 'visit' });
  assert.equal(dis.pauseChoiceVisible, true, 'a fresh two-skip round can offer one choice again');

  // Revoking consent hides any pending or visible choice and clears skip count:
  const revoked = reduceFrenchOfferState(dis, { type: 'consent', granted: false });
  assert.equal(revoked.consent, false);
  assert.equal(revoked.skips, 0);
  assert.equal(revoked.pauseChoiceVisible, false);
  assert.equal(revoked.pendingPauseAtNextVisit, false);
  assert.equal(revoked.choiceShownThisRound, false);

  // done and stop both clear skip sequence and pending/visible choice:
  for (const type of ['done', 'stop']) {
    let d = reduceFrenchOfferState(resumed, { type: 'skip-offer', activity: 'french' });
    d = reduceFrenchOfferState(d, { type: 'skip-offer', activity: 'french' });
    const ended = reduceFrenchOfferState(d, { type });
    assert.equal(ended.skips, 0);
    assert.equal(ended.pendingPauseAtNextVisit, false);
    assert.equal(ended.pauseChoiceVisible, false);
  }
});

test('practice.mjs existing shapes and sanitizeStoredPrivateState schema-1 branches pinned (mutation coverage)', () => {
  assert.deepEqual(createPrivateState(), {
    preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
    practice: [],
    offerPauseChoice: false,
    sessionUndo: null,
  });
  const fresh = createPrivateState();
  for (const bad of [null, undefined, 42, 'str', [], true]) {
    assert.deepEqual(sanitizeStoredPrivateState(bad), fresh);
  }
  const validRow = { lessonId: 'fr_01', last: '2026-01-05T10:20:30Z', rating: 'ready' };
  // Invalid preference shapes fall back to fresh prefs but valid practice rows still kept:
  const badPrefsCases = [
    null,
    'x',
    { schema: 2, adaptation: true, paused: false, skips: 0 },
    { schema: 1, adaptation: 'yes', paused: false, skips: 0 },
    { schema: 1, adaptation: true, paused: 1, skips: 0 },
    { schema: 1, adaptation: true, paused: false, skips: -1 },
    { schema: 1, adaptation: true, paused: false, skips: 3 },
    { schema: 1, adaptation: true, paused: false, skips: 1.5 },
  ];
  for (const p of badPrefsCases) {
    const out = sanitizeStoredPrivateState({ preferences: p, practice: [validRow] });
    assert.deepEqual(out.preferences, fresh.preferences);
    assert.deepEqual(out.practice, [validRow]);
    assert.equal(out.offerPauseChoice, false);
    assert.equal(out.sessionUndo, null);
  }
  // Valid prefs copy savedAreaId/lessonId only if valid ID; drops invalid IDs and extra fields:
  const vp = {
    schema: 1,
    adaptation: true,
    paused: true,
    skips: 2,
    savedAreaId: 'CA_ONT',
    lessonId: 'fr_02',
    extra: 'drop-me',
    lessonIdBad: 1,
  };
  assert.deepEqual(sanitizeStoredPrivateState({ preferences: vp, practice: [] }).preferences, {
    schema: 1,
    adaptation: true,
    paused: true,
    skips: 2,
    savedAreaId: 'CA_ONT',
    lessonId: 'fr_02',
  });
  const vpBadIds = { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: 'bad id!', lessonId: 123 };
  assert.deepEqual(sanitizeStoredPrivateState({ preferences: vpBadIds }).preferences, {
    schema: 1,
    adaptation: false,
    paused: false,
    skips: 0,
  });
  assert.equal(
    Object.hasOwn(
      sanitizeStoredPrivateState({
        preferences: { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: '' },
      }).preferences,
      'savedAreaId',
    ),
    false,
  );

  // Practice row filters: non-array practice, non-object rows, bad IDs, duplicates, non-UTC sec format, invalid calendar date, bad ratings, 500-row cap:
  assert.deepEqual(sanitizeStoredPrivateState({ practice: 'nope' }).practice, []);
  const mixedRows = [
    null,
    12,
    'row',
    [],
    { lessonId: '', last: '2026-01-05T10:20:30Z', rating: 'ready' },
    { lessonId: 'x'.repeat(65), last: '2026-01-05T10:20:30Z', rating: 'ready' },
    { lessonId: 'fr_01', last: '2026-01-05T10:20:30.000Z', rating: 'ready' }, // milliseconds rejected
    { lessonId: 'fr_02', last: '2026-02-30T10:20:30Z', rating: 'ready' }, // invalid calendar date rejected by roundtrip
    { lessonId: 'fr_03', last: 'not-date', rating: 'ready' },
    { lessonId: 'fr_04', last: '2026-01-05T10:20:30Z', rating: 'excellent' },
    validRow,
    { ...validRow, rating: 'repeat' }, // duplicate lessonId rejected (first wins)
    { lessonId: 'fr_ok-2', last: '2026-01-06T00:00:00Z', rating: 'repeat' },
  ];
  assert.deepEqual(sanitizeStoredPrivateState({ practice: mixedRows }).practice, [
    validRow,
    { lessonId: 'fr_ok-2', last: '2026-01-06T00:00:00Z', rating: 'repeat' },
  ]);
  const many = Array.from({ length: 510 }, (_, i) => ({
    lessonId: `L${i}`,
    last: '2026-01-05T10:20:30Z',
    rating: 'ready',
  }));
  assert.equal(sanitizeStoredPrivateState({ practice: many }).practice.length, 500);

  // recordPracticeAction / toggleAdaptation immutability and undo on skip/pause/toggle branches:
  const base = toggleAdaptation(createPrivateState(), true);
  const sk1 = recordPracticeAction(base, { type: 'skip', lessonId: 'fr_09' });
  assert.equal(sk1.preferences.skips, 1);
  assert.equal(sk1.preferences.lessonId, 'fr_09');
  assert.equal(undoLastSessionAction(sk1).preferences.skips, 0);
  const tOff = toggleAdaptation(sk1, false);
  assert.equal(tOff.preferences.adaptation, false);
  assert.equal(tOff.preferences.skips, 0);
});
