/**
 * Browser-portable Web Crypto API verifier for OmniScope Schema 3 envelopes.
 * Runs identically in modern browsers and Node >= 26.15.1 with zero dependencies.
 */
import { canonicalizeJcs, parseStrictJson } from './jcs.mjs';

const AUTHORITY_PREFIX = 'OmniScope-Authority-v3\n';
const SIG_B64URL_RE = /^[A-Za-z0-9_-]{85}[AQgw]$/;
const textEncoder = new TextEncoder();

function base64UrlToBytes(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256HexWeb(textOrBytes) {
  const data = typeof textOrBytes === 'string' ? textEncoder.encode(textOrBytes) : textOrBytes;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyAuthorityWebCrypto(rawJson, pinnedRawHexKeys, nowIso) {
  const parsed = parseStrictJson(rawJson, 64000);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const stmt = parsed.value;
  if (!stmt || typeof stmt !== 'object' || stmt.schema !== 3) {
    return { ok: false, error: 'Invalid AuthorityStatement schema' };
  }
  if (typeof stmt.signature !== 'string' || !SIG_B64URL_RE.test(stmt.signature)) {
    return { ok: false, error: 'Non-canonical Ed25519 signature encoding' };
  }
  const pubHex = pinnedRawHexKeys && pinnedRawHexKeys[stmt.keyId];
  if (typeof pubHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(pubHex)) {
    return { ok: false, error: `Unknown pinned keyId: ${stmt.keyId}` };
  }
  const pubBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) pubBytes[i] = parseInt(pubHex.slice(i * 2, i * 2 + 2), 16);

  const key = await globalThis.crypto.subtle.importKey('raw', pubBytes, { name: 'Ed25519' }, false, ['verify']);
  const copy = { ...stmt };
  delete copy.signature;
  const preimage = textEncoder.encode(AUTHORITY_PREFIX + canonicalizeJcs(copy));
  const sigBytes = base64UrlToBytes(stmt.signature);
  const valid = await globalThis.crypto.subtle.verify({ name: 'Ed25519' }, key, sigBytes, preimage);
  if (!valid) return { ok: false, error: 'Web Crypto Ed25519 signature verification failed' };

  const issuedMs = Date.parse(stmt.issued);
  const validUntilMs = Date.parse(stmt.validUntil);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(validUntilMs) || !Number.isFinite(nowMs)) {
    return { ok: false, error: 'Invalid timestamps' };
  }
  if (validUntilMs <= issuedMs || validUntilMs - issuedMs > 48 * 3600 * 1000) {
    return { ok: false, error: 'AuthorityStatement validUntil outside 48h cap' };
  }
  if (nowMs < issuedMs - 5 * 60 * 1000) {
    return { ok: false, unknownTime: true, error: 'Backward clock skew > 5 minutes' };
  }
  if (nowMs >= validUntilMs) {
    return { ok: false, error: 'AuthorityStatement expired' };
  }
  return { ok: true, statement: stmt };
}
