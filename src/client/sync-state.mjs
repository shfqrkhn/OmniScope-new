import crypto from 'node:crypto';
import { verifyAuthorityStatement } from '../schema3/authority.mjs';
import { validateSnapshot } from '../schema3/validate.mjs';
import {
  applyVerifiedRefresh,
  createClientState,
  migrateLegacyCache,
  openOffline,
  rollbackShell,
} from './sync-core.mjs';

export { createClientState, migrateLegacyCache, openOffline, rollbackShell };

function sha256Hex(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function applyRefresh(prevState, input) {
  if (input.transportError || !input.authorityRaw) {
    return { ok: false, state: { ...prevState }, error: input.transportError || 'Missing AuthorityStatement' };
  }

  const authCheck = verifyAuthorityStatement(input.authorityRaw, input.keys, input.nowIso, {
    expectedSpec: input.expectedSpec,
  });

  let manifestHash = null;
  let snap = null;
  const hasManifestAndBundle = Boolean(input.manifestRaw && input.bundleRaw);
  if (authCheck.ok && authCheck.statement.state === 'active' && hasManifestAndBundle) {
    manifestHash = sha256Hex(input.manifestRaw);
    if (manifestHash === authCheck.statement.currentManifestSha256) {
      snap = validateSnapshot(input.manifestRaw, input.bundleRaw);
    }
  }

  let priorHash = null;
  let priorSnap = null;
  const hasPrior = Boolean(input.priorManifestRaw && input.priorBundleRaw);
  if (snap && snap.ok && snap.manifest.mode === 'regular' && hasPrior) {
    priorHash = sha256Hex(input.priorManifestRaw);
    if (priorHash === snap.manifest.priorHash) {
      priorSnap = validateSnapshot(input.priorManifestRaw, input.priorBundleRaw);
    }
  }

  return applyVerifiedRefresh(prevState, {
    authCheck,
    hasManifestAndBundle,
    manifestHash,
    snap,
    hasPrior,
    priorHash,
    priorSnap,
  });
}
