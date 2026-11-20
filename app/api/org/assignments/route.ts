import { NextResponse } from 'next/server';
import { jsonError, requireRole } from '@/lib/serverAuth';
import { expireStaleInvitations, getVerifiedOrg } from '@/lib/assignments';

export const runtime = 'nodejs';

// The list of invitations and jobs for the signed-in organisation.
// Reporter contact details are never included here.
export async function GET(req: Request) {
  const auth = await requireRole(req, ['organisation']);
  if ('error' in auth) return auth.error;
  const { admin, userId } = auth;

  const org = await getVerifiedOrg(admin, userId);
  if (!org) return jsonError('Your organisation is not active.', 403);

  await expireStaleInvitations(admin, org.id);

  const { data, error } = await admin
    .from('assignments')
    .select(
      'id, status, invited_at, expires_at, responded_at, completed_at, reason, report:reports(id, reference_no, infrastructure_type, damage_level, status, location_description, asset_name, latitude, longitude, submitted_at)'
    )
    .eq('organisation_id', org.id)
    .neq('status', 'cancelled')
    .order('invited_at', { ascending: false })
    .limit(100);

  if (error) {
    console.error('Assignment list failed:', error);
    return jsonError('Could not load your tasks.', 500);
  }
  return NextResponse.json({ organisation: { name: org.name }, assignments: data ?? [] });
}