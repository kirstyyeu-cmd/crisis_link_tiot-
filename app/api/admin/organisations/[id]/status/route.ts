import { NextResponse } from 'next/server';
import { jsonError, requireRole } from '@/lib/serverAuth';

export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TARGETS = ['verified', 'rejected', 'suspended'];

// Which changes are allowed from each current status
const ALLOWED_FROM: Record<string, string[]> = {
  pending: ['verified', 'rejected'],
  verified: ['suspended'],
  suspended: ['verified'],
  rejected: ['verified'],
};

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  // Only admins may approve or suspend organisations
  const auth = await requireRole(req, ['admin']);
  if ('error' in auth) return auth.error;
  const { admin, userId } = auth;

  const { id } = await ctx.params;
  if (!UUID.test(id)) return jsonError('Invalid organisation.');

  let body: { status?: string; note?: string };
  try {
    body = await req.json();
  } catch {
    return jsonError('Invalid request.');
  }
  const next = String(body.status ?? '');
  const note = String(body.note ?? '').trim().slice(0, 500) || null;
  if (!TARGETS.includes(next)) return jsonError('That status is not allowed.');

  const { data: org } = await admin
    .from('organisations')
    .select('id, name, owner_user_id, status')
    .eq('id', id)
    .single();
  if (!org) return jsonError('Organisation not found.', 404);
  if (!(ALLOWED_FROM[org.status] ?? []).includes(next)) {
    return jsonError(`A ${org.status} organisation cannot be set to ${next}.`);
  }

  const { error: updateError } = await admin
    .from('organisations')
    .update({
      status: next,
      status_note: note,
      verified_by: next === 'verified' ? userId : null,
      verified_at: next === 'verified' ? new Date().toISOString() : null,
    })
    .eq('id', id);
  if (updateError) {
    console.error('Organisation update failed:', updateError);
    return jsonError('Could not update the organisation.', 500);
  }

  // Approved organisations get the organisation role; others go back to a normal account.
  // Staff accounts are never changed here.
  const { data: owner } = await admin
    .from('profiles')
    .select('role')
    .eq('id', org.owner_user_id)
    .single();
  if (owner && ['reporter', 'organisation'].includes(owner.role)) {
    await admin
      .from('profiles')
      .update({ role: next === 'verified' ? 'organisation' : 'reporter' })
      .eq('id', org.owner_user_id);
  }

  const { error: auditError } = await admin.from('audit_log').insert({
    actor_id: userId,
    action: `organisation_${next}`,
    target_type: 'organisation',
    target_id: id,
    details: { name: org.name, from: org.status, to: next, note },
  });
  if (auditError) console.error('Audit log failed:', auditError);

  return NextResponse.json({ ok: true });
}