/**
 * P3 Stateless Public PWA Controller (OS-1.0-rc8).
 * Fetches ONLY documented static paths (/public/authority.json, /public/current.json,
 * /public/bundles/{gen}.json) with zero user-dependent parameters or private storage.
 */
import { PINNED_KEYS, FIXTURE_CLOCK_ISO } from './pinned-key.mjs';
import { verifyAuthorityWebCrypto, sha256HexWeb } from '/schema3/web-verify.mjs';
import { parseStrictJson } from '/schema3/jcs.mjs';

const els = {
  status: document.getElementById('status-live'),
  worldList: document.getElementById('world-list'),
  disputedList: document.getElementById('disputed-list'),
  forecastList: document.getElementById('forecast-list'),
  placeList: document.getElementById('place-list'),
  areaSelect: document.getElementById('area-select'),
  coverageList: document.getElementById('coverage-list'),
  sourcesList: document.getElementById('sources-list'),
  exportBtn: document.getElementById('btn-export-bundle'),
  returnNowBtn: document.getElementById('btn-return-now'),
};

let verifiedPacket = null;

function textEl(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function renderReportCard(report, areaMap, decisionList) {
  const art = document.createElement('article');
  art.className = 'card';
  art.appendChild(textEl('h3', report.title));
  const areaLabels = report.areaIds.map((id) => areaMap.get(id)?.label || id).join(', ');
  art.appendChild(textEl('p', `Place: ${areaLabels} · Published: ${report.published} · Status: ${report.issuerState}`, 'meta'));
  art.appendChild(textEl('p', `Why it matters: ${report.reason}`));
  art.appendChild(textEl('p', report.summary));

  const details = document.createElement('details');
  const sum = textEl('summary', 'Details, evidence & options');
  details.appendChild(sum);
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

function renderAll(manifest, bundle) {
  const areaMap = new Map(bundle.areas.map((a) => [a.id, a]));
  const asmtByRep = new Map(bundle.assessments.map((a) => [a.reportId, a]));

  const confirmedObs = bundle.reports.filter((r) => {
    const asmt = asmtByRep.get(r.id);
    return r.kind === 'observation' && r.issuerState === 'active' && asmt && (asmt.basis === 'authority' || asmt.basis === 'corroborated');
  }).slice(0, 5);
  const disputed = bundle.reports.filter((r) => r.issuerState === 'disputed');
  const forecasts = bundle.reports.filter((r) => r.kind === 'forecast');

  els.worldList.replaceChildren(...(confirmedObs.length ? confirmedObs.map((r) => renderReportCard(r, areaMap, bundle.decisions)) : [textEl('p', 'No confirmed observations in current scope.')]));
  els.disputedList.replaceChildren(...(disputed.length ? disputed.map((r) => renderReportCard(r, areaMap, [])) : [textEl('p', 'No active disputed signals.')]));
  els.forecastList.replaceChildren(...(forecasts.length ? forecasts.map((r) => renderReportCard(r, areaMap, [])) : [textEl('p', 'No current forecasts.')]));

  els.areaSelect.replaceChildren(...bundle.areas.map((a) => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `${a.label} (${a.level})`;
    return opt;
  }));
  const childrenByParent = new Map();
  for (const a of bundle.areas) {
    if (a.parentId) {
      const list = childrenByParent.get(a.parentId) || [];
      list.push(a.id);
      childrenByParent.set(a.parentId, list);
    }
  }
  const descendantsOf = (rootId) => {
    const out = new Set([rootId]);
    const stack = [rootId];
    while (stack.length) {
      const cur = stack.pop();
      for (const kid of childrenByParent.get(cur) || []) {
        if (!out.has(kid)) {
          out.add(kid);
          stack.push(kid);
        }
      }
    }
    return out;
  };
  const renderPlace = () => {
    const sel = els.areaSelect.value;
    const scope = descendantsOf(sel);
    const matched = confirmedObs.filter((r) => r.areaIds.some((id) => scope.has(id)));
    els.placeList.replaceChildren(...(matched.length ? matched.map((r) => renderReportCard(r, areaMap, bundle.decisions)) : [textEl('p', 'No matching confirmed observations in this area. Check coverage under Sources.')]));
  };
  els.areaSelect.onchange = renderPlace;
  renderPlace();

  els.coverageList.replaceChildren(...manifest.coverage.map((c) => {
    const lbl = c.completeness === 'partial' ? 'Limited coverage' : c.completeness;
    return textEl('p', `${c.sourceId} · ${areaMap.get(c.areaId)?.label || c.areaId} · ${c.domain}: ${c.state} (${lbl})`, 'meta');
  }));
  els.sourcesList.replaceChildren(...manifest.sources.map((s) => textEl('p', `${s.label} — ${s.credit} (${s.rightsURL})`, 'meta')));
}

async function loadBriefing() {
  try {
    const authRaw = await (await fetch('/public/authority.json', { credentials: 'omit', referrerPolicy: 'no-referrer' })).text();
    const authRes = await verifyAuthorityWebCrypto(authRaw, PINNED_KEYS, FIXTURE_CLOCK_ISO);
    if (!authRes.ok) throw new Error(authRes.error);

    const manifestRaw = await (await fetch('/public/current.json', { credentials: 'omit', referrerPolicy: 'no-referrer' })).text();
    if ((await sha256HexWeb(manifestRaw)) !== authRes.statement.currentManifestSha256) {
      throw new Error('Manifest digest mismatch against AuthorityStatement');
    }
    const manifestParsed = parseStrictJson(manifestRaw, 64_000);
    if (!manifestParsed.ok) throw new Error(manifestParsed.error);
    const manifest = manifestParsed.value;

    const bundleRaw = await (await fetch(`/public/bundles/${manifest.generation}.json`, { credentials: 'omit', referrerPolicy: 'no-referrer' })).text();
    if ((await sha256HexWeb(bundleRaw)) !== manifest.sha256) {
      throw new Error('Bundle digest mismatch against Manifest');
    }
    const bundleParsed = parseStrictJson(bundleRaw, 512_000);
    if (!bundleParsed.ok) throw new Error(bundleParsed.error);
    const bundle = bundleParsed.value;

    verifiedPacket = {
      schema: 3,
      fixtureClock: FIXTURE_CLOCK_ISO,
      authorityRaw: authRaw,
      manifestRaw,
      bundleRaw,
    };
    els.status.textContent = `Verified schema 3 snapshot · Issued ${manifest.issued} · Epoch ${manifest.epoch}`;
    renderAll(manifest, bundle);
  } catch (err) {
    els.status.className = 'banner banner--warn';
    els.status.textContent = `Public briefing unavailable: ${err.message}`;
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
