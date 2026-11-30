import { mkdir, writeFile } from 'node:fs/promises';

// Nominatim result for OSM way/471381476 (덕진공원), with a small margin.
const center = { lat: 35.8486132, lon: 127.1230441 };
const bbox = { south: 35.8465, west: 127.1200, north: 35.8506, east: 127.1260 };
const scale = 0.7;
const osmApiUrl = `https://api.openstreetmap.org/api/0.6/map?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;

const response = await fetch(osmApiUrl, {
  headers: {
    'user-agent': 'JBNU-CG-TermProject/1.0 (educational map preparation)',
  },
});

if (!response.ok) {
  throw new Error(`OpenStreetMap request failed: ${response.status} ${response.statusText}`);
}

const xml = await response.text();
const readAttribute = (source, name) => {
  const match = source.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1] : null;
};
const decodeXml = (value) => value
  .replaceAll('&quot;', '"').replaceAll('&apos;', "'")
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

const nodes = new Map();
for (const match of xml.matchAll(/<node\b([^>]*)>/g)) {
  const id = readAttribute(match[1], 'id');
  const lat = Number(readAttribute(match[1], 'lat'));
  const lon = Number(readAttribute(match[1], 'lon'));
  if (id && Number.isFinite(lat) && Number.isFinite(lon)) nodes.set(id, { lat, lon });
}

const classify = (tags) => {
  if (tags.leisure === 'park') return 'park';
  if (tags.natural === 'water' || tags.water) return 'water';
  if (/^(footway|path|pedestrian|service)$/.test(tags.highway ?? '')) return 'path';
  if (tags.building) return 'building';
  return null;
};

const propertiesFor = (category, tags) => ({
  category,
  name: tags.name ?? tags['name:ko'] ?? null,
  highway: tags.highway ?? null,
  building: tags.building ?? null,
  leisure: tags.leisure ?? null,
  natural: tags.natural ?? null,
  water: tags.water ?? null,
  surface: tags.surface ?? null,
});

const wayRecords = new Map();
const features = [];
for (const match of xml.matchAll(/<way\b([^>]*)>([\s\S]*?)<\/way>/g)) {
  const id = readAttribute(match[1], 'id');
  const body = match[2];
  const tags = {};
  for (const tagMatch of body.matchAll(/<tag\b([^>]*)\/>/g)) {
    const key = readAttribute(tagMatch[1], 'k');
    const value = readAttribute(tagMatch[1], 'v');
    if (key && value !== null) tags[decodeXml(key)] = decodeXml(value);
  }
  const coordinates = [...body.matchAll(/<nd\b([^>]*)\/>/g)]
    .map((ndMatch) => nodes.get(readAttribute(ndMatch[1], 'ref')))
    .filter(Boolean)
    .map(({ lon, lat }) => [lon, lat]);
  if (coordinates.length < 2) continue;
  wayRecords.set(id, { coordinates, tags });
  const category = classify(tags);
  if (!category) continue;
  const closed = coordinates.length > 2
    && coordinates[0][0] === coordinates.at(-1)[0]
    && coordinates[0][1] === coordinates.at(-1)[1];
  const geometryType = closed ? 'Polygon' : 'LineString';
  features.push({
    type: 'Feature',
    id: `way/${id}`,
    properties: propertiesFor(category, tags),
    geometry: {
      type: geometryType,
      coordinates: geometryType === 'Polygon' ? [coordinates] : coordinates,
    },
  });
}

const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
function joinSegments(sourceSegments) {
  const pending = sourceSegments.map((segment) => [...segment]);
  const rings = [];
  while (pending.length) {
    const ring = pending.shift();
    let joined = true;
    while (joined && !samePoint(ring[0], ring.at(-1))) {
      joined = false;
      for (let i = 0; i < pending.length; i++) {
        let segment = pending[i];
        if (samePoint(ring.at(-1), segment[0])) {
          ring.push(...segment.slice(1));
        } else if (samePoint(ring.at(-1), segment.at(-1))) {
          segment = [...segment].reverse();
          ring.push(...segment.slice(1));
        } else {
          continue;
        }
        pending.splice(i, 1);
        joined = true;
        break;
      }
    }
    if (ring.length > 3 && samePoint(ring[0], ring.at(-1))) rings.push(ring);
  }
  return rings;
}

for (const match of xml.matchAll(/<relation\b([^>]*)>([\s\S]*?)<\/relation>/g)) {
  const id = readAttribute(match[1], 'id');
  const body = match[2];
  const tags = {};
  for (const tagMatch of body.matchAll(/<tag\b([^>]*)\/>/g)) {
    const key = readAttribute(tagMatch[1], 'k');
    const value = readAttribute(tagMatch[1], 'v');
    if (key && value !== null) tags[decodeXml(key)] = decodeXml(value);
  }
  const category = classify(tags);
  if (!category || tags.type !== 'multipolygon') continue;
  const outerSegments = [...body.matchAll(/<member\b([^>]*)\/>/g)]
    .filter((member) => readAttribute(member[1], 'type') === 'way')
    .filter((member) => readAttribute(member[1], 'role') === 'outer')
    .map((member) => wayRecords.get(readAttribute(member[1], 'ref'))?.coordinates)
    .filter(Boolean);
  const rings = joinSegments(outerSegments);
  if (!rings.length) continue;
  features.push({
    type: 'Feature',
    id: `relation/${id}`,
    properties: propertiesFor(category, tags),
    geometry: rings.length === 1
      ? { type: 'Polygon', coordinates: [rings[0]] }
      : { type: 'MultiPolygon', coordinates: rings.map((ring) => [ring]) },
  });
}

const collectCoordinatePoints = (coordinates, output = []) => {
  if (typeof coordinates[0] === 'number') output.push(coordinates);
  else coordinates.forEach((value) => collectCoordinatePoints(value, output));
  return output;
};
const mainPark = features.find((feature) => feature.id === 'way/471381476');
if (!mainPark) throw new Error('OSM main park boundary way/471381476 was not found.');
const parkRing = mainPark.geometry.coordinates[0];
const pointInRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = ((yi > y) !== (yj > y))
      && x < (xj - xi) * (y - yi) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
};
const selectedFeatures = features.filter((feature) => {
  if (feature.id === mainPark.id) return true;
  if (feature.properties.category === 'park') return false;
  return collectCoordinatePoints(feature.geometry.coordinates).some((point) => pointInRing(point, parkRing));
});

const metersPerLonDegree = 111320 * Math.cos(center.lat * Math.PI / 180);
const metersPerLatDegree = 110540;
const toLocal = ([lon, lat]) => [
  Number(((lon - center.lon) * metersPerLonDegree * scale).toFixed(3)),
  Number((-(lat - center.lat) * metersPerLatDegree * scale).toFixed(3)),
];

const convertCoordinates = (coordinates) =>
  typeof coordinates[0] === 'number'
    ? toLocal(coordinates)
    : coordinates.map(convertCoordinates);

const localFeatures = selectedFeatures.map((feature) => {
  const { type, coordinates } = feature.geometry;
  return {
    id: feature.id,
    ...feature.properties,
    geometryType: type,
    coordinates: convertCoordinates(coordinates),
  };
});

const localPoints = localFeatures.flatMap((feature) => collectCoordinatePoints(feature.coordinates));
const bounds = {
  minX: Math.min(...localPoints.map((p) => p[0])),
  maxX: Math.max(...localPoints.map((p) => p[0])),
  minZ: Math.min(...localPoints.map((p) => p[1])),
  maxZ: Math.max(...localPoints.map((p) => p[1])),
};

const geojson = {
  type: 'FeatureCollection',
  name: 'Deokjin Park OSM extract',
  metadata: {
    source: 'OpenStreetMap API 0.6 map endpoint',
    sourceUrl: osmApiUrl,
    attribution: '© OpenStreetMap contributors',
    copyright: 'https://www.openstreetmap.org/copyright',
    fetchedAt: new Date().toISOString(),
    center,
    bbox,
  },
  features: selectedFeatures,
};

const local = {
  metadata: {
    source: 'assets/map/deokjin-map.geojson',
    centerWgs84: center,
    linearScale: scale,
    coordinateSystem: 'right-handed; X=east, Y=up, Z=south (north=-Z)',
    unit: '1 world unit = 1 meter after 0.7 linear scale',
    bounds,
  },
  parkBoundary: localFeatures.filter((f) => f.category === 'park'),
  water: localFeatures.filter((f) => f.category === 'water'),
  paths: localFeatures.filter((f) => f.category === 'path'),
  buildings: localFeatures.filter((f) => f.category === 'building'),
};

await mkdir('assets/map', { recursive: true });
await writeFile('assets/map/deokjin-map.geojson', `${JSON.stringify(geojson, null, 2)}\n`);
await writeFile('assets/map/deokjin-map-local.json', `${JSON.stringify(local, null, 2)}\n`);

console.log(JSON.stringify({
  totalFeatures: selectedFeatures.length,
  parkBoundary: local.parkBoundary.length,
  water: local.water.length,
  paths: local.paths.length,
  buildings: local.buildings.length,
  bounds,
}, null, 2));
