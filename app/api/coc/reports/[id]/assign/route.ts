import { NextResponse } from 'next/server';
import { jsonError, requireRole } from '@/lib/serverAuth';

export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESPONSE_HOURS = 6; // how long an organisation has to accept or reject

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  // Only coordinators and admins may assign reports
  const auth = await requireRole(req, ['coordinator', 'admin']);
  if ('error' in auth) return auth.error;
  const { admin, userId } = auth;

  const { id } = await ctx.params;
  if (!UUID.test(id)) return jsonError('Invalid report.');

  let body: { organisation_id?: string; cancel?: boolean };
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid request.');
  }

  const { data: report } = await admin
    .from('reports')
    .select('id, status')
    .eq('id', id)
    .single();
  if (!report) return jsonError('Report not found.', 404);
  if (report.status === 'resolved') return jsonError('This report is already resolved.');

  // The current open assignment, if any (a report can only have one at a time)
  const { data: open } = await admin
    .from('assignments')
    .select('id, status, organisation_id')
    .eq('report_id', id)
    .in('status', ['invited', 'accepted'])
    .maybeSingle();

  // ---- Cancel the invitation and take the report back
  if (body.cancel) {
    if (!open || open.status !== 'invited') {
      return jsonError('There is no pending invitation to cancel.');
    }
    await admin
      .from('assignments')
      .update({ status: 'cancelled', responded_at: new Date().toISOString() })
      .eq('id', open.id);
    await admin.from('reports').update({ status: 'under_review', assigned_org_id: null }).eq('id', id);
    await admin.from('audit_log').insert({
      actor_id: userId,
      action: 'assignment_cancelled',
      target_type: 'report',
      target_id: id,
      details: { organisation_id: open.organisation_id },
    });
    return NextResponse.json({ ok: true });
  }

  // ---- Invite an organisation
  const orgId = String(body.organisation_id ?? '');
  if (!UUID.test(orgId)) return jsonError('Please choose an organisation.');

  const { data: org } = await admin
    .from('organisations')
    .select('id, name, status')
    .eq('id', orgId)
    .single();
  if (!org) return jsonError('Organisation not found.', 404);
  if (org.status !== 'verified') return jsonError('Only verified organisations can be invited.');

  if (open?.status === 'accepted') {
    return jsonError('An organisation has already accepted this report.');
  }
  if (open?.status === 'invited') {
    if (open.organisation_id === orgId) return jsonError('This organisation has already been invited.');
    // Reassigning: close the old invitation first
    await admin
      .from('assignments')
      .update({ status: 'cancelled', responded_at: new Date().toISOString() })
      .eq('id', open.id);
  }

  const expiresAt = new Date(Date.now() + RESPONSE_HOURS * 3600 * 1000).toISOString();
  const { error: insertError } = await admin.from('assignments').insert({
    report_id: id,
    organisation_id: orgId,
    assigned_by: userId,
    status: 'invited',
    expires_at: expiresAt,
  });
  if (insertError) {
    console.error('Assignment insert failed:', insertError);
    if (open?.status === 'invited') {
      await admin.from('assignments').update({ status: 'invited', responded_at: null }).eq('id', open.id);
    }
    return jsonError('Could not send the invitation.', 500);
  }

  // The report moves to "assigned". A database rule records it and alerts the reporter.
  await admin.from('reports').update({ status: 'assigned', assigned_org_id: orgId }).eq('id', id);

  await admin.from('audit_log').insert({
    actor_id: userId,
    action: 'organisation_invited',
    target_type: 'report',
    target_id: id,
    details: { organisation_id: orgId, organisation: org.name, expires_at: expiresAt },
  });

  return NextResponse.json({ ok: true });
}