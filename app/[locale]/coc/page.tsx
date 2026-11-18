"use client";
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LogOut, RefreshCw, MapPin, Phone, MessageCircle, X, Loader, Clock,
  AlertTriangle, CheckCircle, ExternalLink, User,
} from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

type Report = {
  id: string;
  reference_no: string;
  reporter_name: string;
  reporter_phone: string;
  reporter_address: string;
  infrastructure_type: string;
  damage_level: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  location_description: string | null;
  asset_name: string | null;
  status: string;
  escalated: boolean;
  submitted_at: string;
  last_activity_at: string;
};

type HistoryItem = {
  id: number;
  from_status: string | null;
  to_status: string;
  changed_by: string | null;
  note: string | null;
  changed_at: string;
  by: string;
};

type Detail = { photos: string[]; history: HistoryItem[] };

const STAFF_ROLES = ['coordinator', 'admin'];
const OVERDUE_HOURS = 48;

const statusLabels: Record<string, string> = {
  submitted: 'Submitted',
  under_review: 'Under review',
  assigned: 'Assigned',
  accepted: 'Accepted',
  responded: 'Responded',
  resolved: 'Resolved',
};
const statusColors: Record<string, string> = {
  submitted: 'bg-blue-100 text-blue-800',
  under_review: 'bg-yellow-100 text-yellow-800',
  assigned: 'bg-purple-100 text-purple-800',
  accepted: 'bg-purple-100 text-purple-800',
  responded: 'bg-sky-100 text-sky-800',
  resolved: 'bg-green-100 text-green-800',
};
const typeLabels: Record<string, string> = {
  road: 'Road', building: 'Building', bridge: 'Bridge',
  water: 'Water', power: 'Power', other: 'Other',
};
const damageColors: Record<string, string> = {
  minimal: 'bg-green-100 text-green-800',
  medium: 'bg-yellow-100 text-yellow-800',
  destroyed: 'bg-red-100 text-red-800',
};
const damageLabels: Record<string, string> = {
  minimal: 'Minimal', medium: 'Medium', destroyed: 'Destroyed',
};

// What staff can do next, by current status
const nextActions: Record<string, { status: string; label: string; primary?: boolean }[]> = {
  submitted:    [{ status: 'under_review', label: 'Start review', primary: true }],
  under_review: [
    { status: 'responded', label: 'Mark as responded', primary: true },
    { status: 'resolved', label: 'Mark as resolved' },
  ],
  assigned:     [{ status: 'responded', label: 'Mark as responded', primary: true }, { status: 'resolved', label: 'Mark as resolved' }],
  accepted:     [{ status: 'responded', label: 'Mark as responded', primary: true }, { status: 'resolved', label: 'Mark as resolved' }],
  responded:    [{ status: 'resolved', label: 'Mark as resolved', primary: true }],
  resolved:     [{ status: 'under_review', label: 'Reopen' }],
};

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'active', label: 'In progress' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'resolved', label: 'Resolved' },
];

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function isOverdue(r: Report): boolean {
  if (r.status === 'resolved') return false;
  return r.escalated || Date.now() - new Date(r.submitted_at).getTime() > OVERDUE_HOURS * 3600 * 1000;
}

// WhatsApp needs the country code. Zimbabwean numbers starting with 0 become +263.
function whatsappLink(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '263' + digits.slice(1);
  return `https://wa.me/${digits}`;
}

async function fetchReports() {
  return supabase
    .from('reports')
    .select(
      'id, reference_no, reporter_name, reporter_phone, reporter_address, infrastructure_type, damage_level, description, latitude, longitude, location_description, asset_name, status, escalated, submitted_at, last_activity_at'
    )
    .order('submitted_at', { ascending: false })
    .limit(200);
}

async function fetchDetail(reportId: string): Promise<Detail> {
  const [photoRows, historyRows] = await Promise.all([
    supabase.from('report_photos').select('storage_path').eq('report_id', reportId),
    supabase
      .from('status_history')
      .select('id, from_status, to_status, changed_by, note, changed_at')
      .eq('report_id', reportId)
      .order('id', { ascending: false }),
  ]);

  // Photos are private. Staff get short-lived links.
  const paths = (photoRows.data ?? []).map((p) => p.storage_path as string);
  let photos: string[] = [];
  if (paths.length) {
    const { data } = await supabase.storage.from('report-photos').createSignedUrls(paths, 3600);
    photos = (data ?? []).map((d) => d.signedUrl).filter(Boolean) as string[];
  }

  // Names of the people who made each change
  const rows = historyRows.data ?? [];
  const ids = Array.from(new Set(rows.map((h) => h.changed_by).filter(Boolean))) as string[];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data } = await supabase.from('profiles').select('id, full_name').in('id', ids);
    (data ?? []).forEach((p) => { names[p.id] = p.full_name || 'Staff member'; });
  }

  return {
    photos,
    history: rows.map((h) => ({
      ...h,
      by: h.changed_by ? names[h.changed_by] ?? 'Staff member' : 'System',
    })),
  };
}

export default function OperationsCenter() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<Report | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const applyReports = useCallback((res: Awaited<ReturnType<typeof fetchReports>>) => {
    if (res.error) {
      setLoadError('Could not load reports. Please try again.');
      return;
    }
    setLoadError('');
    const list = (res.data ?? []) as Report[];
    setReports(list);
    // Keep the open report up to date
    setSelected((prev) => (prev ? list.find((r) => r.id === prev.id) ?? prev : prev));
  }, []);

  // Only signed-in coordinators and admins may be here
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.replace('/coc-login');
        return;
      }
      const { data: profile } = await supabase
        .from('profiles')
        .select('role, full_name')
        .eq('id', session.user.id)
        .single();
      if (!profile || !STAFF_ROLES.includes(profile.role)) {
        await supabase.auth.signOut();
        router.replace('/coc-login');
        return;
      }
      const res = await fetchReports();
      if (!cancelled) {
        applyReports(res);
        setStaffName(profile.full_name || session.user.email || 'Staff');
        setIsAdmin(profile.role === 'admin');
        setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [router, applyReports]);

  // Refresh the list every 30 seconds
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => {
      fetchReports().then(applyReports);
    }, 30000);
    return () => clearInterval(id);
  }, [ready, applyReports]);

  async function refresh() {
    setRefreshing(true);
    applyReports(await fetchReports());
    setRefreshing(false);
  }

  async function openReport(report: Report) {
    setSelected(report);
    setDetail(null);
    setNote('');
    setActionError('');
    setDetail(await fetchDetail(report.id));
  }

  function closeReport() {
    setSelected(null);
    setDetail(null);
  }

  async function changeStatus(next: string) {
    if (!selected) return;
    setActing(true);
    setActionError('');
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`/api/coc/reports/${selected.id}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ status: next, note }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setActionError(json.error ?? `Could not update the report (error ${res.status}).`);
      setActing(false);
      return;
    }
    setNote('');
    applyReports(await fetchReports());
    setDetail(await fetchDetail(selected.id));
    setActing(false);
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace('/coc-login');
  }

  if (!ready) return <main className="min-h-screen bg-blue-950" />;

  const counts = {
    all: reports.length,
    new: reports.filter((r) => r.status === 'submitted').length,
    active: reports.filter((r) => ['under_review', 'assigned', 'accepted', 'responded'].includes(r.status)).length,
    overdue: reports.filter(isOverdue).length,
    resolved: reports.filter((r) => r.status === 'resolved').length,
  };

  const visible = reports.filter((r) => {
    if (filter === 'new') return r.status === 'submitted';
    if (filter === 'active') return ['under_review', 'assigned', 'accepted', 'responded'].includes(r.status);
    if (filter === 'overdue') return isOverdue(r);
    if (filter === 'resolved') return r.status === 'resolved';
    return true;
  });

  const hasCoords = selected && selected.latitude !== null && selected.longitude !== null;

  return (
    <main className="min-h-screen bg-slate-50 font-sans text-slate-900">

      {/* Top bar */}
      <header className="bg-blue-900 sticky top-0 z-40 shadow-lg">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-white font-black text-lg uppercase tracking-tight leading-none">
              Operations <span className="text-orange-400">Center</span>
            </h1>
            <p className="text-blue-300 text-[10px] font-bold tracking-widest mt-1 uppercase">
              Crisis Link
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <Link
                href="/coc/organisations"
                className="px-3 py-2 bg-orange-600 hover:bg-orange-700 text-white font-black uppercase text-[10px] rounded-lg"
              >
                Organisations
              </Link>
            )}
            <span className="hidden sm:flex items-center gap-1.5 text-blue-200 text-xs font-bold">
              <User className="w-4 h-4" /> {staffName}
            </span>
            <button onClick={refresh} aria-label="Refresh" className="p-2">
              <RefreshCw className={`w-5 h-5 text-blue-300 hover:text-white ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={handleSignOut} aria-label="Sign out" className="p-2">
              <LogOut className="w-5 h-5 text-blue-300 hover:text-white" />
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-4 space-y-4">

        {/* Counts */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'New', value: counts.new, color: 'text-blue-900' },
            { label: 'In progress', value: counts.active, color: 'text-orange-600' },
            { label: 'Overdue', value: counts.overdue, color: 'text-red-600' },
            { label: 'Resolved', value: counts.resolved, color: 'text-green-600' },
          ].map((s) => (
            <div key={s.label} className="bg-white rounded-2xl p-3 text-center border border-slate-100 shadow-sm">
              <p className={`text-3xl font-black ${s.color}`}>{s.value}</p>
              <p className="text-slate-500 text-[10px] font-bold uppercase mt-0.5">{s.label}</p>
            </div>
          ))}
        </section>

        {/* Filters */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-4 py-2 rounded-full text-xs font-black uppercase whitespace-nowrap border-2 transition-all ${
                filter === f.id
                  ? 'bg-blue-900 border-blue-900 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
              }`}
            >
              {f.label} ({counts[f.id as keyof typeof counts]})
            </button>
          ))}
        </div>

        {loadError && <p role="alert" className="text-red-600 text-xs font-bold text-center">{loadError}</p>}

        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-4 items-start">

          {/* Report list */}
          <section className="space-y-3">
            {visible.length === 0 && (
              <div className="bg-white rounded-2xl p-8 border border-slate-100 shadow-sm text-center">
                <p className="text-slate-500 text-sm font-medium">No reports in this view.</p>
              </div>
            )}
            {visible.map((r) => (
              <button
                key={r.id}
                onClick={() => openReport(r)}
                className={`w-full text-left bg-white rounded-2xl p-4 border-2 shadow-sm space-y-2 transition-all hover:border-blue-300 ${
                  selected?.id === r.id ? 'border-blue-900' : 'border-slate-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-blue-900 font-black text-sm font-mono">{r.reference_no}</span>
                  <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${statusColors[r.status] ?? 'bg-slate-100 text-slate-700'}`}>
                    {statusLabels[r.status] ?? r.status}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">
                  <span>{typeLabels[r.infrastructure_type] ?? r.infrastructure_type}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${damageColors[r.damage_level] ?? ''}`}>
                    {damageLabels[r.damage_level] ?? r.damage_level}
                  </span>
                  {isOverdue(r) && (
                    <span className="flex items-center gap-1 text-red-600 font-black uppercase text-[10px]">
                      <AlertTriangle className="w-3 h-3" /> Overdue
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 font-medium truncate">
                  {r.reporter_name} • {r.location_description || r.asset_name || (r.latitude !== null ? `${r.latitude?.toFixed(4)}, ${r.longitude?.toFixed(4)}` : 'No location')}
                </p>
                <p className="text-[10px] text-slate-400 font-bold uppercase flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {timeAgo(r.submitted_at)}
                </p>
              </button>
            ))}
          </section>

          {/* Report detail (full screen on phones, side panel on large screens) */}
          {selected && (
            <section className="fixed inset-0 z-50 bg-white overflow-y-auto lg:static lg:z-auto lg:rounded-2xl lg:border lg:border-slate-100 lg:shadow-sm lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)]">
              <div className="p-5 space-y-5">

                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-blue-900 font-black text-xl font-mono">{selected.reference_no}</p>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5">
                      <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${statusColors[selected.status] ?? ''}`}>
                        {statusLabels[selected.status] ?? selected.status}
                      </span>
                      <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${damageColors[selected.damage_level] ?? ''}`}>
                        {damageLabels[selected.damage_level]} damage
                      </span>
                      {isOverdue(selected) && (
                        <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-red-100 text-red-700">Overdue</span>
                      )}
                    </div>
                  </div>
                  <button onClick={closeReport} aria-label="Close" className="p-2 -mr-2">
                    <X className="w-5 h-5 text-slate-500" />
                  </button>
                </div>

                {/* Reporter */}
                <div className="bg-slate-50 rounded-2xl p-4 space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Reporter</p>
                  <p className="font-black text-slate-900">{selected.reporter_name}</p>
                  <p className="text-sm text-slate-600 font-medium">{selected.reporter_address}</p>
                  <p className="text-sm text-slate-900 font-mono">{selected.reporter_phone}</p>
                  <div className="flex gap-2 pt-1">
                    <a href={`tel:${selected.reporter_phone}`}
                      className="flex-1 py-2.5 bg-blue-900 hover:bg-blue-800 text-white font-black uppercase text-xs rounded-xl flex items-center justify-center gap-2">
                      <Phone className="w-4 h-4" /> Call
                    </a>
                    <a href={whatsappLink(selected.reporter_phone)} target="_blank" rel="noopener noreferrer"
                      className="flex-1 py-2.5 bg-green-600 hover:bg-green-700 text-white font-black uppercase text-xs rounded-xl flex items-center justify-center gap-2">
                      <MessageCircle className="w-4 h-4" /> WhatsApp
                    </a>
                  </div>
                </div>

                {/* Incident */}
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Incident</p>
                  <p className="text-sm font-bold text-slate-800">
                    {typeLabels[selected.infrastructure_type] ?? selected.infrastructure_type}
                    {selected.asset_name ? ` • ${selected.asset_name}` : ''}
                  </p>
                  {selected.description && (
                    <p className="text-sm text-slate-600 font-medium leading-relaxed">{selected.description}</p>
                  )}
                  {selected.location_description && (
                    <p className="text-sm text-slate-600 font-medium leading-relaxed flex gap-2">
                      <MapPin className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" />
                      {selected.location_description}
                    </p>
                  )}
                  {hasCoords && (
                    <a
                      href={`https://www.google.com/maps?q=${selected.latitude},${selected.longitude}`}
                      target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-blue-700 hover:underline text-xs font-black uppercase"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open on map ({selected.latitude?.toFixed(5)}, {selected.longitude?.toFixed(5)})
                    </a>
                  )}
                  <p className="text-[10px] text-slate-400 font-bold uppercase">
                    Submitted {new Date(selected.submitted_at).toLocaleString()}
                  </p>
                </div>

                {/* Photos */}
                <div className="space-y-2">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Photos</p>
                  {!detail ? (
                    <div className="flex items-center gap-2 text-slate-400 text-xs font-bold">
                      <Loader className="w-4 h-4 animate-spin" /> Loading...
                    </div>
                  ) : detail.photos.length === 0 ? (
                    <p className="text-slate-400 text-xs font-medium">No photos found.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {detail.photos.map((src, i) => (
                        <a key={i} href={src} target="_blank" rel="noopener noreferrer"
                          className="block aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                          <img src={src} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Update status</p>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={2}
                    maxLength={500}
                    placeholder="Add a note (optional)"
                    className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300"
                  />
                  <div className="flex flex-wrap gap-2">
                    {(nextActions[selected.status] ?? []).map((a) => (
                      <button
                        key={a.status}
                        onClick={() => changeStatus(a.status)}
                        disabled={acting}
                        className={`px-4 py-3 rounded-xl font-black uppercase text-xs transition-all active:scale-95 disabled:opacity-60 flex items-center gap-2 ${
                          a.primary
                            ? 'bg-orange-600 hover:bg-orange-700 text-white'
                            : 'bg-white border-2 border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        {acting && <Loader className="w-3.5 h-3.5 animate-spin" />}
                        {a.label}
                      </button>
                    ))}
                  </div>
                  {actionError && <p role="alert" className="text-red-600 text-xs font-bold">{actionError}</p>}
                </div>

                {/* History */}
                <div className="space-y-2 border-t border-slate-100 pt-4">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">History</p>
                  {!detail ? null : detail.history.length === 0 ? (
                    <p className="text-slate-400 text-xs font-medium">No history yet.</p>
                  ) : (
                    <ul className="space-y-3">
                      {detail.history.map((h) => (
                        <li key={h.id} className="flex gap-3">
                          <CheckCircle className="w-4 h-4 text-blue-900 flex-shrink-0 mt-0.5" />
                          <div>
                            <p className="text-sm font-black text-slate-800">
                              {statusLabels[h.to_status] ?? h.to_status}
                            </p>
                            <p className="text-xs text-slate-500 font-medium">
                              {h.by} • {new Date(h.changed_at).toLocaleString()}
                            </p>
                            {h.note && <p className="text-xs text-slate-600 font-medium mt-0.5">{h.note}</p>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}