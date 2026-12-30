/**
 * P5/P6 Offline Private Workspace Controller (OS-1.0-rc8).
 * Locks down all outbound network primitives immediately on boot before running UI logic.
 * Zero network calls, zero draft persistence, staged encrypted backup/restore.
 */
import { lockDownPrivateNetwork } from './runtime-lockdown.mjs';
lockDownPrivateNetwork(globalThis);

import {
  createPrivateState,
  recordPracticeAction,
  toggleAdaptation,
  undoLastSessionAction,
  checkLongAbsence,
  erasePrivateData,
} from '/lib/practice.mjs';
import {
  encryptPrivateExport,
  stageEncryptedRestore,
  commitStagedRestore,
} from '/lib/crypto-backup.mjs';
import { createAtomicStore } from '/lib/storage.mjs';
import { BUNDLED_LESSONS } from '/lib/lessons.mjs';
import { verifyAuthorityWebCrypto, sha256HexWeb, validateSnapshotWeb, projectSnapshot } from '/schema3/web-verify.mjs';
import { parseStrictJson } from '/schema3/jcs.mjs';
import { PINNED_KEYS, CLOCK_MODE, FIXTURE_CLOCK_ISO } from '/pinned-key.mjs';

const STORAGE_KEY = 'omniscope_private_v1';

let lessons = [...BUNDLED_LESSONS];
let importedManifest = null;
let importedBundle = null;
let importedClockIso = null;
let stagedRestore = null;

function loadInitialPersisted() {
  const fresh = createPrivateState();
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const parsed = parseStrictJson(raw, 131_072);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') return fresh;
    return {
      preferences: parsed.value.preferences || fresh.preferences,
      practice: Array.isArray(parsed.value.practice) ? parsed.value.practice : [],
      offerPauseChoice: false,
      sessionUndo: null,
    };
  } catch {
    return fresh;
  }
}

let state = loadInitialPersisted();
const atomicStore = createAtomicStore({
  preferences: state.preferences,
  practice: state.practice,
});

function persistState() {
  const committed = atomicStore.replaceAtomic({
    preferences: state.preferences,
    practice: state.practice,
  });
  if (!committed.ok) {
    setStatus(committed.error, true);
    return false;
  }
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(atomicStore.get()));
  } catch {
    setStatus('Browser storage quota exceeded; previous state kept in memory.', true);
    return false;
  }
  return true;
}

const els = {
  status: document.getElementById('status-live'),
  absenceBanner: document.getElementById('absence-banner'),
  pauseBanner: document.getElementById('pause-banner'),
  undoBtn: document.getElementById('btn-undo'),
  skipBtn: document.getElementById('btn-skip'),
  levelFilter: document.getElementById('level-filter'),
  lessonSelect: document.getElementById('lesson-select'),
  lessonPrompt: document.getElementById('lesson-prompt'),
  lessonMeta: document.getElementById('lesson-meta'),
  draftInput: document.getElementById('draft-input'),
  modelBox: document.getElementById('model-box'),
  chkAdaptation: document.getElementById('chk-adaptation'),
  practiceSummary: document.getElementById('practice-summary'),
  practiceHistory: document.getElementById('practice-history'),
  savedAreaSelect: document.getElementById('saved-area-select'),
  savedAreaStatus: document.getElementById('saved-area-status'),
  snapshotFile: document.getElementById('snapshot-file'),
  snapshotStatus: document.getElementById('snapshot-status'),
  privatePlaceList: document.getElementById('private-place-list'),
  passphrase: document.getElementById('backup-passphrase'),
  restoreFile: document.getElementById('restore-file'),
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
  els.lessonSelect.replaceChildren(...pool.map((l) => {
    const opt = document.createElement('option');
    opt.value = l.id;
    opt.textContent = `${l.id} (${l.level})`;
    if (l.id === currentId) opt.selected = true;
    return opt;
  }));
  const active = pool.find((l) => l.id === els.lessonSelect.value) || pool[0];
  els.lessonPrompt.textContent = active.prompt;
  els.lessonMeta.textContent = `Level: ${active.level} · ${active.credit}`;
  els.modelBox.textContent = `Model answer: ${active.model}`;
  els.modelBox.hidden = true;
}

function renderPracticeHistory() {
  if (!els.practiceHistory) return;
  if (!state.practice.length) {
    els.practiceHistory.replaceChildren(textEl('p', 'No completed lessons recorded yet.', 'meta'));
    return;
  }
  const ul = document.createElement('ul');
  for (const row of [...state.practice].reverse()) {
    ul.appendChild(textEl('li', `${row.lessonId} — ${row.rating} (${row.last})`, 'meta'));
  }
  els.practiceHistory.replaceChildren(ul);
}

function renderPrivatePlace() {
  const saved = state.preferences.savedAreaId || '';
  els.savedAreaSelect.value = saved;
  els.savedAreaStatus.textContent = saved
    ? `Saved locally: ${saved} (never transmitted)`
    : 'No saved Place set.';

  if (!importedBundle || !importedManifest) {
    els.privatePlaceList.replaceChildren(textEl('p', 'No verified public snapshot imported in this session.', 'meta'));
    return;
  }
  if (!saved) {
    els.privatePlaceList.replaceChildren(textEl('p', 'Select a Saved Place above to filter the imported snapshot locally.', 'meta'));
    return;
  }
  const evalClock = importedClockIso || (CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO ? FIXTURE_CLOCK_ISO : nowUtcSec());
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
  const matched = proj.place.map((evId) => bestByEvent.get(evId)).filter(Boolean);
  els.privatePlaceList.replaceChildren(...(matched.length
    ? matched.map((r) => {
      const card = document.createElement('article');
      card.className = 'card';
      card.appendChild(textEl('h3', r.title));
      card.appendChild(textEl('p', `Published: ${r.published} · Origin: ${r.originId}`, 'meta'));
      card.appendChild(textEl('p', r.summary));
      return card;
    })
    : [textEl('p', 'No confirmed observations match your Saved Place in this verified snapshot.', 'meta')]));
}

function renderAll() {
  els.undoBtn.disabled = !state.sessionUndo;
  els.chkAdaptation.checked = Boolean(state.preferences.adaptation);
  els.pauseBanner.hidden = !state.offerPauseChoice;
  els.absenceBanner.hidden = !checkLongAbsence(state, nowUtcSec());
  els.practiceSummary.textContent = `Completed lessons: ${state.practice.length}/${lessons.length} · Adaptation: ${state.preferences.adaptation ? 'ON' : 'OFF'} · Paused: ${state.preferences.paused ? 'Yes' : 'No'}`;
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
    const tab = btn.getAttribute('data-tab');
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    document.getElementById('view-practice').hidden = tab !== 'practice';
    document.getElementById('view-place').hidden = tab !== 'place';
    document.getElementById('view-backup').hidden = tab !== 'backup';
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
  state = recordPracticeAction(state, { type: 'done', lessonId, rating, nowIso: nowUtcSec() });
  persistState();
  setStatus(`Saved local self-rating (${rating}) for ${lessonId}. Draft cleared.`);
  renderAll();
}

document.getElementById('btn-rate-repeat').addEventListener('click', () => finishLesson('repeat'));
document.getElementById('btn-rate-ready').addEventListener('click', () => finishLesson('ready'));

document.getElementById('btn-skip-lesson').addEventListener('click', () => {
  els.draftInput.value = '';
  state = recordPracticeAction(state, { type: 'skip', lessonId: els.lessonSelect.value });
  persistState();
  setStatus('Lesson skipped.');
  renderAll();
});

document.getElementById('btn-pause-yes').addEventListener('click', () => {
  state = recordPracticeAction(state, { type: 'pause' });
  persistState();
  setStatus('Practice prompts paused locally.');
  renderAll();
});

document.getElementById('btn-pause-no').addEventListener('click', () => {
  state.offerPauseChoice = false;
  renderAll();
});

els.chkAdaptation.addEventListener('change', () => {
  state = toggleAdaptation(state, els.chkAdaptation.checked);
  persistState();
  setStatus(els.chkAdaptation.checked ? 'Local adaptation enabled.' : 'Local adaptation disabled and skip counter reset.');
  renderAll();
});

els.undoBtn.addEventListener('click', () => {
  state = undoLastSessionAction(state);
  persistState();
  setStatus('Reverted last session action.');
  renderAll();
});

document.getElementById('btn-erase').addEventListener('click', () => {
  els.draftInput.value = '';
  state = erasePrivateData();
  stagedRestore = null;
  els.restorePreview.hidden = true;
  persistState();
  setStatus('All local private preferences and practice records erased.');
  renderAll();
});

els.savedAreaSelect.addEventListener('change', () => {
  const val = els.savedAreaSelect.value;
  state.sessionUndo = {
    preferences: { ...state.preferences },
    practice: state.practice.map((r) => ({ ...r })),
    offerPauseChoice: Boolean(state.offerPauseChoice),
  };
  if (val) state.preferences.savedAreaId = val;
  else delete state.preferences.savedAreaId;
  persistState();
  setStatus(val ? `Saved Place updated locally to ${val}.` : 'Saved Place cleared.');
  renderAll();
});

els.snapshotFile.addEventListener('change', async () => {
  const file = els.snapshotFile.files?.[0];
  if (!file) return;
  try {
    const raw = await file.text();
    const parsed = parseStrictJson(raw, 640_000);
    if (!parsed.ok) throw new Error(parsed.error);
    const { authorityRaw, manifestRaw, bundleRaw, fixtureClock } = parsed.value;
    const evalClock = fixtureClock || (CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO ? FIXTURE_CLOCK_ISO : nowUtcSec());
    const authRes = await verifyAuthorityWebCrypto(authorityRaw, PINNED_KEYS, evalClock, { expectedSpec: 'OS-1.0-rc8' });
    if (!authRes.ok) throw new Error(authRes.error);
    if (authRes.statement.state !== 'active') throw new Error('Imported AuthorityStatement is suspended');
    if ((await sha256HexWeb(manifestRaw)) !== authRes.statement.currentManifestSha256) {
      throw new Error('Manifest SHA-256 mismatch');
    }
    const snap = await validateSnapshotWeb(manifestRaw, bundleRaw);
    if (!snap.ok) throw new Error(snap.error);
    if (snap.manifest.generation !== authRes.statement.currentGeneration || snap.manifest.epoch !== authRes.statement.epoch) {
      throw new Error('Manifest generation/epoch mismatch against AuthorityStatement');
    }

    importedManifest = snap.manifest;
    importedBundle = snap.bundle;
    importedClockIso = evalClock;
    if (Array.isArray(importedBundle.lessons) && importedBundle.lessons.length > 0) {
      lessons = importedBundle.lessons;
    }
    els.snapshotStatus.textContent = `Verified imported snapshot gen=${snap.manifest.generation} (epoch ${snap.manifest.epoch}).`;
    setStatus('Imported public snapshot verified locally via Web Crypto Ed25519 + full Schema 3 validator.');
    renderAll();
  } catch (err) {
    importedManifest = null;
    importedBundle = null;
    importedClockIso = null;
    els.snapshotStatus.textContent = `Rejected snapshot: ${err.message}`;
    setStatus(`Snapshot import rejected: ${err.message}`, true);
    renderPrivatePlace();
  }
});

document.getElementById('btn-export-backup').addEventListener('click', async () => {
  try {
    const envelope = await encryptPrivateExport({
      schema: 1,
      spec: 'OS-1.0-rc8',
      exported: nowUtcSec(),
      preferences: state.preferences,
      practice: state.practice,
    }, els.passphrase.value);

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

document.getElementById('btn-stage-restore').addEventListener('click', async () => {
  const file = els.restoreFile.files?.[0];
  if (!file) {
    setStatus('Select an encrypted backup file first.', true);
    return;
  }
  try {
    const raw = await file.text();
    const validAreas = new Set([...els.savedAreaSelect.options].map((o) => o.value).filter(Boolean));
    const validLessons = new Set(lessons.map((l) => l.id));
    const res = await stageEncryptedRestore(raw, els.passphrase.value, {
      validAreaIds: validAreas,
      validLessonIds: validLessons,
    });
    if (!res.ok) {
      stagedRestore = null;
      els.restorePreview.hidden = true;
      setStatus(`Restore rejected: ${res.error}`, true);
      return;
    }
    stagedRestore = res;
    els.restorePreviewText.textContent =
      `Preview (not yet committed): exported ${res.preview.exported} · ${res.preview.practiceCount} practice records · Saved Place: ${res.preview.savedAreaId ?? 'none'} · Adaptation: ${res.preview.adaptation ? 'ON' : 'OFF'}`;
    els.restoreNotices.textContent = res.notices.join(' ');
    els.restorePreview.hidden = false;
    setStatus('Backup decrypted and staged. Review preview before committing.');
  } catch (err) {
    stagedRestore = null;
    els.restorePreview.hidden = true;
    setStatus(`Restore failed: ${err.message}`, true);
  }
});

document.getElementById('btn-commit-restore').addEventListener('click', () => {
  if (!stagedRestore) return;
  const committed = commitStagedRestore(atomicStore, stagedRestore);
  if (!committed.ok) {
    setStatus(`Commit failed: ${committed.error}`, true);
    return;
  }
  const latest = atomicStore.get();
  state = {
    preferences: latest.preferences,
    practice: latest.practice,
    offerPauseChoice: false,
    sessionUndo: null,
  };
  stagedRestore = null;
  els.restorePreview.hidden = true;
  persistState();
  setStatus('Encrypted backup restored atomically.');
  renderAll();
});

document.getElementById('btn-cancel-restore').addEventListener('click', () => {
  stagedRestore = null;
  els.restorePreview.hidden = true;
  setStatus('Staged restore cancelled; live data unchanged.');
});

renderAll();
