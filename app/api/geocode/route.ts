import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

// Place search for the report map. It sits between the browser and the search
// service so that we can limit abuse, keep keys secret, and change provider
// without touching the page.
//
// With GEOAPIFY_API_KEY set, it uses Geoapify (free plan, no card needed).
// Without a key, or if Geoapify fails, it falls back to OpenStreetMap's free
// Nominatim service, which is only meant for light use.

const MAX_PER_MINUTE = 40;
const CACHE_MS = 60 * 60 * 1000;

type Place = { name: string; lat: number; lng: number; bbox: [number, number, number, number] | null };

const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; results: Place[] }>();

function allowed(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= MAX_PER_MINUTE) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

// ---------- Geoapify
type GeoapifyResult = {
  formatted?: string;
  address_line1?: string;
  lat: number;
  lon: number;
  bbox?: { lon1: number; lat1: number; lon2: number; lat2: number } | number[];
};

async function searchGeoapify(q: string, key: string): Promise<Place[]> {
  const url = new URL('https://api.geoapify.com/v1/geocode/search');
  url.searchParams.set('text', q);
  url.searchParams.set('format', 'json');
  url.searchParams.set('filter', 'countrycode:zw'); // Zimbabwe only. Remove this line to search everywhere.
  url.searchParams.set('bias', 'countrycode:zw');
  url.searchParams.set('limit', '6');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('apiKey', key);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geoapify answered ${res.status}`);
  const data = (await res.json()) as { results?: GeoapifyResult[] };

  return (data.results ?? []).map((r) => {
    let bbox: Place['bbox'] = null;
    if (Array.isArray(r.bbox) && r.bbox.length === 4) {
      bbox = [r.bbox[0], r.bbox[1], r.bbox[2], r.bbox[3]];
    } else if (r.bbox && !Array.isArray(r.bbox)) {
      const { lon1, lat1, lon2, lat2 } = r.bbox;
      bbox = [Math.min(lon1, lon2), Math.min(lat1, lat2), Math.max(lon1, lon2), Math.max(lat1, lat2)];
    }
    return { name: r.formatted ?? r.address_line1 ?? 'Unnamed place', lat: r.lat, lng: r.lon, bbox };
  });
}

// ---------- Nominatim (OpenStreetMap), the free fallback
async function searchNominatim(q: string): Promise<Place[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', q);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('countrycodes', 'zw');
  url.searchParams.set('limit', '6');
  url.searchParams.set('accept-language', 'en');

  const res = await fetch(url, {
    headers: {
      // Nominatim asks every app to identify itself
      'User-Agent': `CrisisLink/1.0 (${process.env.GEOCODER_CONTACT ?? 'contact not set'})`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`Nominatim answered ${res.status}`);
  const data = (await res.json()) as {
    display_name: string;
    lat: string;
    lon: string;
    boundingbox?: string[];
  }[];

  return data.map((d) => ({
    name: d.display_name,
    lat: Number(d.lat),
    lng: Number(d.lon),
    // [west, south, east, north]
    bbox: d.boundingbox
      ? [Number(d.boundingbox[2]), Number(d.boundingbox[0]), Number(d.boundingbox[3]), Number(d.boundingbox[1])]
      : null,
  }));
}

// ---------- Reverse search: the address nearest to a tapped point
async function reverseGeoapify(lat: number, lng: number, key: string): Promise<string | null> {
  const url = new URL('https://api.geoapify.com/v1/geocode/reverse');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));
  url.searchParams.set('format', 'json');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('apiKey', key);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geoapify answered ${res.status}`);
  const data = (await res.json()) as { results?: { formatted?: string; address_line1?: string }[] };
  const first = data.results?.[0];
  return first?.formatted ?? first?.address_line1 ?? null;
}

async function reverseNominatim(lat: number, lng: number): Promise<string | null> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('zoom', '18');
  url.searchParams.set('accept-language', 'en');
  const res = await fetch(url, {
    headers: {
      'User-Agent': `CrisisLink/1.0 (${process.env.GEOCODER_CONTACT ?? 'contact not set'})`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`Nominatim answered ${res.status}`);
  const data = (await res.json()) as { display_name?: string };
  return data.display_name ?? null;
}

const addressCache = new Map<string, { at: number; address: string | null }>();

async function handleReverse(lat: number, lng: number) {
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = addressCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json({ address: cached.address });
  }

  let address: string | null | undefined;
  const geoapifyKey = process.env.GEOAPIFY_API_KEY;
  if (geoapifyKey) {
    try {
      address = await reverseGeoapify(lat, lng, geoapifyKey);
    } catch (error) {
      console.error('Geoapify reverse search failed, trying Nominatim:', error);
    }
  }
  if (address === undefined) {
    try {
      address = await reverseNominatim(lat, lng);
    } catch (error) {
      console.error('Nominatim reverse search failed:', error);
      return NextResponse.json({ error: 'Address lookup is not available right now.' }, { status: 502 });
    }
  }

  addressCache.set(cacheKey, { at: Date.now(), address });
  if (addressCache.size > 1000) addressCache.clear();
  return NextResponse.json({ address });
}

export async function GET(req: Request) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
  if (!allowed(ip)) {
    return NextResponse.json({ error: 'Too many searches. Please wait a moment.' }, { status: 429 });
  }

  const params = new URL(req.url).searchParams;

  // A point instead of text: find the address there
  if (params.has('lat') && params.has('lng')) {
    const lat = Number(params.get('lat'));
    const lng = Number(params.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ error: 'Invalid location.' }, { status: 400 });
    }
    return handleReverse(lat, lng);
  }

  const q = (params.get('q') ?? '').trim();
  if (q.length < 3 || q.length > 100) {
    return NextResponse.json({ error: 'Type between 3 and 100 characters.' }, { status: 400 });
  }

  const key = q.toLowerCase();
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json({ results: cached.results });
  }

  let results: Place[] | null = null;

  const geoapifyKey = process.env.GEOAPIFY_API_KEY;
  if (geoapifyKey) {
    try {
      results = await searchGeoapify(q, geoapifyKey);
    } catch (error) {
      console.error('Geoapify search failed, trying Nominatim:', error);
    }
  }

  if (results === null) {
    try {
      results = await searchNominatim(q);
    } catch (error) {
      console.error('Nominatim search failed:', error);
      return NextResponse.json({ error: 'Search is not available right now.' }, { status: 502 });
    }
  }

  cache.set(key, { at: Date.now(), results });
  if (cache.size > 500) cache.clear();
  return NextResponse.json({ results });
}