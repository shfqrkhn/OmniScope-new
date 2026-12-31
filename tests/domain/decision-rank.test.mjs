import assert from 'node:assert/strict';
import test from 'node:test';
import { pairwiseSchedule, rankOptions } from '../../src/domain/decision-rank.mjs';

const INVALID = { error: 'INVALID' };

test('P3 schedule lists every unordered pair once in input order', () => {
  assert.deepEqual(pairwiseSchedule(['a', 'b', 'c']), {
    pairs: [
      { a: 'a', b: 'b' },
      { a: 'a', b: 'c' },
      { a: 'b', b: 'c' },
    ],
  });
  assert.deepEqual(pairwiseSchedule(['only']), { pairs: [] });
  assert.deepEqual(pairwiseSchedule(['a', 'b']), { pairs: [{ a: 'a', b: 'b' }] });
});

test('P3 schedule rejects invalid option lists', () => {
  assert.deepEqual(pairwiseSchedule([]), INVALID);
  assert.deepEqual(pairwiseSchedule(['a', 'a']), INVALID);
  assert.deepEqual(pairwiseSchedule(['a', '  ']), INVALID);
  assert.deepEqual(pairwiseSchedule('abc'), INVALID);
  assert.deepEqual(pairwiseSchedule(['a', 1]), INVALID);
  assert.deepEqual(pairwiseSchedule(Array.from({ length: 13 }, (_, i) => `opt${i}`)), INVALID);
  const twelve = pairwiseSchedule(Array.from({ length: 12 }, (_, i) => `opt${i}`));
  assert.equal(twelve.pairs.length, 66);
  assert.equal(
    rankOptions(
      Array.from({ length: 12 }, (_, i) => `opt${i}`),
      [],
    ).ranked.length,
    12,
  );
});

test('P3 ranking orders by wins then input order, cycles resolve to input order', () => {
  const decisive = rankOptions(
    ['a', 'b', 'c'],
    [
      { a: 'a', b: 'b', winner: 'a' },
      { a: 'a', b: 'c', winner: 'a' },
    ],
  );
  assert.deepEqual(decisive, {
    ranked: [
      { option: 'a', wins: 2 },
      { option: 'b', wins: 0 },
      { option: 'c', wins: 0 },
    ],
  });

  const cycle = rankOptions(
    ['a', 'b', 'c'],
    [
      { a: 'a', b: 'b', winner: 'a' },
      { a: 'b', b: 'c', winner: 'b' },
      { a: 'a', b: 'c', winner: 'c' },
    ],
  );
  assert.deepEqual(cycle, {
    ranked: [
      { option: 'a', wins: 1 },
      { option: 'b', wins: 1 },
      { option: 'c', wins: 1 },
    ],
  });

  const repeated = rankOptions(
    ['a', 'b', 'c'],
    [
      { a: 'a', b: 'b', winner: 'a' },
      { a: 'a', b: 'b', winner: 'a' },
      { a: 'b', b: 'c', winner: 'b' },
    ],
  );
  assert.deepEqual(repeated, {
    ranked: [
      { option: 'a', wins: 2 },
      { option: 'b', wins: 1 },
      { option: 'c', wins: 0 },
    ],
  });

  assert.deepEqual(rankOptions(['a', 'b'], []), {
    ranked: [
      { option: 'a', wins: 0 },
      { option: 'b', wins: 0 },
    ],
  });
});

test('P3 ranking rejects invalid comparisons and options', () => {
  assert.deepEqual(rankOptions(['a', 'b'], [{ a: 'a', b: 'b', winner: 'c' }]), INVALID);
  assert.deepEqual(rankOptions(['a', 'b'], [{ a: 'a', b: 'x', winner: 'a' }]), INVALID);
  assert.deepEqual(rankOptions(['a', 'b'], [{ a: 'a', b: 'a', winner: 'a' }]), INVALID);
  assert.deepEqual(rankOptions(['a', 'b'], 'nope'), INVALID);
  assert.deepEqual(rankOptions(['a', 'a'], []), INVALID);
  assert.deepEqual(rankOptions([], []), INVALID);
});

test('P3 ranking is read-only over frozen inputs', () => {
  const options = Object.freeze(['a', 'b', 'c']);
  const comparisons = Object.freeze([Object.freeze({ a: 'b', b: 'c', winner: 'c' })]);
  const r = rankOptions(options, comparisons);
  assert.deepEqual(r, {
    ranked: [
      { option: 'c', wins: 1 },
      { option: 'a', wins: 0 },
      { option: 'b', wins: 0 },
    ],
  });
  assert.deepEqual(pairwiseSchedule(options), {
    pairs: [
      { a: 'a', b: 'b' },
      { a: 'a', b: 'c' },
      { a: 'b', b: 'c' },
    ],
  });
});
