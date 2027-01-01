/**
 * Externalized UI strings for Private French practice and the SLE practice track (GC-SLE 5.6).
 *
 * Scope: dynamic controller/status strings for H9 Private French practice, R07 learned-state /
 * adaptation controls, offer-pause controls, and the SLE track controller are externalized in
 * practice-strings.mjs (English chrome separated from French lesson content in lessons.mjs /
 * sle-practice.mjs rendered with lang="fr"; SLE_FR_STRINGS holds the French option phrase fragment
 * wrapped in lang="fr" when embedded in English UI). Static index.html headings, group aria-labels
 * and label text not wired via syncPracticeChromeLabels, plus app.mjs lessonName/lesson-option/meta
 * templates, remain inline, as do strings in non-practice panels (partial externalization only —
 * full-app externalization NOT_RUN).
 */

/** @param {number} done @param {number} total @param {string} poolNote @param {boolean} adaptationOn @param {boolean} paused */
const formatPracticeSummary = (done, total, poolNote, adaptationOn, paused) =>
  `Completed lessons: ${done}/${total}${poolNote} · Adaptation: ${adaptationOn ? 'ON' : 'OFF'} · Paused: ${paused ? 'Yes' : 'No'}`;

export const PRACTICE_EN_STRINGS = Object.freeze({
  modelAnswerPrefix: 'Model answer: ',
  practiceSummary: formatPracticeSummary,
  finishLessonStatus: /** @param {string} rating @param {string} name @param {string} sessionNote */ (
    rating,
    name,
    sessionNote,
  ) => `Self-rating (${rating}) recorded for ${name}. Draft cleared.${sessionNote}`,
  skipLessonStatus: 'Lesson skipped.',
  pausePromptsStatus: /** @param {string} sessionNote */ (sessionNote) => `Practice prompts paused.${sessionNote}`,
  adaptationStatus: /** @param {boolean} enabled @param {string} sessionNote */ (enabled, sessionNote) =>
    `${enabled ? 'Local adaptation enabled.' : 'Local adaptation disabled and skip counter reset.'}${sessionNote}`,
  undoStatus: 'Reverted last session action.',
  settings: Object.freeze({
    noLearnedRows: 'No completed lessons recorded yet.',
    editButtonText: 'Change rating',
    removeButtonText: 'Remove',
    resetLearnedButton: 'Reset learned preferences only',
    absenceRestartButton: 'Start fresh session (zero debt)',
    learnedEntryEditLabel: /** @param {string} name */ (name) => `Change learned rating for ${name}`,
    learnedEntryRemoveLabel: /** @param {string} name */ (name) => `Remove learned preference for ${name}`,
    statusEdited: 'Learned preference updated (session-only, non-official).',
    statusRemoved: 'Learned preference removed (session-only, non-official).',
    statusReset: 'Learned preferences and adaptation reset — adaptation off by default. Place setting kept.',
    statusAbsenceRestart: 'Fresh session started — zero overdue items and zero debt. History kept.',
  }),
  offerPause: Object.freeze({
    consentLabel: 'Count skipped French offers to offer a pause choice (with my consent, nothing saved)',
    skipOfferButton: 'Skip French offer',
    pauseChoiceIntro:
      'You skipped two French offers (with your consent). Would you like to pause French offers? Optional — nothing is saved.',
    pauseYesButton: 'Pause French offers',
    pauseNoButton: 'Keep French offers',
    resumeOffersButton: 'Resume French offers',
    statusConsentOn: 'Consent on — skipped French offers are counted for this session only; nothing saved.',
    statusConsentOff: 'Consent off — offer-skip counting stopped and pending counts cleared.',
    statusNoConsent: 'Offer not counted (consent is off) — enable consent above to count French offer skips.',
    statusFirstSkip: 'One French offer skipped (with consent, session only) — nothing saved and no rating changed.',
    statusPendingVisit:
      'Two French offers skipped with consent — one optional pause choice will appear at your next voluntary visit to Practice.',
    statusPausedNoCount: 'French offers are paused for this visit — offer skips are not counted while paused.',
    statusPausedDone: 'French offers paused for this visit — you can still practise directly, or resume offers.',
    statusDismissed: 'Pause choice dismissed — French offers continue; nothing was saved.',
    statusResumed: 'French offers resumed — offer skip counter reset (session-only, nothing saved).',
  }),
});

export const SLE_EN_STRINGS = Object.freeze({
  strandLabels: Object.freeze([
    Object.freeze({ id: 'parcours', label: 'Path (foundations → C)' }),
    Object.freeze({ id: 'lecture', label: 'Reading' }),
    Object.freeze({ id: 'ecrit', label: 'Writing' }),
    Object.freeze({ id: 'oral', label: 'Oral' }),
  ]),
  levelLabels: Object.freeze([
    Object.freeze({ id: 'all', label: 'All practice levels' }),
    Object.freeze({ id: 'C', label: 'C target' }),
    Object.freeze({ id: 'B', label: 'B bridge' }),
    Object.freeze({ id: 'A', label: 'A foundation' }),
  ]),
  kindLabels: Object.freeze({
    oral: 'Oral situation (progressive interview)',
    erreur: 'Error identification (writing)',
    lectureCloze: 'Fill in the blank (reading)',
    lectureQuestion: 'Text question (reading)',
    ecritCloze: 'Complete the sentence (writing)',
  }),
  instructions: Object.freeze({
    oral: 'Speak your answer aloud privately — no microphone or recording is used. Then reveal an example answer and self-check against the criteria.',
    erreur: /** @param {string} aucun */ (aucun) =>
      `Segments A, B and C are excerpts from the sentence below, in order. Choose the segment containing an error, or "${aucun}" (no error in any segment).`,
    cloze: 'Choose the best option to complete the sentence. Tap an option, then reveal the model answer.',
    question:
      'Read the text below and choose the best answer to the question. Tap an option, then reveal the model answer.',
  }),
  meta: Object.freeze({
    pausedOffline: 'Session paused · offline',
    emptyItems: '0 items',
    line: /** @param {number} pos @param {number} total @param {string} level @param {string} kindLabel */ (
      pos,
      total,
      level,
      kindLabel,
    ) =>
      `${pos} / ${total} · Practice level ${level}` +
      `${level === 'C' ? ' (SLE C target)' : level === 'B' ? ' (B bridge)' : ' (foundation)'} · ${kindLabel}`,
  }),
  endedInstruction:
    'Session ended — no draft was saved. Press Resume to continue from this point, or choose a filter above.',
  emptyInstruction: 'No items for this filter.',
  verdicts: Object.freeze({
    oralSelfCheck: 'Self-check your spoken answer — no official score is computed.',
    noneChosen: 'No option chosen.',
    correct: 'Correct.',
    incorrect: 'Incorrect.',
  }),
  statuses: Object.freeze({
    strandChanged: 'Skill area changed — progress is session-only and non-official.',
    levelChanged: 'Practice level filter changed — non-official labels.',
    optionSelected: 'Option selected — reveal the model answer to compare.',
    sessionEndedResumeHint: 'Session ended — press Resume to continue.',
    revealed: 'Model answer shown — non-official practice feedback.',
    skippedNeutral: 'Skipped (neutral — no rating, not a miss) — non-official practice.',
    ratingNoted: 'Self-rating noted for this session only (non-official, not saved).',
    doneEnded: 'Session ended (Done) — draft cleared.',
    resumed: 'Session resumed — non-official practice.',
  }),
});

export const SLE_FR_STRINGS = Object.freeze({
  aucunDesChoixOfferts: 'Aucun des choix offerts',
});
