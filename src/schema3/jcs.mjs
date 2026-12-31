/**
 * RFC 8785 (JCS) canonical JSON serializer and strict unique-key UTF-8 JSON parser.
 * Zero external dependencies.
 */

export function canonicalizeJcs(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('JCS forbids non-finite numbers');
    }
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJcs(item)).join(',')}]`;
  }
  if (t === 'object') {
    // RFC 8785 §3.2.3: sort property names by UTF-16 code units (standard JS < / > on strings).
    const keys = Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJcs(value[k])}`).join(',')}}`;
  }
  throw new TypeError(`Unsupported JCS type: ${t}`);
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Strictly parse UTF-8 JSON enforcing a byte cap BEFORE parsing and rejecting
 * duplicate object keys at any nesting depth.
 * Browser-safe (zero Node-only Buffer dependency).
 */
export function parseStrictJson(raw, maxBytes) {
  let str;
  if (typeof raw === 'string') {
    if (utf8Encoder.encode(raw).byteLength > maxBytes) {
      return { ok: false, error: 'JSON exceeds byte cap' };
    }
    str = raw;
  } else if (raw instanceof Uint8Array) {
    if (raw.byteLength > maxBytes) {
      return { ok: false, error: 'JSON exceeds byte cap' };
    }
    try {
      str = utf8Decoder.decode(raw);
    } catch {
      return { ok: false, error: 'Invalid UTF-8 bytes' };
    }
  } else {
    return { ok: false, error: 'Expected string or Uint8Array' };
  }

  let i = 0;
  const n = str.length;

  function skipWs() {
    while (i < n) {
      const c = str.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
      else break;
    }
  }

  function parseString() {
    const start = i;
    if (str.charCodeAt(i) !== 0x22) throw new SyntaxError('Expected string');
    i++;
    while (i < n) {
      const c = str.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return JSON.parse(str.slice(start, i));
      }
      if (c === 0x5c) {
        i++;
        if (i >= n) throw new SyntaxError('Unterminated escape');
        const esc = str.charCodeAt(i);
        if (esc === 0x75) {
          i += 5;
          if (i > n) throw new SyntaxError('Truncated unicode escape');
        } else {
          i++;
        }
      } else if (c < 0x20) {
        throw new SyntaxError('Unescaped control character in JSON string');
      } else {
        i++;
      }
    }
    throw new SyntaxError('Unterminated string');
  }

  function parseNumber() {
    const start = i;
    if (str.charCodeAt(i) === 0x2d) i++;
    if (i >= n) throw new SyntaxError('Invalid number');
    if (str.charCodeAt(i) === 0x30) {
      i++;
    } else if (str.charCodeAt(i) >= 0x31 && str.charCodeAt(i) <= 0x39) {
      while (i < n && str.charCodeAt(i) >= 0x30 && str.charCodeAt(i) <= 0x39) i++;
    } else {
      throw new SyntaxError('Invalid number');
    }
    if (i < n && str.charCodeAt(i) === 0x2e) {
      i++;
      if (i >= n || str.charCodeAt(i) < 0x30 || str.charCodeAt(i) > 0x39) {
        throw new SyntaxError('Invalid fraction');
      }
      while (i < n && str.charCodeAt(i) >= 0x30 && str.charCodeAt(i) <= 0x39) i++;
    }
    if (i < n && (str.charCodeAt(i) === 0x65 || str.charCodeAt(i) === 0x45)) {
      i++;
      if (i < n && (str.charCodeAt(i) === 0x2b || str.charCodeAt(i) === 0x2d)) i++;
      if (i >= n || str.charCodeAt(i) < 0x30 || str.charCodeAt(i) > 0x39) {
        throw new SyntaxError('Invalid exponent');
      }
      while (i < n && str.charCodeAt(i) >= 0x30 && str.charCodeAt(i) <= 0x39) i++;
    }
    const num = Number(str.slice(start, i));
    if (!Number.isFinite(num)) throw new SyntaxError('Non-finite number');
    return num;
  }

  function parseValue(depth) {
    if (depth > 64) throw new SyntaxError('JSON nesting too deep');
    skipWs();
    if (i >= n) throw new SyntaxError('Unexpected end of JSON');
    const c = str.charCodeAt(i);
    if (c === 0x7b) {
      i++;
      const obj = Object.create(null);
      skipWs();
      if (i < n && str.charCodeAt(i) === 0x7d) {
        i++;
        return { ...obj };
      }
      const seen = new Set();
      while (true) {
        skipWs();
        const key = parseString();
        if (seen.has(key)) throw new SyntaxError(`Duplicate JSON key: ${key}`);
        seen.add(key);
        skipWs();
        if (i >= n || str.charCodeAt(i) !== 0x3a) throw new SyntaxError('Expected colon');
        i++;
        const val = parseValue(depth + 1);
        obj[key] = val;
        skipWs();
        if (i >= n) throw new SyntaxError('Unterminated object');
        const sep = str.charCodeAt(i);
        if (sep === 0x7d) {
          i++;
          return { ...obj };
        }
        if (sep !== 0x2c) throw new SyntaxError('Expected comma or }');
        i++;
      }
    }
    if (c === 0x5b) {
      i++;
      const arr = [];
      skipWs();
      if (i < n && str.charCodeAt(i) === 0x5d) {
        i++;
        return arr;
      }
      while (true) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (i >= n) throw new SyntaxError('Unterminated array');
        const sep = str.charCodeAt(i);
        if (sep === 0x5d) {
          i++;
          return arr;
        }
        if (sep !== 0x2c) throw new SyntaxError('Expected comma or ]');
        i++;
      }
    }
    if (c === 0x22) return parseString();
    if (c === 0x74 && str.startsWith('true', i)) {
      i += 4;
      return true;
    }
    if (c === 0x66 && str.startsWith('false', i)) {
      i += 5;
      return false;
    }
    if (c === 0x6e && str.startsWith('null', i)) {
      i += 4;
      return null;
    }
    return parseNumber();
  }

  try {
    const value = parseValue(0);
    skipWs();
    if (i !== n) return { ok: false, error: 'Trailing characters after JSON value' };
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
