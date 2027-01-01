import assert from 'node:assert/strict';
import test from 'node:test';

import {
  checkLongAbsence,
  createFrenchOfferState,
  createPrivateState,
  longAbsenceRestart,
  practiceCompletionInPool,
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

test('practiceCompletionInPool exact pool/records/dedupe contract on non-array, invalid entries and disjoint IDs', () => {
  const lessons = [null, 'str', 7, [], { id: 5 }, { id: 'a' }, { id: 'a' }, { id: 'b' }];
  const practice = [
    null,
    'x',
    { lessonId: 5 },
    { lessonId: 'a' },
    { lessonId: 'a' },
    { lessonId: 'z' },
    { lessonId: 'b' },
  ];
  assert.deepEqual(practiceCompletionInPool(practice, lessons), {
    done: 2,
    total: 8,
    totalRecords: 7,
  });
  assert.deepEqual(practiceCompletionInPool([{ lessonId: 'a' }], null), {
    done: 0,
    total: 0,
    totalRecords: 1,
  });
  assert.deepEqual(practiceCompletionInPool(null, lessons), {
    done: 0,
    total: 8,
    totalRecords: 0,
  });
  assert.deepEqual(practiceCompletionInPool('bad', 'bad'), { done: 0, total: 0, totalRecords: 0 });
  assert.deepEqual(practiceCompletionInPool([{ lessonId: 'z' }], lessons), {
    done: 0,
    total: 8,
    totalRecords: 1,
  });
});

test('sanitizeStoredPrivateState exact preference skip bounds, ID anchors and 500-cap edge (incl. array rows with fields)', () => {
  for (const okSkips of [0, 1, 2]) {
    const p = { schema: 1, adaptation: false, paused: true, skips: okSkips };
    assert.deepEqual(sanitizeStoredPrivateState({ preferences: p }).preferences, {
      schema: 1,
      adaptation: false,
      paused: true,
      skips: okSkips,
    });
  }
  for (const badSkips of [-1, 3, 0.5, NaN]) {
    const p = { schema: 1, adaptation: false, paused: false, skips: badSkips };
    assert.deepEqual(sanitizeStoredPrivateState({ preferences: p }).preferences, createPrivateState().preferences);
  }
  for (const arrPref of [[], ['x']]) {
    assert.deepEqual(
      sanitizeStoredPrivateState({ preferences: arrPref }).preferences,
      createPrivateState().preferences,
    );
  }
  // Anchor-specific invalid IDs (leading/trailing junk and 65-char overflow) rejected on both ID fields:
  for (const badId of ['!ok', 'ok!', 'x'.repeat(65), 'a b', '']) {
    const p = { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: badId, lessonId: badId };
    const got = sanitizeStoredPrivateState({ preferences: p }).preferences;
    assert.deepEqual(
      got,
      { schema: 1, adaptation: false, paused: false, skips: 0 },
      `bad id rejected: ${JSON.stringify(badId)}`,
    );
  }
  const id64 = 'x'.repeat(64);
  assert.deepEqual(
    sanitizeStoredPrivateState({
      preferences: { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: id64, lessonId: 'ok_1' },
    }).preferences,
    { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: id64, lessonId: 'ok_1' },
  );
  // Array carrying row fields is still an Array and must be skipped; exact 500th item included, 501st not:
  const fakeArrRow = [];
  fakeArrRow.lessonId = 'arr1';
  fakeArrRow.last = '2026-01-05T10:20:30Z';
  fakeArrRow.rating = 'ready';
  const fiveHundredPlus = Array.from({ length: 502 }, (_, i) => ({
    lessonId: `R${i}`,
    last: '2026-01-05T10:20:30Z',
    rating: i % 2 === 0 ? 'repeat' : 'ready',
  }));
  const out = sanitizeStoredPrivateState({ practice: [fakeArrRow, ...fiveHundredPlus] }).practice;
  assert.equal(out.length, 500);
  assert.deepEqual(out[0], { lessonId: 'R0', last: '2026-01-05T10:20:30Z', rating: 'repeat' });
  assert.deepEqual(out[499], { lessonId: 'R499', last: '2026-01-05T10:20:30Z', rating: 'ready' });
  assert.ok(!out.some((r) => r.lessonId === 'arr1'));
  assert.equal(sanitizeStoredPrivateState({ practice: null }).practice.length, 0);
});

test('updatePracticeRating exact full-state shape at index 0 and non-index-0, non-target rows cloned, undo snapshot deep', () => {
  const base = {
    preferences: { schema: 1, adaptation: true, paused: false, skips: 0, lessonId: 'fr_02', savedAreaId: 'CA' },
    practice: [
      { lessonId: 'fr_01', last: '2026-01-01T00:00:00Z', rating: 'repeat' },
      { lessonId: 'fr_02', last: '2026-01-02T00:00:00Z', rating: 'ready' },
      { lessonId: 'fr_03', last: '2026-01-03T00:00:00Z', rating: 'ready' },
    ],
    offerPauseChoice: true,
    sessionUndo: null,
  };
  const out0 = updatePracticeRating(base, 'fr_01', 'ready');
  assert.deepEqual(out0, {
    preferences: { ...base.preferences },
    practice: [
      { lessonId: 'fr_01', last: '2026-01-01T00:00:00Z', rating: 'ready' },
      { ...base.practice[1] },
      { ...base.practice[2] },
    ],
    offerPauseChoice: true,
    sessionUndo: {
      preferences: { ...base.preferences },
      practice: base.practice.map((r) => ({ ...r })),
      offerPauseChoice: true,
    },
  });
  assert.notStrictEqual(out0.practice[1], base.practice[1]);
  assert.notStrictEqual(out0.sessionUndo.practice[0], base.practice[0]);

  const out2 = updatePracticeRating(base, 'fr_03', 'bogus');
  assert.equal(out2.practice[2].rating, 'repeat');
  assert.equal(out2.practice[0].rating, 'repeat', 'other row untouched');
  assert.equal(out2.practice[1].lessonId, 'fr_02');

  const baseFalse = { ...base, offerPauseChoice: false };
  const outFalse = updatePracticeRating(baseFalse, 'fr_02', 'repeat');
  assert.equal(outFalse.offerPauseChoice, false, 'offerPauseChoice false preserved');
  assert.equal(outFalse.practice[1].rating, 'repeat');
  assert.strictEqual(updatePracticeRating(base, 'fr_99', 'ready'), base, 'unknown id returns exact input reference');
});

test('removePracticeEntry exact preferences pointer rules, row removal and undo snapshot', () => {
  const base = {
    preferences: { schema: 1, adaptation: true, paused: true, skips: 1, lessonId: 'fr_01', savedAreaId: 'CA' },
    practice: [
      { lessonId: 'fr_01', last: '2026-01-01T00:00:00Z', rating: 'repeat' },
      { lessonId: 'fr_02', last: '2026-01-02T00:00:00Z', rating: 'ready' },
    ],
    offerPauseChoice: true,
    sessionUndo: null,
  };
  const rmCurrent = removePracticeEntry(base, 'fr_01');
  assert.deepEqual(rmCurrent, {
    preferences: { schema: 1, adaptation: true, paused: true, skips: 1, savedAreaId: 'CA' },
    practice: [{ lessonId: 'fr_02', last: '2026-01-02T00:00:00Z', rating: 'ready' }],
    offerPauseChoice: true,
    sessionUndo: {
      preferences: { ...base.preferences },
      practice: base.practice.map((r) => ({ ...r })),
      offerPauseChoice: true,
    },
  });
  assert.equal(Object.hasOwn(rmCurrent.preferences, 'lessonId'), false);

  // Removing a non-current lesson keeps the existing lessonId pointer:
  const rmOther = removePracticeEntry(base, 'fr_02');
  assert.deepEqual(rmOther.preferences, base.preferences);
  assert.equal(rmOther.preferences.lessonId, 'fr_01');
  assert.deepEqual(rmOther.practice, [{ lessonId: 'fr_01', last: '2026-01-01T00:00:00Z', rating: 'repeat' }]);
  assert.equal(rmOther.offerPauseChoice, true);

  const baseFalse = { ...base, offerPauseChoice: false };
  assert.equal(removePracticeEntry(baseFalse, 'fr_02').offerPauseChoice, false);
  assert.notStrictEqual(rmOther.practice[0], base.practice[0]);
  assert.strictEqual(removePracticeEntry(base, 'nope'), base);
});

test('resetLearnedPreferences and longAbsenceRestart exact returned fields with and without savedAreaId', () => {
  const st = {
    preferences: { schema: 1, adaptation: true, paused: true, skips: 2, lessonId: 'fr_02', savedAreaId: 'CA' },
    practice: [{ lessonId: 'fr_02', last: '2026-01-02T00:00:00Z', rating: 'repeat' }],
    offerPauseChoice: true,
    sessionUndo: null,
  };
  assert.deepEqual(resetLearnedPreferences(st), {
    preferences: { schema: 1, adaptation: false, paused: false, skips: 0, savedAreaId: 'CA' },
    practice: [],
    offerPauseChoice: false,
    sessionUndo: {
      preferences: { ...st.preferences },
      practice: [{ ...st.practice[0] }],
      offerPauseChoice: true,
    },
  });
  const noArea = {
    ...st,
    preferences: { schema: 1, adaptation: true, paused: false, skips: 1, lessonId: 'fr_02' },
    offerPauseChoice: false,
  };
  const rNoArea = resetLearnedPreferences(noArea);
  assert.deepEqual(rNoArea.preferences, { schema: 1, adaptation: false, paused: false, skips: 0 });
  assert.equal(Object.hasOwn(rNoArea.preferences, 'savedAreaId'), false);
  assert.equal(rNoArea.offerPauseChoice, false);
  assert.equal(rNoArea.sessionUndo.offerPauseChoice, false);

  const la = longAbsenceRestart(st);
  assert.deepEqual(la, {
    preferences: { schema: 1, adaptation: true, paused: false, skips: 0, savedAreaId: 'CA' },
    practice: [{ lessonId: 'fr_02', last: '2026-01-02T00:00:00Z', rating: 'repeat' }],
    offerPauseChoice: false,
    sessionUndo: {
      preferences: { ...st.preferences },
      practice: [{ ...st.practice[0] }],
      offerPauseChoice: true,
    },
  });
  assert.equal(Object.hasOwn(la.preferences, 'lessonId'), false);
  assert.notStrictEqual(la.practice[0], st.practice[0]);
  assert.notStrictEqual(la.sessionUndo.practice[0], st.practice[0]);
});

test('createFrenchOfferState and reduceFrenchOfferState exhaustive exact-object transition table', () => {
  const fresh = {
    consent: false,
    skips: 0,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  };
  assert.deepEqual(createFrenchOfferState(), fresh);

  // Non-object / missing state fallback and invalid action early returns return shallow copies:
  for (const badState of [null, undefined, 42, 'ab']) {
    const o = reduceFrenchOfferState(badState, { type: 'noop' });
    assert.deepEqual(o, fresh);
    assert.notStrictEqual(o, fresh);
  }
  const seed = {
    consent: true,
    skips: 1,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  };
  for (const badAction of [null, undefined, {}, { type: 7 }]) {
    const o = reduceFrenchOfferState(seed, badAction);
    assert.deepEqual(o, seed);
    assert.notStrictEqual(o, seed);
  }

  // consent transitions:
  const onState = {
    consent: true,
    skips: 2,
    pendingPauseAtNextVisit: true,
    pauseChoiceVisible: true,
    choiceShownThisRound: true,
    offersPaused: true,
  };
  assert.deepEqual(reduceFrenchOfferState(onState, { type: 'consent', granted: false }), {
    consent: false,
    skips: 0,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: true,
  });
  assert.deepEqual(reduceFrenchOfferState({ ...fresh, skips: 1 }, { type: 'consent', granted: true }), {
    consent: true,
    skips: 1,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  });
  assert.deepEqual(reduceFrenchOfferState(fresh, { type: 'consent', granted: 'truthy' }).consent, true);

  // skip-offer transitions and guards:
  const c0 = reduceFrenchOfferState({ ...fresh, consent: true }, { type: 'skip-offer', activity: 'french' });
  assert.deepEqual(c0, { ...fresh, consent: true, skips: 1, pendingPauseAtNextVisit: false });
  const c1 = reduceFrenchOfferState(c0, { type: 'skip-offer', activity: 'french' });
  assert.deepEqual(c1, { ...fresh, consent: true, skips: 2, pendingPauseAtNextVisit: true });
  const afterShown = { ...c1, choiceShownThisRound: true, pendingPauseAtNextVisit: false, pauseChoiceVisible: true };
  assert.deepEqual(reduceFrenchOfferState(afterShown, { type: 'skip-offer', activity: 'french' }), {
    ...fresh,
    consent: true,
    skips: 2,
    choiceShownThisRound: true,
    pauseChoiceVisible: true,
  });
  for (const blocked of [
    [
      { ...fresh, consent: false, offersPaused: false },
      { type: 'skip-offer', activity: 'french' },
    ],
    [
      { ...fresh, consent: true, offersPaused: false },
      { type: 'skip-offer', activity: 'weather' },
    ],
    [
      { ...fresh, consent: true, offersPaused: true },
      { type: 'skip-offer', activity: 'french' },
    ],
  ]) {
    assert.deepEqual(reduceFrenchOfferState(blocked[0], blocked[1]), blocked[0]);
  }

  // visit transitions and guard subcases:
  const pend = { ...fresh, consent: true, skips: 2, pendingPauseAtNextVisit: true };
  assert.deepEqual(reduceFrenchOfferState(pend, { type: 'visit' }), {
    ...fresh,
    consent: true,
    skips: 2,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: true,
    choiceShownThisRound: true,
  });
  for (const noShow of [
    { ...fresh, consent: true },
    { ...pend, choiceShownThisRound: true },
    { ...pend, pauseChoiceVisible: true, choiceShownThisRound: true, pendingPauseAtNextVisit: true },
  ]) {
    assert.deepEqual(reduceFrenchOfferState(noShow, { type: 'visit' }), noShow);
  }

  // offer-pause-choice true vs false exact fields:
  const showing = { ...pend, pauseChoiceVisible: true, choiceShownThisRound: true };
  assert.deepEqual(reduceFrenchOfferState(showing, { type: 'offer-pause-choice', pause: true }), {
    ...fresh,
    consent: true,
    skips: 2,
    choiceShownThisRound: true,
    offersPaused: true,
  });
  assert.deepEqual(reduceFrenchOfferState(showing, { type: 'offer-pause-choice', pause: false }), {
    ...fresh,
    consent: true,
    skips: 0,
    pendingPauseAtNextVisit: false,
    pauseChoiceVisible: false,
    choiceShownThisRound: false,
    offersPaused: false,
  });

  // resume-offers preserves consent:
  const pausedSt = {
    ...fresh,
    consent: true,
    skips: 2,
    offersPaused: true,
    pendingPauseAtNextVisit: true,
    pauseChoiceVisible: true,
    choiceShownThisRound: true,
  };
  assert.deepEqual(reduceFrenchOfferState(pausedSt, { type: 'resume-offers' }), {
    ...fresh,
    consent: true,
  });

  // done and stop each independently reset skip sequence while preserving consent and offersPaused:
  for (const type of ['done', 'stop']) {
    assert.deepEqual(reduceFrenchOfferState(pausedSt, { type }), {
      ...fresh,
      consent: true,
      offersPaused: true,
    });
  }
});
