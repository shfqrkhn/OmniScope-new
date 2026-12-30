/**
 * P3/P4 Stateless-User Public PWA Controller (OS-1.0-rc8).
 * - Fetches ONLY documented static paths (/public/authority.json, /public/current.json,
 *   /public/manifests/{gen}.json, /public/bundles/{gen}.json) with zero user-dependent parameters.
 * - Persists ONLY uniform public schema 3 sync/revocation state (zero personal data).
 * - Runs full Web Crypto Ed25519 + Schema 3 structural validation + sync-core anti-rollback/epoch-floor
 *   + deterministic P1/RC8 projection (projectSnapshot).
 */
import { PINNED_KEYS, CLOCK_MODE, FIXTURE_CLOCK_ISO } from './pinned-key.mjs';
import { parseStrictJson } from '/schema3/jcs.mjs';
import { projectSnapshot } from '/schema3/web-verify.mjs';
import {
  applyRefreshWeb,
  migrateLegacyCache,
  openOffline,
} from '/client/web-sync.mjs';

const SYNC_STORAGE_KEY = 'omniscope_public_sync_v3';

const els = {
  status: document.getElementById('status-live'),
  worldList: document.getElementById('world-list'),
  disputedList: document.getElementById('disputed-list'),
  forecastList: document.getElementById('forecast-list'),
  placeList: document.getElementById('place-list'),
  areaSelect: document.getElementById('area-select'),
  coverageList: document.getElementById('coverage-list'),
  sourcesList: document.getElementById('sources-list'),
  refreshBtn: document.getElementById('btn-refresh'),
  exportBtn: document.getElementById('btn-export-bundle'),
  returnNowBtn: document.getElementById('btn-return-now'),
};

let verifiedPacket = null;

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

function saveSyncState(state) {
  try {
    globalThis.localStorage?.setItem(SYNC_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota failure on public cache; in-memory verification still applies.
  }
}

function textEl(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

const REACH_LABELS = ['Single site', 'Local', 'National', 'Global'];

function renderReportCard(report, areaMap, decisionList, asmtByReportId) {
  const art = document.createElement('article');
  art.className = 'card';
  art.appendChild(textEl('h3', report.title));

  const badges = document.createElement('div');
  badges.className = 'badges';
  badges.appendChild(textEl('span', report.domain === 'hazards' ? 'Hazards' : 'Public affairs', 'badge'));
  badges.appendChild(textEl('span', `Impact ${report.impact}/3`, report.impact >= 3 ? 'badge badge--high' : 'badge'));
  badges.appendChild(textEl('span', `Scope: ${REACH_LABELS[report.reach] || report.reach}`, 'badge'));
  art.appendChild(badges);

  const areaLabels = report.areaIds.map((id) => areaMap.get(id)?.label || id).join(', ');
  art.appendChild(textEl('p', `Place: ${areaLabels} · Published: ${report.published} · Status: ${report.issuerState}`, 'meta'));
  art.appendChild(textEl('p', `Why it matters: ${report.reason}`));
  art.appendChild(textEl('p', report.summary));

  const details = document.createElement('details');
  const sum = textEl('summary', 'Details, evidence & options');
  details.appendChild(sum);
  const asmt = asmtByReportId?.get(report.id);
  if (asmt) {
    details.appendChild(textEl('p', `Verification basis (${asmt.basis}): ${asmt.rationale}`, 'meta'));
  }
  if (report.verbatimAlert) {
    details.appendChild(textEl('p', 'Verbatim official warning:', 'meta'));
    details.appendChild(textEl('pre', report.verbatimAlert, 'verbatim'));
  }
  details.appendChild(textEl('p', `Origin: ${report.originId} · Citation: ${report.url}`, 'meta'));
  const relDecs = decisionList.filter((d) => d.eventId === report.eventId);
  for (const dec of relDecs) {
    details.appendChild(textEl('p', `Sourced options (next check ${dec.nextCheck}):`, 'meta'));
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
  els.coverageList.replaceChildren();
  els.sourcesList.replaceChildren();
}

function renderProjected(manifest, bundle, nowIso) {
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
    els.status.textContent = 'Device clock is more than 5 minutes behind AuthorityStatement.issued — briefing display held.';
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
  const nowMs = Date.parse(nowIso);
  const forecastReports = bundle.reports.filter(
    (r) => r.kind === 'forecast' && r.issuerState === 'active' && Date.parse(r.expires) > nowMs,
  );

  els.worldList.replaceChildren(...(worldReports.length
    ? worldReports.map((r) => renderReportCard(r, areaMap, worldProj.decisions, asmtByReportId))
    : [textEl('p', 'No confirmed observations in current scope.')]));
  els.disputedList.replaceChildren(...(disputedReports.length
    ? disputedReports.map((r) => renderReportCard(r, areaMap, [], asmtByReportId))
    : [textEl('p', 'No active disputed signals.')]));
  els.forecastList.replaceChildren(...(forecastReports.length
    ? forecastReports.map((r) => renderReportCard(r, areaMap, [], asmtByReportId))
    : [textEl('p', 'No current forecasts.')]));

  els.areaSelect.replaceChildren(...bundle.areas.map((a) => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `${a.label} (${a.level})`;
    return opt;
  }));

  const renderPlace = () => {
    const sel = els.areaSelect.value || rootArea;
    const placeProj = projectSnapshot(manifest, bundle, nowIso, sel);
    if (!placeProj.ok || placeProj.unknownTime) {
      els.placeList.replaceChildren(textEl('p', 'Place view unavailable.'));
      return;
    }
    const matched = placeProj.place.map((evId) => bestReportByEvent.get(evId)).filter(Boolean);
    els.placeList.replaceChildren(...(matched.length
      ? matched.map((r) => renderReportCard(r, areaMap, placeProj.decisions, asmtByReportId))
      : [textEl('p', 'No matching confirmed observations in this area. Check coverage under Sources.')]));
  };
  els.areaSelect.onchange = renderPlace;
  renderPlace();

  els.coverageList.replaceChildren(...manifest.coverage.map((c) => {
    const lbl = c.completeness === 'partial' ? 'Limited coverage' : c.completeness;
    return textEl('p', `${c.sourceId} · ${areaMap.get(c.areaId)?.label || c.areaId} · ${c.domain}: ${c.state} (${lbl})`, 'meta');
  }));
  els.sourcesList.replaceChildren(...manifest.sources.map((s) => textEl('p', `${s.label} — ${s.credit} (${s.rightsURL})`, 'meta')));
}

async function fetchStaticText(path) {
  const res = await fetch(path, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: path === '/public/authority.json' || path === '/public/current.json' ? 'no-store' : 'default',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res.text();
}

async function loadBriefing() {
  const nowIso = currentClockIso();
  const modeLabel = CLOCK_MODE === 'fixture'
    ? 'Synthetic fixture preview'
    : 'Local live dry-run (real UTC clock)';
  let state = loadSyncState();

  try {
    const authorityRaw = await fetchStaticText('/public/authority.json');
    let manifestRaw = null;
    let bundleRaw = null;
    let priorManifestRaw = null;
    let priorBundleRaw = null;

    const authPeek = parseStrictJson(authorityRaw, 64_000);
    if (authPeek.ok && authPeek.value && authPeek.value.state === 'active') {
      manifestRaw = await fetchStaticText('/public/current.json');
      const manPeek = parseStrictJson(manifestRaw, 64_000);
      if (manPeek.ok && manPeek.value && typeof manPeek.value.generation === 'string') {
        bundleRaw = await fetchStaticText(`/public/bundles/${manPeek.value.generation}.json`);
        if (manPeek.value.mode === 'regular' && typeof manPeek.value.prior === 'string') {
          priorManifestRaw = await fetchStaticText(`/public/manifests/${manPeek.value.prior}.json`);
          priorBundleRaw = await fetchStaticText(`/public/bundles/${manPeek.value.prior}.json`);
        }
      }
    }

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

    // Always persist state immediately (epoch advances / suspensions must be durable before UI).
    state = res.state;
    saveSyncState(state);

    if (!res.ok) {
      const offline = openOffline(state, nowIso);
      if (!offline.blocked && !res.unknownTime) {
        els.status.className = 'banner banner--warn';
        els.status.textContent = `${modeLabel} · Update rejected (${res.error}); showing prior verified snapshot from ${offline.manifest.issued}`;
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
      verifiedPacket = null;
      els.status.className = 'banner banner--warn';
      els.status.textContent = `Briefing suspended by authority (Epoch ${state.localEpochFloor}) — display held until trusted recovery.`;
      return;
    }

    verifiedPacket = {
      schema: 3,
      clockMode: CLOCK_MODE,
      ...(CLOCK_MODE === 'fixture' ? { fixtureClock: FIXTURE_CLOCK_ISO } : {}),
      authorityRaw,
      manifestRaw,
      bundleRaw,
    };
    els.status.className = 'banner';
    els.status.textContent = `${modeLabel} · Verified schema 3 · Gen ${state.currentGeneration.slice(-4)} · Issued ${state.currentIssued} · Epoch ${state.localEpochFloor}`;
    renderProjected(state.currentManifest, state.currentBundle, nowIso);
  } catch (err) {
    // Decision 1A: transport error keeps prior verified baseline without setting pending.
    const offline = openOffline(state, nowIso);
    if (!offline.blocked) {
      els.status.className = 'banner banner--warn';
      els.status.textContent = `${modeLabel} · Offline dated snapshot (issued ${offline.manifest.issued}) · Refresh failed: ${err.message}`;
      renderProjected(offline.manifest, offline.bundle, nowIso);
    } else {
      clearViews();
      els.status.className = 'banner banner--warn';
      els.status.textContent = `Public briefing unavailable (${offline.reason}): ${err.message}`;
    }
  }
}

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.getAttribute('data-tab');
    document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    document.getElementById('view-world').hidden = tab !== 'world';
    document.getElementById('view-place').hidden = tab !== 'place';
    document.getElementById('view-sources').hidden = tab !== 'sources';
  });
});

els.returnNowBtn.addEventListener('click', () => {
  document.querySelector('[data-tab="world"]').click();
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
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

loadBriefing();
