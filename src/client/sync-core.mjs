/**
 * Browser-portable OS-1.0-rc8 Schema 3 client sync state machine (zero Node-only deps).
 * Shared identically by Node sync-state.mjs and browser web-sync.mjs.
 */
import { canonicalizeJcs } from '../schema3/jcs.mjs';

const UTC_SEC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function parseUtcSec(v) {
  if (typeof v !== 'string' || !UTC_SEC_RE.test(v)) return NaN;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().replace('.000Z', 'Z') !== v) return NaN;
  return ms;
}

const strictUtcOrNull = (v) => v === null || (typeof v === 'string' && Number.isFinite(parseUtcSec(v)));

// Cached state is local-storage data: validate scalar shapes before trusting
// it for offline display; anything malformed quarantines to a fresh state.
function isPlausibleSchema3Cache(c) {
  if (!Number.isInteger(c.localEpochFloor) || c.localEpochFloor < 0) return false;
  if (typeof c.pending !== 'boolean' || typeof c.suspendedAtEpochBoundary !== 'boolean') return false;
  if (!(c.suspendedEpoch === null || (Number.isInteger(c.suspendedEpoch) && c.suspendedEpoch >= 0))) return false;
  if (!strictUtcOrNull(c.lastAuthorityIssued) || !strictUtcOrNull(c.suspendedAt) || !strictUtcOrNull(c.currentIssued))
    return false;
  if (
    !(
      c.currentGeneration === null ||
      (typeof c.currentGeneration === 'string' && /^[0-9a-f]{32}$/.test(c.currentGeneration))
    )
  )
    return false;
  if (
    !(
      c.currentManifestSha256 === null ||
      (typeof c.currentManifestSha256 === 'string' && /^[0-9a-f]{64}$/.test(c.currentManifestSha256))
    )
  )
    return false;
  const hasManifest = c.currentManifest !== null && c.currentManifest !== undefined;
  const hasBundle = c.currentBundle !== null && c.currentBundle !== undefined;
  if (hasManifest !== hasBundle) return false;
  if (hasManifest) {
    if (typeof c.currentManifest !== 'object' || Array.isArray(c.currentManifest)) return false;
    if (typeof c.currentManifest.generation !== 'string' || !/^[0-9a-f]{32}$/.test(c.currentManifest.generation))
      return false;
    if (typeof c.currentBundle !== 'object' || Array.isArray(c.currentBundle)) return false;
    if (!Array.isArray(c.currentBundle.reports) || !Array.isArray(c.currentBundle.assessments)) return false;
    // Cross-field identity: scalars must describe the cached manifest (P2-6).
    if (c.currentBundle.generation !== c.currentManifest.generation) return false;
    if (c.currentGeneration !== null && c.currentGeneration !== c.currentManifest.generation) return false;
    if (c.currentIssued !== null && c.currentIssued !== c.currentManifest.issued) return false;
  }
  return true;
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
    if (!isPlausibleSchema3Cache(legacyCache)) {
      return { quarantined: true, requiresTrustedBaseline: true, state: createClientState() };
    }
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

  const prevChains = new Map();
  for (const r of prevBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = prevChains.get(k);
    if (!m) {
      m = new Map();
      prevChains.set(k, m);
    }
    m.set(r.revision, r);
  }
  const nextChains = new Map();
  for (const r of nextBundle.reports) {
    const k = `${r.eventId}\0${r.originId}`;
    let m = nextChains.get(k);
    if (!m) {
      m = new Map();
      nextChains.set(k, m);
    }
    m.set(r.revision, r);
  }

  const nextIssuedMs = parseUtcSec(nextManifest.issued);
  const nextSourceById = new Map(nextManifest.sources.map((s) => [s.id, s]));

  for (const [chainKey, prevRevMap] of prevChains) {
    const prevMaxRev = Math.max(...prevRevMap.keys());
    const nextRevMap = nextChains.get(chainKey);

    const anyStillInTime = [...prevRevMap.values()].some((r) => {
      const src = nextSourceById.get(r.sourceId) || prevManifest.sources.find((s) => s.id === r.sourceId);
      const cutoff = Math.min(
        parseUtcSec(r.expires),
        parseUtcSec(src.reviewDue),
        parseUtcSec(r.retrieved) + src.maxAgeSec * 1000,
      );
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
 * Pure state-transition kernel shared by Node (sync) and Browser (Web Crypto async).
 */
export function applyVerifiedRefresh(prevState, verified) {
  const state = { ...prevState };
  const { authCheck, hasManifestAndBundle, manifestHash, snap, hasPrior, priorHash, priorSnap } = verified;

  if (!authCheck || !authCheck.ok) {
    return {
      ok: false,
      ...(authCheck && authCheck.unknownTime ? { unknownTime: true } : {}),
      state,
      error: authCheck ? authCheck.error : 'Missing AuthorityStatement',
    };
  }
  const auth = authCheck.statement;

  if (auth.epoch < state.localEpochFloor) {
    return { ok: false, state, error: 'AuthorityStatement epoch regression' };
  }
  if (state.lastAuthorityIssued !== null && parseUtcSec(auth.issued) < parseUtcSec(state.lastAuthorityIssued)) {
    return {
      ok: false,
      state,
      error: 'AuthorityStatement.issued precedes persisted lastAuthorityIssued floor (replay rejected)',
    };
  }

  if (auth.state === 'suspended') {
    const sameEpoch = auth.epoch === state.localEpochFloor;
    if (sameEpoch) {
      if (
        auth.epochChain.length === 0 &&
        (state.currentGeneration !== null || (state.suspendedEpoch === auth.epoch && !state.suspendedAtEpochBoundary))
      ) {
        return { ok: false, state, error: 'Forged same-epoch empty epochChain on mid-epoch suspension rejected' };
      }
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
        const agedOut =
          !auth.epochChainComplete && parseUtcSec(state.currentIssued) < parseUtcSec(auth.epochChain[0].issued);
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

  if (!hasManifestAndBundle) {
    return { ok: false, state: workingState, error: 'Missing manifest or bundle payload' };
  }
  if (manifestHash !== auth.currentManifestSha256) {
    return {
      ok: false,
      state: workingState,
      error: 'Manifest digest does not match AuthorityStatement.currentManifestSha256',
    };
  }
  if (!snap || !snap.ok) {
    return { ok: false, state: workingState, error: snap ? snap.error : 'Snapshot validation failed' };
  }
  const { manifest, bundle } = snap;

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

  if (workingState.pending && workingState.suspendedAt !== null && auth.epoch === workingState.suspendedEpoch) {
    if (
      parseUtcSec(auth.issued) <= parseUtcSec(workingState.suspendedAt) ||
      parseUtcSec(manifest.issued) <= parseUtcSec(workingState.suspendedAt)
    ) {
      return {
        ok: false,
        state: workingState,
        error:
          'Same-epoch suspension recovery requires both AuthorityStatement.issued and Manifest.issued > suspendedAt',
      };
    }
    if ((manifest.mode === 'initial' || manifest.mode === 'purge') && !workingState.suspendedAtEpochBoundary) {
      return {
        ok: false,
        state: workingState,
        error: 'Same-epoch initial/purge recovery permitted only after epoch-boundary suspension',
      };
    }
  }

  let validatedPrior = null;
  if (manifest.mode === 'initial' || manifest.mode === 'purge') {
    if (auth.epochChain.length !== 1 || !auth.epochChainComplete) {
      return {
        ok: false,
        state: workingState,
        error: `${manifest.mode} requires len(epochChain) === 1 and epochChainComplete === true`,
      };
    }
  } else if (manifest.mode === 'regular') {
    if (auth.epochChain.length < 2) {
      return { ok: false, state: workingState, error: 'regular mode requires len(epochChain) >= 2' };
    }
    if (!hasPrior) {
      return { ok: false, state: workingState, error: 'regular mode requires prior manifest and prior bundle' };
    }
    if (priorHash !== manifest.priorHash) {
      return { ok: false, state: workingState, error: 'Prior manifest digest mismatch' };
    }
    if (!priorSnap || !priorSnap.ok) {
      return {
        ok: false,
        state: workingState,
        error: `Prior snapshot invalid: ${priorSnap ? priorSnap.error : 'invalid'}`,
      };
    }
    validatedPrior = priorSnap;
    if (
      validatedPrior.manifest.generation !== manifest.prior ||
      validatedPrior.manifest.epoch !== manifest.epoch ||
      parseUtcSec(manifest.issued) <= parseUtcSec(validatedPrior.manifest.issued)
    ) {
      return { ok: false, state: workingState, error: 'Prior manifest generation/epoch/issued invalid' };
    }
    const prevChainEntry = auth.epochChain[auth.epochChain.length - 2];
    if (
      prevChainEntry.generation !== manifest.prior ||
      prevChainEntry.manifestSha256 !== manifest.priorHash ||
      prevChainEntry.issued !== validatedPrior.manifest.issued
    ) {
      return { ok: false, state: workingState, error: 'epochChain[-2] does not match prior manifest' };
    }
    const pc = verifyCrossGenChains(validatedPrior.manifest, validatedPrior.bundle, manifest, bundle);
    if (!pc.ok) {
      return { ok: false, state: workingState, error: pc.error };
    }
  }

  let rebaselinedAfterWindowRollover = false;
  if (!epochAdvanced && workingState.currentGeneration !== null) {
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
      if (validatedPrior && workingState.currentGeneration !== validatedPrior.manifest.generation) {
        const lp = verifyCrossGenChains(
          workingState.currentManifest,
          workingState.currentBundle,
          validatedPrior.manifest,
          validatedPrior.bundle,
        );
        if (!lp.ok) return { ok: false, state: workingState, error: lp.error };
        const lc = verifyCrossGenChains(workingState.currentManifest, workingState.currentBundle, manifest, bundle);
        if (!lc.ok) return { ok: false, state: workingState, error: lc.error };
      }
    } else if (!auth.epochChainComplete && localIssuedMs < windowStartMs) {
      rebaselinedAfterWindowRollover = true;
    } else {
      return {
        ok: false,
        state: workingState,
        error: 'Same-epoch fork or continuity violation: stored checkpoint missing from epochChain',
      };
    }
  }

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
