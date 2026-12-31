// qqz V6: without WebCrypto (or Ed25519 support), verification must fail
// closed with a clear error instead of an uncaught TypeError surfacing as a
// misleading load/import failure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sha256HexWeb, verifyAuthorityWebCrypto } from '../../src/schema3/web-verify.mjs';

test('qqz V6: missing WebCrypto fails closed with a named error, never throws', async () => {
  const realCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try {
    const res = await verifyAuthorityWebCrypto('{}', { k1: '00'.repeat(32) }, '2030-01-01T12:00:00Z');
    assert.equal(res.ok, false);
    assert.match(res.error, /WebCrypto/);
    await assert.rejects(sha256HexWeb('x'), /WebCrypto/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: realCrypto, configurable: true });
  }
});
