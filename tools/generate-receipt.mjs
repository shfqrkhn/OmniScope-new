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

const MAX_RUN_AGE_MS = 24 * 3600 * 1000;
const EXPECTED_ENGINE = { 'chromium-mcp-qa': 'chromium', 'webkit-mcp-qa': 'webkit' };
const EXPECTED_EXECUTION_KIND = { 'node-suite': 'node-local', 'stryker-core-mutation': 'node-local' };
const DUAL_ENGINE_RUNS = new Set(['practice-flow', 'storage-budget']);

export function loadBoundRun(
  runId,
  expectedCommit,
  expectedArtifact,
  { expectedVariant = null, nowMs = Date.now(), rootDir = ROOT } = {},
) {
  const p = resolve(rootDir, 'tmp/runs', `${runId}.json`);
  if (!existsSync(p)) {
    return { runId, status: 'NOT_RUN', reason: 'Run record file missing' };
  }
  let rec;
  try {
    rec = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return { runId, status: 'STALE', reason: 'Run record unreadable' };
  }
  const stale = (reason) => ({
    runId,
    status: 'STALE',
    reason,
    gitCommitSha: rec.gitCommitSha ?? null,
    testedArtifactSha256: rec.testedArtifactSha256 ?? null,
    timestampUtc: rec.timestampUtc ?? null,
  });
  if (rec.runId !== runId) {
    return stale(`Run record runId mismatch (${rec.runId} != ${runId})`);
  }
  const expectedKind = EXPECTED_EXECUTION_KIND[runId] ?? 'browser';
  if (rec.executionKind !== undefined && rec.executionKind !== expectedKind) {
    return stale(`Execution kind mismatch for ${runId} (${rec.executionKind} != ${expectedKind})`);
  }
  if (rec.gitCommitSha !== expectedCommit) {
    return stale(`Commit mismatch (${rec.gitCommitSha} != ${expectedCommit})`);
  }
  if (rec.testedArtifactSha256 !== expectedArtifact) {
    return stale('dist/ artifact SHA-256 mismatch');
  }
  if (rec.workingTreeClean !== true) {
    return stale('Run was recorded on a dirty working tree');
  }
  if (expectedVariant && rec.buildVariant !== expectedVariant) {
    return stale(`Build variant mismatch (${rec.buildVariant} != ${expectedVariant})`);
  }
  const ts = Date.parse(rec.timestampUtc);
  if (!Number.isFinite(ts) || ts > nowMs + 60_000 || nowMs - ts > MAX_RUN_AGE_MS) {
    return stale('Run record timestamp outside the 24h freshness window');
  }
  const expectedEngine = EXPECTED_ENGINE[runId];
  if (expectedEngine && rec.browserEngine !== expectedEngine) {
    return stale(`Browser engine mismatch for ${runId}`);
  }
  if (DUAL_ENGINE_RUNS.has(runId)) {
    const engines = rec.details?.engines;
    if (!Array.isArray(engines) || !engines.includes('chromium') || !engines.includes('webkit')) {
      return stale(`Dual-engine record ${runId} must list chromium and webkit in details.engines`);
    }
  }
  if (
    runId === 'stryker-core-mutation' &&
    !(typeof rec.details?.mutationScorePct === 'number' && rec.details.mutationScorePct >= 85)
  ) {
    return stale('Mutation score below the 85% gate');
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
    'practice-flow',
    'readable-text',
    'place-context',
    'globe-view',
    'ui-modernization',
    'storage-budget',
    'lighthouse-matrix-chaos',
  ];

  const runs = requiredRunIds.map((id) =>
    loadBoundRun(id, binding.gitCommitSha, binding.artifactSha256, { expectedVariant: binding.buildVariant }),
  );
  const strykerRun = runs.find((r) => r.runId === 'stryker-core-mutation');
  const lhRun = runs.find((r) => r.runId === 'lighthouse-matrix-chaos');
  const allRunsPassed = runs.every((r) => r.status === 'PASS');
  const receiptOk = binding.workingTreeClean && hygiene.ok && Boolean(binding.artifactSha256) && allRunsPassed;
  // Alpha evidence may PASS with disclosed budget gaps (constitution rule 4
  // order), but the public-release gate stays HOLD until size/performance
  // targets are actually met — PASS never silently implies release-ready (C3).
  const missedRaw = lhRun?.details?.missedTargets;
  const missedTargets = Array.isArray(missedRaw) ? missedRaw : missedRaw ? [missedRaw] : [];
  const perfGateOk = hygiene.warnings.length === 0 && missedTargets.length === 0;
  const publicReleaseStatus = receiptOk && perfGateOk ? 'READY' : 'HOLD';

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
      globeGzipBytes: hygiene.globeGzipBytes,
      runtimeDependencyCount: hygiene.runtimeDependencyCount,
    },
    publicReleaseStatus,
    perfGate: {
      ok: perfGateOk,
      hygieneWarnings: hygiene.warnings,
      lighthouseMissedTargets: missedTargets,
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
