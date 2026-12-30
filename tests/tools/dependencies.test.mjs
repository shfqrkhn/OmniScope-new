// G10: every direct dependency is an exact, recorded, licensed release at least 14 days old.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkDependencies } from '../../tools/check-dependencies.mjs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const TODAY = '2026-12-30';
const pkg = { dependencies: { a: '1.0.0' }, devDependencies: {} };
const lock = { packages: { 'node_modules/a': { version: '1.0.0', license: 'MIT' } } };
const csv = 'name,version,licence,released,kind\na,1.0.0,MIT,2026-01-01,shipped\n';
const errors = (p, l, c) => checkDependencies(p, l, c, TODAY).join('\n');

test('a clean record passes', () => {
  assert.equal(errors(pkg, lock, csv), '');
});

test('a caret range is rejected', () => {
  assert.match(errors({ ...pkg, dependencies: { a: '^1.0.0' } }, lock, csv), /not an exact version/);
});

test('an unrecorded package, a changed licence and a new release are rejected', () => {
  assert.match(errors(pkg, lock, 'name,version,licence,released,kind\n'), /not recorded/);
  assert.match(errors(pkg, lock, csv.replace('MIT', 'ISC')), /licence/);
  assert.match(errors(pkg, lock, csv.replace('2026-01-01', '2026-12-20')), /younger than 14 days/);
});

test('an overridden version must be recorded and old enough', () => {
  const p = { ...pkg, overrides: { b: '2.0.0' } };
  const l = { packages: { ...lock.packages, 'node_modules/b': { version: '2.0.0', license: 'MIT', dev: true } } };
  assert.match(errors(p, l, csv), /b@2\.0\.0: installed version is not recorded/);
  assert.match(errors(p, l, `${csv}b,2.0.0,MIT,2026-12-20,transitive\n`), /b@2\.0\.0: release is younger/);
});

test('the repository passes', () => {
  const found = checkDependencies(
    JSON.parse(read('package.json')),
    JSON.parse(read('package-lock.json')),
    read('assets/DEPENDENCIES.csv'),
    new Date().toISOString().slice(0, 10),
  );
  assert.deepEqual(found, []);
});
