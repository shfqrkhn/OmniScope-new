import crypto from 'node:crypto';
import { canonicalizeJcs } from '../../src/schema3/jcs.mjs';

// Mutable server-side forward-link annotations populated retroactively by api.weather.gov (P2-62).
const MUTABLE_NWS_FIELDS = new Set(['replacedAt', 'replacedBy']);

export function projectNwsImmutableFields(props) {
  if (!props || typeof props !== 'object') return null;
  const out = Object.create(null);
  for (const [k, v] of Object.entries(props)) {
    if (MUTABLE_NWS_FIELDS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

export function hashNwsIssuerRecord(props) {
  const immutable = projectNwsImmutableFields(props);
  return crypto.createHash('sha256').update(canonicalizeJcs(immutable), 'utf8').digest('hex');
}
