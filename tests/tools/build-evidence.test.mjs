import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { provenanceStatement } from '../../tools/build-evidence.mjs';

test('provenance lists every built file with its digest and the source commit', () => {
  const distDir = mkdtempSync(join(tmpdir(), 'omniscope-prov-'));
  writeFileSync(join(distDir, 'a.txt'), 'abc');
  try {
    const s = provenanceStatement({ distDir, commit: 'c0ffee', clean: false, lockfileSha256: 'beef' });
    assert.deepEqual(s.subject, [
      { name: 'a.txt', digest: { sha256: createHash('sha256').update('abc').digest('hex') } },
    ]);
    assert.equal(s.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit, 'c0ffee');
    assert.equal(s.predicate.buildDefinition.internalParameters.workingTreeClean, false);
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});
