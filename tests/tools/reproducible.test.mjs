import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { compareDirectories, verifyReproducibleBuild } from '../../tools/verify-reproducible.mjs';

test('two builds of the same checkout are byte-identical', () => {
  const res = verifyReproducibleBuild();
  assert.deepEqual(res.differences, []);
  assert.ok(res.fileCount > 0);
});

test('a changed, missing or added file is reported', () => {
  const root = mkdtempSync(join(tmpdir(), 'omniscope-repro-'));
  const a = join(root, 'a');
  const b = join(root, 'b');
  mkdirSync(join(a, 'x'), { recursive: true });
  mkdirSync(join(b, 'x'), { recursive: true });
  writeFileSync(join(a, 'x', 'same.txt'), 'one');
  writeFileSync(join(b, 'x', 'same.txt'), 'one');
  writeFileSync(join(a, 'changed.txt'), 'one');
  writeFileSync(join(b, 'changed.txt'), 'two');
  writeFileSync(join(a, 'gone.txt'), 'one');
  writeFileSync(join(b, 'new.txt'), 'one');
  try {
    assert.deepEqual(compareDirectories(a, b), ['changed: changed.txt', 'missing: gone.txt', 'added: new.txt']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
