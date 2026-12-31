const INVALID = Object.freeze({ error: 'INVALID' });

const MAX_LENGTH = 100000;
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_SHAPE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Packet-defined codec operations (P11). */
export const TEXT_CODEC_OPS = Object.freeze(['base64-encode', 'base64-decode', 'hex-encode', 'hex-decode', 'rot13']);

/**
 * @param {Uint8Array} bytes raw bytes
 * @returns {string} standard-alphabet base64 with padding
 */
function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b0 = bytes[i];
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    out += has1 ? B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += has2 ? B64_ALPHABET[b2 & 63] : '=';
  }
  return out;
}

/**
 * @param {string} text shape-validated base64
 * @returns {Uint8Array} decoded bytes
 */
function base64ToBytes(text) {
  /** @type {number[]} */
  const bytes = [];
  for (let i = 0; i < text.length; i += 4) {
    const v0 = B64_ALPHABET.indexOf(text[i]);
    const v1 = B64_ALPHABET.indexOf(text[i + 1]);
    const v2 = text[i + 2] === '=' ? 0 : B64_ALPHABET.indexOf(text[i + 2]);
    const v3 = text[i + 3] === '=' ? 0 : B64_ALPHABET.indexOf(text[i + 3]);
    bytes.push(((v0 << 2) | (v1 >> 4)) & 0xff);
    if (text[i + 2] !== '=') bytes.push((((v1 & 15) << 4) | (v2 >> 2)) & 0xff);
    if (text[i + 3] !== '=') bytes.push((((v2 & 3) << 6) | v3) & 0xff);
  }
  return new Uint8Array(bytes);
}

/**
 * @param {Uint8Array} bytes raw bytes
 * @returns {string | null} decoded text, or null when not valid UTF-8
 */
function decodeUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Transform caller-supplied text with one operation. Encode
 * operations take any non-empty string up to 100000 chars
 * (whitespace is data) and encode its UTF-8 bytes. Decode
 * operations trim outer whitespace, then require canonical
 * base64 (shape plus re-encode equality) or even-length hex,
 * with fatal UTF-8 decoding. ROT13 rotates ASCII letters only.
 *
 * @param {string} text caller-supplied text
 * @param {string} op one of TEXT_CODEC_OPS
 * @returns {{text: string} | {error: 'INVALID'}}
 */
export function codecTransform(text, op) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_LENGTH) return INVALID;
  switch (op) {
    case 'base64-encode':
      return { text: bytesToBase64(new TextEncoder().encode(text)) };
    case 'base64-decode': {
      const trimmed = text.trim();
      if (trimmed.length === 0 || !B64_SHAPE.test(trimmed)) return INVALID;
      const bytes = base64ToBytes(trimmed);
      if (bytesToBase64(bytes) !== trimmed) return INVALID;
      const decoded = decodeUtf8(bytes);
      return decoded === null ? INVALID : { text: decoded };
    }
    case 'hex-encode':
      return {
        text: [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, '0')).join(''),
      };
    case 'hex-decode': {
      const trimmed = text.trim();
      if (trimmed.length === 0 || trimmed.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(trimmed)) return INVALID;
      const bytes = new Uint8Array(trimmed.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
      const decoded = decodeUtf8(bytes);
      return decoded === null ? INVALID : { text: decoded };
    }
    case 'rot13':
      return {
        text: text.replace(/[a-zA-Z]/g, (c) => {
          const code = c.charCodeAt(0);
          const base = code <= 90 ? 65 : 97;
          return String.fromCharCode(base + ((code - base + 13) % 26));
        }),
      };
    default:
      return INVALID;
  }
}
