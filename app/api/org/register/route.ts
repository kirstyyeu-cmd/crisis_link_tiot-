import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAdmin, jsonError, verifyTurnstile } from '@/lib/serverAuth';

export const runtime = 'nodejs';

const TYPES = ['organisation', 'regulator'];
const CATEGORIES = [
  'fire', 'power', 'water', 'health', 'search_and_rescue',
  'shelter', 'security', 'disaster_management', 'other',
];
const MAX_REGISTRATIONS_PER_HOUR = 20;

export async function POST(req: Request) {
  const admin = getAdmin();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!admin || !url || !anonKey) return jsonError('The server is not set up yet.', 500);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid request.');
  }
  const text = (key: string) => String(body[key] ?? '').trim();

  // ---- Check the fields
  const name = text('name');
  const type = text('type');
  const category = text('category');
  const coverageArea = text('coverage_area');
  const contactPerson = text('contact_person');
  const email = text('email').toLowerCase();
  const phone = text('phone').replace(/[\s-]/g, '');
  const location = text('location').slice(0, 200) || null;
  const headOffice = text('head_office_address').slice(0, 300) || null;
  const password = String(body.password ?? '');

  if (name.length < 2 || name.length > 150) return jsonError('Please enter the organisation name.');
  if (!TYPES.includes(type)) return jsonError('Please choose the organisation type.');
  if (!CATEGORIES.includes(category)) return jsonError('Please choose what kind of crisis you respond to.');
  if (coverageArea.length < 2 || coverageArea.length > 200) return jsonError('Please enter the area you cover.');
  if (contactPerson.length < 2 || contactPerson.length > 100) return jsonError('Please enter a contact person.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return jsonError('Please enter a valid email address.');
  if (!/^\+?[0-9]{7,15}$/.test(phone)) return jsonError('Please enter a valid phone number.');
  if (password.length < 8 || password.length > 72) return jsonError('Password must be between 8 and 72 characters.');

  // ---- Bot check
  const human = await verifyTurnstile(text('turnstile_token'), req.headers.get('x-forwarded-for'));
  if (!human) return jsonError('The bot check failed. Please try again.');

  // ---- Simple limit on how many registrations arrive per hour
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from('organisations')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', since);
  if ((count ?? 0) >= MAX_REGISTRATIONS_PER_HOUR) {
    return jsonError('Too many registrations right now. Please try again later.', 429);
  }

  // ---- Create the login. This also sends the confirmation email.
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const origin = req.headers.get('origin') ?? new URL(req.url).origin;
  const { data, error: signUpError } = await anon.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: contactPerson, phone },
      emailRedirectTo: `${origin}/org-login`,
    },
  });

  if (signUpError) {
    if (signUpError.message.toLowerCase().includes('already')) {
      return jsonError('This email is already registered.', 409);
    }
    console.error('Organisation sign-up failed:', signUpError);
    return jsonError('Could not create the account. Please try again.', 500);
  }
  const user = data.user;
  // Supabase returns an empty identities list when the email already exists
  if (!user || user.identities?.length === 0) {
    return jsonError('This email is already registered.', 409);
  }

  // ---- Save the organisation as "pending". An admin must approve it before it can receive tasks.
  const { error: insertError } = await admin.from('organisations').insert({
    owner_user_id: user.id,
    name,
    type,
    category,
    coverage_area: coverageArea,
    contact_person: contactPerson,
    contact_email: email,
    phone,
    location,
    head_office_address: headOffice,
  });

  if (insertError) {
    console.error('Organisation insert failed:', insertError);
    await admin.auth.admin.deleteUser(user.id); // do not leave a login without an organisation
    return jsonError('Could not save the organisation. Please try again.', 500);
  }

  return NextResponse.json({ ok: true });
}
