/**
 * P3/P4 Stateless-User Public PWA Controller (OS-1.0-rc8).
 * - Fetches ONLY documented static paths (/public/authority.json, /public/current.json,
 *   /public/manifests/{gen}.json, /public/bundles/{gen}.json) with zero user-dependent parameters.
 * - Persists ONLY uniform public schema 3 sync/revocation state (zero personal data).
 * - Runs full Web Crypto Ed25519 + Schema 3 structural validation + sync-core anti-rollback/epoch-floor
 *   + deterministic P1/RC8 projection (projectSnapshot).
 */

import { applyRefreshWeb, migrateLegacyCache, openOffline, storageFailureMessage } from './client/web-sync.mjs';
import { CLOCK_MODE, FIXTURE_CLOCK_ISO, PINNED_KEYS } from './pinned-key.mjs';
import { parseStrictJson } from './schema3/jcs.mjs';
import { projectSnapshot, verifyAuthorityWebCrypto } from './schema3/web-verify.mjs';

const SYNC_STORAGE_KEY = 'omniscope_public_sync_v3';

// Trusted Types: the CSP rejects strings at script sinks. This policy admits only the service
// worker and the globe's worker; there is no HTML or script policy, so those sinks throw.
const SCRIPT_URLS = new Set(['sw.js', 'vendor/maplibre-gl-worker.mjs'].map((p) => new URL(p, document.baseURI).href));
/** @type {any} */ (globalThis).trustedTypes?.createPolicy('default', {
  createScriptURL: (/** @type {string} */ value) => {
    const href = new URL(value, document.baseURI).href;
    return SCRIPT_URLS.has(href) ? href : null;
  },
});

const els = {
  status: document.getElementById('status-live'),
  worldList: document.getElementById('world-list'),
  disputedList: document.getElementById('disputed-list'),
  forecastList: document.getElementById('forecast-list'),
  placeList: document.getElementById('place-list'),
  placeContext: document.getElementById('place-context'),
  placeForecastList: document.getElementById('place-forecast-list'),
  areaSelect: /** @type {HTMLSelectElement} */ (document.getElementById('area-select')),
  coverageList: document.getElementById('coverage-list'),
  sourcesList: document.getElementById('sources-list'),
  refreshBtn: document.getElementById('btn-refresh'),
  exportBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-export-bundle')),
  returnNowBtn: document.getElementById('btn-return-now'),
  stage: document.getElementById('globe-stage'),
  zoomInBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-zoom-in')),
  zoomOutBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-zoom-out')),
  wholeWorldBtn: /** @type {HTMLButtonElement} */ (document.getElementById('btn-whole-world')),
  fixtureNotice: document.getElementById('fixture-notice'),
  globeMap: document.getElementById('globe-map'),
  globeNote: document.getElementById('globe-note'),
};

let verifiedPacket = null;

// The globe loads after the list and is optional: if it fails, only the stage is removed.
let globe = null;
let globeEvents = [];
// Reports listed for the chosen place; the World list is capped, so some are only here.
let globePlaceEvents = [];
let globeAreas = new Map();
let globeAreaId = null;
let globeStarted = false;

function drawGlobe() {
  const listed = new Set(globeEvents.map((e) => e.id));
  const events = [...globeEvents, ...globePlaceEvents.filter((e) => !listed.has(e.id))];
  globe?.setEvents(events, globeAreas);
  const elsewhere = events.filter((e) => !e.areaIds.some((id) => globe?.hasAnchor(id))).length;
  els.globeNote.textContent = !events.length
    ? 'No events to show'
    : elsewhere
      ? `${elsewhere} worldwide or unplaced — see the list`
      : '';
}

function updateGlobe(events, areaMap = globeAreas) {
  globeEvents = events;
  globeAreas = areaMap;
  drawGlobe();
}

// Open every card behind a marker, in the view that lists most of them.
function showCards(reportIds) {
  const wanted = new Set(reportIds);
  const cards = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.card'))].filter((c) =>
    wanted.has(c.dataset.reportId),
  );
  const count = (view) => new Set(cards.filter((c) => view.contains(c)).map((c) => c.dataset.reportId)).size;
  const views = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[id^="view-"]'))];
  const current = views.find((v) => !v.hidden);
  const best = views.reduce((a, b) => (count(b) > count(a) ? b : a), current);
  if (best !== current) {
    /** @type {HTMLElement} */ (document.querySelector(`[data-tab="${best.id.slice('view-'.length)}"]`)).click();
  }
  const shown = cards.filter((c) => best.contains(c));
  if (!shown.length) return;
  for (const card of shown) card.querySelector('details').open = true;
  if (wanted.size > 1) els.globeNote.textContent = `${wanted.size} reports here — opened in the list.`;
  shown[0].tabIndex = -1;
  shown[0].scrollIntoView({ block: 'start' });
  shown[0].focus({ preventScroll: true });
}

const GENERATION_RE = /^[0-9a-f]{32}$/;

// The globe is decoration over the complete card list (ADR-003): start it
// after window load settles so its parse cost never blocks first briefing.
// Assets are uniform SW-precached shell files; fetching is unchanged.
let globeScheduled = false;
let globeRetryPending = false;
function scheduleGlobe() {
  if (globeStarted) {
    globeRetryPending = true;
    return;
  }
  if (globeScheduled) return;
  globeScheduled = true;
  const kick = () => {
    globalThis.setTimeout(() => {
      void startGlobe();
    }, 4500);
  };
  if (document.readyState === 'complete') kick();
  else globalThis.addEventListener('load', kick, { once: true });
}

async function startGlobe() {
  if (globeStarted) return;
  globeStarted = true;
  try {
    const { createGlobe } = await import('./globe/globe.mjs');
    globe = await createGlobe(els.globeMap, {
      onSelect: (areaId, ids) => {
        globe.focusArea(areaId);
        showCards(ids);
      },
    });
    updateGlobe(globeEvents);
    if (globeAreaId) globe.focusArea(globeAreaId);
    els.stage.dataset.state = 'ready';
    els.zoomInBtn.disabled = false;
    els.zoomOutBtn.disabled = false;
    els.wholeWorldBtn.disabled = false;
  } catch (err) {
    try {
      globe?.remove?.();
    } catch {}
    globe = null;
    globeStarted = false;
    globeScheduled = false;
    if (globeRetryPending) {
      globeRetryPending = false;
      scheduleGlobe();
    }
    els.stage.dataset.state = 'unavailable';
    els.globeNote.textContent = '3D globe unavailable on this device — the list below has everything.';
    console.warn('Globe unavailable:', err);
  }
}

function setVerifiedPacket(packet) {
  verifiedPacket = packet;
  if (els.exportBtn) els.exportBtn.disabled = !packet;
}

function currentClockIso() {
  if (CLOCK_MODE === 'fixture' && FIXTURE_CLOCK_ISO) return FIXTURE_CLOCK_ISO;
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function loadSyncState() {
  try {
    const raw = globalThis.localStorage?.getItem(SYNC_STORAGE_KEY);
    if (!raw) return migrateLegacyCache(null).state;
    const parsed = parseStrictJson(raw, 768_000);
    if (!parsed.ok) return migrateLegacyCache(null).state;
    return migrateLegacyCache(parsed.value).state;
  } catch {
    return migrateLegacyCache(null).state;
  }
}

function isStoredStateNewer(stored, candidate, verifiedFrom) {
  if (stored.localEpochFloor > candidate.localEpochFloor) return true;
  if (stored.localEpochFloor < candidate.localEpochFloor) return false;
  const sMs = stored.lastAuthorityIssued ? Date.parse(stored.lastAuthorityIssued) : -Infinity;
  const cMs = candidate.lastAuthorityIssued ? Date.parse(candidate.lastAuthorityIssued) : -Infinity;
  if (sMs > cMs) return true;
  if (sMs === cMs && stored.pending && !candidate.pending) {
    // Only finish the exact non-suspended hold used as the verified refresh input.
    return !(
      verifiedFrom?.pending &&
      stored.suspendedAt === null &&
      stored.suspendedEpoch === null &&
      JSON.stringify(stored) === JSON.stringify(verifiedFrom)
    );
  }
  return false;
}

function saveSyncState(candidate, verifiedFrom = null) {
  const latest = loadSyncState();
  if (isStoredStateNewer(latest, candidate, verifiedFrom)) {
    return { ok: false, superseded: true, state: latest };
  }
  try {
    globalThis.localStorage?.setItem(SYNC_STORAGE_KEY, JSON.stringify(candidate));
    return { ok: true, superseded: false, state: candidate };
  } catch (err) {
    return {
      ok: false,
      superseded: false,
      error: storageFailureMessage(err),
      state: candidate,
    };
  }
}

function textEl(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

const REACH_LABELS = ['Single site', 'Local', 'National', 'Global'];
const DOMAIN_LABELS = { hazards: 'Hazards', publicAffairs: 'Public affairs' };
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
// Guarded (qqz V1 defense-in-depth): a malformed cached timestamp must
// render as unknown instead of throwing RangeError and wedging the page.
const when = (iso) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? DATE_FORMAT.format(d) : 'unknown date';
};
let sourceLabels = new Map();
const sourceName = (id) => sourceLabels.get(id) ?? 'Unlisted source';

function renderReportCard(report, areaMap, decisionList, asmtByReportId) {
  const art = document.createElement('article');
  art.className = 'card';
  art.dataset.reportId = report.id;
  art.appendChild(textEl('h3', report.title));

  const badges = document.createElement('div');
  badges.className = 'badges';
  badges.appendChild(textEl('span', DOMAIN_LABELS[report.domain] ?? report.domain, 'badge'));
  badges.appendChild(textEl('span', `Impact ${report.impact}/3`, report.impact >= 3 ? 'badge badge--high' : 'badge'));
  badges.appendChild(textEl('span', `Scope: ${REACH_LABELS[report.reach] || report.reach}`, 'badge'));
  art.appendChild(badges);

  const areaLabels = report.areaIds.map((id) => areaMap.get(id)?.label || id).join(', ');
  art.appendChild(
    textEl(
      'p',
      `Place: ${areaLabels} · Published: ${when(report.published)} · Until: ${when(report.expires)} · Status: ${report.issuerState}`,
      'meta',
    ),
  );
  art.appendChild(textEl('p', `Why it matters: ${report.reason}`));
  art.appendChild(textEl('p', report.summary));

  if (report.areaIds.some((id) => globe?.hasAnchor(id) ?? areaMap.get(id)?.level !== 'world')) {
    art.dataset.anchored = 'true';
    const show = textEl('button', 'Show on globe', 'show-on-globe');
    show.type = 'button';
    // Inline Lucide map-pin (H8), built with DOM APIs so no string sink is used.
    const pin = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    pin.setAttribute('class', 'icon');
    pin.setAttribute('data-icon', 'map-pin');
    pin.setAttribute('viewBox', '0 0 24 24');
    pin.setAttribute('fill', 'none');
    pin.setAttribute('stroke', 'currentColor');
    pin.setAttribute('stroke-width', '2');
    pin.setAttribute('stroke-linecap', 'round');
    pin.setAttribute('stroke-linejoin', 'round');
    pin.setAttribute('aria-hidden', 'true');
    pin.setAttribute('focusable', 'false');
    const pinPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pinPath.setAttribute(
      'd',
      'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0',
    );
    const pinDot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    pinDot.setAttribute('cx', '12');
    pinDot.setAttribute('cy', '10');
    pinDot.setAttribute('r', '3');
    pin.append(pinPath, pinDot);
    show.prepend(pin);
    show.addEventListener('click', () => {
      globe?.focusArea(report.areaIds[0]);
      els.stage.scrollIntoView({ block: 'start' });
    });
    art.appendChild(show);
  }

  const details = document.createElement('details');
  const sum = textEl('summary', 'Details, evidence & options');
  details.appendChild(sum);
  const asmt = asmtByReportId?.get(report.id);
  if (asmt) {
    details.appendChild(textEl('p', `Verification basis (${asmt.basis}): ${asmt.rationale}`, 'meta'));
  }
  if (report.verbatimAlert) {
    details.appendChild(
      textEl(
        'p',
        CLOCK_MODE === 'fixture'
          ? 'Verbatim synthetic fixture text (NOT an official warning — simulated preview):'
          : 'Verbatim official warning:',
        'meta',
      ),
    );
    details.appendChild(textEl('pre', report.verbatimAlert, 'verbatim'));
  }
  details.appendChild(textEl('p', `Source: ${sourceName(report.sourceId)} · Citation: ${report.url}`, 'meta'));
  const relDecs = decisionList.filter((d) => d.eventId === report.eventId);
  for (const dec of relDecs) {
    details.appendChild(textEl('p', `Sourced options (next check ${when(dec.nextCheck)}):`, 'meta'));
    const ul = document.createElement('ul');
    for (const opt of [...dec.options, 'Wait for the next update', 'Do nothing']) {
      ul.appendChild(textEl('li', opt));
    }
    details.appendChild(ul);
  }
  art.appendChild(details);
  return art;
}

function clearViews() {
  els.worldList.replaceChildren();
  els.disputedList.replaceChildren();
  els.forecastList.replaceChildren();
  els.placeList.replaceChildren();
  els.placeContext.replaceChildren();
  els.placeForecastList.replaceChildren();
  els.coverageList.replaceChildren();
  els.sourcesList.replaceChildren();
  globePlaceEvents = [];
  updateGlobe([]);
}

function renderProjected(manifest, bundle, nowIso) {
  sourceLabels = new Map(manifest.sources.map((s) => [s.id, s.label]));
  const areaMap = new Map(bundle.areas.map((a) => [a.id, a]));
  const asmtByReportId = new Map(bundle.assessments.map((a) => [a.reportId, a]));
  const rootArea = bundle.areas.find((a) => a.level === 'world')?.id || bundle.areas[0].id;
  const worldProj = projectSnapshot(manifest, bundle, nowIso, rootArea);
  if (!worldProj.ok) {
    clearViews();
    els.status.className = 'banner banner--warn';
    els.status.textContent = `Projection failed: ${worldProj.error}`;
    return;
  }
  if (worldProj.unknownTime) {
    clearViews();
    els.status.className = 'banner banner--warn';
    els.status.textContent =
      'Device clock is more than 5 minutes behind AuthorityStatement.issued — briefing display held.';
    return;
  }

  // Latest tips per event for clean card lookup
  const bestReportByEvent = new Map();
  for (const r of bundle.reports) {
    const cur = bestReportByEvent.get(r.eventId);
    if (!cur || r.revision > cur.revision || (r.revision === cur.revision && r.impact > cur.impact)) {
      bestReportByEvent.set(r.eventId, r);
    }
  }

  const worldReports = worldProj.world.map((evId) => bestReportByEvent.get(evId)).filter(Boolean);
  const disputedReports = worldProj.disputed.map((evId) => bestReportByEvent.get(evId)).filter(Boolean);
  const reportById = new Map(bundle.reports.map((r) => [r.id, r]));
  const forecastReports = worldProj.forecast.map((repId) => reportById.get(repId)).filter(Boolean);

  els.worldList.replaceChildren(
    ...(worldReports.length
      ? worldReports.map((r) => renderReportCard(r, areaMap, worldProj.decisions, asmtByReportId))
      : [textEl('p', 'No confirmed observations in current scope.')]),
  );
  els.disputedList.replaceChildren(
    ...(disputedReports.length
      ? disputedReports.map((r) => renderReportCard(r, areaMap, [], asmtByReportId))
      : [textEl('p', 'No active disputed signals.')]),
  );
  els.forecastList.replaceChildren(
    ...(forecastReports.length
      ? forecastReports.map((r) => renderReportCard(r, areaMap, [], asmtByReportId))
      : [textEl('p', 'No current forecasts.')]),
  );

  updateGlobe(
    [
      ...worldReports.map((r) => ({ id: r.id, areaIds: r.areaIds, impact: r.impact, status: 'confirmed' })),
      ...disputedReports.map((r) => ({ id: r.id, areaIds: r.areaIds, impact: r.impact, status: 'disputed' })),
      ...forecastReports.map((r) => ({ id: r.id, areaIds: r.areaIds, impact: r.impact, status: 'forecast' })),
    ],
    areaMap,
  );
  scheduleGlobe();

  els.areaSelect.replaceChildren(
    ...bundle.areas.map((a) => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = `${a.label} (${a.level})`;
      return opt;
    }),
  );

  const placeProjCache = new Map();
  const renderPlace = () => {
    const sel = els.areaSelect.value || rootArea;
    let placeProj = placeProjCache.get(sel);
    if (!placeProj) {
      placeProj = projectSnapshot(manifest, bundle, nowIso, sel);
      placeProjCache.set(sel, placeProj);
    }
    if (!placeProj.ok || placeProj.unknownTime) {
      els.placeList.replaceChildren(textEl('p', 'Place view unavailable.'));
      els.placeContext.replaceChildren();
      els.placeForecastList.replaceChildren();
      globePlaceEvents = [];
      drawGlobe();
      return;
    }
    const matched = placeProj.place.map((evId) => bestReportByEvent.get(evId)).filter(Boolean);
    els.placeList.replaceChildren(
      ...(matched.length
        ? matched.map((r) => renderReportCard(r, areaMap, placeProj.decisions, asmtByReportId))
        : [textEl('p', 'No matching confirmed observations in this area. Check coverage under Sources.')]),
    );
    const wider = placeProj.context.map((evId) => bestReportByEvent.get(evId)).filter(Boolean);
    els.placeContext.replaceChildren(
      ...(wider.length
        ? [
            textEl('h3', 'Notices for a wider area'),
            textEl('p', 'Issued for a region that contains this place. They may not affect it.', 'meta'),
            ...wider.map((r) => renderReportCard(r, areaMap, placeProj.decisions, asmtByReportId)),
          ]
        : []),
    );
    const placeForecasts = placeProj.forecast.map((repId) => reportById.get(repId)).filter(Boolean);
    els.placeForecastList.replaceChildren(
      ...(placeForecasts.length
        ? placeForecasts.map((r) => renderReportCard(r, areaMap, [], asmtByReportId))
        : [textEl('p', 'No current forecasts for this place.')]),
    );
    globePlaceEvents = [...matched, ...wider].map((r) => ({
      id: r.id,
      areaIds: r.areaIds,
      impact: r.impact,
      status: 'confirmed',
    }));
    drawGlobe();
  };
  els.areaSelect.onchange = () => {
    renderPlace();
    globeAreaId = els.areaSelect.value;
    globe?.focusArea(globeAreaId);
  };
  renderPlace();

  els.coverageList.replaceChildren(
    ...manifest.coverage.map((c) => {
      const lbl = c.completeness === 'partial' ? 'Limited coverage' : c.completeness;
      return textEl(
        'p',
        `${sourceName(c.sourceId)} · ${areaMap.get(c.areaId)?.label || c.areaId} · ${DOMAIN_LABELS[c.domain] ?? c.domain}: ${c.state} (${lbl})`,
        'meta',
      );
    }),
  );
  els.sourcesList.replaceChildren(
    ...manifest.sources.map((s) => textEl('p', `${s.label} — ${s.credit} (${s.rightsURL})`, 'meta')),
  );
}

async function fetchStaticText(path) {
  const res = await fetch(path, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: path === 'public/authority.json' || path === 'public/current.json' ? 'no-store' : 'default',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res.text();
}

async function loadBriefing() {
  const nowIso = currentClockIso();
  const modeLabel = CLOCK_MODE === 'fixture' ? 'Synthetic fixture preview' : 'Local live dry-run (real UTC clock)';
  let state = loadSyncState();

  try {
    // 1. Fetch AuthorityStatement and current Manifest in parallel for LCP speed,
    //    but ALWAYS authenticate AuthorityStatement FIRST and durably commit any
    //    suspension or epoch advance BEFORE touching Manifest or fetching Bundle (P2-30).
    const [authSettled, manSettled] = await Promise.allSettled([
      fetchStaticText('public/authority.json'),
      fetchStaticText('public/current.json'),
    ]);
    if (authSettled.status !== 'fulfilled') throw authSettled.reason;
    const authorityRaw = authSettled.value;
    const preAuth = await verifyAuthorityWebCrypto(authorityRaw, PINNED_KEYS, nowIso, { expectedSpec: 'OS-1.0-rc8' });

    // Re-read latest persisted state to avoid clobbering concurrent suspension/epoch writes.
    state = loadSyncState();

    if (preAuth.ok) {
      const auth = preAuth.statement;
      // Durably commit authenticated suspension or epoch advance BEFORE touching manifest/bundle!
      if (auth.state === 'suspended' || auth.epoch > state.localEpochFloor) {
        const preCommit = await applyRefreshWeb(state, {
          authorityRaw,
          keys: PINNED_KEYS,
          nowIso,
          expectedSpec: 'OS-1.0-rc8',
        });
        const savedPre = saveSyncState(preCommit.state);
        state = savedPre.state;
        if (auth.state === 'suspended') {
          clearViews();
          setVerifiedPacket(null);
          els.status.className = 'banner banner--warn';
          els.status.textContent = savedPre.error
            ? `Briefing suspended — ${savedPre.error}`
            : 'Briefing suspended by authority — display held until trusted recovery.';
          return;
        }
        clearViews();
        setVerifiedPacket(null);
      }
    }

    let manifestRaw = null;
    let bundleRaw = null;
    let priorManifestRaw = null;
    let priorBundleRaw = null;

    if (preAuth.ok && preAuth.statement.state === 'active') {
      if (manSettled.status !== 'fulfilled') throw manSettled.reason;
      manifestRaw = manSettled.value;
      const manPeek = parseStrictJson(manifestRaw, 64_000);
      // Pre-auth peek: generation/prior reach fetch paths before signature
      // verification, so only canonical 32-hex IDs may ever be interpolated.
      if (
        manPeek.ok &&
        manPeek.value &&
        typeof manPeek.value.generation === 'string' &&
        GENERATION_RE.test(manPeek.value.generation)
      ) {
        const fetches = [fetchStaticText(`public/bundles/${manPeek.value.generation}.json`)];
        const hasPrior =
          manPeek.value.mode === 'regular' &&
          typeof manPeek.value.prior === 'string' &&
          GENERATION_RE.test(manPeek.value.prior);
        if (hasPrior) {
          fetches.push(fetchStaticText(`public/manifests/${manPeek.value.prior}.json`));
          fetches.push(fetchStaticText(`public/bundles/${manPeek.value.prior}.json`));
        }
        const results = await Promise.all(fetches);
        bundleRaw = results[0];
        if (hasPrior) {
          priorManifestRaw = results[1];
          priorBundleRaw = results[2];
        }
      }
    }

    // Re-read latest persisted state right before committing so a slow tab never undoes a newer suspension.
    state = loadSyncState();
    /** @type {{ ok: boolean, state: any, error?: string, unknownTime?: boolean, suspended?: boolean }} */
    const res = await applyRefreshWeb(state, {
      authorityRaw,
      manifestRaw,
      bundleRaw,
      priorManifestRaw,
      priorBundleRaw,
      keys: PINNED_KEYS,
      nowIso,
      expectedSpec: 'OS-1.0-rc8',
    });

    const saved = saveSyncState(res.state, res.ok && !res.suspended ? state : null);
    state = saved.state;
    if (saved.superseded) {
      const offline = openOffline(state, nowIso);
      if (offline.blocked) {
        clearViews();
        setVerifiedPacket(null);
        els.status.className = 'banner banner--warn';
        els.status.textContent = `Briefing held (${offline.reason}) — a newer revocation is active in another tab.`;
      } else {
        els.status.className = 'banner banner--warn';
        els.status.textContent = `${modeLabel} · Newer state stored by another tab; showing verified snapshot from ${when(offline.manifest.issued)}`;
        renderProjected(offline.manifest, offline.bundle, nowIso);
      }
      return;
    }

    if (!res.ok) {
      setVerifiedPacket(null);
      const offline = openOffline(state, nowIso);
      if (!offline.blocked && !res.unknownTime) {
        els.status.className = 'banner banner--warn';
        els.status.textContent = `${modeLabel} · Update rejected (${res.error}); showing prior verified snapshot from ${when(offline.manifest.issued)}`;
        renderProjected(offline.manifest, offline.bundle, nowIso);
      } else {
        clearViews();
        els.status.className = 'banner banner--warn';
        els.status.textContent = `Public briefing held: ${res.error}`;
      }
      return;
    }

    if (res.suspended) {
      clearViews();
      setVerifiedPacket(null);
      els.status.className = 'banner banner--warn';
      els.status.textContent = 'Briefing suspended by authority — display held until trusted recovery.';
      return;
    }

    setVerifiedPacket({
      schema: 3,
      clockMode: CLOCK_MODE,
      authorityRaw,
      manifestRaw,
      bundleRaw,
    });
    els.status.className = saved.error ? 'banner banner--warn' : 'banner';
    els.status.textContent = saved.error
      ? `${modeLabel} · Verified in memory · Warning: ${saved.error}`
      : `${modeLabel} · Signature verified · Issued ${when(state.currentIssued)}`;
    renderProjected(state.currentManifest, state.currentBundle, nowIso);
  } catch (err) {
    // Re-read persisted state (an epoch advance may already have been durably committed before fetch failure!).
    state = loadSyncState();
    setVerifiedPacket(null);
    const offline = openOffline(state, nowIso);
    if (!offline.blocked) {
      els.status.className = 'banner banner--warn';
      els.status.textContent = `${modeLabel} · Offline dated snapshot (issued ${when(offline.manifest.issued)}) · Refresh failed: ${err.message}`;
      renderProjected(offline.manifest, offline.bundle, nowIso);
    } else {
      clearViews();
      els.status.className = 'banner banner--warn';
      els.status.textContent = `Public briefing unavailable (${offline.reason}): ${err.message}`;
    }
  }
}

globalThis.addEventListener?.('storage', (ev) => {
  if (ev.key !== SYNC_STORAGE_KEY) return;
  const latest = loadSyncState();
  const offline = openOffline(latest, currentClockIso());
  if (offline.blocked) {
    clearViews();
    setVerifiedPacket(null);
    els.status.className = 'banner banner--warn';
    els.status.textContent = `Briefing held (${offline.reason}) — updated in another tab.`;
  }
});

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-tab');
    const applyTab = () => {
      document.querySelectorAll('[data-tab]').forEach((b) => {
        b.setAttribute('aria-pressed', String(b === btn));
      });
      document.getElementById('view-world').hidden = tab !== 'world';
      document.getElementById('view-place').hidden = tab !== 'place';
      document.getElementById('view-sources').hidden = tab !== 'sources';
      // The globe sits above the World list heading, so World returns to the top of the page.
      if (tab === 'world') {
        window.scrollTo(0, 0);
        return;
      }
      const heading = document.querySelector(`#view-${tab} h2`);
      const bottomNav = document.querySelector('.bottom-nav');
      const visibleBottom = bottomNav?.getBoundingClientRect().top ?? window.innerHeight;
      const headingBounds = heading?.getBoundingClientRect();
      if (headingBounds && (headingBounds.top < 0 || headingBounds.bottom > visibleBottom)) {
        heading.scrollIntoView({ block: 'start' });
      }
    };
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && document.startViewTransition) document.startViewTransition(applyTab);
    else applyTab();
  });
});

document.getElementById('btn-zoom-in').addEventListener('click', () => globe?.zoomBy(1));
document.getElementById('btn-zoom-out').addEventListener('click', () => globe?.zoomBy(-1));
document.getElementById('btn-whole-world').addEventListener('click', () => globe?.reset());

els.returnNowBtn.addEventListener('click', () => {
  /** @type {HTMLElement} */ (document.querySelector('[data-tab="world"]')).click();
});

els.refreshBtn?.addEventListener('click', () => {
  els.status.className = 'banner';
  els.status.textContent = 'Checking for latest signed snapshot…';
  loadBriefing();
});

els.exportBtn.addEventListener('click', () => {
  if (!verifiedPacket) return;
  const blob = new Blob([JSON.stringify(verifiedPacket)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'omniscope-verified-snapshot.json';
  a.click();
  URL.revokeObjectURL(url);
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // qqz V7: surface incomplete precaches instead of silently losing offline.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'sw-precache-incomplete') {
      const failed = Array.isArray(event.data.failed) ? event.data.failed.length : 0;
      els.status.className = 'banner banner--warn';
      els.status.textContent = `Offline shell incomplete: ${failed} asset(s) failed to cache (offline reload may be unavailable).`;
    }
  });
}

if (els.fixtureNotice) {
  if (CLOCK_MODE !== 'fixture') {
    els.fixtureNotice.hidden = true;
  } else if (FIXTURE_CLOCK_ISO) {
    els.fixtureNotice.textContent = `Synthetic fixture preview — not live data (fixture clock ${when(FIXTURE_CLOCK_ISO)}). Warnings and dates are simulated test content, not official alerts; do not rely on this page for safety.`;
  }
}

loadBriefing();
