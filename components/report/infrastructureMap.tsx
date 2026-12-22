'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import maplibregl from 'maplibre-gl';
import { Loader, AlertTriangle, MapPin, Search, X } from 'lucide-react';
import { fetchInfrastructure, osmToGeoJSON, InfraType } from '@/lib/overpass';
import type * as GeoJSON from 'geojson';

type LatLng = { lat: number; lng: number };
export type PickedFeature = { osm_id: string; infra_type: string; readable_name: string };
type SearchResult = { name: string; lat: number; lng: number; bbox: [number, number, number, number] | null };

interface Props {
  gps: LatLng | null;              // where the device is, if known
  selected: LatLng | null;         // the chosen incident location (shown as a pin)
  selectedInfraType: InfraType;    // the damage type chosen on the form, shown stronger on the map
  onLocationChange: (p: LatLng) => void;
  onFeatureSelect: (f: PickedFeature | null) => void;
  onAddressFound?: (address: string) => void;   // the address nearest to the chosen spot
}

const ZIMBABWE: [number, number] = [29.9, -19.0];
const LOAD_MIN_ZOOM = 15;     // buildings and roads are only loaded when zoomed in this far
const RELOAD_METERS = 150;    // load again once the map has moved this far

function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function readableName(props: Record<string, unknown>): string {
  const s = (v: unknown) => String(v ?? '');
  let name = '';
  if (props.name) name = s(props.name);
  else if (props.shop) name = `${s(props.shop).replace('_', ' ')} shop`;
  else if (props.amenity) name = s(props.amenity).replace('_', ' ');
  else if (props.building && props.building !== 'yes') name = `${s(props.building)} building`;
  else if (props.bridge || props.man_made === 'bridge') name = 'Bridge';
  else if (props.highway) name = `${s(props.highway).replace('_', ' ')} road`;
  else if (props.waterway) name = `${s(props.waterway)} waterway`;
  else if (props.natural === 'water') name = 'Water body';
  else if (props.power) name = `Power ${s(props.power).replace('_', ' ')}`;
  else name = `${s(props.infra_type)} asset`;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export default function InfrastructureMap({ gps, selected, selectedInfraType, onLocationChange, onFeatureSelect, onAddressFound }: Props) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const marker = useRef<maplibregl.Marker | null>(null);
  const lastLoad = useRef<LatLng | null>(null);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fromMap = useRef<LatLng | null>(null); // the last place chosen on the map itself

  // Always-current copies of the props, for use inside map event handlers
  const typeRef = useRef(selectedInfraType);
  const gpsRef = useRef(gps);
  const selectedRef = useRef(selected);
  const onLocationRef = useRef(onLocationChange);
  const onFeatureRef = useRef(onFeatureSelect);
  const onAddressRef = useRef(onAddressFound);
  useEffect(() => {
    typeRef.current = selectedInfraType;
    gpsRef.current = gps;
    selectedRef.current = selected;
    onLocationRef.current = onLocationChange;
    onFeatureRef.current = onFeatureSelect;
    onAddressRef.current = onAddressFound;
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [zoomedOut, setZoomedOut] = useState(true);
  const [selectedName, setSelectedName] = useState('');
  const [satellite, setSatellite] = useState(false);
  const [address, setAddress] = useState('');
  const [addressLoading, setAddressLoading] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // ---- Buildings, roads and sites around a point
  const loadAround = useCallback(async (center: LatLng) => {
    const m = map.current;
    const source = m?.getSource('infrastructure') as maplibregl.GeoJSONSource | undefined;
    if (!m || !source) return;
    setLoading(true);
    setError('');
    try {
      const osmData = await fetchInfrastructure(center.lat, center.lng);
      source.setData(osmToGeoJSON(osmData) as unknown as GeoJSON.FeatureCollection);
      lastLoad.current = center;
    } catch {
      setError('Building outlines are not available right now. You can still tap the map to place the pin, and the address will still be found.');
    } finally {
      setLoading(false);
    }
  }, []);

  const scheduleLoad = useCallback(() => {
    const m = map.current;
    if (!m) return;
    if (m.getZoom() < LOAD_MIN_ZOOM) {
      setZoomedOut(true);
      return;
    }
    setZoomedOut(false);
    const c = m.getCenter();
    const here = { lat: c.lat, lng: c.lng };
    if (lastLoad.current && distanceMeters(lastLoad.current, here) < RELOAD_METERS) return;
    if (loadTimer.current) clearTimeout(loadTimer.current);
    loadTimer.current = setTimeout(() => loadAround(here), 700);
  }, [loadAround]);

  function highlight(osmId: unknown) {
    const m = map.current;
    if (!m) return;
    ['infra-selected', 'infra-selected-line', 'infra-selected-point'].forEach((id) => {
      if (m.getLayer(id)) m.removeLayer(id);
    });
    if (osmId === undefined || osmId === null || osmId === '') return;
    const filter: maplibregl.FilterSpecification = ['==', ['get', 'osm_id'], osmId as string];
    m.addLayer({
      id: 'infra-selected', type: 'fill', source: 'infrastructure',
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], filter],
      paint: { 'fill-color': '#e8620a', 'fill-opacity': 0.8 },
    });
    m.addLayer({
      id: 'infra-selected-line', type: 'line', source: 'infrastructure',
      filter: ['all', ['==', ['geometry-type'], 'LineString'], filter],
      paint: { 'line-color': '#e8620a', 'line-width': 7 },
    });
    m.addLayer({
      id: 'infra-selected-point', type: 'circle', source: 'infrastructure',
      filter: ['all', ['==', ['geometry-type'], 'Point'], filter],
      paint: { 'circle-radius': 11, 'circle-color': '#e8620a', 'circle-stroke-color': 'white', 'circle-stroke-width': 3 },
    });
  }

  // ---- Create the map once
  useEffect(() => {
    if (!mapContainer.current) return;
    const start = selectedRef.current ?? gpsRef.current;

    const m = new maplibregl.Map({
      container: mapContainer.current,
      style: {
        version: 8,
        sources: {
          // Satellite photos and place names for the Satellite view (Esri). Check Esri's terms before launch.
          satellite: {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            maxzoom: 18,
            attribution: 'Imagery © Esri and its data providers',
          },
          'satellite-labels': {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            maxzoom: 18,
          },
          osm: {
            type: 'raster',
            // CARTO's map tiles need a free key. Without one every tile says "API KEY REQUIRED".
            tiles: [
              `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}.png${
                process.env.NEXT_PUBLIC_CARTO_API_KEY ? `?key=${process.env.NEXT_PUBLIC_CARTO_API_KEY}` : ''
              }`,
            ],
            tileSize: 256,
            maxzoom: 18, // CARTO has no tiles beyond zoom 18, so the map stretches the last ones
            attribution: '© OpenStreetMap contributors © CARTO',
          },
        },
        layers: [
          { id: 'osm-tiles', type: 'raster', source: 'osm' },
          { id: 'satellite-tiles', type: 'raster', source: 'satellite', layout: { visibility: 'none' } },
          { id: 'satellite-labels', type: 'raster', source: 'satellite-labels', layout: { visibility: 'none' } },
        ],
      },
      center: start ? [start.lng, start.lat] : ZIMBABWE,
      zoom: start ? 16 : 5.5,
      maxZoom: 20,
      cooperativeGestures: true, // on phones, two fingers move the map so the page can still scroll
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl(), 'top-right');

    const strong = ['case', ['==', ['get', 'infra_type'], typeRef.current], 0.55, 0.25];

    m.on('load', () => {
      m.addSource('infrastructure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({
        id: 'infra-fill', type: 'fill', source: 'infrastructure',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': strong as unknown as number },
      });
      m.addLayer({
        id: 'infra-outline', type: 'line', source: 'infrastructure',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 2 },
      });
      m.addLayer({
        id: 'infra-line', type: 'line', source: 'infrastructure',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': ['get', 'color'], 'line-width': 4 },
      });
      m.addLayer({
        id: 'infra-point', type: 'circle', source: 'infrastructure',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 7,
          'circle-color': ['get', 'color'],
          'circle-stroke-color': 'white',
          'circle-stroke-width': 2,
        },
      });

      ['infra-fill', 'infra-line', 'infra-point'].forEach((id) => {
        m.on('mouseenter', id, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', id, () => { m.getCanvas().style.cursor = ''; });
      });

      scheduleLoad();
    });

    // Tapping anywhere sets the incident location. Tapping a building, road or site also selects it.
    m.on('click', (e: maplibregl.MapMouseEvent) => {
      const layers = ['infra-fill', 'infra-line', 'infra-point'].filter((id) => m.getLayer(id));
      const hits = layers.length ? m.queryRenderedFeatures(e.point, { layers }) : [];
      const point = { lat: e.lngLat.lat, lng: e.lngLat.lng };

      if (hits.length) {
        const props = (hits[0].properties ?? {}) as Record<string, unknown>;
        const name = readableName(props);
        setSelectedName(name);
        highlight(props.osm_id);
        onFeatureRef.current({
          osm_id: String(props.osm_id ?? ''),
          infra_type: String(props.infra_type ?? ''),
          readable_name: name,
        });
      } else {
        setSelectedName('');
        highlight(null);
        onFeatureRef.current(null);
      }
      fromMap.current = point;
      onLocationRef.current(point);
    });

    m.on('moveend', scheduleLoad);

    return () => {
      if (loadTimer.current) clearTimeout(loadTimer.current);
      marker.current?.remove();
      marker.current = null;
      m.remove();
      map.current = null;
      lastLoad.current = null;
    };
  }, [scheduleLoad]);

  // ---- Show the chosen place as a pin that can be dragged
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!selected) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const pin = new maplibregl.Marker({ draggable: true, color: '#c2410c' })
        .setLngLat([selected.lng, selected.lat])
        .addTo(m);
      pin.on('dragend', () => {
        const ll = pin.getLngLat();
        const point = { lat: ll.lat, lng: ll.lng };
        fromMap.current = point;
        onFeatureRef.current(null);
        setSelectedName('');
        highlight(null);
        onLocationRef.current(point);
      });
      marker.current = pin;
    } else {
      marker.current.setLngLat([selected.lng, selected.lat]);
    }
    // A place that did not come from the map itself (for example GPS) moves the map there
    const fm = fromMap.current;
    const fromHere = fm && fm.lat === selected.lat && fm.lng === selected.lng;
    if (!fromHere) m.flyTo({ center: [selected.lng, selected.lat], zoom: Math.max(m.getZoom(), 16) });
  }, [selected]);

  // ---- Find the address of the chosen spot, a moment after it stops changing
  const pinLat = selected?.lat;
  const pinLng = selected?.lng;
  useEffect(() => {
    if (pinLat === undefined || pinLng === undefined) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setAddressLoading(true);
      let found = '';
      try {
        const res = await fetch(`/api/geocode?lat=${pinLat}&lng=${pinLng}`);
        const json = await res.json().catch(() => ({}));
        if (res.ok && typeof json.address === 'string') found = json.address;
      } catch {
        /* no address, the pin position is still used */
      }
      if (cancelled) return;
      setAddress(found);
      setAddressLoading(false);
      onAddressRef.current?.(found);
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pinLat, pinLng]);

  // Switch between the street map and the satellite photos
  function chooseView(useSatellite: boolean) {
    setSatellite(useSatellite);
    const m = map.current;
    if (!m) return;
    try {
      m.setLayoutProperty('osm-tiles', 'visibility', useSatellite ? 'none' : 'visible');
      m.setLayoutProperty('satellite-tiles', 'visibility', useSatellite ? 'visible' : 'none');
      m.setLayoutProperty('satellite-labels', 'visibility', useSatellite ? 'visible' : 'none');
    } catch {
      /* the map is still starting; the choice is applied on the next tap */
    }
  }

  function retryLoad() {
    lastLoad.current = null;
    scheduleLoad();
  }

  // ---- The damage type chosen on the form is shown stronger on the map
  useEffect(() => {
    const m = map.current;
    if (!m || !m.getLayer('infra-fill')) return;
    m.setPaintProperty('infra-fill', 'fill-opacity', [
      'case', ['==', ['get', 'infra_type'], selectedInfraType], 0.55, 0.25,
    ]);
  }, [selectedInfraType]);

  // ---- Search for a place
  async function runSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = query.trim();
    setSearchError('');
    setResults([]);
    if (q.length < 3) {
      setSearchError('Type at least 3 letters.');
      return;
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSearchError(json.error ?? 'Search is not available right now. You can tap the map instead.');
      } else if (!json.results?.length) {
        setSearchError('No places found. Try a nearby road, suburb or landmark.');
      } else {
        setResults(json.results as SearchResult[]);
      }
    } catch {
      setSearchError('Could not reach the search service. You can tap the map instead.');
    } finally {
      setSearching(false);
    }
  }

  function pickResult(r: SearchResult) {
    const m = map.current;
    setResults([]);
    setQuery(r.name.split(',').slice(0, 2).join(','));
    if (!m) return;

    if (r.bbox && (r.bbox[2] - r.bbox[0] > 0.01 || r.bbox[3] - r.bbox[1] > 0.01)) {
      m.fitBounds([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]], { padding: 40, maxZoom: 17 });
    } else {
      m.flyTo({ center: [r.lng, r.lat], zoom: 17 });
    }
    const point = { lat: r.lat, lng: r.lng };
    fromMap.current = point;
    setSelectedName('');
    highlight(null);
    onFeatureRef.current(null);
    onLocationRef.current(point);
  }

  return (
    <div className="space-y-3">

      {/* Search */}
      <form onSubmit={runSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a place, road or landmark"
            aria-label="Search for a place"
            className="w-full pl-9 pr-9 py-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 text-sm font-semibold outline-none placeholder:text-slate-300 transition-all"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); setResults([]); setSearchError(''); }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching}
          className="px-4 py-3 bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white font-black uppercase text-xs rounded-xl flex items-center gap-2 active:scale-95 transition-all"
        >
          {searching ? <Loader className="w-4 h-4 animate-spin" /> : 'Search'}
        </button>
      </form>

      {searchError && <p role="alert" className="text-orange-700 text-xs font-bold px-1">{searchError}</p>}

      {results.length > 0 && (
        <ul className="border-2 border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 bg-white">
          {results.map((r, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => pickResult(r)}
                className="w-full text-left px-4 py-3 text-sm text-slate-700 font-medium hover:bg-blue-50 flex items-start gap-2"
              >
                <MapPin className="w-4 h-4 text-orange-600 flex-shrink-0 mt-0.5" />
                <span>{r.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Map */}
      <div className="relative">
        <div
          ref={mapContainer}
          className="w-full rounded-2xl border-2 border-slate-200 overflow-hidden"
          style={{ height: '380px' }}
        />
        <div className="absolute top-3 left-3 flex rounded-lg overflow-hidden shadow border border-slate-200 bg-white text-[11px] font-black uppercase">
          <button
            type="button"
            onClick={() => chooseView(false)}
            aria-pressed={!satellite}
            className={`px-3 py-2 transition-colors ${!satellite ? 'bg-blue-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            Map
          </button>
          <button
            type="button"
            onClick={() => chooseView(true)}
            aria-pressed={satellite}
            className={`px-3 py-2 transition-colors ${satellite ? 'bg-blue-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            Satellite
          </button>
        </div>
        {loading && (
          <div className="absolute top-14 left-3 bg-white/90 rounded-lg px-3 py-1.5 flex items-center gap-2 shadow">
            <Loader className="w-3 h-3 text-blue-900 animate-spin" />
            <span className="text-slate-600 text-xs font-semibold">Loading buildings and roads...</span>
          </div>
        )}
        {zoomedOut && !loading && (
          <div className="absolute bottom-3 left-3 right-3 bg-blue-900/90 rounded-lg px-3 py-2 shadow">
            <p className="text-white text-xs font-semibold text-center">
              Zoom in to see buildings and roads you can tap.
            </p>
          </div>
        )}
      </div>

      {satellite && (
        <p className="text-[10px] text-slate-400 font-medium px-1">
          Satellite imagery © Esri and its data providers. Satellite view uses more mobile data.
        </p>
      )}

      {error && (
        <div className="flex items-start gap-2 px-1">
          <AlertTriangle className="w-3 h-3 text-orange-600 flex-shrink-0 mt-0.5" />
          <p className="text-orange-600 text-xs font-semibold">
            {error}{' '}
            <button type="button" onClick={retryLoad} className="underline font-black">Try again</button>
          </p>
        </div>
      )}

      {selected && (
        <div className="mx-1 p-3 bg-slate-50 border border-slate-200 rounded-xl flex gap-2">
          <MapPin className="w-4 h-4 text-orange-600 flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Location</p>
            <p className="text-xs font-bold text-slate-800">
              {addressLoading
                ? 'Finding the address...'
                : address || 'No address found here. The pin position will still be sent.'}
            </p>
          </div>
        </div>
      )}

      {selectedName && (
        <div className="mx-1 p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs font-bold text-blue-900">
          Selected place: <span className="underline">{selectedName}</span>
        </div>
      )}

      <div className="flex items-start gap-1.5 px-1">
        <MapPin className="w-3 h-3 text-slate-400 flex-shrink-0 mt-0.5" />
        <p className="text-slate-400 text-xs font-medium">
          Search for a place, then tap the exact spot. Tap a building, road or site to select it. Drag the orange pin to adjust.
        </p>
      </div>
    </div>
  );
}