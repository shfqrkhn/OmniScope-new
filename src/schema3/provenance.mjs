import crypto from 'node:crypto';
import { verifyAuthorityStatement } from './authority.mjs';
import { parseStrictJson } from './jcs.mjs';
import { checkManifestKeys, checkSnapshotChain, MAX_MANIFEST_BYTES, validateSnapshotCore } from './validate-core.mjs';

const sha256Hex = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * Read-only provenance inspection over presented records.
 *
 * Composes the existing validators (authority verification, manifest
 * closed-keys + digest + authority cross-field + snapshot-chain
 * consistency, bundle validation) into a structured per-stage
 * verdict. Never mutates its inputs and performs no I/O. The verdict
 * is 'valid' only when every presented stage passes; authority state
 * (active/suspended) is surfaced on the authority check rather than
 * folded into the verdict — consumers must treat state 'suspended'
 * as terminal for snapshot use regardless of the overall verdict.
 * Manifest-only inspection enforces top-level closed keys; deep
 * Source/Coverage conformance is enforced by the bundle stage.
 * Optional input.checkpoint / input.suspension are forwarded to the
 * snapshot-chain check (equivocation/continuity/suspension rules).
 *
 * @param {{authorityRaw?: string, manifestRaw?: string, bundleRaw?: string, checkpoint?: object | null, suspension?: object | null}} input
 * @param {Record<string, unknown>} pinnedKeys
 * @param {string} nowIso
 * @param {object} [opts] forwarded to verifyAuthorityStatement
 * @returns {{verdict: 'valid' | 'invalid', checks: Array<{name: string, ok: boolean, state?: string, error?: string}>}}
 */
export function inspectProvenance(input, pinnedKeys, nowIso, opts = {}) {
  const safeInput = input ?? {};
  const checks = [];
  const record = (name, ok, extra = {}) => checks.push({ name, ok, ...extra });

  let authority = null;
  if (typeof safeInput.authorityRaw !== 'string' || safeInput.authorityRaw.length === 0) {
    record('authority', false, { error: 'Missing AuthorityStatement' });
  } else {
    const verified = verifyAuthorityStatement(safeInput.authorityRaw, pinnedKeys, nowIso, opts);
    if (verified.ok) {
      try {
        authority = JSON.parse(safeInput.authorityRaw);
      } catch {
        authority = null;
      }
      record('authority', true, { state: authority?.state ?? verified.state });
    } else {
      record('authority', false, {
        error: verified.error ?? 'Authority verification failed',
        ...(verified.state ? { state: verified.state } : {}),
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
        const manifestSha256 = sha256Hex(safeInput.manifestRaw);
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

  if (safeInput.bundleRaw != null) {
    if (typeof safeInput.manifestRaw !== 'string' || safeInput.manifestRaw.length === 0) {
      record('bundle', false, { error: 'Manifest required for bundle validation' });
    } else if (typeof safeInput.bundleRaw !== 'string' || safeInput.bundleRaw.length === 0) {
      record('bundle', false, { error: 'Missing Bundle' });
    } else {
      const bundle = validateSnapshotCore(safeInput.manifestRaw, safeInput.bundleRaw, sha256Hex(safeInput.bundleRaw));
      record('bundle', bundle.ok, bundle.ok ? {} : { error: bundle.error });
    }
  }

  const verdict = checks.length > 0 && checks.every((c) => c.ok) ? 'valid' : 'invalid';
  return { verdict, checks };
}
