/**
 * Generates an Extended Platform Release Evidence Receipt per Bible v4.6.1 §3.3C.
 * NEVER hardcodes 'PASS': every run row is read from tmp/runs/<runId>.json and MUST
 * match the current clean gitCommitSha AND exact dist/ releaseArtifactSha256 AND pass hygiene.
 */
import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getWorkspaceBinding } from './run-record.mjs';
import { runReleaseHygiene } from './verify-release-hygiene.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function sha256File(path) {
  return existsSync(path) ? crypto.createHash('sha256').update(readFileSync(path)).digest('hex') : null;
}

function loadBoundRun(runId, expectedCommit, expectedArtifact) {
  const p = resolve(ROOT, 'tmp/runs', `${runId}.json`);
  if (!existsSync(p)) {
    return { runId, status: 'NOT_RUN', reason: 'Run record file missing' };
  }
  const rec = JSON.parse(readFileSync(p, 'utf8'));
  if (rec.gitCommitSha !== expectedCommit) {
    return { ...rec, status: 'STALE', reason: `Commit mismatch (${rec.gitCommitSha} != ${expectedCommit})` };
  }
  if (rec.testedArtifactSha256 !== expectedArtifact) {
    return { ...rec, status: 'STALE', reason: 'dist/ artifact SHA-256 mismatch' };
  }
  return rec;
}

export async function generateReleaseReceipt({ requireAllPass = true } = {}) {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
  const binding = getWorkspaceBinding();
  const lockfileSha256 = sha256File(resolve(ROOT, 'package-lock.json'));
  const provenanceSha256 = sha256File(resolve(ROOT, 'assets/PROVENANCE.csv'));
  const hygiene = await runReleaseHygiene();

  const requiredRunIds = [
    'node-suite',
    'stryker-core-mutation',
    'chromium-mcp-qa',
    'webkit-mcp-qa',
    'r08-privacy',
    'p4-suspension',
    'lighthouse-matrix-chaos',
  ];

  const runs = requiredRunIds.map((id) => loadBoundRun(id, binding.gitCommitSha, binding.artifactSha256));
  const strykerRun = runs.find((r) => r.runId === 'stryker-core-mutation');
  const lhRun = runs.find((r) => r.runId === 'lighthouse-matrix-chaos');
  const allRunsPassed = runs.every((r) => r.status === 'PASS');
  const receiptOk = binding.workingTreeClean && hygiene.ok && Boolean(binding.artifactSha256) && allRunsPassed;

  const receipt = {
    schemaVersion: '2.2',
    generatedAtUtc: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    productKind: 'app',
    productName: 'OmniScope',
    specVersion: 'OS-1.0-rc8',
    appVersion: pkg.version,
    targetPlatform: 'web',
    buildVariant: binding.buildVariant,
    gitCommitSha: binding.gitCommitSha,
    workingTreeClean: binding.workingTreeClean,
    lockfileSha256,
    provenanceSha256,
    releaseArtifactSha256: binding.artifactSha256,
    artifacts: {
      publicSite: binding.publicSite,
      privateSite: binding.privateSite,
      publicJsGzipBytes: hygiene.publicJsGzipBytes,
      runtimeDependencyCount: hygiene.runtimeDependencyCount,
    },
    qualityMetrics: {
      mutationScorePct: strykerRun?.details?.mutationScorePct ?? null,
      mutatedFiles: strykerRun?.details?.mutatedFiles ?? [],
      lighthousePublic: lhRun?.details?.lighthousePublic ?? null,
      lighthousePrivate: lhRun?.details?.lighthousePrivate ?? null,
      viewportAndChaos: lhRun?.details?.matrix ?? null,
      releaseHygieneOk: hygiene.ok,
      hygieneFailures: hygiene.failures,
      negativeControlsPassed: hygiene.negativeControlsPassed,
      negativeControlsTotal: hygiene.negativeControlsTotal,
    },
    runs,
    untestedGaps: [
      'Physical Android Chrome and iOS Safari handset runs (device lab not connected)',
      'Live human screen-reader audit with NVDA / VoiceOver / TalkBack',
      'Owner/legal sign-off on third-party redistribution terms (docs/operations/source-rights-register.md)',
      'Multi-day P7 human usefulness comparison against existing workflows',
    ],
    approvalScope: 'local-mcp-candidate-only-no-public-publication',
    overallStatus: receiptOk ? 'PASS' : 'HOLD',
  };

  mkdirSync(resolve(ROOT, 'tmp'), { recursive: true });
  const outPath = resolve(ROOT, 'tmp/release-receipt-web.json');
  writeFileSync(outPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  if (requireAllPass && !receiptOk) {
    throw new Error(
      `Receipt HOLD: workingTreeClean=${binding.workingTreeClean} hygieneOk=${hygiene.ok} runs=${runs.map((r) => `${r.runId}:${r.status}`).join(', ')}`,
    );
  }
  return { outPath, receipt };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const allowHold = process.argv.includes('--allow-hold');
  const { outPath, receipt } = await generateReleaseReceipt({ requireAllPass: !allowHold });
  console.log(
    `Wrote bound release receipt (${receipt.overallStatus}): ${outPath} commit=${receipt.gitCommitSha.slice(0, 7)} artifact=${receipt.releaseArtifactSha256?.slice(0, 16)}...`,
  );
}
