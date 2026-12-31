/**
 * Builds the release twice into separate temporary directories and compares every file.
 * Same machine, same checkout, same toolchain: this catches build output that varies from run
 * to run (times, random IDs, build paths). It does not show that another machine gets the same bytes.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDualOriginRelease } from './build-release.mjs';

function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'));
}

export function compareDirectories(first, second) {
  const a = new Set(listFiles(first));
  const b = new Set(listFiles(second));
  const differences = [];
  for (const rel of [...new Set([...a, ...b])].sort()) {
    if (!b.has(rel)) differences.push(`missing: ${rel}`);
    else if (!a.has(rel)) differences.push(`added: ${rel}`);
    else if (!readFileSync(join(first, rel)).equals(readFileSync(join(second, rel))))
      differences.push(`changed: ${rel}`);
  }
  return differences;
}

export function verifyReproducibleBuild() {
  const root = mkdtempSync(join(tmpdir(), 'omniscope-build-'));
  try {
    const first = join(root, 'first');
    const second = join(root, 'second');
    buildDualOriginRelease({ distDir: first });
    buildDualOriginRelease({ distDir: second });
    return { differences: compareDirectories(first, second), fileCount: listFiles(first).length };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { differences, fileCount } = verifyReproducibleBuild();
  if (differences.length) {
    console.error(`Builds differ:\n  ${differences.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`Two builds identical (${fileCount} files).`);
}
