import assert from 'node:assert/strict';
import test from 'node:test';

import {
  checkLongAbsence,
  createPrivateState,
  erasePrivateData,
  recordPracticeAction,
  toggleAdaptation,
  undoLastSessionAction,
} from '../../src/private/practice.mjs';

test('Practice state machine covers all branches: skip/pause, done update/insert, adaptation toggle, undo, absence, erase', () => {
  const s0 = createPrivateState();
  assert.deepEqual(s0, {
    preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
    practice: [],
    offerPauseChoice: false,
    sessionUndo: null,
  });

  // Undo when null returns same state
  assert.strictEqual(undoLastSessionAction(s0), s0);

  // Skip with adaptation OFF does not increment skips or offer pause, records lessonId if given
  const sSkipOff = recordPracticeAction(s0, { type: 'skip', lessonId: 'fr_01' });
  assert.equal(sSkipOff.preferences.skips, 0);
  assert.equal(sSkipOff.preferences.lessonId, 'fr_01');
  assert.equal(sSkipOff.offerPauseChoice, false);
  const sSkipNoId = recordPracticeAction(s0, { type: 'skip' });
  assert.equal(sSkipNoId.preferences.lessonId, undefined);

  // Pause ignored when adaptation OFF
  const sPauseOff = recordPracticeAction(s0, { type: 'pause' });
  assert.equal(sPauseOff.preferences.paused, false);

  // Enable adaptation -> 1st skip (skips=1, no pause offer), 2nd skip (skips=2, offerPauseChoice=true), 3rd skip capped at 2
  let st = toggleAdaptation(s0, true);
  assert.equal(st.preferences.adaptation, true);
  assert.equal(st.offerPauseChoice, false);
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_02' });
  assert.equal(st.preferences.skips, 1);
  assert.equal(st.offerPauseChoice, false);
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_02' });
  assert.equal(st.preferences.skips, 2);
  assert.equal(st.offerPauseChoice, true);
  st = recordPracticeAction(st, { type: 'skip' });
  assert.equal(st.preferences.skips, 2);
  assert.equal(st.offerPauseChoice, true);

  // Pause when adaptation ON sets paused=true and clears offerPauseChoice
  const paused = recordPracticeAction(st, { type: 'pause' });
  assert.equal(paused.preferences.paused, true);
  assert.equal(paused.offerPauseChoice, false);

  // Undo restores offerPauseChoice and preferences, clears sessionUndo
  const undonePause = undoLastSessionAction(paused);
  assert.equal(undonePause.preferences.paused, false);
  assert.equal(undonePause.offerPauseChoice, true);
  assert.equal(undonePause.sessionUndo, null);

  // Unknown action type preserves state logically
  const unk = recordPracticeAction(paused, { type: 'noop' });
  assert.equal(unk.preferences.paused, true);

  // Done resets skips & paused, supports 'ready' and default 'repeat', inserts and updates in place, ignores draftText
  const d1 = recordPracticeAction(paused, {
    type: 'done',
    lessonId: 'fr_01',
    rating: 'ready',
    nowIso: '2030-01-01T10:00:00Z',
    draftText: 'SECRET',
  });
  assert.equal(d1.preferences.skips, 0);
  assert.equal(d1.preferences.paused, false);
  assert.equal(d1.preferences.lessonId, 'fr_01');
  assert.deepEqual(d1.practice, [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }]);
  assert.equal(JSON.stringify(d1).includes('SECRET'), false);

  // Update existing lessonId in place with non-'ready' rating -> 'repeat'
  const d1Upd = recordPracticeAction(d1, {
    type: 'done',
    lessonId: 'fr_01',
    rating: 'repeat',
    nowIso: '2030-01-02T10:00:00Z',
  });
  assert.equal(d1Upd.practice.length, 1);
  assert.deepEqual(d1Upd.practice[0], { lessonId: 'fr_01', last: '2030-01-02T10:00:00Z', rating: 'repeat' });

  // Undo preserves deep-cloned practice array
  const undoneUpd = undoLastSessionAction(d1Upd);
  assert.deepEqual(undoneUpd.practice, [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }]);

  // Second distinct lesson appended
  const d2 = recordPracticeAction(d1Upd, {
    type: 'done',
    lessonId: 'fr_02',
    rating: 'ready',
    nowIso: '2030-01-10T10:00:00Z',
  });
  assert.equal(d2.practice.length, 2);

  // Toggle adaptation OFF resets skips & paused while preserving practice rows; toggle ON does NOT reset them
  const withSkips = recordPracticeAction(recordPracticeAction(d2, { type: 'skip' }), { type: 'pause' });
  const stillOn = toggleAdaptation(withSkips, true);
  assert.equal(stillOn.preferences.skips, 1);
  assert.equal(stillOn.preferences.paused, true);
  const turnedOff = toggleAdaptation(withSkips, false);
  assert.equal(turnedOff.preferences.adaptation, false);
  assert.equal(turnedOff.preferences.skips, 0);
  assert.equal(turnedOff.preferences.paused, false);
  assert.equal(turnedOff.offerPauseChoice, false);
  assert.equal(turnedOff.practice.length, 2);

  // checkLongAbsence edge cases
  assert.equal(checkLongAbsence(s0, '2030-02-01T00:00:00Z'), false);
  assert.equal(checkLongAbsence({ practice: null }, '2030-02-01T00:00:00Z'), false);
  assert.equal(checkLongAbsence(d2, 'not-a-date'), false);
  assert.equal(
    checkLongAbsence({ practice: [{ lessonId: 'x', last: 'bad', rating: 'ready' }] }, '2030-02-01T00:00:00Z'),
    false,
  );
  // Multi-lesson: oldest is 2020-01-02 (19d ago), newest is 2030-01-10 (11d ago) -> must use Math.max (false!)
  assert.equal(checkLongAbsence(d2, '2030-01-21T10:00:00Z'), false);
  // 1 second before 14 days after 2030-01-10T10:00:00Z -> false
  assert.equal(checkLongAbsence(d2, '2030-01-24T09:59:59Z'), false);
  // Exact 14 days after 2030-01-10T10:00:00Z -> true
  assert.equal(checkLongAbsence(d2, '2030-01-24T10:00:00Z'), true);

  // Erase resets cleanly
  assert.deepEqual(erasePrivateData(), createPrivateState());
});

test('Practice keeps the last lesson on an anonymous skip and ignores pause without opt-in', () => {
  const state = recordPracticeAction(createPrivateState(), {
    type: 'done',
    lessonId: 'starter',
    nowIso: '2026-01-01T00:00:00Z',
    rating: 'ready',
    draftText: 'discard-me',
  });
  const skipped = recordPracticeAction(state, { type: 'skip' });
  assert.deepEqual(skipped.preferences, state.preferences);
  const paused = recordPracticeAction(skipped, { type: 'pause' });
  assert.deepEqual(paused.preferences, state.preferences);
  const enabled = toggleAdaptation(paused, true);
  assert.equal(recordPracticeAction(enabled, { type: 'unknown' }).preferences.paused, false);
  assert.deepEqual(enabled.practice, state.practice);
  assert.notEqual(enabled.practice[0], state.practice[0]);
  assert.ok(!JSON.stringify(enabled).includes('discard-me'));
  assert.deepEqual(undoLastSessionAction(enabled).practice, state.practice);
});

test('Empty history and invalid practice timestamps cannot trigger absence', () => {
  const now = '2026-02-01T00:00:00Z';
  assert.equal(checkLongAbsence(createPrivateState(), now), false);
  assert.equal(checkLongAbsence({ practice: [{ last: 'invalid' }] }, now), false);
});
