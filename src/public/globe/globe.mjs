/**
 * 3D globe view (MapLibre GL, globe projection). Draws only files shipped with the app:
 * no tiles, fonts, sprites or any request that depends on where the user is looking.
 * The card list stays the complete, accessible view; removing this folder leaves it working.
 */

// Display anchors for the areas named in signed bundles. These are approximate label points,
// not boundaries. An area with no anchor (including World) gets no marker.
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
const asset = (name) => new URL(`/globe/${name}.json`, globalThis.location.origin).href;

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
      events: { type: 'geojson', data: EMPTY },
      graticule: { type: 'geojson', data: graticule() },
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': '#11233f' } },
      { id: 'grid', type: 'line', source: 'graticule', paint: { 'line-color': '#3d5a85', 'line-width': 0.6 } },
      { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': '#343c48' } },
      { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': '#7a8597', 'line-width': 0.7 } },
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

// One marker per anchored area; several events at one place share it and are all listed on click.
function eventFeatures(events, areaNames) {
  const byArea = new Map();
  for (const ev of events) {
    for (const areaId of ev.areaIds) {
      if (!ANCHORS[areaId]) continue;
      const list = byArea.get(areaId) || [];
      list.push(ev);
      byArea.set(areaId, list);
    }
  }
  return {
    type: 'FeatureCollection',
    features: [...byArea].map(([areaId, list]) => {
      const top = [...list].sort((a, b) => b.impact - a.impact)[0];
      return {
        type: 'Feature',
        properties: {
          areaId,
          name: areaNames.get(areaId)?.label ?? '',
          ids: list.map((e) => e.id).join(' '),
          impact: top.impact,
          color: COLORS[top.status],
        },
        geometry: { type: 'Point', coordinates: ANCHORS[areaId] },
      };
    }),
  };
}

export async function createGlobe(container, { onSelect }) {
  const maplibre = await import('/vendor/maplibre-gl.mjs');
  maplibre.setWorkerUrl('/vendor/maplibre-gl-worker.mjs');
  const map = new maplibre.Map({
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

  map.on('click', 'event-dot', (e) => {
    const { areaId, ids } = e.features[0].properties;
    onSelect(areaId, ids.split(' '));
  });
  map.on('mouseenter', 'event-dot', () => {
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', 'event-dot', () => {
    map.getCanvas().style.cursor = '';
  });

  const move = (camera) => (reducedMotion() ? map.jumpTo(camera) : map.easeTo({ ...camera, duration: 900 }));

  return {
    setEvents(events, areaNames) {
      /** @type {import('maplibre-gl').GeoJSONSource} */ (map.getSource('events')).setData(
        eventFeatures(events, areaNames),
      );
    },
    focusArea(areaId) {
      move(ANCHORS[areaId] ? { center: ANCHORS[areaId], zoom: AREA_ZOOM[areaId] ?? 4.4 } : homeView(container));
    },
    zoomBy(step) {
      move({ zoom: map.getZoom() + step });
    },
    reset() {
      move({ ...homeView(container), bearing: 0 });
    },
    hasAnchor: (areaId) => Boolean(ANCHORS[areaId]),
  };
}
