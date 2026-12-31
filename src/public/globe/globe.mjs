/**
 * 3D globe view (MapLibre GL, globe projection). Draws only files shipped with the app:
 * no tiles, fonts, sprites or any request that depends on where the user is looking.
 * The card list stays the complete, accessible view; removing this folder leaves it working.
 */

// Camera targets for the areas named in signed bundles, and the marker position for cities.
// An area with no anchor (including World) is not drawn.
const ANCHORS = {
  CA: [-106, 56],
  CA_QC: [-72, 51],
  CA_QC_MTL: [-73.57, 45.5],
  CA_QC_QBC: [-71.21, 46.81],
  CA_ON: [-85, 50],
  CA_ON_OTT: [-75.7, 45.42],
  CA_ON_TOR: [-79.38, 43.65],
  GB: [-2.5, 54],
};
const AREA_ZOOM = { CA: 2.4, CA_QC: 3.6, CA_ON: 3.6, GB: 3.6 };
/** @type {[number, number]} */
const HOME_CENTER = [-55, 38];
const FONT = ['sans-serif'];
const EMPTY = { type: 'FeatureCollection', features: [] };

// Zoom at which the whole sphere fits the stage, whatever its size.
function homeView(container) {
  const size = Math.min(container.clientWidth, container.clientHeight) * 1.1;
  const zoom = Math.log2((size * Math.PI * Math.cos((HOME_CENTER[1] * Math.PI) / 180)) / 512);
  return { center: HOME_CENTER, zoom };
}

// Meridians and parallels every 30 degrees.
function graticule() {
  const lines = [];
  for (let lon = -180; lon < 180; lon += 30) lines.push(Array.from({ length: 33 }, (_, i) => [lon, -80 + i * 5]));
  for (let lat = -60; lat <= 60; lat += 30) lines.push(Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat]));
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } };
}

const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Absolute URLs: the renderer's worker fetches these.
const asset = (name) => new URL(`globe/${name}.json`, document.baseURI).href;

/** @returns {import('maplibre-gl').StyleSpecification} */
function style() {
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: { 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.6, 7, 0] },
    light: { anchor: 'viewport', position: [1.5, 210, 40] },
    sources: {
      countries: { type: 'geojson', data: asset('countries') },
      labels: { type: 'geojson', data: asset('labels') },
      provinces: { type: 'geojson', data: asset('provinces') },
      cities: { type: 'geojson', data: asset('cities') },
      events: { type: 'geojson', data: EMPTY },
      eventAreas: { type: 'geojson', data: EMPTY },
      graticule: { type: 'geojson', data: graticule() },
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': '#11233f' } },
      { id: 'grid', type: 'line', source: 'graticule', paint: { 'line-color': '#3d5a85', 'line-width': 0.6 } },
      { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': '#343c48' } },
      {
        id: 'province-borders',
        type: 'line',
        source: 'provinces',
        minzoom: 2.5,
        paint: { 'line-color': '#596477', 'line-width': 0.5 },
      },
      { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': '#7a8597', 'line-width': 0.7 } },
      {
        id: 'event-area',
        type: 'fill',
        source: 'eventAreas',
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.3 },
      },
      {
        id: 'event-area-edge',
        type: 'line',
        source: 'eventAreas',
        paint: { 'line-color': ['get', 'color'], 'line-width': 1.6 },
      },
      ...[
        [1, 0],
        [2, 2.5],
        [3, 4],
      ].map(
        /** @returns {import('maplibre-gl').SymbolLayerSpecification} */ ([rank, minzoom]) => ({
          id: `label-${rank}`,
          type: 'symbol',
          source: 'labels',
          minzoom,
          filter: ['==', ['get', 'rank'], rank],
          layout: {
            'text-field': ['get', 'name'],
            'text-font': FONT,
            'text-size': 11,
            'text-transform': 'uppercase',
            'text-letter-spacing': 0.08,
          },
          paint: { 'text-color': '#aab4c3', 'text-halo-color': '#0d1420', 'text-halo-width': 1.2 },
        }),
      ),
      ...[
        [1, 3],
        [2, 4],
        [3, 5.5],
      ].map(
        /** @returns {import('maplibre-gl').SymbolLayerSpecification} */ ([rank, minzoom]) => ({
          id: `city-${rank}`,
          type: 'symbol',
          source: 'cities',
          minzoom,
          filter: ['==', ['get', 'rank'], rank],
          layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 10 },
          paint: { 'text-color': '#d5dbe6', 'text-halo-color': '#0d1420', 'text-halo-width': 1.2 },
        }),
      ),
      {
        id: 'event-halo',
        type: 'circle',
        source: 'events',
        paint: { 'circle-radius': 18, 'circle-color': ['get', 'color'], 'circle-opacity': 0.22 },
      },
      {
        id: 'event-dot',
        type: 'circle',
        source: 'events',
        paint: {
          'circle-radius': ['+', 4, ['get', 'impact']],
          'circle-color': ['get', 'color'],
          'circle-stroke-color': '#0d1420',
          'circle-stroke-width': 1.5,
        },
      },
      {
        id: 'event-name',
        type: 'symbol',
        source: 'events',
        minzoom: 3,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT,
          'text-size': 13,
          'text-offset': [0, 1.4],
          'text-anchor': 'top',
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#0d1420', 'text-halo-width': 1.6 },
      },
    ],
  };
}

const COLORS = { confirmed: '#ff6b4a', disputed: '#f5c518', forecast: '#4fc3f7' };

/**
 * One drawing per area that has reports, at the precision the area has: a country or province is
 * filled as a shape, a city is a point. Several reports for one area share it.
 */
export function eventLayers(events, areaNames, shapes) {
  const byArea = new Map();
  for (const ev of events) {
    for (const areaId of ev.areaIds) {
      if (!ANCHORS[areaId]) continue;
      const list = byArea.get(areaId) || [];
      list.push(ev);
      byArea.set(areaId, list);
    }
  }
  const points = [];
  const areas = [];
  for (const [areaId, list] of byArea) {
    const top = [...list].sort((a, b) => b.impact - a.impact)[0];
    const properties = {
      areaId,
      name: areaNames.get(areaId)?.label ?? '',
      ids: list.map((e) => e.id).join(' '),
      impact: top.impact,
      color: COLORS[top.status],
    };
    const shape = shapes.features.find((f) => f.properties.areaId === areaId);
    if (shape) areas.push({ type: 'Feature', properties, geometry: shape.geometry });
    else points.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: ANCHORS[areaId] } });
  }
  // Countries first, so a province drawn inside one stays on top and clickable.
  areas.sort((a, b) => a.properties.areaId.length - b.properties.areaId.length);
  return {
    points: { type: 'FeatureCollection', features: points },
    areas: { type: 'FeatureCollection', features: areas },
  };
}

export async function createGlobe(container, { onSelect }) {
  // MapLibre CSS arrives with the globe (deferred start), never render-blocking.
  if (!document.querySelector('link[data-maplibre-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.setAttribute('href', 'vendor/maplibre-gl.css');
    link.dataset.maplibreCss = '';
    document.head.append(link);
  }
  const maplibre = await import(new URL('vendor/maplibre-gl.mjs', document.baseURI).href);
  maplibre.setWorkerUrl(new URL('vendor/maplibre-gl-worker.mjs', document.baseURI).href);
  const shapes = await (await fetch(asset('areas'), { credentials: 'omit', referrerPolicy: 'no-referrer' })).json();
  let map;
  try {
    map = new maplibre.Map({
      container,
      style: style(),
      ...homeView(container),
      attributionControl: false,
      fadeDuration: 0,
      maxZoom: 7,
      pitchWithRotate: false,
      canvasContextAttributes: { antialias: true },
      pixelRatio: Math.min(globalThis.devicePixelRatio || 1, 2),
    });
    await new Promise((done, fail) => {
      map.once('load', done);
      map.once('error', (e) => fail(e.error));
    });
    map.getCanvas().setAttribute('aria-label', '3D globe. Arrow keys rotate, plus and minus zoom.');

    // One handler for both kinds of drawing: a point wins over the shapes under it.
    // Guarded: after WebGL context loss queryRenderedFeatures can throw.
    const drawn = (point) => {
      try {
        return map.queryRenderedFeatures(point, { layers: ['event-dot', 'event-area'] });
      } catch {
        return [];
      }
    };
    map.on('click', (e) => {
      const hits = drawn(e.point);
      const hit = hits.find((f) => f.layer.id === 'event-dot') ?? hits[0];
      if (hit) onSelect(hit.properties.areaId, hit.properties.ids.split(' '));
    });
    map.on('mousemove', (e) => {
      map.getCanvas().style.cursor = drawn(e.point).length ? 'pointer' : '';
    });

    const move = (camera) => (reducedMotion() ? map.jumpTo(camera) : map.easeTo({ ...camera, duration: 900 }));

    return {
      setEvents(events, areaNames) {
        const { points, areas } = eventLayers(events, areaNames, shapes);
        // After WebGL context loss MapLibre drops its sources; the list remains
        // the complete view, so degrading silently is correct (no page error).
        // data-drawn records only what was actually set on a live source.
        /** @type {import('maplibre-gl').GeoJSONSource | undefined} */
        const eventsSource = map.getSource('events');
        /** @type {import('maplibre-gl').GeoJSONSource | undefined} */
        const areasSource = map.getSource('eventAreas');
        const drawn = {};
        if (eventsSource) {
          eventsSource.setData(points);
          for (const f of points.features) drawn[f.properties.areaId] = f.properties.ids.split(' ');
        }
        if (areasSource) {
          areasSource.setData(areas);
          for (const f of areas.features) drawn[f.properties.areaId] = f.properties.ids.split(' ');
        }
        container.dataset.drawn = JSON.stringify(drawn);
      },
      focusArea(areaId) {
        try {
          move(ANCHORS[areaId] ? { center: ANCHORS[areaId], zoom: AREA_ZOOM[areaId] ?? 4.4 } : homeView(container));
        } catch {}
      },
      zoomBy(step) {
        try {
          move({ zoom: map.getZoom() + step });
        } catch {}
      },
      reset() {
        try {
          move({ ...homeView(container), bearing: 0, pitch: 0 });
        } catch {}
      },
      hasAnchor: (areaId) => Boolean(ANCHORS[areaId]),
      remove() {
        try {
          map.remove();
        } catch {}
      },
    };
  } catch (err) {
    try {
      if (map) map.remove();
    } catch {}
    try {
      while (container.firstChild) container.firstChild.remove();
    } catch {}
    throw err;
  }
}
