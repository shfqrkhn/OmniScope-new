import crypto from 'node:crypto';

const FORBIDDEN_XML_RE = /<!(?:DOCTYPE|ENTITY)\b/i;

function stripHtmlTags(str) {
  return str
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : null;
}

function extractLinkHref(entryXml, rel) {
  const re = new RegExp(`<link\\b[^>]*\\brel=["']${rel}["'][^>]*\\bhref=["']([^"']+)["']`, 'i');
  const m = entryXml.match(re);
  if (m) return m[1].trim();
  const reRev = new RegExp(`<link\\b[^>]*\\bhref=["']([^"']+)["'][^>]*\\brel=["']${rel}["']`, 'i');
  const m2 = entryXml.match(reRev);
  return m2 ? m2[1].trim() : null;
}

function toUtcIsoFloor(rawIso) {
  if (!rawIso) return null;
  const ms = Date.parse(rawIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

export function parseTsunamiAtomXml(xmlText, opts = {}) {
  if (typeof xmlText !== 'string' || xmlText.length === 0) {
    return { ok: false, error: 'Empty Tsunami Atom XML' };
  }
  if (FORBIDDEN_XML_RE.test(xmlText)) {
    return { ok: false, error: 'Hostile DOCTYPE/ENTITY declaration rejected' };
  }
  const entry = extractTag(xmlText, 'entry');
  if (!entry) return { ok: false, error: 'No <entry> in Tsunami Atom feed' };

  const idRaw = extractTag(entry, 'id');
  const titleRaw = extractTag(entry, 'title');
  const updatedRaw = extractTag(entry, 'updated');
  const summaryRaw = extractTag(entry, 'summary') || '';
  const authorBlock = extractTag(xmlText, 'author') || '';
  const authorName = stripHtmlTags(extractTag(authorBlock, 'name') || 'NOAA NWS Tsunami Warning Center');
  const bulletinUrl = extractLinkHref(entry, 'alternate') || extractLinkHref(entry, 'related');

  const updatedUtc = toUtcIsoFloor(updatedRaw);
  if (!idRaw || !titleRaw || !updatedUtc || !bulletinUrl) {
    return { ok: false, error: 'Tsunami Atom entry missing required fields' };
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(bulletinUrl);
  } catch {
    return { ok: false, error: 'Invalid Tsunami bulletin URL' };
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'www.tsunami.gov' || parsedUrl.search || parsedUrl.hash) {
    return { ok: false, error: 'Tsunami URL fails strict HTTPS host/no-query invariant' };
  }

  const cleanTitle = stripHtmlTags(titleRaw).slice(0, 120);
  const cleanSummary = stripHtmlTags(summaryRaw).slice(0, 500) || cleanTitle;
  const shortHash = crypto.createHash('sha256').update(idRaw, 'utf8').digest('hex').slice(0, 16);
  const expMs = Date.parse(updatedUtc) + (opts.ttlSec ?? 86400) * 1000;
  const expiresUtc = new Date(expMs).toISOString().replace('.000Z', 'Z');

  return {
    ok: true,
    report: {
      id: `tsunami_${shortHash}`,
      eventId: opts.eventId || `evt_tsunami_${shortHash}`,
      revision: opts.revision || 1,
      originId: opts.originId || 'noaa_nws_tsunami',
      sourceId: opts.sourceId || 'src_tsunami',
      domain: 'hazards',
      areaIds: opts.areaIds && opts.areaIds.length > 0 ? opts.areaIds : ['W'],
      title: cleanTitle,
      summary: cleanSummary,
      reason: `Official tsunami bulletin issued by ${authorName}.`,
      url: bulletinUrl,
      timeBasis: 'declared',
      occurred: updatedUtc,
      published: updatedUtc,
      retrieved: opts.retrieved || updatedUtc,
      expires: expiresUtc,
      kind: 'observation',
      issuerState: 'active',
      impact: opts.impact ?? 2,
      reach: opts.reach ?? 3,
    },
  };
}
