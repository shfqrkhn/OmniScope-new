/**
 * Browser-portable Web Crypto API verifier for OmniScope Schema 3 envelopes.
 * Enforces full OS-1.0-rc8 closed-schema, epochChain fullness, Ed25519 signature,
 * and clock-skew checks identically to Node authority.mjs with zero Node-only deps.
 */
import { canonicalizeJcs, parseStrictJson } from './jcs.mjs';
import {
  checkSnapshotChain,
  crossGenApplies,
  projectSnapshot,
  validateSnapshotCore,
  verifyCrossGenChains,
} from './validate-core.mjs';

export { checkSnapshotChain, crossGenApplies, projectSnapshot, verifyCrossGenChains };

const AUTHORITY_PREFIX = 'OmniScope-Authority-v3\n';
const MAX_AUTHORITY_BYTES = 64000;
const MAX_VALIDITY_MS = 48 * 3600 * 1000;
const MAX_EPOCH_CHAIN = 256;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const GEN_RE = /^[0-9a-f]{32}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SIG_B64URL_RE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const textEncoder = new TextEncoder();

const ALLOWED_ACTIVE_KEYS = new Set([
  'schema',
  'spec',
  'keyId',
  'epoch',
  'state',
  'issued',
  'validUntil',
  'currentGeneration',
  'currentManifestSha256',
  'epochChainComplete',
  'epochChain',
  'signature',
]);
const ALLOWED_SUSPENDED_KEYS = new Set([
  'schema',
  'spec',
  'keyId',
  'epoch',
  'state',
  'issued',
  'validUntil',
  'epochChainComplete',
  'epochChain',
  'suspensionReason',
  'signature',
]);
const ALLOWED_CHAIN_KEYS = new Set(['generation', 'manifestSha256', 'issued']);

function parseUtcSec(v) {
  if (typeof v !== 'string' || !UTC_ISO_RE.test(v)) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace('.000Z', 'Z') === v ? ms : null;
}

function isCleanText(v, maxLen = 500) {
  if (typeof v !== 'string' || v.length === 0 || v.length > maxLen || v.trim() !== v) return false;
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return false;
  }
  return true;
}

function hasExactKeys(obj, allowed) {
  const keys = Object.keys(obj);
  if (keys.length !== allowed.size) return false;
  for (const k of keys) {
    if (!allowed.has(k)) return false;
  }
  return true;
}

function base64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const WEBCRYPTO_UNAVAILABLE = 'WebCrypto unavailable (Ed25519 verification unsupported in this browser)';

export async function sha256HexWeb(textOrBytes) {
  if (!globalThis.crypto?.subtle) throw new Error(WEBCRYPTO_UNAVAILABLE);
  const data = typeof textOrBytes === 'string' ? textEncoder.encode(textOrBytes) : textOrBytes;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyAuthorityWebCrypto(rawJson, pinnedRawHexKeys, nowIso, opts = {}) {
  if (!globalThis.crypto?.subtle) return { ok: false, error: WEBCRYPTO_UNAVAILABLE };
  const parsed = parseStrictJson(rawJson, MAX_AUTHORITY_BYTES);
  if (!parsed.ok) return { ok: false, error: `AuthorityStatement parse failed: ${parsed.error}` };
  const stmt = parsed.value;
  if (!stmt || typeof stmt !== 'object' || Array.isArray(stmt)) {
    return { ok: false, error: 'AuthorityStatement must be a JSON object' };
  }
  if (stmt.state !== 'active' && stmt.state !== 'suspended') {
    return { ok: false, error: 'Invalid AuthorityStatement.state' };
  }
  const expectedKeys = stmt.state === 'active' ? ALLOWED_ACTIVE_KEYS : ALLOWED_SUSPENDED_KEYS;
  if (!hasExactKeys(stmt, expectedKeys)) {
    return { ok: false, error: 'AuthorityStatement keys do not match closed schema for state' };
  }
  if (stmt.schema !== 3) return { ok: false, error: 'AuthorityStatement.schema must be 3' };
  if (!isCleanText(stmt.spec, 64)) return { ok: false, error: 'Invalid AuthorityStatement.spec' };
  if (opts.expectedSpec && stmt.spec !== opts.expectedSpec) {
    return { ok: false, error: 'AuthorityStatement.spec mismatch' };
  }
  if (typeof stmt.keyId !== 'string' || !ID_RE.test(stmt.keyId)) {
    return { ok: false, error: 'Invalid AuthorityStatement.keyId' };
  }
  if (!Number.isInteger(stmt.epoch) || stmt.epoch < 0 || stmt.epoch > 2147483647) {
    return { ok: false, error: 'Invalid AuthorityStatement.epoch' };
  }

  const issuedMs = parseUtcSec(stmt.issued);
  const validUntilMs = parseUtcSec(stmt.validUntil);
  const nowMs = parseUtcSec(nowIso);
  if (issuedMs === null || validUntilMs === null || nowMs === null) {
    return { ok: false, error: 'Invalid UTC timestamps' };
  }
  if (validUntilMs <= issuedMs || validUntilMs - issuedMs > MAX_VALIDITY_MS) {
    return { ok: false, error: 'AuthorityStatement validUntil outside 48h cap' };
  }

  if (typeof stmt.epochChainComplete !== 'boolean') {
    return { ok: false, error: 'epochChainComplete must be boolean' };
  }
  if (!Array.isArray(stmt.epochChain) || stmt.epochChain.length > MAX_EPOCH_CHAIN) {
    return { ok: false, error: 'epochChain must be an array of 0..256 entries' };
  }
  if (!stmt.epochChainComplete && stmt.epochChain.length !== MAX_EPOCH_CHAIN) {
    return { ok: false, error: 'epochChainComplete=false requires len(epochChain) === 256' };
  }

  const seenGens = new Set();
  let prevIssuedMs = -Infinity;
  for (const entry of stmt.epochChain) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !hasExactKeys(entry, ALLOWED_CHAIN_KEYS)) {
      return { ok: false, error: 'Invalid epochChain entry keys' };
    }
    if (typeof entry.generation !== 'string' || !GEN_RE.test(entry.generation) || seenGens.has(entry.generation)) {
      return { ok: false, error: 'Invalid or duplicate epochChain generation' };
    }
    if (typeof entry.manifestSha256 !== 'string' || !SHA256_RE.test(entry.manifestSha256)) {
      return { ok: false, error: 'Invalid epochChain manifestSha256' };
    }
    const eMs = parseUtcSec(entry.issued);
    if (eMs === null || eMs <= prevIssuedMs) {
      return { ok: false, error: 'Non-monotonic or invalid epochChain issued timestamp' };
    }
    seenGens.add(entry.generation);
    prevIssuedMs = eMs;
  }

  if (stmt.state === 'active') {
    if (typeof stmt.currentGeneration !== 'string' || !GEN_RE.test(stmt.currentGeneration)) {
      return { ok: false, error: 'Invalid currentGeneration' };
    }
    if (typeof stmt.currentManifestSha256 !== 'string' || !SHA256_RE.test(stmt.currentManifestSha256)) {
      return { ok: false, error: 'Invalid currentManifestSha256' };
    }
    if (stmt.epochChain.length === 0) {
      return { ok: false, error: 'Active AuthorityStatement requires nonempty epochChain' };
    }
    const tip = stmt.epochChain[stmt.epochChain.length - 1];
    if (tip.generation !== stmt.currentGeneration || tip.manifestSha256 !== stmt.currentManifestSha256) {
      return { ok: false, error: 'epochChain terminal entry must match currentGeneration and currentManifestSha256' };
    }
    if (parseUtcSec(tip.issued) > issuedMs) {
      return { ok: false, error: 'epochChain terminal issued exceeds AuthorityStatement.issued' };
    }
  } else {
    if (!isCleanText(stmt.suspensionReason, 500)) {
      return { ok: false, error: 'Invalid suspensionReason' };
    }
    if (stmt.epochChain.length === 0 && !stmt.epochChainComplete) {
      return { ok: false, error: 'Empty epochChain requires epochChainComplete=true' };
    }
    if (stmt.epochChain.length > 0 && parseUtcSec(stmt.epochChain[stmt.epochChain.length - 1].issued) > issuedMs) {
      return { ok: false, error: 'epochChain issued exceeds suspended AuthorityStatement.issued' };
    }
  }

  if (typeof stmt.signature !== 'string' || !SIG_B64URL_RE.test(stmt.signature)) {
    return { ok: false, error: 'Non-canonical Ed25519 signature encoding' };
  }
  const pubHex = pinnedRawHexKeys && Object.hasOwn(pinnedRawHexKeys, stmt.keyId) ? pinnedRawHexKeys[stmt.keyId] : null;
  if (typeof pubHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(pubHex)) {
    return { ok: false, error: `Unknown pinned keyId: ${stmt.keyId}` };
  }
  const pubBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) pubBytes[i] = parseInt(pubHex.slice(i * 2, i * 2 + 2), 16);

  let key;
  const copy = { ...stmt };
  delete copy.signature;
  const preimage = textEncoder.encode(AUTHORITY_PREFIX + canonicalizeJcs(copy));
  const sigBytes = base64UrlToBytes(stmt.signature);
  if (sigBytes.byteLength !== 64) {
    return { ok: false, error: 'Decoded Ed25519 signature must be 64 bytes' };
  }
  let valid;
  try {
    key = await globalThis.crypto.subtle.importKey('raw', pubBytes, { name: 'Ed25519' }, false, ['verify']);
    valid = await globalThis.crypto.subtle.verify({ name: 'Ed25519' }, key, sigBytes, preimage);
  } catch {
    return { ok: false, error: WEBCRYPTO_UNAVAILABLE };
  }
  if (!valid) return { ok: false, error: 'Web Crypto Ed25519 signature verification failed' };

  // Clock skew & freshness strictly AFTER Ed25519 signature is verified.
  if (nowMs < issuedMs - 5 * 60 * 1000) {
    return { ok: false, unknownTime: true, error: 'Backward clock skew > 5 minutes' };
  }
  if (nowMs >= validUntilMs) {
    return { ok: false, error: 'AuthorityStatement expired' };
  }
  return { ok: true, statement: stmt, issuedMs, validUntilMs };
}

export async function validateSnapshotWeb(manifestRaw, bundleRaw) {
  const actualBundleHash =
    typeof bundleRaw === 'string' || bundleRaw instanceof Uint8Array ? await sha256HexWeb(bundleRaw) : '';
  return validateSnapshotCore(manifestRaw, bundleRaw, actualBundleHash);
}
