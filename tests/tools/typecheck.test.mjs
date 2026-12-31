// G4: the shipped and tool sources pass TypeScript checkJs, and the gate really rejects a type error.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const run = (project) => spawnSync(process.execPath, [tsc, '-p', project], { cwd: root, encoding: 'utf8' });

test('project sources type-check', () => {
  const r = run('tsconfig.json');
  assert.equal(r.status, 0, r.stdout);
});

test('a planted type error is rejected', () => {
  const dir = mkdtempSync(join(root, 'tests', '.tsc-plant-'));
  try {
    writeFileSync(join(dir, 'planted.mjs'), "/** @type {number} */\nexport const n = 'text';\n");
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({ extends: '../../tsconfig.json', include: ['planted.mjs'] }),
    );
    const r = run(join(dir, 'tsconfig.json'));
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /TS2322/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
