import { parseStrictJson } from './jcs.mjs';
import { checkManifestKeys, checkSnapshotChain, MAX_MANIFEST_BYTES } from './validate-core.mjs';
import { sha256HexWeb, validateSnapshotWeb, verifyAuthorityWebCrypto } from './web-verify.mjs';

/**
 * Browser twin of inspectProvenance (see provenance.mjs): identical
 * stage contract over the async Web Crypto validators shipped to the
 * private workspace. Read-only; consumers must treat authority
 * state 'suspended' as terminal for snapshot use regardless of the
 * overall verdict.
 *
 * @param {{authorityRaw?: string, manifestRaw?: string, bundleRaw?: string, checkpoint?: object | null, suspension?: object | null}} input
 * @param {Record<string, string>} pinnedRawHexKeys
 * @param {string} nowIso
 * @param {object} [opts] forwarded to verifyAuthorityWebCrypto
 * @returns {Promise<{verdict: 'valid' | 'invalid', checks: Array<{name: string, ok: boolean, state?: string, error?: string, unknownTime?: boolean}>}>}
 */
export async function inspectProvenanceWeb(input, pinnedRawHexKeys, nowIso, opts = {}) {
  const safeInput = input ?? {};
  const checks = [];
  const record = (/** @type {string} */ name, /** @type {boolean} */ ok, /** @type {object} */ extra = {}) =>
    checks.push({ name, ok, ...extra });

  let authority = null;
  if (typeof safeInput.authorityRaw !== 'string' || safeInput.authorityRaw.length === 0) {
    record('authority', false, { error: 'Missing AuthorityStatement' });
  } else {
    let verified = null;
    let verifyThrew = false;
    try {
      verified = await verifyAuthorityWebCrypto(safeInput.authorityRaw, pinnedRawHexKeys, nowIso, opts);
    } catch {
      verifyThrew = true;
    }
    if (verifyThrew) {
      record('authority', false, { error: 'Authority verification unavailable' });
    } else if (verified.ok) {
      authority = verified.statement;
      record('authority', true, { state: authority?.state });
    } else {
      record('authority', false, {
        error: verified.error ?? 'Authority verification failed',
        ...(verified.unknownTime ? { unknownTime: true } : {}),
      });
    }
  }

  if (safeInput.manifestRaw != null) {
    if (typeof safeInput.manifestRaw !== 'string' || safeInput.manifestRaw.length === 0) {
      record('manifest-schema', false, { error: 'Missing Manifest' });
    } else {
      const parsed = parseStrictJson(safeInput.manifestRaw, MAX_MANIFEST_BYTES);
      if (!parsed.ok) {
        record('manifest-schema', false, { error: `Manifest parse failed: ${parsed.error}` });
      } else if (authority?.state === 'suspended') {
        record('manifest-digest', false, { error: 'Suspended authority binds no manifest' });
      } else if (!checkManifestKeys(parsed.value)) {
        record('manifest-schema', false, { error: 'Manifest keys invalid' });
      } else if (!authority) {
        record('manifest-schema', true);
        record('manifest-digest', false, { error: 'Authority unverified' });
      } else {
        record('manifest-schema', true);
        let manifestSha256 = null;
        try {
          manifestSha256 = await sha256HexWeb(safeInput.manifestRaw);
        } catch {
          record('manifest-digest', false, { error: 'Manifest digest unavailable' });
        }
        if (manifestSha256 !== null) {
          const digestOk = authority.currentManifestSha256 === manifestSha256;
          record(
            'manifest-digest',
            digestOk,
            digestOk ? {} : { error: 'Manifest digest does not match AuthorityStatement' },
          );
          const crossOk =
            parsed.value.generation === authority.currentGeneration &&
            parsed.value.epoch === authority.epoch &&
            parsed.value.spec === authority.spec;
          record(
            'authority-manifest',
            crossOk,
            crossOk ? {} : { error: 'AuthorityStatement / Manifest cross-field mismatch' },
          );
          const chain = checkSnapshotChain({
            manifest: parsed.value,
            authority,
            manifestSha256,
            checkpoint: safeInput.checkpoint ?? null,
            suspension: safeInput.suspension ?? null,
          });
          record('chain', chain.ok, chain.ok ? {} : { error: chain.error });
        }
      }
    }
  }

  if (safeInput.bundleRaw != null) {
    if (typeof safeInput.manifestRaw !== 'string' || safeInput.manifestRaw.length === 0) {
      record('bundle', false, { error: 'Manifest required for bundle validation' });
    } else if (typeof safeInput.bundleRaw !== 'string' || safeInput.bundleRaw.length === 0) {
      record('bundle', false, { error: 'Missing Bundle' });
    } else {
      try {
        const bundle = await validateSnapshotWeb(safeInput.manifestRaw, safeInput.bundleRaw);
        record('bundle', bundle.ok, bundle.ok ? {} : { error: bundle.error });
      } catch {
        record('bundle', false, { error: 'Bundle validation unavailable' });
      }
    }
  }

  const verdict = checks.length > 0 && checks.every((c) => c.ok) ? 'valid' : 'invalid';
  return { verdict, checks };
}
