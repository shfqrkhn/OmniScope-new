import assert from 'node:assert/strict';
import test from 'node:test';
import { convertUnit, UNIT_GROUPS } from '../../src/domain/unit-convert.mjs';

const INVALID = { error: 'INVALID' };

test('P10 unit registry is exactly the packet-defined groups', () => {
  assert.deepEqual(UNIT_GROUPS, {
    length: ['mm', 'cm', 'm', 'km', 'in', 'ft', 'yd', 'mi'],
    mass: ['mg', 'g', 'kg', 't', 'oz', 'lb'],
    volume: ['ml', 'l', 'm3', 'floz', 'gal'],
    temperature: ['c', 'f', 'k'],
  });
});

test('P10 linear conversions use exact definitional factors', () => {
  assert.deepEqual(convertUnit(2.5, 'km', 'm'), { value: 2500 });
  assert.deepEqual(convertUnit(1000, 'mm', 'm'), { value: 1 });
  assert.deepEqual(convertUnit(1500, 'mm', 'm'), { value: 1.5 });
  assert.deepEqual(convertUnit(2500, 'm', 'km'), { value: 2.5 });
  assert.deepEqual(convertUnit(2, 'kg', 'g'), { value: 2000 });
  assert.deepEqual(convertUnit(1, 'lb', 'kg'), { value: 0.45359237 });
  assert.deepEqual(convertUnit(16, 'oz', 'lb'), { value: 1 });
  assert.deepEqual(convertUnit(1, 'mi', 'km'), { value: 1.609344 });
  assert.deepEqual(convertUnit(3000, 'ml', 'l'), { value: 3 });
  assert.deepEqual(convertUnit(1, 'gal', 'floz'), { value: 128 });
});

test('P10 temperature conversions are affine via celsius', () => {
  assert.deepEqual(convertUnit(100, 'c', 'f'), { value: 212 });
  assert.deepEqual(convertUnit(212, 'f', 'c'), { value: 100 });
  assert.deepEqual(convertUnit(32, 'f', 'c'), { value: 0 });
  assert.deepEqual(convertUnit(-40, 'c', 'f'), { value: -40 });
  assert.deepEqual(convertUnit(0, 'c', 'k'), { value: 273.15 });
  assert.deepEqual(convertUnit(273.15, 'k', 'c'), { value: 0 });
});

test('P10 units are trimmed/case-insensitive and identity is exact', () => {
  assert.deepEqual(convertUnit(1, ' KM ', 'M'), { value: 1000 });
  assert.deepEqual(convertUnit(7.5, 'ft', 'ft'), { value: 7.5 });
  assert.deepEqual(convertUnit(36.6, 'c', 'c'), { value: 36.6 });
  assert.deepEqual(convertUnit(0, 'm', 'cm'), { value: 0 });
});

test('P10 invalid quantities are rejected', () => {
  assert.deepEqual(convertUnit(1, 'm', 'kg'), INVALID); // cross-category
  assert.deepEqual(convertUnit(1, 'c', 'm'), INVALID); // temperature cross-category
  assert.deepEqual(convertUnit(1, 'm', 'yards'), INVALID); // unknown symbol
  assert.deepEqual(convertUnit(1, 'm', ''), INVALID);
  assert.deepEqual(convertUnit(Number.NaN, 'm', 'cm'), INVALID);
  assert.deepEqual(convertUnit(Number.POSITIVE_INFINITY, 'm', 'cm'), INVALID);
  assert.deepEqual(convertUnit('5', 'm', 'cm'), INVALID);
  assert.deepEqual(convertUnit(1, null, 'cm'), INVALID);
  assert.deepEqual(convertUnit(1, 'm', undefined), INVALID);
});

test('P10 finite extremes never overflow spuriously and true overflow is INVALID (hostile-pass regression)', () => {
  assert.deepEqual(convertUnit(1e308, 'km', 'mi'), { value: 6.21371192237334e307 });
  assert.deepEqual(convertUnit(9e307, 'c', 'f'), { value: 1.62e308 });
  assert.deepEqual(convertUnit(1e308, 'f', 'c'), { value: 5.555555555555556e307 });
  assert.deepEqual(convertUnit(1e308, 'km', 'mm'), INVALID);
  assert.deepEqual(convertUnit(1e308, 'c', 'f'), INVALID);
});

test('P10 conversion is deterministic', () => {
  assert.deepEqual(convertUnit(3.25, 'ft', 'in'), convertUnit(3.25, 'ft', 'in'));
});
