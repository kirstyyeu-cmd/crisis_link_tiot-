import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

// Place search for the report map. It sits between the browser and the search
// service so that we can limit abuse, identify our app, and change provider later
// without touching the page. It uses OpenStreetMap's free Nominatim service.

const MAX_PER_MINUTE = 20;
const CACHE_MS = 60 * 60 * 1000;

const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; results: unknown[] }>();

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

export async function GET(req: Request) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown';
  if (!allowed(ip)) {
    return NextResponse.json({ error: 'Too many searches. Please wait a moment.' }, { status: 429 });
  }

  const q = (new URL(req.url).searchParams.get('q') ?? '').trim();
  if (q.length < 3 || q.length > 100) {
    return NextResponse.json({ error: 'Type between 3 and 100 characters.' }, { status: 400 });
  }

  const key = q.toLowerCase();
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json({ results: cached.results });
  }

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', q);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('countrycodes', 'zw'); // Zimbabwe only. Remove this line to search everywhere.
  url.searchParams.set('limit', '6');
  url.searchParams.set('accept-language', 'en');

  try {
    const res = await fetch(url, {
      headers: {
        // Nominatim asks every app to identify itself
        'User-Agent': `CrisisLink/1.0 (${process.env.GEOCODER_CONTACT ?? 'contact not set'})`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return NextResponse.json({ error: 'Search is not available right now.' }, { status: 502 });
    }
    const data = (await res.json()) as {
      display_name: string;
      lat: string;
      lon: string;
      boundingbox?: string[];
    }[];

    const results = data.map((d) => ({
      name: d.display_name,
      lat: Number(d.lat),
      lng: Number(d.lon),
      // [west, south, east, north]
      bbox: d.boundingbox
        ? [Number(d.boundingbox[2]), Number(d.boundingbox[0]), Number(d.boundingbox[3]), Number(d.boundingbox[1])]
        : null,
    }));

    cache.set(key, { at: Date.now(), results });
    if (cache.size > 500) cache.clear();
    return NextResponse.json({ results });
  } catch {
    return NextResponse.json({ error: 'Search is not available right now.' }, { status: 502 });
  }
}