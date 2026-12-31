// H9: the agreed R06 starter set (REVIEW French R06, B1 freeze) is exactly
// twelve reviewed lessons, four per level, in sequence, identical in the
// bundled workspace and in every published bundle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BUNDLED_LESSONS } from '../../src/private/lessons.mjs';
import { FIXTURE_CLOCK_ISO, PINNED_KEYS } from '../../src/public/pinned-key.mjs';
import { sha256HexWeb, validateSnapshotWeb, verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';

const AGREED_COUNT = 12;
const isCleanText = (s) =>
  typeof s === 'string' &&
  s.length >= 1 &&
  s.length <= 500 &&
  ![...s].some((ch) => {
    const c = ch.codePointAt(0);
    return c !== undefined && (c < 0x20 || c === 0x7f);
  });

test('H9: twelve sequenced lessons, four per level, unique schema-clean pairs', () => {
  assert.equal(BUNDLED_LESSONS.length, AGREED_COUNT, 'lesson set below the agreed count of 12');
  assert.deepEqual(
    BUNDLED_LESSONS.map((l) => l.id),
    Array.from({ length: AGREED_COUNT }, (_, i) => `fr_${String(i + 1).padStart(2, '0')}`),
  );
  for (const level of ['beginner', 'intermediate', 'advanced']) {
    assert.equal(BUNDLED_LESSONS.filter((l) => l.level === level).length, 4, `${level} lessons`);
  }
  assert.equal(new Set(BUNDLED_LESSONS.map((l) => l.prompt)).size, AGREED_COUNT, 'prompts differ');
  assert.equal(new Set(BUNDLED_LESSONS.map((l) => l.model)).size, AGREED_COUNT, 'models differ');
  for (const l of BUNDLED_LESSONS) {
    assert.equal(isCleanText(l.prompt), true, `${l.id} prompt is schema-clean`);
    assert.equal(isCleanText(l.model), true, `${l.id} model is schema-clean`);
    assert.equal(isCleanText(l.credit), true, `${l.id} credit is schema-clean`);
    assert.notEqual(l.prompt.trim(), l.model.trim(), `${l.id} prompt differs from its model`);
  }
});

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
