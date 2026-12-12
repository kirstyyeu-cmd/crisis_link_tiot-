export type InfraType = 'Building' | 'Road' | 'Bridge' | 'Water' | 'Power' | 'Other';

export const infraColors: Record<InfraType, string> = {
  Building: '#1e3a5f',
  Road:     '#e67e22',
  Bridge:   '#8e44ad',
  Water:    '#2980b9',
  Power:    '#f1c40f',
  Other:    '#7f8c8d',
};

interface OverpassElement {
  type:      'node' | 'way' | 'relation';
  id:        number;
  geometry?: { lat: number; lon: number }[];
  lat?:      number;
  lon?:      number;
  tags?:     Record<string, string>;
}

interface OverpassResponse {
  elements: OverpassElement[];
}

export interface OSMGeoJSONFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Point' | 'LineString' | 'Polygon';
    coordinates: number[] | number[][] | number[][][];
  };
  properties: {
    osm_id: string;
    infra_type: InfraType;
    color: string;
    name?: string;
    highway?: string;
    waterway?: string;
    power?: string;
    bridge?: string;
    building?: string;
    shop?: string;
    amenity?: string;
    [key: string]: string | undefined;
  };
}

export interface OSMFeatureCollection {
  type: 'FeatureCollection';
  features: OSMGeoJSONFeature[];
}

// The free Overpass servers are shared by everyone, so the first one can be busy.
// If it fails we try the second. The mirror list may change over time.
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const RADIUS_METERS = 300; // smaller area = much less data in a busy town centre
const TIMEOUT_MS = 20000;

// Remembers recent areas, so going back to a place does not download it again
const cache = new Map<string, OverpassResponse>();

export async function fetchInfrastructure(lat: number, lng: number): Promise<OverpassResponse> {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const query = `
    [out:json][timeout:25];
    (
      way["building"](around:${RADIUS_METERS}, ${lat}, ${lng});
      relation["building"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["highway"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["bridge"="yes"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["man_made"="bridge"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["waterway"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["natural"="water"](around:${RADIUS_METERS}, ${lat}, ${lng});
      way["power"](around:${RADIUS_METERS}, ${lat}, ${lng});
      node["power"](around:${RADIUS_METERS}, ${lat}, ${lng});
    );
    out geom qt;
  `;

  let lastError: unknown = new Error('Overpass API request failed');
  for (const url of ENDPOINTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Overpass API request failed');
      const data = (await response.json()) as OverpassResponse;
      cache.set(key, data);
      if (cache.size > 30) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      return data;
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

export function osmToGeoJSON(osmData: OverpassResponse): OSMFeatureCollection {
  const features: OSMGeoJSONFeature[] = [];

  osmData.elements.forEach((element: OverpassElement) => {
    const tags = element.tags ?? {};
    let infraType: InfraType = 'Other';

    if (tags.building)                                              infraType = 'Building';
    else if (tags.highway)                                          infraType = 'Road';
    else if (tags.bridge === 'yes' || tags.man_made === 'bridge')   infraType = 'Bridge';
    else if (tags.waterway || tags.natural === 'water')             infraType = 'Water';
    else if (tags.power)                                            infraType = 'Power';

    const baseProperties: OSMGeoJSONFeature['properties'] = {
      osm_id:     `${element.type}/${element.id}`,
      infra_type: infraType,
      color:      infraColors[infraType],
      ...tags
    };

    if (element.type === 'node' && element.lat !== undefined && element.lon !== undefined) {
      features.push({
        type: 'Feature',
        id:   `${element.type}/${element.id}`,
        geometry: {
          type:        'Point',
          coordinates: [element.lon, element.lat],
        },
        properties: baseProperties,
      });
    }
    else if (element.geometry && element.geometry.length > 0) {
      const coordinates = element.geometry.map(
        (point: { lat: number; lon: number }) => [point.lon, point.lat]
      );

      const first = coordinates[0];
      const last  = coordinates[coordinates.length - 1];
      const isPolygon = first[0] === last[0] && first[1] === last[1] && coordinates.length >= 4;

      features.push({
        type: 'Feature',
        id:   `${element.type}/${element.id}`,
        geometry: {
          type:        isPolygon ? 'Polygon' : 'LineString',
          coordinates: isPolygon ? [coordinates] : coordinates,
        },
        properties: baseProperties,
      });
    }
  });

  return { type: 'FeatureCollection', features };
}