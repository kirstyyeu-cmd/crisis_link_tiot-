import { NextResponse } from 'next/server';
import { getAdmin, jsonError } from '@/lib/serverAuth';
import { expireStaleInvitations } from '@/lib/assignments';

export const runtime = 'nodejs';

// Sends unanswered invitations back to the Operations Center.
// Meant to be called on a timer. It needs the CRON_SECRET from your .env.local.
async function handle(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given =
    req.headers.get('x-cron-secret') ?? req.headers.get('authorization')?.replace('Bearer ', '') ?? '';
  if (!secret || given !== secret) return jsonError('Not allowed.', 401);

  const admin = getAdmin();
  if (!admin) return jsonError('The server is not set up yet.', 500);

  const expired = await expireStaleInvitations(admin);
  return NextResponse.json({ expired });
}

export const GET = handle;
export const POST = handle;