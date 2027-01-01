/**
 * P5/P6 Offline Private Workspace Controller (OS-1.0-rc8).
 * Locks down all outbound network primitives immediately on boot before running UI logic.
 * Zero network calls, zero draft persistence, staged encrypted backup/restore.
 */
import { lockDownPrivateNetwork } from './runtime-lockdown.mjs';

lockDownPrivateNetwork(globalThis);

import { parseSeriesCsv, scaleSeries, summarizeSeries } from '/domain/chart-series.mjs';
import { createCodeGame, submitGuess } from '/domain/code-break.mjs';
import { answerStudyCheck, startStudy } from '/domain/concept-checks.mjs';
import { pairwiseSchedule, rankOptions } from '/domain/decision-rank.mjs';
import { addStroke, createCanvas, simplifyStroke } from '/domain/drawing.mjs';
import { answerInterval, intervalQuestion } from '/domain/ear-drills.mjs';
import { gradeQuiz, prepareQuiz } from '/domain/exam-quiz.mjs';
import { createLightsOut, isSolved, pressLight } from '/domain/lights-out.mjs';
import { sentenceChunks, tokenizePassage, wordChoiceGame } from '/domain/read-aloud.mjs';
import { dueAt, isDueAt, nextReview, validateReviewState } from '/domain/review-schedule.mjs';
import { codecTransform } from '/domain/text-codec.mjs';
import { convertText } from '/domain/text-convert.mjs';
import { buildBracket, recordResult } from '/domain/tournament.mjs';
import { convertUnit } from '/domain/unit-convert.mjs';
import { commitStagedRestore, encryptPrivateExport, stageEncryptedRestore } from '/lib/crypto-backup.mjs';
import { BUNDLED_LESSONS } from '/lib/lessons.mjs';
import {
  checkLongAbsence,
  createFrenchOfferState,
  createPrivateState,
  erasePrivateData,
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
} from '/lib/practice.mjs';
import { PRACTICE_EN_STRINGS, SLE_EN_STRINGS, SLE_FR_STRINGS } from '/lib/practice-strings.mjs';
import {
  createSleSession,
  reduceSleSession,
  SLE_TRACK_STRANDS,
  sleInstructionFor,
  sleTrackDeck,
  sleTrackEvaluate,
  sleTrackKindLabel,
} from '/lib/sle-practice.mjs';
import { createAtomicStore } from '/lib/storage.mjs';
import { CLOCK_MODE, FIXTURE_CLOCK_ISO, PINNED_KEYS } from '/pinned-key.mjs';
import { parseStrictJson } from '/schema3/jcs.mjs';
import { inspectProvenanceWeb } from '/schema3/provenance-web.mjs';
import {
  checkSnapshotChain,
  crossGenApplies,
  projectSnapshot,
  sha256HexWeb,
  validateSnapshotWeb,
  verifyAuthorityWebCrypto,
  verifyCrossGenChains,
} from '/schema3/web-verify.mjs';

const STORAGE_KEY = 'omniscope_private_v1';
const IMPORT_FLOOR_KEY = 'omniscope_private_import_floor_v1';
// Raw pair of the last accepted snapshot (qqz A-L1), hash-bound to the floor
// checkpoint so the next import can enforce cross-generation continuity.
// Public data only; kept separate from the 4096-byte-capped floor record.
const IMPORT_PRIOR_KEY = 'omniscope_private_import_prior_v1';
// Off until the P5 real-device audit passes: nothing private is written and export is disabled.
// Records saved earlier are still read, and Erase removes them. The import floor (public epoch and
// time, no personal data) is still written because it rejects replayed snapshots.
const PERSIST_PRIVATE = false;
const MAX_PANEL_JSON_CHARS = 262144;
const sessionNote = PERSIST_PRIVATE ? '' : ' This lasts until you close this page; it is not saved.';

let lessons = [...BUNDLED_LESSONS];
let importedManifest = null;
let importedBundle = null;
let importedClockIso = null;
let provenanceToken = 0;
let rankPairs = [];
let rankComparisons = [];
let rankOptionsList = [];
let rankIndex = 0;
let quizItems = [];
let quizChoices = [];
let quizIndex = 0;
let studyUnits = [];
let studySession = null;
let reviewEntries = [];
let readGameAnswer = null;
let earQuestion = null;
let earSeed = 100;
let earAudioCtx = null;
let bracketState = null;
let lightsBoard = null;
let lightsSize = 3;
let lightsMoves = 0;
let lightsSeed = 100;
let drawState = createCanvas(640, 360);
let drawCurrent = null;
let drawPointerId = null;
let codeState = null;
let codeSeed = 100;
let importedAuthorityRaw = null;
let importedManifestRaw = null;
let importedBundleRaw = null;
let stagedRestore = null;
let restoreVersion = 0;
function invalidateRestore() {
  restoreVersion++;
  stagedRestore = null;
  els.restorePreview.hidden = true;
  els.restorePreviewText.textContent = '';
  els.restoreNotices.textContent = '';
}

/**
 * Bounded file-byte reader for file uploads. WebKit's file-upload backing bridge can intermittently
 * reject one read method (text / arrayBuffer / FileReader) on a valid File; methods fail independently,
 * so a short fallback chain recovers the exact same bytes without weakening downstream validation.
 * Fails closed (throws last error) after 3 attempts per method; crypto/schema checks verify bytes after.
 * @param {File} file
 * @returns {Promise<string>}
 */
async function readFileTextResilient(file) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await file.text();
    } catch (e) {
      lastErr = e;
    }
    try {
      const buf = await file.arrayBuffer();
      return new TextDecoder('utf-8').decode(buf);
    } catch (e) {
      lastErr = e;
    }
    try {
      return await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
        r.onerror = () => reject(r.error || new Error('FileReader failed'));
        r.readAsText(file);
      });
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Backup file could not be read');
}

const UTC_SEC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const isUtcSecStr = (v) => {
  if (typeof v !== 'string' || !UTC_SEC_RE.test(v)) return false;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === v;
};

function loadImportFloor() {
  const fresh = { localEpochFloor: 0, lastAuthorityIssued: null, checkpoint: null, suspension: null, corrupt: false };
  try {
    const raw = globalThis.localStorage?.getItem(IMPORT_FLOOR_KEY);
    if (!raw) return fresh;
    const parsed = parseStrictJson(raw, 4096);
    // qqz V3: a present-but-corrupt floor must fail closed at import time.
    // Absent optional fields stay tolerated (legacy shapes); present fields
    // with invalid values mark the record corrupt instead of being silently
    // clamped to weaker replay/continuity checks.
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      return { ...fresh, corrupt: true };
    }
    const v = parsed.value;
    const floor = {
      localEpochFloor: Number.isInteger(v.localEpochFloor) && v.localEpochFloor >= 0 ? v.localEpochFloor : 0,
      lastAuthorityIssued: isUtcSecStr(v.lastAuthorityIssued) ? v.lastAuthorityIssued : null,
      checkpoint: null,
      suspension: null,
      corrupt: false,
    };
    if ('localEpochFloor' in v && !(Number.isInteger(v.localEpochFloor) && v.localEpochFloor >= 0)) {
      floor.corrupt = true;
    }
    if ('lastAuthorityIssued' in v && v.lastAuthorityIssued !== null && !isUtcSecStr(v.lastAuthorityIssued)) {
      floor.corrupt = true;
    }
    const cp = v.checkpoint;
    const cpValid =
      cp &&
      typeof cp === 'object' &&
      !Array.isArray(cp) &&
      typeof cp.generation === 'string' &&
      /^[0-9a-f]{32}$/.test(cp.generation) &&
      typeof cp.manifestSha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(cp.manifestSha256) &&
      isUtcSecStr(cp.issued);
    if (cpValid) {
      floor.checkpoint = { generation: cp.generation, manifestSha256: cp.manifestSha256, issued: cp.issued };
      if (Number.isInteger(cp.epoch) && cp.epoch >= 0) floor.checkpoint.epoch = cp.epoch;
      else if ('epoch' in cp) floor.corrupt = true;
    } else if ('checkpoint' in v && v.checkpoint !== null) {
      floor.corrupt = true;
    }
    // Legacy checkpoints may lack epoch: undefined stays undefined here (the
    // chain checker treats it as same-epoch); save paths stamp the pre-bump
    // floor epoch so a later inference can never inflate it (pass-2r).
    const s = v.suspension;
    if (
      s &&
      typeof s === 'object' &&
      !Array.isArray(s) &&
      isUtcSecStr(s.suspendedAt) &&
      Number.isInteger(s.suspendedEpoch) &&
      s.suspendedEpoch >= 0 &&
      typeof s.suspendedAtEpochBoundary === 'boolean'
    ) {
      floor.suspension = {
        suspendedAt: s.suspendedAt,
        suspendedEpoch: s.suspendedEpoch,
        suspendedAtEpochBoundary: s.suspendedAtEpochBoundary,
      };
    } else if ('suspension' in v && v.suspension !== null) {
      floor.corrupt = true;
    }
    return floor;
  } catch {
    return { ...fresh, corrupt: true };
  }
}

function saveImportFloor(floor) {
  try {
    globalThis.localStorage?.setItem(IMPORT_FLOOR_KEY, JSON.stringify(floor));
    return true;
  } catch {
    return false;
  }
}

function loadImportPrior() {
  try {
    const raw = globalThis.localStorage?.getItem(IMPORT_PRIOR_KEY);
    if (!raw) return null;
    // Cap must cover the worst-case re-escaped stored pair: accepted inputs
    // reach 64 KB manifest + 512 KB bundle, and wrapping re-escapes quotes
    // (qqz P2-5 probed 1,152,033 stored bytes at the extremes).
    const parsed = parseStrictJson(raw, 4_194_304);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      return { corrupt: true };
    }
    const { manifestRaw, bundleRaw } = parsed.value;
    if (typeof manifestRaw !== 'string' || typeof bundleRaw !== 'string') return { corrupt: true };
    return { manifestRaw, bundleRaw };
  } catch {
    return { corrupt: true };
  }
}

function saveImportPrior(manifestRaw, bundleRaw) {
  try {
    globalThis.localStorage?.setItem(IMPORT_PRIOR_KEY, JSON.stringify({ manifestRaw, bundleRaw }));
    return true;
  } catch {
    return false;
  }
}

function loadInitialPersisted() {
  const fresh = createPrivateState();
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const parsed = parseStrictJson(raw, 131_072);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return fresh;
    return sanitizeStoredPrivateState(parsed.value);
  } catch {
    return fresh;
  }
}

let state = loadInitialPersisted();
let frenchOfferState = createFrenchOfferState();
let longAbsenceAcknowledged = false;
let activeTab = 'practice';
const atomicStore = createAtomicStore({
  preferences: state.preferences,
  practice: state.practice,
});

function syncLatestFromStorage() {
  if (!PERSIST_PRIVATE) return; // stored records are older than this session's changes
  const latest = loadInitialPersisted();
  const prevUndo = state.sessionUndo;
  const prevOffer = state.offerPauseChoice;
  state = {
    preferences: latest.preferences,
    practice: latest.practice,
    offerPauseChoice: prevOffer,
    sessionUndo: prevUndo,
  };
  atomicStore.replaceAtomic({ preferences: state.preferences, practice: state.practice });
}

function persistState() {
  const prevPersisted = atomicStore.get();
  const committed = atomicStore.replaceAtomic({
    preferences: state.preferences,
    practice: state.practice,
  });
  if (!committed.ok) {
    state = { ...state, preferences: prevPersisted.preferences, practice: prevPersisted.practice };
    setStatus(committed.error, true);
    return false;
  }
  if (!PERSIST_PRIVATE) return true;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(atomicStore.get()));
  } catch {
    atomicStore.replaceAtomic(prevPersisted);
    state = { ...state, preferences: prevPersisted.preferences, practice: prevPersisted.practice };
    setStatus('Browser storage quota exceeded; change was NOT saved.', true);
    return false;
  }
  return true;
}

const els = {
  status: document.getElementById('status-live'),
  absenceBanner: document.getElementById('absence-banner'),
  pauseBanner: document.getElementById('pause-banner'),
  undoBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-undo')),
  skipBtn: document.getElementById('btn-skip'),
  levelFilter: /** @type {HTMLSelectElement} */ (document.getElementById('level-filter')),
  lessonSelect: /** @type {HTMLSelectElement} */ (document.getElementById('lesson-select')),
  lessonPrompt: document.getElementById('lesson-prompt'),
  lessonMeta: document.getElementById('lesson-meta'),
  draftInput: /** @type {HTMLTextAreaElement} */ (document.getElementById('draft-input')),
  modelBox: document.getElementById('model-box'),
  chkAdaptation: /** @type {HTMLInputElement} */ (document.getElementById('chk-adaptation')),
  practiceSummary: document.getElementById('practice-summary'),
  practiceHistory: document.getElementById('practice-history'),
  resetLearnedBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-reset-learned')),
  absenceRestartBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-absence-restart')),
  chkOfferSkipConsent: /** @type {HTMLInputElement} */ (document.getElementById('chk-offer-skip-consent')),
  skipFrenchOfferBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-skip-french-offer')),
  resumeFrenchOffersBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-french-offers-resume')),
  frenchOfferPauseBanner: document.getElementById('french-offer-pause-banner'),
  btnFrenchOfferPauseYes: /** @type {HTMLButtonElement} */ (document.getElementById('btn-french-offer-pause-yes')),
  btnFrenchOfferPauseNo: /** @type {HTMLButtonElement} */ (document.getElementById('btn-french-offer-pause-no')),
  frenchOfferStatus: document.getElementById('french-offer-status'),
  offerSkipConsentLabel: document.getElementById('offer-skip-consent-label'),
  frenchOfferPauseIntro: document.getElementById('french-offer-pause-intro'),
  savedAreaSelect: /** @type {HTMLSelectElement} */ (document.getElementById('saved-area-select')),
  savedAreaStatus: document.getElementById('saved-area-status'),
  snapshotFile: /** @type {HTMLInputElement} */ (document.getElementById('snapshot-file')),
  snapshotStatus: document.getElementById('snapshot-status'),
  btnInspectProvenance: /** @type {HTMLButtonElement} */ (document.getElementById('btn-inspect-provenance')),
  provenanceSummary: document.getElementById('provenance-summary'),
  provenanceResults: document.getElementById('provenance-results'),
  rankOptions: /** @type {HTMLTextAreaElement} */ (document.getElementById('rank-options')),
  quizBank: /** @type {HTMLTextAreaElement} */ (document.getElementById('quiz-bank')),
  quizSeed: /** @type {HTMLInputElement} */ (document.getElementById('quiz-seed')),
  btnQuizStart: /** @type {HTMLButtonElement} */ (document.getElementById('btn-quiz-start')),
  quizProgress: document.getElementById('quiz-progress'),
  quizPrompt: document.getElementById('quiz-prompt'),
  quizOptions: document.getElementById('quiz-options'),
  quizSummary: document.getElementById('quiz-summary'),
  quizResults: document.getElementById('quiz-results'),
  studyUnits: /** @type {HTMLTextAreaElement} */ (document.getElementById('study-units')),
  btnStudyStart: /** @type {HTMLButtonElement} */ (document.getElementById('btn-study-start')),
  studyProgress: document.getElementById('study-progress'),
  studyConcept: document.getElementById('study-concept'),
  studyPrompt: document.getElementById('study-prompt'),
  studyOptions: document.getElementById('study-options'),
  studySummary: document.getElementById('study-summary'),
  studyResults: document.getElementById('study-results'),
  reviewItems: /** @type {HTMLTextAreaElement} */ (document.getElementById('review-items')),
  btnReviewDue: /** @type {HTMLButtonElement} */ (document.getElementById('btn-review-due')),
  reviewSummary: document.getElementById('review-summary'),
  reviewList: document.getElementById('review-list'),
  readPassage: /** @type {HTMLTextAreaElement} */ (document.getElementById('read-passage')),
  btnReadSplit: /** @type {HTMLButtonElement} */ (document.getElementById('btn-read-split')),
  readSummary: document.getElementById('read-summary'),
  readLarge: document.getElementById('read-large'),
  readChunks: document.getElementById('read-chunks'),
  readGamePrompt: document.getElementById('read-game-prompt'),
  readGameOptions: document.getElementById('read-game-options'),
  readGameSummary: document.getElementById('read-game-summary'),
  convertInput: /** @type {HTMLTextAreaElement} */ (document.getElementById('convert-input')),
  convertOp: /** @type {HTMLSelectElement} */ (document.getElementById('convert-op')),
  btnConvert: /** @type {HTMLButtonElement} */ (document.getElementById('btn-convert')),
  convertSummary: document.getElementById('convert-summary'),
  convertOutput: /** @type {HTMLTextAreaElement} */ (document.getElementById('convert-output')),
  chartInput: /** @type {HTMLTextAreaElement} */ (document.getElementById('chart-input')),
  btnChart: /** @type {HTMLButtonElement} */ (document.getElementById('btn-chart')),
  chartSummary: document.getElementById('chart-summary'),
  chartOutput: document.getElementById('chart-output'),
  unitValue: /** @type {HTMLInputElement} */ (document.getElementById('unit-value')),
  unitFrom: /** @type {HTMLSelectElement} */ (document.getElementById('unit-from')),
  unitTo: /** @type {HTMLSelectElement} */ (document.getElementById('unit-to')),
  btnUnitConvert: /** @type {HTMLButtonElement} */ (document.getElementById('btn-unit-convert')),
  unitSummary: document.getElementById('unit-summary'),
  unitOutput: /** @type {HTMLInputElement} */ (document.getElementById('unit-output')),
  codecInput: /** @type {HTMLTextAreaElement} */ (document.getElementById('codec-input')),
  codecOp: /** @type {HTMLSelectElement} */ (document.getElementById('codec-op')),
  btnCodec: /** @type {HTMLButtonElement} */ (document.getElementById('btn-codec')),
  codecSummary: document.getElementById('codec-summary'),
  codecOutput: /** @type {HTMLTextAreaElement} */ (document.getElementById('codec-output')),
  earPrompt: document.getElementById('ear-prompt'),
  earOptions: document.getElementById('ear-options'),
  btnEarNew: /** @type {HTMLButtonElement} */ (document.getElementById('btn-ear-new')),
  btnEarPlay: /** @type {HTMLButtonElement} */ (document.getElementById('btn-ear-play')),
  earSummary: document.getElementById('ear-summary'),
  bracketEntrants: /** @type {HTMLTextAreaElement} */ (document.getElementById('bracket-entrants')),
  btnBracketBuild: /** @type {HTMLButtonElement} */ (document.getElementById('btn-bracket-build')),
  bracketSummary: document.getElementById('bracket-summary'),
  bracketChampion: document.getElementById('bracket-champion'),
  bracketMatches: document.getElementById('bracket-matches'),
  btnLightsNew: /** @type {HTMLButtonElement} */ (document.getElementById('btn-lights-new')),
  lightsSummary: document.getElementById('lights-summary'),
  lightsBoard: document.getElementById('lights-board'),
  drawCanvas: /** @type {HTMLCanvasElement} */ (document.getElementById('draw-canvas')),
  btnDrawClear: /** @type {HTMLButtonElement} */ (document.getElementById('btn-draw-clear')),
  btnDrawSimplify: /** @type {HTMLButtonElement} */ (document.getElementById('btn-draw-simplify')),
  drawSummary: document.getElementById('draw-summary'),
  btnCodeNew: /** @type {HTMLButtonElement} */ (document.getElementById('btn-code-new')),
  codeSummary: document.getElementById('code-summary'),
  codeGuess0: /** @type {HTMLSelectElement} */ (document.getElementById('code-guess-0')),
  codeGuess1: /** @type {HTMLSelectElement} */ (document.getElementById('code-guess-1')),
  codeGuess2: /** @type {HTMLSelectElement} */ (document.getElementById('code-guess-2')),
  codeGuess3: /** @type {HTMLSelectElement} */ (document.getElementById('code-guess-3')),
  btnCodeSubmit: /** @type {HTMLButtonElement} */ (document.getElementById('btn-code-submit')),
  codeFeedback: document.getElementById('code-feedback'),
  btnRankStart: /** @type {HTMLButtonElement} */ (document.getElementById('btn-rank-start')),
  btnRankA: /** @type {HTMLButtonElement} */ (document.getElementById('btn-rank-a')),
  btnRankB: /** @type {HTMLButtonElement} */ (document.getElementById('btn-rank-b')),
  rankPair: document.getElementById('rank-pair'),
  rankProgress: document.getElementById('rank-progress'),
  rankSummary: document.getElementById('rank-summary'),
  rankResults: document.getElementById('rank-results'),
  privatePlaceList: document.getElementById('private-place-list'),
  privatePlaceContext: document.getElementById('private-place-context'),
  passphrase: /** @type {HTMLInputElement} */ (document.getElementById('backup-passphrase')),
  restoreFile: /** @type {HTMLInputElement} */ (document.getElementById('restore-file')),
  restorePreview: document.getElementById('restore-preview'),
  restorePreviewText: document.getElementById('restore-preview-text'),
  restoreNotices: document.getElementById('restore-notices'),
};

function setStatus(message, warn = false) {
  els.status.className = warn ? 'banner banner--warn' : 'banner';
  els.status.textContent = message;
}

function nowUtcSec() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function textEl(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function renderLessons() {
  const filter = els.levelFilter?.value || 'all';
  const visible = filter === 'all' ? lessons : lessons.filter((l) => l.level === filter);
  const pool = visible.length > 0 ? visible : lessons;
  const currentId = els.lessonSelect.value || state.preferences.lessonId || pool[0].id;
  els.lessonSelect.replaceChildren(
    ...pool.map((l) => {
      const opt = document.createElement('option');
      opt.value = l.id;
      const excerpt = l.prompt.length > 44 ? `${l.prompt.slice(0, 44).trimEnd()}…` : l.prompt;
      opt.textContent = `${lessonName(l.id)} (${l.level}) — ${excerpt}`;
      if (l.id === currentId) opt.selected = true;
      return opt;
    }),
  );
  const active = pool.find((l) => l.id === els.lessonSelect.value) || pool[0];
  els.lessonPrompt.textContent = active.prompt;
  els.lessonMeta.textContent = `Level: ${active.level} · ${active.credit}`;
  els.modelBox.textContent = PRACTICE_EN_STRINGS.modelAnswerPrefix + active.model;
  els.modelBox.hidden = true;
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
const when = (iso) => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? DATE_FORMAT.format(new Date(ms)) : String(iso ?? '');
};

function lessonName(id) {
  const at = lessons.findIndex((l) => l.id === id);
  return at < 0 ? 'Earlier lesson' : `Lesson ${at + 1}`;
}

const areaName = (id) =>
  [...els.savedAreaSelect.options].find((o) => o.value === id)?.textContent ?? 'an area not in this list';

function renderPracticeHistory() {
  if (!els.practiceHistory) return;
  if (!state.practice.length) {
    els.practiceHistory.replaceChildren(textEl('p', PRACTICE_EN_STRINGS.settings.noLearnedRows, 'meta'));
    return;
  }
  const ul = document.createElement('ul');
  ul.setAttribute('role', 'list');
  for (const row of [...state.practice].reverse()) {
    const li = document.createElement('li');
    li.className = 'meta';
    const rowInner = document.createElement('div');
    rowInner.className = 'practice-history-row';
    const name = lessonName(row.lessonId);
    rowInner.appendChild(textEl('span', `${name} — ${row.rating} (${when(row.last)})`, 'practice-history-label'));

    const actions = document.createElement('span');
    actions.className = 'practice-history-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.dataset.practiceEdit = row.lessonId;
    editBtn.setAttribute('aria-label', PRACTICE_EN_STRINGS.settings.learnedEntryEditLabel(`${name} (${row.lessonId})`));
    editBtn.textContent = PRACTICE_EN_STRINGS.settings.editButtonText;
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.dataset.practiceRemove = row.lessonId;
    removeBtn.setAttribute(
      'aria-label',
      PRACTICE_EN_STRINGS.settings.learnedEntryRemoveLabel(`${name} (${row.lessonId})`),
    );
    removeBtn.textContent = PRACTICE_EN_STRINGS.settings.removeButtonText;
    actions.replaceChildren(editBtn, removeBtn);
    rowInner.appendChild(actions);
    li.appendChild(rowInner);
    ul.appendChild(li);
  }
  els.practiceHistory.replaceChildren(ul);
}

function renderFrenchOfferUi() {
  els.chkOfferSkipConsent.checked = Boolean(frenchOfferState.consent);
  els.frenchOfferPauseBanner.hidden = !frenchOfferState.pauseChoiceVisible;
  els.resumeFrenchOffersBtn.hidden = !frenchOfferState.offersPaused;
}

function renderPrivatePlace() {
  els.privatePlaceContext.replaceChildren();
  const saved = state.preferences.savedAreaId || '';
  els.savedAreaSelect.value = saved;
  els.savedAreaStatus.textContent = saved ? `Selected: ${areaName(saved)} (never transmitted)` : 'No saved Place set.';

  if (!importedBundle || !importedManifest) {
    els.privatePlaceList.replaceChildren(textEl('p', 'No verified public snapshot imported in this session.', 'meta'));
    return;
  }
  if (!saved) {
    els.privatePlaceList.replaceChildren(
      textEl('p', 'Select a Saved Place above to filter the imported snapshot locally.', 'meta'),
    );
    return;
  }
  const evalClock =
    importedClockIso || (CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO ? FIXTURE_CLOCK_ISO : nowUtcSec());
  const proj = projectSnapshot(importedManifest, importedBundle, evalClock, saved);
  if (!proj.ok || proj.unknownTime) {
    els.privatePlaceList.replaceChildren(textEl('p', 'Imported snapshot cannot be projected at current time.', 'meta'));
    return;
  }
  const bestByEvent = new Map();
  for (const r of importedBundle.reports) {
    const cur = bestByEvent.get(r.eventId);
    if (!cur || r.revision > cur.revision || (r.revision === cur.revision && r.impact > cur.impact)) {
      bestByEvent.set(r.eventId, r);
    }
  }
  const card = (r) => {
    const art = document.createElement('article');
    art.className = 'card';
    const source = importedManifest.sources.find((s) => s.id === r.sourceId)?.label ?? 'Unlisted source';
    art.appendChild(textEl('h3', r.title));
    art.appendChild(textEl('p', `Published: ${when(r.published)} · Source: ${source}`, 'meta'));
    art.appendChild(textEl('p', r.summary));
    return art;
  };
  const matched = proj.place.map((evId) => bestByEvent.get(evId)).filter(Boolean);
  els.privatePlaceList.replaceChildren(
    ...(matched.length
      ? matched.map(card)
      : [textEl('p', 'No confirmed observations match your Saved Place in this verified snapshot.', 'meta')]),
  );
  const wider = proj.context.map((evId) => bestByEvent.get(evId)).filter(Boolean);
  els.privatePlaceContext.replaceChildren(
    ...(wider.length
      ? [
          textEl('h3', 'Notices for a wider area'),
          textEl('p', 'Issued for a region that contains this place. They may not affect it.', 'meta'),
          ...wider.map(card),
        ]
      : []),
  );
}

function renderAll() {
  els.undoBtn.disabled = !state.sessionUndo;
  els.chkAdaptation.checked = Boolean(state.preferences.adaptation);
  els.pauseBanner.hidden = !state.offerPauseChoice;
  els.absenceBanner.hidden = longAbsenceAcknowledged || !checkLongAbsence(state, nowUtcSec());
  const comp = practiceCompletionInPool(state.practice, lessons);
  const poolNote = comp.done === comp.totalRecords ? '' : ' (in current lesson set)';
  els.practiceSummary.textContent = PRACTICE_EN_STRINGS.practiceSummary(
    comp.done,
    comp.total,
    poolNote,
    state.preferences.adaptation,
    state.preferences.paused,
  );
  renderFrenchOfferUi();
  renderLessons();
  renderPracticeHistory();
  renderPrivatePlace();
}

els.levelFilter?.addEventListener('change', () => {
  els.draftInput.value = '';
  renderLessons();
});

els.skipBtn.addEventListener('click', () => {
  document.getElementById('main-content').focus();
});

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-tab') || 'practice';
    const applyTab = () => {
      const previousTab = activeTab;
      document.querySelectorAll('[data-tab]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      document.getElementById('view-practice').hidden = tab !== 'practice';
      document.getElementById('view-place').hidden = tab !== 'place';
      document.getElementById('view-backup').hidden = tab !== 'backup';
      const heading = document.querySelector(`#view-${tab} h2`);
      const bottomNav = document.querySelector('.bottom-nav');
      const visibleBottom = bottomNav?.getBoundingClientRect().top ?? window.innerHeight;
      const headingBounds = heading?.getBoundingClientRect();
      if (headingBounds && (headingBounds.top < 0 || headingBounds.bottom > visibleBottom)) {
        heading.scrollIntoView({ block: 'start' });
      }
      activeTab = tab;
      if (tab === 'practice' && previousTab !== 'practice') {
        const choiceWasVisible = frenchOfferState.pauseChoiceVisible;
        frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'visit' });
        renderFrenchOfferUi();
        if (!choiceWasVisible && frenchOfferState.pauseChoiceVisible) {
          els.btnFrenchOfferPauseYes.focus({ preventScroll: true });
        }
      }
    };
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && document.startViewTransition) document.startViewTransition(applyTab);
    else applyTab();
  });
});

els.lessonSelect.addEventListener('change', () => {
  els.draftInput.value = '';
  renderLessons();
});

document.getElementById('btn-reveal').addEventListener('click', () => {
  els.modelBox.hidden = false;
});

function finishLesson(rating) {
  const lessonId = els.lessonSelect.value;
  // Draft text is deliberately discarded and never passed to persistence.
  els.draftInput.value = '';
  syncLatestFromStorage();
  state = recordPracticeAction(state, { type: 'done', lessonId, rating, nowIso: nowUtcSec() });
  if (persistState()) {
    setStatus(PRACTICE_EN_STRINGS.finishLessonStatus(rating, lessonName(lessonId), sessionNote));
  }
  renderAll();
}

document.getElementById('btn-rate-repeat').addEventListener('click', () => finishLesson('repeat'));
document.getElementById('btn-rate-ready').addEventListener('click', () => finishLesson('ready'));

document.getElementById('btn-skip-lesson').addEventListener('click', () => {
  els.draftInput.value = '';
  syncLatestFromStorage();
  state = recordPracticeAction(state, { type: 'skip', lessonId: els.lessonSelect.value });
  if (persistState()) {
    setStatus(PRACTICE_EN_STRINGS.skipLessonStatus);
  }
  renderAll();
});

document.getElementById('btn-pause-yes').addEventListener('click', () => {
  syncLatestFromStorage();
  state = recordPracticeAction(state, { type: 'pause' });
  if (persistState()) {
    setStatus(PRACTICE_EN_STRINGS.pausePromptsStatus(sessionNote));
  }
  renderAll();
});

document.getElementById('btn-pause-no').addEventListener('click', () => {
  syncLatestFromStorage();
  state.offerPauseChoice = false;
  renderAll();
});

els.chkAdaptation.addEventListener('change', () => {
  const enabled = els.chkAdaptation.checked;
  syncLatestFromStorage();
  state = toggleAdaptation(state, enabled);
  if (persistState()) {
    setStatus(PRACTICE_EN_STRINGS.adaptationStatus(enabled, sessionNote));
  }
  renderAll();
});

els.practiceHistory.addEventListener('click', (e) => {
  const btn = e.target instanceof Element ? e.target.closest('button') : null;
  if (!btn) return;
  const editId = btn.getAttribute('data-practice-edit');
  const removeId = btn.getAttribute('data-practice-remove');
  if (editId) {
    const cur = state.practice.find((r) => r.lessonId === editId);
    if (!cur) return;
    const nextRating = cur.rating === 'ready' ? 'repeat' : 'ready';
    syncLatestFromStorage();
    state = updatePracticeRating(state, editId, nextRating);
    persistState();
    renderAll();
    setStatus(`${PRACTICE_EN_STRINGS.settings.statusEdited}${sessionNote}`);
    focusSleEl(`#practice-history button[data-practice-edit="${editId}"]`);
  } else if (removeId) {
    syncLatestFromStorage();
    state = removePracticeEntry(state, removeId);
    persistState();
    renderAll();
    setStatus(`${PRACTICE_EN_STRINGS.settings.statusRemoved}${sessionNote}`);
    // Row was removed; focus the first remaining row control, or reset-learned when list is now empty:
    const nextBtn = document.querySelector('#practice-history button[data-practice-edit]');
    const target = nextBtn instanceof HTMLElement ? nextBtn : els.resetLearnedBtn;
    target.focus({ preventScroll: true });
  }
});

els.resetLearnedBtn.addEventListener('click', () => {
  syncLatestFromStorage();
  state = resetLearnedPreferences(state);
  persistState();
  renderAll();
  setStatus(`${PRACTICE_EN_STRINGS.settings.statusReset}${sessionNote}`);
  els.resetLearnedBtn.focus({ preventScroll: true });
});

els.absenceRestartBtn.addEventListener('click', () => {
  syncLatestFromStorage();
  state = longAbsenceRestart(state);
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'stop' });
  longAbsenceAcknowledged = true;
  els.draftInput.value = '';
  persistState();
  renderAll();
  setStatus(`${PRACTICE_EN_STRINGS.settings.statusAbsenceRestart}${sessionNote}`);
  els.lessonSelect.focus({ preventScroll: true });
});

els.chkOfferSkipConsent.addEventListener('change', () => {
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, {
    type: 'consent',
    granted: els.chkOfferSkipConsent.checked,
  });
  renderFrenchOfferUi();
  els.frenchOfferStatus.textContent = frenchOfferState.consent
    ? PRACTICE_EN_STRINGS.offerPause.statusConsentOn
    : PRACTICE_EN_STRINGS.offerPause.statusConsentOff;
});

els.skipFrenchOfferBtn.addEventListener('click', () => {
  const wasConsent = frenchOfferState.consent;
  const wasPaused = frenchOfferState.offersPaused;
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'skip-offer', activity: 'french' });
  renderFrenchOfferUi();
  const msg = !wasConsent
    ? PRACTICE_EN_STRINGS.offerPause.statusNoConsent
    : wasPaused
      ? PRACTICE_EN_STRINGS.offerPause.statusPausedNoCount
      : frenchOfferState.pendingPauseAtNextVisit
        ? PRACTICE_EN_STRINGS.offerPause.statusPendingVisit
        : PRACTICE_EN_STRINGS.offerPause.statusFirstSkip;
  els.frenchOfferStatus.textContent = msg;
  els.skipFrenchOfferBtn.focus({ preventScroll: true });
});

els.btnFrenchOfferPauseYes.addEventListener('click', () => {
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'offer-pause-choice', pause: true });
  renderFrenchOfferUi();
  els.frenchOfferStatus.textContent = PRACTICE_EN_STRINGS.offerPause.statusPausedDone;
  els.resumeFrenchOffersBtn.focus({ preventScroll: true });
});

els.btnFrenchOfferPauseNo.addEventListener('click', () => {
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'offer-pause-choice', pause: false });
  renderFrenchOfferUi();
  els.frenchOfferStatus.textContent = PRACTICE_EN_STRINGS.offerPause.statusDismissed;
  els.skipFrenchOfferBtn.focus({ preventScroll: true });
});

els.resumeFrenchOffersBtn.addEventListener('click', () => {
  frenchOfferState = reduceFrenchOfferState(frenchOfferState, { type: 'resume-offers' });
  renderFrenchOfferUi();
  els.frenchOfferStatus.textContent = PRACTICE_EN_STRINGS.offerPause.statusResumed;
  els.skipFrenchOfferBtn.focus({ preventScroll: true });
});

els.undoBtn.addEventListener('click', () => {
  syncLatestFromStorage();
  state = undoLastSessionAction(state);
  if (persistState()) {
    setStatus(PRACTICE_EN_STRINGS.undoStatus);
  }
  renderAll();
});

function clearTransientInputs() {
  els.draftInput.value = '';
  els.passphrase.value = '';
  els.restoreFile.value = '';
  els.rankOptions.value = '';
  rankPairs = [];
  rankComparisons = [];
  rankOptionsList = [];
  rankIndex = 0;
  els.rankPair.textContent = '';
  els.rankProgress.textContent = '';
  els.rankSummary.textContent = '';
  els.rankResults.replaceChildren();
  els.btnRankA.textContent = 'Choose first';
  els.btnRankB.textContent = 'Choose second';
  importedAuthorityRaw = null;
  importedManifestRaw = null;
  importedBundleRaw = null;
  importedManifest = null;
  importedBundle = null;
  importedClockIso = null;
  lessons = [...BUNDLED_LESSONS];
  els.snapshotFile.value = '';
  els.snapshotStatus.textContent = '';
  els.privatePlaceList.replaceChildren(textEl('p', 'No verified public snapshot imported in this session.', 'meta'));
  els.privatePlaceContext.replaceChildren();
  els.modelBox.hidden = true;
  els.modelBox.textContent = '';
  resetSleTrackSession();
  provenanceToken++;
  els.studyUnits.value = '';
  studyUnits = [];
  studySession = null;
  els.studyProgress.textContent = '';
  els.studyConcept.textContent = '';
  els.studyPrompt.textContent = '';
  els.studyOptions.replaceChildren();
  els.studySummary.textContent = '';
  els.studyResults.replaceChildren();
  els.readPassage.value = '';
  readGameAnswer = null;
  els.readSummary.textContent = '';
  els.readLarge.textContent = '';
  els.readChunks.replaceChildren();
  els.readGamePrompt.textContent = '';
  els.readGameOptions.replaceChildren();
  els.readGameSummary.textContent = '';
  els.convertInput.value = '';
  els.convertOp.value = 'upper';
  els.convertSummary.textContent = '';
  els.convertOutput.value = '';
  els.chartInput.value = '';
  els.chartSummary.textContent = '';
  els.chartOutput.replaceChildren();
  els.unitValue.value = '';
  els.unitFrom.value = 'm';
  els.unitTo.value = 'cm';
  els.unitSummary.textContent = '';
  els.unitOutput.value = '';
  els.codecInput.value = '';
  els.codecOp.value = 'base64-encode';
  els.codecSummary.textContent = '';
  els.codecOutput.value = '';
  earQuestion = null;
  earSeed = 100;
  els.earPrompt.textContent = '';
  els.earOptions.replaceChildren();
  els.earSummary.textContent = '';
  if (earAudioCtx !== null) {
    try {
      void earAudioCtx.close();
    } catch {}
    earAudioCtx = null;
  }
  bracketState = null;
  els.bracketEntrants.value = '';
  els.bracketSummary.textContent = '';
  els.bracketChampion.textContent = '';
  els.bracketMatches.replaceChildren();
  lightsBoard = null;
  lightsSize = 3;
  lightsMoves = 0;
  lightsSeed = 100;
  els.lightsSummary.textContent = '';
  els.lightsBoard.replaceChildren();
  drawCurrent = null;
  drawPointerId = null;
  drawState = createCanvas(640, 360);
  els.drawSummary.textContent = drawSummaryText();
  renderDrawing();
  codeState = null;
  codeSeed = 100;
  els.codeGuess0.value = '0';
  els.codeGuess1.value = '0';
  els.codeGuess2.value = '0';
  els.codeGuess3.value = '0';
  els.codeSummary.textContent = '';
  els.codeFeedback.replaceChildren();
  try {
    globalThis.speechSynthesis?.cancel();
  } catch {
    // Speech output is optional; absence is not an error state.
  }
  els.reviewItems.value = '';
  reviewEntries = [];
  els.reviewSummary.textContent = '';
  els.reviewList.replaceChildren();
  els.quizBank.value = '';
  els.quizSeed.value = '7';
  quizItems = [];
  quizChoices = [];
  quizIndex = 0;
  els.quizProgress.textContent = '';
  els.quizPrompt.textContent = '';
  els.quizOptions.replaceChildren();
  els.quizSummary.textContent = '';
  els.quizResults.replaceChildren();
  els.provenanceSummary.textContent = '';
  els.provenanceResults.replaceChildren();
  invalidateRestore();
}

// A repeated erase can write identical bytes, which emits no storage event.
const eraseSignal = 'omniscope_private_erase_signal';
const eraseChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('omniscope-private-erase') : null;
// Shared remote-erase reset (qqz P1-4): BroadcastChannel and the storage
// fallback must both drop in-memory state, not only transient inputs.
function applyRemoteErase() {
  clearTransientInputs();
  frenchOfferState = createFrenchOfferState();
  els.frenchOfferStatus.textContent = '';
  longAbsenceAcknowledged = false;
  state = loadInitialPersisted();
  atomicStore.replaceAtomic({ preferences: state.preferences, practice: state.practice });
  renderAll();
}
eraseChannel?.addEventListener('message', (event) => {
  if (event.data !== 'erase') return;
  applyRemoteErase();
});
globalThis.addEventListener('pagehide', clearTransientInputs);

document.getElementById('btn-erase').addEventListener('click', () => {
  clearTransientInputs();
  frenchOfferState = createFrenchOfferState();
  els.frenchOfferStatus.textContent = '';
  longAbsenceAcknowledged = false;
  state = erasePrivateData();
  let removed = true;
  if (!PERSIST_PRIVATE) {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      removed = false;
    }
  }
  if (persistState() && removed) {
    eraseChannel?.postMessage('erase');
    // Local-file WebKit may share storage without delivering BroadcastChannel messages.
    if (location.protocol === 'file:' || !eraseChannel) {
      try {
        localStorage.setItem(eraseSignal, 'erase');
        localStorage.removeItem(eraseSignal);
      } catch {
        setStatus('Local data erased. Close other tabs to clear any remaining drafts.', true);
        renderAll();
        return;
      }
    }
    setStatus('All local private preferences and practice records erased.');
  } else if (!removed) {
    // qqz V8b: with persistence off, nothing new was saved this session —
    // only pre-existing saved records may remain, so say exactly that.
    setStatus(
      PERSIST_PRIVATE
        ? "Saved records could NOT be removed. Clear this site's data in your browser."
        : "Session erased. Previously saved records could not be removed because browser storage is blocked; clear this site's data in your browser.",
      true,
    );
  }
  renderAll();
});

els.savedAreaSelect.addEventListener('change', () => {
  const val = els.savedAreaSelect.value;
  syncLatestFromStorage();
  state.sessionUndo = {
    preferences: { ...state.preferences },
    practice: state.practice.map((r) => ({ ...r })),
    offerPauseChoice: Boolean(state.offerPauseChoice),
  };
  if (val) state.preferences.savedAreaId = val;
  else delete state.preferences.savedAreaId;
  if (persistState()) {
    setStatus(`${val ? `Saved Place set to ${val}.` : 'Saved Place cleared.'}${sessionNote}`);
  }
  renderAll();
});

globalThis.addEventListener?.('storage', (ev) => {
  if (ev.key === eraseSignal && ev.newValue === 'erase') {
    applyRemoteErase();
    return;
  }
  if (ev.key !== STORAGE_KEY && ev.key !== null) return;
  if (!PERSIST_PRIVATE && ev.key === STORAGE_KEY && ev.newValue !== null) {
    return;
  }
  if (ev.newValue === null) {
    clearTransientInputs();
    frenchOfferState = createFrenchOfferState();
    els.frenchOfferStatus.textContent = '';
    longAbsenceAcknowledged = false;
  } else invalidateRestore();
  state = loadInitialPersisted();
  atomicStore.replaceAtomic({ preferences: state.preferences, practice: state.practice });
  renderAll();
});

function renderRankStep() {
  if (rankIndex >= rankPairs.length) {
    els.rankPair.textContent = '';
    els.rankProgress.textContent = '';
    els.btnRankA.textContent = 'Choose first';
    els.btnRankB.textContent = 'Choose second';
    const result = rankOptions(rankOptionsList, rankComparisons);
    if ('error' in result) {
      els.rankSummary.textContent = 'Ranking unavailable: check the option list (1-12 distinct options).';
      return;
    }
    els.rankSummary.textContent = 'Ranking complete.';
    els.rankResults.replaceChildren(
      ...result.ranked.map((r, i) => {
        const li = document.createElement('li');
        li.textContent = `${i + 1}. ${r.option} (${r.wins} win${r.wins === 1 ? '' : 's'})`;
        return li;
      }),
    );
    return;
  }
  const pair = rankPairs[rankIndex];
  els.rankPair.textContent = `${pair.a} vs ${pair.b}`;
  els.rankProgress.textContent = `Pair ${rankIndex + 1} of ${rankPairs.length}`;
  els.btnRankA.textContent = pair.a;
  els.btnRankB.textContent = pair.b;
}

els.btnRankStart.addEventListener('click', () => {
  const options = els.rankOptions.value
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const schedule = pairwiseSchedule(options);
  rankPairs = [];
  rankComparisons = [];
  rankOptionsList = [];
  rankIndex = 0;
  els.rankResults.replaceChildren();
  if ('error' in schedule) {
    els.rankPair.textContent = '';
    els.rankProgress.textContent = '';
    els.btnRankA.textContent = 'Choose first';
    els.btnRankB.textContent = 'Choose second';
    els.rankSummary.textContent = 'Ranking unavailable: check the option list (1-12 distinct options).';
    return;
  }
  rankOptionsList = options;
  rankPairs = schedule.pairs;
  els.rankSummary.textContent = 'Ranking in progress: choose the better option for each pair.';
  renderRankStep();
});

const chooseRankWinner = (/** @type {boolean} */ pickFirst) => () => {
  if (rankIndex >= rankPairs.length) return;
  const pair = rankPairs[rankIndex];
  rankComparisons.push({ a: pair.a, b: pair.b, winner: pickFirst ? pair.a : pair.b });
  rankIndex++;
  renderRankStep();
};
els.btnRankA.addEventListener('click', chooseRankWinner(true));
els.btnRankB.addEventListener('click', chooseRankWinner(false));

function renderQuizStep() {
  if (quizIndex >= quizItems.length) {
    els.quizPrompt.textContent = '';
    els.quizProgress.textContent = '';
    els.quizOptions.replaceChildren();
    const graded = gradeQuiz(quizItems, quizChoices);
    if ('error' in graded) {
      els.quizSummary.textContent = 'Quiz unavailable: check the question bank JSON.';
      return;
    }
    els.quizSummary.textContent = `Score: ${graded.correct}/${graded.total}`;
    els.quizResults.replaceChildren(
      ...graded.results.map((r) => {
        const li = document.createElement('li');
        li.textContent = `${r.id}: ${r.correct ? 'correct' : 'incorrect'}`;
        return li;
      }),
    );
    return;
  }
  const item = quizItems[quizIndex];
  els.quizPrompt.textContent = item.prompt;
  els.quizProgress.textContent = `Question ${quizIndex + 1} of ${quizItems.length}`;
  els.quizOptions.replaceChildren(
    ...item.options.map((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = option;
      btn.addEventListener('click', () => {
        quizChoices[quizIndex] = option;
        quizIndex++;
        renderQuizStep();
      });
      return btn;
    }),
  );
}

els.btnQuizStart.addEventListener('click', () => {
  quizItems = [];
  quizChoices = [];
  quizIndex = 0;
  els.quizPrompt.textContent = '';
  els.quizProgress.textContent = '';
  els.quizOptions.replaceChildren();
  els.quizSummary.textContent = '';
  els.quizResults.replaceChildren();
  let parsed = null;
  try {
    parsed = els.quizBank.value.length > MAX_PANEL_JSON_CHARS ? null : JSON.parse(els.quizBank.value);
  } catch {
    parsed = null;
  }
  const seed = els.quizSeed.value.trim() === '' ? NaN : Number(els.quizSeed.value);
  const explicitIds = new Set(
    Array.isArray(parsed)
      ? parsed
          .filter((q) => q && typeof q === 'object' && !Array.isArray(q) && typeof q.id === 'string' && q.id.trim())
          .map((q) => q.id)
      : [],
  );
  const questions = Array.isArray(parsed)
    ? parsed.map((q, i) => {
        if (!q || typeof q !== 'object' || Array.isArray(q)) return q;
        let id = typeof q.id === 'string' && q.id.trim() ? q.id : null;
        if (!id) {
          let n = i + 1;
          while (explicitIds.has(`q${n}`)) n++;
          id = `q${n}`;
          explicitIds.add(id);
        }
        return { id, prompt: q.prompt, options: q.options, answer: q.answer };
      })
    : parsed;
  const prepared = prepareQuiz(questions, seed);
  if ('error' in prepared) {
    els.quizSummary.textContent = 'Quiz unavailable: check the question bank JSON.';
    return;
  }
  quizItems = prepared.items;
  els.quizSummary.textContent = 'Quiz in progress: choose an answer for each question.';
  renderQuizStep();
});

function renderStudyStep() {
  if (!studySession || studySession.status === 'complete') {
    els.studyConcept.textContent = '';
    els.studyPrompt.textContent = '';
    els.studyProgress.textContent = '';
    els.studyOptions.replaceChildren();
    if (studySession?.status === 'complete') {
      els.studySummary.textContent = `Study complete: ${studySession.completed.length}/${studyUnits.length} units.`;
      els.studyResults.replaceChildren(
        ...studySession.completed.map((unitId) => {
          const li = document.createElement('li');
          const wrong = Object.hasOwn(studySession.attempts, unitId) ? studySession.attempts[unitId] : 0;
          li.textContent = `${unitId}: passed${wrong ? ` after ${wrong} wrong attempt${wrong === 1 ? '' : 's'}` : ''}`;
          return li;
        }),
      );
    }
    return;
  }
  const unit = studyUnits[studySession.index];
  els.studyConcept.textContent = unit.concept;
  els.studyPrompt.textContent = unit.check.prompt;
  els.studyProgress.textContent = `Unit ${studySession.index + 1} of ${studyUnits.length}`;
  els.studyOptions.replaceChildren(
    ...unit.check.options.map((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = option;
      btn.addEventListener('click', () => {
        const next = answerStudyCheck(studyUnits, studySession, option);
        if ('error' in next) {
          els.studySummary.textContent = 'Study unavailable: check the units JSON.';
          return;
        }
        studySession = next;
        renderStudyStep();
      });
      return btn;
    }),
  );
}

els.btnStudyStart.addEventListener('click', () => {
  studyUnits = [];
  studySession = null;
  els.studyConcept.textContent = '';
  els.studyPrompt.textContent = '';
  els.studyProgress.textContent = '';
  els.studyOptions.replaceChildren();
  els.studySummary.textContent = '';
  els.studyResults.replaceChildren();
  let parsed = null;
  try {
    parsed = els.studyUnits.value.length > MAX_PANEL_JSON_CHARS ? null : JSON.parse(els.studyUnits.value);
  } catch {
    parsed = null;
  }
  const explicitIds = new Set(
    Array.isArray(parsed)
      ? parsed
          .filter((u) => u && typeof u === 'object' && !Array.isArray(u) && typeof u.id === 'string' && u.id.trim())
          .map((u) => u.id)
      : [],
  );
  const units = Array.isArray(parsed)
    ? parsed.map((u, i) => {
        if (!u || typeof u !== 'object' || Array.isArray(u)) return u;
        let id = typeof u.id === 'string' && u.id.trim() ? u.id : null;
        if (!id) {
          let n = i + 1;
          while (explicitIds.has(`u${n}`)) n++;
          id = `u${n}`;
          explicitIds.add(id);
        }
        return { id, concept: u.concept, check: u.check };
      })
    : parsed;
  const started = startStudy(units);
  if ('error' in started) {
    els.studySummary.textContent = 'Study unavailable: check the units JSON.';
    return;
  }
  studyUnits = units;
  studySession = started;
  els.studySummary.textContent = 'Study in progress: answer the check to advance.';
  renderStudyStep();
});

const evalNowIso = () => (CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO ? FIXTURE_CLOCK_ISO : nowUtcSec());

function renderReviewList() {
  const nowIso = evalNowIso();
  els.reviewList.replaceChildren(
    ...reviewEntries
      .filter((entry) => isDueAt(entry.state, entry.last, nowIso) === true)
      .map((entry) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = `${entry.id}: due ${dueAt(entry.state, entry.last)}`;
        li.appendChild(label);
        for (const grade of ['Again', 'Hard', 'Good', 'Easy']) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = grade;
          btn.addEventListener('click', () => {
            const next = nextReview(
              entry.state,
              /** @type {'again' | 'hard' | 'good' | 'easy'} */ (grade.toLowerCase()),
            );
            if ('error' in next) return;
            entry.state = next;
            entry.last = evalNowIso();
            label.textContent = `${entry.id}: next due ${dueAt(entry.state, entry.last)}`;
          });
          li.appendChild(btn);
        }
        return li;
      }),
  );
}

els.btnReviewDue.addEventListener('click', () => {
  reviewEntries = [];
  els.reviewList.replaceChildren();
  els.reviewSummary.textContent = '';
  let parsed = null;
  try {
    parsed = els.reviewItems.value.length > MAX_PANEL_JSON_CHARS ? null : JSON.parse(els.reviewItems.value);
  } catch {
    parsed = null;
  }
  const explicitIds = new Set(
    Array.isArray(parsed)
      ? parsed
          .filter((u) => u && typeof u === 'object' && !Array.isArray(u) && typeof u.id === 'string' && u.id.trim())
          .map((u) => u.id)
      : [],
  );
  const entries = Array.isArray(parsed)
    ? parsed.map((u, i) => {
        if (!u || typeof u !== 'object' || Array.isArray(u)) return u;
        let id = typeof u.id === 'string' && u.id.trim() ? u.id : null;
        if (!id) {
          let n = i + 1;
          while (explicitIds.has(`r${n}`)) n++;
          id = `r${n}`;
          explicitIds.add(id);
        }
        return { id, state: u.state, last: u.last };
      })
    : parsed;
  const valid =
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.length <= 500 &&
    entries.every(
      (e) =>
        e &&
        typeof e === 'object' &&
        !Array.isArray(e) &&
        'ok' in validateReviewState(e.state) &&
        typeof dueAt(e.state, e.last) === 'string',
    );
  if (!valid) {
    els.reviewSummary.textContent = 'Review unavailable: check the items JSON.';
    return;
  }
  reviewEntries = entries;
  const nowIso = evalNowIso();
  const dueCount = reviewEntries.filter((e) => isDueAt(e.state, e.last, nowIso) === true).length;
  els.reviewSummary.textContent = `Due items: ${dueCount}`;
  renderReviewList();
});

els.btnReadSplit.addEventListener('click', () => {
  try {
    globalThis.speechSynthesis?.cancel();
  } catch {
    // Speech output is optional; absence is not an error state.
  }
  readGameAnswer = null;
  els.readSummary.textContent = '';
  els.readLarge.textContent = '';
  els.readChunks.replaceChildren();
  els.readGamePrompt.textContent = '';
  els.readGameOptions.replaceChildren();
  els.readGameSummary.textContent = '';
  const text = els.readPassage.value;
  const chunked = sentenceChunks(text);
  const tokenized = tokenizePassage(text);
  if ('error' in chunked || 'error' in tokenized) {
    els.readSummary.textContent = 'Read-aloud unavailable: check the passage text.';
    return;
  }
  els.readLarge.textContent = text;
  els.readSummary.textContent = `Chunks: ${chunked.chunks.length}`;
  els.readChunks.replaceChildren(
    ...chunked.chunks.map((chunk, i) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = chunk.text;
      li.appendChild(label);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Speak';
      btn.addEventListener('click', () => {
        if (!('speechSynthesis' in globalThis)) {
          els.readSummary.textContent = 'Speech unavailable in this browser.';
          return;
        }
        try {
          globalThis.speechSynthesis.cancel();
          globalThis.speechSynthesis.speak(new SpeechSynthesisUtterance(chunk.text));
          els.readSummary.textContent = `Speaking chunk ${i + 1} of ${chunked.chunks.length}.`;
        } catch {
          els.readSummary.textContent = 'Speech unavailable in this browser.';
        }
      });
      li.appendChild(btn);
      return li;
    }),
  );
  const game = wordChoiceGame(text, tokenized.words[0].word, 7);
  if (!('error' in game)) {
    readGameAnswer = game.answer;
    els.readGamePrompt.textContent = game.prompt;
    els.readGameOptions.replaceChildren(
      ...game.options.map((option) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = option;
        btn.addEventListener('click', () => {
          els.readGameSummary.textContent = option === readGameAnswer ? 'Correct.' : 'Not yet — try again.';
        });
        return btn;
      }),
    );
  }
});

els.btnConvert.addEventListener('click', () => {
  const op = els.convertOp.value;
  const result = convertText(els.convertInput.value, op);
  if ('error' in result) {
    els.convertOutput.value = '';
    els.convertSummary.textContent = 'Conversion unavailable for this text and operation.';
    return;
  }
  els.convertOutput.value = result.text;
  els.convertSummary.textContent = `Done: ${op}.`;
});

els.btnChart.addEventListener('click', () => {
  els.chartOutput.replaceChildren();
  const parsed = parseSeriesCsv(els.chartInput.value);
  if ('error' in parsed) {
    els.chartSummary.textContent = 'Chart unavailable for this series.';
    return;
  }
  const summary = summarizeSeries(parsed.points);
  const scaled = scaleSeries(parsed.points, 600, 240, 24);
  if ('error' in summary || 'error' in scaled) {
    els.chartSummary.textContent = 'Chart unavailable for this series.';
    return;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '600');
  svg.setAttribute('height', '240');
  svg.setAttribute('viewBox', '0 0 600 240');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Series chart');
  const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  polyline.setAttribute('fill', 'none');
  polyline.setAttribute('stroke', 'currentColor');
  polyline.setAttribute('points', scaled.coords.map((coord) => `${coord.x},${coord.y}`).join(' '));
  svg.appendChild(polyline);
  els.chartOutput.appendChild(svg);
  els.chartSummary.textContent = `Points: ${summary.count} · Min ${summary.minLabel} ${summary.minValue} · Max ${summary.maxLabel} ${summary.maxValue} · Average ${summary.average}.`;
});

els.btnUnitConvert.addEventListener('click', () => {
  const raw = els.unitValue.value.trim();
  const quantity = raw.length === 0 ? Number.NaN : Number(raw);
  const from = els.unitFrom.value;
  const to = els.unitTo.value;
  const result = convertUnit(quantity, from, to);
  if ('error' in result) {
    els.unitOutput.value = '';
    els.unitSummary.textContent = 'Conversion unavailable for this quantity and units.';
    return;
  }
  els.unitOutput.value = String(result.value);
  els.unitSummary.textContent = `Converted: ${quantity} ${from} = ${result.value} ${to}.`;
});

els.btnCodec.addEventListener('click', () => {
  const op = els.codecOp.value;
  const result = codecTransform(els.codecInput.value, op);
  if ('error' in result) {
    els.codecOutput.value = '';
    els.codecSummary.textContent = 'Codec unavailable for this text and operation.';
    return;
  }
  els.codecOutput.value = result.text;
  els.codecSummary.textContent = `Done: ${op}.`;
});

els.btnEarNew.addEventListener('click', () => {
  const question = intervalQuestion(earSeed);
  earSeed++;
  if ('error' in question) {
    earQuestion = null;
    els.earPrompt.textContent = '';
    els.earOptions.replaceChildren();
    els.earSummary.textContent = 'Ear drill unavailable in this browser.';
    return;
  }
  earQuestion = question;
  els.earPrompt.textContent = question.prompt;
  els.earSummary.textContent = '';
  els.earOptions.replaceChildren(
    ...question.options.map((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = option;
      btn.addEventListener('click', () => {
        const graded = answerInterval(question, option);
        els.earSummary.textContent =
          'error' in graded
            ? 'Ear drill unavailable in this browser.'
            : graded.correct
              ? 'Correct.'
              : 'Not yet — try again.';
      });
      return btn;
    }),
  );
});

els.btnEarPlay.addEventListener('click', () => {
  if (earQuestion === null || 'error' in earQuestion) {
    els.earSummary.textContent = 'No drill yet — start one first.';
    return;
  }
  try {
    const Ctor = globalThis.AudioContext ?? Reflect.get(globalThis, 'webkitAudioContext');
    if (Ctor === undefined) throw new Error('no audio constructor');
    if (earAudioCtx === null) earAudioCtx = new Ctor();
    const ctx = earAudioCtx;
    void ctx.resume();
    const start = ctx.currentTime + 0.05;
    const tones = [
      [earQuestion.baseFrequency, start],
      [earQuestion.targetFrequency, start + 0.7],
    ];
    for (const [frequency, at] of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.15, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.65);
    }
    els.earSummary.textContent = 'Playing base tone, then target tone.';
  } catch {
    els.earSummary.textContent = 'Audio unavailable in this browser.';
  }
});

function renderBracket() {
  els.bracketMatches.replaceChildren();
  if (bracketState === null || 'error' in bracketState) return;
  for (let round = 1; round <= bracketState.rounds; round++) {
    const heading = document.createElement('h4');
    heading.textContent = `Round ${round}`;
    els.bracketMatches.appendChild(heading);
    const list = document.createElement('ul');
    for (const match of bracketState.matches.filter((m) => m.round === round)) {
      const item = document.createElement('li');
      item.dataset.matchId = match.id;
      const label = document.createElement('span');
      label.textContent = `${match.id}: ${match.entrants[0] ?? '—'} vs ${match.entrants[1] ?? '—'}`;
      item.appendChild(label);
      if (match.winner !== null) {
        const note = document.createElement('span');
        note.textContent = ` Winner: ${match.winner}`;
        item.appendChild(note);
      } else {
        for (const entrant of match.entrants) {
          if (entrant === null) continue;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = entrant;
          btn.addEventListener('click', () => {
            if (bracketState === null || 'error' in bracketState) return;
            const updated = recordResult(bracketState, match.id, entrant);
            if ('error' in updated) {
              els.bracketSummary.textContent = 'Bracket unavailable for these entrants.';
              return;
            }
            bracketState = updated;
            els.bracketChampion.textContent = updated.champion === null ? '' : `Champion: ${updated.champion}.`;
            renderBracket();
          });
          item.appendChild(btn);
        }
      }
      list.appendChild(item);
    }
    els.bracketMatches.appendChild(list);
  }
}

els.btnBracketBuild.addEventListener('click', () => {
  const names = els.bracketEntrants.value
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const built = buildBracket(names);
  if ('error' in built) {
    bracketState = null;
    els.bracketSummary.textContent = 'Bracket unavailable for these entrants.';
    els.bracketChampion.textContent = '';
    renderBracket();
    return;
  }
  bracketState = built;
  els.bracketSummary.textContent = `Bracket size ${built.size} · ${built.rounds} rounds · ${built.entrants.length} entrants.`;
  els.bracketChampion.textContent = '';
  renderBracket();
});

function renderLights() {
  els.lightsBoard.replaceChildren();
  if (lightsBoard === null) return;
  for (let row = 0; row < lightsSize; row++) {
    const rowEl = document.createElement('div');
    rowEl.className = 'btn-row';
    for (let col = 0; col < lightsSize; col++) {
      const index = row * lightsSize + col;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.cell = String(index);
      btn.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}, ${lightsBoard[index] ? 'On' : 'Off'}`);
      btn.setAttribute('aria-pressed', String(lightsBoard[index]));
      btn.textContent = lightsBoard[index] ? 'On' : 'Off';
      btn.addEventListener('click', () => {
        if (lightsBoard === null) return;
        const pressed = pressLight(lightsBoard, lightsSize, index);
        if ('error' in pressed) {
          els.lightsSummary.textContent = 'Lights Out unavailable in this browser.';
          return;
        }
        lightsBoard = pressed.board;
        lightsMoves++;
        const solved = isSolved(lightsBoard, lightsSize);
        els.lightsSummary.textContent =
          'error' in solved
            ? 'Lights Out unavailable in this browser.'
            : solved.solved
              ? `Solved in ${lightsMoves} presses.`
              : `Moves: ${lightsMoves}.`;
        renderLights();
        const nextBtn = /** @type {HTMLButtonElement | null} */ (
          els.lightsBoard.querySelector(`button[data-cell="${index}"]`)
        );
        nextBtn?.focus();
      });
      rowEl.appendChild(btn);
    }
    els.lightsBoard.appendChild(rowEl);
  }
}

els.btnLightsNew.addEventListener('click', () => {
  const created = createLightsOut(lightsSeed);
  lightsSeed++;
  if ('error' in created) {
    lightsBoard = null;
    els.lightsSummary.textContent = 'Lights Out unavailable in this browser.';
    renderLights();
    return;
  }
  lightsBoard = created.board;
  lightsSize = created.size;
  lightsMoves = 0;
  els.lightsSummary.textContent = 'Moves: 0.';
  renderLights();
});

function drawSummaryText() {
  if (drawState === null || 'error' in drawState) return 'Drawing unavailable in this browser.';
  const points = drawState.strokes.reduce((n, s) => n + s.points.length, 0);
  return `Strokes: ${drawState.strokes.length} · Points: ${points}.`;
}

function renderDrawing() {
  const ctx = els.drawCanvas.getContext('2d');
  if (ctx === null) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, els.drawCanvas.width, els.drawCanvas.height);
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const strokes = drawState === null || 'error' in drawState ? [] : drawState.strokes;
  const all = drawCurrent !== null && drawCurrent.length > 0 ? [...strokes, { points: drawCurrent }] : strokes;
  for (const stroke of all) {
    ctx.beginPath();
    stroke.points.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0].x, stroke.points[0].y);
    ctx.stroke();
  }
}

/**
 * @param {PointerEvent} e pointer event on the canvas
 * @returns {{x: number, y: number} | null} clamped canvas-space coordinates, or null for a zero-size rect
 */
function drawPoint(e) {
  const rect = els.drawCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const x = ((e.clientX - rect.left) * els.drawCanvas.width) / rect.width;
  const y = ((e.clientY - rect.top) * els.drawCanvas.height) / rect.height;
  return {
    x: Math.min(Math.max(x, 0), els.drawCanvas.width),
    y: Math.min(Math.max(y, 0), els.drawCanvas.height),
  };
}

els.drawCanvas.addEventListener('pointerdown', (e) => {
  if (drawState === null || 'error' in drawState) return;
  if (!e.isPrimary || drawCurrent !== null) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const point = drawPoint(e);
  if (point === null) return;
  drawCurrent = [point];
  drawPointerId = e.pointerId;
  try {
    els.drawCanvas.setPointerCapture(e.pointerId);
  } catch {
    drawCurrent = null;
    drawPointerId = null;
    return;
  }
  renderDrawing();
});

els.drawCanvas.addEventListener('pointermove', (e) => {
  if (drawCurrent === null || e.pointerId !== drawPointerId) return;
  const point = drawPoint(e);
  if (point === null) return;
  const last = drawCurrent[drawCurrent.length - 1];
  if (last !== undefined && last.x === point.x && last.y === point.y) return;
  drawCurrent.push(point);
  renderDrawing();
});

/**
 * @param {PointerEvent} e pointer event ending the stroke
 * @param {boolean} commit true on pointerup, false on pointercancel (discard)
 */
function finishDraw(e, commit) {
  if (drawCurrent === null || e.pointerId !== drawPointerId) return;
  const points = drawCurrent;
  drawCurrent = null;
  drawPointerId = null;
  if (!commit || points.length === 0) {
    renderDrawing();
    return;
  }
  if (drawState === null || 'error' in drawState) return;
  const updated = addStroke(drawState, points);
  if ('error' in updated) {
    els.drawSummary.textContent = 'Stroke rejected — redraw inside the canvas.';
    renderDrawing();
    return;
  }
  drawState = updated;
  els.drawSummary.textContent = drawSummaryText();
  renderDrawing();
}

els.drawCanvas.addEventListener('pointerup', (e) => finishDraw(e, true));
els.drawCanvas.addEventListener('pointercancel', (e) => finishDraw(e, false));

els.btnDrawClear.addEventListener('click', () => {
  drawCurrent = null;
  drawPointerId = null;
  drawState = createCanvas(640, 360);
  els.drawSummary.textContent = drawSummaryText();
  renderDrawing();
});

els.btnDrawSimplify.addEventListener('click', () => {
  if (drawState === null || 'error' in drawState) {
    els.drawSummary.textContent = 'Drawing unavailable in this browser.';
    return;
  }
  /** @type {Array<{points: Array<{x: number, y: number}>}>} */
  const strokes = [];
  for (const stroke of drawState.strokes) {
    const simplified = simplifyStroke(stroke, 2);
    if ('error' in simplified) {
      els.drawSummary.textContent = 'Drawing unavailable in this browser.';
      return;
    }
    strokes.push(simplified);
  }
  drawState = { ...drawState, strokes };
  els.drawSummary.textContent = drawSummaryText();
  renderDrawing();
});

function renderCodeFeedback() {
  els.codeFeedback.replaceChildren();
  if (codeState === null || 'error' in codeState) return;
  for (const record of codeState.guesses) {
    const item = document.createElement('li');
    item.textContent = `${record.guess.join(' ')} — exact ${record.exact}, misplaced ${record.misplaced}`;
    els.codeFeedback.appendChild(item);
  }
}

els.btnCodeNew.addEventListener('click', () => {
  const created = createCodeGame(codeSeed);
  codeSeed++;
  if ('error' in created) {
    codeState = null;
    els.codeSummary.textContent = 'Code game unavailable in this browser.';
    renderCodeFeedback();
    return;
  }
  codeState = created;
  els.codeSummary.textContent = `New game: guess the ${created.length}-peg code in ${created.maxGuesses} guesses.`;
  renderCodeFeedback();
});

els.btnCodeSubmit.addEventListener('click', () => {
  if (codeState === null || 'error' in codeState) {
    els.codeSummary.textContent = 'Code game unavailable in this browser.';
    return;
  }
  const guess = [
    Number(els.codeGuess0.value),
    Number(els.codeGuess1.value),
    Number(els.codeGuess2.value),
    Number(els.codeGuess3.value),
  ];
  const updated = submitGuess(codeState, guess);
  if ('error' in updated) {
    els.codeSummary.textContent =
      codeState.status === 'lost'
        ? `Out of guesses — the code was ${codeState.secret.join(' ')}.`
        : 'Code game unavailable in this browser.';
    return;
  }
  codeState = updated;
  const last = updated.guesses[updated.guesses.length - 1];
  if (updated.status === 'won') {
    els.codeSummary.textContent = `Solved in ${updated.guesses.length} guesses.`;
  } else if (updated.status === 'lost') {
    els.codeSummary.textContent = `Out of guesses — the code was ${updated.secret.join(' ')}.`;
  } else {
    els.codeSummary.textContent = `Exact: ${last.exact} · Misplaced: ${last.misplaced} · Guesses left: ${updated.maxGuesses - updated.guesses.length}.`;
  }
  renderCodeFeedback();
});

els.btnInspectProvenance.addEventListener('click', async () => {
  els.provenanceSummary.textContent = '';
  els.provenanceResults.replaceChildren();
  const token = ++provenanceToken;
  const floor = loadImportFloor();
  const result = await inspectProvenanceWeb(
    {
      authorityRaw: importedAuthorityRaw ?? undefined,
      manifestRaw: importedManifestRaw ?? undefined,
      bundleRaw: importedBundleRaw ?? undefined,
      checkpoint: floor.checkpoint,
      suspension: floor.suspension,
    },
    PINNED_KEYS,
    importedClockIso ?? nowUtcSec(),
    { expectedSpec: 'OS-1.0-rc8' },
  );
  if (token !== provenanceToken) return;
  els.provenanceSummary.textContent = `Provenance verdict: ${result.verdict}`;
  els.provenanceResults.replaceChildren(
    ...result.checks.map((c) => {
      const li = document.createElement('li');
      li.textContent = `${c.name}: ${c.ok ? 'ok' : 'failed'}${c.state ? ` (${c.state})` : ''}${c.error ? ` — ${c.error}` : ''}`;
      return li;
    }),
  );
});

els.snapshotFile.addEventListener('change', async () => {
  const file = els.snapshotFile.files?.[0];
  if (!file) return;
  try {
    const raw = await readFileTextResilient(file);
    const parsed = parseStrictJson(raw, 640_000);
    if (!parsed.ok) throw new Error(parsed.error);
    const { authorityRaw, manifestRaw, bundleRaw } = parsed.value;
    // NEVER trust a user-supplied clock inside the imported file; use the shell's own clock only.
    const evalClock = CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO ? FIXTURE_CLOCK_ISO : nowUtcSec();
    const authRes = await verifyAuthorityWebCrypto(authorityRaw, PINNED_KEYS, evalClock, {
      expectedSpec: 'OS-1.0-rc8',
    });
    if (!authRes.ok) throw new Error(authRes.error);
    const auth = authRes.statement;

    // Enforce monotonic epoch & issued replay floor locally in Private workspace.
    const floor = loadImportFloor();
    if (floor.corrupt) {
      throw new Error(
        'Persisted import floor is corrupt; refusing import (clear this site data to reset the replay floor)',
      );
    }
    if (auth.epoch < floor.localEpochFloor) {
      throw new Error('Imported snapshot epoch precedes persisted local epoch floor (replay rejected)');
    }
    if (floor.lastAuthorityIssued !== null && Date.parse(auth.issued) < Date.parse(floor.lastAuthorityIssued)) {
      throw new Error('Imported snapshot precedes persisted lastAuthorityIssued floor (replay rejected)');
    }
    if (auth.state !== 'active') {
      const savedFloor = saveImportFloor({
        localEpochFloor: auth.epoch,
        lastAuthorityIssued: auth.issued,
        // Stamp a legacy checkpoint with the PRE-bump floor epoch (never the
        // suspended epoch) so epoch-advance continuity still skips correctly.
        checkpoint: floor.checkpoint
          ? { ...floor.checkpoint, epoch: floor.checkpoint.epoch ?? floor.localEpochFloor }
          : floor.checkpoint,
        suspension: {
          suspendedAt: auth.issued,
          suspendedEpoch: auth.epoch,
          suspendedAtEpochBoundary: auth.epochChain.length === 0,
        },
      });
      if (!savedFloor) {
        // Carry the persistence warning in the thrown message so the catch
        // block's status line cannot overwrite it (qqz P1-2).
        throw new Error(
          'Replay/suspension floor could not be persisted; this suspension may replay in a later session. Imported AuthorityStatement is suspended',
        );
      }
      throw new Error('Imported AuthorityStatement is suspended');
    }
    if ((await sha256HexWeb(manifestRaw)) !== auth.currentManifestSha256) {
      throw new Error('Manifest SHA-256 mismatch');
    }
    const snap = await validateSnapshotWeb(manifestRaw, bundleRaw);
    if (!snap.ok) throw new Error(snap.error);
    if (
      snap.manifest.spec !== 'OS-1.0-rc8' ||
      snap.manifest.generation !== auth.currentGeneration ||
      snap.manifest.epoch !== auth.epoch
    ) {
      throw new Error('Manifest spec/generation/epoch mismatch against AuthorityStatement');
    }
    const chainTip = auth.epochChain[auth.epochChain.length - 1];
    if (chainTip.issued !== snap.manifest.issued) {
      throw new Error('Manifest.issued does not match authenticated epochChain tip');
    }
    const chainCheck = checkSnapshotChain({
      manifest: snap.manifest,
      authority: auth,
      manifestSha256: auth.currentManifestSha256,
      checkpoint: floor.checkpoint,
      suspension: floor.suspension,
    });
    if (!chainCheck.ok) throw new Error(chainCheck.error);

    // qqz A-L1: enforce cross-generation continuity against the last accepted
    // snapshot, hash-bound to the persisted checkpoint, before advancing the
    // floor. Legacy floors without a stored prior raw skip this once.
    // qqz P1-1: skip entirely on epoch advance / initial / purge, where a
    // fresh chain set legitimately replaces the old one.
    const priorStored = crossGenApplies({
      checkpoint: floor.checkpoint,
      authorityEpoch: auth.epoch,
      manifestMode: snap.manifest.mode,
    })
      ? loadImportPrior()
      : null;
    if (priorStored?.corrupt) {
      throw new Error('Stored prior snapshot is unreadable; refusing cross-generation import');
    }
    if (priorStored && 'manifestRaw' in priorStored) {
      if ((await sha256HexWeb(priorStored.manifestRaw)) !== floor.checkpoint.manifestSha256) {
        throw new Error(
          'Stored prior snapshot does not match persisted import checkpoint; refusing cross-generation import',
        );
      }
      const priorSnap = await validateSnapshotWeb(priorStored.manifestRaw, priorStored.bundleRaw);
      if (!priorSnap.ok || priorSnap.manifest.generation !== floor.checkpoint.generation) {
        throw new Error('Stored prior snapshot failed validation; refusing cross-generation import');
      }
      const crossGen = verifyCrossGenChains(priorSnap.manifest, priorSnap.bundle, snap.manifest, snap.bundle);
      if (!crossGen.ok) throw new Error(crossGen.error);
    }

    const savedFloor = saveImportFloor({
      localEpochFloor: auth.epoch,
      lastAuthorityIssued: auth.issued,
      checkpoint: {
        generation: snap.manifest.generation,
        manifestSha256: auth.currentManifestSha256,
        issued: snap.manifest.issued,
        epoch: auth.epoch,
      },
      suspension: null,
    });
    // Compose persistence warnings into the single status assignment below
    // (qqz P1-2: a separate earlier write was overwritten by the success
    // line). Prior-store failure drops the stale prior (qqz P1-3) so the
    // next import skips continuity once instead of refusing forever on a
    // checkpoint-hash mismatch.
    let persistWarning = '';
    if (!savedFloor) {
      persistWarning = ' Replay floor could not be persisted; imported snapshot accepted for this session only.';
    } else if (!saveImportPrior(manifestRaw, bundleRaw)) {
      try {
        globalThis.localStorage?.removeItem(IMPORT_PRIOR_KEY);
      } catch {}
      persistWarning =
        ' Prior snapshot could not be persisted; cross-generation continuity will skip once on the next import.';
    }
    importedManifest = snap.manifest;
    importedBundle = snap.bundle;
    importedClockIso = evalClock;
    importedAuthorityRaw = authorityRaw;
    importedManifestRaw = manifestRaw;
    importedBundleRaw = bundleRaw;
    provenanceToken++;
    els.provenanceSummary.textContent = '';
    els.provenanceResults.replaceChildren();
    if (Array.isArray(importedBundle.lessons) && importedBundle.lessons.length > 0) {
      lessons = importedBundle.lessons;
    }
    els.snapshotStatus.textContent = `Verified imported snapshot, issued ${when(snap.manifest.issued)}.${persistWarning}`;
    setStatus('Imported public snapshot verified locally via its Ed25519 signature and the full format check.');
    renderAll();
  } catch (err) {
    importedManifest = null;
    importedBundle = null;
    importedClockIso = null;
    importedAuthorityRaw = null;
    importedManifestRaw = null;
    importedBundleRaw = null;
    provenanceToken++;
    els.provenanceSummary.textContent = '';
    els.provenanceResults.replaceChildren();
    els.snapshotStatus.textContent = `Rejected snapshot: ${err.message}`;
    setStatus(`Snapshot import rejected: ${err.message}`, true);
    renderPrivatePlace();
  }
});

/** @type {HTMLButtonElement} */ (document.getElementById('btn-export-backup')).disabled = !PERSIST_PRIVATE;
document.getElementById('saving-off').hidden = PERSIST_PRIVATE;
document.getElementById('btn-export-backup').addEventListener('click', async () => {
  if (!PERSIST_PRIVATE) {
    setStatus('Encrypted backup export is disabled until the P5 real-device audit passes.', true);
    return;
  }
  try {
    const envelope = await encryptPrivateExport(
      {
        schema: 1,
        spec: 'OS-1.0-rc8',
        exported: nowUtcSec(),
        preferences: state.preferences,
        practice: state.practice,
      },
      els.passphrase.value,
    );

    const blob = new Blob([envelope], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'omniscope-private-backup.json';
    link.click();
    URL.revokeObjectURL(url);
    setStatus('Encrypted backup generated locally.');
  } catch (err) {
    setStatus(`Export failed: ${err.message}`, true);
  }
});

els.restoreFile.addEventListener('change', invalidateRestore);
els.passphrase.addEventListener('input', invalidateRestore);
document.getElementById('btn-stage-restore').addEventListener('click', async () => {
  invalidateRestore();
  const version = restoreVersion;
  const file = els.restoreFile.files?.[0];
  if (!file) {
    setStatus('Select an encrypted backup file first.', true);
    return;
  }
  try {
    const raw = await readFileTextResilient(file);
    if (version !== restoreVersion) return;
    const validAreas = new Set([...els.savedAreaSelect.options].map((o) => o.value).filter(Boolean));
    const validLessons = new Set(lessons.map((l) => l.id));
    const res = await stageEncryptedRestore(raw, els.passphrase.value, {
      validAreaIds: validAreas,
      validLessonIds: validLessons,
    });
    if (version !== restoreVersion) return;
    if (!res.ok) {
      stagedRestore = null;
      els.restorePreview.hidden = true;
      setStatus(`Restore rejected: ${res.error}`, true);
      return;
    }
    stagedRestore = res;
    els.restorePreviewText.textContent = `Preview (not yet committed): exported ${when(res.preview.exported)} · ${res.preview.practiceCount} practice records · Saved Place: ${res.preview.savedAreaId ? areaName(res.preview.savedAreaId) : 'none'} · Adaptation: ${res.preview.adaptation ? 'ON' : 'OFF'}`;
    els.restoreNotices.textContent = res.notices.join(' ');
    els.restorePreview.hidden = false;
    setStatus('Backup decrypted and staged. Review preview before committing.');
  } catch (err) {
    if (version !== restoreVersion) return;
    stagedRestore = null;
    els.restorePreview.hidden = true;
    setStatus(`Restore failed: ${err.message}`, true);
  }
});

document.getElementById('btn-commit-restore').addEventListener('click', () => {
  if (!stagedRestore) return;
  const prevPersisted = atomicStore.get();
  const committed = commitStagedRestore(atomicStore, stagedRestore);
  if (!committed.ok) {
    setStatus(`Commit failed: ${committed.error}`, true);
    return;
  }
  const latest = atomicStore.get();
  try {
    if (PERSIST_PRIVATE) globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(latest));
  } catch {
    atomicStore.replaceAtomic(prevPersisted);
    setStatus('Browser storage quota exceeded; restore was NOT committed.', true);
    renderAll();
    return;
  }
  state = {
    preferences: latest.preferences,
    practice: latest.practice,
    offerPauseChoice: false,
    sessionUndo: null,
  };
  invalidateRestore();
  setStatus(
    PERSIST_PRIVATE ? 'Encrypted backup restored atomically.' : 'Backup loaded for this session only; it is not saved.',
  );
  renderAll();
});

document.getElementById('btn-cancel-restore').addEventListener('click', () => {
  invalidateRestore();
  setStatus('Staged restore cancelled; live data unchanged.');
});

function syncPracticeChromeLabels() {
  els.resetLearnedBtn.textContent = PRACTICE_EN_STRINGS.settings.resetLearnedButton;
  els.absenceRestartBtn.textContent = PRACTICE_EN_STRINGS.settings.absenceRestartButton;
  els.offerSkipConsentLabel.textContent = PRACTICE_EN_STRINGS.offerPause.consentLabel;
  els.skipFrenchOfferBtn.textContent = PRACTICE_EN_STRINGS.offerPause.skipOfferButton;
  els.frenchOfferPauseIntro.textContent = PRACTICE_EN_STRINGS.offerPause.pauseChoiceIntro;
  els.btnFrenchOfferPauseYes.textContent = PRACTICE_EN_STRINGS.offerPause.pauseYesButton;
  els.btnFrenchOfferPauseNo.textContent = PRACTICE_EN_STRINGS.offerPause.pauseNoButton;
  els.resumeFrenchOffersBtn.textContent = PRACTICE_EN_STRINGS.offerPause.resumeOffersButton;
}

syncPracticeChromeLabels();
renderAll();

// Separate SLE practice track controller (DOM-only APIs: Trusted Types clean, zero innerHTML).
let sleTrackSession = createSleSession();
const sleLevelOptions = SLE_EN_STRINGS.levelLabels;
const sleText = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const sleDraftInput = () => /** @type {HTMLTextAreaElement} */ (document.getElementById('sle-track-draft'));

function resetSleTrackSession() {
  sleTrackSession = createSleSession();
  const d = sleDraftInput();
  if (d) d.value = '';
  sleText('sle-track-status').textContent = '';
  renderSleTrack();
}

// DOM-node instruction renderer (Trusted Types clean, zero innerHTML) with lang="fr" span on official French option.
function setSleInstruction(text) {
  const el = sleText('sle-track-instruction');
  const needle = SLE_FR_STRINGS.aucunDesChoixOfferts;
  const idx = text.indexOf(needle);
  if (idx === -1) {
    el.textContent = text;
    return;
  }
  const span = document.createElement('span');
  span.setAttribute('lang', 'fr');
  span.textContent = needle;
  el.replaceChildren(
    document.createTextNode(text.slice(0, idx)),
    span,
    document.createTextNode(text.slice(idx + needle.length)),
  );
}

function focusSleEl(selector) {
  const el = document.querySelector(selector);
  if (el && typeof el.focus === 'function') el.focus({ preventScroll: true });
}

function dispatchSleTrack(action, clearDraft) {
  sleTrackSession = reduceSleSession(sleTrackSession, action);
  if (clearDraft) sleDraftInput().value = '';
  renderSleTrack();
}

function renderSleTrack() {
  const s = sleTrackSession;
  const strandBox = sleText('sle-track-strands');
  const strandBtns = SLE_TRACK_STRANDS.map((st) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = st.label;
    b.dataset.sleStrand = st.id;
    b.setAttribute('aria-pressed', String(st.id === s.strand));
    if (st.id === s.strand) b.className = 'btn-primary';
    return b;
  });
  strandBox.replaceChildren(...strandBtns);

  const levelBox = sleText('sle-track-levels');
  const levelBtns = sleLevelOptions.map((lv) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = lv.label;
    b.dataset.sleLevel = lv.id;
    b.setAttribute('aria-pressed', String(lv.id === s.level));
    if (lv.id === s.level) b.className = 'btn-primary';
    return b;
  });
  levelBox.replaceChildren(...levelBtns);

  const promptEl = sleText('sle-track-prompt');
  const ctxEl = sleText('sle-track-context');
  const optsBox = sleText('sle-track-options');
  const verdictEl = sleText('sle-track-verdict');
  const ansBox = sleText('sle-track-answer');
  const expEl = sleText('sle-track-explain');
  const draftWrap = sleText('sle-track-draft-wrap');
  const rateRow = sleText('sle-track-rate');
  const resumeBtn = sleText('btn-sle-track-resume');

  if (s.ended) {
    sleText('sle-track-meta').textContent = SLE_EN_STRINGS.meta.pausedOffline;
    setSleInstruction(SLE_EN_STRINGS.endedInstruction);
    ctxEl.textContent = '';
    ctxEl.hidden = true;
    promptEl.textContent = '';
    optsBox.replaceChildren();
    verdictEl.textContent = '';
    ansBox.textContent = '';
    ansBox.hidden = true;
    expEl.textContent = '';
    expEl.hidden = true;
    draftWrap.hidden = true;
    rateRow.hidden = true;
    resumeBtn.hidden = false;
    return;
  }

  const deck = sleTrackDeck(s.strand, s.level);
  const item = deck[s.pos] ?? deck[0];
  resumeBtn.hidden = true;
  rateRow.hidden = false;
  if (!item) {
    sleText('sle-track-meta').textContent = SLE_EN_STRINGS.meta.emptyItems;
    promptEl.textContent = '';
    setSleInstruction(SLE_EN_STRINGS.emptyInstruction);
    ctxEl.textContent = '';
    ctxEl.hidden = true;
    optsBox.replaceChildren();
    verdictEl.textContent = '';
    ansBox.textContent = '';
    ansBox.hidden = true;
    expEl.textContent = '';
    expEl.hidden = true;
    draftWrap.hidden = true;
    rateRow.hidden = true;
    resumeBtn.hidden = true;
    return;
  }

  sleText('sle-track-meta').textContent = SLE_EN_STRINGS.meta.line(
    s.pos + 1,
    deck.length,
    item.level,
    sleTrackKindLabel(item),
  );
  setSleInstruction(sleInstructionFor(item));
  ctxEl.textContent = item.context || '';
  ctxEl.hidden = !item.context;
  promptEl.textContent = item.prompt;
  draftWrap.hidden = item.strand === 'oral';

  if (Array.isArray(item.options)) {
    const btns = item.options.map((opt, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = s.choice === i ? 'sle-choice btn-primary' : 'sle-choice';
      b.setAttribute('data-sle-index', String(i));
      b.setAttribute('aria-pressed', String(s.choice === i));
      b.setAttribute('lang', 'fr');
      b.textContent = `${String.fromCharCode(65 + i)}. ${opt}`;
      return b;
    });
    optsBox.replaceChildren(...btns);
  } else {
    optsBox.replaceChildren();
  }

  if (!s.revealed) {
    verdictEl.textContent = '';
    ansBox.textContent = '';
    ansBox.hidden = true;
    expEl.textContent = '';
    expEl.hidden = true;
  } else {
    const res = sleTrackEvaluate(item, s.choice);
    if (item.strand === 'oral') {
      verdictEl.textContent = SLE_EN_STRINGS.verdicts.oralSelfCheck;
    } else {
      verdictEl.textContent =
        s.choice === null
          ? SLE_EN_STRINGS.verdicts.noneChosen
          : res.correct
            ? SLE_EN_STRINGS.verdicts.correct
            : SLE_EN_STRINGS.verdicts.incorrect;
    }
    ansBox.textContent = res.model;
    ansBox.setAttribute('lang', 'fr');
    ansBox.hidden = false;
    expEl.textContent = res.explain;
    expEl.hidden = false;
  }
}

sleText('sle-track-strands').addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('button[data-sle-strand]') : null;
  if (!b) return;
  const strandVal = b.getAttribute('data-sle-strand') || 'parcours';
  dispatchSleTrack({ type: 'strand', strand: strandVal }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.strandChanged;
  focusSleEl(`#sle-track-strands button[data-sle-strand="${strandVal}"]`);
});
sleText('sle-track-levels').addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('button[data-sle-level]') : null;
  if (!b) return;
  const levelVal = b.getAttribute('data-sle-level') || 'all';
  dispatchSleTrack({ type: 'level', level: levelVal }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.levelChanged;
  focusSleEl(`#sle-track-levels button[data-sle-level="${levelVal}"]`);
});
sleText('sle-track-options').addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('button[data-sle-index]') : null;
  if (!b || sleTrackSession.ended || sleTrackSession.revealed) return;
  const idxVal = b.getAttribute('data-sle-index') || '0';
  dispatchSleTrack({ type: 'choose', index: Number(idxVal) }, false);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.optionSelected;
  focusSleEl(`#sle-track-options button[data-sle-index="${idxVal}"]`);
});
sleText('btn-sle-track-reveal').addEventListener('click', () => {
  if (sleTrackSession.ended) {
    sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.sessionEndedResumeHint;
    return;
  }
  dispatchSleTrack({ type: 'reveal' }, false);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.revealed;
});
sleText('btn-sle-track-skip').addEventListener('click', () => {
  if (sleTrackSession.ended) {
    sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.sessionEndedResumeHint;
    return;
  }
  dispatchSleTrack({ type: 'skip' }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.skippedNeutral;
});
sleText('btn-sle-track-repeat').addEventListener('click', () => {
  dispatchSleTrack({ type: 'rate', rating: 'repeat' }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.ratingNoted;
  focusSleEl('#sle-track-options button');
});
sleText('btn-sle-track-ready').addEventListener('click', () => {
  dispatchSleTrack({ type: 'rate', rating: 'ready' }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.ratingNoted;
  focusSleEl('#sle-track-options button');
});
sleText('btn-sle-track-done').addEventListener('click', () => {
  dispatchSleTrack({ type: 'done' }, true);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.doneEnded;
  focusSleEl('#btn-sle-track-resume');
});
sleText('btn-sle-track-resume').addEventListener('click', () => {
  dispatchSleTrack({ type: 'resume' }, false);
  sleText('sle-track-status').textContent = SLE_EN_STRINGS.statuses.resumed;
  focusSleEl('#sle-track-options button');
});

renderSleTrack();
