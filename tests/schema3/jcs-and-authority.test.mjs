import assert from 'node:assert/strict';
import { verify } from 'node:crypto';
import test from 'node:test';
import { generateAuthorityKeyPair, signAuthorityStatement } from '../../src/schema3/authority.mjs';
import { canonicalizeJcs, parseStrictJson } from '../../src/schema3/jcs.mjs';

test('JCS uses UTF-16 member ordering recursively while preserving array order and text', () => {
  const input = { '\ue000': 4, '😀': 3, é: 2, a: [{ z: 0.0000001, a: -0 }, true, null] };
  assert.equal(canonicalizeJcs(input), '{"a":[{"a":0,"z":1e-7},true,null],"é":2,"😀":3,"\ue000":4}');
  const raw = '{"chain":[{"issued":1,"\\u0069ssued":2}]}';
  assert.deepEqual(parseStrictJson(raw, 512), { ok: false, error: 'Duplicate JSON key: issued' });
});

test('Authority signing uses the versioned prefix and omits only the top-level signature', () => {
  const key = generateAuthorityKeyPair('fixture');
  const value = { state: 'suspended', schema: 3, signature: 'old', suspensionReason: 'Révision' };
  const result = signAuthorityStatement(value, key.privateKey);
  const bytes = Buffer.from(result.signature, 'base64url');
  const json = '{"schema":3,"state":"suspended","suspensionReason":"Révision"}';
  assert.equal(verify(null, Buffer.from('OmniScope-Authority-v3\n' + json), key.publicKey, bytes), true);
  assert.equal(verify(null, Buffer.from(json), key.publicKey, bytes), false);
  assert.equal(value.signature, 'old');
});
