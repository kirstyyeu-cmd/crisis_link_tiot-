import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

const TYPES = ['road', 'building', 'bridge', 'water', 'power', 'other'];
const DAMAGE = ['minimal', 'medium', 'destroyed'];
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // the app shrinks photos well below this
const MAX_REPORTS_PER_HOUR = 5;

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// Server-side client with full access. The key must never reach the browser.
function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

async function passesBotCheck(token: string, ip: string | null) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || !token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip.split(',')[0].trim());
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const json = await res.json();
    return json.success === true;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const admin = getAdmin();
  if (!admin) return fail('The server is not set up yet.', 500);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('Invalid request.');
  }

  const text = (key: string) => String(form.get(key) ?? '').trim();

  // ---- Read and check the fields
  const name = text('name');
  const phone = text('phone').replace(/[\s-]/g, '');
  const address = text('address');
  const infrastructureType = text('infrastructure_type');
  const damageLevel = text('damage_level');
  const description = text('description').slice(0, 2000) || null;
  const locationDescription = text('location_description').slice(0, 1000) || null;
  const assetName = text('asset_name').slice(0, 200) || null;
  const osmId = text('osm_id').slice(0, 50) || null;

  const lat = parseFloat(text('latitude'));
  const lng = parseFloat(text('longitude'));
  const hasCoords =
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

  if (name.length < 2 || name.length > 100) return fail('Please enter your full name.');
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return fail('Please enter a valid phone number.');
  if (address.length < 3 || address.length > 300) return fail('Please enter your address.');
  if (!TYPES.includes(infrastructureType)) return fail('Please choose an infrastructure type.');
  if (!DAMAGE.includes(damageLevel)) return fail('Please choose a damage level.');
  if (!hasCoords && !locationDescription) {
    return fail('Please share your location or describe it in words.');
  }

  const photos = form.getAll('photos').filter((f): f is File => f instanceof File);
  if (photos.length < 1) return fail('Please add at least one photo.');
  if (photos.length > MAX_PHOTOS) return fail('You can add up to 4 photos.');
  for (const photo of photos) {
    if (!PHOTO_TYPES.includes(photo.type)) return fail('Photos must be JPG, PNG or WebP.');
    if (photo.size > MAX_PHOTO_BYTES) return fail('A photo is too large.');
  }

  // ---- Who is sending? Signed-in users are identified by their session.
  let reporterId: string | null = null;
  const authHeader = req.headers.get('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const { data } = await admin.auth.getUser(authHeader.slice(7));
    reporterId = data.user?.id ?? null;
  }

  // ---- Everyone else must pass the bot check
  if (!reporterId) {
    if (!process.env.TURNSTILE_SECRET_KEY) {
      return fail('The server is not set up for reports without an account.', 500);
    }
    const ok = await passesBotCheck(text('turnstile_token'), req.headers.get('x-forwarded-for'));
    if (!ok) return fail('The bot check failed. Please try again.');
  }

  // ---- Limit how many reports one phone number can send per hour
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from('reports')
    .select('id', { count: 'exact', head: true })
    .eq('reporter_phone', phone)
    .gte('submitted_at', since);
  if ((count ?? 0) >= MAX_REPORTS_PER_HOUR) {
    return fail('Too many reports from this phone number. Please try again later.', 429);
  }

  // ---- Save the report
  const { data: report, error: insertError } = await admin
    .from('reports')
    .insert({
      reporter_id: reporterId,
      reporter_name: name,
      reporter_phone: phone,
      reporter_address: address,
      infrastructure_type: infrastructureType,
      damage_level: damageLevel,
      description,
      latitude: hasCoords ? lat : null,
      longitude: hasCoords ? lng : null,
      location_description: locationDescription,
      asset_name: assetName,
      osm_id: osmId,
    })
    .select('id, reference_no')
    .single();

  if (insertError || !report) {
    console.error('Report insert failed:', insertError);
    return fail('Could not save your report. Please try again.', 500);
  }

  // ---- Save the photos in the private bucket, then link them to the report
  const paths: string[] = [];
  const cleanup = async () => {
    if (paths.length) await admin.storage.from('report-photos').remove(paths);
    await admin.from('reports').delete().eq('id', report.id);
  };

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    const ext = photo.type === 'image/png' ? 'png' : photo.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${report.id}/${i + 1}.${ext}`;
    const { error: uploadError } = await admin.storage
      .from('report-photos')
      .upload(path, Buffer.from(await photo.arrayBuffer()), { contentType: photo.type });
    if (uploadError) {
      console.error('Photo upload failed:', uploadError);
      await cleanup();
      return fail('Could not save your photos. Please try again.', 500);
    }
    paths.push(path);
  }

  const { error: linkError } = await admin
    .from('report_photos')
    .insert(paths.map((storage_path) => ({ report_id: report.id, storage_path })));
  if (linkError) {
    console.error('Photo link failed:', linkError);
    await cleanup();
    return fail('Could not save your photos. Please try again.', 500);
  }

  return NextResponse.json({ reference_no: report.reference_no });
}