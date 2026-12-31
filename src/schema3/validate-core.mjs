import { selectBriefing, selectForecasts } from '../domain/selection.mjs';
import { canonicalizeJcs, parseStrictJson } from './jcs.mjs';

const utf8Encoder = new TextEncoder();

export const MAX_MANIFEST_BYTES = 64000;
export const MAX_BUNDLE_BYTES = 512000;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const GEN_RE = /^[0-9a-f]{32}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DNS_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const AREA_LEVELS = ['world', 'country', 'subdivision', 'municipality', 'local', 'hyperlocal'];
const LEVEL_RANK = new Map(AREA_LEVELS.map((lvl, idx) => [lvl, idx]));
const DOMAINS = new Set(['hazards', 'publicAffairs']);
const COV_STATES = new Set(['ok', 'missing', 'failed', 'restricted']);
const COV_COMPLETENESS = new Set(['complete', 'partial', 'unknown']);
const MODES = new Set(['initial', 'regular', 'purge']);
const TIME_BASES = new Set(['declared', 'revision']);
const KINDS = new Set(['observation', 'forecast', 'scenario']);
const ISSUER_STATES = new Set(['active', 'disputed', 'withdrawn']);
const ASSESSMENT_BASES = new Set(['authority', 'corroborated', 'disputed', 'unverified']);
const LINK_RELATIONS = new Set(['sharesPlace', 'follows', 'associated', 'reportedCause', 'contradicts']);
const LESSON_LEVELS = new Set(['beginner', 'intermediate', 'advanced']);

// typeof-guarded: RegExp.test coerces non-strings (123, null, ['CA'] all "pass").
const isId = (v) => typeof v === 'string' && ID_RE.test(v);
const isGenerationId = (v) => typeof v === 'string' && GEN_RE.test(v);
const isSha256 = (v) => typeof v === 'string' && SHA256_RE.test(v);

const MANIFEST_KEYS = new Set([
  'schema',
  'epoch',
  'spec',
  'mode',
  'generation',
  'issued',
  'prior',
  'priorHash',
  'bundleBytes',
  'sha256',
  'sources',
  'coverage',
]);
const SOURCE_KEYS = new Set([
  'id',
  'label',
  'allowedHosts',
  'isPrimaryAuthority',
  'reportingGranularity',
  'rightsURL',
  'credit',
  'checked',
  'reviewDue',
  'maxAgeSec',
]);
const COVERAGE_KEYS = new Set(['sourceId', 'areaId', 'domain', 'checked', 'state', 'completeness']);
const BUNDLE_KEYS = new Set([
  'schema',
  'generation',
  'areas',
  'reports',
  'assessments',
  'links',
  'lessons',
  'decisions',
]);
const AREA_KEYS = new Set(['id', 'label', 'level', 'parentId']);
const REPORT_KEYS = new Set([
  'id',
  'eventId',
  'revision',
  'originId',
  'sourceId',
  'domain',
  'areaIds',
  'title',
  'summary',
  'verbatimAlert',
  'reason',
  'url',
  'timeBasis',
  'occurred',
  'published',
  'retrieved',
  'expires',
  'kind',
  'issuerState',
  'impact',
  'reach',
  'validFrom',
  'validTo',
  'supersedesId',
]);
const ASSESSMENT_KEYS = new Set([
  'id',
  'reportId',
  'basis',
  'independentOriginsVerified',
  'evidenceIds',
  'checked',
  'until',
  'rationale',
]);
const LINK_KEYS = new Set(['fromEventId', 'toEventId', 'relation', 'evidenceIds', 'explanation']);
const LESSON_KEYS = new Set(['id', 'prompt', 'model', 'level', 'eventId', 'credit']);
const DECISION_KEYS = new Set(['id', 'eventId', 'evidenceIds', 'options', 'nextCheck', 'expires']);

function checkAllowedKeys(obj, allowed, required) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) return false;
  }
  for (const r of required) {
    if (!Object.hasOwn(obj, r)) return false;
  }
  return true;
}

function parseUtcSec(v) {
  if (typeof v !== 'string' || !UTC_ISO_RE.test(v)) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace('.000Z', 'Z') === v ? ms : null;
}

function isCleanText(v, maxLen = 500, allowLf = false) {
  if (typeof v !== 'string' || v.length === 0 || v.length > maxLen || v.trim() !== v) return false;
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (allowLf && c === 0x0a) continue;
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return false;
  }
  return true;
}

function isValidHttpsUrl(urlStr, allowedHosts) {
  if (typeof urlStr !== 'string' || urlStr.length === 0 || urlStr.length > 500) return false;
  // Raw-text checks first: WHATWG URL parsing strips \t\r\n and elides an
  // explicit :443, which would hide controls/ports the contract forbids.
  if (/[\u0000-\u0020\u007f-\u009f]/.test(urlStr)) return false;
  const schemeEnd = urlStr.indexOf('://');
  if (schemeEnd < 0) return false;
  const authority = urlStr.slice(schemeEnd + 3).split(/[/?#]/)[0];
  if (authority.includes('@') || authority.includes(':')) return false;
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password || u.search || u.hash || u.port) return false;
  return allowedHosts.includes(u.hostname);
}

function isUnknownOrigin(originId) {
  return typeof originId === 'string' && originId.startsWith('unknown_');
}

function resolveCoverageForArea(areaId, source, domain, covMap, areaById) {
  const maxRank = LEVEL_RANK.get(source.reportingGranularity);
  let curId = areaId;
  while (curId) {
    const area = areaById.get(curId);
    if (!area) return null;
    const rank = LEVEL_RANK.get(area.level);
    if (rank < maxRank) return null; // Stop at Source.reportingGranularity
    const row = covMap.get(`${source.id}\0${curId}\0${domain}`);
    if (row) return row;
    if (rank === maxRank) return null;
    curId = area.parentId || null;
  }
  return null;
}

function isReportCovered(report, sourceById, covMap, areaById) {
  const source = sourceById.get(report.sourceId);
  if (!source) return false;
  for (const areaId of report.areaIds) {
    const row = resolveCoverageForArea(areaId, source, report.domain, covMap, areaById);
    if (!row || row.state !== 'ok' || (row.completeness !== 'complete' && row.completeness !== 'partial')) {
      return false;
    }
  }
  return true;
}

function isReportInTime(report, source, nowMs) {
  const expMs = parseUtcSec(report.expires);
  const retMs = parseUtcSec(report.retrieved);
  const revDueMs = parseUtcSec(source.reviewDue);
  const earliestCutoff = Math.min(expMs, revDueMs, retMs + source.maxAgeSec * 1000);
  return nowMs < earliestCutoff;
}

export function checkManifestKeys(manifest) {
  return checkAllowedKeys(manifest, MANIFEST_KEYS, [
    'schema',
    'epoch',
    'spec',
    'mode',
    'generation',
    'issued',
    'bundleBytes',
    'sha256',
    'sources',
    'coverage',
  ]);
}

export function validateSnapshotCore(manifestRaw, bundleRaw, actualBundleHash) {
  const mParsed = parseStrictJson(manifestRaw, MAX_MANIFEST_BYTES);
  if (!mParsed.ok) return { ok: false, error: `Manifest parse failed: ${mParsed.error}` };
  const bParsed = parseStrictJson(bundleRaw, MAX_BUNDLE_BYTES);
  if (!bParsed.ok) return { ok: false, error: `Bundle parse failed: ${bParsed.error}` };

  const manifest = mParsed.value;
  const bundle = bParsed.value;
  const bundleByteLength =
    typeof bundleRaw === 'string'
      ? utf8Encoder.encode(bundleRaw).byteLength
      : bundleRaw instanceof Uint8Array
        ? bundleRaw.byteLength
        : -1;

  if (!checkManifestKeys(manifest)) {
    return { ok: false, error: 'Manifest keys invalid' };
  }
  if (manifest.schema !== 3) return { ok: false, error: 'Manifest.schema must be 3' };
  if (!Number.isInteger(manifest.epoch) || manifest.epoch < 0 || manifest.epoch > 2147483647) {
    return { ok: false, error: 'Invalid Manifest.epoch' };
  }
  if (!isCleanText(manifest.spec, 64)) return { ok: false, error: 'Invalid Manifest.spec' };
  if (!MODES.has(manifest.mode)) return { ok: false, error: 'Invalid Manifest.mode' };
  if (typeof manifest.generation !== 'string' || !GEN_RE.test(manifest.generation)) {
    return { ok: false, error: 'Invalid Manifest.generation' };
  }
  const issuedMs = parseUtcSec(manifest.issued);
  if (issuedMs === null) return { ok: false, error: 'Invalid Manifest.issued' };

  const hasPrior = Object.hasOwn(manifest, 'prior');
  const hasPriorHash = Object.hasOwn(manifest, 'priorHash');
  if (hasPrior !== hasPriorHash) return { ok: false, error: 'prior and priorHash must appear together' };
  if (manifest.mode === 'initial') {
    if (manifest.epoch !== 0 || hasPrior) return { ok: false, error: 'initial mode requires epoch 0 and no prior' };
  } else if (manifest.mode === 'purge') {
    if (manifest.epoch < 1 || hasPrior) return { ok: false, error: 'purge mode requires epoch >= 1 and no prior' };
  } else if (manifest.mode === 'regular') {
    if (
      !hasPrior ||
      !isGenerationId(manifest.prior) ||
      !isSha256(manifest.priorHash) ||
      manifest.prior === manifest.generation
    ) {
      return { ok: false, error: 'regular mode requires valid distinct prior and priorHash' };
    }
  }

  if (
    manifest.bundleBytes !== bundleByteLength ||
    manifest.bundleBytes < 1 ||
    manifest.bundleBytes > MAX_BUNDLE_BYTES
  ) {
    return { ok: false, error: 'Manifest.bundleBytes mismatch or out of range' };
  }
  if (manifest.sha256 !== actualBundleHash) {
    return { ok: false, error: 'Manifest.sha256 does not match exact bundle bytes' };
  }

  // Validate Bundle envelope
  if (
    !checkAllowedKeys(bundle, BUNDLE_KEYS, [
      'schema',
      'generation',
      'areas',
      'reports',
      'assessments',
      'links',
      'lessons',
      'decisions',
    ])
  ) {
    return { ok: false, error: 'Bundle keys invalid' };
  }
  if (bundle.schema !== 3) return { ok: false, error: 'Bundle.schema must be 3' };
  if (bundle.generation !== manifest.generation)
    return { ok: false, error: 'Bundle.generation != Manifest.generation' };

  if (!Array.isArray(manifest.sources) || manifest.sources.length > 32) {
    return { ok: false, error: 'Manifest.sources cap exceeded' };
  }
  if (!Array.isArray(manifest.coverage) || manifest.coverage.length > 500) {
    return { ok: false, error: 'Manifest.coverage cap exceeded (max 500)' };
  }
  if (!Array.isArray(bundle.areas) || bundle.areas.length === 0 || bundle.areas.length > 2000) {
    return { ok: false, error: 'Bundle.areas invalid or > 2000' };
  }
  if (!Array.isArray(bundle.reports) || bundle.reports.length > 1000) {
    return { ok: false, error: 'Bundle.reports > 1000' };
  }
  if (!Array.isArray(bundle.assessments) || bundle.assessments.length > 1000) {
    return { ok: false, error: 'Bundle.assessments > 1000' };
  }
  if (!Array.isArray(bundle.links) || bundle.links.length > 2000) {
    return { ok: false, error: 'Bundle.links > 2000' };
  }
  if (!Array.isArray(bundle.lessons) || bundle.lessons.length > 100) {
    return { ok: false, error: 'Bundle.lessons > 100' };
  }
  if (!Array.isArray(bundle.decisions) || bundle.decisions.length > 50) {
    return { ok: false, error: 'Bundle.decisions > 50' };
  }

  // Validate Areas (single world root, strictly coarser parent, cycle-free)
  const areaById = new Map();
  let worldRoots = 0;
  for (const a of bundle.areas) {
    if (!checkAllowedKeys(a, AREA_KEYS, ['id', 'label', 'level'])) return { ok: false, error: 'Area keys invalid' };
    if (!isId(a.id) || areaById.has(a.id)) return { ok: false, error: 'Invalid or duplicate Area.id' };
    if (!isCleanText(a.label, 500) || !LEVEL_RANK.has(a.level)) return { ok: false, error: 'Invalid Area label/level' };
    if (a.level === 'world') {
      if (a.parentId !== undefined) return { ok: false, error: 'World root must not have parentId' };
      worldRoots++;
    } else if (!isId(a.parentId)) {
      return { ok: false, error: 'Non-world Area requires parentId' };
    }
    areaById.set(a.id, a);
  }
  if (worldRoots !== 1) return { ok: false, error: 'Bundle.areas requires exactly one world root' };
  for (const a of bundle.areas) {
    if (a.parentId !== undefined) {
      const parent = areaById.get(a.parentId);
      if (!parent || LEVEL_RANK.get(parent.level) >= LEVEL_RANK.get(a.level)) {
        return { ok: false, error: 'Area.parentId must reference strictly coarser Area' };
      }
    }
  }

  // Validate Sources
  const sourceById = new Map();
  for (const src of manifest.sources) {
    if (
      !checkAllowedKeys(src, SOURCE_KEYS, [
        'id',
        'label',
        'allowedHosts',
        'isPrimaryAuthority',
        'reportingGranularity',
        'rightsURL',
        'credit',
        'checked',
        'reviewDue',
        'maxAgeSec',
      ])
    ) {
      return { ok: false, error: 'Source keys invalid' };
    }
    if (!isId(src.id) || sourceById.has(src.id)) return { ok: false, error: 'Invalid or duplicate Source.id' };
    if (!isCleanText(src.label, 500) || !isCleanText(src.credit, 500))
      return { ok: false, error: 'Invalid Source text' };
    if (typeof src.isPrimaryAuthority !== 'boolean') return { ok: false, error: 'Invalid Source.isPrimaryAuthority' };
    if (!LEVEL_RANK.has(src.reportingGranularity)) return { ok: false, error: 'Invalid Source.reportingGranularity' };
    if (!Array.isArray(src.allowedHosts) || src.allowedHosts.length < 1 || src.allowedHosts.length > 4) {
      return { ok: false, error: 'Source.allowedHosts must have 1..4 hosts' };
    }
    const hostSeen = new Set();
    for (const h of src.allowedHosts) {
      if (typeof h !== 'string' || !DNS_HOST_RE.test(h) || hostSeen.has(h)) {
        return { ok: false, error: 'Invalid or duplicate Source.allowedHosts entry' };
      }
      hostSeen.add(h);
    }
    if (!isValidHttpsUrl(src.rightsURL, src.allowedHosts))
      return { ok: false, error: 'Source.rightsURL invalid or host not allowed' };
    if (parseUtcSec(src.checked) === null || parseUtcSec(src.reviewDue) === null)
      return { ok: false, error: 'Invalid Source timestamps' };
    if (!Number.isInteger(src.maxAgeSec) || src.maxAgeSec < 60 || src.maxAgeSec > 604800) {
      return { ok: false, error: 'Invalid Source.maxAgeSec' };
    }
    sourceById.set(src.id, src);
  }

  // Validate Coverage (cross-envelope sourceId & areaId integrity + reportingGranularity bound)
  const covMap = new Map();
  for (const c of manifest.coverage) {
    if (!checkAllowedKeys(c, COVERAGE_KEYS, ['sourceId', 'areaId', 'domain', 'checked', 'state', 'completeness'])) {
      return { ok: false, error: 'Coverage keys invalid' };
    }
    const src = sourceById.get(c.sourceId);
    const area = areaById.get(c.areaId);
    if (!src || !area) return { ok: false, error: 'Coverage references unknown sourceId or areaId' };
    if (!DOMAINS.has(c.domain) || !COV_STATES.has(c.state) || !COV_COMPLETENESS.has(c.completeness)) {
      return { ok: false, error: 'Invalid Coverage enum' };
    }
    if (parseUtcSec(c.checked) === null) return { ok: false, error: 'Invalid Coverage.checked' };
    if (c.state === 'ok' && c.completeness === 'unknown') {
      return { ok: false, error: 'Coverage state ok requires completeness complete or partial' };
    }
    if (c.state !== 'ok' && c.completeness !== 'unknown') {
      return { ok: false, error: 'Non-ok Coverage state requires completeness unknown' };
    }
    // RC7 M1: Coverage area level must be at or finer than Source.reportingGranularity.
    if (LEVEL_RANK.get(area.level) < LEVEL_RANK.get(src.reportingGranularity)) {
      return { ok: false, error: 'Coverage area level is coarser than Source.reportingGranularity' };
    }
    const key = `${c.sourceId}\0${c.areaId}\0${c.domain}`;
    if (covMap.has(key)) return { ok: false, error: 'Duplicate Coverage key' };
    covMap.set(key, c);
  }

  // Validate Reports
  const reportById = new Map();
  const chains = new Map();
  const eventIds = new Set();
  for (const r of bundle.reports) {
    if (
      !checkAllowedKeys(r, REPORT_KEYS, [
        'id',
        'eventId',
        'revision',
        'originId',
        'sourceId',
        'domain',
        'areaIds',
        'title',
        'summary',
        'reason',
        'url',
        'timeBasis',
        'published',
        'retrieved',
        'expires',
        'kind',
        'issuerState',
        'impact',
        'reach',
      ])
    ) {
      return { ok: false, error: 'Report keys invalid' };
    }
    if (!isId(r.id) || reportById.has(r.id)) return { ok: false, error: 'Invalid or duplicate Report.id' };
    if (!isId(r.eventId) || !isId(r.originId)) return { ok: false, error: 'Invalid eventId/originId' };
    const src = sourceById.get(r.sourceId);
    if (!src) return { ok: false, error: 'Report references unknown sourceId' };
    if (!DOMAINS.has(r.domain)) return { ok: false, error: 'Invalid Report.domain' };
    if (!Number.isInteger(r.revision) || r.revision < 1 || r.revision > 10000)
      return { ok: false, error: 'Invalid Report.revision' };
    if (!Array.isArray(r.areaIds) || r.areaIds.length === 0)
      return { ok: false, error: 'Report.areaIds must be nonempty' };
    const aSeen = new Set();
    for (const aId of r.areaIds) {
      if (!areaById.has(aId) || aSeen.has(aId)) return { ok: false, error: 'Invalid or duplicate Report.areaIds' };
      aSeen.add(aId);
    }
    if (!isCleanText(r.title, 120) || !isCleanText(r.summary, 500) || !isCleanText(r.reason, 500)) {
      return { ok: false, error: 'Invalid Report title/summary/reason' };
    }
    if (r.verbatimAlert !== undefined) {
      if (r.domain !== 'hazards') return { ok: false, error: 'verbatimAlert allowed only when domain is hazards' };
      if (!isCleanText(r.verbatimAlert, 4000, true)) return { ok: false, error: 'Invalid Report.verbatimAlert' };
    }
    if (!isValidHttpsUrl(r.url, src.allowedHosts))
      return { ok: false, error: 'Report.url host not in Source.allowedHosts or invalid HTTPS' };
    if (!TIME_BASES.has(r.timeBasis) || !KINDS.has(r.kind) || !ISSUER_STATES.has(r.issuerState)) {
      return { ok: false, error: 'Invalid Report enum' };
    }
    if (
      !Number.isInteger(r.impact) ||
      r.impact < 0 ||
      r.impact > 3 ||
      !Number.isInteger(r.reach) ||
      r.reach < 0 ||
      r.reach > 3
    ) {
      return { ok: false, error: 'Invalid Report impact/reach' };
    }
    const pubMs = parseUtcSec(r.published);
    const retMs = parseUtcSec(r.retrieved);
    const expMs = parseUtcSec(r.expires);
    if (pubMs === null || retMs === null || expMs === null) return { ok: false, error: 'Invalid Report timestamps' };
    if (pubMs > retMs || retMs > issuedMs || expMs <= pubMs)
      return { ok: false, error: 'Invalid Report time ordering' };

    if (r.kind === 'observation') {
      if (r.occurred === undefined) return { ok: false, error: 'observation requires occurred' };
      if (r.validFrom !== undefined || r.validTo !== undefined)
        return { ok: false, error: 'observation forbids validFrom/validTo' };
      const occMs = parseUtcSec(r.occurred);
      if (occMs === null || occMs > pubMs) return { ok: false, error: 'Invalid observation occurred timestamp' };
    } else {
      if (r.occurred !== undefined) return { ok: false, error: 'forecast/scenario forbids occurred' };
      if (r.validFrom === undefined || r.validTo === undefined)
        return { ok: false, error: 'forecast/scenario requires validFrom/validTo' };
      const vfMs = parseUtcSec(r.validFrom);
      const vtMs = parseUtcSec(r.validTo);
      if (vfMs === null || vtMs === null || vfMs >= vtMs || expMs > vtMs) {
        return { ok: false, error: 'Invalid forecast/scenario interval' };
      }
    }

    if (r.revision === 1) {
      if (r.supersedesId !== undefined) return { ok: false, error: 'revision 1 forbids supersedesId' };
    } else if (!isId(r.supersedesId) || r.supersedesId === r.id) {
      return { ok: false, error: 'revision > 1 requires valid supersedesId' };
    }

    const chainKey = `${r.eventId}\0${r.originId}`;
    let revMap = chains.get(chainKey);
    if (!revMap) {
      revMap = new Map();
      chains.set(chainKey, revMap);
    }
    if (revMap.has(r.revision)) return { ok: false, error: 'Duplicate (eventId, originId, revision)' };
    revMap.set(r.revision, r);
    reportById.set(r.id, r);
    eventIds.add(r.eventId);
  }

  // Resolve latest tips across all chains BEFORE status/expiry filters
  const latestTipIds = new Set();
  const activeInTimeTipIds = new Set();
  for (const revMap of chains.values()) {
    const revs = [...revMap.keys()].sort((a, b) => a - b);
    for (let i = 0; i < revs.length; i++) {
      const rec = revMap.get(revs[i]);
      if (i > 0 && revs[i] !== revs[i - 1] + 1) return { ok: false, error: 'Non-consecutive revision chain' };
      if (rec.revision > 1) {
        const prev = reportById.get(rec.supersedesId);
        if (
          !prev ||
          prev.eventId !== rec.eventId ||
          prev.originId !== rec.originId ||
          prev.revision !== rec.revision - 1
        ) {
          return { ok: false, error: 'Broken supersedesId reference' };
        }
      }
    }
    const tip = revMap.get(revs[revs.length - 1]);
    latestTipIds.add(tip.id);
    const src = sourceById.get(tip.sourceId);
    if (tip.issuerState === 'active' && isReportInTime(tip, src, issuedMs)) {
      activeInTimeTipIds.add(tip.id);
    }
  }

  // Validate Assessments: strict 1-to-1 with active in-time tips (RC7 H3 Option A + RC8 M-3).
  const assessmentById = new Map();
  const assessmentByReportId = new Map();
  for (const asmt of bundle.assessments) {
    if (
      !checkAllowedKeys(asmt, ASSESSMENT_KEYS, [
        'id',
        'reportId',
        'basis',
        'independentOriginsVerified',
        'evidenceIds',
        'checked',
        'until',
        'rationale',
      ])
    ) {
      return { ok: false, error: 'Assessment keys invalid' };
    }
    if (!isId(asmt.id) || assessmentById.has(asmt.id))
      return { ok: false, error: 'Invalid or duplicate Assessment.id' };
    if (assessmentByReportId.has(asmt.reportId)) return { ok: false, error: 'Duplicate Assessment for reportId' };
    if (!activeInTimeTipIds.has(asmt.reportId)) {
      return { ok: false, error: 'Assessment forbidden for expired, withdrawn, superseded, or issuer-disputed report' };
    }
    if (!ASSESSMENT_BASES.has(asmt.basis) || typeof asmt.independentOriginsVerified !== 'boolean') {
      return { ok: false, error: 'Invalid Assessment basis or independentOriginsVerified' };
    }
    if (!isCleanText(asmt.rationale, 500)) return { ok: false, error: 'Invalid Assessment.rationale' };
    if (!Array.isArray(asmt.evidenceIds)) return { ok: false, error: 'Assessment.evidenceIds must be an array' };
    const evSeen = new Set();
    for (const eId of asmt.evidenceIds) {
      if (typeof eId !== 'string' || !reportById.has(eId) || evSeen.has(eId)) {
        return { ok: false, error: 'Invalid or duplicate Assessment.evidenceIds entry' };
      }
      evSeen.add(eId);
    }

    const target = reportById.get(asmt.reportId);
    const targetPubMs = parseUtcSec(target.published);
    const checkedMs = parseUtcSec(asmt.checked);
    const untilMs = parseUtcSec(asmt.until);
    if (checkedMs === null || untilMs === null) return { ok: false, error: 'Invalid Assessment timestamps' };
    if (targetPubMs > checkedMs || checkedMs > issuedMs || checkedMs >= untilMs || untilMs <= issuedMs) {
      return { ok: false, error: 'Invalid Assessment time bounds' };
    }

    const targetSrc = sourceById.get(target.sourceId);
    const mustBeCorrob = asmt.basis === 'corroborated';
    if (asmt.independentOriginsVerified !== mustBeCorrob) {
      return { ok: false, error: 'independentOriginsVerified must be true iff basis is corroborated' };
    }

    // Validate cited evidence records (latest, in-time, covered, source within review)
    function isValidEvidence(evId, allowIssuerDisputed) {
      const ev = reportById.get(evId);
      if (!ev || !latestTipIds.has(evId)) return false;
      if (ev.issuerState === 'withdrawn') return false;
      if (ev.issuerState === 'disputed' && !allowIssuerDisputed) return false;
      const evSrc = sourceById.get(ev.sourceId);
      if (!isReportInTime(ev, evSrc, issuedMs)) return false;
      if (!isReportCovered(ev, sourceById, covMap, areaById)) return false;
      return true;
    }

    if (asmt.basis === 'authority') {
      if (asmt.evidenceIds.length !== 1 || asmt.evidenceIds[0] !== target.id) {
        return { ok: false, error: 'authority basis requires evidenceIds === [reportId]' };
      }
      if (!targetSrc.isPrimaryAuthority || isUnknownOrigin(target.originId) || !isValidEvidence(target.id, false)) {
        return {
          ok: false,
          error: 'authority basis requires primary authority, known origin, and valid covered evidence',
        };
      }
    } else if (asmt.basis === 'corroborated') {
      if (!evSeen.has(target.id))
        return { ok: false, error: 'corroborated basis must include reportId in evidenceIds' };
      const origins = new Set();
      for (const eId of asmt.evidenceIds) {
        if (!isValidEvidence(eId, false)) return { ok: false, error: 'corroborated cited invalid evidence' };
        const ev = reportById.get(eId);
        if (ev.eventId !== target.eventId || ev.kind !== target.kind) {
          return { ok: false, error: 'corroborated evidence must share eventId and Report.kind' };
        }
        if (parseUtcSec(ev.published) > checkedMs) {
          return { ok: false, error: 'corroborated evidence.published > assessment.checked' };
        }
        if (isUnknownOrigin(ev.originId)) {
          return { ok: false, error: 'corroborated cannot rely on unknown_ origin' };
        }
        origins.add(ev.originId);
      }
      if (origins.size < 2) return { ok: false, error: 'corroborated requires >=2 distinct known origins' };
    } else if (asmt.basis === 'disputed') {
      if (asmt.evidenceIds.length === 0 || (asmt.evidenceIds.length === 1 && asmt.evidenceIds[0] === target.id)) {
        return { ok: false, error: 'disputed basis requires conflicting evidence beyond reportId alone' };
      }
      for (const eId of asmt.evidenceIds) {
        if (!isValidEvidence(eId, true)) return { ok: false, error: 'disputed cited invalid evidence' };
        const ev = reportById.get(eId);
        if (ev.eventId !== target.eventId || parseUtcSec(ev.published) > checkedMs) {
          return { ok: false, error: 'disputed evidence must share eventId and published <= checked' };
        }
      }
    } else if (asmt.basis === 'unverified') {
      if (asmt.evidenceIds.length !== 0) return { ok: false, error: 'unverified requires empty evidenceIds' };
    }

    assessmentById.set(asmt.id, asmt);
    assessmentByReportId.set(asmt.reportId, asmt);
  }

  if (assessmentByReportId.size !== activeInTimeTipIds.size) {
    return { ok: false, error: 'Missing Assessment for one or more active in-time tips' };
  }

  // Validate Links
  for (const lk of bundle.links) {
    if (!checkAllowedKeys(lk, LINK_KEYS, ['fromEventId', 'toEventId', 'relation', 'evidenceIds', 'explanation'])) {
      return { ok: false, error: 'Link keys invalid' };
    }
    if (!eventIds.has(lk.fromEventId) || !eventIds.has(lk.toEventId) || lk.fromEventId === lk.toEventId) {
      return { ok: false, error: 'Invalid Link endpoints' };
    }
    if (!LINK_RELATIONS.has(lk.relation) || !isCleanText(lk.explanation, 500)) {
      return { ok: false, error: 'Invalid Link relation or explanation' };
    }
    if (!Array.isArray(lk.evidenceIds) || lk.evidenceIds.length === 0) {
      return { ok: false, error: 'Link.evidenceIds must be nonempty' };
    }
    const seen = new Set();
    for (const eId of lk.evidenceIds) {
      const ev = reportById.get(eId);
      if (!ev || seen.has(eId) || (ev.eventId !== lk.fromEventId && ev.eventId !== lk.toEventId)) {
        return { ok: false, error: 'Link.evidenceIds must cite unique bundle reports belonging to endpoints' };
      }
      seen.add(eId);
    }
  }

  // Validate Lessons
  const lessonIds = new Set();
  for (const ls of bundle.lessons) {
    if (!checkAllowedKeys(ls, LESSON_KEYS, ['id', 'prompt', 'model', 'level', 'credit'])) {
      return { ok: false, error: 'Lesson keys invalid' };
    }
    if (!isId(ls.id) || lessonIds.has(ls.id)) return { ok: false, error: 'Invalid or duplicate Lesson.id' };
    if (
      !isCleanText(ls.prompt, 500) ||
      !isCleanText(ls.model, 500) ||
      !isCleanText(ls.credit, 500) ||
      !LESSON_LEVELS.has(ls.level)
    ) {
      return { ok: false, error: 'Invalid Lesson fields' };
    }
    if (ls.eventId !== undefined && !eventIds.has(ls.eventId)) return { ok: false, error: 'Lesson.eventId unknown' };
    lessonIds.add(ls.id);
  }

  // Validate Decisions (RC7 M6 temporal ordering bounds)
  const decisionIds = new Set();
  for (const dec of bundle.decisions) {
    if (!checkAllowedKeys(dec, DECISION_KEYS, ['id', 'eventId', 'evidenceIds', 'options', 'nextCheck', 'expires'])) {
      return { ok: false, error: 'Decision keys invalid' };
    }
    if (!isId(dec.id) || decisionIds.has(dec.id) || !eventIds.has(dec.eventId)) {
      return { ok: false, error: 'Invalid Decision id/eventId' };
    }
    if (!Array.isArray(dec.options) || dec.options.length < 1 || dec.options.length > 3) {
      return { ok: false, error: 'Decision.options must have 1..3 entries' };
    }
    for (const opt of dec.options) {
      if (!isCleanText(opt, 500)) return { ok: false, error: 'Invalid Decision option text' };
    }
    if (!Array.isArray(dec.evidenceIds) || dec.evidenceIds.length === 0) {
      return { ok: false, error: 'Decision.evidenceIds must be nonempty' };
    }
    const ncMs = parseUtcSec(dec.nextCheck);
    const expMs = parseUtcSec(dec.expires);
    if (ncMs === null || expMs === null || issuedMs > ncMs || ncMs > expMs) {
      return { ok: false, error: 'Invalid Decision nextCheck/expires ordering relative to manifest.issued' };
    }
    const seen = new Set();
    for (const eId of dec.evidenceIds) {
      const ev = reportById.get(eId);
      if (!ev || seen.has(eId) || ev.eventId !== dec.eventId) {
        return { ok: false, error: 'Decision.evidenceIds must cite unique reports for eventId' };
      }
      const evPubMs = parseUtcSec(ev.published);
      const evExpMs = parseUtcSec(ev.expires);
      if (evPubMs > issuedMs || expMs > evExpMs) {
        return { ok: false, error: 'Decision temporal bounds violated against cited evidence' };
      }
      // MPES §6: every cited revision must be latest, current, confirmed, undisputed.
      if (!latestTipIds.has(eId) || ev.issuerState !== 'active') {
        return { ok: false, error: 'Decision.evidenceIds must cite latest active revisions' };
      }
      const evAsmt = assessmentByReportId.get(eId);
      if (
        !evAsmt ||
        (evAsmt.basis !== 'authority' && evAsmt.basis !== 'corroborated') ||
        !(parseUtcSec(evAsmt.until) > issuedMs)
      ) {
        return { ok: false, error: 'Decision evidence lacks a current authority/corroborated assessment' };
      }
      const evSrc = sourceById.get(ev.sourceId);
      if (!isReportInTime(ev, evSrc, issuedMs) || !isReportCovered(ev, sourceById, covMap, areaById)) {
        return { ok: false, error: 'Decision evidence must be in-time and covered at issued' };
      }
      seen.add(eId);
    }
    decisionIds.add(dec.id);
  }

  return { ok: true, manifest, bundle, bundleSha256: actualBundleHash };
}

/**
 * Whether cross-generation continuity must be enforced for this import
 * (convergence P1-1): only regular-mode generations continuing the same
 * epoch as the persisted checkpoint. Epoch advances and initial/purge
 * resets legitimately start a fresh chain set (mirrors sync-core, where
 * verifyCrossGenChains runs only on the regular path and epoch advance
 * clears the cached baseline). A legacy checkpoint without an epoch stamp
 * counts as same-epoch, matching checkSnapshotChain's convention.
 */
export function crossGenApplies({ checkpoint, authorityEpoch, manifestMode }) {
  if (!checkpoint || manifestMode !== 'regular') return false;
  if (Number.isInteger(checkpoint.epoch) && checkpoint.epoch < authorityEpoch) return false;
  return true;
}

/**
 * Cross-generation continuity between two validated snapshots (qqz A-L1):
 * reused Report/Assessment ids must carry identical bytes, every prior
 * revision must survive under the same id, revisions must not regress, and a
 * chain with any still-in-time report must not silently disappear. Shared by
 * the public sync state machine and the Private import path so neither can
 * accept a generation the other would reject. Timestamps here use NaN for
 * invalid values (comparisons then fail closed), matching the original
 * sync-core parseUtcSec contract.
 */
export function verifyCrossGenChains(prevManifest, prevBundle, nextManifest, nextBundle) {
  const ms = (v) => parseUtcSec(v) ?? Number.NaN;
  const prevReportsById = new Map(prevBundle.reports.map((r) => [r.id, r]));
  const nextReportsById = new Map(nextBundle.reports.map((r) => [r.id, r]));
  const prevAsmtsById = new Map(prevBundle.assessments.map((a) => [a.id, a]));
  const nextAsmtsById = new Map(nextBundle.assessments.map((a) => [a.id, a]));

  for (const [id, rNext] of nextReportsById) {
    const rPrev = prevReportsById.get(id);
    if (rPrev && canonicalizeJcs(rPrev) !== canonicalizeJcs(rNext)) {
      return { ok: false, error: `Mutated bytes under reused Report.id: ${id}` };
    }
  }
  for (const [id, aNext] of nextAsmtsById) {
    const aPrev = prevAsmtsById.get(id);
    if (aPrev && canonicalizeJcs(aPrev) !== canonicalizeJcs(aNext)) {
      return { ok: false, error: `Mutated bytes under reused Assessment.id: ${id}` };
    }
  }

  const prevChains = new Map();
  for (const r of prevBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = prevChains.get(k);
    if (!m) {
      m = new Map();
      prevChains.set(k, m);
    }
    m.set(r.revision, r);
  }
  const nextChains = new Map();
  for (const r of nextBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = nextChains.get(k);
    if (!m) {
      m = new Map();
      nextChains.set(k, m);
    }
    m.set(r.revision, r);
  }

  const nextIssuedMs = ms(nextManifest.issued);
  const nextSourceById = new Map(nextManifest.sources.map((s) => [s.id, s]));

  for (const [chainKey, prevRevMap] of prevChains) {
    const prevMaxRev = Math.max(...prevRevMap.keys());
    const nextRevMap = nextChains.get(chainKey);

    const anyStillInTime = [...prevRevMap.values()].some((r) => {
      const src = nextSourceById.get(r.sourceId) || prevManifest.sources.find((s) => s.id === r.sourceId);
      const cutoff = Math.min(ms(r.expires), ms(src.reviewDue), ms(r.retrieved) + src.maxAgeSec * 1000);
      return nextIssuedMs < cutoff;
    });

    if (!nextRevMap) {
      if (anyStillInTime) {
        return { ok: false, error: `Active chain disappeared without withdrawal/expiry: ${chainKey}` };
      }
      continue;
    }

    const nextMaxRev = Math.max(...nextRevMap.keys());
    if (nextMaxRev < prevMaxRev) {
      return { ok: false, error: `Revision regression/truncation detected on ${chainKey}` };
    }
    for (const [rev, prevRec] of prevRevMap) {
      const nextRecAtRev = nextRevMap.get(rev);
      if (!nextRecAtRev || nextRecAtRev.id !== prevRec.id) {
        return { ok: false, error: `Prior revision ${rev} missing or renumbered on ${chainKey}` };
      }
    }
  }

  return { ok: true };
}

/**
 * Shared snapshot-chain rules for consumers that verify a single signed
 * snapshot without the full sync state machine (private import). Mirrors the
 * mode/chain, prior-linkage, checkpoint-equivocation, and post-suspension
 * checks in client sync-core so import cannot accept what refresh rejects.
 */
export function checkSnapshotChain({ manifest, authority, manifestSha256, checkpoint = null, suspension = null }) {
  const fail = (error) => ({ ok: false, error });
  if (!manifest || !authority || !Array.isArray(authority.epochChain) || authority.epochChain.length === 0) {
    return fail('Snapshot chain inputs invalid');
  }
  const chain = authority.epochChain;
  const tip = chain[chain.length - 1];
  if (!tip || tip.issued !== manifest.issued) {
    return fail('Manifest.issued does not match authenticated epochChain tip');
  }
  if (parseUtcSec(manifest.issued) > parseUtcSec(authority.issued)) {
    return fail('Manifest.issued after AuthorityStatement.issued');
  }
  if (checkpoint) {
    if (checkpoint.generation === manifest.generation && checkpoint.manifestSha256 !== manifestSha256) {
      return fail('Same generation ID with changed manifest bytes (checkpoint equivocation)');
    }
    if (checkpoint.issued === manifest.issued && checkpoint.generation !== manifest.generation) {
      return fail('Same-issued forked generation rejected (checkpoint equivocation)');
    }
    // Same-epoch continuity (mirrors sync-core): a different-generation
    // checkpoint must appear exactly in epochChain, with strictly monotonic
    // issued stamps. Epoch-advanced checkpoints skip continuity (the new
    // epoch chain legitimately starts fresh); an aged-out checkpoint missing
    // from a rolled-over incomplete window rebaselines.
    if (checkpoint.generation !== manifest.generation) {
      // Skip only on a genuine epoch advance (valid checkpoint epoch strictly
      // older); absent/lax epochs are same-epoch (legacy checkpoints).
      const validEpoch = Number.isInteger(checkpoint.epoch) && checkpoint.epoch >= 0;
      const epochAdvanced = validEpoch && checkpoint.epoch < authority.epoch;
      if (!epochAdvanced) {
        if (!(parseUtcSec(manifest.issued) > parseUtcSec(checkpoint.issued))) {
          return fail('Manifest.issued must be strictly after checkpoint.issued');
        }
        const entry = chain.find((e) => e.generation === checkpoint.generation);
        if (entry && (entry.manifestSha256 !== checkpoint.manifestSha256 || entry.issued !== checkpoint.issued)) {
          return fail('Checkpoint generation equivocation in epochChain');
        }
        if (!entry) {
          const agedOutAllowed = checkpoint.epoch === undefined || (validEpoch && checkpoint.epoch <= authority.epoch);
          const agedOut =
            agedOutAllowed &&
            authority.epochChainComplete !== true &&
            parseUtcSec(checkpoint.issued) < parseUtcSec(chain[0].issued);
          if (!agedOut) return fail('Stored checkpoint missing from epochChain (continuity violation)');
        }
      }
    }
  }
  if (suspension && suspension.suspendedAt && authority.epoch === suspension.suspendedEpoch) {
    const suspMs = parseUtcSec(suspension.suspendedAt);
    if (!(parseUtcSec(authority.issued) > suspMs) || !(parseUtcSec(manifest.issued) > suspMs)) {
      return fail('Same-epoch suspension recovery requires both issued stamps > suspendedAt');
    }
    if ((manifest.mode === 'initial' || manifest.mode === 'purge') && !suspension.suspendedAtEpochBoundary) {
      return fail('Same-epoch initial/purge recovery permitted only after epoch-boundary suspension');
    }
  }
  if (manifest.mode === 'initial' || manifest.mode === 'purge') {
    if (chain.length !== 1 || authority.epochChainComplete !== true) {
      return fail(`${manifest.mode} requires len(epochChain) === 1 and epochChainComplete === true`);
    }
  } else if (manifest.mode === 'regular') {
    if (chain.length < 2) return fail('regular mode requires len(epochChain) >= 2');
    const prev = chain[chain.length - 2];
    if (prev.generation !== manifest.prior || prev.manifestSha256 !== manifest.priorHash) {
      return fail('epochChain[-2] does not match prior manifest');
    }
    if (!(parseUtcSec(prev.issued) < parseUtcSec(manifest.issued))) {
      return fail('epochChain[-2].issued must precede Manifest.issued');
    }
  }
  return { ok: true };
}

export function projectSnapshot(manifest, bundle, nowIso, selectedAreaId) {
  const nowMs = parseUtcSec(nowIso);
  const issuedMs = parseUtcSec(manifest.issued);
  if (nowMs === null || issuedMs === null) return { ok: false, error: 'Invalid timestamp' };

  // Clock skew > 5 min behind issued -> Unknown time & fail closed (P2-58).
  if (nowMs < issuedMs - 5 * 60 * 1000) {
    return {
      ok: true,
      unknownTime: true,
      world: [],
      place: [],
      forecast: [],
      context: [],
      disputed: [],
      decisions: [],
    };
  }

  const areaById = new Map(bundle.areas.map((a) => [a.id, a]));
  const sourceById = new Map(manifest.sources.map((s) => [s.id, s]));
  const covMap = new Map(manifest.coverage.map((c) => [`${c.sourceId}\0${c.areaId}\0${c.domain}`, c]));
  const reportById = new Map(bundle.reports.map((r) => [r.id, r]));
  const asmtByReportId = new Map(bundle.assessments.map((a) => [a.reportId, a]));

  // Build chains & tips
  const chains = new Map();
  for (const r of bundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = chains.get(k);
    if (!m) {
      m = new Map();
      chains.set(k, m);
    }
    m.set(r.revision, r);
  }
  const latestTipIds = new Set();
  for (const revMap of chains.values()) {
    const maxRev = Math.max(...revMap.keys());
    latestTipIds.add(revMap.get(maxRev).id);
  }

  function isLiveCoveredEvidence(evId, allowIssuerDisputed) {
    const ev = reportById.get(evId);
    if (!ev || !latestTipIds.has(evId)) return false;
    if (ev.issuerState === 'withdrawn') return false;
    if (ev.issuerState === 'disputed' && !allowIssuerDisputed) return false;
    const src = sourceById.get(ev.sourceId);
    if (!isReportInTime(ev, src, nowMs)) return false;
    return isReportCovered(ev, sourceById, covMap, areaById);
  }

  // Project status per report (offline recomputation at nowMs without mutating issuer bytes)
  const projectedStatusById = new Map();
  for (const r of bundle.reports) {
    if (!latestTipIds.has(r.id)) {
      projectedStatusById.set(r.id, 'unverified');
      continue;
    }
    if (r.issuerState === 'withdrawn') {
      projectedStatusById.set(r.id, 'withdrawn');
      continue;
    }
    const src = sourceById.get(r.sourceId);
    if (!isReportInTime(r, src, nowMs) || !isReportCovered(r, sourceById, covMap, areaById)) {
      projectedStatusById.set(r.id, 'unverified');
      continue;
    }
    if (r.issuerState === 'disputed') {
      projectedStatusById.set(r.id, 'disputed');
      continue;
    }
    const asmt = asmtByReportId.get(r.id);
    if (!asmt || nowMs >= parseUtcSec(asmt.until)) {
      projectedStatusById.set(r.id, 'unverified');
      continue;
    }
    if (asmt.basis === 'authority') {
      projectedStatusById.set(r.id, isLiveCoveredEvidence(r.id, false) ? 'confirmed' : 'unverified');
    } else if (asmt.basis === 'corroborated') {
      if (!isLiveCoveredEvidence(r.id, false)) {
        projectedStatusById.set(r.id, 'unverified');
      } else {
        const liveOrigins = new Set();
        for (const eId of asmt.evidenceIds) {
          if (isLiveCoveredEvidence(eId, false)) {
            const ev = reportById.get(eId);
            if (!isUnknownOrigin(ev.originId)) liveOrigins.add(ev.originId);
          }
        }
        projectedStatusById.set(r.id, liveOrigins.size >= 2 ? 'confirmed' : 'unverified');
      }
    } else if (asmt.basis === 'disputed') {
      const stillLive = asmt.evidenceIds.some((eId) => eId !== r.id && isLiveCoveredEvidence(eId, true));
      projectedStatusById.set(r.id, stillLive ? 'disputed' : 'unverified');
    } else {
      projectedStatusById.set(r.id, 'unverified');
    }
  }

  // Evaluate active contradicts links
  const contradictedEvents = new Set();
  for (const lk of bundle.links) {
    if (lk.relation !== 'contradicts') continue;
    let hasFrom = false;
    let hasTo = false;
    let allValid = true;
    for (const eId of lk.evidenceIds) {
      const ev = reportById.get(eId);
      const st = projectedStatusById.get(eId);
      if (!isLiveCoveredEvidence(eId, true) || st === 'withdrawn' || st === 'unverified') {
        allValid = false;
        break;
      }
      if (ev.eventId === lk.fromEventId) hasFrom = true;
      if (ev.eventId === lk.toEventId) hasTo = true;
    }
    if (allValid && hasFrom && hasTo) {
      contradictedEvents.add(lk.fromEventId);
      contradictedEvents.add(lk.toEventId);
    }
  }

  // Build P1 normalized projection input. Null-prototype map (qqz P2-4):
  // area ids are schema-validated strings, and "__proto__" is a legal id —
  // a plain {} would invoke the setter and silently drop that subtree.
  const areasTree = Object.create(null);
  for (const a of bundle.areas) areasTree[a.id] = [];
  for (const a of bundle.areas) {
    if (a.parentId) areasTree[a.parentId].push(a.id);
  }
  const p1Records = bundle.reports.map((r) => {
    const src = sourceById.get(r.sourceId);
    const effExpMs = Math.min(
      parseUtcSec(r.expires),
      parseUtcSec(src.reviewDue),
      parseUtcSec(r.retrieved) + src.maxAgeSec * 1000,
    );
    const status =
      contradictedEvents.has(r.eventId) && projectedStatusById.get(r.id) === 'confirmed'
        ? 'disputed'
        : projectedStatusById.get(r.id);
    const rec = {
      id: r.id,
      eventId: r.eventId,
      originId: r.originId,
      revision: r.revision,
      areaIds: r.areaIds,
      impact: r.impact,
      reach: r.reach,
      status,
      kind: r.kind,
      published: r.published,
      retrieved: r.retrieved,
      expires: new Date(effExpMs).toISOString().replace('.000Z', 'Z'),
      supersedesId: r.revision === 1 ? null : r.supersedesId,
    };
    if (r.kind === 'observation') rec.occurred = r.occurred;
    else {
      rec.validFrom = r.validFrom;
      rec.validTo = r.validTo;
    }
    return rec;
  });

  const p1 = selectBriefing({
    now: nowIso,
    issued: manifest.issued,
    areas: areasTree,
    selectedArea: selectedAreaId,
    records: p1Records,
  });
  if ('error' in p1) return { ok: false, error: 'P1 projection rejected bundle' };
  const fc = selectForecasts({
    now: nowIso,
    issued: manifest.issued,
    areas: areasTree,
    selectedArea: selectedAreaId,
    records: p1Records,
  });
  if ('error' in fc) return { ok: false, error: 'P1 projection rejected bundle' };

  // Wider-area context: confirmed observations filed for an ancestor of the selected area (never the
  // world root). The caller labels them apart; they are not local results (MPES §6).
  const ancestors = [];
  for (let a = areaById.get(selectedAreaId); a?.parentId; a = areaById.get(a.parentId)) {
    if (areaById.get(a.parentId)?.parentId) ancestors.push(a.parentId);
  }
  let context = [];
  if (ancestors.length > 0) {
    const wideEvents = new Set(
      p1Records.filter((r) => r.areaIds.some((id) => ancestors.includes(id))).map((r) => r.eventId),
    );
    const wide = selectBriefing({
      now: nowIso,
      issued: manifest.issued,
      areas: areasTree,
      selectedArea: ancestors.at(-1),
      records: p1Records.filter((r) => wideEvents.has(r.eventId)),
    });
    if ('error' in wide) return { ok: false, error: 'P1 projection rejected bundle' };
    context = wide.place.filter((id) => !p1.place.includes(id));
  }

  const disputedSet = new Set(p1.disputed);
  // Filter active Decisions: suppress at earlier of nextCheck and expires, or if ANY cited revision is not latest/in-time/confirmed/undisputed.
  const activeDecisions = bundle.decisions.filter((dec) => {
    const cutoff = Math.min(parseUtcSec(dec.nextCheck), parseUtcSec(dec.expires));
    if (nowMs >= cutoff) return false;
    if (disputedSet.has(dec.eventId)) return false;
    for (const eId of dec.evidenceIds) {
      if (!latestTipIds.has(eId)) return false;
      if (!isLiveCoveredEvidence(eId, false)) return false;
      if (projectedStatusById.get(eId) !== 'confirmed') return false;
    }
    return true;
  });

  return {
    ok: true,
    unknownTime: false,
    world: p1.world,
    place: p1.place,
    forecast: fc.forecast,
    context,
    disputed: p1.disputed,
    decisions: activeDecisions,
  };
}
