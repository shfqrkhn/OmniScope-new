/**
 * Builds two completely separate static deployment directories under dist/:
 *   - dist/public-site/   (stateless public PWA + verified public snapshot + uniform headers)
 *   - dist/private-site/  (network-denied private workspace + strict CSP edge headers)
 *
 * Usage:
 *   node tools/build-release.mjs           # bundles committed synthetic fixture
 *   node tools/build-release.mjs --live    # bundles local .live/ snapshot
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditPrivateDocumentHtml, buildPrivateWorkspaceHeaders } from '../src/privacy/isolation-policy.mjs';
import { inlineIcons } from './icons.mjs';
import { computeSwDigest, SW_SHELL_ASSETS, stampSwCacheName } from './sw-cache.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function toNetlifyHeaders(headerObj) {
  const lines = ['/*'];
  for (const [k, v] of Object.entries(headerObj)) {
    lines.push(`  ${k}: ${v}`);
  }
  return `${lines.join('\n')}\n`;
}

function toVercelJson(headerObj) {
  return `${JSON.stringify(
    {
      cleanUrls: false,
      headers: [
        {
          source: '/(.*)',
          headers: Object.entries(headerObj).map(([key, value]) => ({ key, value })),
        },
      ],
    },
    null,
    2,
  )}\n`;
}

export function buildDualOriginRelease({ isLive = false, distDir = resolve(ROOT, 'dist') } = {}) {
  const dataRoot = isLive ? resolve(ROOT, '.live') : resolve(ROOT, 'src/public');
  if (!existsSync(resolve(dataRoot, 'public/authority.json'))) {
    throw new Error(`Missing authority.json under ${dataRoot}/public/`);
  }

  const pubOut = resolve(distDir, 'public-site');
  const privOut = resolve(distDir, 'private-site');
  rmSync(pubOut, { recursive: true, force: true });
  rmSync(privOut, { recursive: true, force: true });
  mkdirSync(resolve(pubOut, 'domain'), { recursive: true });
  mkdirSync(resolve(pubOut, 'schema3'), { recursive: true });
  mkdirSync(resolve(pubOut, 'client'), { recursive: true });
  mkdirSync(resolve(pubOut, 'globe'), { recursive: true });
  mkdirSync(resolve(pubOut, 'vendor'), { recursive: true });
  mkdirSync(resolve(privOut, 'lib'), { recursive: true });
  mkdirSync(resolve(privOut, 'vendor'), { recursive: true });
  mkdirSync(resolve(privOut, 'domain'), { recursive: true });
  mkdirSync(resolve(privOut, 'schema3'), { recursive: true });

  // 1. Copy Public site files (index.html gets its Lucide icons inlined, H8;
  // sw.js is written below with its cache name digest-stamped, qqz C2)
  for (const f of ['styles.css', 'app.mjs', 'manifest.webmanifest']) {
    cpSync(resolve(ROOT, 'src/public', f), resolve(pubOut, f));
  }
  writeFileSync(
    resolve(pubOut, 'index.html'),
    inlineIcons(readFileSync(resolve(ROOT, 'src/public/index.html'), 'utf8')),
    'utf8',
  );
  cpSync(resolve(ROOT, 'node_modules/lucide-static/LICENSE'), resolve(pubOut, 'vendor/lucide-static.LICENSE.txt'));
  for (const f of ['globe.mjs', 'countries.json', 'labels.json', 'areas.json', 'cities.json', 'provinces.json']) {
    cpSync(resolve(ROOT, 'src/public/globe', f), resolve(pubOut, 'globe', f));
  }
  for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css']) {
    cpSync(resolve(ROOT, 'node_modules/maplibre-gl/dist', f), resolve(pubOut, 'vendor', f));
  }
  cpSync(resolve(ROOT, 'node_modules/maplibre-gl/LICENSE.txt'), resolve(pubOut, 'vendor/maplibre-gl.LICENSE.txt'));
  cpSync(resolve(dataRoot, 'pinned-key.mjs'), resolve(pubOut, 'pinned-key.mjs'));
  cpSync(resolve(dataRoot, 'public'), resolve(pubOut, 'public'), { recursive: true });
  cpSync(resolve(ROOT, 'src/domain/selection.mjs'), resolve(pubOut, 'domain/selection.mjs'));
  for (const f of ['jcs.mjs', 'validate-core.mjs', 'web-verify.mjs']) {
    cpSync(resolve(ROOT, 'src/schema3', f), resolve(pubOut, 'schema3', f));
  }
  for (const f of ['sync-core.mjs', 'web-sync.mjs']) {
    cpSync(resolve(ROOT, 'src/client', f), resolve(pubOut, 'client', f));
  }
  // Stamp the service worker cache name with a digest of the precached shell
  // assets as built (qqz C2): './' resolves to index.html, already listed.
  const swPairs = SW_SHELL_ASSETS.filter((rel) => rel !== './').map((rel) => [rel, readFileSync(resolve(pubOut, rel))]);
  writeFileSync(
    resolve(pubOut, 'sw.js'),
    stampSwCacheName(readFileSync(resolve(ROOT, 'src/public/sw.js'), 'utf8'), computeSwDigest(swPairs).slice(0, 16)),
    'utf8',
  );

  const publicHeaders = {
    'Content-Security-Policy': [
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
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'none',
    'Cache-Control': 'public, max-age=60',
  };
  const publicNetlify = `${toNetlifyHeaders(publicHeaders)}\n/public/authority.json\n  Cache-Control: no-store\n\n/public/current.json\n  Cache-Control: no-store\n`;
  const publicVercel = `${JSON.stringify(
    {
      outputDirectory: '.',
      cleanUrls: false,
      headers: [
        {
          source: '/(.*)',
          headers: Object.entries(publicHeaders).map(([key, value]) => ({ key, value })),
        },
        {
          source: '/public/(authority|current)\\.json',
          headers: [{ key: 'Cache-Control', value: 'no-store' }],
        },
      ],
    },
    null,
    2,
  )}\n`;
  writeFileSync(resolve(pubOut, '_headers'), publicNetlify, 'utf8');
  writeFileSync(resolve(pubOut, 'vercel.json'), publicVercel, 'utf8');

  // 2. Copy Private site files (index.html gets its Lucide icons inlined, H8)
  for (const f of ['styles.css', 'app.mjs', 'runtime-lockdown.mjs']) {
    cpSync(resolve(ROOT, 'src/private', f), resolve(privOut, f));
  }
  writeFileSync(
    resolve(privOut, 'index.html'),
    inlineIcons(readFileSync(resolve(ROOT, 'src/private/index.html'), 'utf8')),
    'utf8',
  );
  cpSync(resolve(ROOT, 'node_modules/lucide-static/LICENSE'), resolve(privOut, 'vendor/lucide-static.LICENSE.txt'));
  for (const f of ['practice.mjs', 'lessons.mjs', 'crypto-backup.mjs', 'practice-strings.mjs']) {
    cpSync(resolve(ROOT, 'src/private', f), resolve(privOut, 'lib', f));
  }
  cpSync(resolve(ROOT, 'src/client/storage.mjs'), resolve(privOut, 'lib/storage.mjs'));
  cpSync(resolve(ROOT, 'src/private/sle-practice.mjs'), resolve(privOut, 'lib/sle-practice.mjs'));
  cpSync(resolve(ROOT, 'src/domain/selection.mjs'), resolve(privOut, 'domain/selection.mjs'));
  cpSync(resolve(ROOT, 'src/domain/decision-rank.mjs'), resolve(privOut, 'domain/decision-rank.mjs'));
  cpSync(resolve(ROOT, 'src/domain/exam-quiz.mjs'), resolve(privOut, 'domain/exam-quiz.mjs'));
  cpSync(resolve(ROOT, 'src/domain/concept-checks.mjs'), resolve(privOut, 'domain/concept-checks.mjs'));
  cpSync(resolve(ROOT, 'src/domain/review-schedule.mjs'), resolve(privOut, 'domain/review-schedule.mjs'));
  cpSync(resolve(ROOT, 'src/domain/read-aloud.mjs'), resolve(privOut, 'domain/read-aloud.mjs'));
  cpSync(resolve(ROOT, 'src/domain/text-convert.mjs'), resolve(privOut, 'domain/text-convert.mjs'));
  cpSync(resolve(ROOT, 'src/domain/chart-series.mjs'), resolve(privOut, 'domain/chart-series.mjs'));
  cpSync(resolve(ROOT, 'src/domain/unit-convert.mjs'), resolve(privOut, 'domain/unit-convert.mjs'));
  cpSync(resolve(ROOT, 'src/domain/text-codec.mjs'), resolve(privOut, 'domain/text-codec.mjs'));
  cpSync(resolve(ROOT, 'src/domain/ear-drills.mjs'), resolve(privOut, 'domain/ear-drills.mjs'));
  cpSync(resolve(ROOT, 'src/domain/tournament.mjs'), resolve(privOut, 'domain/tournament.mjs'));
  cpSync(resolve(ROOT, 'src/domain/lights-out.mjs'), resolve(privOut, 'domain/lights-out.mjs'));
  cpSync(resolve(ROOT, 'src/domain/drawing.mjs'), resolve(privOut, 'domain/drawing.mjs'));
  cpSync(resolve(ROOT, 'src/domain/code-break.mjs'), resolve(privOut, 'domain/code-break.mjs'));
  for (const f of ['jcs.mjs', 'validate-core.mjs', 'web-verify.mjs', 'provenance-web.mjs']) {
    cpSync(resolve(ROOT, 'src/schema3', f), resolve(privOut, 'schema3', f));
  }
  cpSync(resolve(dataRoot, 'pinned-key.mjs'), resolve(privOut, 'pinned-key.mjs'));

  const privateHeaders = {
    ...buildPrivateWorkspaceHeaders(),
    'Cache-Control': 'no-store',
  };
  writeFileSync(resolve(privOut, '_headers'), toNetlifyHeaders(privateHeaders), 'utf8');
  writeFileSync(resolve(privOut, 'vercel.json'), toVercelJson(privateHeaders), 'utf8');

  // 3. Static gate verification on built output
  const privHtml = readFileSync(resolve(privOut, 'index.html'), 'utf8');
  const audit = auditPrivateDocumentHtml(privHtml);
  if (!audit.ok) {
    throw new Error(`Built private index.html failed audit: ${audit.violations.join(', ')}`);
  }

  return { ok: true, mode: isLive ? 'live' : 'fixture', pubOut, privOut };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isLive = process.argv.includes('--live');
  const res = buildDualOriginRelease({ isLive });
  console.log(`Built dual-origin static release (${res.mode}):\n  Public:  ${res.pubOut}\n  Private: ${res.privOut}`);
}
