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

  // Decisions citing reports outside the admitted set are dropped (with a
  // partial-coverage mark), never allowed to fail the whole generation (B6).
  const decisionsFor = (reportList) => {
    const ids = new Set(reportList.map((r) => r.id));
    return decisions.filter((d) => (d.evidenceIds || []).every((id) => ids.has(id)));
  };

  // Step 1: Verify mandatory payload alone fits within caps
  const mandatoryCheck = serializeCandidate(baseReports, baseAssessments, coverage, decisionsFor(baseReports));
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
    const cand = serializeCandidate(candReports, candAssessments, coverage, decisionsFor(candReports));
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

  const finalDecisions = decisionsFor(admittedReports);
  const droppedDecisionCount = decisions.length - finalDecisions.length;
  if (droppedDecisionCount > 0) {
    const pool = new Map(
      [...baseReports, ...optionalGroups.flatMap((g) => g.reports || [])].map((r) => [r.id, r]),
    );
    for (const d of decisions) {
      if (finalDecisions.includes(d)) continue;
      for (const eId of d.evidenceIds || []) {
        const r = pool.get(eId);
        if (r) affectedScopes.add(`${r.sourceId}\0${r.domain}`);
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
