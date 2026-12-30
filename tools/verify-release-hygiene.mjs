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

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const HOST_PATH_RE = /(?:[a-z]:[\\/]+(?:users|vscode)[\\/]|\/(?:users|home)\/[a-z0-9._-]+\/)/i;
const SECRET_RE =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})/;
const EMAIL_RE =
  /\b[A-Za-z0-9._%+-]+@(?!example\.com\b|example\.org\b|users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const FORBIDDEN_TEST_HOOK_RE = /\b(?:__GAME_TEST__|__APP_TEST__|isTesting\s*:\s*true)\b/;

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

export function scanTextForViolations(text, label, { checkEmails = false } = {}) {
  const issues = [];
  if (HOST_PATH_RE.test(text)) issues.push(`${label}: contains local host path`);
  if (SECRET_RE.test(text)) issues.push(`${label}: contains private key or secret pattern`);
  if (FORBIDDEN_TEST_HOOK_RE.test(text)) issues.push(`${label}: contains forbidden test hook`);
  if (checkEmails && EMAIL_RE.test(text)) issues.push(`${label}: contains potential email PII`);
  return issues;
}

export function scanRepoFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  const issues = [];
  for (const rel of listed.split(/\r?\n/).filter(Boolean)) {
    if (rel === 'tools/verify-release-hygiene.mjs' || rel === 'package-lock.json') continue;
    const full = resolve(root, rel);
    if (!existsSync(full) || statSync(full).isDirectory()) continue;
    const text = readFileSync(full, 'utf8');
    // Enforce email PII scanning strictly on shipped src/ & docs/ (exclude third-party test fixture strings)
    const checkEmails = rel.startsWith('src/') || rel.startsWith('docs/') || rel === 'README.md';
    issues.push(...scanTextForViolations(text, rel, { checkEmails }));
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

/**
 * Shipped asset provenance ledger covering 100% of files shipped into dist/public-site
 * and dist/private-site (mapped back to their canonical source files + dist output).
 */
export function verifyProvenanceLedger({ write = false } = {}) {
  const shippedSourceRelPaths = [
    'src/domain/selection.mjs',
    'src/schema3/jcs.mjs',
    'src/schema3/validate-core.mjs',
    'src/schema3/web-verify.mjs',
    'src/client/storage.mjs',
    'src/client/sync-core.mjs',
    'src/client/web-sync.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
    'node_modules/maplibre-gl/dist/maplibre-gl.css',
    'node_modules/maplibre-gl/LICENSE.txt',
    'node_modules/lucide-static/LICENSE',
    ...walkFiles(resolve(ROOT, 'src/public')).map((f) => relative(ROOT, f).replace(/\\/g, '/')),
    ...walkFiles(resolve(ROOT, 'src/private')).map((f) => relative(ROOT, f).replace(/\\/g, '/')),
  ];
  const uniquePaths = [...new Set(shippedSourceRelPaths)].sort();
  const header =
    'assetPath,creatorOrTool,sourceUrl,licenceSpdx,commercialRightsVerified,attributionText,aiAssistedFlag,sha256';
  const provPath = resolve(ROOT, 'assets/PROVENANCE.csv');

  if (write) {
    const rows = [header];
    for (const rel of uniquePaths) {
      const sha = crypto
        .createHash('sha256')
        .update(readFileSync(resolve(ROOT, rel)))
        .digest('hex');
      if (rel.startsWith('src/public/globe/') && rel.endsWith('.json')) {
        rows.push(
          `${rel},Natural Earth via world-atlas 2.0.2,https://github.com/topojson/world-atlas,ISC,true,Made with Natural Earth (public domain),false,${sha}`,
        );
        continue;
      }
      if (rel.startsWith('node_modules/maplibre-gl/')) {
        rows.push(
          `${rel},MapLibre contributors,https://github.com/maplibre/maplibre-gl-js,BSD-3-Clause,true,Copyright MapLibre contributors,false,${sha}`,
        );
        continue;
      }
      if (rel.startsWith('node_modules/lucide-static/')) {
        rows.push(
          `${rel},Lucide Icons and Contributors,https://github.com/lucide-icons/lucide,ISC,true,Copyright Lucide Icons and Contributors,false,${sha}`,
        );
        continue;
      }
      const note = rel.startsWith('src/public/public/')
        ? 'OmniScope synthetic fixture envelope (non-production)'
        : 'OmniScope original cleanroom source';
      rows.push(`${rel},OmniScope cleanroom,internal,MIT,true,${note},true,${sha}`);
    }
    mkdirSync(resolve(ROOT, 'assets'), { recursive: true });
    writeFileSync(provPath, `${rows.join('\n')}\n`, 'utf8');
  }

  if (!existsSync(provPath)) {
    return { ok: false, error: 'Missing assets/PROVENANCE.csv' };
  }
  const lines = readFileSync(provPath, 'utf8').replace(/\r\n/g, '\n').trim().split('\n');
  if (lines[0] !== header) {
    return { ok: false, error: 'assets/PROVENANCE.csv header mismatch' };
  }
  const recorded = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    if (cols.length !== 8) return { ok: false, error: `Malformed provenance row ${i + 1}` };
    const [assetPath, , , licenceSpdx, rightsVerified, , , sha256] = cols;
    if (!licenceSpdx || rightsVerified !== 'true' || !/^[0-9a-f]{64}$/.test(sha256)) {
      return { ok: false, error: `Invalid provenance metadata on ${assetPath}` };
    }
    recorded.set(assetPath, sha256);
  }
  for (const rel of uniquePaths) {
    const expectedSha = recorded.get(rel);
    if (!expectedSha) return { ok: false, error: `Shipped file missing from assets/PROVENANCE.csv: ${rel}` };
    const actualSha = crypto
      .createHash('sha256')
      .update(readFileSync(resolve(ROOT, rel)))
      .digest('hex');
    if (actualSha !== expectedSha) {
      return { ok: false, error: `SHA-256 drift on ${rel} in assets/PROVENANCE.csv` };
    }
  }
  if (recorded.size !== uniquePaths.length) {
    return { ok: false, error: 'assets/PROVENANCE.csv contains stale/extra entries' };
  }
  return { ok: true, count: uniquePaths.length };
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
  } else {
    failures.push('dist/public-site missing — run `node tools/build-release.mjs` first');
  }

  // 4. Verify 100% shipped asset provenance ledger coverage
  const prov = verifyProvenanceLedger({ write: updateProvenance });
  if (!prov.ok) failures.push(prov.error);

  // 5. Known-Bad Negative Controls (§6.3) + Positive Control — counted dynamically!
  let negativeControlsPassed = 0;
  const negativeControlsTotal = 5;

  const negHostSamples = [
    'const p = "c:\\\\users\\\\bob\\\\file.txt";',
    'const q = "D:/VSCode/OmniScope/x";',
    'const r = "/home/alice/secret";',
  ];
  if (negHostSamples.every((s) => scanTextForViolations(s, 'neg-host').length > 0)) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: host-path scanner missed one or more path variants');
  }

  if (scanTextForViolations('const tok = "github_pat_1234567890abcdefghij";', 'neg-pat').length > 0) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: secret scanner missed github_pat_ token');
  }

  if (scanTextForViolations('contact: owner@private-domain.net', 'neg-email', { checkEmails: true }).length > 0) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: email scanner missed personal email');
  }

  if (scanTextForViolations('window.__APP_TEST__ = { seed: 1 };', 'neg-hook').length > 0) {
    negativeControlsPassed++;
  } else {
    failures.push('Negative control FAILED: test-hook scanner missed __APP_TEST__');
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
