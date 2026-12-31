// Shipped globe geometry must be crossing-free by construction: no empty
// MultiPolygons, no consecutive duplicate points, no PROPER self-crossings,
// holes strictly inside exteriors without touching or nesting. Tier-B rings
// (source-carried touches/repeats, proper-crossing-free) are tolerated where
// the generator's strict tier cannot be achieved — shipped geometry is
// therefore tier-valid, not strictly valid GeoJSON — see
// tools/generate-globe-geo.mjs. Guards generator drift in CI (the generator
// itself is not run by tests).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const bi = (v) => BigInt(Math.round(v * 1_000_000));
const orient = (a, b, c) => {
  const cross = (bi(b[0]) - bi(a[0])) * (bi(c[1]) - bi(a[1])) - (bi(b[1]) - bi(a[1])) * (bi(c[0]) - bi(a[0]));
  return cross > 0n ? 1 : cross < 0n ? -1 : 0;
};
const onSegment = (a, b, c) => {
  if (orient(a, b, c) !== 0) return false;
  const bx = bi(b[0]);
  const by = bi(b[1]);
  const minX = bi(a[0]) < bi(c[0]) ? bi(a[0]) : bi(c[0]);
  const maxX = bi(a[0]) > bi(c[0]) ? bi(a[0]) : bi(c[0]);
  const minY = bi(a[1]) < bi(c[1]) ? bi(a[1]) : bi(c[1]);
  const maxY = bi(a[1]) > bi(c[1]) ? bi(a[1]) : bi(c[1]);
  return bx >= minX && bx <= maxX && by >= minY && by <= maxY;
};
const pointInRing = (pt, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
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

function segProperCross(p1, p2, p3, p4) {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

function checkRing(ring, label) {
  assert.ok(ring.length >= 4, `${label}: ring has ${ring.length} positions`);
  const distinct = new Set(ring.map((p) => `${p[0]},${p[1]}`));
  assert.ok(distinct.size >= 3, `${label}: fewer than 3 distinct points`);
  for (let i = 0; i < ring.length - 1; i++) {
    const next = ring[i + 1];
    assert.ok(ring[i][0] !== next[0] || ring[i][1] !== next[1], `${label}: consecutive duplicate at ${i}`);
  }
  assert.deepEqual(ring[ring.length - 1], ring[0], `${label}: ring not closed`);
  for (let i = 0; i < ring.length - 1; i++) {
    for (let j = i + 2; j < ring.length - 1; j++) {
      if (i === 0 && j === ring.length - 2) continue;
      assert.ok(
        !segProperCross(ring[i], ring[i + 1], ring[j], ring[j + 1]),
        `${label}: segments ${i}/${j} properly cross`,
      );
    }
  }
}

function assertHolesValid(rings, label) {
  const [exterior, ...holes] = rings;
  holes.forEach((hole, hi) => {
    assert.ok(pointInRing(hole[0], exterior), `${label} hole ${hi}: first vertex outside exterior`);
    for (const p of hole) {
      for (let i = 0; i < exterior.length - 1; i++) {
        assert.ok(!onSegment(exterior[i], p, exterior[i + 1]), `${label} hole ${hi}: vertex on exterior`);
      }
    }
    for (let i = 0; i < hole.length - 1; i++) {
      for (let j = 0; j < exterior.length - 1; j++) {
        assert.ok(
          !segTouch(hole[i], hole[i + 1], exterior[j], exterior[j + 1]),
          `${label} hole ${hi} touches exterior`,
        );
      }
    }
    holes.slice(hi + 1).forEach((other, k) => {
      assert.ok(
        !pointInRing(hole[0], other) && !pointInRing(other[0], hole),
        `${label} holes ${hi}/${hi + 1 + k} nested`,
      );
      for (let i = 0; i < hole.length - 1; i++) {
        for (let j = 0; j < other.length - 1; j++) {
          assert.ok(
            !segTouch(hole[i], hole[i + 1], other[j], other[j + 1]),
            `${label} holes ${hi}/${hi + 1 + k} touch`,
          );
        }
      }
    });
  });
}

for (const name of ['countries', 'provinces', 'areas']) {
  test(`shipped ${name}.json geometry is crossing-free and non-empty`, () => {
    const fc = JSON.parse(readFileSync(new URL(`../../src/public/globe/${name}.json`, import.meta.url), 'utf8'));
    assert.ok(fc.features.length > 0, `${name}: no features`);
    for (const [fi, f] of fc.features.entries()) {
      assert.equal(f.geometry.type, 'MultiPolygon');
      assert.ok(f.geometry.coordinates.length > 0, `${name} feature ${fi}: empty MultiPolygon`);
      for (const [pi, rings] of f.geometry.coordinates.entries()) {
        assert.ok(rings.length > 0, `${name} feature ${fi} poly ${pi}: no rings`);
        rings.forEach((ring, ri) => checkRing(ring, `${name} f${fi} p${pi} r${ri}`));
        assertHolesValid(rings, `${name} f${fi} p${pi}`);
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
