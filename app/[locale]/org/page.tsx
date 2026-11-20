"use client";
import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  LogOut, RefreshCw, MapPin, Phone, MessageCircle, X, Loader, ExternalLink, Check, Lock,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

type ReportInfo = {
  id: string;
  reference_no: string;
  infrastructure_type: string;
  damage_level: string;
  status: string;
  location_description: string | null;
  asset_name: string | null;
  latitude: number | null;
  longitude: number | null;
  submitted_at: string;
  description?: string | null;
};

type Task = {
  id: string;
  status: string;
  invited_at: string;
  expires_at: string | null;
  responded_at: string | null;
  completed_at: string | null;
  reason: string | null;
  report: ReportInfo | null;
};

type Detail = {
  assignment: Omit<Task, 'report'> & { report_id: string };
  report: ReportInfo;
  contact: { name: string; phone: string; address: string } | null;
  photos: string[];
};

const typeLabels: Record<string, string> = {
  road: 'Road', building: 'Building', bridge: 'Bridge',
  water: 'Water', power: 'Power', other: 'Other',
};
const damageLabels: Record<string, string> = { minimal: 'Minimal', medium: 'Medium', destroyed: 'Destroyed' };
const damageStyles: Record<string, string> = {
  minimal: 'bg-green-600 text-white',
  medium: 'bg-yellow-300 text-yellow-950',
  destroyed: 'bg-orange-700 text-white',
};

function fmt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function timeLeft(iso: string | null): string {
  if (!iso) return '';
  const mins = Math.floor((new Date(iso).getTime() - Date.now()) / 60000);
  if (mins <= 0) return 'Expired';
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h}h ${mins % 60}m left` : `${mins}m left`;
}

function whatsappLink(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '263' + digits.slice(1);
  return `https://wa.me/${digits}`;
}

function titleOf(r: ReportInfo): string {
  const where = r.asset_name || r.location_description || 'Reported location';
  const short = where.length > 38 ? where.slice(0, 36) + '...' : where;
  return `${typeLabels[r.infrastructure_type] ?? 'Report'} — ${short}`;
}

// What the organisation sees for each task
function describe(t: Task) {
  const rs = t.report?.status;
  if (t.status === 'invited') return { kind: 'invited', label: 'Awaiting your reply' };
  if (t.status === 'completed' || rs === 'resolved') return { kind: 'done', label: 'Resolved' };
  if (t.status === 'accepted' && rs === 'responded') return { kind: 'progress', label: 'Responding' };
  if (t.status === 'accepted') return { kind: 'progress', label: 'Accepted' };
  if (t.status === 'rejected') return { kind: 'closed', label: 'Declined' };
  return { kind: 'closed', label: 'Expired' };
}
const KIND_ORDER: Record<string, number> = { invited: 0, progress: 1, done: 2, closed: 3 };

async function api(path: string, init?: { method?: string; body?: unknown }) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(path, {
    method: init?.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

export default function OrgDashboard() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [filter, setFilter] = useState('all');
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState('');

  const loadTasks = useCallback(async () => {
    const res = await api('/api/org/assignments');
    if (!res.ok) {
      setLoadError(res.json.error ?? 'Could not load your tasks.');
      return;
    }
    setLoadError('');
    setOrgName(res.json.organisation?.name ?? '');
    setTasks((res.json.assignments ?? []) as Task[]);
  }, []);

  // Only approved organisations may be here
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.replace('/org-login');
        return;
      }
      const { data: org } = await supabase
        .from('organisations')
        .select('status')
        .eq('owner_user_id', session.user.id)
        .maybeSingle();
      if (!org || org.status !== 'verified') {
        await supabase.auth.signOut();
        router.replace('/org-login');
        return;
      }
      await loadTasks();
      if (!cancelled) setReady(true);
    })();
    return () => { cancelled = true; };
  }, [router, loadTasks]);

  // Look for new invitations every 20 seconds
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => { loadTasks(); }, 20000);
    return () => clearInterval(id);
  }, [ready, loadTasks]);

  async function refresh() {
    setRefreshing(true);
    await loadTasks();
    setRefreshing(false);
  }

  async function openTask(id: string) {
    setSelectedId(id);
    setDetail(null);
    setNote('');
    setRejecting(false);
    setActionError('');
    const res = await api(`/api/org/assignments/${id}`);
    if (res.ok) setDetail(res.json as Detail);
    else setActionError(res.json.error ?? 'Could not load this task.');
  }

  function closeTask() {
    setSelectedId(null);
    setDetail(null);
  }

  async function act(action: string) {
    if (!selectedId) return;
    setActing(true);
    setActionError('');
    const res = await api(`/api/org/assignments/${selectedId}`, { method: 'POST', body: { action, note } });
    if (!res.ok) {
      setActionError(res.json.error ?? `Something went wrong (error ${res.status}).`);
      setActing(false);
      await loadTasks();
      return;
    }
    setNote('');
    setRejecting(false);
    await loadTasks();
    if (action === 'reject') {
      closeTask();
    } else {
      const fresh = await api(`/api/org/assignments/${selectedId}`);
      if (fresh.ok) setDetail(fresh.json as Detail);
    }
    setActing(false);
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace('/org-login');
  }

  if (!ready) return <main className="min-h-screen bg-blue-900" />;

  const rows = tasks.filter((t) => t.report).map((t) => ({ t, s: describe(t) }));
  const count = (kind: string) => rows.filter(({ s }) => s.kind === kind).length;
  const filters = [
    { id: 'all', label: 'All', n: rows.length },
    { id: 'invited', label: 'Invitations', n: count('invited') },
    { id: 'progress', label: 'In progress', n: count('progress') },
    { id: 'done', label: 'Resolved', n: count('done') },
  ];
  const visible = rows
    .filter(({ s }) => filter === 'all' || s.kind === filter)
    .sort((a, b) => KIND_ORDER[a.s.kind] - KIND_ORDER[b.s.kind]);

  const open = detail?.assignment;
  const rep = detail?.report;
  const outlineBtn = 'px-4 py-3 border-2 border-blue-900 text-blue-900 hover:bg-blue-50 font-black uppercase text-xs tracking-wide disabled:opacity-60 transition-colors flex items-center gap-2';
  const primaryBtn = 'px-4 py-3 bg-orange-700 hover:bg-orange-800 text-white font-black uppercase text-xs tracking-wide disabled:opacity-60 transition-colors flex items-center gap-2';

  return (
    <main className="min-h-screen bg-slate-50 font-sans text-slate-900">

      <header className="bg-blue-900 sticky top-0 z-40 shadow-lg">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-white font-black text-lg uppercase tracking-tight leading-none">
              Crisis <span className="text-orange-400">Link</span>
            </h1>
            <p className="text-blue-300 text-[10px] font-bold tracking-widest mt-1 uppercase">{orgName}</p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={refresh} aria-label="Refresh" className="p-2">
              <RefreshCw className={`w-5 h-5 text-blue-300 hover:text-white ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={signOut} aria-label="Sign out" className="p-2">
              <LogOut className="w-5 h-5 text-blue-300 hover:text-white" />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-4 space-y-6">

        <section className="space-y-3">
          <h2 className="text-blue-900 font-black text-2xl tracking-tight">Your tasks</h2>
          <div className="grid grid-cols-3 bg-white border border-slate-200 divide-x divide-slate-200">
            {[
              { n: '01', label: 'Invitations', value: count('invited'), note: 'Awaiting your reply', hot: true },
              { n: '02', label: 'In progress', value: count('progress'), note: 'Accepted by you', hot: false },
              { n: '03', label: 'Resolved', value: count('done'), note: 'Closed', hot: false },
            ].map((p) => (
              <div key={p.n} className={`p-4 ${p.hot ? 'bg-orange-50' : ''}`}>
                <p className="text-[10px] font-black uppercase tracking-wider text-blue-900">{p.n} {p.label}</p>
                <p className="text-4xl font-black text-slate-900 leading-tight my-1">{p.value}</p>
                <p className="text-[11px] font-medium text-slate-500">{p.note}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {filters.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                className={`px-4 py-2 text-[11px] font-black uppercase whitespace-nowrap border-2 border-blue-900 transition-colors ${
                  filter === f.id ? 'bg-blue-900 text-white' : 'bg-white text-blue-900 hover:bg-blue-50'
                }`}
              >
                {f.label} {f.n}
              </button>
            ))}
          </div>
          {loadError && <p role="alert" className="text-red-600 text-xs font-bold">{loadError}</p>}

          <div className="grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-5 items-start">

            {/* Task list */}
            <div className="space-y-3">
              {visible.length === 0 && (
                <div className="bg-white border border-slate-200 p-8 text-center">
                  <p className="text-slate-500 text-sm font-medium">
                    {rows.length === 0
                      ? 'No tasks yet. Invitations from the Operations Center will appear here.'
                      : 'Nothing in this view.'}
                  </p>
                </div>
              )}
              {visible.map(({ t, s }) => {
                const r = t.report as ReportInfo;
                return (
                  <button
                    key={t.id}
                    onClick={() => openTask(t.id)}
                    className={`w-full text-left bg-white border-2 p-4 space-y-2 transition-colors hover:border-blue-400 ${
                      selectedId === t.id ? 'border-blue-900' : 'border-slate-200'
                    }`}
                  >
                    <p className="text-blue-900 font-black underline underline-offset-2 leading-snug">{titleOf(r)}</p>
                    <p className="text-xs text-slate-700">
                      <span className="font-black">{r.reference_no}</span>
                      <span className="text-slate-500"> · Reported {fmt(r.submitted_at)}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 text-[10px] font-black uppercase ${damageStyles[r.damage_level] ?? 'bg-slate-200'}`}>
                        {damageLabels[r.damage_level] ?? r.damage_level}
                      </span>
                      <span className={`px-2 py-0.5 text-[10px] font-black uppercase ${
                        s.kind === 'invited' ? 'bg-orange-100 text-orange-800' : 'bg-slate-200 text-slate-700'
                      }`}>
                        {s.label}
                      </span>
                      {s.kind === 'invited' && t.expires_at && (
                        <span className="text-[10px] font-black uppercase text-orange-700">{timeLeft(t.expires_at)}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Task detail (full screen on phones, side panel on large screens) */}
            {selectedId && (
              <aside className="fixed inset-0 z-50 bg-white overflow-y-auto lg:static lg:z-auto lg:border lg:border-slate-200 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)]">
                <div className="p-5 space-y-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-orange-700">Task</p>
                      <h4 className="text-xl font-black text-slate-900 leading-tight mt-0.5">
                        {rep ? titleOf(rep) : 'Loading...'}
                      </h4>
                      {rep && <p className="text-xs text-slate-600 mt-1">{rep.reference_no}</p>}
                    </div>
                    <button onClick={closeTask} aria-label="Close" className="p-2 -mr-2">
                      <X className="w-5 h-5 text-slate-500" />
                    </button>
                  </div>

                  {!detail || !open || !rep ? (
                    actionError ? (
                      <p role="alert" className="text-red-600 text-xs font-bold">{actionError}</p>
                    ) : (
                      <div className="flex items-center gap-2 text-slate-400 text-xs font-bold">
                        <Loader className="w-4 h-4 animate-spin" /> Loading...
                      </div>
                    )
                  ) : (
                    <>
                      {/* Photos */}
                      {detail.photos.length > 0 && (
                        <div className="grid grid-cols-2 gap-2">
                          {detail.photos.map((src, i) => (
                            <a key={i} href={src} target="_blank" rel="noopener noreferrer"
                              className="block aspect-[4/3] overflow-hidden border border-slate-200 bg-slate-100">
                              <img src={src} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Incident */}
                      <div className="space-y-2 text-sm">
                        <p className="font-bold text-slate-800">
                          {typeLabels[rep.infrastructure_type]} ·{' '}
                          <span className={`px-2 py-0.5 text-[10px] font-black uppercase ${damageStyles[rep.damage_level] ?? ''}`}>
                            {damageLabels[rep.damage_level]}
                          </span>
                        </p>
                        {rep.description && <p className="text-slate-600 leading-relaxed">{rep.description}</p>}
                        {rep.location_description && (
                          <p className="flex gap-1.5 text-slate-600">
                            <MapPin className="w-4 h-4 flex-shrink-0 mt-0.5" /> {rep.location_description}
                          </p>
                        )}
                        {rep.latitude !== null && rep.longitude !== null && (
                          <a href={`https://www.google.com/maps?q=${rep.latitude},${rep.longitude}`}
                            target="_blank" rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-black uppercase text-[11px]">
                            <ExternalLink className="w-3 h-3" /> Open on map
                          </a>
                        )}
                        <p className="text-[11px] text-slate-400 font-bold uppercase">Reported {fmt(rep.submitted_at)}</p>
                      </div>

                      {/* Reporter contact, only after accepting */}
                      {detail.contact ? (
                        <div className="bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-sm">
                          <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Reporter</p>
                          <p className="font-black text-slate-900">{detail.contact.name}</p>
                          <p className="text-slate-600 text-xs">{detail.contact.address}</p>
                          <p className="font-mono text-xs text-slate-900">{detail.contact.phone}</p>
                          <div className="flex gap-2 pt-1">
                            <a href={`tel:${detail.contact.phone}`}
                              className="flex-1 py-2 bg-blue-900 hover:bg-blue-800 text-white font-black uppercase text-[11px] flex items-center justify-center gap-1.5">
                              <Phone className="w-3.5 h-3.5" /> Call
                            </a>
                            <a href={whatsappLink(detail.contact.phone)} target="_blank" rel="noopener noreferrer"
                              className="flex-1 py-2 bg-green-600 hover:bg-green-700 text-white font-black uppercase text-[11px] flex items-center justify-center gap-1.5">
                              <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                            </a>
                          </div>
                        </div>
                      ) : (
                        <p className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 p-3">
                          <Lock className="w-4 h-4 flex-shrink-0" />
                          The reporter&apos;s contact details are shown after you accept this task.
                        </p>
                      )}

                      {/* Actions */}
                      <div className="space-y-3 border-t border-slate-200 pt-4">
                        {open.status === 'invited' && (
                          <>
                            <p className="text-xs font-bold text-orange-800 bg-orange-50 border border-orange-200 p-3">
                              Please reply{open.expires_at ? ` by ${fmt(open.expires_at)} (${timeLeft(open.expires_at)})` : ''}.
                              If you reject, or do not reply in time, the report goes back to the Operations Center.
                            </p>
                            {rejecting && (
                              <textarea
                                value={note}
                                onChange={(e) => setNote(e.target.value)}
                                rows={2}
                                maxLength={500}
                                placeholder="Why are you rejecting? (optional)"
                                className="w-full p-2.5 bg-slate-50 border-2 border-slate-200 focus:border-blue-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300"
                              />
                            )}
                            <div className="flex flex-wrap gap-2">
                              {!rejecting ? (
                                <>
                                  <button onClick={() => act('accept')} disabled={acting} className={primaryBtn}>
                                    {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} Accept task
                                  </button>
                                  <button onClick={() => setRejecting(true)} disabled={acting} className={outlineBtn}>
                                    Reject
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button onClick={() => act('reject')} disabled={acting} className={primaryBtn}>
                                    {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} Confirm reject
                                  </button>
                                  <button onClick={() => { setRejecting(false); setNote(''); }} disabled={acting} className={outlineBtn}>
                                    Back
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}

                        {open.status === 'accepted' && (
                          <>
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Update the job</p>
                            <textarea
                              value={note}
                              onChange={(e) => setNote(e.target.value)}
                              rows={2}
                              maxLength={500}
                              placeholder="Add a note (optional)"
                              className="w-full p-2.5 bg-slate-50 border-2 border-slate-200 focus:border-blue-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300"
                            />
                            <div className="flex flex-wrap gap-2">
                              {rep.status === 'accepted' && (
                                <button onClick={() => act('responded')} disabled={acting} className={primaryBtn}>
                                  {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} Mark as responded
                                </button>
                              )}
                              <button onClick={() => act('resolved')} disabled={acting}
                                className={rep.status === 'responded' ? primaryBtn : outlineBtn}>
                                {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} Mark as resolved
                              </button>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Each update is recorded in the Operations Center and the reporter is alerted.
                            </p>
                          </>
                        )}

                        {open.status === 'completed' && (
                          <p className="flex items-center gap-2 text-xs font-bold text-green-700 bg-green-50 border border-green-200 p-3">
                            <Check className="w-4 h-4" /> Resolved{open.completed_at ? ` on ${fmt(open.completed_at)}` : ''}.
                          </p>
                        )}
                        {(open.status === 'rejected' || open.status === 'expired') && (
                          <p className="text-xs font-bold text-slate-600 bg-slate-50 border border-slate-200 p-3">
                            {open.status === 'rejected' ? 'You declined this task.' : 'This invitation expired.'}
                          </p>
                        )}
                        {actionError && <p role="alert" className="text-red-600 text-xs font-bold">{actionError}</p>}
                      </div>
                    </>
                  )}
                </div>
              </aside>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}