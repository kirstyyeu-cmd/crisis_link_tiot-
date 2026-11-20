import { NextResponse } from 'next/server';
import { jsonError, requireRole } from '@/lib/serverAuth';
import { annotateLatestHistory, expireStaleInvitations, getVerifiedOrg } from '@/lib/assignments';

export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ['accept', 'reject', 'responded', 'resolved'];

type Ctx = { params: Promise<{ id: string }> };

// Full details of one task. The reporter's contact details are only included
// after the organisation has accepted.
export async function GET(req: Request, ctx: Ctx) {
  const auth = await requireRole(req, ['organisation']);
  if ('error' in auth) return auth.error;
  const { admin, userId } = auth;

  const org = await getVerifiedOrg(admin, userId);
  if (!org) return jsonError('Your organisation is not active.', 403);

  const { id } = await ctx.params;
  if (!UUID.test(id)) return jsonError('Invalid task.');

  const { data: assignment } = await admin
    .from('assignments')
    .select('id, status, invited_at, expires_at, responded_at, completed_at, reason, report_id')
    .eq('id', id)
    .eq('organisation_id', org.id) // an organisation can only ever see its own tasks
    .maybeSingle();
  if (!assignment) return jsonError('Task not found.', 404);

  const { data: report } = await admin
    .from('reports')
    .select(
      'id, reference_no, infrastructure_type, damage_level, status, description, latitude, longitude, location_description, asset_name, submitted_at, reporter_name, reporter_phone, reporter_address'
    )
    .eq('id', assignment.report_id)
    .single();
  if (!report) return jsonError('Report not found.', 404);

  const showContact = assignment.status === 'accepted' || assignment.status === 'completed';
  const { reporter_name, reporter_phone, reporter_address, ...safeReport } = report;

  const { data: photoRows } = await admin
    .from('report_photos')
    .select('storage_path')
    .eq('report_id', report.id);
  const paths = (photoRows ?? []).map((p) => p.storage_path as string);
  let photos: string[] = [];
  if (paths.length) {
    const { data: signed } = await admin.storage.from('report-photos').createSignedUrls(paths, 3600);
    photos = (signed ?? []).map((s) => s.signedUrl).filter(Boolean) as string[];
  }

  return NextResponse.json({
    assignment,
    report: safeReport,
    contact: showContact ? { name: reporter_name, phone: reporter_phone, address: reporter_address } : null,
    photos,
  });
}

// Accept, reject, or update the job
export async function POST(req: Request, ctx: Ctx) {
  const auth = await requireRole(req, ['organisation']);
  if ('error' in auth) return auth.error;
  const { admin, userId } = auth;

  const org = await getVerifiedOrg(admin, userId);
  if (!org) return jsonError('Your organisation is not active.', 403);

  const { id } = await ctx.params;
  if (!UUID.test(id)) return jsonError('Invalid task.');

  let body: { action?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid request.');
  }
  const action = String(body.action ?? '');
  const note = String(body.note ?? '').trim().slice(0, 500);
  if (!ACTIONS.includes(action)) return jsonError('That action is not allowed.');

  const { data: a } = await admin
    .from('assignments')
    .select('id, status, report_id, expires_at')
    .eq('id', id)
    .eq('organisation_id', org.id)
    .maybeSingle();
  if (!a) return jsonError('Task not found.', 404);

  const { data: report } = await admin
    .from('reports')
    .select('id, status')
    .eq('id', a.report_id)
    .single();
  if (!report) return jsonError('Report not found.', 404);

  const now = new Date().toISOString();
  const withNote = (text: string) => (note ? `${text}: ${note}` : text);

  // ---------- Accept
  if (action === 'accept') {
    if (a.status !== 'invited') return jsonError('This invitation is no longer open.');
    if (a.expires_at && new Date(a.expires_at) < new Date()) {
      await expireStaleInvitations(admin, org.id);
      return jsonError('This invitation has expired and went back to the Operations Center.');
    }
    const { data: changed } = await admin
      .from('assignments')
      .update({ status: 'accepted', responded_at: now })
      .eq('id', id)
      .eq('status', 'invited')
      .select('id');
    if (!changed?.length) return jsonError('This invitation is no longer open.');

    await admin.from('reports').update({ status: 'accepted' }).eq('id', report.id).eq('status', 'assigned');
    await annotateLatestHistory(admin, report.id, userId, `Accepted by ${org.name}`);
  }

  // ---------- Reject: the report goes back to the Operations Center
  if (action === 'reject') {
    if (a.status !== 'invited') return jsonError('This invitation is no longer open.');
    const { data: changed } = await admin
      .from('assignments')
      .update({ status: 'rejected', responded_at: now, reason: note || null })
      .eq('id', id)
      .eq('status', 'invited')
      .select('id');
    if (!changed?.length) return jsonError('This invitation is no longer open.');

    await admin
      .from('reports')
      .update({ status: 'under_review', assigned_org_id: null })
      .eq('id', report.id)
      .eq('status', 'assigned');
    await annotateLatestHistory(admin, report.id, userId, withNote(`Rejected by ${org.name}`));
  }

  // ---------- Responded: the team is on site
  if (action === 'responded') {
    if (a.status !== 'accepted') return jsonError('Accept the invitation first.');
    if (report.status !== 'accepted') return jsonError('The report is not waiting for a response.');
    await admin.from('reports').update({ status: 'responded' }).eq('id', report.id);
    await annotateLatestHistory(admin, report.id, userId, withNote(`${org.name} is responding`));
  }

  // ---------- Resolved: the job is finished
  if (action === 'resolved') {
    if (a.status !== 'accepted') return jsonError('Accept the invitation first.');
    if (!['accepted', 'responded'].includes(report.status)) {
      return jsonError('This report cannot be resolved from its current status.');
    }
    await admin.from('reports').update({ status: 'resolved' }).eq('id', report.id);
    await admin.from('assignments').update({ status: 'completed', completed_at: now }).eq('id', id);
    await annotateLatestHistory(admin, report.id, userId, withNote(`Resolved by ${org.name}`));
  }

  const { error: auditError } = await admin.from('audit_log').insert({
    actor_id: userId,
    action: `assignment_${action}`,
    target_type: 'report',
    target_id: report.id,
    details: { organisation: org.name, assignment_id: id, note: note || null },
  });
  if (auditError) console.error('Audit log failed:', auditError);

  return NextResponse.json({ ok: true });
}