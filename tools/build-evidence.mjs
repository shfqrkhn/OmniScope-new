/**
 * Writes tmp/evidence/: a CycloneDX SBOM of the runtime dependencies, an OSV scan of the whole
 * lockfile, and an unsigned provenance statement for the files in dist/.
 *
 * The scan uses a locally downloaded OSV database, so no package list is sent to a server.
 * The provenance statement is not signed: it records what was built, it does not prove who built it.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'tmp', 'evidence');
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

export function provenanceStatement({ distDir, commit, clean, lockfileSha256 }) {
  const subject = readdirSync(distDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort()
    .map((path) => ({ name: relative(distDir, path).replaceAll('\\', '/'), digest: { sha256: sha256(path) } }));
  return {
    _type: 'https://in-toto.io/Statement/v1',
    subject,
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: 'omniscope:npm-run-build-release',
        externalParameters: { command: 'npm run build:release' },
        internalParameters: { node: process.version, workingTreeClean: clean },
        resolvedDependencies: [
          { uri: 'git:HEAD', digest: { gitCommit: commit } },
          { uri: 'package-lock.json', digest: { sha256: lockfileSha256 } },
        ],
      },
      runDetails: { builder: { id: 'omniscope:local-unsigned' } },
    },
  };
}

function main() {
  mkdirSync(OUT, { recursive: true });
  const npmCli = process.env.npm_execpath;
  if (!npmCli) throw new Error('Run through npm: npm run evidence');
  const sbom = execFileSync(process.execPath, [npmCli, 'sbom', '--sbom-format=cyclonedx', '--omit=dev'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  writeFileSync(join(OUT, 'sbom.cdx.json'), sbom);

  const statement = provenanceStatement({
    distDir: join(ROOT, 'dist'),
    commit: git('rev-parse', 'HEAD'),
    clean: git('status', '--porcelain') === '',
    lockfileSha256: sha256(join(ROOT, 'package-lock.json')),
  });
  writeFileSync(join(OUT, 'provenance.json'), `${JSON.stringify(statement, null, 2)}\n`);

  const scan = spawnSync(
    'osv-scanner',
    [
      'scan',
      'source',
      '--offline-vulnerabilities',
      '--download-offline-databases',
      '--no-resolve',
      '--format',
      'json',
      '--lockfile',
      'package-lock.json',
    ],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  // 0: nothing found. 1: findings. Anything else means the scan did not run.
  if (scan.status !== 0 && scan.status !== 1)
    throw new Error(`OSV scan did not run: ${scan.error?.message ?? scan.stderr}`);
  writeFileSync(join(OUT, 'osv.json'), scan.stdout);
  const found = (JSON.parse(scan.stdout).results ?? []).flatMap((r) =>
    r.packages.map(
      (p) => `${p.package.name}@${p.package.version} ${(p.vulnerabilities ?? []).map((v) => v.id).join(',')}`,
    ),
  );
  console.log(`Evidence written to tmp/evidence (${statement.subject.length} built files).`);
  console.log(
    found.length ? `OSV findings:\n  ${found.join('\n  ')}` : 'OSV: no known vulnerabilities in the lockfile.',
  );
  process.exitCode = scan.status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
