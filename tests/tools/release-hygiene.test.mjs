import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  budgetWarnings,
  expectedLedgerEntries,
  expectedProvenanceMeta,
  parseProvenanceCsv,
  scanRepoFiles,
  scanTextForViolations,
  TYPECHECK_SHIM_PATHS,
  verifyProvenanceLedger,
} from '../../tools/verify-release-hygiene.mjs';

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

test('qqz C4: scanner catches arbitrary-drive/UNC paths and AWS/Slack secrets', () => {
  // Assembled so this test file does not trip the scanner itself.
  const bs = '\\';
  const drive = `E:${bs}data${bs}file.txt`;
  assert.ok(scanTextForViolations(`const p = "${drive}";`, 'x').length > 0, 'arbitrary drive path');
  const unc = `${bs}${bs}server${bs}share${bs}file.txt`;
  assert.ok(scanTextForViolations(`const p = "${unc}";`, 'x').length > 0, 'UNC path');
  const awsKey = ['aws_secret', 'access_key'].join('_');
  const aws = `${awsKey} = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'`;
  assert.ok(scanTextForViolations(aws, 'x').length > 0, 'aws secret access key');
  const slack = `xoxb-${'1234567890abcdefghij'}`;
  assert.ok(scanTextForViolations(`const t = "${slack}";`, 'x').length > 0, 'slack token');
});

test('qqz C4: email PII scan covers files outside src/ and docs/', () => {
  const root = mkdtempSync(join(tmpdir(), 'hygiene-email-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: root });
    writeFileSync(join(root, 'notes.txt'), ['contact: owner@', 'private-domain.net'].join(''));
    assert.deepEqual(scanRepoFiles(root), ['notes.txt: contains potential email PII']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('qqz C5: provenance licence/attribution metadata is pinned per asset class', () => {
  assert.equal(expectedProvenanceMeta('node_modules/maplibre-gl/dist/maplibre-gl.mjs').licenceSpdx, 'BSD-3-Clause');
  assert.equal(expectedProvenanceMeta('node_modules/maplibre-gl/LICENSE.txt').licenceSpdx, 'BSD-3-Clause');
  const globe = expectedProvenanceMeta('src/public/globe/countries.json');
  assert.equal(globe.licenceSpdx, 'ISC');
  assert.match(globe.attributionText, /Natural Earth/);
  assert.equal(expectedProvenanceMeta('node_modules/lucide-static/LICENSE').licenceSpdx, 'ISC');
  const own = expectedProvenanceMeta('src/client/sync-core.mjs');
  assert.equal(own.licenceSpdx, 'MIT');
  assert.equal(own.creatorOrTool, 'OmniScope cleanroom');
  assert.equal(own.commercialRightsVerified, 'true');
  assert.equal(expectedProvenanceMeta('dist/public-site/_headers').licenceSpdx, 'MIT');
});

test('qqz C5: typecheck-only shims are excluded from the shipped provenance ledger', () => {
  assert.deepEqual([...TYPECHECK_SHIM_PATHS].sort(), [
    'src/public/client/web-sync.mjs',
    'src/public/schema3/jcs.mjs',
    'src/public/schema3/web-verify.mjs',
  ]);
  const keys = [...expectedLedgerEntries().keys()];
  for (const shim of TYPECHECK_SHIM_PATHS) assert.ok(!keys.includes(shim), `${shim} must not be ledgered`);
  // The real modules the shims point at remain ledgered.
  assert.ok(keys.includes('src/client/web-sync.mjs'));
  assert.ok(keys.includes('src/schema3/web-verify.mjs'));
  assert.ok(keys.includes('src/schema3/jcs.mjs'));
});

test('qqz P1-5b: duplicate provenance rows are rejected even when a later row carries the right SHA', () => {
  const header =
    'assetPath,creatorOrTool,sourceUrl,licenceSpdx,commercialRightsVerified,attributionText,aiAssistedFlag,sha256';
  const row = (sha) =>
    `src/client/sync-core.mjs,OmniScope cleanroom,internal,MIT,true,OmniScope original cleanroom source,true,${sha}`;
  const dup = parseProvenanceCsv([header, row('0'.repeat(64)), row('a'.repeat(64))].join('\n'));
  assert.equal(dup.ok, false);
  assert.match(dup.error, /Duplicate/);
  const single = parseProvenanceCsv([header, row('a'.repeat(64))].join('\n'));
  assert.equal(single.ok, true);
});

test('qqz susp-B: provenance verification on a bare root fails with a named error, never ENOENT-throws', () => {
  const root = mkdtempSync(join(tmpdir(), 'hygiene-bare-'));
  try {
    const res = verifyProvenanceLedger({ rootDir: root });
    assert.equal(res.ok, false);
    assert.match(res.error, /Missing assets\/PROVENANCE\.csv|provenance/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('qqz P2-3: scanner catches trailing-slash-free unix homes, unicode escapes, split literals, obfuscated emails, case-variant hooks', () => {
  // Samples assembled from fragments so this file does not trip the scanner.
  assert.ok(scanTextForViolations(`const p = "/home/${'alice'}";`, 'x').length > 0, 'unix home without trailing slash');
  assert.ok(scanTextForViolations(`const p = "/Users/${'bob'}";`, 'x').length > 0, 'mac home without trailing slash');
  const uniEsc = '\\' + 'u0044:/VSCode/OmniScope/x';
  assert.ok(scanTextForViolations(`const p = "${uniEsc}";`, 'x').length > 0, 'unicode-escaped drive path');
  const splitPath = ['"D:/"', '"VSCode/OmniScope/x"'].join(' + ');
  assert.ok(scanTextForViolations(`const p = ${splitPath};`, 'x').length > 0, 'split string literal path');
  const splitTok = ['"ghp_"', '"1234567890abcdefghij"'].join(' + ');
  assert.ok(scanTextForViolations(`const t = ${splitTok};`, 'x').length > 0, 'split secret literal');
  const emailFlag = (s) => scanTextForViolations(s, 'x', { checkEmails: true }).length > 0;
  assert.ok(emailFlag(['alice@private-domain', '[.]net'].join('')), 'bracket-obfuscated email');
  assert.ok(emailFlag(['alice', '＠private-domain.net'].join('')), 'fullwidth-at email');
  const hook = (name) => `window.${name} = {};`;
  assert.ok(scanTextForViolations(hook(['__APP', '_TEST__'].join('')), 'x').length > 0, 'uppercase hook');
  assert.ok(scanTextForViolations(hook(['__app', '_test__'].join('')), 'x').length > 0, 'lowercase hook');
});

test('over-budget sizes are reported as warnings until the optimization phase', () => {
  assert.deepEqual(budgetWarnings({ publicJsGzipBytes: 1, globeGzipBytes: 1 }), []);
  assert.equal(budgetWarnings({ publicJsGzipBytes: 150 * 1024 + 1, globeGzipBytes: 900 * 1024 + 1 }).length, 2);
});
