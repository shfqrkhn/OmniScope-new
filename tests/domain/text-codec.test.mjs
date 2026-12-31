import assert from 'node:assert/strict';
import test from 'node:test';
import { codecTransform, TEXT_CODEC_OPS } from '../../src/domain/text-codec.mjs';

const INVALID = { error: 'INVALID' };

test('P11 operation list is the packet-defined set', () => {
  assert.deepEqual(TEXT_CODEC_OPS, ['base64-encode', 'base64-decode', 'hex-encode', 'hex-decode', 'rot13']);
});

test('P11 base64 encodes UTF-8 bytes exactly, whitespace included', () => {
  assert.deepEqual(codecTransform('héllo', 'base64-encode'), { text: 'aMOpbGxv' });
  assert.deepEqual(codecTransform('hello', 'base64-encode'), { text: 'aGVsbG8=' });
  assert.deepEqual(codecTransform('   ', 'base64-encode'), { text: 'ICAg' });
});

test('P11 base64 decode round-trips and trims outer whitespace', () => {
  assert.deepEqual(codecTransform('aMOpbGxv', 'base64-decode'), { text: 'héllo' });
  assert.deepEqual(codecTransform('aGVsbG8=', 'base64-decode'), { text: 'hello' });
  assert.deepEqual(codecTransform('  aGVsbG8=  ', 'base64-decode'), { text: 'hello' });
});

test('P11 base64 decode rejects every malformed form', () => {
  assert.deepEqual(codecTransform('aGVsbG8', 'base64-decode'), INVALID); // length not divisible by 4
  assert.deepEqual(codecTransform('aGVsbG8*', 'base64-decode'), INVALID); // bad character
  assert.deepEqual(codecTransform('====', 'base64-decode'), INVALID); // padding only
  assert.deepEqual(codecTransform('a===', 'base64-decode'), INVALID); // excess padding
  assert.deepEqual(codecTransform('QR==', 'base64-decode'), INVALID); // non-canonical unused bits
  assert.deepEqual(codecTransform('/w==', 'base64-decode'), INVALID); // 0xFF is not valid UTF-8
  assert.deepEqual(codecTransform('', 'base64-decode'), INVALID);
  assert.deepEqual(codecTransform('   ', 'base64-decode'), INVALID);
});

test('P11 hex encodes bytes lowercase and decodes either case', () => {
  assert.deepEqual(codecTransform('hé', 'hex-encode'), { text: '68c3a9' });
  assert.deepEqual(codecTransform('hello', 'hex-encode'), { text: '68656c6c6f' });
  assert.deepEqual(codecTransform('68C3A9', 'hex-decode'), { text: 'hé' });
  assert.deepEqual(codecTransform(' 68656c6c6f ', 'hex-decode'), { text: 'hello' });
});

test('P11 hex decode rejects malformed forms', () => {
  assert.deepEqual(codecTransform('68c', 'hex-decode'), INVALID); // odd length
  assert.deepEqual(codecTransform('zz', 'hex-decode'), INVALID);
  assert.deepEqual(codecTransform('', 'hex-decode'), INVALID);
  assert.deepEqual(codecTransform('ff', 'hex-decode'), INVALID); // invalid UTF-8 byte
});

test('P11 rot13 rotates ASCII letters only', () => {
  assert.deepEqual(codecTransform('Hello, World!', 'rot13'), { text: 'Uryyb, Jbeyq!' });
  assert.deepEqual(codecTransform('Uryyb', 'rot13'), { text: 'Hello' });
  assert.deepEqual(codecTransform('abc123!', 'rot13'), { text: 'nop123!' });
  assert.deepEqual(codecTransform('   ', 'rot13'), { text: '   ' });
});

test('P11 invalid inputs are rejected at the packet bounds', () => {
  assert.deepEqual(codecTransform('', 'base64-encode'), INVALID);
  assert.deepEqual(codecTransform('', 'hex-encode'), INVALID);
  assert.deepEqual(codecTransform('', 'rot13'), INVALID);
  assert.deepEqual(codecTransform(42, 'rot13'), INVALID);
  assert.deepEqual(codecTransform(null, 'base64-encode'), INVALID);
  assert.deepEqual(codecTransform('abc', 'bogus'), INVALID);
  assert.deepEqual(codecTransform('abc'), INVALID);
  assert.deepEqual(codecTransform('a'.repeat(100001), 'base64-encode'), INVALID);
  assert.equal(codecTransform('a'.repeat(100000), 'rot13').text.length, 100000);
});

test('P11 leading BOM survives decode round-trips (hostile-pass regression)', () => {
  assert.deepEqual(codecTransform('\ufeffabc', 'base64-encode'), { text: '77u/YWJj' });
  assert.deepEqual(codecTransform('77u/YWJj', 'base64-decode'), { text: '\ufeffabc' });
  assert.deepEqual(codecTransform('efbbbf616263', 'hex-decode'), { text: '\ufeffabc' });
});

test('P11 transforms are deterministic round-trips', () => {
  const encoded = codecTransform('héllo wörld', 'base64-encode');
  assert.deepEqual(codecTransform(encoded.text, 'base64-decode'), { text: 'héllo wörld' });
  assert.deepEqual(codecTransform('héllo', 'hex-encode'), codecTransform('héllo', 'hex-encode'));
});
