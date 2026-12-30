import crypto from 'node:crypto';
import { canonicalizeJcs, parseStrictJson } from './jcs.mjs';

export const AUTHORITY_PREFIX = 'OmniScope-Authority-v3\n';
export const MAX_AUTHORITY_BYTES = 64000;
const MAX_VALIDITY_MS = 48 * 3600 * 1000;
const MAX_EPOCH_CHAIN = 256;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const GEN_RE = /^[0-9a-f]{32}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
// Canonical unpadded RFC 4648 §5 & §3.5 base64url for 64 bytes (4 trailing zero bits -> [AQgw]).
const SIG_B64URL_RE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const ALLOWED_ACTIVE_KEYS = new Set([
  'schema', 'spec', 'keyId', 'epoch', 'state', 'issued', 'validUntil',
  'currentGeneration', 'currentManifestSha256', 'epochChainComplete', 'epochChain', 'signature',
]);
const ALLOWED_SUSPENDED_KEYS = new Set([
  'schema', 'spec', 'keyId', 'epoch', 'state', 'issued', 'validUntil',
  'epochChainComplete', 'epochChain', 'suspensionReason', 'signature',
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

export function generateAuthorityKeyPair(keyId) {
  if (!ID_RE.test(keyId)) throw new Error('Invalid keyId');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyRaw = Buffer.from(spki.subarray(spki.length - 32));
  return { keyId, publicKey, privateKey, publicKeyRaw };
}

export function signingPreimage(statementWithoutSig) {
  const copy = { ...statementWithoutSig };
  delete copy.signature;
  return Buffer.from(AUTHORITY_PREFIX + canonicalizeJcs(copy), 'utf8');
}

export function signAuthorityStatement(statement, privateKey) {
  const copy = { ...statement };
  delete copy.signature;
  const preimage = signingPreimage(copy);
  const sigBytes = crypto.sign(null, preimage, privateKey);
  const signature = sigBytes.toString('base64url');
  return { ...copy, signature };
}

function rawPublicKeyToKeyObject(rawKey) {
  if (rawKey instanceof crypto.KeyObject) {
    return rawKey.type === 'public' && rawKey.asymmetricKeyType === 'ed25519' ? rawKey : null;
  }
  let buf;
  try {
    buf = Buffer.isBuffer(rawKey) ? rawKey : Buffer.from(rawKey);
  } catch {
    return null;
  }
  if (buf.length !== 32) return null;
  return crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, buf]),
    format: 'der',
    type: 'spki',
  });
}

export function verifyAuthorityStatement(rawJson, pinnedKeys, nowIso, opts = {}) {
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
    return { ok: false, error: 'AuthorityStatement validUntil must be strictly after issued and <= 48h' };
  }

  if (typeof stmt.epochChainComplete !== 'boolean') {
    return { ok: false, error: 'epochChainComplete must be boolean' };
  }
  if (!Array.isArray(stmt.epochChain) || stmt.epochChain.length > MAX_EPOCH_CHAIN) {
    return { ok: false, error: 'epochChain must be an array of 0..256 entries' };
  }
  // Fullness invariant (RC7 H1): epochChainComplete === false is valid ONLY when length === 256.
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
    return { ok: false, error: 'Signature must be canonical unpadded 86-char base64url' };
  }
  const pinnedRaw = pinnedKeys && Object.prototype.hasOwnProperty.call(pinnedKeys, stmt.keyId)
    ? pinnedKeys[stmt.keyId]
    : null;
  if (!pinnedRaw) {
    return { ok: false, error: `Unknown AuthorityStatement keyId: ${stmt.keyId}` };
  }
  const pubKeyObj = rawPublicKeyToKeyObject(pinnedRaw);
  if (!pubKeyObj) {
    return { ok: false, error: 'Invalid pinned Ed25519 public key' };
  }

  const sigBuf = Buffer.from(stmt.signature, 'base64url');
  if (sigBuf.length !== 64) {
    return { ok: false, error: 'Decoded Ed25519 signature must be 64 bytes' };
  }
  const preimage = signingPreimage(stmt);
  const validSig = crypto.verify(null, preimage, pubKeyObj, sigBuf);
  if (!validSig) {
    return { ok: false, error: 'Ed25519 signature verification failed' };
  }

  // Verify clock skew and freshness ONLY after Ed25519 signature is authenticated.
  if (nowMs < issuedMs - 5 * 60 * 1000) {
    return { ok: false, unknownTime: true, error: 'Device clock precedes AuthorityStatement.issued by >5 minutes' };
  }
  if (nowMs >= validUntilMs) {
    return { ok: false, error: 'AuthorityStatement expired (now >= validUntil)' };
  }

  return { ok: true, statement: stmt, issuedMs, validUntilMs };
}
