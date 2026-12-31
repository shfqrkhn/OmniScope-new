import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { budgetWarnings, scanRepoFiles } from '../../tools/verify-release-hygiene.mjs';

test('hygiene scans untracked files, not only tracked ones', () => {
  const root = mkdtempSync(join(tmpdir(), 'hygiene-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: root });
    writeFileSync(join(root, '.gitignore'), 'ignored.txt\n');
    // Assembled so that this test file does not trip the scanner itself.
    const hostPath = ['const p = "D:', 'VSCode', 'Example', 'x";'].join('/');
    writeFileSync(join(root, 'planted.mjs'), hostPath);
    writeFileSync(join(root, 'ignored.txt'), hostPath);
    assert.deepEqual(scanRepoFiles(root), ['planted.mjs: contains local host path']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('over-budget sizes are reported as warnings until the optimization phase', () => {
  assert.deepEqual(budgetWarnings({ publicJsGzipBytes: 1, globeGzipBytes: 1 }), []);
  assert.equal(budgetWarnings({ publicJsGzipBytes: 150 * 1024 + 1, globeGzipBytes: 900 * 1024 + 1 }).length, 2);
});
