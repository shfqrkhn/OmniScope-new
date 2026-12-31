import crypto from 'node:crypto';
import { signAuthorityStatement } from '../src/schema3/authority.mjs';
import { MAX_BUNDLE_BYTES, MAX_MANIFEST_BYTES, validateSnapshot } from '../src/schema3/validate.mjs';

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

/**
 * Deterministic schema 3 generation packer:
 * 1. Reserves mandatory chains, assessments, coverage, links, lessons, and decisions first.
 * 2. If mandatory data overflows byte/record caps -> rejects generation and emits signed suspended AuthorityStatement.
 * 3. Admits optional new event groups only as whole dependency groups; marks affected Coverage.completeness = "partial".
 */
export function packGeneration(params) {
  const {
    spec,
    epoch,
    mode,
    generation,
    issued,
    validUntil,
    prior,
    priorHash,
    areas,
    sources,
    coverage,
    mandatoryGroups = [],
    optionalGroups = [],
    links = [],
    lessons = [],
    decisions = [],
    epochChainPrev = [],
    epochChainComplete = true,
    signingKey,
    maxBundleBytes = MAX_BUNDLE_BYTES,
    maxManifestBytes = MAX_MANIFEST_BYTES,
  } = params;

  function buildSuspended(reason) {
    const stmt = signAuthorityStatement(
      {
        schema: 3,
        spec,
        keyId: signingKey.keyId,
        epoch,
        state: 'suspended',
        issued,
        validUntil,
        epochChainComplete: epochChainPrev.length === 0 ? true : epochChainComplete,
        epochChain: epochChainPrev.slice(-256),
        suspensionReason: reason,
      },
      signingKey.privateKey,
    );
    return { ok: true, suspended: true, authority: stmt, authorityRaw: JSON.stringify(stmt) };
  }

  // Check mandatory coverage cap first (P2-48)
  if (coverage.length > 500) {
    return buildSuspended('Mandatory coverage overflow exceeds 500-row manifest cap');
  }

  const baseReports = mandatoryGroups.flatMap((g) => g.reports || []);
  const baseAssessments = mandatoryGroups.flatMap((g) => g.assessments || []);

  function serializeCandidate(reports, assessments, covRows, decs = decisions) {
    const bundle = {
      schema: 3,
      generation,
      areas,
      reports,
      assessments,
      links,
      lessons,
      decisions: decs,
    };
    const bundleRaw = JSON.stringify(bundle);
    const bundleBytes = Buffer.byteLength(bundleRaw, 'utf8');
    const manifest = {
      schema: 3,
      epoch,
      spec,
      mode,
      generation,
      issued,
      ...(prior ? { prior, priorHash } : {}),
      bundleBytes,
      sha256: sha256Hex(bundleRaw),
      sources,
      coverage: covRows,
    };
    const manifestRaw = JSON.stringify(manifest);
    const manifestBytes = Buffer.byteLength(manifestRaw, 'utf8');
    return { bundle, bundleRaw, bundleBytes, manifest, manifestRaw, manifestBytes };
  }

  // Decisions citing reports outside the admitted set — or citing evidence
  // that is not latest/current/confirmed — are dropped (with a partial-coverage
  // mark), never allowed to fail the whole generation (B6, P2-3). Mirrors the
  // validate-core Decision rules at pack time.
  const LEVEL_RANK_LOCAL = new Map(
    ['world', 'country', 'subdivision', 'municipality', 'local', 'hyperlocal'].map((l, i) => [l, i]),
  );
  const sourceByIdLocal = new Map(sources.map((s) => [s.id, s]));
  const areaByIdLocal = new Map(areas.map((a) => [a.id, a]));
  const covByKeyLocal = new Map(coverage.map((c) => [`${c.sourceId}\0${c.areaId}\0${c.domain}`, c]));
  const packInTime = (report) => {
    const src = sourceByIdLocal.get(report.sourceId);
    if (!src) return false;
    return (
      Date.parse(issued) <
      Math.min(
        Date.parse(report.expires),
        Date.parse(src.reviewDue),
        Date.parse(report.retrieved) + src.maxAgeSec * 1000,
      )
    );
  };
  const packCovered = (report) => {
    const src = sourceByIdLocal.get(report.sourceId);
    if (!src) return false;
    const maxRank = LEVEL_RANK_LOCAL.get(src.reportingGranularity);
    return report.areaIds.every((areaId) => {
      let cur = areaId;
      while (cur) {
        const area = areaByIdLocal.get(cur);
        if (!area || LEVEL_RANK_LOCAL.get(area.level) < maxRank) return false;
        const row = covByKeyLocal.get(`${report.sourceId}\0${cur}\0${report.domain}`);
        if (row) return row.state === 'ok' && (row.completeness === 'complete' || row.completeness === 'partial');
        if (LEVEL_RANK_LOCAL.get(area.level) === maxRank) return false;
        cur = area.parentId || null;
      }
      return false;
    });
  };
  const decisionsFor = (reportList, assessmentList) => {
    const byId = new Map(reportList.map((r) => [r.id, r]));
    const tipByChain = new Map();
    for (const r of reportList) {
      const k = `${r.eventId}\0${r.originId}`;
      const cur = tipByChain.get(k);
      if (!cur || r.revision > cur.revision) tipByChain.set(k, r);
    }
    const tipIds = new Set([...tipByChain.values()].map((r) => r.id));
    const asmtByReport = new Map((assessmentList || []).map((a) => [a.reportId, a]));
    // Structural mirror of validate-core Decision rules (P2-4r): anything
    // invalid is dropped here, never left to hard-fail final validation.
    const DECISION_KEYS = new Set(['id', 'eventId', 'evidenceIds', 'options', 'nextCheck', 'expires']);
    const strictUtcMs = (v) => {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v)) return NaN;
      const ms = Date.parse(v);
      return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === v ? ms : NaN;
    };
    const seenDecisionIds = new Set();
    return decisions.filter((d) => {
      if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
      if (Object.keys(d).some((k) => !DECISION_KEYS.has(k))) return false;
      if (typeof d.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(d.id) || seenDecisionIds.has(d.id)) return false;
      if (typeof d.eventId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(d.eventId)) return false;
      if (!Array.isArray(d.options) || d.options.length < 1 || d.options.length > 3) return false;
      for (let i = 0; i < d.options.length; i++) {
        const o = d.options[i];
        if (
          !Object.hasOwn(d.options, i) ||
          typeof o !== 'string' ||
          o.trim() !== o ||
          o.length < 1 ||
          o.length > 500 ||
          /[\u0000-\u001f\u007f-\u009f]/.test(o)
        )
          return false;
      }
      const ncMs = strictUtcMs(d.nextCheck);
      const decExpMs = strictUtcMs(d.expires);
      if (!Number.isFinite(ncMs) || !Number.isFinite(decExpMs)) return false;
      if (Date.parse(issued) > ncMs || ncMs > decExpMs) return false;
      if (!Array.isArray(d.evidenceIds) || d.evidenceIds.length === 0) return false;
      for (let i = 0; i < d.evidenceIds.length; i++) {
        if (!Object.hasOwn(d.evidenceIds, i)) return false;
      }
      if (new Set(d.evidenceIds).size !== d.evidenceIds.length) return false;
      const evidenceOk = d.evidenceIds.every((eId) => {
        const ev = byId.get(eId);
        if (!ev || ev.eventId !== d.eventId) return false;
        if (!tipIds.has(eId) || ev.issuerState !== 'active') return false;
        if (Date.parse(ev.published) > Date.parse(issued) || decExpMs > Date.parse(ev.expires)) return false;
        const asmt = asmtByReport.get(eId);
        if (!asmt || (asmt.basis !== 'authority' && asmt.basis !== 'corroborated')) return false;
        if (!(Date.parse(asmt.until) > Date.parse(issued))) return false;
        return packInTime(ev) && packCovered(ev);
      });
      if (evidenceOk) seenDecisionIds.add(d.id);
      return evidenceOk;
    });
  };

  // Step 1: Verify mandatory payload alone fits within caps
  const mandatoryCheck = serializeCandidate(
    baseReports,
    baseAssessments,
    coverage,
    decisionsFor(baseReports, baseAssessments),
  );
  if (
    mandatoryCheck.bundleBytes > maxBundleBytes ||
    mandatoryCheck.manifestBytes > maxManifestBytes ||
    baseReports.length > 1000 ||
    baseAssessments.length > 1000
  ) {
    return buildSuspended('Mandatory chains or manifest overflow size/record cap');
  }

  // Step 2: Admit optional dependency groups deterministically as whole groups
  const admittedReports = [...baseReports];
  const admittedAssessments = [...baseAssessments];
  const affectedScopes = new Set();
  let omittedOptionalCount = 0;

  for (const grp of optionalGroups) {
    const candReports = [...admittedReports, ...(grp.reports || [])];
    const candAssessments = [...admittedAssessments, ...(grp.assessments || [])];
    const cand = serializeCandidate(candReports, candAssessments, coverage, decisionsFor(candReports, candAssessments));
    if (
      cand.bundleBytes <= maxBundleBytes &&
      cand.manifestBytes <= maxManifestBytes &&
      candReports.length <= 1000 &&
      candAssessments.length <= 1000
    ) {
      admittedReports.push(...(grp.reports || []));
      admittedAssessments.push(...(grp.assessments || []));
    } else {
      omittedOptionalCount++;
      for (const r of grp.reports || []) {
        affectedScopes.add(`${r.sourceId}\0${r.domain}`);
      }
    }
  }

  const finalDecisions = decisionsFor(admittedReports, admittedAssessments);
  const droppedDecisionCount = decisions.length - finalDecisions.length;
  if (droppedDecisionCount > 0) {
    const pool = new Map([...baseReports, ...optionalGroups.flatMap((g) => g.reports || [])].map((r) => [r.id, r]));
    let unknownEvidenceDropped = false;
    for (const d of decisions) {
      if (!d || typeof d !== 'object') {
        unknownEvidenceDropped = true;
        continue;
      }
      if (finalDecisions.includes(d)) continue;
      if (!Array.isArray(d.evidenceIds) || d.evidenceIds.length === 0) unknownEvidenceDropped = true;
      for (const eId of d.evidenceIds || []) {
        const r = pool.get(eId);
        if (r) affectedScopes.add(`${r.sourceId}\0${r.domain}`);
        else unknownEvidenceDropped = true;
      }
    }
    if (unknownEvidenceDropped) {
      // Evidence identity unknown: no scope can be proven unaffected.
      for (const c of coverage) {
        if (c.state === 'ok') affectedScopes.add(`${c.sourceId}\0${c.domain}`);
      }
    }
  }

  const finalCov = coverage.map((c) => {
    if (
      (omittedOptionalCount > 0 || droppedDecisionCount > 0) &&
      c.state === 'ok' &&
      affectedScopes.has(`${c.sourceId}\0${c.domain}`)
    ) {
      return { ...c, completeness: 'partial' };
    }
    return { ...c };
  });

  const final = serializeCandidate(admittedReports, admittedAssessments, finalCov, finalDecisions);
  if (final.bundleBytes > maxBundleBytes || final.manifestBytes > maxManifestBytes) {
    return buildSuspended('Final serialized envelope overflowed cap after partial coverage marking');
  }

  const validation = validateSnapshot(final.manifestRaw, final.bundleRaw);
  if (!validation.ok) {
    return { ok: false, error: `Packed snapshot failed schema 3 validation: ${validation.error}` };
  }

  const manifestHash = sha256Hex(final.manifestRaw);
  const nextChainRaw = [...epochChainPrev, { generation, manifestSha256: manifestHash, issued }];
  const rolled = nextChainRaw.length > 256;
  const nextChain = rolled ? nextChainRaw.slice(-256) : nextChainRaw;
  const nextComplete = rolled ? false : epochChainComplete;

  const authority = signAuthorityStatement(
    {
      schema: 3,
      spec,
      keyId: signingKey.keyId,
      epoch,
      state: 'active',
      issued,
      validUntil,
      currentGeneration: generation,
      currentManifestSha256: manifestHash,
      epochChainComplete: nextComplete,
      epochChain: nextChain,
    },
    signingKey.privateKey,
  );

  return {
    ok: true,
    suspended: false,
    omittedOptionalCount,
    droppedDecisionCount,
    manifest: final.manifest,
    manifestRaw: final.manifestRaw,
    bundle: final.bundle,
    bundleRaw: final.bundleRaw,
    authority,
    authorityRaw: JSON.stringify(authority),
  };
}
