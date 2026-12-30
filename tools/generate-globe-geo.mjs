/**
 * Writes src/public/globe/{countries,labels}.json: country outlines and one label point per country,
 * from Natural Earth 1:50m (public domain) as packaged by world-atlas. Deterministic.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { feature } from 'topojson-client';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = resolve(ROOT, 'src/public/globe');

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

const topology = JSON.parse(readFileSync(resolve(ROOT, 'node_modules/world-atlas/countries-50m.json'), 'utf8'));
const countries = [];
const labels = [];
for (const f of feature(topology, topology.objects.countries).features) {
  const source = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const polygons = round(source.map((rings) => rings.map(unwrap)));
  countries.push({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: polygons } });
  const best = polygons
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

// Separate files so the renderer's worker fetches and parses them, off the main thread.
mkdirSync(OUT, { recursive: true });
for (const [name, features] of Object.entries({ countries, labels })) {
  writeFileSync(resolve(OUT, `${name}.json`), `${JSON.stringify({ type: 'FeatureCollection', features })}\n`, 'utf8');
}
console.log(`Wrote ${countries.length} countries, ${labels.length} labels`);
