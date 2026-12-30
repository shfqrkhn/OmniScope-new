/**
 * Local-only live publisher dry-run for OmniScope OS-1.0-rc8 (schema 3).
 * Fetches current public feeds from GOV.UK, NOAA PTWC/NTWC Tsunami Atom, and ECCC MSC CAP,
 * normalizes them through the verified adapters, packs a cryptographically signed schema 3
 * generation, and writes output strictly under gitignored `.live/`.
 *
 * NOT a production publisher: no redistribution clearance is implied; output remains local.
 */
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_LESSONS } from '../src/private/lessons.mjs';
import { classifyEcccHourStatus, linkCapEntries, parseEcccCapXml } from './adapters/eccc-cap.mjs';
import { normalizeGovUkContent } from './adapters/govuk.mjs';
import { parseTsunamiAtomXml } from './adapters/tsunami-atom.mjs';
import { packGeneration } from './pack.mjs';
import { scoreGovUk, scoreTsunami } from './rubric.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const LIVE_DIR = resolve(ROOT, '.live');

const AREAS = [
  { id: 'W', label: 'World', level: 'world' },
  { id: 'CA', label: 'Canada', level: 'country', parentId: 'W' },
  { id: 'CA_QC', label: 'Quebec', level: 'subdivision', parentId: 'CA' },
  { id: 'CA_QC_MTL', label: 'Montreal', level: 'municipality', parentId: 'CA_QC' },
  { id: 'CA_QC_QBC', label: 'Quebec City', level: 'municipality', parentId: 'CA_QC' },
  { id: 'CA_ON', label: 'Ontario', level: 'subdivision', parentId: 'CA' },
  { id: 'CA_ON_OTT', label: 'Ottawa', level: 'municipality', parentId: 'CA_ON' },
  { id: 'CA_ON_TOR', label: 'Toronto', level: 'municipality', parentId: 'CA_ON' },
  { id: 'GB', label: 'United Kingdom', level: 'country', parentId: 'W' },
];

function nowUtcSec(offsetSec = 0) {
  const ms = Math.floor((Date.now() + offsetSec * 1000) / 1000) * 1000;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function loadOrCreateSigningKey(liveDir) {
  mkdirSync(liveDir, { recursive: true });
  const KEY_FILE = resolve(liveDir, 'signing-key.json');
  if (existsSync(KEY_FILE)) {
    const saved = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
    const privateKey = crypto.createPrivateKey(saved.privateKeyPem);
    const publicKey = crypto.createPublicKey(privateKey);
    return {
      keyId: saved.keyId,
      privateKey,
      publicKey,
      publicKeyRaw: Buffer.from(saved.publicKeyHex, 'hex'),
    };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyRaw = Buffer.from(spki.subarray(spki.length - 32));
  const keyId = 'local_live_k1';
  const payload = {
    keyId,
    publicKeyHex: publicKeyRaw.toString('hex'),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
  writeFileSync(KEY_FILE, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  return { keyId, privateKey, publicKey, publicKeyRaw };
}

async function safeFetchText(urlStr, allowedHosts, maxBytes = 512_000, timeoutMs = 8000) {
  const u = new URL(urlStr);
  if (u.protocol !== 'https:' || !allowedHosts.includes(u.hostname)) {
    throw new Error(`Disallowed host or scheme: ${urlStr}`);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(urlStr, {
      method: 'GET',
      redirect: 'manual',
      signal: ctrl.signal,
      headers: { 'User-Agent': 'OmniScope-LocalDryRun/0.1' },
    });
    if (res.status >= 300 && res.status < 400) {
      return { status: res.status, text: '', error: `Redirect ${res.status} not followed` };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      return { status: res.status, text: '', error: `Response exceeded ${maxBytes} byte cap` };
    }
    return { status: res.status, text: buf.toString('utf8') };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGovUk(issued, retrieved) {
  const hosts = ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'];
  const reports = [];
  const diagnostics = [];
  try {
    const feed = await safeFetchText('https://www.gov.uk/search/news-and-communications.atom', hosts, 512_000);
    if (feed.status !== 200) {
      return { state: 'failed', completeness: 'unknown', reports, diagnostics: [`GOV.UK Atom HTTP ${feed.status}`] };
    }
    const links = [];
    const re = /<link\b[^>]*rel=["']alternate["'][^>]*href=["'](https:\/\/www\.gov\.uk\/[^"'?#]+)["']/gi;
    for (const m of feed.text.matchAll(re)) {
      if (links.length >= 5) break;
      const path = new URL(m[1]).pathname;
      if (!links.includes(path)) links.push(path);
    }
    const expires = new Date(Date.parse(issued) + 48 * 3600 * 1000).toISOString().replace('.000Z', 'Z');
    let partial = false;
    for (const basePath of links) {
      try {
        const apiUrl = `https://www.gov.uk/api/content${basePath}`;
        const itemRes = await safeFetchText(apiUrl, hosts, 256_000);
        if (itemRes.status !== 200) {
          partial = true;
          diagnostics.push(`GOV.UK item ${basePath} HTTP ${itemRes.status}`);
          continue;
        }
        const doc = JSON.parse(itemRes.text);
        const rubric = scoreGovUk({ documentType: doc.document_type, title: doc.title });
        const norm = normalizeGovUkContent(doc, {
          retrieved,
          expires,
          areaIds: ['GB'],
          impact: rubric.impact,
          reach: rubric.reach,
          reason: rubric.reason,
        });
        if (!norm.ok) {
          partial = true;
          diagnostics.push(`GOV.UK normalize skipped ${basePath}: ${norm.error}`);
          continue;
        }
        const pubMs = Date.parse(norm.report.published);
        if (pubMs <= Date.parse(retrieved) && Date.parse(norm.report.expires) > Date.parse(issued)) {
          reports.push(norm.report);
        }
      } catch (err) {
        partial = true;
        diagnostics.push(`GOV.UK item ${basePath} error: ${err.message}`);
      }
    }
    return { state: 'ok', completeness: partial ? 'partial' : 'complete', reports, diagnostics };
  } catch (err) {
    return { state: 'failed', completeness: 'unknown', reports, diagnostics: [`GOV.UK error: ${err.message}`] };
  }
}

async function fetchTsunami(issued, retrieved) {
  const hosts = ['www.tsunami.gov', 'www.weather.gov'];
  const urls = ['https://www.tsunami.gov/events/xml/PHEBAtom.xml', 'https://www.tsunami.gov/events/xml/PAAQAtom.xml'];
  const reports = [];
  const diagnostics = [];
  let anyOk = false;
  let anyFailed = false;
  for (const url of urls) {
    try {
      const res = await safeFetchText(url, hosts, 256_000);
      if (res.status !== 200) {
        anyFailed = true;
        diagnostics.push(`Tsunami ${url} HTTP ${res.status}`);
        continue;
      }
      anyOk = true;
      // Only treat bulletins published within the last 7 days as active in-time alerts.
      const parsed = parseTsunamiAtomXml(res.text, {
        retrieved,
        ttlSec: 7 * 86400,
        areaIds: ['W'],
      });
      if (!parsed.ok) {
        diagnostics.push(`Tsunami parse note (${url}): ${parsed.error}`);
        continue;
      }
      const rubric = scoreTsunami({ title: parsed.report.title, summary: parsed.report.summary });
      const r = { ...parsed.report, impact: rubric.impact, reach: rubric.reach, reason: rubric.reason };
      if (Date.parse(r.published) <= Date.parse(retrieved) && Date.parse(r.expires) > Date.parse(issued)) {
        reports.push(r);
      } else {
        diagnostics.push(
          `Tsunami latest bulletin older than 7d window (${r.published}) — omitted from active headlines.`,
        );
      }
    } catch (err) {
      anyFailed = true;
      diagnostics.push(`Tsunami ${url} error: ${err.message}`);
    }
  }
  if (!anyOk) return { state: 'failed', completeness: 'unknown', reports, diagnostics };
  return { state: 'ok', completeness: anyFailed ? 'partial' : 'complete', reports, diagnostics };
}

async function fetchEcccOffice(office, areaId, issued, retrieved) {
  const hosts = ['dd.weather.gc.ca', 'eccc-msc.github.io'];
  const reports = [];
  const diagnostics = [];
  const nowDate = new Date(Date.parse(issued));
  const ymd = `${nowDate.getUTCFullYear()}${String(nowDate.getUTCMonth() + 1).padStart(2, '0')}${String(nowDate.getUTCDate()).padStart(2, '0')}`;
  const hh = String(nowDate.getUTCHours()).padStart(2, '0');
  const prevDate = new Date(Date.parse(issued) - 3600 * 1000);
  const prevYmd = `${prevDate.getUTCFullYear()}${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}${String(prevDate.getUTCDate()).padStart(2, '0')}`;
  const prevHh = String(prevDate.getUTCHours()).padStart(2, '0');

  try {
    const officeUrl = `https://dd.weather.gc.ca/today/alerts/cap/${ymd}/${office}/`;
    const officeRes = await safeFetchText(officeUrl, hosts, 128_000);
    const parentOk = officeRes.status === 200;
    let partial = false;

    const hourCandidates = [
      `https://dd.weather.gc.ca/today/alerts/cap/${ymd}/${office}/${hh}/`,
      `https://dd.weather.gc.ca/today/alerts/cap/${prevYmd}/${office}/${prevHh}/`,
    ];
    let anyHourOk = false;
    const capUrls = [];

    for (const hourUrl of hourCandidates) {
      const hourRes = await safeFetchText(hourUrl, hosts, 256_000);
      const cls = classifyEcccHourStatus(hourRes.status, parentOk);
      if (cls === 'ok') {
        anyHourOk = true;
        const capRe = /href="([^"]+\.cap)"/gi;
        for (const m of hourRes.text.matchAll(capRe)) {
          if (capUrls.length >= 3) break;
          const fname = m[1];
          if (!fname.includes('/') && !fname.includes('..')) {
            capUrls.push(`${hourUrl}${fname}`);
          }
        }
        if (capUrls.length >= 3) break;
      } else if (cls === 'empty_hour') {
        anyHourOk = true;
        diagnostics.push(`ECCC ${office} hour empty (404 with 200 parent dir)`);
      } else {
        diagnostics.push(`ECCC ${office} ${hourUrl} HTTP ${hourRes.status}`);
      }
    }

    if (!anyHourOk && !parentOk) {
      return { state: 'failed', completeness: 'unknown', reports, diagnostics };
    }

    for (const capUrl of capUrls) {
      try {
        const capRes = await safeFetchText(capUrl, hosts, 256_000);
        if (capRes.status !== 200) {
          partial = true;
          continue;
        }
        const parsed = parseEcccCapXml(capRes.text, {
          url: capUrl,
          retrieved,
          office,
          fallbackAreaId: areaId,
        });
        if (!parsed.ok) {
          partial = true;
          diagnostics.push(`ECCC CAP parse skipped ${capUrl}: ${parsed.error}`);
          continue;
        }
        if (parsed.omittedOversized) {
          partial = true;
          diagnostics.push(`ECCC CAP omitted oversized alert: ${capUrl}`);
          continue;
        }
        const r = parsed.report;
        if (Date.parse(r.published) <= Date.parse(retrieved) && Date.parse(r.expires) > Date.parse(issued)) {
          reports.push({ ...parsed, officialOptions: parsed.officialOptions || [] });
        }
      } catch (err) {
        partial = true;
        diagnostics.push(`ECCC CAP error ${capUrl}: ${err.message}`);
      }
    }
    return { state: 'ok', completeness: partial ? 'partial' : 'complete', reports, diagnostics };
  } catch (err) {
    return { state: 'failed', completeness: 'unknown', reports, diagnostics: [`ECCC ${office} error: ${err.message}`] };
  }
}

function loadPublisherState(liveDir) {
  const STATE_FILE = resolve(liveDir, 'publisher-state.json');
  if (!existsSync(STATE_FILE)) {
    return {
      epoch: 0,
      generationSeq: 0,
      epochChain: [],
      epochChainComplete: true,
      priorGeneration: null,
      priorManifestHash: null,
      priorReports: [],
      priorAssessments: [],
    };
  }
  return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
}

export async function runLiveDryRun({ liveDir = LIVE_DIR } = {}) {
  const PUB_DIR = resolve(liveDir, 'public');
  const STATE_FILE = resolve(liveDir, 'publisher-state.json');
  mkdirSync(resolve(PUB_DIR, 'manifests'), { recursive: true });
  mkdirSync(resolve(PUB_DIR, 'bundles'), { recursive: true });

  const signingKey = loadOrCreateSigningKey(liveDir);
  const prevState = loadPublisherState(liveDir);

  const retrieved = nowUtcSec(-2);
  let issued = nowUtcSec(0);
  // Ensure strictly monotonic issued if run twice within the same second.
  if (prevState.epochChain.length > 0) {
    const lastIssuedMs = Date.parse(prevState.epochChain[prevState.epochChain.length - 1].issued);
    if (Date.parse(issued) <= lastIssuedMs) {
      issued = new Date(lastIssuedMs + 1000).toISOString().replace('.000Z', 'Z');
    }
  }
  const validUntil = new Date(Date.parse(issued) + 48 * 3600 * 1000).toISOString().replace('.000Z', 'Z');
  const reviewDue = new Date(Date.parse(issued) + 180 * 86400 * 1000).toISOString().replace('.000Z', 'Z');

  const [govuk, tsunami, ecccQc, ecccOn] = await Promise.all([
    fetchGovUk(issued, retrieved),
    fetchTsunami(issued, retrieved),
    fetchEcccOffice('CWUL', 'CA_QC', issued, retrieved),
    fetchEcccOffice('CWTO', 'CA_ON', issued, retrieved),
  ]);

  const sources = [
    {
      id: 'src_eccc',
      label: 'ECCC MSC CAP (local live dry-run)',
      allowedHosts: ['dd.weather.gc.ca', 'eccc-msc.github.io'],
      isPrimaryAuthority: true,
      reportingGranularity: 'subdivision',
      rightsURL: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
      credit: 'Environment and Climate Change Canada (End-use Licence — local dry-run only)',
      checked: issued,
      reviewDue,
      maxAgeSec: 86400,
    },
    {
      id: 'src_tsunami',
      label: 'NOAA NWS Tsunami Centers (local live dry-run)',
      allowedHosts: ['www.tsunami.gov', 'www.weather.gov'],
      isPrimaryAuthority: true,
      reportingGranularity: 'world',
      rightsURL: 'https://www.weather.gov/disclaimer',
      credit: 'NOAA / National Weather Service Tsunami Warning System (local dry-run only)',
      checked: issued,
      reviewDue,
      maxAgeSec: 86400,
    },
    {
      id: 'src_govuk',
      label: 'GOV.UK News & Communications (local live dry-run)',
      allowedHosts: ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'country',
      rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      credit: 'GOV.UK — Open Government Licence v3 (local dry-run only)',
      checked: issued,
      reviewDue,
      maxAgeSec: 86400,
    },
  ];

  const coverage = [
    {
      sourceId: 'src_eccc',
      areaId: 'CA_QC',
      domain: 'hazards',
      checked: issued,
      state: ecccQc.state,
      completeness: ecccQc.completeness,
    },
    {
      sourceId: 'src_eccc',
      areaId: 'CA_ON',
      domain: 'hazards',
      checked: issued,
      state: ecccOn.state,
      completeness: ecccOn.completeness,
    },
    {
      sourceId: 'src_tsunami',
      areaId: 'W',
      domain: 'hazards',
      checked: issued,
      state: tsunami.state,
      completeness: tsunami.completeness,
    },
    {
      sourceId: 'src_govuk',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: issued,
      state: govuk.state,
      completeness: govuk.completeness,
    },
  ];
  const covOk = new Set(coverage.filter((c) => c.state === 'ok').map((c) => `${c.sourceId}\0${c.areaId}\0${c.domain}`));

  const issuedMs = Date.parse(issued);
  const srcById = new Map(sources.map((s) => [s.id, s]));

  const areaById = new Map(AREAS.map((a) => [a.id, a]));
  const isAreaCovered = (sourceId, areaId, domain) => {
    let cur = areaId;
    while (cur) {
      if (covOk.has(`${sourceId}\0${cur}\0${domain}`)) return true;
      cur = areaById.get(cur)?.parentId || null;
    }
    return false;
  };

  // ECCC updates and cancellations join the chain they reference, in this run or an earlier one.
  const capKeys = prevState.capKeys ?? {};
  const cap = linkCapEntries(
    prevState.priorReports.filter((r) => capKeys[r.id]).map((r) => ({ report: r, referenceKey: capKeys[r.id] })),
    [...ecccQc.reports, ...ecccOn.reports],
  );
  for (const entry of cap.held) {
    for (const row of coverage) {
      if (row.sourceId === entry.report.sourceId && row.state === 'ok') row.completeness = 'partial';
    }
  }

  // Carry forward still-in-time prior reports & assessments verbatim (anti-resurrection & immutability).
  const mandatoryReports = [];
  const mandatoryAssessments = [];
  const carriedChainKeys = new Set();
  const carriedReportIds = new Set();
  const priorAsmtByRep = new Map(prevState.priorAssessments.map((a) => [a.reportId, a]));

  const chainKeyOf = (r) => `${r.eventId}\0${r.originId}`;
  const allChained = [...prevState.priorReports, ...cap.linked.map((e) => e.report)];
  const superseded = new Set(allChained.map((r) => r.supersedesId).filter(Boolean));
  // A chain is retired only once every revision is out of time (MPES §6).
  const liveEvents = new Set(
    allChained
      .filter((r) => {
        const src = srcById.get(r.sourceId);
        return src && issuedMs < Math.min(Date.parse(r.expires), Date.parse(r.retrieved) + src.maxAgeSec * 1000);
      })
      .map(chainKeyOf),
  );

  for (const r of prevState.priorReports) {
    const src = srcById.get(r.sourceId);
    if (!src) continue;
    const cutoff = Math.min(
      Date.parse(r.expires),
      Date.parse(src.reviewDue),
      Date.parse(r.retrieved) + src.maxAgeSec * 1000,
    );
    if (issuedMs < cutoff || liveEvents.has(chainKeyOf(r))) {
      mandatoryReports.push(r);
      carriedChainKeys.add(`${r.eventId}\0${r.originId}`);
      carriedReportIds.add(r.id);
      if (r.issuerState === 'active' && !superseded.has(r.id)) {
        const oldAsmt = priorAsmtByRep.get(r.id);
        const isCovered = r.areaIds.every((aId) => isAreaCovered(r.sourceId, aId, r.domain));
        if (oldAsmt && Date.parse(oldAsmt.until) > issuedMs && (oldAsmt.basis !== 'authority' || isCovered)) {
          mandatoryAssessments.push(oldAsmt);
        } else {
          mandatoryAssessments.push({
            id: `asmt_${sha256Hex(`${r.id}|${issued}`).slice(0, 16)}`,
            reportId: r.id,
            basis: isCovered ? 'authority' : 'unverified',
            independentOriginsVerified: false,
            evidenceIds: isCovered ? [r.id] : [],
            checked: issued,
            until: r.expires,
            rationale: isCovered
              ? 'Carried forward active primary authority report.'
              : 'Coverage currently unavailable; held as unverified.',
          });
        }
      }
    }
  }

  // Admit newly fetched reports as optional dependency groups, deduplicating against carried chains & IDs.
  const freshEntries = [
    ...cap.linked,
    ...tsunami.reports.map((report) => ({ report, officialOptions: [] })),
    ...govuk.reports.map((report) => ({ report, officialOptions: [] })),
  ];
  const seenFreshChains = new Set(carriedChainKeys);
  const seenFreshIds = new Set(carriedReportIds);
  const optionalGroups = [];
  const decisions = [];

  for (const { report: r, officialOptions } of freshEntries) {
    const ck = `${r.eventId}\0${r.originId}`;
    const chained = r.revision > 1 || superseded.has(r.id);
    if ((seenFreshChains.has(ck) && !chained) || seenFreshIds.has(r.id)) continue;
    const isCovered = r.areaIds.every((aId) => isAreaCovered(r.sourceId, aId, r.domain));
    const asmt =
      r.issuerState === 'active' && !superseded.has(r.id)
        ? [
            {
              id: `asmt_${sha256Hex(`${r.id}|${issued}`).slice(0, 16)}`,
              reportId: r.id,
              basis: isCovered ? 'authority' : 'unverified',
              independentOriginsVerified: false,
              evidenceIds: isCovered ? [r.id] : [],
              checked: issued,
              until: r.expires,
              rationale: isCovered
                ? 'Verified against primary authority feed during local live dry-run.'
                : 'Coverage unavailable; recorded as unverified.',
            },
          ]
        : [];
    if (chained) {
      // A dropped revision would break its chain, so these are not optional.
      mandatoryReports.push(r);
      mandatoryAssessments.push(...asmt);
    } else {
      optionalGroups.push({ reports: [r], assessments: asmt });
    }
    seenFreshChains.add(ck);
    seenFreshIds.add(r.id);

    if (
      r.issuerState === 'active' &&
      !superseded.has(r.id) &&
      isCovered &&
      r.impact >= 2 &&
      officialOptions.length > 0 &&
      decisions.length < 20
    ) {
      const expMs = Date.parse(r.expires);
      const nextCheckMs = Math.min(expMs, issuedMs + 6 * 3600 * 1000);
      if (issuedMs <= nextCheckMs && nextCheckMs <= expMs) {
        decisions.push({
          id: `dec_${sha256Hex(`${r.eventId}|${r.id}`).slice(0, 16)}`,
          eventId: r.eventId,
          evidenceIds: [r.id],
          options: officialOptions.slice(0, 3),
          nextCheck: new Date(nextCheckMs).toISOString().replace('.000Z', 'Z'),
          expires: r.expires,
        });
      }
    }
  }

  const nextSeq = prevState.generationSeq + 1;
  const generation = String(nextSeq).padStart(32, '0');
  const mode = prevState.priorGeneration ? 'regular' : 'initial';

  const packed = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: prevState.epoch,
    mode,
    generation,
    issued,
    validUntil,
    ...(prevState.priorGeneration ? { prior: prevState.priorGeneration, priorHash: prevState.priorManifestHash } : {}),
    areas: AREAS,
    sources,
    coverage,
    mandatoryGroups:
      mandatoryReports.length > 0 ? [{ reports: mandatoryReports, assessments: mandatoryAssessments }] : [],
    optionalGroups,
    links: [],
    lessons: [...BUNDLED_LESSONS],
    decisions,
    epochChainPrev: prevState.epochChain,
    epochChainComplete: prevState.epochChainComplete,
    signingKey,
  });

  if (!packed.ok) {
    throw new Error(`Live dry-run pack failed: ${packed.error}`);
  }

  writeFileSync(resolve(PUB_DIR, 'authority.json'), packed.authorityRaw, 'utf8');
  writeFileSync(
    resolve(liveDir, 'pinned-key.mjs'),
    `// Local live dry-run verification key (gitignored, non-production)\nexport const CLOCK_MODE = 'system';\nexport const FIXTURE_CLOCK_ISO = null;\nexport const PINNED_KEYS = Object.freeze({\n  ${JSON.stringify(signingKey.keyId)}: ${JSON.stringify(signingKey.publicKeyRaw.toString('hex'))},\n});\n`,
    'utf8',
  );

  if (!packed.suspended) {
    writeFileSync(resolve(PUB_DIR, 'current.json'), packed.manifestRaw, 'utf8');
    writeFileSync(resolve(PUB_DIR, 'manifests', `${generation}.json`), packed.manifestRaw, 'utf8');
    writeFileSync(resolve(PUB_DIR, 'bundles', `${generation}.json`), packed.bundleRaw, 'utf8');

    const manifestHash = sha256Hex(packed.manifestRaw);
    const nextState = {
      epoch: prevState.epoch,
      generationSeq: nextSeq,
      epochChain: packed.authority.epochChain,
      epochChainComplete: packed.authority.epochChainComplete,
      priorGeneration: generation,
      priorManifestHash: manifestHash,
      priorReports: packed.bundle.reports,
      priorAssessments: packed.bundle.assessments,
      capKeys: Object.fromEntries(
        [...Object.entries(capKeys), ...cap.linked.map((e) => [e.report.id, e.referenceKey])].filter(([id]) =>
          packed.bundle.reports.some((r) => r.id === id),
        ),
      ),
    };
    writeFileSync(STATE_FILE, JSON.stringify(nextState, null, 2), 'utf8');
  }

  const summary = {
    ok: true,
    suspended: packed.suspended,
    mode,
    epoch: prevState.epoch,
    generation,
    issued,
    validUntil,
    bundleBytes: packed.suspended ? 0 : packed.manifest.bundleBytes,
    reportCount: packed.suspended ? 0 : packed.bundle.reports.length,
    coverage,
    held: cap.held.map((e) => e.report.url),
    diagnostics: [...govuk.diagnostics, ...tsunami.diagnostics, ...ecccQc.diagnostics, ...ecccOn.diagnostics],
  };
  writeFileSync(resolve(liveDir, 'last-run-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  return summary;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const summary = await runLiveDryRun();
  console.log(JSON.stringify(summary, null, 2));
}
