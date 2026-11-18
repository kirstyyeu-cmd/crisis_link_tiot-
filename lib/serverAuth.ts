import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

// Shared helpers for server routes. Everything here runs on the server only.

export function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

// Full-access client. The key must never reach the browser.
export function getAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// Asks Cloudflare whether the bot check was passed
export async function verifyTurnstile(token: string, ip: string | null): Promise<boolean> {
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

type Allowed = { admin: SupabaseClient; userId: string; role: string };

// Checks who is calling and that they have one of the allowed roles.
// The role is read from the database here, never trusted from the browser.
export async function requireRole(
  req: Request,
  roles: string[]
): Promise<Allowed | { error: NextResponse }> {
  const admin = getAdmin();
  if (!admin) return { error: jsonError('The server is not set up yet.', 500) };

  const token = req.headers.get('authorization')?.replace('Bearer ', '') ?? '';
  const { data } = await admin.auth.getUser(token);
  if (!data.user) return { error: jsonError('Please sign in again.', 401) };

  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('id', data.user.id)
    .single();
  if (!profile || !roles.includes(profile.role)) {
    return { error: jsonError('You do not have permission to do this.', 403) };
  }
  return { admin, userId: data.user.id, role: profile.role };
}