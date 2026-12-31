import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addStroke,
  canvasBounds,
  createCanvas,
  simplifyStroke,
  strokeBounds,
  strokeLength,
} from '../../src/domain/drawing.mjs';

const INVALID = { error: 'INVALID' };
const pt = (x, y) => ({ x, y });

test('P15 canvas creation bounds are enforced', () => {
  assert.deepEqual(createCanvas(800, 600), { width: 800, height: 600, strokes: [] });
  assert.deepEqual(createCanvas(0, 600), INVALID);
  assert.deepEqual(createCanvas(2049, 600), INVALID);
  assert.deepEqual(createCanvas(800, 1.5), INVALID);
  assert.deepEqual(createCanvas('800', 600), INVALID);
  assert.deepEqual(createCanvas(800, null), INVALID);
});

test('P15 strokes append purely with coordinate validation', () => {
  const canvas = createCanvas(100, 100);
  const withStroke = addStroke(canvas, [pt(10, 10), pt(30, 10), pt(30, 40)]);
  assert.deepEqual(withStroke.strokes, [{ points: [pt(10, 10), pt(30, 10), pt(30, 40)] }]);
  assert.deepEqual(canvas, { width: 100, height: 100, strokes: [] });
  assert.equal(addStroke(canvas, [pt(0, 0), pt(100, 100)]).strokes.length, 1);
  assert.equal(addStroke(canvas, [pt(10.5, 0.25)]).strokes.length, 1);
  assert.deepEqual(addStroke(canvas, []), INVALID);
  assert.deepEqual(addStroke(canvas, [pt(-1, 0)]), INVALID);
  assert.deepEqual(addStroke(canvas, [pt(101, 0)]), INVALID);
  assert.deepEqual(addStroke(canvas, [pt(0, Number.NaN)]), INVALID);
  assert.deepEqual(addStroke(canvas, [{ x: 1 }]), INVALID);
  assert.deepEqual(addStroke(canvas, 'x'), INVALID);
  assert.deepEqual(addStroke(null, [pt(1, 1)]), INVALID);
  assert.deepEqual(
    addStroke(
      canvas,
      Array.from({ length: 10001 }, () => pt(1, 1)),
    ),
    INVALID,
  );
});

test('P15 bounds and length are exact', () => {
  const stroke = { points: [pt(10, 10), pt(30, 40), pt(5, 20)] };
  assert.deepEqual(strokeBounds(stroke), { minX: 5, minY: 10, maxX: 30, maxY: 40 });
  assert.deepEqual(strokeBounds({ points: [pt(3, 4)] }), { minX: 3, minY: 4, maxX: 3, maxY: 4 });
  assert.deepEqual(strokeLength({ points: [pt(0, 0), pt(3, 0), pt(3, 4)] }), { length: 7 });
  assert.deepEqual(strokeLength({ points: [pt(5, 5)] }), { length: 0 });
  assert.deepEqual(strokeLength({ points: [pt(0, 0), pt(1, 1)] }), { length: 1.4142135623730951 });
  assert.deepEqual(strokeBounds({ points: [] }), INVALID);
  assert.deepEqual(strokeLength(null), INVALID);

  let canvas = createCanvas(100, 100);
  assert.deepEqual(canvasBounds(canvas), { bounds: null });
  canvas = addStroke(canvas, [pt(10, 10), pt(30, 40)]);
  canvas = addStroke(canvas, [pt(50, 5), pt(60, 90)]);
  assert.deepEqual(canvasBounds(canvas), { bounds: { minX: 10, minY: 5, maxX: 60, maxY: 90 } });
  assert.deepEqual(canvasBounds({ width: 100, height: 100, strokes: [{ points: [pt(999, 1)] }] }), INVALID);
});

test('P15 sparse stroke lists never pass canvas validation (hostile-pass regression)', () => {
  const sparse = { width: 100, height: 100, strokes: new Array(1) };
  assert.deepEqual(canvasBounds(sparse), INVALID);
  assert.deepEqual(addStroke(sparse, [pt(1, 1)]), INVALID);
});

test('P15 simplification applies strict-greater Ramer-Douglas-Peucker', () => {
  const collinear = { points: [pt(0, 0), pt(1, 0), pt(2, 0), pt(3, 0)] };
  assert.deepEqual(simplifyStroke(collinear, 0.1), { points: [pt(0, 0), pt(3, 0)] });
  assert.deepEqual(simplifyStroke(collinear, 0), { points: [pt(0, 0), pt(3, 0)] });
  const spike = { points: [pt(0, 0), pt(1, 2), pt(2, 0)] };
  assert.deepEqual(simplifyStroke(spike, 0.5), { points: [pt(0, 0), pt(1, 2), pt(2, 0)] });
  assert.deepEqual(simplifyStroke(spike, 3), { points: [pt(0, 0), pt(2, 0)] });
  const boundary = { points: [pt(0, 0), pt(1, 1), pt(2, 0)] };
  assert.deepEqual(simplifyStroke(boundary, 1), { points: [pt(0, 0), pt(2, 0)] });
  assert.deepEqual(simplifyStroke({ points: [pt(7, 7)] }, 1), { points: [pt(7, 7)] });
  assert.deepEqual(simplifyStroke(collinear, -1), INVALID);
  assert.deepEqual(simplifyStroke(collinear, Number.NaN), INVALID);
  assert.deepEqual(simplifyStroke(collinear, '1'), INVALID);
  assert.deepEqual(simplifyStroke(null, 1), INVALID);
});

test('P15qqz simplification distance is overflow-safe at finite extremes', () => {
  const spike = { points: [pt(-1e308, 0), pt(0, 1e308), pt(1e308, 0)] };
  assert.deepEqual(simplifyStroke(spike, 0), spike);
  assert.deepEqual(simplifyStroke(spike, 1e308), { points: [pt(-1e308, 0), pt(1e308, 0)] });
});

test('P15 simplification is pure', () => {
  const stroke = { points: [pt(0, 0), pt(1, 2), pt(2, 0), pt(3, 0)] };
  const before = JSON.stringify(stroke);
  simplifyStroke(stroke, 0.5);
  assert.equal(JSON.stringify(stroke), before);
});
