import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSeriesCsv, scaleSeries, summarizeSeries } from '../../src/domain/chart-series.mjs';

const INVALID = { error: 'INVALID' };
const FOUR = [
  { label: 'Jan', value: 10 },
  { label: 'Feb', value: 20 },
  { label: 'Mar', value: 30 },
  { label: 'Apr', value: 40 },
];

test('P9 parse accepts a two-column series with optional header and mixed line endings', () => {
  assert.deepEqual(parseSeriesCsv('Jan,10\nFeb,20\nMar,30\nApr,40'), { points: FOUR });
  assert.deepEqual(parseSeriesCsv(' label , value \r\nJan, 10\r\n\nFeb,20\r'), {
    points: [
      { label: 'Jan', value: 10 },
      { label: 'Feb', value: 20 },
    ],
  });
  assert.deepEqual(parseSeriesCsv('LABEL,VALUE\nJan,-3.5\nFeb,2'), {
    points: [
      { label: 'Jan', value: -3.5 },
      { label: 'Feb', value: 2 },
    ],
  });
});

test('P9 parse rejects malformed series at the packet bounds', () => {
  assert.deepEqual(parseSeriesCsv('Jan,1\nJan,2'), INVALID); // duplicate label
  assert.deepEqual(parseSeriesCsv(',5\nFeb,20'), INVALID); // blank label
  assert.deepEqual(parseSeriesCsv('Jan,\nFeb,20'), INVALID); // blank value is not zero
  assert.deepEqual(parseSeriesCsv('Jan,abc\nFeb,20'), INVALID);
  assert.deepEqual(parseSeriesCsv('Jan,Infinity\nFeb,20'), INVALID);
  assert.deepEqual(parseSeriesCsv('Jan,NaN\nFeb,20'), INVALID);
  assert.deepEqual(parseSeriesCsv('Jan,1,2\nFeb,3'), INVALID); // three cells
  assert.deepEqual(parseSeriesCsv('Jan'), INVALID); // one cell
  assert.deepEqual(parseSeriesCsv('Jan,10'), INVALID); // single point
  assert.deepEqual(parseSeriesCsv('label,value'), INVALID); // header only
  assert.deepEqual(parseSeriesCsv('Jan,10\nlabel,value\nFeb,20'), INVALID); // header not first
  assert.deepEqual(parseSeriesCsv(42), INVALID);
  assert.deepEqual(parseSeriesCsv('   '), INVALID);
  const many = (n) => Array.from({ length: n }, (_, i) => `p${i},${i}`).join('\n');
  assert.deepEqual(parseSeriesCsv(many(501)), INVALID);
  assert.equal(parseSeriesCsv(many(500)).points.length, 500);
});

test('P9 summary returns exact statistics with first-occurrence ties', () => {
  assert.deepEqual(summarizeSeries(FOUR), {
    count: 4,
    minLabel: 'Jan',
    minValue: 10,
    maxLabel: 'Apr',
    maxValue: 40,
    average: 25,
    firstValue: 10,
    lastValue: 40,
    range: 30,
  });
  const tied = summarizeSeries([
    { label: 'a', value: 10 },
    { label: 'b', value: 10 },
    { label: 'c', value: 20 },
    { label: 'd', value: 20 },
  ]);
  assert.equal(tied.minLabel, 'a');
  assert.equal(tied.maxLabel, 'c');
  assert.equal(tied.average, 15);
});

test('P9 summary and scaling revalidate point shape', () => {
  assert.deepEqual(summarizeSeries(null), INVALID);
  assert.deepEqual(summarizeSeries('x'), INVALID);
  assert.deepEqual(summarizeSeries([{ label: 'a', value: 1 }]), INVALID);
  assert.deepEqual(
    summarizeSeries([
      { label: 'a', value: 1 },
      { label: 'a', value: 2 },
    ]),
    INVALID,
  );
  assert.deepEqual(
    summarizeSeries([
      { label: 'a', value: '5' },
      { label: 'b', value: 2 },
    ]),
    INVALID,
  );
  assert.deepEqual(
    summarizeSeries([
      { label: 'a', value: Number.NaN },
      { label: 'b', value: 2 },
    ]),
    INVALID,
  );
  assert.deepEqual(scaleSeries(null, 100, 50), INVALID);
});

test('P9 scaling spaces x evenly, inverts y, and centers flat series', () => {
  const ramp = [
    { label: 'a', value: 0 },
    { label: 'b', value: 10 },
    { label: 'c', value: 20 },
  ];
  assert.deepEqual(scaleSeries(ramp, 100, 50, 10), {
    coords: [
      { x: 10, y: 40 },
      { x: 50, y: 25 },
      { x: 90, y: 10 },
    ],
  });
  assert.deepEqual(scaleSeries(ramp.slice(0, 2), 80, 40), {
    coords: [
      { x: 0, y: 40 },
      { x: 80, y: 0 },
    ],
  });
  assert.deepEqual(
    scaleSeries(
      [
        { label: 'a', value: 5 },
        { label: 'b', value: 5 },
      ],
      100,
      50,
      10,
    ),
    {
      coords: [
        { x: 10, y: 25 },
        { x: 90, y: 25 },
      ],
    },
  );
  const thirds = scaleSeries(
    [
      { label: 'a', value: 0 },
      { label: 'b', value: 1 },
      { label: 'c', value: 3 },
    ],
    100,
    100,
  );
  assert.deepEqual(thirds.coords[1], { x: 50, y: 66.67 });
});

test('P9 scaling rejects degenerate geometry', () => {
  const two = [
    { label: 'a', value: 0 },
    { label: 'b', value: 1 },
  ];
  assert.deepEqual(scaleSeries(two, 0, 50), INVALID);
  assert.deepEqual(scaleSeries(two, -5, 50), INVALID);
  assert.deepEqual(scaleSeries(two, 10001, 50), INVALID);
  assert.deepEqual(scaleSeries(two, 100, Number.POSITIVE_INFINITY), INVALID);
  assert.deepEqual(scaleSeries(two, '100', 50), INVALID);
  assert.deepEqual(scaleSeries(two, 100, 50, -1), INVALID);
  assert.deepEqual(scaleSeries(two, 100, 50, 25), INVALID); // 2*padding must be < height
  assert.deepEqual(scaleSeries(two, 100, 50, 50), INVALID);
});

test('P9 extremes near DBL_MAX stay finite in average and scaling (hostile-pass regression)', () => {
  const big = [
    { label: 'a', value: 1e308 },
    { label: 'b', value: 1e308 },
  ];
  assert.equal(summarizeSeries(big).average, 1e308);
  const span = [
    { label: 'a', value: -1e308 },
    { label: 'b', value: 1e308 },
  ];
  assert.deepEqual(scaleSeries(span, 600, 240, 24), {
    coords: [
      { x: 24, y: 216 },
      { x: 576, y: 24 },
    ],
  });
});

test('P9 average stays exact on ordinary paths and finite at DBL_MAX (re-trio regression)', () => {
  const plain = (values) => values.map((value, i) => ({ label: `p${i}`, value }));
  assert.equal(summarizeSeries(plain([1, 1, 3])).average, 1.6666666666666667);
  assert.equal(summarizeSeries(plain([5e-324, 5e-324])).average, 5e-324);
  assert.equal(
    summarizeSeries(plain([Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE])).average,
    Number.MAX_VALUE,
  );
  assert.equal(summarizeSeries(plain([1e308, 1e308])).average, 1e308);
  const span3 = [
    { label: 'a', value: -1e308 },
    { label: 'b', value: 0 },
    { label: 'c', value: 1e308 },
  ];
  assert.deepEqual(scaleSeries(span3, 600, 240, 24), {
    coords: [
      { x: 24, y: 216 },
      { x: 300, y: 120 },
      { x: 576, y: 24 },
    ],
  });
});

test('P9 operations are pure and deterministic', () => {
  const points = FOUR.map((p) => ({ ...p }));
  const before = JSON.stringify(points);
  assert.deepEqual(summarizeSeries(points), summarizeSeries(points));
  assert.deepEqual(scaleSeries(points, 200, 80, 5), scaleSeries(points, 200, 80, 5));
  assert.equal(JSON.stringify(points), before);
});
