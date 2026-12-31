/**
 * Local-only live publisher dry-run for OmniScope OS-1.0-rc8 (schema 3).
 * Fetches current public feeds from GOV.UK, NOAA PTWC/NTWC Tsunami Atom, and ECCC MSC CAP,
 * normalizes them through the verified adapters, packs a cryptographically signed schema 3
 * generation, and writes output strictly under gitignored `.live/`.
 *
 * NOT a production publisher: no redistribution clearance is implied; output remains local.
 * Live fetching requires OMNISCOPE_LIVE_DRILL_ACK=local-dry-run-only; pending-rights
 * sources sign a 24h drill reviewDue (never a fabricated review horizon).
 */
import crypto from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_LESSONS } from '../src/private/lessons.mjs';
import { classifyEcccHourStatus, linkCapEntries, parseEcccCapXml } from './adapters/eccc-cap.mjs';
import { compareGovUkEdit, normalizeGovUkContent } from './adapters/govuk.mjs';
import { parseTsunamiAtomXml } from './adapters/tsunami-atom.mjs';
import { packGeneration } from './pack.mjs';
import { isTsunamiNoThreat, scoreGovUk, scoreTsunami } from './rubric.mjs';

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

export const LIVE_DRILL_ACK = 'local-dry-run-only';

// Mirrors docs/operations/source-rights-register.md. Change a row to
// { status: 'approved', reviewDue } ONLY on dated owner sign-off, in both places.
const SOURCE_REVIEW = {
  src_eccc: { status: 'pending' },
  src_tsunami: { status: 'pending-reserve' },
  src_govuk: { status: 'pending' },
};

export function assertLiveDrillAllowed(env = process.env) {
  if (!env || env.OMNISCOPE_LIVE_DRILL_ACK !== LIVE_DRILL_ACK) {
    throw new Error(
      'Live publisher HOLD: set OMNISCOPE_LIVE_DRILL_ACK=local-dry-run-only to acknowledge this local drill (rights sign-off still pending per docs/operations/source-rights-register.md)',
    );
  }
}

export function reviewDueFor(sourceId, issuedIso) {
  const row = SOURCE_REVIEW[sourceId];
  if (row && row.status === 'approved') {
    if (!(Date.parse(row.reviewDue) > Date.parse(issuedIso))) {
      throw new Error(`Approved reviewDue for ${sourceId} is not after issued; register renewal required`);
    }
    return row.reviewDue;
  }
  // Pending rights: a short drill expiry, disclosed in source credit — the
  // snapshot self-suspends within a day instead of impersonating reviewed rights.
  return new Date(Date.parse(issuedIso) + 24 * 3600 * 1000).toISOString().replace('.000Z', 'Z');
}

export function tipAssessableAt(report, issuedMs) {
  return Boolean(report) && report.issuerState === 'active' && Date.parse(report.expires) > issuedMs;
}

export function verifyPriorManifestOnDisk(liveDir, priorGeneration, priorHash) {
  const p = resolve(liveDir, 'public', 'manifests', `${priorGeneration}.json`);
  if (!existsSync(p)) return false;
  return sha256Hex(readFileSync(p, 'utf8')) === priorHash;
}

export function writePublisherState(stateFile, state) {
  const tmp = `${stateFile}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmp, stateFile);
}

export function chainTsunamiReport(fresh, priorTip, { isCancellation = false } = {}) {
  if (!priorTip) return isCancellation ? { action: 'skip' } : { action: 'fresh', report: fresh };
  if (Date.parse(fresh.published) <= Date.parse(priorTip.published)) return { action: 'skip' };
  const revision = priorTip.revision + 1;
  return {
    action: 'chain',
    report: {
      ...fresh,
      id: `${fresh.id}_r${revision}`,
      eventId: priorTip.eventId,
      revision,
      supersedesId: priorTip.id,
      issuerState: isCancellation ? 'withdrawn' : 'active',
    },
  };
}

export function extractGovUkAlternateLinks(atomText) {
  const links = [];
  const re = /<link\b[^>]*rel=["']alternate["'][^>]*href=["'](https:\/\/www\.gov\.uk\/[^"'?#]+)["']/gi;
  for (const m of atomText.matchAll(re)) {
    const path = new URL(m[1]).pathname;
    if (!links.includes(path)) links.push(path);
  }
  return links;
}

export function extractEcccCapFilenames(html) {
  const names = [];
  const re = /href="([^"]+\.cap)"/gi;
  for (const m of html.matchAll(re)) {
    const fname = m[1];
    if (!fname.includes('/') && !fname.includes('..') && !names.includes(fname)) names.push(fname);
  }
  return names;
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

export async function safeFetchText(urlStr, allowedHosts, maxBytes = 512_000, timeoutMs = 8000) {
  const u = new URL(urlStr);
  if (u.protocol !== 'https:' || (u.port !== '' && u.port !== '443') || !allowedHosts.includes(u.hostname)) {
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
    const contentType = res.headers?.get?.('content-type') ?? '';
    if (/^(image|video|audio|font|multipart)\//i.test(contentType)) {
      return { status: res.status, text: '', error: `Rejected content-type ${contentType}` };
    }
    // Stream the body with the byte cap applied as bytes arrive (qqz P2-1):
    // a hostile allowed host cannot force buffering of an unbounded body
    // before the cap rejects it.
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { status: res.status, text: '', error: `Response exceeded ${maxBytes} byte cap` };
        }
        chunks.push(value);
      }
      return { status: res.status, text: Buffer.concat(chunks).toString('utf8') };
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

export async function fetchGovUk(
  issued,
  retrieved,
  { fetcher = safeFetchText, priorReports = [], priorDocs = {} } = {},
) {
  const hosts = ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'];
  const reports = [];
  const diagnostics = [];
  const fetchedDocs = Object.create(null);
  const storeDoc = (doc) => {
    if (doc && typeof doc.content_id === 'string') {
      fetchedDocs[doc.content_id] = {
        content_id: doc.content_id,
        base_path: doc.base_path,
        title: doc.title,
        description: doc.description,
        first_published_at: doc.first_published_at,
        public_updated_at: doc.public_updated_at,
        withdrawn_notice: doc.withdrawn_notice ?? null,
        details: { body: doc.details?.body },
      };
    }
  };
  try {
    const feed = await fetcher('https://www.gov.uk/search/news-and-communications.atom', hosts, 512_000);
    if (feed.status !== 200) {
      return {
        state: 'failed',
        completeness: 'unknown',
        reports,
        diagnostics: [`GOV.UK Atom HTTP ${feed.status}`],
        fetchedDocs,
      };
    }
    const eligible = extractGovUkAlternateLinks(feed.text);
    if (eligible.length === 0) {
      return {
        state: 'ok',
        completeness: 'partial',
        reports,
        diagnostics: [...diagnostics, 'GOV.UK feed yielded no eligible items'],
        fetchedDocs,
      };
    }
    let partial = eligible.length > 5;
    if (partial) diagnostics.push(`GOV.UK feed truncated: examining 5 of ${eligible.length} eligible items`);
    const links = eligible.slice(0, 5);
    const expires = new Date(Date.parse(issued) + 48 * 3600 * 1000).toISOString().replace('.000Z', 'Z');
    for (const basePath of links) {
      try {
        const apiUrl = `https://www.gov.uk/api/content${basePath}`;
        const itemRes = await fetcher(apiUrl, hosts, 256_000);
        if (itemRes.status !== 200) {
          partial = true;
          diagnostics.push(`GOV.UK item ${basePath} HTTP ${itemRes.status}`);
          continue;
        }
        const doc = JSON.parse(itemRes.text);
        // The stored baseline advances ONLY on accepted outcomes below
        // (fresh published, unchanged, revised, withdrawn). A held edit must
        // never become its own baseline or the review hold silently clears.
        const safeId = String(doc.content_id || '')
          .replace(/[^A-Za-z0-9_-]/g, '_')
          .slice(0, 48);
        const priorCandidates = priorReports.filter(
          (r) => (doc.content_id && r.eventId === `evt_govuk_${safeId}`) || r.url === `https://www.gov.uk${basePath}`,
        );
        const priorReport =
          priorCandidates.length > 0 ? priorCandidates.reduce((a, b) => (b.revision > a.revision ? b : a)) : undefined;
        const orgs = (Array.isArray(doc.links?.organisations) ? doc.links.organisations : [])
          .map((o) => (o && typeof o.title === 'string' ? o.title : null))
          .filter(Boolean);
        const orgSuffix = orgs.length > 0 ? ` Issued by ${orgs.join(', ')}.` : '';

        if (doc.withdrawn_notice != null) {
          const priorDoc = doc.content_id ? priorDocs[doc.content_id] : undefined;
          if (priorReport && priorDoc) {
            const cmp = compareGovUkEdit(priorDoc, doc, priorReport, { retrieved, expires });
            if (cmp.state === 'withdrawn') {
              storeDoc(doc);
              reports.push({ ...cmp.report, reason: `${cmp.report.reason}${orgSuffix}` });
            } else {
              partial = true;
              diagnostics.push(`GOV.UK withdrawal held for ${basePath} (${cmp.state})`);
            }
          } else {
            partial = true;
            diagnostics.push(
              `GOV.UK withdrawal for untracked prior ${basePath}; cannot chain without reviewed predecessor`,
            );
          }
          continue;
        }

        if (priorReport) {
          const priorDoc = doc.content_id ? priorDocs[doc.content_id] : undefined;
          if (!priorDoc) {
            partial = true;
            diagnostics.push(`GOV.UK prior body unavailable for ${basePath}; edit unverifiable, prior carried`);
            continue;
          }
          const cmp = compareGovUkEdit(priorDoc, doc, priorReport, { retrieved, expires });
          if (cmp.state === 'unchanged') {
            // Carried prior revision stands; baseline may advance to this doc.
            storeDoc(doc);
          } else if (cmp.state === 'revised') {
            storeDoc(doc);
            reports.push({ ...cmp.report, reason: `${cmp.report.reason}${orgSuffix}` });
          } else {
            partial = true;
            diagnostics.push(`GOV.UK substantive edit held for human review ${basePath}`);
          }
          continue;
        }

        const rubric = scoreGovUk({ documentType: doc.document_type, title: doc.title });
        const norm = normalizeGovUkContent(doc, {
          retrieved,
          expires,
          areaIds: ['GB'],
          impact: rubric.impact,
          reach: rubric.reach,
          reason: `${rubric.reason}${orgSuffix}`,
        });
        if (!norm.ok) {
          partial = true;
          diagnostics.push(`GOV.UK normalize skipped ${basePath}: ${norm.error}`);
          continue;
        }
        const pubMs = Date.parse(norm.report.published);
        if (pubMs <= Date.parse(retrieved) && Date.parse(norm.report.expires) > Date.parse(issued)) {
          storeDoc(doc);
          reports.push(norm.report);
        } else {
          partial = true;
          diagnostics.push(`GOV.UK item ${basePath} excluded by timestamp window`);
        }
      } catch (err) {
        partial = true;
        diagnostics.push(`GOV.UK item ${basePath} error: ${err.message}`);
      }
    }
    return { state: 'ok', completeness: partial ? 'partial' : 'complete', reports, diagnostics, fetchedDocs };
  } catch (err) {
    return {
      state: 'failed',
      completeness: 'unknown',
      reports,
      diagnostics: [`GOV.UK error: ${err.message}`],
      fetchedDocs,
    };
  }
}

export async function fetchTsunami(issued, retrieved, { fetcher = safeFetchText } = {}) {
  const hosts = ['www.tsunami.gov', 'www.weather.gov'];
  const urls = ['https://www.tsunami.gov/events/xml/PHEBAtom.xml', 'https://www.tsunami.gov/events/xml/PAAQAtom.xml'];
  const reports = [];
  const diagnostics = [];
  let anyOk = false;
  let anyFailed = false;
  for (const url of urls) {
    const series = url.includes('PAAQ') ? 'PAAQ' : 'PHEB';
    try {
      const res = await fetcher(url, hosts, 256_000);
      if (res.status !== 200) {
        anyFailed = true;
        diagnostics.push(`Tsunami ${url} HTTP ${res.status}`);
        continue;
      }
      anyOk = true;
      // Only treat bulletins published within the last 7 days as active in-time alerts.
      // One stable event per bulletin series so updates/cancels can chain (B3).
      const parsed = parseTsunamiAtomXml(res.text, {
        retrieved,
        ttlSec: 7 * 86400,
        areaIds: ['W'],
        eventId: `evt_tsunami_${series}`,
      });
      if (!parsed.ok) {
        anyFailed = true;
        diagnostics.push(`Tsunami parse failed (${url}): ${parsed.error}`);
        continue;
      }
      if (parsed.latestEntryInvalid) {
        anyFailed = true;
        diagnostics.push(
          `Tsunami newest bulletin in ${series} feed is invalid; series held (older bulletin not resurrected)`,
        );
        continue;
      }
      const rubric = scoreTsunami({ title: parsed.report.title, summary: parsed.report.summary });
      const r = { ...parsed.report, impact: rubric.impact, reach: rubric.reach, reason: rubric.reason };
      const isCancellation = isTsunamiNoThreat({ title: r.title, summary: r.summary });
      if (Date.parse(r.published) <= Date.parse(retrieved) && Date.parse(r.expires) > Date.parse(issued)) {
        reports.push({ report: r, series, isCancellation });
      } else {
        anyFailed = true;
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

export async function fetchEcccOffice(office, areaId, issued, retrieved, { fetcher = safeFetchText } = {}) {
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
    const officeRes = await fetcher(officeUrl, hosts, 128_000);
    const parentOk = officeRes.status === 200;
    let partial = false;

    const hourCandidates = [
      `https://dd.weather.gc.ca/today/alerts/cap/${ymd}/${office}/${hh}/`,
      `https://dd.weather.gc.ca/today/alerts/cap/${prevYmd}/${office}/${prevHh}/`,
    ];
    let anyHourOk = false;
    const capUrls = [];
    const eligibleNames = new Set();

    for (const hourUrl of hourCandidates) {
      const hourRes = await fetcher(hourUrl, hosts, 256_000);
      const cls = classifyEcccHourStatus(hourRes.status, parentOk);
      if (cls === 'ok') {
        anyHourOk = true;
        for (const fname of extractEcccCapFilenames(hourRes.text)) {
          eligibleNames.add(fname);
          if (capUrls.length < 3) capUrls.push(`${hourUrl}${fname}`);
        }
        if (capUrls.length >= 3) break;
      } else if (cls === 'empty_hour') {
        anyHourOk = true;
        diagnostics.push(`ECCC ${office} hour empty (404 with 200 parent dir)`);
      } else {
        partial = true;
        diagnostics.push(`ECCC ${office} ${hourUrl} HTTP ${hourRes.status}`);
      }
    }

    if (!anyHourOk && !parentOk) {
      return { state: 'failed', completeness: 'unknown', reports, diagnostics };
    }
    if (eligibleNames.size > capUrls.length) {
      partial = true;
      diagnostics.push(
        `ECCC ${office} listing truncated: examining ${capUrls.length} of ${eligibleNames.size} eligible CAP files`,
      );
    }

    for (const capUrl of capUrls) {
      try {
        const capRes = await fetcher(capUrl, hosts, 256_000);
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
        } else {
          partial = true;
          diagnostics.push(`ECCC CAP excluded by timestamp window: ${capUrl}`);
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

function assertNoOrphanedArtifacts(liveDir) {
  if (existsSync(resolve(liveDir, 'publisher-state.json'))) return;
  const PUB_DIR = resolve(liveDir, 'public');
  let hasManifests = false;
  try {
    hasManifests = readdirSync(resolve(PUB_DIR, 'manifests')).some((f) => f.endsWith('.json'));
  } catch {}
  if (existsSync(resolve(PUB_DIR, 'authority.json')) || hasManifests) {
    throw new Error(
      'Publisher state missing but published artifacts exist; refusing to reuse epoch/generation/key slot — restore publisher-state.json',
    );
  }
}

function buildDrillSources(issued) {
  return [
    {
      id: 'src_eccc',
      label: 'ECCC MSC CAP (local live dry-run)',
      allowedHosts: ['dd.weather.gc.ca', 'eccc-msc.github.io'],
      isPrimaryAuthority: true,
      reportingGranularity: 'subdivision',
      rightsURL: 'https://eccc-msc.github.io/open-data/licence/readme_en/',
      credit:
        'Environment and Climate Change Canada (End-use Licence — local dry-run only). Redistribution rights pending owner sign-off; drill expiry only.',
      checked: issued,
      reviewDue: reviewDueFor('src_eccc', issued),
      maxAgeSec: 86400,
    },
    {
      id: 'src_tsunami',
      label: 'NOAA NWS Tsunami Centers (local live dry-run)',
      allowedHosts: ['www.tsunami.gov', 'www.weather.gov'],
      isPrimaryAuthority: true,
      reportingGranularity: 'world',
      rightsURL: 'https://www.weather.gov/disclaimer',
      credit:
        'NOAA / National Weather Service Tsunami Warning System (local dry-run only). Redistribution rights pending owner sign-off; drill expiry only.',
      checked: issued,
      reviewDue: reviewDueFor('src_tsunami', issued),
      maxAgeSec: 86400,
    },
    {
      id: 'src_govuk',
      label: 'GOV.UK News & Communications (local live dry-run)',
      allowedHosts: ['www.gov.uk', 'content-api.publishing.service.gov.uk', 'www.nationalarchives.gov.uk'],
      isPrimaryAuthority: true,
      reportingGranularity: 'country',
      rightsURL: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      credit:
        'GOV.UK — Open Government Licence v3 (local dry-run only). Redistribution rights pending owner sign-off; drill expiry only.',
      checked: issued,
      reviewDue: reviewDueFor('src_govuk', issued),
      maxAgeSec: 86400,
    },
  ];
}

export function monotonicIssued(prevState, liveDir) {
  let issued = nowUtcSec(0);
  let floorMs = null;
  const consider = (ms) => {
    if (Number.isFinite(ms)) floorMs = floorMs === null ? ms : Math.max(floorMs, ms);
  };
  if (prevState.epochChain && prevState.epochChain.length > 0) {
    consider(Date.parse(prevState.epochChain[prevState.epochChain.length - 1].issued));
  }
  if (prevState.priorGeneration) {
    // Also floor from the hash-verified prior manifest (covers empty-chain
    // state and unparsable chain-tail stamps; take the max of both).
    try {
      const m = JSON.parse(
        readFileSync(resolve(liveDir, 'public', 'manifests', `${prevState.priorGeneration}.json`), 'utf8'),
      );
      consider(Date.parse(m.issued));
    } catch {}
  }
  // Never emit an authority future-dated beyond verifier clock tolerance
  // (qqz V5): if the floor is ahead of the wall clock by >5 minutes the
  // local clock is wrong or the state came from a clock-ahead machine —
  // refuse instead of publishing a statement every correct verifier rejects.
  if (floorMs !== null && floorMs - Date.now() > 300_000) {
    throw new Error(
      'Refusing to future-date authority: last issuance is ahead of the system clock beyond verifier tolerance; fix the clock or restore consistent state',
    );
  }
  if (floorMs !== null && Date.parse(issued) <= floorMs) {
    issued = new Date(Math.floor(floorMs / 1000) * 1000 + 1000).toISOString().replace('.000Z', 'Z');
  }
  return issued;
}

async function runLiveDryRunLocked({ liveDir = LIVE_DIR, env = process.env } = {}) {
  assertLiveDrillAllowed(env);
  const PUB_DIR = resolve(liveDir, 'public');
  const STATE_FILE = resolve(liveDir, 'publisher-state.json');
  const prevState = loadPublisherState(liveDir);
  assertNoOrphanedArtifacts(liveDir);
  if (
    prevState.priorGeneration &&
    !verifyPriorManifestOnDisk(liveDir, prevState.priorGeneration, prevState.priorManifestHash)
  ) {
    throw new Error(
      'Prior manifest missing or hash mismatch on disk; refusing to publish from corrupt publisher state',
    );
  }
  if (!existsSync(resolve(liveDir, 'signing-key.json')) && prevState.priorGeneration) {
    throw new Error(
      'Signing key missing after published generations; refusing silent rotation under the same keyId (restore the key file or rotate via owner act)',
    );
  }
  mkdirSync(resolve(PUB_DIR, 'manifests'), { recursive: true });
  mkdirSync(resolve(PUB_DIR, 'bundles'), { recursive: true });

  const signingKey = loadOrCreateSigningKey(liveDir);

  const retrieved = nowUtcSec(-2);
  const issued = monotonicIssued(prevState, liveDir);
  const validUntil = new Date(Date.parse(issued) + 48 * 3600 * 1000).toISOString().replace('.000Z', 'Z');

  const [govuk, tsunami, ecccQc, ecccOn] = await Promise.all([
    fetchGovUk(issued, retrieved, {
      priorReports: prevState.priorReports || [],
      priorDocs: prevState.govukDocs || {},
    }),
    fetchTsunami(issued, retrieved),
    fetchEcccOffice('CWUL', 'CA_QC', issued, retrieved),
    fetchEcccOffice('CWTO', 'CA_ON', issued, retrieved),
  ]);

  const sources = buildDrillSources(issued);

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

  // Tsunami bulletins chain by series: newer bulletin supersedes the prior tip,
  // a no-threat bulletin withdraws it (B3). Computed before carry-forward so
  // superseded priors lose their assessments below.
  const tsunamiEntries = [];
  for (const entry of tsunami.reports) {
    const priors = prevState.priorReports.filter(
      (r) => r.eventId === entry.report.eventId && r.originId === entry.report.originId,
    );
    const priorTip = priors.length > 0 ? priors.reduce((a, b) => (b.revision > a.revision ? b : a)) : null;
    const chained = chainTsunamiReport(entry.report, priorTip, { isCancellation: entry.isCancellation });
    if (chained.action === 'skip') continue;
    tsunamiEntries.push({ report: chained.report });
  }

  // Carry forward still-in-time prior reports & assessments verbatim (anti-resurrection & immutability).
  const mandatoryReports = [];
  const mandatoryAssessments = [];
  const carriedChainKeys = new Set();
  const carriedReportIds = new Set();
  const priorAsmtByRep = new Map(prevState.priorAssessments.map((a) => [a.reportId, a]));

  const chainKeyOf = (r) => `${r.eventId}\0${r.originId}`;
  const allChained = [
    ...prevState.priorReports,
    ...cap.linked.map((e) => e.report),
    ...tsunamiEntries.map((e) => e.report),
  ];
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
      if (tipAssessableAt(r, issuedMs) && !superseded.has(r.id)) {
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
  // No live Decisions are created: CAP instruction blocks must never be split
  // into clipped choices (C2), so officialOptions stays unused here (B6).
  const freshEntries = [...cap.linked, ...tsunamiEntries, ...govuk.reports.map((report) => ({ report }))];
  const seenFreshChains = new Set(carriedChainKeys);
  const seenFreshIds = new Set(carriedReportIds);
  const optionalGroups = [];

  for (const { report: r } of freshEntries) {
    const ck = `${r.eventId}\0${r.originId}`;
    const chained = r.revision > 1 || superseded.has(r.id);
    if ((seenFreshChains.has(ck) && !chained) || seenFreshIds.has(r.id)) continue;
    const isCovered = r.areaIds.every((aId) => isAreaCovered(r.sourceId, aId, r.domain));
    const asmt =
      tipAssessableAt(r, issuedMs) && !superseded.has(r.id)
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
  }

  const nextSeq = prevState.generationSeq + 1;
  const generation = String(nextSeq).padStart(32, '0');
  const mode = prevState.priorGeneration ? 'regular' : 'initial';
  // Reserve the sequence BEFORE publishing: a crash after payload writes must
  // never reuse this generation ID with different bytes (B5).
  writePublisherState(STATE_FILE, { ...prevState, generationSeq: nextSeq });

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
    decisions: [],
    epochChainPrev: prevState.epochChain,
    epochChainComplete: prevState.epochChainComplete,
    signingKey,
  });

  if (!packed.ok) {
    throw new Error(`Live dry-run pack failed: ${packed.error}`);
  }

  const writePinnedKey = () => writeLivePinnedKey(liveDir, signingKey);

  if (!packed.suspended) {
    // Immutable payloads first, mutable pointers last, synced state final (B5).
    writeFileSync(resolve(PUB_DIR, 'bundles', `${generation}.json`), packed.bundleRaw, 'utf8');
    writeFileSync(resolve(PUB_DIR, 'manifests', `${generation}.json`), packed.manifestRaw, 'utf8');
    writeFileSync(resolve(PUB_DIR, 'authority.json'), packed.authorityRaw, 'utf8');
    writeFileSync(resolve(PUB_DIR, 'current.json'), packed.manifestRaw, 'utf8');
    writePinnedKey();

    const manifestHash = sha256Hex(packed.manifestRaw);
    const packedUrls = new Set(packed.bundle.reports.map((r) => r.url));
    const govukDocs = {};
    for (const [cid, doc] of Object.entries({ ...(prevState.govukDocs || {}), ...govuk.fetchedDocs })) {
      if (doc && packedUrls.has(`https://www.gov.uk${doc.base_path}`)) govukDocs[cid] = doc;
    }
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
      govukDocs,
    };
    writePublisherState(STATE_FILE, nextState);
  } else {
    writeFileSync(resolve(PUB_DIR, 'authority.json'), packed.authorityRaw, 'utf8');
    writePinnedKey();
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

function publisherLockHeldError(lockPath) {
  return new Error(
    `Publisher lock held (${lockPath}); another dry run may be in progress — remove it only if no publisher process is running`,
  );
}

export function acquirePublisherLock(lockPath) {
  const token = `${process.pid}:${crypto.randomBytes(8).toString('hex')}`;
  const acquire = () => writeFileSync(lockPath, `${token}\n`, { encoding: 'utf8', flag: 'wx' });
  try {
    acquire();
    return token;
  } catch {
    // Reclaim only a verifiably dead holder (ESRCH), via atomic rename-claim.
    // The claimed file must still hold the dead holder's exact content; a
    // displaced live successor is linked back create-if-absent, never stolen.
    let deadContent;
    try {
      deadContent = readFileSync(lockPath, 'utf8');
    } catch {
      if (!existsSync(lockPath)) {
        acquire();
        return token;
      }
      throw publisherLockHeldError(lockPath);
    }
    const heldPid = Number(deadContent.trim().split(':')[0]);
    let dead = false;
    if (Number.isInteger(heldPid) && heldPid > 0 && heldPid !== process.pid) {
      try {
        process.kill(heldPid, 0);
      } catch (err) {
        dead = Boolean(err && err.code === 'ESRCH');
      }
    }
    if (!dead) throw publisherLockHeldError(lockPath);
    const trash = `${lockPath}.stale-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      renameSync(lockPath, trash);
    } catch {
      if (!existsSync(lockPath)) {
        acquire();
        return token;
      }
      throw publisherLockHeldError(lockPath);
    }
    let claimed;
    try {
      claimed = readFileSync(trash, 'utf8');
    } catch {
      try {
        linkSync(trash, lockPath);
        unlinkSync(trash);
      } catch {}
      throw publisherLockHeldError(lockPath);
    }
    if (claimed !== deadContent) {
      try {
        linkSync(trash, lockPath);
        unlinkSync(trash);
      } catch {
        try {
          writeFileSync(lockPath, claimed, { encoding: 'utf8', flag: 'wx' });
          unlinkSync(trash);
        } catch {}
      }
      throw publisherLockHeldError(lockPath);
    }
    try {
      acquire();
    } catch {
      try {
        unlinkSync(trash);
      } catch {}
      throw publisherLockHeldError(lockPath);
    }
    try {
      unlinkSync(trash);
    } catch {}
    return token;
  }
}

export function releasePublisherLock(lockPath, token) {
  // Trusted-caller API, but never let a token shape steer paths (pass-2r).
  if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) return;
  let current;
  try {
    current = readFileSync(lockPath, 'utf8');
  } catch {
    return; // absent: nothing to release (never throws, never touches others)
  }
  if (current.trim() !== token) return; // successor's lock: verify-before-rename no-op
  const releaseTrash = `${lockPath}.release-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    renameSync(lockPath, releaseTrash);
  } catch {
    return;
  }
  let displaced;
  try {
    displaced = readFileSync(releaseTrash, 'utf8');
  } catch {
    // Restore regardless of read success, create-if-absent only.
    try {
      linkSync(releaseTrash, lockPath);
      unlinkSync(releaseTrash);
    } catch {}
    return;
  }
  if (displaced.trim() === token) {
    try {
      unlinkSync(releaseTrash);
    } catch {}
    return;
  }
  // Successor displaced between verify and rename: restore create-if-absent.
  try {
    linkSync(releaseTrash, lockPath);
    unlinkSync(releaseTrash);
  } catch {
    try {
      writeFileSync(lockPath, displaced, { encoding: 'utf8', flag: 'wx' });
      unlinkSync(releaseTrash);
    } catch {}
  }
}

export async function runLiveDryRun(opts = {}) {
  const liveDir = opts.liveDir ?? LIVE_DIR;
  mkdirSync(liveDir, { recursive: true });
  const lockPath = resolve(liveDir, 'publisher.lock');
  const token = acquirePublisherLock(lockPath);
  try {
    return await runLiveDryRunLocked({ liveDir, env: opts.env ?? process.env });
  } finally {
    releasePublisherLock(lockPath, token);
  }
}

function writeLivePinnedKey(liveDir, signingKey) {
  writeFileSync(
    resolve(liveDir, 'pinned-key.mjs'),
    `// Local live dry-run verification key (gitignored, non-production)\nexport const CLOCK_MODE = 'system';\nexport const FIXTURE_CLOCK_ISO = null;\nexport const PINNED_KEYS = Object.freeze({\n  ${JSON.stringify(signingKey.keyId)}: ${JSON.stringify(signingKey.publicKeyRaw.toString('hex'))},\n});\n`,
    'utf8',
  );
}

async function runPublisherPurgeLocked({ liveDir = LIVE_DIR, env = process.env } = {}) {
  assertLiveDrillAllowed(env);
  const PUB_DIR = resolve(liveDir, 'public');
  const STATE_FILE = resolve(liveDir, 'publisher-state.json');
  const prevState = loadPublisherState(liveDir);
  assertNoOrphanedArtifacts(liveDir);
  const targetEpoch = prevState.epoch + 1;
  if (env.OMNISCOPE_PURGE_CONFIRM !== `purge-epoch-${targetEpoch}`) {
    throw new Error(
      `Purge refused: set OMNISCOPE_PURGE_CONFIRM=purge-epoch-${targetEpoch} to confirm the owner-reviewed epoch reset from epoch ${prevState.epoch}`,
    );
  }
  if (
    prevState.priorGeneration &&
    !verifyPriorManifestOnDisk(liveDir, prevState.priorGeneration, prevState.priorManifestHash)
  ) {
    throw new Error('Prior manifest missing or hash mismatch on disk; refusing purge from corrupt publisher state');
  }
  if (!existsSync(resolve(liveDir, 'signing-key.json')) && prevState.priorGeneration) {
    throw new Error(
      'Signing key missing after published generations; refusing silent rotation under the same keyId (restore the key file or rotate via owner act)',
    );
  }
  mkdirSync(resolve(PUB_DIR, 'manifests'), { recursive: true });
  mkdirSync(resolve(PUB_DIR, 'bundles'), { recursive: true });
  const signingKey = loadOrCreateSigningKey(liveDir);

  const issued = monotonicIssued(prevState, liveDir);
  const validUntil = new Date(Date.parse(issued) + 48 * 3600 * 1000).toISOString().replace('.000Z', 'Z');
  const generation = String(prevState.generationSeq + 1).padStart(32, '0');
  // Reserve the sequence before publishing anything (same rule as dry runs).
  writePublisherState(STATE_FILE, { ...prevState, generationSeq: prevState.generationSeq + 1 });

  const coverage = [
    {
      sourceId: 'src_eccc',
      areaId: 'CA_QC',
      domain: 'hazards',
      checked: issued,
      state: 'missing',
      completeness: 'unknown',
    },
    {
      sourceId: 'src_eccc',
      areaId: 'CA_ON',
      domain: 'hazards',
      checked: issued,
      state: 'missing',
      completeness: 'unknown',
    },
    {
      sourceId: 'src_tsunami',
      areaId: 'W',
      domain: 'hazards',
      checked: issued,
      state: 'missing',
      completeness: 'unknown',
    },
    {
      sourceId: 'src_govuk',
      areaId: 'GB',
      domain: 'publicAffairs',
      checked: issued,
      state: 'missing',
      completeness: 'unknown',
    },
  ];
  const packed = packGeneration({
    spec: 'OS-1.0-rc8',
    epoch: targetEpoch,
    mode: 'purge',
    generation,
    issued,
    validUntil,
    areas: AREAS,
    sources: buildDrillSources(issued),
    coverage,
    mandatoryGroups: [],
    optionalGroups: [],
    links: [],
    lessons: [...BUNDLED_LESSONS],
    decisions: [],
    epochChainPrev: [],
    epochChainComplete: true,
    signingKey,
  });
  if (!packed.ok || packed.suspended) {
    throw new Error(`Purge pack failed: ${packed.error ?? packed.authority?.suspensionReason ?? 'suspended'}`);
  }

  writeFileSync(resolve(PUB_DIR, 'bundles', `${generation}.json`), packed.bundleRaw, 'utf8');
  writeFileSync(resolve(PUB_DIR, 'manifests', `${generation}.json`), packed.manifestRaw, 'utf8');
  writeFileSync(resolve(PUB_DIR, 'authority.json'), packed.authorityRaw, 'utf8');
  writeFileSync(resolve(PUB_DIR, 'current.json'), packed.manifestRaw, 'utf8');
  writeLivePinnedKey(liveDir, signingKey);

  writePublisherState(STATE_FILE, {
    epoch: targetEpoch,
    generationSeq: prevState.generationSeq + 1,
    epochChain: packed.authority.epochChain,
    epochChainComplete: true,
    priorGeneration: generation,
    priorManifestHash: sha256Hex(packed.manifestRaw),
    priorReports: [],
    priorAssessments: [],
    capKeys: {},
    govukDocs: {},
  });
  return { ok: true, purged: true, mode: 'purge', epoch: targetEpoch, generation, issued, validUntil, reportCount: 0 };
}

export async function runPublisherPurge(opts = {}) {
  const liveDir = opts.liveDir ?? LIVE_DIR;
  mkdirSync(liveDir, { recursive: true });
  const lockPath = resolve(liveDir, 'publisher.lock');
  const token = acquirePublisherLock(lockPath);
  try {
    return await runPublisherPurgeLocked({ liveDir, env: opts.env ?? process.env });
  } finally {
    releasePublisherLock(lockPath, token);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const summary = process.argv.includes('--purge') ? await runPublisherPurge() : await runLiveDryRun();
  console.log(JSON.stringify(summary, null, 2));
}
