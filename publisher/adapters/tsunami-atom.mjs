import crypto from 'node:crypto';

const MAX_ATOM_XML_BYTES = 256_000;
const FORBIDDEN_XML_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const FORBIDDEN_PI_RE = /<\?(?!xml(?:\s|\?>))/i;

function stripHtmlTags(str) {
  const unescaped = str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
  return unescaped
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/</g, ' less than ')
    .replace(/>/g, ' more than ')
    .replace(/\b(less|more) than\s+/g, '$1 than ')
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
  if (Buffer.byteLength(xmlText, 'utf8') > MAX_ATOM_XML_BYTES) {
    return { ok: false, error: 'Tsunami Atom XML exceeds 256000-byte cap' };
  }
  if (FORBIDDEN_XML_RE.test(xmlText) || FORBIDDEN_PI_RE.test(xmlText)) {
    return { ok: false, error: 'Hostile DOCTYPE/ENTITY or processing instruction rejected' };
  }
  const cleanXml = xmlText.replace(/<!--[\s\S]*?-->/g, '');
  if (cleanXml.includes('<!--')) {
    return { ok: false, error: 'Malformed unclosed XML comment rejected' };
  }
  const entryBlocks = [...cleanXml.matchAll(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi)].map((m) => m[0]);
  if (!entryBlocks.length) return { ok: false, error: 'No <entry> in Tsunami Atom feed' };

  const authorBlock = extractTag(cleanXml, 'author') || '';
  const authorName = stripHtmlTags(extractTag(authorBlock, 'name') || 'NOAA NWS Tsunami Warning Center');

  // A feed is a bulletin series: the latest valid entry governs the series.
  // Older entries are history, not separate events (B3).
  function parseEntry(entry) {
    const idRaw = extractTag(entry, 'id');
    const titleRaw = extractTag(entry, 'title');
    const updatedRaw = extractTag(entry, 'updated');
    const summaryRaw = extractTag(entry, 'summary') || '';
    const bulletinUrl = extractLinkHref(entry, 'alternate') || extractLinkHref(entry, 'related');
    const updatedUtc = toUtcIsoFloor(updatedRaw);
    if (!idRaw || !titleRaw || !updatedUtc || !bulletinUrl) return null;
    let parsedUrl;
    try {
      parsedUrl = new URL(bulletinUrl);
    } catch {
      return null;
    }
    if (
      parsedUrl.protocol !== 'https:' ||
      parsedUrl.hostname !== 'www.tsunami.gov' ||
      parsedUrl.search ||
      parsedUrl.hash
    ) {
      return null;
    }
    return {
      idRaw,
      titleRaw,
      summaryRaw,
      bulletinUrl,
      updatedUtc,
      updatedMs: Date.parse(updatedUtc),
    };
  }

  let best = null;
  let lastTieIdx = -1;
  let invalidMaxMs = null;
  let firstUntimestampedInvalidIdx = -1;
  for (let idx = 0; idx < entryBlocks.length; idx++) {
    const block = entryBlocks[idx];
    const parsed = parseEntry(block);
    if (!parsed) {
      const rawUpdated = toUtcIsoFloor(extractTag(block, 'updated'));
      if (rawUpdated) {
        const ms = Date.parse(rawUpdated);
        if (invalidMaxMs === null || ms > invalidMaxMs) invalidMaxMs = ms;
      } else if (firstUntimestampedInvalidIdx === -1) {
        firstUntimestampedInvalidIdx = idx;
      }
      continue;
    }
    // Position marker tracks the LAST entry at the best timestamp (any id),
    // so the untimestamped hold below is fail-safe between tied valids and
    // never depends on lexicographic bulletin-id order (P2-3r).
    if (best === null || parsed.updatedMs >= best.updatedMs) lastTieIdx = idx;
    if (
      !best ||
      parsed.updatedMs > best.updatedMs ||
      (parsed.updatedMs === best.updatedMs && parsed.idRaw > best.idRaw)
    ) {
      best = parsed;
    }
  }
  // Newest entry invalid (e.g. cancellation with a bad URL): surface it so
  // callers hold the series instead of resurrecting the older bulletin (P2-4).
  // Untimestamped invalid entries hold only when they precede the last entry
  // at the best valid timestamp in document order.
  const untimestampedHold =
    firstUntimestampedInvalidIdx !== -1 && (best === null || firstUntimestampedInvalidIdx < lastTieIdx);
  const latestEntryInvalid =
    untimestampedHold || (invalidMaxMs !== null && (best === null || invalidMaxMs >= best.updatedMs));
  if (!best) return { ok: false, error: 'Tsunami Atom entry missing required fields' };

  const { idRaw, bulletinUrl, updatedUtc } = best;
  const cleanTitle = stripHtmlTags(best.titleRaw).slice(0, 120);
  const cleanSummary = stripHtmlTags(best.summaryRaw).slice(0, 500) || cleanTitle;
  const shortHash = crypto.createHash('sha256').update(idRaw, 'utf8').digest('hex').slice(0, 16);
  const expMs = Date.parse(updatedUtc) + (opts.ttlSec ?? 86400) * 1000;
  const expiresUtc = new Date(expMs).toISOString().replace('.000Z', 'Z');

  return {
    ok: true,
    bulletinId: idRaw,
    latestEntryInvalid,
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
