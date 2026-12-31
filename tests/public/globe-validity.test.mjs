// Shipped globe geometry must be valid GeoJSON by construction: no empty
// MultiPolygons, no consecutive duplicate points, no repeated vertices, no
// self-touching/self-crossing rings. Guards generator drift in CI (the
// generator itself is not run by tests).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const orient = (a, b, c) => {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
};
const onSegment = (a, b, c) =>
  orient(a, b, c) === 0 &&
  b[0] >= Math.min(a[0], c[0]) &&
  b[0] <= Math.max(a[0], c[0]) &&
  b[1] >= Math.min(a[1], c[1]) &&
  b[1] <= Math.max(a[1], c[1]);
const segTouch = (p1, p2, p3, p4) => {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  if (o1 !== o2 && o3 !== o4) return true;
  return (
    (o1 === 0 && onSegment(p1, p3, p2)) ||
    (o2 === 0 && onSegment(p1, p4, p2)) ||
    (o3 === 0 && onSegment(p3, p1, p4)) ||
    (o4 === 0 && onSegment(p3, p2, p4))
  );
};

function checkRing(ring, label) {
  assert.ok(ring.length >= 4, `${label}: ring has ${ring.length} positions`);
  const seen = new Set();
  for (let i = 0; i < ring.length - 1; i++) {
    const k = `${ring[i][0]},${ring[i][1]}`;
    assert.ok(!seen.has(k), `${label}: repeated vertex ${k} at ${i}`);
    seen.add(k);
    const next = ring[i + 1];
    assert.ok(ring[i][0] !== next[0] || ring[i][1] !== next[1], `${label}: consecutive duplicate at ${i}`);
  }
  assert.deepEqual(ring[ring.length - 1], ring[0], `${label}: ring not closed`);
  for (let i = 0; i < ring.length - 1; i++) {
    for (let j = i + 2; j < ring.length - 1; j++) {
      if (i === 0 && j === ring.length - 2) continue;
      assert.ok(!segTouch(ring[i], ring[i + 1], ring[j], ring[j + 1]), `${label}: segments ${i}/${j} touch or cross`);
    }
  }
}

for (const name of ['countries', 'provinces', 'areas']) {
  test(`shipped ${name}.json geometry is valid and non-empty`, () => {
    const fc = JSON.parse(readFileSync(new URL(`../../src/public/globe/${name}.json`, import.meta.url), 'utf8'));
    assert.ok(fc.features.length > 0, `${name}: no features`);
    for (const [fi, f] of fc.features.entries()) {
      assert.equal(f.geometry.type, 'MultiPolygon');
      assert.ok(f.geometry.coordinates.length > 0, `${name} feature ${fi}: empty MultiPolygon`);
      for (const [pi, rings] of f.geometry.coordinates.entries()) {
        assert.ok(rings.length > 0, `${name} feature ${fi} poly ${pi}: no rings`);
        rings.forEach((ring, ri) => checkRing(ring, `${name} f${fi} p${pi} r${ri}`));
      }
    }
  });
}

test('required drawn areas CA, GB, CA_QC, CA_ON are present with geometry', () => {
  const fc = JSON.parse(readFileSync(new URL('../../src/public/globe/areas.json', import.meta.url), 'utf8'));
  const ids = fc.features.map((f) => f.properties.areaId).sort();
  assert.deepEqual(ids, ['CA', 'CA_ON', 'CA_QC', 'GB']);
  for (const f of fc.features) assert.ok(f.geometry.coordinates.length > 0, `${f.properties.areaId} empty`);
});
