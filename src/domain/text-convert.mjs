const INVALID = Object.freeze({ error: 'INVALID' });

const MAX_TEXT_LENGTH = 100000;

/** Packet-defined text-conversion operations (P8). */
export const TEXT_CONVERT_OPS = Object.freeze([
  'upper',
  'lower',
  'title',
  'slug',
  'collapse-whitespace',
  'dedupe-lines',
]);

/**
 * Convert caller-supplied text with one deterministic operation.
 * `title` uppercases each whitespace-delimited token's first
 * character and lowercases the rest, preserving separators.
 * `slug` folds accents (NFKD + combining-mark strip), lowercases,
 * maps non-alphanumeric runs to one `-`, and trims `-`.
 * `dedupe-lines` keeps the first occurrence of each exact line
 * across LF/CRLF/CR separators, joined with LF.
 *
 * @param {string} text caller-supplied text, 1..100000 chars, non-blank
 * @param {string} op one of TEXT_CONVERT_OPS
 * @returns {{text: string} | {error: 'INVALID'}}
 */
export function convertText(text, op) {
  if (typeof text !== 'string' || text.length > MAX_TEXT_LENGTH || text.trim().length === 0) return INVALID;
  switch (op) {
    case 'upper':
      return { text: text.toUpperCase() };
    case 'lower':
      return { text: text.toLowerCase() };
    case 'title':
      return {
        text: text.replace(/\S+/g, (token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase()),
      };
    case 'slug': {
      const slug = text
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      return slug.length > 0 ? { text: slug } : INVALID;
    }
    case 'collapse-whitespace':
      return { text: text.trim().replace(/\s+/g, ' ') };
    case 'dedupe-lines': {
      const seen = new Set();
      const kept = [];
      for (const line of text.split(/\r\n|\r|\n/)) {
        if (seen.has(line)) continue;
        seen.add(line);
        kept.push(line);
      }
      return { text: kept.join('\n') };
    }
    default:
      return INVALID;
  }
}
