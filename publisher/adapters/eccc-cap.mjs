import crypto from 'node:crypto';
import { scoreEcccCap, mapEcccAreaIds, extractCapOptions } from '../rubric.mjs';

const FORBIDDEN_XML_RE = /<!(?:DOCTYPE|ENTITY)\b/i;

function unescapeXml(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTag(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = xml.match(re);
  return m ? unescapeXml(m[1]).trim() : null;
}

function extractAllBlocks(xml, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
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
  if (FORBIDDEN_XML_RE.test(xmlText)) {
    return { ok: false, error: 'Hostile DOCTYPE/ENTITY declaration rejected' };
  }

  const identifier = extractTag(xmlText, 'identifier');
  const sender = extractTag(xmlText, 'sender');
  const sentRaw = extractTag(xmlText, 'sent');
  const status = extractTag(xmlText, 'status');
  const msgType = extractTag(xmlText, 'msgType');
  const scope = extractTag(xmlText, 'scope');
  const refsRaw = extractTag(xmlText, 'references') || '';

  if (!identifier || !sender || !sentRaw || status !== 'Actual' || scope !== 'Public') {
    return { ok: false, error: 'CAP alert missing required Actual/Public fields' };
  }
  const sentUtc = toUtcIsoFloor(sentRaw);
  if (!sentUtc) return { ok: false, error: 'Invalid CAP sent timestamp' };

  const infoBlocks = extractAllBlocks(xmlText, 'info');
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
  }));
  const chosen = parsedInfos.find((x) => x.language.toLowerCase().startsWith('en')) || parsedInfos[0];
  if (!chosen.expires) return { ok: false, error: 'CAP info missing expires' };

  const verbatimAlert = stripControls(chosen.description, true);
  if (verbatimAlert.length > 4000) {
    return {
      ok: true,
      omittedOversized: true,
      reason: 'CAP warning description exceeds 4000-character verbatimAlert cap',
      coverageImpact: 'partial',
    };
  }

  const headlineClean = stripControls(chosen.headline || chosen.event, false).slice(0, 120);
  const areaClean = stripControls(chosen.areaDesc || 'Canada', false).slice(0, 120);
  const summary = stripControls(
    `${headlineClean} | ECCC MSC | ${areaClean} | ${chosen.effective} to ${chosen.expires}`,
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
  const areaIds = opts.areaIds && opts.areaIds.length > 0
    ? opts.areaIds
    : mapEcccAreaIds(opts.office, chosen.areaDesc);
  const officialOptions = extractCapOptions(chosen.instruction);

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

  return { ok: true, omittedOversized: false, report, references, officialOptions };
}
