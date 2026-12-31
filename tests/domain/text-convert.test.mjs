import assert from 'node:assert/strict';
import test from 'node:test';
import { convertText, TEXT_CONVERT_OPS } from '../../src/domain/text-convert.mjs';

const INVALID = { error: 'INVALID' };

test('P8 operation list is the packet-defined set', () => {
  assert.deepEqual(TEXT_CONVERT_OPS, ['upper', 'lower', 'title', 'slug', 'collapse-whitespace', 'dedupe-lines']);
});

test('P8 case transforms follow pinned per-token semantics', () => {
  assert.deepEqual(convertText('Bonjour Monde', 'upper'), { text: 'BONJOUR MONDE' });
  assert.deepEqual(convertText('Bonjour Monde', 'lower'), { text: 'bonjour monde' });
  assert.deepEqual(convertText('bonjour MONDE, ça VA?', 'title'), { text: 'Bonjour Monde, Ça Va?' });
  assert.deepEqual(convertText('  a  B\tcD ', 'title'), { text: '  A  B\tCd ' });
  assert.deepEqual(convertText('2fast 4U', 'title'), { text: '2fast 4u' });
});

test('P8 slug folds accents, collapses runs, and trims hyphens', () => {
  assert.deepEqual(convertText('Crème brûlée & Café!', 'slug'), { text: 'creme-brulee-cafe' });
  assert.deepEqual(convertText('  --Hello   World-- ', 'slug'), { text: 'hello-world' });
  assert.deepEqual(convertText('naïve 42', 'slug'), { text: 'naive-42' });
  assert.deepEqual(convertText('!!!', 'slug'), INVALID);
});

test('P8 whitespace collapse trims and folds runs to single spaces', () => {
  assert.deepEqual(convertText('  a \n\t b   c  ', 'collapse-whitespace'), { text: 'a b c' });
});

test('P8 dedupe-lines keeps first occurrence across LF/CRLF/CR', () => {
  assert.deepEqual(convertText('b\na\nb\n\na\n', 'dedupe-lines'), { text: 'b\na\n' });
  assert.deepEqual(convertText('x\r\ny\rx\n', 'dedupe-lines'), { text: 'x\ny\n' });
});

test('P8 invalid inputs are rejected at the packet bounds', () => {
  assert.deepEqual(convertText(42, 'upper'), INVALID);
  assert.deepEqual(convertText(null, 'slug'), INVALID);
  assert.deepEqual(convertText('   ', 'upper'), INVALID);
  assert.deepEqual(convertText('', 'lower'), INVALID);
  assert.deepEqual(convertText('abc', 'bogus'), INVALID);
  assert.deepEqual(convertText('abc'), INVALID);
  assert.deepEqual(convertText('abc', 'UPPER'), INVALID);
  assert.deepEqual(convertText('a'.repeat(100001), 'upper'), INVALID);
  assert.equal(convertText('a'.repeat(100000), 'upper').text.length, 100000);
});

test('P8 conversion is deterministic', () => {
  assert.deepEqual(convertText('Crème Café', 'slug'), convertText('Crème Café', 'slug'));
});
