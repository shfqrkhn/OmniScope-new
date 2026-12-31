import crypto from 'node:crypto';
import { verifyAuthorityStatement } from './authority.mjs';
import { parseStrictJson } from './jcs.mjs';
import { checkSnapshotChain, MAX_MANIFEST_BYTES, validateSnapshotCore } from './validate-core.mjs';

const sha256Hex = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * Read-only provenance inspection over presented records.
 *
 * Composes the existing validators (authority verification, manifest
 * digest + snapshot-chain consistency, bundle validation) into a
 * structured per-stage verdict. Never mutates its inputs and performs
 * no I/O. The verdict is 'valid' only when every presented stage
 * passes; authority state (active/suspended) is surfaced on the
 * authority check rather than folded into the verdict.
 *
 * @param {{authorityRaw?: string, manifestRaw?: string, bundleRaw?: string}} input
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
      record('manifest-digest', false, { error: 'Missing Manifest' });
    } else {
      const parsed = parseStrictJson(safeInput.manifestRaw, MAX_MANIFEST_BYTES);
      if (!parsed.ok) {
        record('manifest-digest', false, { error: `Manifest parse failed: ${parsed.error}` });
      } else if (!authority) {
        record('manifest-digest', false, { error: 'Authority unverified' });
      } else {
        const manifestSha256 = sha256Hex(safeInput.manifestRaw);
        const digestOk = authority.currentManifestSha256 === manifestSha256;
        record(
          'manifest-digest',
          digestOk,
          digestOk ? {} : { error: 'Manifest digest does not match AuthorityStatement' },
        );
        const chain = checkSnapshotChain({ manifest: parsed.value, authority, manifestSha256 });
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
