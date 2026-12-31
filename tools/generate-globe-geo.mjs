/**
 * Writes src/public/globe/{countries,labels,provinces,cities,areas}.json from Natural Earth
 * (public domain). Countries come from world-atlas 110m (globe-scale detail; keeps the
 * shipped globe inside its 900 KiB gzip budget); provinces and cities from the Natural
 * Earth v5.1.2 50m release, downloaded once into tmp/geo and checked against the digests
 * below, with provinces Douglas-Peucker-simplified. Deterministic.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { feature } from 'topojson-client';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = resolve(ROOT, 'src/public/globe');

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson';
const SOURCES = {
  ne_50m_admin_1_states_provinces: '69a0e06e640b2d505858ae1cb63034e4677f3000b35a98e16312932b98c426b9',
  ne_50m_populated_places_simple: '8e70756b39fae9bcdc1e332bfc510c024c5edd3a13203ffd20092ee37b61d978',
};

// Areas named in signed bundles that are drawn as shapes. Cities stay points.
const COUNTRY_AREAS = { CA: 'Canada', GB: 'United Kingdom' };
const PROVINCE_AREAS = { CA_QC: 'CA-QC', CA_ON: 'CA-ON' };

async function naturalEarth(name) {
  const path = resolve(ROOT, 'tmp/geo', `${name}.geojson`);
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    const res = await fetch(`${NE}/${name}.geojson`);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
    mkdirSync(resolve(ROOT, 'tmp/geo'), { recursive: true });
    writeFileSync(path, bytes);
  }
  if (createHash('sha256').update(bytes).digest('hex') !== SOURCES[name]) throw new Error(`${name}: digest differs`);
  return JSON.parse(bytes.toString('utf8')).features;
}

const round = (c) => (typeof c === 'number' ? Math.round(c * 100) / 100 : c.map(round));

// A ring that crosses the date line jumps from +180 to -180, which draws a band around the whole
// globe. Keep longitudes continuous instead; a ring that circles a pole is closed through it.
function unwrap(ring) {
  let shift = 0;
  const out = ring.map((point, i) => {
    const step = i ? point[0] - ring[i - 1][0] : 0;
    if (step > 180) shift -= 360;
    else if (step < -180) shift += 360;
    return [point[0] + shift, point[1]];
  });
  if (shift !== 0) {
    const pole = out.reduce((sum, p) => sum + p[1], 0) < 0 ? -90 : 90;
    out.push([out.at(-1)[0], pole], [out[0][0], pole], out[0]);
  }
  return out;
}

const wrapLongitude = ([lon, lat]) => [((((lon + 180) % 360) + 360) % 360) - 180, lat];

// Planar shoelace area and centroid. Good enough to place a label inside a country's largest part.
function ringStats(ring) {
  let area = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const cross = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    area += cross;
    x += (ring[i][0] + ring[i + 1][0]) * cross;
    y += (ring[i][1] + ring[i + 1][1]) * cross;
  }
  return area === 0 ? null : { area: Math.abs(area / 2), at: [x / (3 * area), y / (3 * area)] };
}

function simplifyRing(ring, epsilon) {
  if (!ring || ring.length < 4 || epsilon <= 0) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ax, ay] = ring[first];
    const [bx, by] = ring[last];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let maxDist = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const [px, py] = ring[i];
      const dist = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      if (dist > maxDist) {
        maxDist = dist;
        index = i;
      }
    }
    if (maxDist > epsilon && index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out = ring.filter((_, i) => keep[i]);
  return out.length >= 4 ? out : ring;
}

function hasSelfIntersection(ring) {
  const segIntersect = (p1, p2, p3, p4) => {
    const d1 = (p4[0] - p3[0]) * (p1[1] - p3[1]) - (p4[1] - p3[1]) * (p1[0] - p3[0]);
    const d2 = (p4[0] - p3[0]) * (p2[1] - p3[1]) - (p4[1] - p3[1]) * (p2[0] - p3[0]);
    const d3 = (p2[0] - p1[0]) * (p3[1] - p1[1]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);
    const d4 = (p2[0] - p1[0]) * (p4[1] - p1[1]) - (p2[1] - p1[1]) * (p4[0] - p1[0]);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let i = 0; i < ring.length - 1; i++) {
    for (let j = i + 2; j < ring.length - 1; j++) {
      if (i === 0 && j === ring.length - 2) continue;
      if (segIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

// Simplify, then round; if either step created a self-intersection (bowtie),
// fall back to the rounded original, then the unrounded original. Checked
// AFTER rounding because 2dp snapping itself can create crossings (pass-2r).
function finishRing(ring, epsilon) {
  const unwrapped = unwrap(ring);
  const roundedSimplified = round(simplifyRing(unwrapped, epsilon));
  if (!hasSelfIntersection(roundedSimplified)) return roundedSimplified;
  const roundedOriginal = round(unwrapped);
  if (!hasSelfIntersection(roundedOriginal)) return roundedOriginal;
  if (!hasSelfIntersection(unwrapped)) return unwrapped;
  return null; // source ring itself self-intersects: drop it (validity over decoration)
}

const topology = JSON.parse(readFileSync(resolve(ROOT, 'node_modules/world-atlas/countries-110m.json'), 'utf8'));
const countries = [];
const labels = [];
const multiPolygon = (geometry, epsilon = 0) => {
  const source = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return {
    type: 'MultiPolygon',
    coordinates: source
      .map((rings) => rings.map((r) => finishRing(r, epsilon)).filter(Boolean))
      .filter((rings) => rings.length > 0),
  };
};
const shape = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry });
const areas = [];
for (const f of feature(topology, topology.objects.countries).features) {
  const geometry = multiPolygon(f.geometry);
  countries.push(shape(geometry));
  for (const [areaId, name] of Object.entries(COUNTRY_AREAS)) {
    if (f.properties.name === name) areas.push(shape(geometry, { areaId }));
  }
  const best = geometry.coordinates
    .map((p) => ringStats(p[0]))
    .filter(Boolean)
    .sort((a, b) => b.area - a.area)[0];
  if (!best) continue;
  const rank = best.area > 600 ? 1 : best.area > 60 ? 2 : 3;
  labels.push({
    type: 'Feature',
    properties: { name: f.properties.name, rank },
    geometry: { type: 'Point', coordinates: round(wrapLongitude(best.at)) },
  });
}

const provinces = [];
for (const f of await naturalEarth('ne_50m_admin_1_states_provinces')) {
  const geometry = multiPolygon(f.geometry, 0.04);
  provinces.push(shape(geometry));
  for (const [areaId, code] of Object.entries(PROVINCE_AREAS)) {
    if (f.properties.iso_3166_2 === code) areas.push(shape(geometry, { areaId }));
  }
}
const wanted = [...Object.keys(COUNTRY_AREAS), ...Object.keys(PROVINCE_AREAS)];
const missing = wanted.filter((id) => !areas.some((a) => a.properties.areaId === id));
if (missing.length) throw new Error(`No shape for ${missing.join(', ')}`);
areas.sort((a, b) => a.properties.areaId.localeCompare(b.properties.areaId));

const cities = (await naturalEarth('ne_50m_populated_places_simple')).map((f) => {
  const { name, scalerank } = f.properties;
  return shape(
    { type: 'Point', coordinates: round(f.geometry.coordinates) },
    { name, rank: scalerank <= 1 ? 1 : scalerank <= 4 ? 2 : 3 },
  );
});

// Separate files so the renderer's worker fetches and parses them, off the main thread.
mkdirSync(OUT, { recursive: true });
for (const [name, features] of Object.entries({ countries, labels, provinces, cities, areas })) {
  writeFileSync(resolve(OUT, `${name}.json`), `${JSON.stringify({ type: 'FeatureCollection', features })}\n`, 'utf8');
}
console.log(
  `Wrote ${countries.length} countries, ${labels.length} labels, ${provinces.length} provinces, ${cities.length} cities, ${areas.length} areas`,
);
