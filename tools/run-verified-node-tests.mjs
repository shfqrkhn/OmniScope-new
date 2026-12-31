/**
 * Runs the full Node unit/property/privacy/loopback test suite and writes
 * a commit- and dist-artifact-bound run record under tmp/runs/node-suite.json.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeRunRecord } from './run-record.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dirs = ['domain', 'schema3', 'client', 'publisher', 'privacy', 'private', 'property', 'tools', 'public', 'e2e'];
const testFiles = [];
for (const d of dirs) {
  const dirPath = resolve(ROOT, 'tests', d);
  for (const f of readdirSync(dirPath).sort()) {
    if (f.endsWith('.test.mjs')) testFiles.push(join('tests', d, f));
  }
}

const proc = spawnSync(process.execPath, ['--test', ...testFiles], {
  cwd: ROOT,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
});
process.stdout.write(proc.stdout || '');
process.stderr.write(proc.stderr || '');

const passMatch = (proc.stdout || '').match(/pass\s+(\d+)/);
const failMatch = (proc.stdout || '').match(/fail\s+(\d+)/);
const passed = passMatch ? Number(passMatch[1]) : 0;
const failed = failMatch ? Number(failMatch[1]) : 1;
const ok = proc.status === 0 && failed === 0 && passed > 0;

writeRunRecord('node-suite', {
  status: ok ? 'PASS' : 'FAIL',
  executionKind: 'node-local',
  details: { passed, failed, testFileCount: testFiles.length },
});

if (!ok) process.exit(1);
