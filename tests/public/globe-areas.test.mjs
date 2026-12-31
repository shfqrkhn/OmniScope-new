// H1: a report is drawn at the precision its area has. Provinces and countries are areas, cities are points.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { eventLayers } from '../../src/public/globe/globe.mjs';

const shapes = JSON.parse(readFileSync(new URL('../../src/public/globe/areas.json', import.meta.url), 'utf8'));
const names = new Map(['CA', 'CA_QC', 'CA_QC_MTL', 'GB'].map((id) => [id, { label: id }]));
const event = (id, areaId) => ({ id, areaIds: [areaId], impact: 2, status: 'confirmed' });

// Ray casting over every outer ring.
const contains = (geometry, [x, y]) =>
  geometry.coordinates.some(([ring]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  });

test('a province report draws the province, not a point', () => {
  const { points, areas } = eventLayers([event('r1', 'CA_QC')], names, shapes);
  assert.equal(points.features.length, 0);
  assert.equal(areas.features.length, 1);
  const [area] = areas.features;
  assert.equal(area.properties.areaId, 'CA_QC');
  assert.equal(area.properties.ids, 'r1');
  assert.ok(contains(area.geometry, [-72, 47]), 'covers central Québec');
  assert.ok(!contains(area.geometry, [-79.4, 43.7]), 'does not cover Toronto');
});

test('a city report stays a point', () => {
  const { points, areas } = eventLayers([event('r2', 'CA_QC_MTL')], names, shapes);
  assert.equal(areas.features.length, 0);
  assert.deepEqual(points.features[0].geometry.coordinates, [-73.57, 45.5]);
});

test('a country report draws the country', () => {
  const { points, areas } = eventLayers([event('r3', 'CA'), event('r4', 'GB')], names, shapes);
  assert.equal(points.features.length, 0);
  assert.deepEqual(
    areas.features.map((f) => f.properties.areaId),
    ['CA', 'GB'],
  );
});
