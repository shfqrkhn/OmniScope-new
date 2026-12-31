/**
 * P6 Authenticated Encrypted Export & Staged Restore (schema 1).
 * Uses standard Web Crypto API (PBKDF2-SHA-256 + AES-256-GCM) with zero
 * external dependencies; works identically in Node >= 26.15.1 and modern browsers.
 */
import { parseStrictJson } from '../schema3/jcs.mjs';

const FORMAT_ID = 'omniscope-backup-v1';
const MIN_ITERATIONS = 600_000;
const MAX_ITERATIONS = 2_000_000;
const MAX_ENVELOPE_BYTES = 262_144; // 256 KiB bound
const MAX_PLAINTEXT_BYTES = 131_072; // 128 KiB bound
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const UTC_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SPEC_ID = 'OS-1.0-rc8';

// Round-trip check: the regex alone accepts impossible dates (2030-99-99...).
function isUtcSec(value) {
  if (typeof value !== 'string' || !UTC_ISO_RE.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === value;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function buildAad(format, schema, spec) {
  return textEncoder.encode(`${format}|schema:${schema}|spec:${spec}`);
}

async function deriveAesKey(passphrase, saltBytes, iterations) {
  if (typeof passphrase !== 'string' || passphrase.length < 8 || passphrase.length > 512) {
    throw new Error('Passphrase must be 8..512 characters');
  }
  const subtle = globalThis.crypto.subtle;
  const keyMat = await subtle.importKey('raw', textEncoder.encode(passphrase), { name: 'PBKDF2' }, false, [
    'deriveKey',
  ]);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// RegExp.test converts its argument to text, so check the type first.
const isId = (v) => typeof v === 'string' && ID_RE.test(v);

function validatePrivateExportPayload(payload, opts = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Export payload must be an object' };
  }
  const allowedTop = new Set(['schema', 'spec', 'exported', 'preferences', 'practice']);
  for (const k of Object.keys(payload)) {
    if (!allowedTop.has(k)) return { ok: false, error: `Unexpected payload field: ${k}` };
  }
  if (payload.schema !== 1) return { ok: false, error: 'Private export schema must be 1' };
  if (payload.spec !== SPEC_ID) {
    return { ok: false, error: 'Invalid export spec (pinned to OS-1.0-rc8)' };
  }
  if (!isUtcSec(payload.exported)) {
    return { ok: false, error: 'Invalid export timestamp' };
  }

  const prefs = payload.preferences;
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs) || prefs.schema !== 1) {
    return { ok: false, error: 'Invalid LocalPreferences' };
  }
  const allowedPrefs = new Set(['schema', 'savedAreaId', 'adaptation', 'paused', 'lessonId', 'skips']);
  for (const k of Object.keys(prefs)) {
    if (!allowedPrefs.has(k)) return { ok: false, error: `Unexpected LocalPreferences field: ${k}` };
  }
  if (typeof prefs.adaptation !== 'boolean' || typeof prefs.paused !== 'boolean') {
    return { ok: false, error: 'Invalid preference flags' };
  }
  if (!Number.isInteger(prefs.skips) || prefs.skips < 0 || prefs.skips > 2) {
    return { ok: false, error: 'Invalid skips count (0..2)' };
  }
  if (prefs.savedAreaId !== undefined && !isId(prefs.savedAreaId)) {
    return { ok: false, error: 'Invalid savedAreaId' };
  }
  if (prefs.lessonId !== undefined && !isId(prefs.lessonId)) {
    return { ok: false, error: 'Invalid lessonId' };
  }

  if (!Array.isArray(payload.practice) || payload.practice.length > 500) {
    return { ok: false, error: 'Invalid practice array' };
  }
  const seenLessons = new Set();
  for (const row of payload.practice) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, error: 'Invalid Practice row' };
    const ks = Object.keys(row);
    if (ks.length !== 3 || !ks.includes('lessonId') || !ks.includes('last') || !ks.includes('rating')) {
      return { ok: false, error: 'Practice row keys invalid' };
    }
    if (!isId(row.lessonId) || seenLessons.has(row.lessonId)) {
      return { ok: false, error: 'Invalid or duplicate Practice.lessonId' };
    }
    if (!isUtcSec(row.last)) return { ok: false, error: 'Invalid Practice.last timestamp' };
    if (row.rating !== 'repeat' && row.rating !== 'ready') return { ok: false, error: 'Invalid Practice.rating' };
    seenLessons.add(row.lessonId);
  }

  // Handle unknown savedAreaId or lessonId gracefully with notice per MPES §6.
  const notices = [];
  const normalizedPrefs = { ...prefs };
  if (
    opts.validAreaIds &&
    normalizedPrefs.savedAreaId !== undefined &&
    !opts.validAreaIds.has(normalizedPrefs.savedAreaId)
  ) {
    notices.push(`Unknown saved area "${normalizedPrefs.savedAreaId}" was unset during restore.`);
    delete normalizedPrefs.savedAreaId;
  }
  if (
    opts.validLessonIds &&
    normalizedPrefs.lessonId !== undefined &&
    !opts.validLessonIds.has(normalizedPrefs.lessonId)
  ) {
    notices.push(`Unknown lesson "${normalizedPrefs.lessonId}" was unset during restore.`);
    delete normalizedPrefs.lessonId;
  }

  return {
    ok: true,
    notices,
    payload: {
      schema: 1,
      spec: payload.spec,
      exported: payload.exported,
      preferences: normalizedPrefs,
      practice: payload.practice.map((r) => ({ ...r })),
    },
  };
}

export async function encryptPrivateExport(payload, passphrase, opts = {}) {
  const checked = validatePrivateExportPayload(payload);
  if (!checked.ok) throw new Error(checked.error);

  const plaintext = textEncoder.encode(JSON.stringify(checked.payload));
  if (plaintext.byteLength > MAX_PLAINTEXT_BYTES) {
    throw new Error('Private export payload exceeds size bound');
  }

  const iterations = opts.iterations ?? MIN_ITERATIONS;
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error(`PBKDF2 iterations must be in ${MIN_ITERATIONS}..${MAX_ITERATIONS}`);
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, iterations);
  const aad = buildAad(FORMAT_ID, 1, checked.payload.spec);
  const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    key,
    plaintext,
  );

  return JSON.stringify({
    format: FORMAT_ID,
    schema: 1,
    spec: checked.payload.spec,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: bytesToBase64Url(salt),
    },
    cipher: {
      name: 'AES-256-GCM',
      iv: bytesToBase64Url(iv),
    },
    ciphertext: bytesToBase64Url(new Uint8Array(ciphertextBuf)),
  });
}

export async function stageEncryptedRestore(envelopeJson, passphrase, opts = {}) {
  const parsed = parseStrictJson(envelopeJson, MAX_ENVELOPE_BYTES);
  if (!parsed.ok) return { ok: false, error: `Envelope parse failed: ${parsed.error}` };
  const env = parsed.value;
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    return { ok: false, error: 'Backup envelope must be a JSON object' };
  }
  const allowedEnv = new Set(['format', 'schema', 'spec', 'kdf', 'cipher', 'ciphertext']);
  for (const k of Object.keys(env)) {
    if (!allowedEnv.has(k)) return { ok: false, error: `Unexpected envelope field: ${k}` };
  }
  if (env.format !== FORMAT_ID || env.schema !== 1 || env.spec !== SPEC_ID) {
    return { ok: false, error: 'Incompatible backup format, schema version, or spec' };
  }
  if (
    !env.kdf ||
    typeof env.kdf !== 'object' ||
    Array.isArray(env.kdf) ||
    env.kdf.name !== 'PBKDF2' ||
    env.kdf.hash !== 'SHA-256'
  ) {
    return { ok: false, error: 'Unsupported KDF' };
  }
  if (Object.keys(env.kdf).sort().join(',') !== 'hash,iterations,name,salt') {
    return { ok: false, error: 'KDF keys invalid' };
  }
  if (
    !Number.isInteger(env.kdf.iterations) ||
    env.kdf.iterations < MIN_ITERATIONS ||
    env.kdf.iterations > MAX_ITERATIONS
  ) {
    return { ok: false, error: 'KDF iterations outside safe resource bounds' };
  }
  if (!env.cipher || typeof env.cipher !== 'object' || Array.isArray(env.cipher) || env.cipher.name !== 'AES-256-GCM') {
    return { ok: false, error: 'Unsupported cipher' };
  }
  if (Object.keys(env.cipher).sort().join(',') !== 'iv,name') {
    return { ok: false, error: 'cipher keys invalid' };
  }

  const salt = base64UrlToBytes(env.kdf.salt);
  const iv = base64UrlToBytes(env.cipher.iv);
  const ct = base64UrlToBytes(env.ciphertext);
  if (!salt || salt.byteLength !== 16 || !iv || iv.byteLength !== 12 || !ct || ct.byteLength < 17) {
    return { ok: false, error: 'Malformed salt, IV, or ciphertext' };
  }

  let plainBuf;
  try {
    const key = await deriveAesKey(passphrase, salt, env.kdf.iterations);
    const aad = buildAad(env.format, env.schema, env.spec);
    plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      ct,
    );
  } catch {
    return { ok: false, error: 'Decryption failed (wrong passphrase or altered backup)' };
  }

  let plainText;
  try {
    plainText = textDecoder.decode(new Uint8Array(plainBuf));
  } catch {
    return { ok: false, error: 'Decrypted payload is not valid UTF-8' };
  }

  const innerParsed = parseStrictJson(plainText, MAX_PLAINTEXT_BYTES);
  if (!innerParsed.ok) return { ok: false, error: `Decrypted JSON invalid: ${innerParsed.error}` };
  const validated = validatePrivateExportPayload(innerParsed.value, opts);
  if (!validated.ok) return { ok: false, error: validated.error };
  if (validated.payload.spec !== env.spec) {
    return { ok: false, error: 'Inner spec does not match authenticated header spec' };
  }

  return {
    ok: true,
    staged: true,
    notices: validated.notices,
    payload: validated.payload,
    preview: {
      exported: validated.payload.exported,
      practiceCount: validated.payload.practice.length,
      savedAreaId: validated.payload.preferences.savedAreaId ?? null,
      adaptation: validated.payload.preferences.adaptation,
    },
  };
}

export function commitStagedRestore(store, staged) {
  if (!staged || staged.ok !== true || staged.staged !== true || !staged.payload) {
    return { ok: false, error: 'Invalid staged restore object' };
  }
  return store.replaceAtomic({
    preferences: staged.payload.preferences,
    practice: staged.payload.practice,
  });
}
