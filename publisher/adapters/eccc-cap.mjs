import crypto from 'node:crypto';
import { scoreEcccCap } from '../rubric.mjs';

// Only exact area labels can assign published geography. Office and metro routing
// hints do not establish that a neighbouring municipality is affected.
const publishedAreas = new Map([
  ['montréal', 'CA_QC_MTL'],
  ['montreal', 'CA_QC_MTL'],
  ['ville de québec', 'CA_QC_QBC'],
  ['quebec city', 'CA_QC_QBC'],
  ['québec city', 'CA_QC_QBC'],
  ['ottawa', 'CA_ON_OTT'],
  ['city of ottawa', 'CA_ON_OTT'],
  ['toronto', 'CA_ON_TOR'],
  ['city of toronto', 'CA_ON_TOR'],
  ['gatineau', 'CA_QC'],
  ['longueuil', 'CA_QC'],
  ['laval', 'CA_QC'],
  ['lévis', 'CA_QC'],
  ['mississauga', 'CA_ON'],
  ['brampton', 'CA_ON'],
  ['york region', 'CA_ON'],
]);

const MAX_CAP_XML_BYTES = 256_000;
const FORBIDDEN_XML_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const FORBIDDEN_PI_RE = /<\?(?!xml(?:\s|\?>))/i;

const XML_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

// One pass, so an escaped reference such as &amp;#224; stays text.
function unescapeXml(str) {
  return str.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|quot|apos|amp));/gi, (m, hex, dec, name) => {
    if (name) return XML_ENTITIES[name.toLowerCase()];
    const code = Number.parseInt(hex ?? dec, hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

// CDATA content is literal text: escape it so the tag and comment patterns below cannot read it as markup.
function escapeCdata(xml) {
  return xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  );
}

function extractTag(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = xml.match(re);
  return m ? unescapeXml(m[1]).trim() : null;
}

function extractAllBlocks(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => m[1]);
}

function toUtcIsoFloor(rawIso) {
  if (!rawIso) return null;
  const ms = Date.parse(rawIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

function stripControls(str, allowLf) {
  const norm = str.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let out = '';
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i);
    if (allowLf && c === 0x0a) {
      out += '\n';
    } else if (c > 0x1f && (c < 0x7f || c > 0x9f)) {
      out += norm[i];
    } else if (!allowLf && c === 0x0a) {
      out += ' ';
    }
  }
  return out.trim();
}

export function classifyEcccHourStatus(hourHttpStatus, parentOfficeDirOk) {
  if (hourHttpStatus === 200) return 'ok';
  if (hourHttpStatus === 404 && parentOfficeDirOk === true) return 'empty_hour';
  return 'failed';
}

export function parseEcccCapXml(xmlText, opts = {}) {
  if (typeof xmlText !== 'string' || xmlText.length === 0) {
    return { ok: false, error: 'Empty CAP XML' };
  }
  if (Buffer.byteLength(xmlText, 'utf8') > MAX_CAP_XML_BYTES) {
    return { ok: false, error: 'CAP XML exceeds 256000-byte cap' };
  }
  if (FORBIDDEN_XML_RE.test(xmlText) || FORBIDDEN_PI_RE.test(xmlText)) {
    return { ok: false, error: 'Hostile DOCTYPE/ENTITY or processing instruction rejected' };
  }
  const cleanXml = escapeCdata(xmlText).replace(/<!--[\s\S]*?-->/g, '');
  if (cleanXml.includes('<!--')) {
    return { ok: false, error: 'Malformed unclosed XML comment rejected' };
  }

  if (cleanXml.includes('<![CDATA[')) {
    return { ok: false, error: 'Malformed unclosed CDATA section rejected' };
  }

  const identifier = extractTag(cleanXml, 'identifier');
  const sender = extractTag(cleanXml, 'sender');
  const sentRaw = extractTag(cleanXml, 'sent');
  const status = extractTag(cleanXml, 'status');
  const msgType = extractTag(cleanXml, 'msgType');
  const scope = extractTag(cleanXml, 'scope');
  const refsRaw = extractTag(cleanXml, 'references') || '';

  if (!identifier || !sender || !sentRaw || status !== 'Actual' || scope !== 'Public') {
    return { ok: false, error: 'CAP alert missing required Actual/Public fields' };
  }
  const sentUtc = toUtcIsoFloor(sentRaw);
  if (!sentUtc) return { ok: false, error: 'Invalid CAP sent timestamp' };

  const infoBlocks = extractAllBlocks(cleanXml, 'info');
  if (infoBlocks.length === 0) return { ok: false, error: 'CAP alert contains no <info> blocks' };

  // Prefer en-CA for English UI first, falling back to first info block; bilingual blocks represent ONE issuer/origin.
  const parsedInfos = infoBlocks.map((blk) => ({
    language: extractTag(blk, 'language') || 'und',
    event: extractTag(blk, 'event') || '',
    severity: extractTag(blk, 'severity') || '',
    urgency: extractTag(blk, 'urgency') || '',
    headline: extractTag(blk, 'headline') || '',
    description: extractTag(blk, 'description') || '',
    instruction: extractTag(blk, 'instruction') || '',
    effective: toUtcIsoFloor(extractTag(blk, 'effective')) || sentUtc,
    expires: toUtcIsoFloor(extractTag(blk, 'expires')),
    areaDesc: extractTag(blk, 'areaDesc') || '',
    areaCount: extractAllBlocks(blk, 'areaDesc').length,
  }));
  const chosen = parsedInfos.find((x) => x.language.toLowerCase().startsWith('en')) || parsedInfos[0];
  if (!chosen.expires) return { ok: false, error: 'CAP info missing expires' };

  // A single schema-3 text field carries complete blocks in issuer order.
  // Never split conditional instructions into independent Decision choices.
  const blocks = [];
  for (const info of parsedInfos) {
    if (info.expires !== chosen.expires || info.effective !== chosen.effective) {
      return { ok: false, error: 'Inconsistent CAP validity windows' };
    }
    const content = [info.description, info.instruction]
      .filter(Boolean)
      .join('\n')
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, ' ');
    if (stripControls(content, true) !== content || !/^[a-zA-Z0-9-]{1,35}$/.test(info.language)) {
      return { ok: false, error: 'Unsupported CAP text or language' };
    }
    if (content) blocks.push(parsedInfos.length > 1 ? '[' + info.language + ']\n' + content : content);
  }
  const verbatimAlert = blocks.join('\n\n');
  if (verbatimAlert.length > 4000) {
    return {
      ok: true,
      omittedOversized: true,
      reason: 'Combined CAP text exceeds 4000-character verbatimAlert cap',
      coverageImpact: 'partial',
    };
  }

  const headlineClean = stripControls(chosen.headline || chosen.event, false).slice(0, 120);
  const areaClean = stripControls(chosen.areaDesc || 'Canada', false).slice(0, 120);
  const summary = stripControls(
    `${headlineClean.replace(/\.$/, '')} for ${areaClean}. Issued by ECCC (MSC).`,
    false,
  ).slice(0, 500);

  const shortHash = crypto.createHash('sha256').update(identifier, 'utf8').digest('hex').slice(0, 16);
  const references = refsRaw.split(/\s+/).filter(Boolean);
  const issuerState = msgType === 'Cancel' ? 'withdrawn' : 'active';
  const rubric = scoreEcccCap({
    severity: chosen.severity,
    urgency: chosen.urgency,
    msgType,
    headline: chosen.headline || chosen.event,
  });
  // An unlisted area gets the fetched province: the nation has no coverage row, so 'CA' would hide the alert.
  const fallback = opts.fallbackAreaId ?? 'CA';
  const areas = new Set(
    parsedInfos.map((info) =>
      info.areaCount === 1
        ? (publishedAreas.get(info.areaDesc.normalize('NFC').trim().toLowerCase()) ?? fallback)
        : fallback,
    ),
  );
  const areaIds = areas.size === 1 ? [...areas] : [fallback];

  const report = {
    id: `eccc_${shortHash}`,
    eventId: opts.eventId || `evt_eccc_${shortHash}`,
    revision: opts.revision || 1,
    originId: 'eccc_msc',
    sourceId: opts.sourceId || 'src_eccc',
    domain: 'hazards',
    areaIds,
    title: headlineClean,
    summary,
    ...(verbatimAlert.length > 0 ? { verbatimAlert } : {}),
    reason: opts.reason || rubric.reason,
    url: opts.url,
    timeBasis: msgType === 'Update' ? 'revision' : 'declared',
    occurred: sentUtc,
    published: sentUtc,
    retrieved: opts.retrieved || sentUtc,
    expires: chosen.expires,
    kind: 'observation',
    issuerState,
    impact: opts.impact ?? rubric.impact,
    reach: opts.reach ?? rubric.reach,
    ...(opts.revision > 1 && opts.supersedesId ? { supersedesId: opts.supersedesId } : {}),
  };

  return {
    ok: true,
    omittedOversized: false,
    report,
    references,
    msgType,
    sender,
    referenceKey: [sender, identifier, sentRaw].join(','),
    officialOptions: [],
  };
}

// Replay exactly one linear history. Unresolved batches cannot supply an active tip.
// Keep CAP reference metadata outside the closed schema-3 Report.
export function resolveCapChain(entries) {
  const hold = { ok: false, coverageImpact: 'partial', reports: [] };
  if (!entries.length || entries.some((e) => !e.ok || !e.report)) return hold;
  const ordered = [...entries].sort((a, b) => Date.parse(a.report.published) - Date.parse(b.report.published));
  const root = ordered[0];
  if (root.msgType !== 'Alert' || root.references.length) return hold;
  const reports = [];
  const seen = new Set();
  for (const [i, entry] of ordered.entries()) {
    const previous = ordered[i - 1];
    if (seen.has(entry.report.id) || entry.sender !== root.sender) return hold;
    if (
      previous &&
      (previous.msgType === 'Cancel' ||
        !['Update', 'Cancel'].includes(entry.msgType) ||
        entry.references.length !== 1 ||
        entry.references[0] !== previous.referenceKey ||
        entry.report.published <= previous.report.published)
    )
      return hold;
    seen.add(entry.report.id);
    reports.push({
      ...entry.report,
      eventId: root.report.eventId,
      revision: i + 1,
      ...(previous ? { supersedesId: previous.report.id } : {}),
    });
  }
  const tip = reports.at(-1);
  return { ok: true, reports, active: tip.issuerState === 'active' ? tip : undefined };
}

// Join fresh CAP messages to the alerts they name, across runs (`known`) and within one. An Update
// or Cancel becomes the next revision of the tip it references. A message naming only superseded or
// cancelled revisions is held, so no run publishes a fork. One naming nothing known stands alone.
export function linkCapEntries(known, entries) {
  const byKey = new Map(known.map((k) => [k.referenceKey, k.report]));
  const tips = new Map();
  for (const { report } of known) {
    if (!(tips.get(report.eventId)?.revision > report.revision)) tips.set(report.eventId, report);
  }
  const ids = new Set(known.map((k) => k.report.id));
  const linked = [];
  const held = [];
  const ordered = [...entries].sort((a, b) => Date.parse(a.report.published) - Date.parse(b.report.published));
  for (const entry of ordered) {
    if (ids.has(entry.report.id)) continue;
    const named = entry.msgType === 'Alert' ? [] : entry.references.map((ref) => byKey.get(ref)).filter(Boolean);
    const previous = named.find((r) => tips.get(r.eventId) === r && r.issuerState !== 'withdrawn');
    if (named.length > 0 && (!previous || entry.report.published <= previous.published)) {
      held.push(entry);
      continue;
    }
    const report = previous
      ? { ...entry.report, eventId: previous.eventId, revision: previous.revision + 1, supersedesId: previous.id }
      : entry.report;
    ids.add(report.id);
    byKey.set(entry.referenceKey, report);
    tips.set(report.eventId, report);
    linked.push({ ...entry, report });
  }
  return { linked, held };
}
