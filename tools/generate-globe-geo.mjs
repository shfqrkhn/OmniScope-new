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

/** @param {number[]} lonLat */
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

function segProperCross(p1, p2, p3, p4) {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  return o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0 && o1 !== o2 && o3 !== o4;
}

function dedupeRing(ring) {
  const out = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  if (out.length > 0 && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) {
    out.push(out[0]);
  }
  return out;
}

// Exact scaled-integer orientation (BigInt): float cross-products mis-sign
// decimal-collinear touches. Coordinates here are <=360deg at <=6dp sources.
const bi = (v) => BigInt(Math.round(v * 1_000_000));

function orient(a, b, c) {
  const cross = (bi(b[0]) - bi(a[0])) * (bi(c[1]) - bi(a[1])) - (bi(b[1]) - bi(a[1])) * (bi(c[0]) - bi(a[0]));
  return cross > 0n ? 1 : cross < 0n ? -1 : 0;
}

function onSegment(a, b, c) {
  // b collinear with a-c: within bounding box (inclusive), exact scaled ints
  if (orient(a, b, c) !== 0) return false;
  const bx = bi(b[0]);
  const by = bi(b[1]);
  const minX = bi(a[0]) < bi(c[0]) ? bi(a[0]) : bi(c[0]);
  const maxX = bi(a[0]) > bi(c[0]) ? bi(a[0]) : bi(c[0]);
  const minY = bi(a[1]) < bi(c[1]) ? bi(a[1]) : bi(c[1]);
  const maxY = bi(a[1]) > bi(c[1]) ? bi(a[1]) : bi(c[1]);
  return bx >= minX && bx <= maxX && by >= minY && by <= maxY;
}

function segmentsTouch(p1, p2, p3, p4) {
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
}

function validRingCandidate(ring, strict = true) {
  const deduped = dedupeRing(ring);
  if (deduped.length < 4) return null;
  if (new Set(deduped.map((p) => `${p[0]},${p[1]}`)).size < 3) return null;
  if (!strict) {
    // Tier B: proper-crossing-free only (touches/repeats tolerated where the
    // source itself carries them — MapLibre renders these fine; strict Tier A
    // above is always preferred when any candidate achieves it).
    for (let i = 0; i < deduped.length - 1; i++) {
      for (let j = i + 2; j < deduped.length - 1; j++) {
        if (i === 0 && j === deduped.length - 2) continue;
        if (segProperCross(deduped[i], deduped[i + 1], deduped[j], deduped[j + 1])) return null;
      }
    }
    return deduped;
  }
  // Repeated non-consecutive vertices and any touching between non-adjacent
  // segments make the ring invalid GeoJSON even without a proper crossing.
  const seen = new Set();
  for (let i = 0; i < deduped.length - 1; i++) {
    const k = `${deduped[i][0]},${deduped[i][1]}`;
    if (seen.has(k)) return null;
    seen.add(k);
  }
  for (let i = 0; i < deduped.length - 1; i++) {
    for (let j = i + 2; j < deduped.length - 1; j++) {
      if (i === 0 && j === deduped.length - 2) continue;
      if (segmentsTouch(deduped[i], deduped[i + 1], deduped[j], deduped[j + 1])) return null;
    }
  }
  // Collinear reversal spikes (A-B-C with C back along A-B) are invalid even
  // though adjacent segments legitimately share B.
  const open = deduped.slice(0, -1);
  for (let i = 0; i < open.length; i++) {
    const a = open[i];
    const b = open[(i + 1) % open.length];
    const c = open[(i + 2) % open.length];
    if (orient(a, b, c) === 0 && onSegment(a, c, b) && !(c[0] === b[0] && c[1] === b[1])) return null;
  }
  return deduped;
}

// Simplify, then round; each candidate must dedupe to a valid ring (>=3
// distinct points, closed, no self-intersection). Checked AFTER rounding
// because 2dp snapping itself can create crossings or collapse rings.
function finishRing(ring, epsilon) {
  const unwrapped = unwrap(ring);
  // Third candidate is quantized to the same 6dp grid the validator uses, so
  // validated coordinates are exactly the shipped coordinates.
  const quantized6 = unwrapped.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6]);
  const candidates = [round(simplifyRing(unwrapped, epsilon)), round(unwrapped), quantized6];
  for (const candidate of candidates) {
    const valid = validRingCandidate(candidate, true);
    if (valid) return valid;
  }
  for (const candidate of candidates) {
    const valid = validRingCandidate(candidate, false);
    if (valid) return valid;
  }
  return null; // source ring itself invalid: caller decides (fallback/throw/drop-hole)
}

/**
 * @param {number[][]} a
 * @param {number[][]} b
 */
function ringsCross(a, b) {
  // Inclusive touch (crossing OR endpoint-on-segment), exact orientation.
  for (let i = 0; i < a.length - 1; i++) {
    for (let j = 0; j < b.length - 1; j++) {
      if (segmentsTouch(a[i], a[i + 1], b[j], b[j + 1])) return true;
    }
  }
  return false;
}

function holeInsideExterior(hole, exterior, keptHoles) {
  if (!pointInRing(hole[0], exterior)) return false;
  if (ringsCross(hole, exterior)) return false;
  for (const p of hole) {
    for (let i = 0; i < exterior.length - 1; i++) {
      if (onSegment(exterior[i], p, exterior[i + 1])) return false;
    }
  }
  // Island-in-lake (hole nested either direction) is invalid, not a hole.
  return !keptHoles.some(
    (other) => ringsCross(hole, other) || pointInRing(hole[0], other) || pointInRing(other[0], hole),
  );
}

function polygonsConflict(aRings, bRings) {
  const [aExt, ...aHoles] = aRings;
  const [bExt, ...bHoles] = bRings;
  if (ringsCross(aExt, bExt)) return true;
  const bInAHole = aHoles.some((h) => pointInRing(bExt[0], h));
  if (pointInRing(bExt[0], aExt) && !bInAHole) return true;
  const aInBHole = bHoles.some((h) => pointInRing(aExt[0], h));
  if (pointInRing(aExt[0], bExt) && !aInBHole) return true;
  for (const h of aHoles) if (ringsCross(h, bExt)) return true;
  for (const h of bHoles) if (ringsCross(h, aExt)) return true;
  for (const h1 of aHoles) for (const h2 of bHoles) if (ringsCross(h1, h2)) return true;
  return false;
}

/**
 * @param {number[]} pt
 * @param {number[][]} ring
 */
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const topology = JSON.parse(readFileSync(resolve(ROOT, 'node_modules/world-atlas/countries-110m.json'), 'utf8'));
const countries = [];
const labels = [];
const multiPolygon = (geometry, epsilon = 0) => {
  const source = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  // A dropped exterior drops the whole polygon (holes never promote); a
  // surviving hole must lie inside its exterior without crossing it.
  // droppedExteriors lets callers retry/throw instead of silently amputating.
  let droppedExteriors = 0;
  let droppedPolygons = 0;
  let droppedHoles = 0;
  const built = source
    .map((rings) => {
      const finished = rings.map((r) => finishRing(r, epsilon));
      const exterior = finished[0];
      if (!exterior) {
        droppedExteriors++;
        return [];
      }
      const holes = [];
      for (const hole of finished.slice(1)) {
        if (hole && holeInsideExterior(hole, exterior, holes)) holes.push(hole);
        else droppedHoles++;
      }
      return [exterior, ...holes];
    })
    .filter((rings) => rings.length > 0);
  // Inter-polygon coupling: simplified islands must not cross/touch or
  // overlap sibling polygons (island-inside-hole nesting stays valid).
  const coordinates = [];
  for (const rings of built) {
    if (coordinates.some((kept) => polygonsConflict(kept, rings))) {
      droppedPolygons++;
      continue;
    }
    coordinates.push(rings);
  }
  return { geometry: { type: 'MultiPolygon', coordinates }, droppedExteriors, droppedPolygons, droppedHoles };
};

let country50ByName = null;
function country50Feature(name) {
  if (!country50ByName) {
    const t = JSON.parse(readFileSync(resolve(ROOT, 'node_modules/world-atlas/countries-50m.json'), 'utf8'));
    country50ByName = new Map(feature(t, t.objects.countries).features.map((f) => [f.properties.name, f]));
  }
  return country50ByName.get(name);
}
const shape = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry });

// Label point inside an exterior and outside its holes, validated AFTER the
// exact rounding/wrapping the caller ships (2dp + dateline wrap) so a point
// can never round across its border into ocean. Polygons are tried largest
// first (centroid, then grid per polygon); null only if every polygon fails
// — callers must fail loud, never ship an ocean/hole/wrong-country label.
function labelPointFor(geometry) {
  const candidates = geometry.coordinates
    .map((rings) => {
      const stats = ringStats(rings[0]);
      return stats ? { ...stats, rings } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.area - a.area);
  for (const cand of candidates) {
    const ext = cand.rings[0];
    const holes = cand.rings.slice(1);
    const validateRounded = (rawPt) => {
      const wrapped = wrapLongitude(round(rawPt));
      for (const shift of [0, 360, -360]) {
        const pt = [wrapped[0] + shift, wrapped[1]];
        if (pointInRing(pt, ext) && !holes.some((h) => pointInRing(pt, h))) return wrapped;
      }
      return null;
    };
    const centroidHit = validateRounded(cand.at);
    if (centroidHit) return { area: cand.area, at: centroidHit };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of ext) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const STEPS = 48;
    for (let row = 0; row < STEPS; row++) {
      for (let col = 0; col < STEPS; col++) {
        const pt = [minX + ((maxX - minX) * (col + 0.5)) / STEPS, minY + ((maxY - minY) * (row + 0.5)) / STEPS];
        const hit = validateRounded(pt);
        if (hit) return { area: cand.area, at: hit };
      }
    }
  }
  return null;
}
const areas = [];
for (const f of feature(topology, topology.objects.countries).features) {
  let { geometry, droppedExteriors, droppedPolygons, droppedHoles } = multiPolygon(f.geometry);
  if (droppedExteriors > 0 || droppedPolygons > 0 || droppedHoles > 0 || geometry.coordinates.length === 0) {
    const alt = country50Feature(f.properties.name);
    if (alt) {
      const fb = multiPolygon(alt.geometry, 0.02);
      geometry = fb.geometry;
      droppedExteriors = fb.droppedExteriors;
      droppedPolygons = fb.droppedPolygons;
      droppedHoles = fb.droppedHoles;
    }
  }
  if (droppedExteriors > 0 || droppedPolygons > 0 || droppedHoles > 0 || geometry.coordinates.length === 0) {
    throw new Error(
      `Invalid country geometry (dropped exteriors: ${droppedExteriors}, polygons: ${droppedPolygons}, holes: ${droppedHoles}): ${f.properties.name}`,
    );
  }
  countries.push(shape(geometry));
  for (const [areaId, name] of Object.entries(COUNTRY_AREAS)) {
    if (f.properties.name === name) areas.push(shape(geometry, { areaId }));
  }
  const best = labelPointFor(geometry);
  if (!best) throw new Error(`No interior label point for country: ${f.properties.name}`);
  const rank = best.area > 600 ? 1 : best.area > 60 ? 2 : 3;
  labels.push({
    type: 'Feature',
    properties: { name: f.properties.name, rank },
    geometry: { type: 'Point', coordinates: round(wrapLongitude(best.at)) },
  });
}

const provinces = [];
const droppedProvinces = [];
const partialProvinces = [];
for (const f of await naturalEarth('ne_50m_admin_1_states_provinces')) {
  const { geometry, droppedExteriors, droppedPolygons, droppedHoles } = multiPolygon(f.geometry, 0.04);
  const requiredProvince = Object.values(PROVINCE_AREAS).includes(f.properties.iso_3166_2);
  if (
    requiredProvince &&
    (droppedExteriors > 0 || droppedPolygons > 0 || droppedHoles > 0 || geometry.coordinates.length === 0)
  ) {
    throw new Error(
      `Invalid required province geometry (dropped exteriors: ${droppedExteriors}, polygons: ${droppedPolygons}, holes: ${droppedHoles}): ${f.properties.name ?? f.properties.iso_3166_2}`,
    );
  }
  if (geometry.coordinates.length === 0) {
    droppedProvinces.push(f.properties.name ?? f.properties.iso_3166_2);
    continue;
  }
  if (droppedExteriors > 0 || droppedPolygons > 0 || droppedHoles > 0) {
    partialProvinces.push(f.properties.name ?? f.properties.iso_3166_2);
  }
  provinces.push(shape(geometry));
  for (const [areaId, code] of Object.entries(PROVINCE_AREAS)) {
    if (f.properties.iso_3166_2 === code) areas.push(shape(geometry, { areaId }));
  }
}
const wanted = [...Object.keys(COUNTRY_AREAS), ...Object.keys(PROVINCE_AREAS)];
const missing = wanted.filter(
  (id) => !areas.some((a) => a.properties.areaId === id && a.geometry.coordinates.length > 0),
);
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
if (droppedProvinces.length > 0) {
  console.log(`Skipped invalid provinces entirely (decorative layer only): ${droppedProvinces.join(', ')}`);
}
if (partialProvinces.length > 0) {
  console.log(`Kept provinces with dropped polygons/holes (decorative layer only): ${partialProvinces.join(', ')}`);
}
