/**
 * Deterministic OS-1.0-rc8 editorial impact/reach scoring rubric and official CAP
 * instruction extractor. Pure functions — zero network, zero randomness.
 */

function cleanLine(str, maxLen = 220) {
  return String(str || '')
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Deterministic ECCC CAP impact/reach rubric from CAP <severity>, <urgency>, <msgType>, <headline>.
 */
export function scoreEcccCap({ severity = '', urgency = '', msgType = '', headline = '' } = {}) {
  const sev = String(severity).toLowerCase();
  const urg = String(urgency).toLowerCase();
  const head = String(headline).toLowerCase();

  if (String(msgType).toLowerCase() === 'cancel' || /\bended\b/.test(head)) {
    return {
      impact: 1,
      reach: 1,
      reason: 'Official meteorological alert ended or cancelled by ECCC MSC.',
    };
  }
  if (sev === 'extreme' || (sev === 'severe' && (urg === 'immediate' || /\bwarning\b/.test(head)))) {
    return {
      impact: 3,
      reach: 2,
      reason: `High-severity (${severity || 'Severe'}) official weather warning issued by ECCC MSC.`,
    };
  }
  if (sev === 'severe' || (sev === 'moderate' && /\b(warning|watch|advisory)\b/.test(head))) {
    return {
      impact: 2,
      reach: 1,
      reason: `Moderate/severe official weather advisory or warning issued by ECCC MSC.`,
    };
  }
  return {
    impact: 1,
    reach: 1,
    reason: 'Routine meteorological statement or minor advisory issued by ECCC MSC.',
  };
}

/**
 * Maps ECCC office + areaDesc to standardized area IDs within the OmniScope area tree.
 */
export function mapEcccAreaIds(office, areaDesc = '') {
  const desc = String(areaDesc).toLowerCase();
  const off = String(office || '').toUpperCase();
  const ids = new Set();

  if (/montr[eé]al|laval|longueuil/.test(desc)) ids.add('CA_QC_MTL');
  if (/qu[eé]bec\s+city|ville\s+de\s+qu[eé]bec|l[eé]vis/.test(desc)) ids.add('CA_QC_QBC');
  if (/ottawa|gatineau/.test(desc)) ids.add('CA_ON_OTT');
  if (/toronto|mississauga|brampton|york\s+region/.test(desc)) ids.add('CA_ON_TOR');

  if (ids.size > 0) return [...ids];
  if (off === 'CWUL') return ['CA_QC'];
  if (off === 'CWTO') return ['CA_ON'];
  return ['CA'];
}

/**
 * Extracts up to 3 concise, clean-text official options from a CAP <instruction> block.
 */
export function extractCapOptions(instructionText) {
  if (typeof instructionText !== 'string' || instructionText.trim().length === 0) return [];
  const rawParts = instructionText
    .replace(/\r\n/g, '\n')
    .split(/(?:\n+|(?<=[.!?])\s+)/)
    .map((s) => cleanLine(s, 220))
    .filter((s) => s.length >= 12 && !/^###/.test(s) && !/^continue to monitor/i.test(s));

  const unique = [];
  for (const part of rawParts) {
    if (!unique.includes(part)) unique.push(part);
    if (unique.length === 3) break;
  }
  return unique;
}

export function isTsunamiNoThreat({ title = '', summary = '' } = {}) {
  return /no\s+tsunami\s+(threat|danger)/.test(`${title} ${summary}`.toLowerCase());
}

/**
 * Deterministic NOAA PTWC/NTWC Tsunami Atom scoring rubric.
 */
export function scoreTsunami({ title = '', summary = '' } = {}) {
  const combined = `${title} ${summary}`.toLowerCase();
  if (/tsunami\s+warning/.test(combined) && !isTsunamiNoThreat({ title, summary })) {
    return { impact: 3, reach: 3, reason: 'Active NOAA/NWS Tsunami Warning with coastal hazard potential.' };
  }
  if (/tsunami\s+(advisory|watch)/.test(combined) && !isTsunamiNoThreat({ title, summary })) {
    return { impact: 2, reach: 3, reason: 'Active NOAA/NWS Tsunami Advisory or Watch.' };
  }
  return {
    impact: 1,
    reach: 2,
    reason: 'Official NOAA/NWS tsunami information statement (no active tsunami warning).',
  };
}

/**
 * Deterministic GOV.UK public-affairs scoring rubric.
 */
export function scoreGovUk({ documentType = '', title = '' } = {}) {
  const dt = String(documentType).toLowerCase();
  const t = String(title).toLowerCase();
  if (dt === 'world_news_story' || /\b(sanctions|strikes|treaty|defence|emergency|security|tariff)\b/.test(t)) {
    return {
      impact: 2,
      reach: 3,
      reason: 'International or cross-border UK government statement verified via GOV.UK Content API.',
    };
  }
  if (dt === 'press_release' || dt === 'news_story' || dt === 'government_response' || dt === 'oral_statement') {
    return { impact: 2, reach: 2, reason: 'National UK government policy release verified via GOV.UK Content API.' };
  }
  return { impact: 1, reach: 1, reason: 'Routine UK departmental update verified via GOV.UK Content API.' };
}
