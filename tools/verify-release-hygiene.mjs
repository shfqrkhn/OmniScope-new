/**
 * Bible v4.6.1 §6.3 / §6.6 Release Hygiene, Zero-PII, Asset Provenance,
 * Bundle Budget & Known-Bad Negative-Control Verifier.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { generateAuthorityKeyPair, signAuthorityStatement } from '../src/schema3/authority.mjs';
import { verifyAuthorityWebCrypto } from '../src/schema3/web-verify.mjs';
import { inlineIcons } from './icons.mjs';
import { computeSwDigest, SW_SHELL_ASSETS, stampSwCacheName, swShellListFromSource } from './sw-cache.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const HOST_PATH_RE =
  /(?:(?<![A-Za-z])[a-z]:[\\/][A-Za-z0-9._-]+|\\\\[A-Za-z0-9._-]+\\[A-Za-z0-9._ -]+|[a-z]:[\\/]+(?:users|vscode)[\\/]|\/(?:users|home)\/[a-z0-9._-]+(?=$|[\s"'`)\]/]))/i;
const SECRET_RE =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,}|(?:aws_secret_access_key|secret_access_key)\s*[:=]\s*['"]?[A-Za-z0-9/+=]{16,})/i;
const EMAIL_RE =
  /\b[A-Za-z0-9._%+-]+@(?!example\.com\b|example\.org\b|users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
// Built from fragments: this file is scanned too, so the hook names must
// not appear as contiguous literals even in the pattern source.
const FORBIDDEN_TEST_HOOK_RE = new RegExp(`\\b(?:__GAME${'_TEST__'}|__APP${'_TEST__'}|isTesting\\s*:\\s*true)\\b`, 'i');

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

export function computeDirectoryDigest(dir) {
  const files = walkFiles(dir);
  const hash = crypto.createHash('sha256');
  for (const f of files) {
    const rel = relative(dir, f).replace(/\\/g, '/');
    const content = readFileSync(f);
    hash.update(`${rel}\0${content.byteLength}\0`);
    hash.update(content);
    hash.update('\n');
  }
  return { sha256: hash.digest('hex'), fileCount: files.length };
}

/**
 * Obfuscation-resistant scan variants (qqz P2-3): the raw text, a
 * unicode-escape-decoded copy, and a copy with adjacent string-literal
 * concatenations folded. Variants are scanned
 * independently (decoding is not chained onto folded text — a documented
 * residual gap both transforms combined could still evade).
 */
function foldLiteralConcats(text) {
  const litRe = /"([^"\n]*)"|'([^'\n]*)'/g;
  const lits = [...text.matchAll(litRe)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
    content: (m[1] ?? m[2]).replace(/\\(.)/g, '$1'),
  }));
  let out = '';
  let cursor = 0;
  let i = 0;
  while (i < lits.length) {
    let j = i;
    while (j + 1 < lits.length && /^\s*\+\s*$/.test(text.slice(lits[j].end, lits[j + 1].start))) j++;
    if (j > i) {
      out += text.slice(cursor, lits[i].start);
      out += lits
        .slice(i, j + 1)
        .map((l) => l.content)
        .join('');
      cursor = lits[j].end;
      i = j + 1;
    } else {
      i++;
    }
  }
  return out + text.slice(cursor);
}

function scannerTextVariants(text) {
  const variants = [text];
  const decoded = text.replace(/\\u([0-9a-fA-F]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  if (decoded !== text) variants.push(decoded);
  const joined = foldLiteralConcats(text);
  if (joined !== text) variants.push(joined);
  return variants;
}

function normalizeEmailText(text) {
  return text
    .replace(/\[@\]/g, '@')
    .replace(/\[\.\]/g, '.')
    .replace(/\uFF20/g, '@')
    .replace(/\uFF0E/g, '.');
}

export function scanTextForViolations(text, label, { checkEmails = false } = {}) {
  const issues = [];
  const variants = scannerTextVariants(text);
  if (variants.some((v) => HOST_PATH_RE.test(v))) issues.push(`${label}: contains local host path`);
  if (variants.some((v) => SECRET_RE.test(v))) issues.push(`${label}: contains private key or secret pattern`);
  if (variants.some((v) => FORBIDDEN_TEST_HOOK_RE.test(v))) issues.push(`${label}: contains forbidden test hook`);
  if (checkEmails && variants.some((v) => EMAIL_RE.test(normalizeEmailText(v)))) {
    issues.push(`${label}: contains potential email PII`);
  }
  return issues;
}

export function scanRepoFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  const issues = [];
  for (const rel of listed.split(/\r?\n/).filter(Boolean)) {
    // Only the generated lockfile is skipped (third-party maintainer
    // metadata, digest-pinned in the receipt). This scanner file itself is
    // scanned like any other: its known-bad samples are assembled from
    // fragments so they never appear as contiguous literals (qqz P1-5a).
    if (rel === 'package-lock.json') continue;
    const full = resolve(root, rel);
    if (!existsSync(full) || statSync(full).isDirectory()) continue;
    const text = readFileSync(full, 'utf8');
    // qqz C4: email PII scanning covers every scanned file, not only src/ &
    // docs/ — personal addresses must not hide in tests/ or tools/ either.
    // (Known public role addresses in fixtures are assembled from fragments.)
    issues.push(...scanTextForViolations(text, rel, { checkEmails: true }));
  }
  return issues;
}

/** Size targets belong to the optimization phase (constitution rule 4): reported, never blocking. */
export function budgetWarnings({ publicJsGzipBytes, globeGzipBytes }) {
  const warnings = [];
  if (publicJsGzipBytes > 150 * 1024) {
    warnings.push(`Public gzipped JS ${publicJsGzipBytes} bytes exceeds the 150 KiB target`);
  }
  if (globeGzipBytes > 900 * 1024) {
    warnings.push(`Globe gzipped assets ${globeGzipBytes} bytes exceed the 900 KiB target`);
  }
  return warnings;
}

const GENERATED_LEDGER_PATHS = [
  'dist/public-site/_headers',
  'dist/public-site/vercel.json',
  'dist/private-site/_headers',
  'dist/private-site/vercel.json',
];

function sha256OfFile(path) {
  return crypto.createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function isLiveDist(distDir) {
  const pinned = resolve(distDir, 'public-site', 'pinned-key.mjs');
  if (!existsSync(pinned)) return false;
  return readFileSync(pinned, 'utf8').includes("CLOCK_MODE = 'system'");
}

/**
 * Typecheck-only shims under src/public/{client,schema3}: they exist so tsc
 * can resolve the dist-layout import specifiers from src, but the release
 * builder copies the real src/client and src/schema3 modules and never ships
 * these files (qqz C5). They must stay out of the shipped-source ledger.
 */
export const TYPECHECK_SHIM_PATHS = new Set([
  'src/public/client/web-sync.mjs',
  'src/public/schema3/jcs.mjs',
  'src/public/schema3/web-verify.mjs',
]);

/**
 * Expected ledger entries (repo-relative path -> SHA-256): shipped sources,
 * generated edge configs hashed from dist, and — for live builds only — the
 * live pinned/public files hashed from dist under `live:` keys (their content
 * stays gitignored; only digests are ledgered).
 */
export function expectedLedgerEntries(rootDir = ROOT) {
  const distDir = resolve(rootDir, 'dist');
  const entries = new Map();
  const shippedSourceRelPaths = [
    'src/domain/selection.mjs',
    'src/domain/decision-rank.mjs',
    'src/domain/exam-quiz.mjs',
    'src/domain/concept-checks.mjs',
    'src/domain/review-schedule.mjs',
    'src/domain/read-aloud.mjs',
    'src/domain/text-convert.mjs',
    'src/domain/chart-series.mjs',
    'src/domain/unit-convert.mjs',
    'src/domain/text-codec.mjs',
    'src/domain/ear-drills.mjs',
    'src/domain/tournament.mjs',
    'src/domain/lights-out.mjs',
    'src/domain/drawing.mjs',
    'src/domain/code-break.mjs',
    'src/schema3/jcs.mjs',
    'src/schema3/validate-core.mjs',
    'src/schema3/web-verify.mjs',
    'src/schema3/provenance-web.mjs',
    'src/client/storage.mjs',
    'src/client/sync-core.mjs',
    'src/client/web-sync.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl.css',
    'node_modules/maplibre-gl/LICENSE.txt',
    'node_modules/lucide-static/LICENSE',
    ...walkFiles(resolve(rootDir, 'src/public'))
      .map((f) => relative(rootDir, f).replace(/\\/g, '/'))
      .filter((rel) => !TYPECHECK_SHIM_PATHS.has(rel)),
    ...walkFiles(resolve(rootDir, 'src/private')).map((f) => relative(rootDir, f).replace(/\\/g, '/')),
  ];
  for (const rel of new Set(shippedSourceRelPaths)) {
    entries.set(rel, sha256OfFile(resolve(rootDir, rel)));
  }
  for (const rel of GENERATED_LEDGER_PATHS) {
    const p = resolve(rootDir, rel);
    if (existsSync(p)) entries.set(rel, sha256OfFile(p));
  }
  if (isLiveDist(distDir)) {
    const liveFiles = [
      ['live:public-site/pinned-key.mjs', resolve(distDir, 'public-site', 'pinned-key.mjs')],
      ['live:private-site/pinned-key.mjs', resolve(distDir, 'private-site', 'pinned-key.mjs')],
    ];
    for (const f of walkFiles(resolve(distDir, 'public-site', 'public'))) {
      const rel = relative(resolve(distDir, 'public-site'), f).replace(/\\/g, '/');
      liveFiles.push([`live:public-site/${rel}`, f]);
    }
    for (const [key, p] of liveFiles) {
      if (existsSync(p)) entries.set(key, sha256OfFile(p));
    }
  }
  return entries;
}

/**
 * Pinned provenance metadata per asset class (qqz C5): creator, source URL,
 * licence SPDX, rights flag, attribution and AI-assisted flag are part of the
 * verified contract — a tampered or drifted licence cell fails hygiene just
 * like a SHA-256 mismatch. Single source of truth for write + verify modes.
 */
export function expectedProvenanceMeta(rel) {
  if (GENERATED_LEDGER_PATHS.includes(rel)) {
    return {
      creatorOrTool: 'OmniScope cleanroom',
      sourceUrl: 'internal',
      licenceSpdx: 'MIT',
      commercialRightsVerified: 'true',
      attributionText: 'Generated edge config from tools/build-release.mjs',
      aiAssistedFlag: 'true',
    };
  }
  if (rel.startsWith('live:')) {
    return {
      creatorOrTool: 'OmniScope cleanroom',
      sourceUrl: 'internal',
      licenceSpdx: 'MIT',
      commercialRightsVerified: 'true',
      attributionText: 'Live dry-run artifact hashed from dist (content stays gitignored)',
      aiAssistedFlag: 'true',
    };
  }
  if (rel.startsWith('src/public/globe/') && rel.endsWith('.json')) {
    return {
      creatorOrTool: 'Natural Earth via world-atlas 2.0.2',
      sourceUrl: 'https://github.com/topojson/world-atlas',
      licenceSpdx: 'ISC',
      commercialRightsVerified: 'true',
      attributionText: 'Made with Natural Earth (public domain)',
      aiAssistedFlag: 'false',
    };
  }
  if (rel.startsWith('node_modules/maplibre-gl/')) {
    return {
      creatorOrTool: 'MapLibre contributors',
      sourceUrl: 'https://github.com/maplibre/maplibre-gl-js',
      licenceSpdx: 'BSD-3-Clause',
      commercialRightsVerified: 'true',
      attributionText: 'Copyright MapLibre contributors',
      aiAssistedFlag: 'false',
    };
  }
  if (rel.startsWith('node_modules/lucide-static/')) {
    return {
      creatorOrTool: 'Lucide Icons and Contributors',
      sourceUrl: 'https://github.com/lucide-icons/lucide',
      licenceSpdx: 'ISC',
      commercialRightsVerified: 'true',
      attributionText: 'Copyright Lucide Icons and Contributors',
      aiAssistedFlag: 'false',
    };
  }
  return {
    creatorOrTool: 'OmniScope cleanroom',
    sourceUrl: 'internal',
    licenceSpdx: 'MIT',
    commercialRightsVerified: 'true',
    attributionText: rel.startsWith('src/public/public/')
      ? 'OmniScope synthetic fixture envelope (non-production)'
      : 'OmniScope original cleanroom source',
    aiAssistedFlag: 'true',
  };
}

/**
 * Shipped asset provenance ledger covering 100% of files shipped into dist/public-site
 * and dist/private-site (mapped back to their canonical source files + dist output).
 */
const PROVENANCE_HEADER =
  'assetPath,creatorOrTool,sourceUrl,licenceSpdx,commercialRightsVerified,attributionText,aiAssistedFlag,sha256';

/**
 * Parse + validate ledger CSV text (qqz P1-5b): every row's metadata must
 * match the pinned expectation and each assetPath may appear exactly once —
 * a duplicated row must not shadow an earlier bad SHA.
 */
export function parseProvenanceCsv(text) {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  if (lines[0] !== PROVENANCE_HEADER) {
    return { ok: false, error: 'assets/PROVENANCE.csv header mismatch' };
  }
  const rows = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    if (cols.length !== 8) return { ok: false, error: `Malformed provenance row ${i + 1}` };
    const [assetPath, creatorOrTool, sourceUrl, licenceSpdx, rightsVerified, attributionText, aiAssistedFlag, sha256] =
      cols;
    if (!licenceSpdx || rightsVerified !== 'true' || !/^[0-9a-f]{64}$/.test(sha256)) {
      return { ok: false, error: `Invalid provenance metadata on ${assetPath}` };
    }
    const m = expectedProvenanceMeta(assetPath);
    if (
      creatorOrTool !== m.creatorOrTool ||
      sourceUrl !== m.sourceUrl ||
      licenceSpdx !== m.licenceSpdx ||
      attributionText !== m.attributionText ||
      aiAssistedFlag !== m.aiAssistedFlag
    ) {
      return { ok: false, error: `Provenance metadata drift on ${assetPath}` };
    }
    if (rows.has(assetPath)) {
      return { ok: false, error: `Duplicate provenance row for ${assetPath}` };
    }
    rows.set(assetPath, sha256);
  }
  return { ok: true, rows };
}

export function verifyProvenanceLedger({ write = false, rootDir = ROOT } = {}) {
  const header = PROVENANCE_HEADER;
  const provPath = resolve(rootDir, 'assets/PROVENANCE.csv');
  let entries;
  try {
    entries = expectedLedgerEntries(rootDir);
  } catch (err) {
    return { ok: false, error: `Provenance ledger unavailable: ${err.message}` };
  }
  const uniquePaths = [...entries.keys()].sort();

  if (write) {
    const rows = [header];
    for (const rel of uniquePaths) {
      const sha = entries.get(rel);
      const m = expectedProvenanceMeta(rel);
      rows.push(
        `${rel},${m.creatorOrTool},${m.sourceUrl},${m.licenceSpdx},${m.commercialRightsVerified},${m.attributionText},${m.aiAssistedFlag},${sha}`,
      );
    }
    mkdirSync(resolve(rootDir, 'assets'), { recursive: true });
    writeFileSync(provPath, `${rows.join('\n')}\n`, 'utf8');
  }

  if (!existsSync(provPath)) {
    return { ok: false, error: 'Missing assets/PROVENANCE.csv' };
  }
  const parsed = parseProvenanceCsv(readFileSync(provPath, 'utf8'));
  if (!parsed.ok) return parsed;
  const recorded = parsed.rows;
  for (const rel of uniquePaths) {
    const expectedSha = recorded.get(rel);
    if (!expectedSha) return { ok: false, error: `Shipped file missing from assets/PROVENANCE.csv: ${rel}` };
    if (entries.get(rel) !== expectedSha) {
      return { ok: false, error: `SHA-256 drift on ${rel} in assets/PROVENANCE.csv` };
    }
  }
  if (recorded.size !== uniquePaths.length) {
    return { ok: false, error: 'assets/PROVENANCE.csv contains stale/extra entries' };
  }
  return { ok: true, count: uniquePaths.length };
}

const PUBLIC_DIST_FILES = [
  'index.html',
  'styles.css',
  'app.mjs',
  'sw.js',
  'manifest.webmanifest',
  'pinned-key.mjs',
  '_headers',
  'vercel.json',
  'domain/selection.mjs',
  'schema3/jcs.mjs',
  'schema3/validate-core.mjs',
  'schema3/web-verify.mjs',
  'client/sync-core.mjs',
  'client/web-sync.mjs',
  'globe/globe.mjs',
  'globe/countries.json',
  'globe/labels.json',
  'globe/areas.json',
  'globe/cities.json',
  'globe/provinces.json',
  'vendor/maplibre-gl.mjs',
  'vendor/maplibre-gl-worker.mjs',
  'vendor/maplibre-gl.css',
  'vendor/maplibre-gl.LICENSE.txt',
  'vendor/lucide-static.LICENSE.txt',
];
const PRIVATE_DIST_FILES = [
  'index.html',
  'styles.css',
  'app.mjs',
  'runtime-lockdown.mjs',
  'pinned-key.mjs',
  '_headers',
  'vercel.json',
  'vendor/lucide-static.LICENSE.txt',
  'lib/practice.mjs',
  'lib/practice-strings.mjs',
  'lib/lessons.mjs',
  'lib/sle-practice.mjs',
  'lib/crypto-backup.mjs',
  'lib/storage.mjs',
  'domain/selection.mjs',
  'domain/decision-rank.mjs',
  'domain/exam-quiz.mjs',
  'domain/concept-checks.mjs',
  'domain/review-schedule.mjs',
  'domain/read-aloud.mjs',
  'domain/text-convert.mjs',
  'domain/chart-series.mjs',
  'domain/unit-convert.mjs',
  'domain/text-codec.mjs',
  'domain/ear-drills.mjs',
  'domain/tournament.mjs',
  'domain/lights-out.mjs',
  'domain/drawing.mjs',
  'domain/code-break.mjs',
  'schema3/jcs.mjs',
  'schema3/validate-core.mjs',
  'schema3/web-verify.mjs',
  'schema3/provenance-web.mjs',
];

/**
 * Assert the actual dist/ inventory equals the build allow-list (explicit
 * copy lists + generated edge files + data-root public tree). Unexpected
 * files shipping unnoticed, or missing expected files, fail hygiene.
 */
const PUBLIC_TREE_PATTERN = /^(?:authority|current)\.json$|^(?:manifests|bundles)\/[0-9a-f]{32}\.json$/;

const DIST_COPY_PAIRS = [
  ['src/domain/selection.mjs', 'public-site/domain/selection.mjs'],
  ['src/domain/selection.mjs', 'private-site/domain/selection.mjs'],
  ['src/schema3/jcs.mjs', 'public-site/schema3/jcs.mjs'],
  ['src/schema3/jcs.mjs', 'private-site/schema3/jcs.mjs'],
  ['src/schema3/validate-core.mjs', 'public-site/schema3/validate-core.mjs'],
  ['src/schema3/validate-core.mjs', 'private-site/schema3/validate-core.mjs'],
  ['src/schema3/web-verify.mjs', 'public-site/schema3/web-verify.mjs'],
  ['src/schema3/web-verify.mjs', 'private-site/schema3/web-verify.mjs'],
  ['src/schema3/provenance-web.mjs', 'private-site/schema3/provenance-web.mjs'],
  ['src/domain/decision-rank.mjs', 'private-site/domain/decision-rank.mjs'],
  ['src/domain/exam-quiz.mjs', 'private-site/domain/exam-quiz.mjs'],
  ['src/domain/concept-checks.mjs', 'private-site/domain/concept-checks.mjs'],
  ['src/domain/review-schedule.mjs', 'private-site/domain/review-schedule.mjs'],
  ['src/domain/read-aloud.mjs', 'private-site/domain/read-aloud.mjs'],
  ['src/domain/text-convert.mjs', 'private-site/domain/text-convert.mjs'],
  ['src/domain/chart-series.mjs', 'private-site/domain/chart-series.mjs'],
  ['src/domain/unit-convert.mjs', 'private-site/domain/unit-convert.mjs'],
  ['src/domain/text-codec.mjs', 'private-site/domain/text-codec.mjs'],
  ['src/domain/ear-drills.mjs', 'private-site/domain/ear-drills.mjs'],
  ['src/domain/tournament.mjs', 'private-site/domain/tournament.mjs'],
  ['src/domain/lights-out.mjs', 'private-site/domain/lights-out.mjs'],
  ['src/domain/drawing.mjs', 'private-site/domain/drawing.mjs'],
  ['src/domain/code-break.mjs', 'private-site/domain/code-break.mjs'],
  ['src/client/sync-core.mjs', 'public-site/client/sync-core.mjs'],
  ['src/client/web-sync.mjs', 'public-site/client/web-sync.mjs'],
  ['src/client/storage.mjs', 'private-site/lib/storage.mjs'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'public-site/vendor/maplibre-gl.mjs'],
  ['node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'public-site/vendor/maplibre-gl-worker.mjs'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'public-site/vendor/maplibre-gl.css'],
  ['node_modules/maplibre-gl/LICENSE.txt', 'public-site/vendor/maplibre-gl.LICENSE.txt'],
  ['node_modules/lucide-static/LICENSE', 'public-site/vendor/lucide-static.LICENSE.txt'],
  ['node_modules/lucide-static/LICENSE', 'private-site/vendor/lucide-static.LICENSE.txt'],
  ['src/public/styles.css', 'public-site/styles.css'],
  ['src/public/app.mjs', 'public-site/app.mjs'],
  // sw.js is NOT an identity copy: the builder digest-stamps its CACHE_NAME
  // (qqz C2); distInventoryFailures verifies the stamped transform instead.
  ['src/public/manifest.webmanifest', 'public-site/manifest.webmanifest'],
  ['src/public/globe/globe.mjs', 'public-site/globe/globe.mjs'],
  ['src/private/styles.css', 'private-site/styles.css'],
  ['src/private/app.mjs', 'private-site/app.mjs'],
  ['src/private/runtime-lockdown.mjs', 'private-site/runtime-lockdown.mjs'],
  ['src/private/practice.mjs', 'private-site/lib/practice.mjs'],
  ['src/private/practice-strings.mjs', 'private-site/lib/practice-strings.mjs'],
  ['src/private/lessons.mjs', 'private-site/lib/lessons.mjs'],
  ['src/private/sle-practice.mjs', 'private-site/lib/sle-practice.mjs'],
  ['src/private/crypto-backup.mjs', 'private-site/lib/crypto-backup.mjs'],
];

export function distInventoryFailures({
  distDir = resolve(ROOT, 'dist'),
  live = null,
  dataRoot = null,
  rootDir = ROOT,
} = {}) {
  const isLive = live === null ? isLiveDist(distDir) : live;
  const root = dataRoot || (isLive ? resolve(rootDir, '.live') : resolve(rootDir, 'src/public'));
  const dataPublic = resolve(root, 'public');
  const failures = [];
  const expectedPublic = new Set([
    ...PUBLIC_DIST_FILES,
    ...walkFiles(dataPublic).map((f) => `public/${relative(dataPublic, f).replace(/\\/g, '/')}`),
  ]);
  let actualPublic = new Set();
  const check = (site, expected) => {
    const dir = resolve(distDir, site);
    if (!existsSync(dir)) {
      failures.push(`dist/${site} missing — run node tools/build-release.mjs first`);
      return new Set();
    }
    const actual = new Set(walkFiles(dir).map((f) => relative(dir, f).replace(/\\/g, '/')));
    for (const f of actual) {
      if (!expected.has(f)) failures.push(`dist/${site}/${f}: unexpected file not in build allow-list`);
    }
    for (const f of expected) {
      if (!actual.has(f)) failures.push(`dist/${site}/${f}: expected file missing from dist`);
    }
    return actual;
  };
  actualPublic = check('public-site', expectedPublic);
  check('private-site', new Set(PRIVATE_DIST_FILES));

  // The public/ subtree is copied wholesale, so set equality alone would
  // bless anything planted there: every shipped file must match the pattern.
  for (const f of actualPublic) {
    if (f.startsWith('public/') && !PUBLIC_TREE_PATTERN.test(f.slice('public/'.length))) {
      failures.push(`dist/public-site/${f}: not in public allow-list pattern`);
    }
  }

  // Identity copies must hash-identical to their sources (post-build tamper
  // detection). Transformed files (index.html icon inlining) are excluded;
  // the fixture pinned key is identity only in fixture mode (live mode is
  // covered by live: ledger rows hashed from dist).
  const driftCheck = (srcAbs, distRel, label) => {
    const distPath = resolve(distDir, distRel);
    if (!existsSync(srcAbs)) {
      if (existsSync(distPath)) failures.push(`dist/${distRel}: stale copy without source ${label}`);
      return;
    }
    if (!existsSync(distPath)) return;
    if (sha256OfFile(srcAbs) !== sha256OfFile(distPath)) {
      failures.push(`dist/${distRel}: drift from ${label}`);
    }
  };
  // Transformed files: dist index.html must equal the deterministic build
  // transform (inlineIcons) of the ledgered source, on both sites (P2-1r).
  const htmlDriftCheck = (srcRel, distRel) => {
    const srcPath = resolve(rootDir, srcRel);
    const distPath = resolve(distDir, distRel);
    if (!existsSync(srcPath)) {
      if (existsSync(distPath)) failures.push(`dist/${distRel}: stale copy without source ${srcRel}`);
      return;
    }
    if (!existsSync(distPath)) return;
    let expected;
    try {
      expected = crypto
        .createHash('sha256')
        .update(inlineIcons(readFileSync(srcPath, 'utf8')), 'utf8')
        .digest('hex');
    } catch (err) {
      failures.push(`dist/${distRel}: built-transform check failed for ${srcRel}: ${err.message}`);
      return;
    }
    if (expected !== sha256OfFile(distPath)) {
      failures.push(`dist/${distRel}: drift from ${srcRel} (built transform)`);
    }
  };
  htmlDriftCheck('src/public/index.html', 'public-site/index.html');
  htmlDriftCheck('src/private/index.html', 'private-site/index.html');
  // Transformed file: dist sw.js must equal the source with its CACHE_NAME
  // digest-stamped over the built shell assets (qqz C2), and the declared
  // SHELL_ASSETS list must match the shared list used for the digest.
  const swSrcPath = resolve(rootDir, 'src/public/sw.js');
  const swDistPath = resolve(distDir, 'public-site/sw.js');
  if (existsSync(swSrcPath) && existsSync(swDistPath)) {
    try {
      const swSrc = readFileSync(swSrcPath, 'utf8');
      if (JSON.stringify(swShellListFromSource(swSrc)) !== JSON.stringify(SW_SHELL_ASSETS)) {
        failures.push('dist/public-site/sw.js: SHELL_ASSETS drift from tools/sw-cache.mjs list');
      }
      const swPairs = [];
      let swMissing = false;
      for (const rel of SW_SHELL_ASSETS.filter((r) => r !== './')) {
        const p = resolve(distDir, 'public-site', rel);
        if (!existsSync(p)) {
          failures.push(`dist/public-site/${rel}: missing for SW digest check`);
          swMissing = true;
        } else {
          swPairs.push([rel, readFileSync(p)]);
        }
      }
      if (!swMissing) {
        const expectedSw = crypto
          .createHash('sha256')
          .update(stampSwCacheName(swSrc, computeSwDigest(swPairs).slice(0, 16)), 'utf8')
          .digest('hex');
        if (expectedSw !== sha256OfFile(swDistPath)) {
          failures.push('dist/public-site/sw.js: drift from src/public/sw.js (built sw-cache stamp)');
        }
      }
    } catch (err) {
      failures.push(`dist/public-site/sw.js: built-transform check failed for src/public/sw.js: ${err.message}`);
    }
  }
  for (const [srcRel, distRel] of DIST_COPY_PAIRS) {
    driftCheck(resolve(rootDir, srcRel), distRel, srcRel);
  }
  const globeSrcRoot = resolve(rootDir, 'src/public/globe');
  for (const f of walkFiles(globeSrcRoot)) {
    const rel = relative(globeSrcRoot, f).replace(/\\/g, '/');
    if (rel === 'globe.mjs') continue;
    driftCheck(f, `public-site/globe/${rel}`, `src/public/globe/${rel}`);
  }
  for (const f of walkFiles(dataPublic)) {
    const rel = relative(dataPublic, f).replace(/\\/g, '/');
    driftCheck(f, `public-site/public/${rel}`, `public/${rel}`);
  }
  if (!isLive) {
    driftCheck(
      resolve(rootDir, 'src/public/pinned-key.mjs'),
      'public-site/pinned-key.mjs',
      'src/public/pinned-key.mjs',
    );
    driftCheck(
      resolve(rootDir, 'src/public/pinned-key.mjs'),
      'private-site/pinned-key.mjs',
      'src/public/pinned-key.mjs',
    );
  }
  return failures;
}

export async function runReleaseHygiene({ updateProvenance = false } = {}) {
  const failures = [];

  // 1. Verify the only runtime npm dependencies are the pinned globe renderer and icon set
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const runtimeDeps = Object.entries(pkg.dependencies || {}).map(([name, version]) => `${name}@${version}`);
  const unexpected = runtimeDeps.filter((d) => d !== 'maplibre-gl@6.22.0' && d !== 'lucide-static@1.93.0');
  if (unexpected.length > 0) {
    failures.push(`Runtime dependencies forbidden by constitution: ${unexpected.join(', ')}`);
  }

  // 2. Scan every file git would include (tracked or untracked and not ignored) + built dist/
  failures.push(...scanRepoFiles(ROOT));

  for (const dir of [resolve(ROOT, 'dist/public-site'), resolve(ROOT, 'dist/private-site')]) {
    for (const f of walkFiles(dir)) {
      const rel = relative(ROOT, f).replace(/\\/g, '/');
      const text = readFileSync(f, 'utf8');
      failures.push(...scanTextForViolations(text, rel, { checkEmails: true }));
    }
  }

  // 3. Measure gzipped sizes on dist/public-site
  let publicJsGzipBytes = 0;
  let globeGzipBytes = 0;
  const pubDist = resolve(ROOT, 'dist/public-site');
  if (existsSync(pubDist)) {
    for (const f of walkFiles(pubDist)) {
      const rel = relative(pubDist, f).replace(/\\/g, '/');
      if (rel.startsWith('vendor/') || (rel.startsWith('globe/') && rel.endsWith('.json'))) {
        globeGzipBytes += gzipSync(readFileSync(f)).byteLength;
      } else if (f.endsWith('.mjs') || f.endsWith('.js')) {
        publicJsGzipBytes += gzipSync(readFileSync(f)).byteLength;
      }
    }
  }
  // Missing dist/ is reported by the step-4b inventory assertion below.

  // 4. Verify 100% shipped asset provenance ledger coverage
  const prov = verifyProvenanceLedger({ write: updateProvenance });
  if (!prov.ok) failures.push(prov.error);

  // 4b. Assert the actual dist/ inventory against the build allow-list
  failures.push(...distInventoryFailures({ distDir: resolve(ROOT, 'dist') }));

  // 5. Known-Bad Negative Controls (§6.3) + Positive Control — counted dynamically!
  let negativeControlsPassed = 0;
  const negativeControlsTotal = 6;

  // Samples assembled from fragments: this file is scanned too (qqz P1-5a),
  // so no sample may appear as a contiguous literal in the source.
  const bs = '\\';
  const negHostSamples = [
    `const p = "c:${bs}${bs}users${bs}${bs}bob${bs}${bs}file.txt";`,
    `const q = "D:/${'VSCode'}/OmniScope/x";`,
    `const r = "/home/${'alice'}/secret";`,
    `const s = "E:${bs}data${bs}file.txt";`,
    `const t = "${bs}${bs}server${bs}share${bs}file.txt";`,
    `const u = "/home/${'alice'}";`,
    `const v = "${'\\' + 'u0044:/VSCode/OmniScope/x'}";`,
    `const w = ${['"D:/"', '"VSCode/OmniScope/x"'].join(' + ')};`,
  ];
  if (negHostSamples.every((s) => scanTextForViolations(s, 'neg-host').length > 0)) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: host-path scanner missed one or more path variants');
  }

  if (scanTextForViolations(`const tok = "github_pat_${'1234567890abcdefghij'}";`, 'neg-pat').length > 0) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: secret scanner missed github_pat_ token');
  }

  const negSecretSamples = [
    `const a = "xoxb-${'1234567890abcdefghij'}";`,
    `${['aws_secret', 'access_key'].join('_')} = '${'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'}'`,
  ];
  if (negSecretSamples.every((s) => scanTextForViolations(s, 'neg-secret').length > 0)) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: secret scanner missed Slack/AWS secret variants');
  }

  const negEmailSamples = [`contact: ${'owner@'}private-domain.net`, `contact: ${'alice@private-domain'}${'[.]net'}`];
  if (negEmailSamples.every((s) => scanTextForViolations(s, 'neg-email', { checkEmails: true }).length > 0)) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: email scanner missed personal email');
  }

  const negHookSamples = [
    `window.${'__APP'}${'_TEST__'} = { seed: 1 };`,
    `window.${'__app'}${'_test__'} = { seed: 1 };`,
  ];
  if (negHookSamples.every((s) => scanTextForViolations(s, 'neg-hook').length > 0)) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: test-hook scanner missed forbidden hook');
  }

  // Cryptographic positive + negative control (proves valid signature passes AND tampered fails!)
  const kp = generateAuthorityKeyPair('neg_ctrl_k1');
  const pinned = { [kp.keyId]: kp.publicKeyRaw.toString('hex') };
  const signed = signAuthorityStatement(
    {
      schema: 3,
      spec: 'OS-1.0-rc8',
      keyId: kp.keyId,
      epoch: 0,
      state: 'suspended',
      issued: '2030-01-01T11:00:00Z',
      validUntil: '2030-01-03T11:00:00Z',
      epochChainComplete: true,
      epochChain: [],
      suspensionReason: 'Test',
    },
    kp.privateKey,
  );
  const validCheck = await verifyAuthorityWebCrypto(JSON.stringify(signed), pinned, '2030-01-01T12:00:00Z');
  const tamperedCheck = await verifyAuthorityWebCrypto(
    JSON.stringify({ ...signed, suspensionReason: 'Tampered' }),
    pinned,
    '2030-01-01T12:00:00Z',
  );
  if (validCheck.ok && !tamperedCheck.ok) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: Ed25519 verifier failed positive/negative signature pair');
  }

  const pubDigest = existsSync(pubDist) ? computeDirectoryDigest(pubDist) : null;
  const privDist = resolve(ROOT, 'dist/private-site');
  const privDigest = existsSync(privDist) ? computeDirectoryDigest(privDist) : null;

  return {
    ok: failures.length === 0,
    failures,
    warnings: budgetWarnings({ publicJsGzipBytes, globeGzipBytes }),
    runtimeDependencyCount: runtimeDeps.length,
    publicJsGzipBytes,
    globeGzipBytes,
    provenanceFileCount: prov.count ?? 0,
    negativeControlsPassed,
    negativeControlsTotal,
    artifacts: {
      publicSite: pubDigest,
      privateSite: privDigest,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const update = process.argv.includes('--update-provenance');
  const res = await runReleaseHygiene({ updateProvenance: update });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
