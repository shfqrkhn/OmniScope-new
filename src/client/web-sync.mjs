/**
 * Browser-portable async Web Crypto sync runner wrapping sync-core.mjs.
 * Zero Node-only imports; runs identically in modern browsers and Node >= 26.15.1.
 */
import { verifyAuthorityWebCrypto, sha256HexWeb, validateSnapshotWeb } from '../schema3/web-verify.mjs';
import {
  migrateLegacyCache,
  createClientState,
  rollbackShell,
  openOffline,
  applyVerifiedRefresh,
} from './sync-core.mjs';

export { migrateLegacyCache, createClientState, rollbackShell, openOffline };

export async function applyRefreshWeb(prevState, input) {
  if (input.transportError || !input.authorityRaw) {
    return { ok: false, state: { ...prevState }, error: input.transportError || 'Missing AuthorityStatement' };
  }

  const authCheck = await verifyAuthorityWebCrypto(input.authorityRaw, input.keys, input.nowIso);
  if (authCheck.ok && input.expectedSpec && authCheck.statement.spec !== input.expectedSpec) {
    return { ok: false, state: { ...prevState }, error: `Spec mismatch: ${authCheck.statement.spec}` };
  }

  let manifestHash = null;
  let snap = null;
  const hasManifestAndBundle = Boolean(input.manifestRaw && input.bundleRaw);
  if (authCheck.ok && authCheck.statement.state === 'active' && hasManifestAndBundle) {
    manifestHash = await sha256HexWeb(input.manifestRaw);
    if (manifestHash === authCheck.statement.currentManifestSha256) {
      snap = await validateSnapshotWeb(input.manifestRaw, input.bundleRaw);
    }
  }

  let priorHash = null;
  let priorSnap = null;
  const hasPrior = Boolean(input.priorManifestRaw && input.priorBundleRaw);
  if (snap && snap.ok && snap.manifest.mode === 'regular' && hasPrior) {
    priorHash = await sha256HexWeb(input.priorManifestRaw);
    if (priorHash === snap.manifest.priorHash) {
      priorSnap = await validateSnapshotWeb(input.priorManifestRaw, input.priorBundleRaw);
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
