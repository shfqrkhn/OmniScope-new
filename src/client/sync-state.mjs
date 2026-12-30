import crypto from 'node:crypto';
import { canonicalizeJcs } from '../schema3/jcs.mjs';
import { verifyAuthorityStatement } from '../schema3/authority.mjs';
import { validateSnapshot } from '../schema3/validate.mjs';

function sha256Hex(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseUtcSec(v) {
  return Date.parse(v);
}

/**
 * Quarantine legacy schema 1 or schema 2 public caches without synthesizing epoch/revocation state.
 */
export function migrateLegacyCache(legacyCache) {
  if (!legacyCache || typeof legacyCache !== 'object') {
    return { quarantined: false, state: createClientState() };
  }
  if (legacyCache.schema === 1 || legacyCache.schema === 2) {
    return {
      quarantined: true,
      requiresTrustedBaseline: true,
      state: createClientState(),
    };
  }
  if (legacyCache.schema === 3) {
    return { quarantined: false, state: { ...legacyCache } };
  }
  return { quarantined: true, requiresTrustedBaseline: true, state: createClientState() };
}

export function createClientState() {
  return {
    schema: 3,
    localEpochFloor: 0,
    lastAuthorityIssued: null,
    pending: false,
    suspendedAt: null,
    suspendedEpoch: null,
    suspendedAtEpochBoundary: false,
    currentGeneration: null,
    currentManifestSha256: null,
    currentIssued: null,
    currentManifest: null,
    currentBundle: null,
    privateSchema: 1,
  };
}

/**
 * Compatible shell rollback preserves persisted epoch floor, lastAuthorityIssued, pending, and private schema 1.
 */
export function rollbackShell(persistedState, targetShellSchema) {
  if (!Number.isInteger(targetShellSchema) || targetShellSchema < 3) {
    return { ok: false, error: 'Incompatible shell cannot read schema 3 public state' };
  }
  return {
    ok: true,
    state: { ...persistedState },
  };
}

export function openOffline(state, _nowIso) {
  if (state.pending) {
    return { blocked: true, datedOffline: false, reason: 'Pending trusted recovery' };
  }
  if (!state.currentManifest || !state.currentBundle) {
    return { blocked: true, datedOffline: false, reason: 'No cached public baseline' };
  }
  return {
    blocked: false,
    datedOffline: true,
    manifest: state.currentManifest,
    bundle: state.currentBundle,
  };
}

function verifyCrossGenChains(prevManifest, prevBundle, nextManifest, nextBundle) {
  const prevReportsById = new Map(prevBundle.reports.map((r) => [r.id, r]));
  const nextReportsById = new Map(nextBundle.reports.map((r) => [r.id, r]));
  const prevAsmtsById = new Map(prevBundle.assessments.map((a) => [a.id, a]));
  const nextAsmtsById = new Map(nextBundle.assessments.map((a) => [a.id, a]));

  // Reject byte mutations under reused Report.id or Assessment.id
  for (const [id, rNext] of nextReportsById) {
    const rPrev = prevReportsById.get(id);
    if (rPrev && canonicalizeJcs(rPrev) !== canonicalizeJcs(rNext)) {
      return { ok: false, error: `Mutated bytes under reused Report.id: ${id}` };
    }
  }
  for (const [id, aNext] of nextAsmtsById) {
    const aPrev = prevAsmtsById.get(id);
    if (aPrev && canonicalizeJcs(aPrev) !== canonicalizeJcs(aNext)) {
      return { ok: false, error: `Mutated bytes under reused Assessment.id: ${id}` };
    }
  }

  // Build chains in prev and next
  const prevChains = new Map();
  for (const r of prevBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = prevChains.get(k);
    if (!m) { m = new Map(); prevChains.set(k, m); }
    m.set(r.revision, r);
  }
  const nextChains = new Map();
  for (const r of nextBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = nextChains.get(k);
    if (!m) { m = new Map(); nextChains.set(k, m); }
    m.set(r.revision, r);
  }

  const nextIssuedMs = parseUtcSec(nextManifest.issued);
  const nextSourceById = new Map(nextManifest.sources.map((s) => [s.id, s]));

  for (const [chainKey, prevRevMap] of prevChains) {
    const prevMaxRev = Math.max(...prevRevMap.keys());
    const prevTip = prevRevMap.get(prevMaxRev);
    const nextRevMap = nextChains.get(chainKey);

    // Check whether any revision in the previous chain would still be in-time at nextManifest.issued
    const anyStillInTime = [...prevRevMap.values()].some((r) => {
      const src = nextSourceById.get(r.sourceId) || prevManifest.sources.find((s) => s.id === r.sourceId);
      const cutoff = Math.min(parseUtcSec(r.expires), parseUtcSec(src.reviewDue), parseUtcSec(r.retrieved) + src.maxAgeSec * 1000);
      return nextIssuedMs < cutoff;
    });

    if (!nextRevMap) {
      if (anyStillInTime) {
        return { ok: false, error: `Active chain disappeared without withdrawal/expiry: ${chainKey}` };
      }
      continue;
    }

    const nextMaxRev = Math.max(...nextRevMap.keys());
    if (nextMaxRev < prevMaxRev) {
      return { ok: false, error: `Revision regression/truncation detected on ${chainKey}` };
    }
    // Verify every retained prior revision remains intact and unrenumbered.
    for (const [rev, prevRec] of prevRevMap) {
      const nextRecAtRev = nextRevMap.get(rev);
      if (!nextRecAtRev || nextRecAtRev.id !== prevRec.id) {
        return { ok: false, error: `Prior revision ${rev} missing or renumbered on ${chainKey}` };
      }
    }
  }

  return { ok: true };
}

/**
 * Apply an online refresh attempt under OS-1.0-rc8 schema 3 + RC8 audit M-1.
 */
export function applyRefresh(prevState, input) {
  const state = { ...prevState };

  // Decision 1A: Transport failures do NOT set pending and retain prior dated offline snapshot.
  if (input.transportError || !input.authorityRaw) {
    return { ok: false, state, error: input.transportError || 'Missing AuthorityStatement' };
  }

  const authCheck = verifyAuthorityStatement(input.authorityRaw, input.keys, input.nowIso, {
    expectedSpec: input.expectedSpec,
  });
  if (!authCheck.ok) {
    return {
      ok: false,
      ...(authCheck.unknownTime ? { unknownTime: true } : {}),
      state,
      error: authCheck.error,
    };
  }
  const auth = authCheck.statement;

  // Monotonic AuthorityStatement.issued floor & epoch floor (RC7 H2)
  if (auth.epoch < state.localEpochFloor) {
    return { ok: false, state, error: 'AuthorityStatement epoch regression' };
  }
  if (state.lastAuthorityIssued !== null && parseUtcSec(auth.issued) < parseUtcSec(state.lastAuthorityIssued)) {
    return { ok: false, state, error: 'AuthorityStatement.issued precedes persisted lastAuthorityIssued floor (replay rejected)' };
  }

  // Handle authenticated suspension -> durably commit pending + suspendedAt + suspendedEpoch + suspendedAtEpochBoundary (RC8 M-1)
  if (auth.state === 'suspended') {
    const sameEpoch = auth.epoch === state.localEpochFloor;
    if (sameEpoch) {
      // Reject forged empty epochChain if we already observed a generation or mid-epoch suspension in this epoch.
      if (
        auth.epochChain.length === 0 &&
        (state.currentGeneration !== null || (state.suspendedEpoch === auth.epoch && !state.suspendedAtEpochBoundary))
      ) {
        return { ok: false, state, error: 'Forged same-epoch empty epochChain on mid-epoch suspension rejected' };
      }
      // Verify same-epoch continuity against retained pre-suspension anchor if present.
      if (state.currentGeneration !== null && auth.epochChain.length > 0) {
        const equiv = auth.epochChain.find(
          (e) =>
            e.generation === state.currentGeneration &&
            (e.manifestSha256 !== state.currentManifestSha256 || e.issued !== state.currentIssued),
        );
        if (equiv) {
          return { ok: false, state, error: 'Same-epoch fork: generation ID equivocation in suspended epochChain' };
        }
        const matchIdx = auth.epochChain.findIndex(
          (e) =>
            e.generation === state.currentGeneration &&
            e.manifestSha256 === state.currentManifestSha256 &&
            e.issued === state.currentIssued,
        );
        const agedOut = !auth.epochChainComplete && parseUtcSec(state.currentIssued) < parseUtcSec(auth.epochChain[0].issued);
        if (matchIdx === -1 && !agedOut) {
          return { ok: false, state, error: 'Same-epoch fork: stored checkpoint missing from suspended epochChain' };
        }
      }
    }
    const nextState = {
      ...state,
      localEpochFloor: auth.epoch,
      lastAuthorityIssued: auth.issued,
      pending: true,
      suspendedAt: auth.issued,
      suspendedEpoch: auth.epoch,
      suspendedAtEpochBoundary: auth.epochChain.length === 0,
      // On higher-epoch suspension clear prior-epoch anchor; on same-epoch suspension retain continuity anchor while pending=true blocks display.
      ...(sameEpoch
        ? {}
        : {
            currentGeneration: null,
            currentManifestSha256: null,
            currentIssued: null,
            currentManifest: null,
            currentBundle: null,
          }),
    };
    return { ok: true, suspended: true, state: nextState };
  }

  // Authenticated epoch advance -> commit higher floor & pending BEFORE validating bundle/manifest (P2-30)!
  let workingState = {
    ...state,
    lastAuthorityIssued: auth.issued,
  };
  const epochAdvanced = auth.epoch > state.localEpochFloor;
  if (epochAdvanced) {
    workingState = {
      ...workingState,
      localEpochFloor: auth.epoch,
      pending: true,
      suspendedAt: null,
      suspendedEpoch: null,
      suspendedAtEpochBoundary: false,
      currentGeneration: null,
      currentManifestSha256: null,
      currentIssued: null,
      currentManifest: null,
      currentBundle: null,
    };
  }

  // Validate Manifest & Bundle
  if (!input.manifestRaw || !input.bundleRaw) {
    return { ok: false, state: workingState, error: 'Missing manifest or bundle payload' };
  }
  const manifestHash = sha256Hex(input.manifestRaw);
  if (manifestHash !== auth.currentManifestSha256) {
    return { ok: false, state: workingState, error: 'Manifest digest does not match AuthorityStatement.currentManifestSha256' };
  }
  const snap = validateSnapshot(input.manifestRaw, input.bundleRaw);
  if (!snap.ok) {
    return { ok: false, state: workingState, error: snap.error };
  }
  const { manifest, bundle } = snap;

  // Cross-field checks (RC7 M3)
  if (
    manifest.epoch !== auth.epoch ||
    manifest.spec !== auth.spec ||
    manifest.generation !== auth.currentGeneration ||
    bundle.generation !== manifest.generation
  ) {
    return { ok: false, state: workingState, error: 'AuthorityStatement / Manifest / Bundle cross-field mismatch' };
  }
  const chainTip = auth.epochChain[auth.epochChain.length - 1];
  if (chainTip.issued !== manifest.issued || parseUtcSec(manifest.issued) > parseUtcSec(auth.issued)) {
    return { ok: false, state: workingState, error: 'Manifest.issued inconsistent with AuthorityStatement' };
  }

  // If clearing a same-epoch suspension (RC7 H2 + RC8 M-1)
  if (workingState.pending && workingState.suspendedAt !== null && auth.epoch === workingState.suspendedEpoch) {
    if (
      parseUtcSec(auth.issued) <= parseUtcSec(workingState.suspendedAt) ||
      parseUtcSec(manifest.issued) <= parseUtcSec(workingState.suspendedAt)
    ) {
      return { ok: false, state: workingState, error: 'Same-epoch suspension recovery requires both AuthorityStatement.issued and Manifest.issued > suspendedAt' };
    }
    if ((manifest.mode === 'initial' || manifest.mode === 'purge') && !workingState.suspendedAtEpochBoundary) {
      return { ok: false, state: workingState, error: 'Same-epoch initial/purge recovery permitted only after epoch-boundary suspension' };
    }
  }

  // Mode vs epochChain invariants (RC6 M3)
  let priorSnap = null;
  if (manifest.mode === 'initial' || manifest.mode === 'purge') {
    if (auth.epochChain.length !== 1 || !auth.epochChainComplete) {
      return { ok: false, state: workingState, error: `${manifest.mode} requires len(epochChain) === 1 and epochChainComplete === true` };
    }
  } else if (manifest.mode === 'regular') {
    if (auth.epochChain.length < 2) {
      return { ok: false, state: workingState, error: 'regular mode requires len(epochChain) >= 2' };
    }
    if (!input.priorManifestRaw || !input.priorBundleRaw) {
      return { ok: false, state: workingState, error: 'regular mode requires prior manifest and prior bundle' };
    }
    const priorHash = sha256Hex(input.priorManifestRaw);
    if (priorHash !== manifest.priorHash) {
      return { ok: false, state: workingState, error: 'Prior manifest digest mismatch' };
    }
    priorSnap = validateSnapshot(input.priorManifestRaw, input.priorBundleRaw);
    if (!priorSnap.ok) {
      return { ok: false, state: workingState, error: `Prior snapshot invalid: ${priorSnap.error}` };
    }
    if (
      priorSnap.manifest.generation !== manifest.prior ||
      priorSnap.manifest.epoch !== manifest.epoch ||
      parseUtcSec(manifest.issued) <= parseUtcSec(priorSnap.manifest.issued)
    ) {
      return { ok: false, state: workingState, error: 'Prior manifest generation/epoch/issued invalid' };
    }
    const prevChainEntry = auth.epochChain[auth.epochChain.length - 2];
    if (
      prevChainEntry.generation !== manifest.prior ||
      prevChainEntry.manifestSha256 !== manifest.priorHash ||
      prevChainEntry.issued !== priorSnap.manifest.issued
    ) {
      return { ok: false, state: workingState, error: 'epochChain[-2] does not match prior manifest' };
    }
    // Check prior -> current chain continuity
    const pc = verifyCrossGenChains(priorSnap.manifest, priorSnap.bundle, manifest, bundle);
    if (!pc.ok) {
      return { ok: false, state: workingState, error: pc.error };
    }
  }

  // Same-epoch returning client continuity (3 exhaustive branches a/b/c - RC7 H1)
  let rebaselinedAfterWindowRollover = false;
  if (!epochAdvanced && workingState.currentGeneration !== null) {
    // Idempotent same generation check
    if (workingState.currentGeneration === manifest.generation) {
      if (workingState.currentManifestSha256 !== manifestHash) {
        return { ok: false, state: workingState, error: 'Same generation ID with changed manifest bytes' };
      }
      if (workingState.pending) {
        return { ok: false, state: workingState, error: 'Pending state cannot clear on unchanged generation' };
      }
      return { ok: true, idempotent: true, state: workingState };
    }
    if (parseUtcSec(manifest.issued) <= parseUtcSec(workingState.currentIssued)) {
      return { ok: false, state: workingState, error: 'Unsolicited older or equal-time manifest rejected' };
    }
    if (manifest.mode === 'initial' || manifest.mode === 'purge') {
      return { ok: false, state: workingState, error: 'Unauthorized same-epoch initial/purge reset rejected' };
    }

    const equiv = auth.epochChain.find(
      (e) =>
        e.generation === workingState.currentGeneration &&
        (e.manifestSha256 !== workingState.currentManifestSha256 || e.issued !== workingState.currentIssued),
    );
    if (equiv) {
      return { ok: false, state: workingState, error: 'Same-epoch fork: generation ID equivocation in epochChain' };
    }

    const matchIdx = auth.epochChain.findIndex(
      (e) =>
        e.generation === workingState.currentGeneration &&
        e.manifestSha256 === workingState.currentManifestSha256 &&
        e.issued === workingState.currentIssued,
    );
    const localIssuedMs = parseUtcSec(workingState.currentIssued);
    const windowStartMs = parseUtcSec(auth.epochChain[0].issued);

    if (matchIdx !== -1) {
      // Branch (a): in-window ancestor -> verify local -> prior, prior -> current, AND direct local -> current!
      if (priorSnap && workingState.currentGeneration !== priorSnap.manifest.generation) {
        const lp = verifyCrossGenChains(
          workingState.currentManifest,
          workingState.currentBundle,
          priorSnap.manifest,
          priorSnap.bundle,
        );
        if (!lp.ok) return { ok: false, state: workingState, error: lp.error };
        const lc = verifyCrossGenChains(
          workingState.currentManifest,
          workingState.currentBundle,
          manifest,
          bundle,
        );
        if (!lc.ok) return { ok: false, state: workingState, error: lc.error };
      }
    } else if (!auth.epochChainComplete && localIssuedMs < windowStartMs) {
      // Branch (b): aged out of 256-entry sliding window -> fail closed on history continuity and re-baseline cleanly
      rebaselinedAfterWindowRollover = true;
    } else {
      // Branch (c): fork / continuity violation (epochChainComplete === true OR localIssued >= epochChain[0].issued)
      return { ok: false, state: workingState, error: 'Same-epoch fork or continuity violation: stored checkpoint missing from epochChain' };
    }
  }

  // Commit complete validated state atomically
  const committedState = {
    ...workingState,
    localEpochFloor: auth.epoch,
    lastAuthorityIssued: auth.issued,
    pending: false,
    suspendedAt: null,
    suspendedEpoch: null,
    suspendedAtEpochBoundary: false,
    currentGeneration: manifest.generation,
    currentManifestSha256: manifestHash,
    currentIssued: manifest.issued,
    currentManifest: manifest,
    currentBundle: bundle,
  };
  return { ok: true, rebaselinedAfterWindowRollover, state: committedState };
}
