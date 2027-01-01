/**
 * Local dual-origin loopback server for OmniScope OS-1.0-rc8.
 * Supports:
 *   - Default dev mode: serves src/public and src/private directly.
 *   - --live mode: serves src/ shells with .live/ signed snapshots.
 *   - --dist (distMode: true): serves the actual built dist/public-site and dist/private-site
 *     directories AND applies their actual generated `_headers` edge header files verbatim!
 */
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrivateWorkspaceHeaders } from '../src/privacy/isolation-policy.mjs';
import { inlineIcons } from './icons.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const GEN_FILE_RE = /^\/public\/(?:manifests|bundles)\/[0-9a-f]{32}\.json$/;

const DEFAULT_PUBLIC_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "require-trusted-types-for 'script'",
  'trusted-types default',
  "img-src 'none'",
  "font-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function parseNetlifyHeadersFile(filePath) {
  const rules = [];
  if (!existsSync(filePath)) return rules;
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: line.trim(), headers: {} };
      rules.push(current);
    } else if (current) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        current.headers[k] = v;
      }
    }
  }
  return rules;
}

function matchHeaders(rules, pathname) {
  const out = {};
  for (const rule of rules) {
    if (rule.pattern === '/*' || rule.pattern === pathname) {
      Object.assign(out, rule.headers);
    }
  }
  return out;
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

export function createAlphaServers({
  rootDir = resolve(fileURLToPath(new URL('..', import.meta.url))),
  dataRoot = null,
  distMode = false,
  host = '127.0.0.1',
  publicPort = 4810,
  privatePort = 4811,
} = {}) {
  const effectiveDataRoot = dataRoot || resolve(rootDir, 'src/public');
  const pubDistRoot = resolve(rootDir, 'dist/public-site');
  const privDistRoot = resolve(rootDir, 'dist/private-site');
  const pubHeaderRules = distMode ? parseNetlifyHeadersFile(resolve(pubDistRoot, '_headers')) : [];
  const privHeaderRules = distMode ? parseNetlifyHeadersFile(resolve(privDistRoot, '_headers')) : [];

  const publicTraffic = [];
  const privateTraffic = [];

  const publicStaticMap = new Map([
    ['/', resolve(rootDir, 'src/public/index.html')],
    ['/index.html', resolve(rootDir, 'src/public/index.html')],
    ['/styles.css', resolve(rootDir, 'src/public/styles.css')],
    ['/app.mjs', resolve(rootDir, 'src/public/app.mjs')],
    ['/sw.js', resolve(rootDir, 'src/public/sw.js')],
    ['/globe/globe.mjs', resolve(rootDir, 'src/public/globe/globe.mjs')],
    ['/globe/countries.json', resolve(rootDir, 'src/public/globe/countries.json')],
    ['/globe/labels.json', resolve(rootDir, 'src/public/globe/labels.json')],
    ['/globe/areas.json', resolve(rootDir, 'src/public/globe/areas.json')],
    ['/globe/cities.json', resolve(rootDir, 'src/public/globe/cities.json')],
    ['/globe/provinces.json', resolve(rootDir, 'src/public/globe/provinces.json')],
    ['/vendor/maplibre-gl.mjs', resolve(rootDir, 'node_modules/maplibre-gl/dist/maplibre-gl.mjs')],
    ['/vendor/maplibre-gl-worker.mjs', resolve(rootDir, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs')],
    ['/vendor/maplibre-gl.css', resolve(rootDir, 'node_modules/maplibre-gl/dist/maplibre-gl.css')],
    ['/pinned-key.mjs', resolve(effectiveDataRoot, 'pinned-key.mjs')],
    ['/manifest.webmanifest', resolve(rootDir, 'src/public/manifest.webmanifest')],
    ['/domain/selection.mjs', resolve(rootDir, 'src/domain/selection.mjs')],
    ['/schema3/jcs.mjs', resolve(rootDir, 'src/schema3/jcs.mjs')],
    ['/schema3/validate-core.mjs', resolve(rootDir, 'src/schema3/validate-core.mjs')],
    ['/schema3/web-verify.mjs', resolve(rootDir, 'src/schema3/web-verify.mjs')],
    ['/client/sync-core.mjs', resolve(rootDir, 'src/client/sync-core.mjs')],
    ['/client/web-sync.mjs', resolve(rootDir, 'src/client/web-sync.mjs')],
    ['/public/authority.json', resolve(effectiveDataRoot, 'public/authority.json')],
    ['/public/current.json', resolve(effectiveDataRoot, 'public/current.json')],
  ]);

  const privateStaticMap = new Map([
    ['/', resolve(rootDir, 'src/private/index.html')],
    ['/index.html', resolve(rootDir, 'src/private/index.html')],
    ['/styles.css', resolve(rootDir, 'src/private/styles.css')],
    ['/app.mjs', resolve(rootDir, 'src/private/app.mjs')],
    ['/runtime-lockdown.mjs', resolve(rootDir, 'src/private/runtime-lockdown.mjs')],
    ['/lib/practice.mjs', resolve(rootDir, 'src/private/practice.mjs')],
    ['/lib/practice-strings.mjs', resolve(rootDir, 'src/private/practice-strings.mjs')],
    ['/lib/sle-practice.mjs', resolve(rootDir, 'src/private/sle-practice.mjs')],
    ['/lib/lessons.mjs', resolve(rootDir, 'src/private/lessons.mjs')],
    ['/lib/crypto-backup.mjs', resolve(rootDir, 'src/private/crypto-backup.mjs')],
    ['/lib/storage.mjs', resolve(rootDir, 'src/client/storage.mjs')],
    ['/domain/selection.mjs', resolve(rootDir, 'src/domain/selection.mjs')],
    ['/domain/decision-rank.mjs', resolve(rootDir, 'src/domain/decision-rank.mjs')],
    ['/domain/exam-quiz.mjs', resolve(rootDir, 'src/domain/exam-quiz.mjs')],
    ['/domain/concept-checks.mjs', resolve(rootDir, 'src/domain/concept-checks.mjs')],
    ['/domain/review-schedule.mjs', resolve(rootDir, 'src/domain/review-schedule.mjs')],
    ['/domain/read-aloud.mjs', resolve(rootDir, 'src/domain/read-aloud.mjs')],
    ['/domain/text-convert.mjs', resolve(rootDir, 'src/domain/text-convert.mjs')],
    ['/domain/chart-series.mjs', resolve(rootDir, 'src/domain/chart-series.mjs')],
    ['/domain/unit-convert.mjs', resolve(rootDir, 'src/domain/unit-convert.mjs')],
    ['/domain/text-codec.mjs', resolve(rootDir, 'src/domain/text-codec.mjs')],
    ['/domain/ear-drills.mjs', resolve(rootDir, 'src/domain/ear-drills.mjs')],
    ['/domain/tournament.mjs', resolve(rootDir, 'src/domain/tournament.mjs')],
    ['/domain/lights-out.mjs', resolve(rootDir, 'src/domain/lights-out.mjs')],
    ['/domain/drawing.mjs', resolve(rootDir, 'src/domain/drawing.mjs')],
    ['/domain/code-break.mjs', resolve(rootDir, 'src/domain/code-break.mjs')],
    ['/schema3/jcs.mjs', resolve(rootDir, 'src/schema3/jcs.mjs')],
    ['/schema3/validate-core.mjs', resolve(rootDir, 'src/schema3/validate-core.mjs')],
    ['/schema3/web-verify.mjs', resolve(rootDir, 'src/schema3/web-verify.mjs')],
    ['/schema3/provenance-web.mjs', resolve(rootDir, 'src/schema3/provenance-web.mjs')],
    ['/pinned-key.mjs', resolve(effectiveDataRoot, 'pinned-key.mjs')],
  ]);

  function resolveDistFile(baseDir, pathname) {
    const clean = pathname === '/' ? '/index.html' : pathname;
    if (clean.includes('..') || clean === '/_headers' || clean === '/vercel.json') return null;
    const candidate = normalize(resolve(baseDir, clean.slice(1)));
    if (!candidate.startsWith(baseDir)) return null;
    return existsSync(candidate) ? candidate : null;
  }

  const publicServer = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    publicTraffic.push({
      method: req.method,
      path: rawUrl,
      headers: { ...req.headers },
    });

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    }

    const [pathname, query] = rawUrl.split('?');
    if (pathname === '/favicon.ico') {
      return send(res, 204, { 'Referrer-Policy': 'no-referrer' });
    }
    if (pathname.startsWith('/public/')) {
      if (query !== undefined) {
        return send(
          res,
          400,
          { 'Content-Type': 'text/plain; charset=utf-8' },
          'Query parameters forbidden on /public/*',
        );
      }
      if ('range' in req.headers) {
        return send(
          res,
          416,
          { 'Content-Type': 'text/plain; charset=utf-8', 'Accept-Ranges': 'none' },
          'HTTP Range requests forbidden',
        );
      }
    }

    let filePath;
    if (distMode) {
      filePath = resolveDistFile(pubDistRoot, pathname);
    } else {
      filePath = publicStaticMap.get(pathname);
      if (!filePath && GEN_FILE_RE.test(pathname)) {
        filePath = resolve(effectiveDataRoot, pathname.slice(1));
      }
    }
    if (!filePath || !existsSync(filePath)) {
      return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
    }

    const body =
      !distMode && filePath.endsWith('index.html')
        ? inlineIcons(readFileSync(filePath, 'utf8'))
        : readFileSync(filePath);
    const isMutablePointer = pathname === '/public/authority.json' || pathname === '/public/current.json';
    const baseHeaders = distMode
      ? matchHeaders(pubHeaderRules, pathname)
      : {
          'Content-Security-Policy': DEFAULT_PUBLIC_CSP,
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'Accept-Ranges': 'none',
          'Cache-Control': isMutablePointer ? 'no-store' : 'public, max-age=60',
        };
    const headers = {
      ...baseHeaders,
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
    };
    return send(res, 200, headers, req.method === 'HEAD' ? undefined : body);
  });

  const privateHeadersBase = buildPrivateWorkspaceHeaders();
  const privateServer = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    privateTraffic.push({
      method: req.method,
      path: rawUrl,
      headers: { ...req.headers },
    });

    const [pathname] = rawUrl.split('?');
    const baseHeaders = distMode
      ? matchHeaders(privHeaderRules, pathname)
      : { ...privateHeadersBase, 'Cache-Control': 'no-store' };

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    }
    if (pathname === '/favicon.ico') {
      return send(res, 204, { ...baseHeaders });
    }

    const filePath = distMode ? resolveDistFile(privDistRoot, pathname) : privateStaticMap.get(pathname);
    if (!filePath || !existsSync(filePath)) {
      return send(res, 404, { ...baseHeaders, 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
    }

    const body =
      !distMode && filePath.endsWith('index.html')
        ? inlineIcons(readFileSync(filePath, 'utf8'))
        : readFileSync(filePath);
    const headers = {
      ...baseHeaders,
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
    };
    return send(res, 200, headers, req.method === 'HEAD' ? undefined : body);
  });

  return {
    publicServer,
    privateServer,
    publicTraffic,
    privateTraffic,
    async start() {
      await new Promise((r) => publicServer.listen(Number(publicPort), host, () => r(undefined)));
      await new Promise((r) => privateServer.listen(Number(privatePort), host, () => r(undefined)));
      return {
        publicOrigin: `http://${host}:${/** @type {import('node:net').AddressInfo} */ (publicServer.address()).port}`,
        privateOrigin: `http://${host}:${/** @type {import('node:net').AddressInfo} */ (privateServer.address()).port}`,
      };
    },
    async close() {
      publicServer.closeAllConnections?.();
      privateServer.closeAllConnections?.();
      await new Promise((r) => publicServer.close(r));
      await new Promise((r) => privateServer.close(r));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isLive = process.argv.includes('--live') || process.env.OMNISCOPE_MODE === 'live';
  const distMode = process.argv.includes('--dist');
  const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const dataRoot = isLive ? resolve(rootDir, '.live') : null;
  if (isLive && !existsSync(resolve(dataRoot, 'public/authority.json'))) {
    console.error('Live snapshot not found under .live/public/. Run `node publisher/run-live.mjs` first.');
    process.exit(1);
  }
  const servers = createAlphaServers({ rootDir, dataRoot, distMode });
  const { publicOrigin, privateOrigin } = await servers.start();
  const modeStr = distMode ? 'BUILT DIST RELEASE' : isLive ? 'LOCAL LIVE DRY-RUN' : 'SYNTHETIC FIXTURE';
  console.log(`OmniScope running (${modeStr}):\n  Public origin:  ${publicOrigin}\n  Private origin: ${privateOrigin}`);
}
