/**
 * Shared artifact-bound QA run recorder (writes tmp/runs/<runId>.json).
 * Every QA runner binds its observed PASS/FAIL outcome to the exact git HEAD commit
 * and the exact SHA-256 digest of built dist/public-site + dist/private-site.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeDirectoryDigest } from './verify-release-hygiene.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export function getWorkspaceBinding() {
  const gitCommitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const workingTreeClean = dirty.length === 0;

  const pubDist = resolve(ROOT, 'dist/public-site');
  const privDist = resolve(ROOT, 'dist/private-site');
  let artifactSha256 = null;
  let publicSite = null;
  let privateSite = null;
  let buildVariant = 'unknown';

  if (existsSync(pubDist) && existsSync(privDist)) {
    publicSite = computeDirectoryDigest(pubDist);
    privateSite = computeDirectoryDigest(privDist);
    artifactSha256 = crypto
      .createHash('sha256')
      .update(`public:${publicSite.sha256}\nprivate:${privateSite.sha256}\n`)
      .digest('hex');
    const pinnedPath = resolve(pubDist, 'pinned-key.mjs');
    if (existsSync(pinnedPath)) {
      const pinnedSrc = readFileSync(pinnedPath, 'utf8');
      buildVariant = pinnedSrc.includes("CLOCK_MODE = 'fixture'") ? 'fixture-web' : 'live-dry-run-web';
    }
  }
  return { gitCommitSha, workingTreeClean, artifactSha256, publicSite, privateSite, buildVariant };
}

export function writeRunRecord(runId, { status, executionKind, browserEngine = null, details = {} }) {
  const binding = getWorkspaceBinding();
  const record = {
    runId,
    status,
    platform: 'web',
    executionKind,
    ...(browserEngine ? { browserEngine } : {}),
    buildVariant: binding.buildVariant,
    gitCommitSha: binding.gitCommitSha,
    workingTreeClean: binding.workingTreeClean,
    testedArtifactSha256: binding.artifactSha256,
    timestampUtc: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    details,
  };
  const runsDir = resolve(ROOT, 'tmp/runs');
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(resolve(runsDir, `${runId}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return record;
}
