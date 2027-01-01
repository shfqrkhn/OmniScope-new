/**
 * Runs Stryker core mutation testing across domain, crypto, schema3, and sync-core
 * modules and writes a commit- and dist-artifact-bound run record under
 * tmp/runs/stryker-core-mutation.json.
 * stryker.config.json sets inPlace:true — Stryker 10's sandbox tsconfig
 * preprocessor calls ts.parseConfigFileTextToJson, removed in TypeScript 7;
 * inPlace skips that rewrite (our tsconfig has no extends/references).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeRunRecord } from './run-record.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const strykerBin = resolve(ROOT, 'node_modules/@stryker-mutator/core/bin/stryker.js');

const proc = spawnSync(process.execPath, [strykerBin, 'run'], {
  cwd: ROOT,
  stdio: 'inherit',
});

let mutationScorePct = null;
let killed = 0;
let total = 0;
let mutatedFiles = [];

const reportPath = resolve(ROOT, 'tmp/stryker-report.json');
// Only read report after a clean Stryker exit (never mix exit failure with a stale report file).
if (proc.status === 0 && existsSync(reportPath)) {
  const raw = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (raw?.files) {
    mutatedFiles = Object.keys(raw.files).sort();
    for (const f of Object.values(raw.files)) {
      for (const m of f.mutants || []) {
        if (m.status === 'Ignored' || m.status === 'CompileError') continue;
        total++;
        if (m.status === 'Killed' || m.status === 'Timeout') killed++;
      }
    }
    mutationScorePct = total > 0 ? +((killed / total) * 100).toFixed(2) : null;
  }
}

const ok = proc.status === 0 && mutationScorePct !== null && mutationScorePct >= 85;
writeRunRecord('stryker-core-mutation', {
  status: ok ? 'PASS' : 'FAIL',
  executionKind: 'node-local',
  details: { mutationScorePct, killed, total, mutatedFiles },
});

if (!ok) process.exit(1);
