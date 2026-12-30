function toUtcIsoFloor(rawIso) {
  if (typeof rawIso !== 'string') return null;
  const ms = Date.parse(rawIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

function cleanSingleLine(str, maxLen) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeGovUkContent(doc, opts = {}) {
  if (!doc || typeof doc !== 'object') return { ok: false, error: 'Missing GOV.UK document' };
  if (doc.withdrawn_notice != null && opts.issuerState !== 'withdrawn') {
    return { ok: false, error: 'Withdrawal requires predecessor review' };
  }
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

  const safeId = String(doc.content_id)
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 48);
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

// The reviewer supplies the complete claim paragraph in each version. A change
// note, timestamp or markup diff alone is insufficient to advance ranking.
export function compareGovUkEdit(before, after, previous, opts = {}) {
  const hold = { state: 'hold', coverageImpact: 'partial' };
  if (!before || !after || !previous || previous.issuerState !== 'active' || before.withdrawn_notice != null)
    return hold;
  const baseline = normalizeGovUkContent(before);
  if (
    !baseline.ok ||
    !Number.isInteger(previous.revision) ||
    previous.revision < 1 ||
    previous.revision >= 10000 ||
    previous.id !== baseline.report.id.replace(/_r1$/, '_r' + previous.revision) ||
    before.content_id !== after.content_id ||
    before.base_path !== after.base_path ||
    baseline.report.eventId !== previous.eventId ||
    baseline.report.url !== previous.url ||
    baseline.report.occurred !== previous.occurred ||
    toUtcIsoFloor(after.first_published_at) !== previous.occurred
  )
    return hold;
  const withdrawn = after.withdrawn_notice != null;
  const updated = toUtcIsoFloor(withdrawn ? after.withdrawn_notice.withdrawn_at : after.public_updated_at);
  const retrieved = toUtcIsoFloor(opts.retrieved);
  const expires = toUtcIsoFloor(opts.expires);
  if (!updated || !retrieved || !expires || updated > retrieved || expires <= retrieved || updated < previous.published)
    return hold;
  const priorUpdate = toUtcIsoFloor(before.public_updated_at);
  if (!priorUpdate || priorUpdate < previous.published || priorUpdate > updated) return hold;
  let summary;
  if (!withdrawn) {
    const left = before.details?.body;
    const right = after.details?.body;
    if (typeof left !== 'string' || typeof right !== 'string' || !left.trim() || !right.trim()) return hold;
    // Deliberately limited to simple paragraphs until a structured HTML parser is qualified.
    const paragraphs = (html) => html.length <= 256000 && /^(?:<p>[^<>]+<\/p>\s*)+$/.test(html.trim());
    if (!paragraphs(left) || !paragraphs(right)) return hold;
    if (left === right) return { state: 'unchanged', report: previous };
    const review = opts.review;
    const matches = (html, text) =>
      typeof text === 'string' &&
      text.length > 0 &&
      !/[<>]/.test(text) &&
      cleanSingleLine(text, 500) === text &&
      html.split('<p>' + text + '</p>').length === 2;
    if (!matches(left, review?.before) || !matches(right, review?.after)) return hold;
    if (review.before === review.after) return { state: 'unchanged', report: previous };
    if (right.includes(review.before) || left.includes(review.after)) return hold;
    summary = review.after;
  }
  if (updated <= previous.published || updated <= priorUpdate) return hold;
  const normalized = normalizeGovUkContent(
    { ...after, public_updated_at: updated },
    {
      retrieved,
      expires,
      revision: previous.revision + 1,
      supersedesId: previous.id,
      substantiveRevision: true,
      issuerState: withdrawn ? 'withdrawn' : 'active',
      eventId: previous.eventId,
      originId: previous.originId,
      sourceId: previous.sourceId,
      areaIds: previous.areaIds,
      impact: previous.impact,
      reach: previous.reach,
      reason: withdrawn ? 'Explicit GOV.UK withdrawal notice.' : 'Reviewed GOV.UK claim changed.',
    },
  );
  if (!normalized.ok) return hold;
  if (summary) normalized.report.summary = summary;
  return { state: withdrawn ? 'withdrawn' : 'revised', report: normalized.report };
}
