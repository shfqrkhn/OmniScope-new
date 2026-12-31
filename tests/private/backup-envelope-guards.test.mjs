// A6b negative controls: backup envelope sub-objects are closed, spec is
// pinned to OS-1.0-rc8, and timestamps must be real UTC seconds (round-trip).
import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptPrivateExport, stageEncryptedRestore } from '../../src/private/crypto-backup.mjs';

const payload = (overrides = {}) => ({
  schema: 1,
  spec: 'OS-1.0-rc8',
  exported: '2030-01-01T12:00:00Z',
  preferences: { schema: 1, adaptation: false, paused: false, skips: 0 },
  practice: [{ lessonId: 'fr_01', last: '2030-01-01T12:00:00Z', rating: 'ready' }],
  ...overrides,
});

test('A6b: envelope kdf/cipher sub-objects reject extra keys', async () => {
  const envelope = JSON.parse(await encryptPrivateExport(payload(), 'correct horse battery staple'));
  const tamperedKdf = { ...envelope, kdf: { ...envelope.kdf, extra: 1 } };
  const resKdf = await stageEncryptedRestore(JSON.stringify(tamperedKdf), 'correct horse battery staple');
  assert.equal(resKdf.ok, false);
  assert.match(resKdf.error, /KDF keys invalid/);
  const tamperedCipher = { ...envelope, cipher: { ...envelope.cipher, extra: 1 } };
  const resCipher = await stageEncryptedRestore(JSON.stringify(tamperedCipher), 'correct horse battery staple');
  assert.equal(resCipher.ok, false);
  assert.match(resCipher.error, /cipher keys invalid/);
});

test('A6b: spec is pinned on encrypt and stage', async () => {
  await assert.rejects(encryptPrivateExport(payload({ spec: 'OS-1.0-rc9' }), 'correct horse battery staple'), /spec/);
  const envelope = JSON.parse(await encryptPrivateExport(payload(), 'correct horse battery staple'));
  envelope.spec = 'OS-1.0-rc9';
  const res = await stageEncryptedRestore(JSON.stringify(envelope), 'correct horse battery staple');
  assert.equal(res.ok, false);
  assert.match(res.error, /spec/);
});

test('A6b: impossible calendar timestamps are rejected (round-trip parse)', async () => {
  await assert.rejects(
    encryptPrivateExport(payload({ exported: '2030-99-99T99:99:99Z' }), 'correct horse battery staple'),
    /timestamp/,
  );
  await assert.rejects(
    encryptPrivateExport(
      payload({ practice: [{ lessonId: 'fr_01', last: '2030-02-30T12:00:00Z', rating: 'ready' }] }),
      'correct horse battery staple',
    ),
    /Practice\.last/,
  );
});
