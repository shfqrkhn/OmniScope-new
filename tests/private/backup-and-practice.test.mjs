import assert from 'node:assert/strict';
import test from 'node:test';
import { createAtomicStore } from '../../src/client/storage.mjs';
import { commitStagedRestore, encryptPrivateExport, stageEncryptedRestore } from '../../src/private/crypto-backup.mjs';
import {
  checkLongAbsence,
  createPrivateState,
  erasePrivateData,
  recordPracticeAction,
  toggleAdaptation,
  undoLastSessionAction,
} from '../../src/private/practice.mjs';

test('P6 Web Crypto encrypted export and staged restore round-trip cleanly and leave prior data untouched on wrong passphrase, tampering, or cancellation (R10)', async () => {
  const store = createAtomicStore({
    preferences: { schema: 1, savedAreaId: 'CA_QC_MTL', adaptation: false, paused: false, skips: 0 },
    practice: [{ lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' }],
  });

  const payload = {
    schema: 1,
    spec: 'OS-1.0-rc8',
    exported: '2030-01-02T12:00:00Z',
    preferences: { schema: 1, savedAreaId: 'GB', adaptation: true, paused: false, lessonId: 'fr_02', skips: 1 },
    practice: [
      { lessonId: 'fr_01', last: '2030-01-01T10:00:00Z', rating: 'ready' },
      { lessonId: 'fr_02', last: '2030-01-02T11:00:00Z', rating: 'repeat' },
    ],
  };

  const encrypted = await encryptPrivateExport(payload, 'correct-horse-battery-staple');
  assert.equal(typeof encrypted, 'string');
  const env = JSON.parse(encrypted);
  assert.equal(env.format, 'omniscope-backup-v1');
  assert.equal(env.kdf.iterations >= 600000, true);
  assert.equal(encrypted.includes('CA_QC_MTL'), false);
  assert.equal(encrypted.includes('fr_02'), false);

  // Wrong passphrase fails and leaves existing store untouched
  const wrong = await stageEncryptedRestore(encrypted, 'wrong-passphrase');
  assert.equal(wrong.ok, false);
  assert.equal(store.get().preferences.savedAreaId, 'CA_QC_MTL');

  // Tampered ciphertext fails
  const tampered = JSON.parse(encrypted);
  const ctBuf = Buffer.from(tampered.ciphertext, 'base64url');
  ctBuf[0] ^= 0xff;
  tampered.ciphertext = ctBuf.toString('base64url');
  assert.equal((await stageEncryptedRestore(JSON.stringify(tampered), 'correct-horse-battery-staple')).ok, false);

  // Incompatible format version fails
  const badVer = { ...JSON.parse(encrypted), format: 'omniscope-backup-v99' };
  assert.equal((await stageEncryptedRestore(JSON.stringify(badVer), 'correct-horse-battery-staple')).ok, false);

  // Valid staged restore returns preview without mutating store yet (supports cancel)
  const staged = await stageEncryptedRestore(encrypted, 'correct-horse-battery-staple', {
    validAreaIds: new Set(['W', 'CA', 'CA_QC_MTL', 'GB']),
    validLessonIds: new Set(['fr_01', 'fr_02']),
  });
  assert.equal(staged.ok, true, staged.error);
  assert.equal(staged.preview.practiceCount, 2);
  assert.equal(staged.preview.savedAreaId, 'GB');
  assert.equal(store.get().preferences.savedAreaId, 'CA_QC_MTL'); // Not committed yet!

  // Atomic commit replaces state cleanly
  const committed = commitStagedRestore(store, staged);
  assert.equal(committed.ok, true);
  assert.equal(store.get().preferences.savedAreaId, 'GB');
  assert.equal(store.get().practice.length, 2);

  // Unknown savedAreaId on restore becomes unset with a notice
  const unknownAreaStaged = await stageEncryptedRestore(encrypted, 'correct-horse-battery-staple', {
    validAreaIds: new Set(['W', 'CA']),
    validLessonIds: new Set(['fr_01']),
  });
  assert.equal(unknownAreaStaged.ok, true);
  assert.equal(unknownAreaStaged.payload.preferences.savedAreaId, undefined);
  assert.ok(unknownAreaStaged.notices.length >= 1);
});

test('P5/P6 French practice enforces adaptation off by default, opt-in skip/pause after 2 skips, session-only undo, 14-day zero-debt restart, and no draft retention (R06, R07, R13)', () => {
  let st = createPrivateState();
  assert.equal(st.preferences.adaptation, false);
  assert.equal(st.preferences.skips, 0);

  // Skip while adaptation is OFF does NOT increment skips
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_01', nowIso: '2030-01-01T10:00:00Z' });
  assert.equal(st.preferences.skips, 0);

  // Opt in to adaptation: two skips trigger offerPause=true
  st = toggleAdaptation(st, true);
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_01', nowIso: '2030-01-01T10:05:00Z' });
  assert.equal(st.preferences.skips, 1);
  assert.equal(st.offerPauseChoice, false);
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_01', nowIso: '2030-01-01T10:10:00Z' });
  assert.equal(st.preferences.skips, 2);
  assert.equal(st.offerPauseChoice, true);

  // Done resets skips and records rating without storing draft text
  st = recordPracticeAction(st, {
    type: 'done',
    lessonId: 'fr_01',
    rating: 'ready',
    draftText: 'Never persist this private response',
    nowIso: '2030-01-01T10:15:00Z',
  });
  assert.equal(st.preferences.skips, 0);
  assert.equal(st.practice.length, 1);
  assert.equal(JSON.stringify(st).includes('Never persist'), false);

  // Session-only undo restores single prior state
  const undone = undoLastSessionAction(st);
  assert.equal(undone.preferences.skips, 2);

  // Disabling adaptation erases derived skips/paused without discarding intentional practice history
  st = recordPracticeAction(st, { type: 'skip', lessonId: 'fr_01', nowIso: '2030-01-01T10:20:00Z' });
  const optOut = toggleAdaptation(st, false);
  assert.equal(optOut.preferences.adaptation, false);
  assert.equal(optOut.preferences.skips, 0);
  assert.equal(optOut.preferences.paused, false);
  assert.equal(optOut.practice.length, 1);

  // 14-day absence triggers single zero-debt restart flag
  assert.equal(checkLongAbsence(optOut, '2030-01-10T10:15:00Z'), false);
  assert.equal(checkLongAbsence(optOut, '2030-01-15T10:15:00Z'), true);

  // Erase clears everything
  const erased = erasePrivateData();
  assert.equal(erased.practice.length, 0);
  assert.equal(erased.preferences.adaptation, false);
});

test('restore fields that must be text reject numbers and arrays', async () => {
  const stamp = '2030-01-01T10:00:00Z';
  const base = {
    schema: 1,
    spec: 'OS-1.0-rc8',
    exported: stamp,
    preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
    practice: [],
  };
  const row = { lessonId: 'fr_01', last: stamp, rating: 'ready' };
  const bad = [
    { ...base, preferences: { ...base.preferences, savedAreaId: 123 } },
    { ...base, preferences: { ...base.preferences, lessonId: ['fr_01'] } },
    { ...base, practice: [{ ...row, lessonId: 7 }] },
    { ...base, practice: [{ ...row, last: [stamp] }] },
  ];
  for (const payload of bad) {
    await assert.rejects(encryptPrivateExport(payload, 'correct-horse-battery-staple'), JSON.stringify(payload));
  }
});
