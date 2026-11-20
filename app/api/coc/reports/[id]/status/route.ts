import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

const STAFF_ROLES = ['coordinator', 'admin'];
// Staff can set these. Assigning to an organisation has its own step.
const ALLOWED_STATUSES = ['under_review', 'responded', 'resolved'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const admin = getAdmin();
  if (!admin) return fail('The server is not set up yet.', 500);

  const { id } = await ctx.params;
  if (!UUID.test(id)) return fail('Invalid report.');

  // 1. Who is asking?
  const token = req.headers.get('authorization')?.replace('Bearer ', '') ?? '';
  const { data: userData } = await admin.auth.getUser(token);
  const user = userData.user;
  if (!user) return fail('Please sign in again.', 401);

  // 2. Are they staff? Checked here on the server, never trusted from the browser.
  const { data: profile } = await admin
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (!profile || !STAFF_ROLES.includes(profile.role)) {
    return fail('You do not have permission to do this.', 403);
  }

  // 3. What do they want to do?
  let body: { status?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request.');
  }
  const next = String(body.status ?? '');
  const note = String(body.note ?? '').trim().slice(0, 500) || null;
  if (!ALLOWED_STATUSES.includes(next)) return fail('That status is not allowed.');

  const { data: report } = await admin
    .from('reports')
    .select('id, status')
    .eq('id', id)
    .single();
  if (!report) return fail('Report not found.', 404);
  if (report.status === next) return fail('The report already has that status.');
  if (report.status === 'resolved' && next !== 'under_review') {
    return fail('A resolved report can only be reopened.');
  }

  // 4. Make the change. A database rule records it in the history and alerts the reporter.
  const { error: updateError } = await admin
    .from('reports')
    .update({ status: next })
    .eq('id', id);
  if (updateError) {
    console.error('Status update failed:', updateError);
    return fail('Could not update the report.', 500);
  }

  // 5. Record who did it and why
  const { data: latest } = await admin
    .from('status_history')
    .select('id')
    .eq('report_id', id)
    .order('id', { ascending: false })
    .limit(1)
    .single();
  if (latest) {
    await admin
      .from('status_history')
      .update({ changed_by: user.id, note })
      .eq('id', latest.id);
  }

  // If an organisation is attached, keep its task in step with what staff just did
  const { data: openTask } = await admin
    .from('assignments')
    .select('id')
    .eq('report_id', id)
    .in('status', ['invited', 'accepted'])
    .maybeSingle();
  if (openTask) {
    const nowIso = new Date().toISOString();
    if (next === 'resolved') {
      await admin.from('assignments').update({ status: 'completed', completed_at: nowIso }).eq('id', openTask.id);
    } else if (next === 'under_review') {
      await admin.from('assignments').update({ status: 'cancelled', responded_at: nowIso }).eq('id', openTask.id);
      await admin.from('reports').update({ assigned_org_id: null }).eq('id', id);
    }
  }

  const { error: auditError } = await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'report_status_changed',
    target_type: 'report',
    target_id: id,
    details: { from: report.status, to: next, note },
  });
  if (auditError) console.error('Audit log failed:', auditError);

  return NextResponse.json({ ok: true });
}