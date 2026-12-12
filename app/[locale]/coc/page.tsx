"use client";
import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  LogOut, RefreshCw, MapPin, Phone, MessageCircle, X, Loader,
  ExternalLink, User, Check,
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
};

type Assignment = {
  id: string;
  report_id: string;
  organisation_id: string;
  status: string;
  invited_at: string;
  expires_at: string | null;
  responded_at: string | null;
  reason: string | null;
  organisation: { name: string } | null;
};

type Org = { id: string; name: string; category: string; coverage_area: string | null; phone: string };

type HistoryItem = {
  id: number;
  to_status: string;
  changed_by: string | null;
  note: string | null;
  changed_at: string;
  by: string;
};

type Detail = { photos: string[]; history: HistoryItem[] };

type State = {
  kind: 'needs' | 'awaiting' | 'declined' | 'active' | 'resolved';
  label: string;
  done: number;
  current: number | null;
  failedAt: number | null;
  open: Assignment | null;
  last: Assignment | null;
};

const STAFF_ROLES = ['coordinator', 'admin'];
const OVERDUE_HOURS = 48;
const STEPS = ['Review', 'Invite', 'Accept', 'Respond'];

const typeLabels: Record<string, string> = {
  road: 'Road', building: 'Building', bridge: 'Bridge',
  water: 'Water', power: 'Power', other: 'Other',
};
const damageStyles: Record<string, string> = {
  minimal: 'bg-green-600 text-white',
  medium: 'bg-yellow-300 text-yellow-950',
  destroyed: 'bg-orange-700 text-white',
};
const damageLabels: Record<string, string> = { minimal: 'Minimal', medium: 'Medium', destroyed: 'Destroyed' };
const statusLabels: Record<string, string> = {
  submitted: 'Submitted', under_review: 'Under review', assigned: 'Assigned',
  accepted: 'Accepted', responded: 'Responded', resolved: 'Resolved',
};

// Which kind of organisation usually handles which kind of damage. Staff can change it every time.
const categoryLabels: Record<string, string> = {
  fire: 'Fire and rescue',
  power: 'Power / Utilities',
  water: 'Water / Sanitation',
  health: 'Health',
  search_and_rescue: 'Search and rescue',
  shelter: 'Shelter',
  security: 'Security',
  disaster_management: 'Disaster risk',
  other: 'Other',
};
const defaultCategory: Record<string, string> = {
  road: 'disaster_management', building: 'disaster_management', bridge: 'disaster_management',
  water: 'water', power: 'power', other: 'other',
};

// What staff can do by hand, by current status
const nextActions: Record<string, { status: string; label: string }[]> = {
  submitted: [{ status: 'under_review', label: 'Start review' }],
  under_review: [{ status: 'responded', label: 'Mark responded' }, { status: 'resolved', label: 'Mark resolved' }],
  assigned: [{ status: 'resolved', label: 'Mark resolved' }],
  accepted: [{ status: 'responded', label: 'Mark responded' }, { status: 'resolved', label: 'Mark resolved' }],
  responded: [{ status: 'resolved', label: 'Mark resolved' }],
  resolved: [{ status: 'under_review', label: 'Reopen' }],
};

function fmt(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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

function titleOf(r: Report): string {
  const where = r.asset_name || r.location_description || 'Reported location';
  const short = where.length > 38 ? where.slice(0, 36) + '...' : where;
  return `${typeLabels[r.infrastructure_type] ?? 'Report'} — ${short}`;
}

// Works out where a report is in the pipeline
function describe(r: Report, list: Assignment[]): State {
  const mine = list.filter((a) => a.report_id === r.id); // newest first
  const open = mine.find((a) => a.status === 'invited' || a.status === 'accepted') ?? null;
  const last = mine[0] ?? null;
  const base = { failedAt: null, open, last };
  if (r.status === 'resolved') return { ...base, kind: 'resolved', label: 'Resolved', done: 4, current: null };
  if (r.status === 'responded') return { ...base, kind: 'active', label: 'Responding', done: 3, current: 3 };
  if (r.status === 'accepted') return { ...base, kind: 'active', label: 'Accepted', done: 3, current: 3 };
  if (r.status === 'assigned') return { ...base, kind: 'awaiting', label: 'Invited · pending', done: 2, current: 2 };
  const declined = !open && last && (last.status === 'rejected' || last.status === 'expired');
  if (declined && r.status === 'under_review') {
    return { ...base, kind: 'declined', label: 'Declined', done: 2, current: null, failedAt: 2 };
  }
  if (r.status === 'under_review') return { ...base, kind: 'needs', label: 'Under review', done: 1, current: 1 };
  return { ...base, kind: 'needs', label: 'Submitted', done: 0, current: 0 };
}

const KIND_ORDER = { needs: 0, declined: 0, awaiting: 1, active: 2, resolved: 3 };

function Progress({ s }: { s: State }) {
  return (
    <div className="grid grid-cols-4 gap-1">
      {STEPS.map((label, i) => (
        <div key={label}>
          <div
            className={`h-1.5 ${
              s.failedAt === i
                ? 'bg-orange-600'
                : i < s.done
                ? 'bg-blue-900'
                : s.current === i
                ? 'bg-blue-300'
                : 'bg-slate-200'
            }`}
          />
          <p className="mt-1 text-[10px] font-semibold text-slate-500">{label}</p>
        </div>
      ))}
    </div>
  );
}

async function fetchAll() {
  const [r, a, o] = await Promise.all([
    supabase
      .from('reports')
      .select(
        'id, reference_no, reporter_name, reporter_phone, reporter_address, infrastructure_type, damage_level, description, latitude, longitude, location_description, asset_name, status, escalated, submitted_at'
      )
      .order('submitted_at', { ascending: false })
      .limit(200),
    supabase
      .from('assignments')
      .select('id, report_id, organisation_id, status, invited_at, expires_at, responded_at, reason, organisation:organisations(name)')
      .order('invited_at', { ascending: false })
      .limit(500),
    supabase
      .from('organisations')
      .select('id, name, category, coverage_area, phone')
      .eq('status', 'verified')
      .order('name'),
  ]);
  return {
    reports: r.error ? null : ((r.data ?? []) as Report[]),
    assignments: a.error ? [] : ((a.data ?? []) as unknown as Assignment[]),
    orgs: o.error ? [] : ((o.data ?? []) as Org[]),
  };
}

async function fetchDetail(reportId: string): Promise<Detail> {
  const [photoRows, historyRows] = await Promise.all([
    supabase.from('report_photos').select('storage_path').eq('report_id', reportId),
    supabase
      .from('status_history')
      .select('id, to_status, changed_by, note, changed_at')
      .eq('report_id', reportId)
      .order('id', { ascending: false }),
  ]);

  const paths = (photoRows.data ?? []).map((p) => p.storage_path as string);
  let photos: string[] = [];
  if (paths.length) {
    const { data } = await supabase.storage.from('report-photos').createSignedUrls(paths, 3600);
    photos = (data ?? []).map((d) => d.signedUrl).filter(Boolean) as string[];
  }

  const rows = historyRows.data ?? [];
  const ids = Array.from(new Set(rows.map((h) => h.changed_by).filter(Boolean))) as string[];
  const names: Record<string, string> = {};
  if (ids.length) {
    const { data } = await supabase.from('profiles').select('id, full_name').in('id', ids);
    (data ?? []).forEach((p) => { names[p.id] = p.full_name || 'Staff member'; });
  }
  return {
    photos,
    history: rows.map((h) => ({ ...h, by: h.changed_by ? names[h.changed_by] ?? 'Staff member' : 'System' })),
  };
}

export default function OperationsCenter() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [photoCounts, setPhotoCounts] = useState<Record<string, number>>({});
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<Report | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [category, setCategory] = useState('other');
  const [note, setNote] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const thumbsRequested = useRef<Set<string>>(new Set());

  // Small photo for each card (private photos, so short-lived links)
  const loadThumbs = useCallback(async (list: Report[]) => {
    const missing = list.filter((r) => !thumbsRequested.current.has(r.id)).slice(0, 100).map((r) => r.id);
    if (!missing.length) return;
    missing.forEach((id) => thumbsRequested.current.add(id));

    const { data: rows } = await supabase
      .from('report_photos')
      .select('report_id, storage_path')
      .in('report_id', missing);
    if (!rows?.length) return;

    const counts: Record<string, number> = {};
    const first: Record<string, string> = {};
    rows.forEach((row) => {
      counts[row.report_id] = (counts[row.report_id] ?? 0) + 1;
      if (!first[row.report_id]) first[row.report_id] = row.storage_path;
    });
    const { data: signed } = await supabase.storage
      .from('report-photos')
      .createSignedUrls(Object.values(first), 6 * 3600);

    const urlByPath: Record<string, string> = {};
    (signed ?? []).forEach((s) => { if (s.path && s.signedUrl) urlByPath[s.path] = s.signedUrl; });
    const urls: Record<string, string> = {};
    Object.entries(first).forEach(([reportId, path]) => {
      if (urlByPath[path]) urls[reportId] = urlByPath[path];
    });
    setPhotoCounts((prev) => ({ ...prev, ...counts }));
    setThumbs((prev) => ({ ...prev, ...urls }));
  }, []);

  const applyAll = useCallback((res: Awaited<ReturnType<typeof fetchAll>>) => {
    if (!res.reports) {
      setLoadError('Could not load reports. Please try again.');
      return;
    }
    setLoadError('');
    setReports(res.reports);
    setAssignments(res.assignments);
    setOrgs(res.orgs);
    setSelected((prev) => (prev ? res.reports?.find((r) => r.id === prev.id) ?? prev : prev));
    loadThumbs(res.reports);
  }, [loadThumbs]);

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
      const res = await fetchAll();
      if (!cancelled) {
        applyAll(res);
        setStaffName(profile.full_name || session.user.email || 'Staff');
        setIsAdmin(profile.role === 'admin');
        setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [router, applyAll]);

  // Refresh every 15 seconds
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => { fetchAll().then(applyAll); }, 15000);
    return () => clearInterval(id);
  }, [ready, applyAll]);

  async function refresh() {
    setRefreshing(true);
    applyAll(await fetchAll());
    setRefreshing(false);
  }

  async function openReport(report: Report) {
    setSelected(report);
    setDetail(null);
    setNote('');
    setActionError('');
    setCategory(defaultCategory[report.infrastructure_type] ?? 'other');
    setDetail(await fetchDetail(report.id));
  }

  function closeReport() {
    setSelected(null);
    setDetail(null);
  }

  async function callApi(path: string, payload: Record<string, unknown>) {
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, error: json.error ?? `Something went wrong (error ${res.status}).` };
  }

  async function run(path: string, payload: Record<string, unknown>) {
    if (!selected) return;
    setActing(true);
    setActionError('');
    const result = await callApi(path, payload);
    if (!result.ok) {
      setActionError(result.error);
      setActing(false);
      return;
    }
    setNote('');
    applyAll(await fetchAll());
    setDetail(await fetchDetail(selected.id));
    setActing(false);
  }

  const changeStatus = (status: string) =>
    run(`/api/coc/reports/${selected?.id}/status`, { status, note });
  const invite = (organisation_id: string) =>
    run(`/api/coc/reports/${selected?.id}/assign`, { organisation_id });
  const cancelInvite = () => run(`/api/coc/reports/${selected?.id}/assign`, { cancel: true });

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace('/coc-login');
  }

  if (!ready) return <main className="min-h-screen bg-blue-950" />;

  // ---- Numbers for the pipeline strip and filters
  const rows = reports.map((r) => ({ r, s: describe(r, assignments) }));
  const count = (fn: (s: State, r: Report) => boolean) => rows.filter(({ r, s }) => fn(s, r)).length;
  const pipeline = [
    { n: '01', label: 'Submitted', value: count((_, r) => r.status === 'submitted'), note: 'Needs staff action', hot: true },
    { n: '02', label: 'Under review', value: count((_, r) => r.status === 'under_review'), note: 'Needs staff action', hot: true },
    { n: '03', label: 'Assigned', value: count((_, r) => r.status === 'assigned'), note: 'Awaiting organisation', hot: false },
    { n: '04', label: 'Responded', value: count((_, r) => r.status === 'accepted' || r.status === 'responded'), note: 'Responders on site', hot: false },
    { n: '05', label: 'Resolved', value: count((_, r) => r.status === 'resolved'), note: 'Closed', hot: false },
  ];
  const filters = [
    { id: 'all', label: 'All', n: reports.length },
    { id: 'needs', label: 'Needs action', n: count((s) => s.kind === 'needs' || s.kind === 'declined') },
    { id: 'awaiting', label: 'Awaiting', n: count((s) => s.kind === 'awaiting') },
    { id: 'declined', label: 'Declined', n: count((s) => s.kind === 'declined') },
    { id: 'resolved', label: 'Resolved', n: count((s) => s.kind === 'resolved') },
  ];
  const awaitingCount = filters.find((f) => f.id === 'awaiting')?.n ?? 0;

  const visible = rows
    .filter(({ s }) => {
      if (filter === 'needs') return s.kind === 'needs' || s.kind === 'declined';
      if (filter === 'awaiting') return s.kind === 'awaiting';
      if (filter === 'declined') return s.kind === 'declined';
      if (filter === 'resolved') return s.kind === 'resolved';
      return true;
    })
    .sort((a, b) => KIND_ORDER[a.s.kind] - KIND_ORDER[b.s.kind]);

  // ---- The open report's panel
  const sel = selected ? describe(selected, assignments) : null;
  const currentStep = !sel ? 1 : sel.kind === 'resolved' ? 6
    : sel.kind === 'active' ? 5
    : sel.kind === 'awaiting' ? 4
    : selected?.status === 'submitted' ? 1 : 3;
  const matchingOrgs = orgs.filter((o) => o.category === category);
  const hasCoords = selected && selected.latitude !== null && selected.longitude !== null;

  const stepBox = (n: number) =>
    n < currentStep
      ? 'bg-blue-900 text-white'
      : n === currentStep
      ? 'bg-orange-700 text-white'
      : 'border-2 border-slate-300 text-slate-500';

  const primaryBtn = 'px-4 py-3 bg-orange-700 hover:bg-orange-800 text-white font-black uppercase text-xs tracking-wide disabled:opacity-60 transition-colors flex items-center gap-2';
  const outlineBtn = 'px-4 py-3 border-2 border-blue-900 text-blue-900 hover:bg-blue-50 font-black uppercase text-xs tracking-wide disabled:opacity-60 transition-colors flex items-center gap-2';

  return (
    <main className="min-h-screen bg-slate-50 font-sans text-slate-900">

      {/* Top bar */}
      <header className="bg-blue-900 sticky top-0 z-40 shadow-lg">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-white font-black text-lg uppercase tracking-tight leading-none">
              Operations <span className="text-orange-400">Center</span>
            </h1>
            <p className="text-blue-300 text-[10px] font-bold tracking-widest mt-1 uppercase">Crisis Link</p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <>
                <Link href="/community"
                  className="px-3 py-2 bg-white/10 hover:bg-white/20 text-white font-black uppercase text-[10px]">
                  Community
                </Link>
                <Link href="/coc/organisations"
                  className="px-3 py-2 bg-orange-700 hover:bg-orange-800 text-white font-black uppercase text-[10px]">
                  Organisations
                </Link>
              </>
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

      <div className="max-w-6xl mx-auto p-4 space-y-6">

        {/* Response pipeline */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-blue-900 font-black text-2xl tracking-tight">Response pipeline</h2>
            <button
              onClick={() => setFilter(filter === 'awaiting' ? 'all' : 'awaiting')}
              className="px-4 py-2.5 bg-orange-700 hover:bg-orange-800 text-white font-black uppercase text-[11px] tracking-wide"
            >
              {awaitingCount} invitation{awaitingCount === 1 ? '' : 's'}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 bg-white border border-slate-200 divide-x divide-y sm:divide-y-0 divide-slate-200">
            {pipeline.map((p) => (
              <div key={p.n} className={`p-4 ${p.hot ? 'bg-orange-50' : ''}`}>
                <p className="text-[10px] font-black uppercase tracking-wider text-blue-900">
                  {p.n} {p.label}
                </p>
                <p className="text-4xl font-black text-slate-900 leading-tight my-1">{p.value}</p>
                <p className="text-[11px] font-medium text-slate-500">{p.note}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Incoming reports */}
        <section className="space-y-3">
          <h3 className="text-blue-900 font-black text-xl tracking-tight">Incoming reports</h3>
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

          <div className="grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-5 items-start">

            {/* Cards */}
            <div className="grid sm:grid-cols-2 gap-4">
              {visible.length === 0 && (
                <div className="sm:col-span-2 bg-white border border-slate-200 p-8 text-center">
                  <p className="text-slate-500 text-sm font-medium">No reports in this view.</p>
                </div>
              )}
              {visible.map(({ r, s }) => {
                const cta =
                  s.kind === 'declined' ? { label: 'Reassign', primary: true }
                  : s.kind === 'needs' ? { label: r.status === 'submitted' ? 'Review report' : 'Assign responder', primary: true }
                  : s.kind === 'awaiting' ? { label: 'View invitation', primary: false }
                  : { label: 'View report', primary: false };
                return (
                  <div
                    key={r.id}
                    className={`bg-white border-2 flex flex-col ${selected?.id === r.id ? 'border-blue-900' : 'border-slate-200'}`}
                  >
                    <button onClick={() => openReport(r)} className="block w-full text-left" aria-label={`Open ${r.reference_no}`}>
                      <div className="h-32 bg-slate-200 flex items-center justify-center overflow-hidden">
                        {thumbs[r.id] ? (
                          <img src={thumbs[r.id]} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                            Photos · {photoCounts[r.id] ?? 0}
                          </span>
                        )}
                      </div>
                    </button>
                    <div className="p-4 space-y-2.5 flex flex-col flex-grow">
                      <button onClick={() => openReport(r)} className="text-left text-blue-900 font-black underline underline-offset-2 leading-snug">
                        {titleOf(r)}
                      </button>
                      <p className="text-xs text-slate-700">
                        <span className="font-black">{r.reference_no}</span>
                        <span className="text-slate-500"> · {r.reporter_name}</span>
                      </p>
                      <p className="text-xs text-slate-600">Reported {fmt(r.submitted_at)}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-2 py-0.5 text-[10px] font-black uppercase ${damageStyles[r.damage_level] ?? 'bg-slate-200'}`}>
                          {damageLabels[r.damage_level] ?? r.damage_level}
                        </span>
                        <span className={`px-2 py-0.5 text-[10px] font-black uppercase ${
                          s.kind === 'declined' ? 'border border-orange-700 text-orange-700' : 'bg-slate-200 text-slate-700'
                        }`}>
                          {s.label}
                        </span>
                        {isOverdue(r) && (
                          <span className="px-2 py-0.5 text-[10px] font-black uppercase text-red-700 border border-red-300">Overdue</span>
                        )}
                      </div>
                      <Progress s={s} />
                      <div className="pt-1 mt-auto">
                        <button
                          onClick={() => openReport(r)}
                          className={`w-full py-3 text-[11px] font-black uppercase tracking-wide transition-colors ${
                            cta.primary
                              ? 'bg-orange-700 hover:bg-orange-800 text-white'
                              : 'border-2 border-blue-900 text-blue-900 hover:bg-blue-50'
                          }`}
                        >
                          {cta.label}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Assign responder panel (full screen on phones, side panel on large screens) */}
            {selected && sel && (
              <aside className="fixed inset-0 z-50 bg-white overflow-y-auto lg:static lg:z-auto lg:border lg:border-slate-200 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)]">
                <div className="p-5 space-y-5">

                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-orange-700">Assign responder</p>
                      <h4 className="text-xl font-black text-slate-900 leading-tight mt-0.5">{titleOf(selected)}</h4>
                      <p className="text-xs text-slate-600 mt-1">
                        {selected.reference_no} · Category: {categoryLabels[category]}
                      </p>
                    </div>
                    <button onClick={closeReport} aria-label="Close" className="p-2 -mr-2">
                      <X className="w-5 h-5 text-slate-500" />
                    </button>
                  </div>

                  <ol className="space-y-5">

                    {/* 1 */}
                    <li className="flex gap-3">
                      <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center text-xs font-black ${stepBox(1)}`}>
                        {currentStep > 1 ? <Check className="w-4 h-4" /> : 1}
                      </span>
                      <div className="flex-1 space-y-3">
                        <div>
                          <p className="font-black text-slate-900 text-sm">Review the report</p>
                          <p className="text-xs text-slate-600">Check photos, location and damage level.</p>
                        </div>

                        {!detail ? (
                          <div className="flex items-center gap-2 text-slate-400 text-xs font-bold">
                            <Loader className="w-4 h-4 animate-spin" /> Loading...
                          </div>
                        ) : detail.photos.length > 0 ? (
                          <div className="grid grid-cols-2 gap-2">
                            {detail.photos.map((src, i) => (
                              <a key={i} href={src} target="_blank" rel="noopener noreferrer"
                                className="block aspect-[4/3] overflow-hidden border border-slate-200 bg-slate-100">
                                <img src={src} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="text-slate-400 text-xs">No photos found.</p>
                        )}

                        <div className="bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-sm">
                          <p className="font-black text-slate-900">{selected.reporter_name}</p>
                          <p className="text-slate-600 text-xs">{selected.reporter_address}</p>
                          <p className="font-mono text-xs text-slate-900">{selected.reporter_phone}</p>
                          <div className="flex gap-2 pt-1">
                            <a href={`tel:${selected.reporter_phone}`}
                              className="flex-1 py-2 bg-blue-900 hover:bg-blue-800 text-white font-black uppercase text-[11px] flex items-center justify-center gap-1.5">
                              <Phone className="w-3.5 h-3.5" /> Call
                            </a>
                            <a href={whatsappLink(selected.reporter_phone)} target="_blank" rel="noopener noreferrer"
                              className="flex-1 py-2 bg-green-600 hover:bg-green-700 text-white font-black uppercase text-[11px] flex items-center justify-center gap-1.5">
                              <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                            </a>
                          </div>
                        </div>

                        <div className="text-xs text-slate-700 space-y-1.5">
                          <p className="font-bold">
                            {typeLabels[selected.infrastructure_type]} · {damageLabels[selected.damage_level]} damage
                          </p>
                          {selected.description && <p className="text-slate-600 leading-relaxed">{selected.description}</p>}
                          {selected.location_description && (
                            <p className="flex gap-1.5 text-slate-600"><MapPin className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />{selected.location_description}</p>
                          )}
                          {hasCoords && (
                            <a href={`https://www.google.com/maps?q=${selected.latitude},${selected.longitude}`}
                              target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-700 hover:underline font-black uppercase text-[11px]">
                              <ExternalLink className="w-3 h-3" /> Open on map
                            </a>
                          )}
                        </div>

                        {selected.status === 'submitted' && (
                          <button onClick={() => changeStatus('under_review')} disabled={acting} className={primaryBtn}>
                            {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} Start review
                          </button>
                        )}
                      </div>
                    </li>

                    {/* 2 */}
                    <li className="flex gap-3">
                      <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center text-xs font-black ${stepBox(2)}`}>
                        {currentStep > 2 ? <Check className="w-4 h-4" /> : 2}
                      </span>
                      <div className="flex-1 space-y-2">
                        <div>
                          <p className="font-black text-slate-900 text-sm">Set the category</p>
                          <p className="text-xs text-slate-600">
                            {categoryLabels[category]} decides which organisations are listed.
                          </p>
                        </div>
                        <select
                          value={category}
                          onChange={(e) => setCategory(e.target.value)}
                          className="w-full p-2.5 bg-white border-2 border-slate-200 focus:border-blue-900 text-sm font-semibold outline-none"
                        >
                          {Object.entries(categoryLabels).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </div>
                    </li>

                    {/* 3 */}
                    <li className="flex gap-3">
                      <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center text-xs font-black ${stepBox(3)}`}>
                        {currentStep > 3 ? <Check className="w-4 h-4" /> : 3}
                      </span>
                      <div className="flex-1 space-y-2">
                        <div>
                          <p className="font-black text-slate-900 text-sm">Invite an organisation</p>
                          <p className="text-xs text-slate-600">
                            Staff choose every time. Only verified organisations are listed.
                          </p>
                        </div>

                        {sel.open?.status === 'accepted' ? (
                          <p className="text-xs font-bold text-green-700 bg-green-50 border border-green-200 p-3">
                            Accepted by {sel.open.organisation?.name ?? 'an organisation'}.
                          </p>
                        ) : (
                          <>
                            {matchingOrgs.length === 0 && (
                              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 p-3">
                                No verified organisations in this category yet.
                                {isAdmin ? ' Approve one under Organisations.' : ''}
                              </p>
                            )}
                            {matchingOrgs.map((o) => {
                              const invited = sel.open?.status === 'invited' && sel.open.organisation_id === o.id;
                              return (
                                <div key={o.id} className="flex items-center justify-between gap-3 border border-slate-200 p-3">
                                  <div className="min-w-0">
                                    <p className="font-black text-sm text-slate-900 truncate">{o.name}</p>
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {categoryLabels[o.category]} · Verified{o.coverage_area ? ` · Covers ${o.coverage_area}` : ''}
                                    </p>
                                  </div>
                                  {invited ? (
                                    <span className="text-[10px] font-black uppercase text-blue-900">Invited</span>
                                  ) : (
                                    <button
                                      onClick={() => invite(o.id)}
                                      disabled={acting}
                                      className="px-4 py-2 border-2 border-blue-900 text-blue-900 hover:bg-blue-50 font-black uppercase text-[11px] disabled:opacity-60"
                                    >
                                      Invite
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </>
                        )}
                      </div>
                    </li>

                    {/* 4 */}
                    <li className="flex gap-3">
                      <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center text-xs font-black ${stepBox(4)}`}>
                        {currentStep > 4 ? <Check className="w-4 h-4" /> : 4}
                      </span>
                      <div className="flex-1 space-y-2">
                        <div>
                          <p className="font-black text-slate-900 text-sm">Organisation accepts or rejects</p>
                          <p className="text-xs text-slate-600">
                            A reject, or no reply in the set time, sends the report back here to reassign.
                          </p>
                        </div>
                        {sel.open?.status === 'invited' && (
                          <div className="bg-blue-50 border border-blue-200 p-3 space-y-2">
                            <p className="text-xs font-bold text-blue-900">
                              Waiting for {sel.open.organisation?.name ?? 'the organisation'}
                              {sel.open.expires_at ? ` · replies due by ${fmt(sel.open.expires_at)}` : ''}
                            </p>
                            <button onClick={cancelInvite} disabled={acting} className={outlineBtn}>
                              Cancel invitation
                            </button>
                          </div>
                        )}
                        {sel.kind === 'declined' && sel.last && (
                          <p className="text-xs font-bold text-orange-800 bg-orange-50 border border-orange-200 p-3">
                            {sel.last.status === 'expired' ? 'No reply from' : 'Declined by'}{' '}
                            {sel.last.organisation?.name ?? 'the organisation'}
                            {sel.last.reason ? `: ${sel.last.reason}` : '.'} Choose another organisation above.
                          </p>
                        )}
                      </div>
                    </li>

                    {/* 5 */}
                    <li className="flex gap-3">
                      <span className={`w-7 h-7 flex-shrink-0 flex items-center justify-center text-xs font-black ${stepBox(5)}`}>
                        {currentStep > 5 ? <Check className="w-4 h-4" /> : 5}
                      </span>
                      <div className="flex-1 space-y-3">
                        <div>
                          <p className="font-black text-slate-900 text-sm">Track to resolved</p>
                          <p className="text-xs text-slate-600">The reporter is alerted at each status change.</p>
                        </div>
                        <textarea
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          rows={2}
                          maxLength={500}
                          placeholder="Add a note (optional)"
                          className="w-full p-2.5 bg-slate-50 border-2 border-slate-200 focus:border-blue-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300"
                        />
                        <div className="flex flex-wrap gap-2">
                          {(nextActions[selected.status] ?? []).map((a) => (
                            <button key={a.status} onClick={() => changeStatus(a.status)} disabled={acting} className={outlineBtn}>
                              {acting && <Loader className="w-3.5 h-3.5 animate-spin" />} {a.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </li>
                  </ol>

                  {actionError && <p role="alert" className="text-red-600 text-xs font-bold">{actionError}</p>}

                  {/* History */}
                  <div className="space-y-2 border-t border-slate-200 pt-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">History</p>
                    {!detail ? null : detail.history.length === 0 ? (
                      <p className="text-slate-400 text-xs">No history yet.</p>
                    ) : (
                      <ul className="space-y-3">
                        {detail.history.map((h) => (
                          <li key={h.id} className="flex gap-2.5">
                            <Check className="w-4 h-4 text-blue-900 flex-shrink-0 mt-0.5" />
                            <div>
                              <p className="text-sm font-black text-slate-800">{statusLabels[h.to_status] ?? h.to_status}</p>
                              <p className="text-xs text-slate-500">{h.by} · {fmt(h.changed_at)}</p>
                              {h.note && <p className="text-xs text-slate-600 mt-0.5">{h.note}</p>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </aside>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}