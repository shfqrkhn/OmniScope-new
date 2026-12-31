import { canonicalizeJcs } from '../schema3/jcs.mjs';

export function buildPrivateWorkspaceHeaders() {
  return {
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'none'",
      "font-src 'none'",
      "media-src 'none'",
      "connect-src 'none'",
      "object-src 'none'",
      "child-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "require-trusted-types-for 'script'",
      "trusted-types 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), interest-cohort=()',
  };
}

const FORBIDDEN_PATTERNS = [
  { name: 'external_url_attr', re: /\b(?:href|src|action|poster|data)\s*=\s*["']?\s*(?:https?:|\/\/)/i },
  { name: 'anchor_tag', re: /<a\b/i },
  { name: 'form_tag', re: /<form\b/i },
  { name: 'iframe_tag', re: /<iframe\b/i },
  { name: 'object_or_embed', re: /<(?:object|embed)\b/i },
  {
    name: 'prefetch_or_preload',
    re: /<link\b[^>]*\brel\s*=\s*["']?[^"'>]*(?:prefetch|preload|preconnect|dns-prefetch)/i,
  },
  { name: 'meta_refresh', re: /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i },
];

export function auditPrivateDocumentHtml(html) {
  if (typeof html !== 'string' || html.length === 0) {
    return { ok: false, violations: ['empty_html'] };
  }
  const violations = [];
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(html)) violations.push(rule.name);
  }
  return { ok: violations.length === 0, violations };
}

function normalizeRequest(req) {
  /** @type {Record<string, string>} */
  const headers = Object.create(null);
  for (const [k, v] of Object.entries(req.headers || {})) {
    headers[k.toLowerCase()] = String(v);
  }
  return {
    method: String(req.method || 'GET').toUpperCase(),
    path: String(req.path || ''),
    headers,
    body: req.body ?? null,
  };
}

export function compareOutboundTraffic(profileATraffic, profileBTraffic) {
  if (!Array.isArray(profileATraffic) || !Array.isArray(profileBTraffic)) {
    return { ok: false, error: 'Traffic traces must be arrays' };
  }
  const normA = profileATraffic.map((r) => normalizeRequest(r));
  const normB = profileBTraffic.map((r) => normalizeRequest(r));

  for (const [label, trace] of /** @type {const} */ ([
    ['A', normA],
    ['B', normB],
  ])) {
    for (const req of trace) {
      if (req.path.includes('?')) {
        return { ok: false, error: `Profile ${label} issued query-string request: ${req.path}` };
      }
      if ('range' in req.headers) {
        return { ok: false, error: `Profile ${label} issued forbidden HTTP Range request` };
      }
      if ('referer' in req.headers || 'cookie' in req.headers || 'authorization' in req.headers) {
        const names = Object.keys(req.headers).join(', ');
        return { ok: false, error: `Profile ${label} leaked forbidden header (${names}) on ${req.path}` };
      }
    }
  }

  if (canonicalizeJcs(normA) !== canonicalizeJcs(normB)) {
    return { ok: false, error: 'Outbound traffic diverged between profiles' };
  }
  return { ok: true };
}
