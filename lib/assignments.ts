import type { SupabaseClient } from '@supabase/supabase-js';

// Helpers for the organisation routes. Server only.

// The verified organisation owned by this user, or null
export async function getVerifiedOrg(admin: SupabaseClient, userId: string) {
  const { data } = await admin
    .from('organisations')
    .select('id, name, status')
    .eq('owner_user_id', userId)
    .maybeSingle();
  return data && data.status === 'verified' ? (data as { id: string; name: string; status: string }) : null;
}

// Puts who changed a report, and why, on the newest history entry.
// Only call this right after a real status change.
export async function annotateLatestHistory(
  admin: SupabaseClient,
  reportId: string,
  changedBy: string | null,
  note: string | null
) {
  const { data: latest } = await admin
    .from('status_history')
    .select('id')
    .eq('report_id', reportId)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest) {
    await admin.from('status_history').update({ changed_by: changedBy, note }).eq('id', latest.id);
  }
}

// Invitations nobody answered in time go back to the Operations Center.
// Returns how many were expired.
export async function expireStaleInvitations(admin: SupabaseClient, onlyOrgId?: string) {
  let query = admin
    .from('assignments')
    .select('id, report_id, organisation_id')
    .eq('status', 'invited')
    .lt('expires_at', new Date().toISOString());
  if (onlyOrgId) query = query.eq('organisation_id', onlyOrgId);
  const { data: stale } = await query;

  let expired = 0;
  for (const a of stale ?? []) {
    const { data: changed } = await admin
      .from('assignments')
      .update({ status: 'expired', responded_at: new Date().toISOString() })
      .eq('id', a.id)
      .eq('status', 'invited')
      .select('id');
    if (!changed?.length) continue;

    const { data: moved } = await admin
      .from('reports')
      .update({ status: 'under_review', assigned_org_id: null })
      .eq('id', a.report_id)
      .eq('status', 'assigned')
      .select('id');
    if (moved?.length) {
      await annotateLatestHistory(admin, a.report_id, null, 'No reply from the organisation in time');
    }
    expired++;
  }
  return expired;
}