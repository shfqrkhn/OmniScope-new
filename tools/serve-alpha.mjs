/**
 * Local dual-origin loopback server for OmniScope OS-1.0-rc8 Alpha.
 * - Origin 1 (Public): stateless static briefing & uniform /public/* snapshot files;
 *   rejects query strings and HTTP Range requests on /public/*.
 * - Origin 2 (Private): completely separate origin serving network-denied private
 *   workspace with buildPrivateWorkspaceHeaders() on every response.
 */
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrivateWorkspaceHeaders } from '../src/privacy/isolation-policy.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const GEN_FILE_RE = /^\/public\/(?:manifests|bundles)\/[0-9a-f]{32}\.json$/;

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

export function createAlphaServers({
  rootDir = resolve(fileURLToPath(new URL('..', import.meta.url))),
  host = '127.0.0.1',
  publicPort = 4810,
  privatePort = 4811,
} = {}) {
  const publicTraffic = [];
  const privateTraffic = [];

  const publicStaticMap = new Map([
    ['/', resolve(rootDir, 'src/public/index.html')],
    ['/index.html', resolve(rootDir, 'src/public/index.html')],
    ['/styles.css', resolve(rootDir, 'src/public/styles.css')],
    ['/app.mjs', resolve(rootDir, 'src/public/app.mjs')],
    ['/sw.js', resolve(rootDir, 'src/public/sw.js')],
    ['/pinned-key.mjs', resolve(rootDir, 'src/public/pinned-key.mjs')],
    ['/manifest.webmanifest', resolve(rootDir, 'src/public/manifest.webmanifest')],
    ['/schema3/jcs.mjs', resolve(rootDir, 'src/schema3/jcs.mjs')],
    ['/schema3/web-verify.mjs', resolve(rootDir, 'src/schema3/web-verify.mjs')],
    ['/public/authority.json', resolve(rootDir, 'src/public/public/authority.json')],
    ['/public/current.json', resolve(rootDir, 'src/public/public/current.json')],
  ]);

  const privateStaticMap = new Map([
    ['/', resolve(rootDir, 'src/private/index.html')],
    ['/index.html', resolve(rootDir, 'src/private/index.html')],
    ['/styles.css', resolve(rootDir, 'src/private/styles.css')],
    ['/app.mjs', resolve(rootDir, 'src/private/app.mjs')],
    ['/runtime-lockdown.mjs', resolve(rootDir, 'src/private/runtime-lockdown.mjs')],
    ['/lib/practice.mjs', resolve(rootDir, 'src/private/practice.mjs')],
    ['/lib/crypto-backup.mjs', resolve(rootDir, 'src/private/crypto-backup.mjs')],
    ['/lib/storage.mjs', resolve(rootDir, 'src/client/storage.mjs')],
    ['/schema3/jcs.mjs', resolve(rootDir, 'src/schema3/jcs.mjs')],
    ['/schema3/web-verify.mjs', resolve(rootDir, 'src/schema3/web-verify.mjs')],
    ['/pinned-key.mjs', resolve(rootDir, 'src/public/pinned-key.mjs')],
  ]);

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
        return send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Query parameters forbidden on /public/*');
      }
      if ('range' in req.headers) {
        return send(res, 416, { 'Content-Type': 'text/plain; charset=utf-8', 'Accept-Ranges': 'none' }, 'HTTP Range requests forbidden');
      }
    }

    let filePath = publicStaticMap.get(pathname);
    if (!filePath && GEN_FILE_RE.test(pathname)) {
      filePath = resolve(rootDir, 'src/public', pathname.slice(1));
    }
    if (!filePath || !existsSync(filePath)) {
      return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
    }

    const body = readFileSync(filePath);
    const headers = {
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'none',
      'Cache-Control': 'public, max-age=60',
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

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return send(res, 405, { ...privateHeadersBase, 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    }

    const [pathname] = rawUrl.split('?');
    if (pathname === '/favicon.ico') {
      return send(res, 204, { ...privateHeadersBase });
    }
    const filePath = privateStaticMap.get(pathname);
    if (!filePath || !existsSync(filePath)) {
      return send(res, 404, { ...privateHeadersBase, 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
    }

    const body = readFileSync(filePath);
    const headers = {
      ...privateHeadersBase,
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    };
    return send(res, 200, headers, req.method === 'HEAD' ? undefined : body);
  });

  return {
    publicServer,
    privateServer,
    publicTraffic,
    privateTraffic,
    async start() {
      await new Promise((r) => publicServer.listen(publicPort, host, r));
      await new Promise((r) => privateServer.listen(privatePort, host, r));
      return {
        publicOrigin: `http://${host}:${publicServer.address().port}`,
        privateOrigin: `http://${host}:${privateServer.address().port}`,
      };
    },
    async close() {
      await new Promise((r) => publicServer.close(r));
      await new Promise((r) => privateServer.close(r));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const servers = createAlphaServers();
  const { publicOrigin, privateOrigin } = await servers.start();
  console.log(`OmniScope Alpha running:\n  Public origin:  ${publicOrigin}\n  Private origin: ${privateOrigin}`);
}
