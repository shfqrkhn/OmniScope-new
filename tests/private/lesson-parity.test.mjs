import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { FIXTURE_CLOCK_ISO, PINNED_KEYS } from '../../src/public/pinned-key.mjs';
import { sha256HexWeb, validateSnapshotWeb, verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';

test('B1: starter translations preserve the distinction between ice and precipitation, and data and figures', () => {
  assert.equal(BUNDLED_LESSONS.length, 12);
  assert.equal(new Set(BUNDLED_LESSONS.map((l) => l.id)).size, 12);
  assert.equal(BUNDLED_LESSONS.find((l) => l.id === 'fr_03').model, 'The main road is closed because of ice.');
  assert.equal(
    BUNDLED_LESSONS.find((l) => l.id === 'fr_10').model,
    'The provisional data are disputed pending the final revision.',
  );
});

test('B1: authenticated fixture and standalone practice share the same twelve lessons', async () => {
  const read = (name) => readFileSync(new URL('../../src/public/public/' + name, import.meta.url), 'utf8');
  const auth = await verifyAuthorityWebCrypto(read('authority.json'), PINNED_KEYS, FIXTURE_CLOCK_ISO, {
    expectedSpec: 'OS-1.0-rc8',
  });
  assert.equal(auth.ok, true);
  const raw = read('current.json');
  assert.equal(await sha256HexWeb(raw), auth.statement.currentManifestSha256);
  const id = auth.statement.currentGeneration;
  assert.equal(read('manifests/' + id + '.json'), raw);
  const snapshot = await validateSnapshotWeb(raw, read('bundles/' + id + '.json'));
  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.manifest.generation, id);
  assert.equal(snapshot.manifest.epoch, auth.statement.epoch);
  assert.deepEqual(snapshot.bundle.lessons, BUNDLED_LESSONS);
});
