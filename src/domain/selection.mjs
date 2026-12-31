const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const VALID_STATUSES = new Set(['confirmed', 'unverified', 'disputed', 'withdrawn']);
const VALID_KINDS = new Set(['observation', 'forecast', 'scenario']);
const INVALID = Object.freeze({ error: 'INVALID' });

function parseUtcSec(value) {
  if (typeof value !== 'string' || !UTC_ISO_RE.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  // Reject calendar rollovers like Feb 30 by checking exact round-trip.
  const roundTrip = new Date(ms).toISOString().replace('.000Z', 'Z');
  return roundTrip === value ? ms : null;
}

function isValidId(value) {
  return typeof value === 'string' && ID_RE.test(value);
}

function asciiCmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildAreaIndex(areas) {
  if (!areas || typeof areas !== 'object' || Array.isArray(areas)) return null;
  const nodes = Object.keys(areas);
  if (nodes.length === 0) return null;
  const nodeSet = new Set(nodes);
  const childCount = new Map();
  for (const id of nodes) {
    if (!isValidId(id)) return null;
    const kids = areas[id];
    if (!Array.isArray(kids)) return null;
    const seen = new Set();
    for (const k of kids) {
      if (!isValidId(k) || !nodeSet.has(k) || seen.has(k)) return null;
      seen.add(k);
      childCount.set(k, (childCount.get(k) || 0) + 1);
    }
  }
  // Ensure single root and cycle-free tree.
  const roots = nodes.filter((n) => !childCount.has(n));
  if (roots.length !== 1) return null;
  const visited = new Set();
  const descendants = new Map();
  function walk(node) {
    if (visited.has(node)) return null;
    visited.add(node);
    const set = new Set([node]);
    for (const kid of areas[node]) {
      const sub = walk(kid);
      if (!sub) return null;
      for (const s of sub) set.add(s);
    }
    descendants.set(node, set);
    return set;
  }
  if (!walk(roots[0]) || visited.size !== nodes.length) return null;
  return { nodeSet, descendants };
}

function compareWithinEvent(a, b) {
  if (b.impact !== a.impact) return b.impact - a.impact;
  if (b.reach !== a.reach) return b.reach - a.reach;
  if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
  return asciiCmp(a.id, b.id);
}

function compareEvents(a, b) {
  if (b.impact !== a.impact) return b.impact - a.impact;
  if (b.reach !== a.reach) return b.reach - a.reach;
  if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
  return asciiCmp(a.eventId, b.eventId);
}

function prepareSelection(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return INVALID;
  const { now, issued, areas, selectedArea, records } = input;
  const nowMs = parseUtcSec(now);
  const issuedMs = parseUtcSec(issued);
  if (nowMs === null || issuedMs === null) return INVALID;
  if (!Array.isArray(records)) return INVALID;

  const areaIdx = buildAreaIndex(areas);
  if (!areaIdx || !isValidId(selectedArea) || !areaIdx.nodeSet.has(selectedArea)) {
    return INVALID;
  }

  const byId = new Map();
  const chains = new Map(); // `${eventId}\0${originId}` -> Map<revision, normalizedRecord>
  const parsedRecords = [];

  for (const raw of records) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return INVALID;
    if (!Object.hasOwn(raw, 'supersedesId')) return INVALID;

    const {
      id,
      eventId,
      originId,
      revision,
      areaIds,
      impact,
      reach,
      status,
      kind,
      occurred,
      published,
      retrieved,
      expires,
      validFrom,
      validTo,
      supersedesId,
    } = raw;

    if (!isValidId(id) || !isValidId(eventId) || !isValidId(originId)) return INVALID;
    if (byId.has(id)) return INVALID;
    if (!Number.isInteger(revision) || revision < 1 || revision > 10000) return INVALID;
    if (!Array.isArray(areaIds) || areaIds.length === 0) return INVALID;
    const areaSeen = new Set();
    for (const aId of areaIds) {
      if (!isValidId(aId) || !areaIdx.nodeSet.has(aId) || areaSeen.has(aId)) return INVALID;
      areaSeen.add(aId);
    }
    if (!Number.isInteger(impact) || impact < 0 || impact > 3) return INVALID;
    if (!Number.isInteger(reach) || reach < 0 || reach > 3) return INVALID;
    if (!VALID_STATUSES.has(status) || !VALID_KINDS.has(kind)) return INVALID;

    const publishedMs = parseUtcSec(published);
    const retrievedMs = parseUtcSec(retrieved);
    const expiresMs = parseUtcSec(expires);
    if (publishedMs === null || retrievedMs === null || expiresMs === null) return INVALID;
    if (publishedMs > retrievedMs || retrievedMs > issuedMs || expiresMs <= publishedMs) {
      return INVALID;
    }

    let vfMs = null;
    let vtMs = null;
    if (kind === 'observation') {
      if (validFrom !== undefined || validTo !== undefined) return INVALID;
      if (occurred !== undefined) {
        const occurredMs = parseUtcSec(occurred);
        if (occurredMs === null || occurredMs > publishedMs) return INVALID;
      }
    } else {
      if (occurred !== undefined) return INVALID;
      vfMs = parseUtcSec(validFrom);
      vtMs = parseUtcSec(validTo);
      if (vfMs === null || vtMs === null || vfMs >= vtMs || expiresMs > vtMs) return INVALID;
    }

    if (revision === 1) {
      if (supersedesId !== null) return INVALID;
    } else if (!isValidId(supersedesId) || supersedesId === id) {
      return INVALID;
    }

    const norm = {
      id,
      eventId,
      originId,
      revision,
      areaIds: [...areaIds],
      impact,
      reach,
      status,
      kind,
      publishedMs,
      retrievedMs,
      expiresMs,
      validFromMs: vfMs,
      validToMs: vtMs,
      supersedesId,
    };

    const chainKey = `${eventId}\0${originId}`;
    let revMap = chains.get(chainKey);
    if (!revMap) {
      revMap = new Map();
      chains.set(chainKey, revMap);
    }
    if (revMap.has(revision)) return INVALID; // Duplicate normalized revision key
    revMap.set(revision, norm);
    byId.set(id, norm);
    parsedRecords.push(norm);
  }

  // Validate revision chains and extract latest tip per (eventId, originId) BEFORE status/expiry/place filters.
  const tips = [];
  for (const revMap of chains.values()) {
    const revs = [...revMap.keys()].sort((a, b) => a - b);
    for (let i = 0; i < revs.length; i++) {
      const rec = revMap.get(revs[i]);
      if (i > 0 && revs[i] !== revs[i - 1] + 1) return INVALID; // Non-consecutive revisions
      if (rec.revision > 1) {
        const prev = byId.get(rec.supersedesId);
        if (!prev) return INVALID;
        if (prev.eventId !== rec.eventId || prev.originId !== rec.originId || prev.revision !== rec.revision - 1) {
          return INVALID;
        }
      }
    }
    tips.push(revMap.get(revs[revs.length - 1]));
  }

  // Filter tips by expiry (strictly before expires; at or after expires -> out of current).
  const activeInTimeTips = tips.filter((t) => nowMs < t.expiresMs && t.status !== 'withdrawn');

  // Event-wide dispute set: any active in-time tip with status === 'disputed' marks event disputed.
  const disputedSet = new Set();
  for (const t of activeInTimeTips) {
    if (t.status === 'disputed') disputedSet.add(t.eventId);
  }

  return {
    nowMs,
    areaIdx,
    selectedArea,
    placeScope: areaIdx.descendants.get(selectedArea),
    activeInTimeTips,
    disputedSet,
  };
}

export function selectBriefing(input) {
  const prepared = prepareSelection(input);
  if ('error' in prepared) return INVALID;
  const { activeInTimeTips, disputedSet, placeScope } = prepared;

  // Eligible confirmed observations from non-disputed events.
  const confirmedObs = activeInTimeTips.filter(
    (t) => t.kind === 'observation' && t.status === 'confirmed' && !disputedSet.has(t.eventId),
  );

  // World selection: group by event, choose strongest representative, rank top 5.
  const worldReps = new Map();
  for (const rec of confirmedObs) {
    const cur = worldReps.get(rec.eventId);
    if (!cur || compareWithinEvent(rec, cur) < 0) worldReps.set(rec.eventId, rec);
  }
  const world = [...worldReps.values()]
    .sort(compareEvents)
    .slice(0, 5)
    .map((r) => r.eventId);

  // Place selection: filter eligible observations by selectedArea or descendants BEFORE choosing representative.
  const placeReps = new Map();
  for (const rec of confirmedObs) {
    if (!rec.areaIds.some((a) => placeScope.has(a))) continue;
    const cur = placeReps.get(rec.eventId);
    if (!cur || compareWithinEvent(rec, cur) < 0) placeReps.set(rec.eventId, rec);
  }
  const place = [...placeReps.values()]
    .sort(compareEvents)
    .slice(0, 5)
    .map((r) => r.eventId);

  const disputed = [...disputedSet].sort(asciiCmp);
  return { world, place, disputed };
}

// Current-window forecast lane (P2 DrizzleDiva core): confirmed forecasts
// whose validity window contains now, scoped to the selected area or its
// descendants, ranked with the same comparators as observations. Shares
// prepareSelection validation with selectBriefing; the briefing shape is
// unchanged. Scenario records are not forecasts and never selected here.
export function selectForecasts(input) {
  const prepared = prepareSelection(input);
  if ('error' in prepared) return INVALID;
  const { nowMs, activeInTimeTips, disputedSet, placeScope } = prepared;
  const reps = new Map();
  for (const rec of activeInTimeTips) {
    if (rec.kind !== 'forecast' || rec.status !== 'confirmed' || disputedSet.has(rec.eventId)) continue;
    if (!(rec.validFromMs <= nowMs && nowMs < rec.validToMs)) continue;
    if (!rec.areaIds.some((a) => placeScope.has(a))) continue;
    const cur = reps.get(rec.eventId);
    if (!cur || compareWithinEvent(rec, cur) < 0) reps.set(rec.eventId, rec);
  }
  const forecast = [...reps.values()]
    .sort(compareEvents)
    .slice(0, 5)
    .map((r) => r.eventId);
  return { forecast };
}
