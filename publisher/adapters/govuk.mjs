function toUtcIsoFloor(rawIso) {
  if (typeof rawIso !== 'string') return null;
  const ms = Date.parse(rawIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

function cleanSingleLine(str, maxLen) {
  if (typeof str !== 'string') return '';
  return str.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeGovUkContent(doc, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, error: 'Missing GOV.UK document' };
  const firstPub = toUtcIsoFloor(doc.first_published_at);
  const pubUpd = toUtcIsoFloor(doc.public_updated_at);
  if (!firstPub || !doc.content_id || !doc.base_path || !doc.title) {
    return { ok: false, error: 'GOV.UK record missing canonical identity or first_published_at' };
  }
  if (typeof doc.base_path !== 'string' || !doc.base_path.startsWith('/') || doc.base_path.includes('?')) {
    return { ok: false, error: 'Invalid GOV.UK base_path' };
  }

  // Administrative edits (e.g., added Q&As without substantive before/after claim diff) NEVER advance rank time!
  const isSubstantiveRev = Boolean(opts.substantiveRevision && pubUpd && opts.revision > 1 && opts.supersedesId);
  const published = isSubstantiveRev ? pubUpd : firstPub;
  const timeBasis = isSubstantiveRev ? 'revision' : 'declared';
  const revision = isSubstantiveRev ? opts.revision : 1;

  const safeId = String(doc.content_id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);
  const report = {
    id: `govuk_${safeId}_r${revision}`,
    eventId: opts.eventId || `evt_govuk_${safeId}`,
    revision,
    originId: opts.originId || 'gov_uk',
    sourceId: opts.sourceId || 'src_govuk',
    domain: 'publicAffairs',
    areaIds: opts.areaIds && opts.areaIds.length > 0 ? opts.areaIds : ['GB'],
    title: cleanSingleLine(doc.title, 120),
    summary: cleanSingleLine(doc.description || doc.title, 500),
    reason: opts.reason || 'Official UK government release verified via GOV.UK Content API.',
    url: `https://www.gov.uk${doc.base_path}`,
    timeBasis,
    occurred: firstPub,
    published,
    retrieved: opts.retrieved || published,
    expires: opts.expires,
    kind: 'observation',
    issuerState: opts.issuerState || 'active',
    impact: opts.impact ?? 2,
    reach: opts.reach ?? 2,
    ...(isSubstantiveRev ? { supersedesId: opts.supersedesId } : {}),
  };

  return { ok: true, report };
}
