"use client";
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Phone, Mail, MapPin, Loader, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

type Org = {
  id: string;
  name: string;
  type: string;
  category: string;
  coverage_area: string | null;
  contact_person: string | null;
  contact_email: string;
  phone: string;
  location: string | null;
  head_office_address: string | null;
  status: string;
  status_note: string | null;
  verified_at: string | null;
  created_at: string;
};

const categoryLabels: Record<string, string> = {
  fire: 'Fire and rescue',
  power: 'Power (electricity)',
  water: 'Water and sanitation',
  health: 'Health services',
  search_and_rescue: 'Search and rescue',
  shelter: 'Shelter',
  security: 'Security',
  disaster_management: 'Disaster risk management',
  other: 'Other',
};

const statusColors: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800',
  verified: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-800',
  suspended: 'bg-slate-200 text-slate-700',
};

const FILTERS = ['pending', 'verified', 'suspended', 'rejected', 'all'];

// What the admin can do next, by current status
const actions: Record<string, { status: string; label: string; primary?: boolean }[]> = {
  pending: [
    { status: 'verified', label: 'Approve', primary: true },
    { status: 'rejected', label: 'Reject' },
  ],
  verified: [{ status: 'suspended', label: 'Suspend' }],
  suspended: [{ status: 'verified', label: 'Reinstate', primary: true }],
  rejected: [{ status: 'verified', label: 'Approve anyway' }],
};

async function fetchOrgs() {
  return supabase
    .from('organisations')
    .select(
      'id, name, type, category, coverage_area, contact_person, contact_email, phone, location, head_office_address, status, status_note, verified_at, created_at'
    )
    .order('created_at', { ascending: false });
}

export default function AdminOrganisations() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [filter, setFilter] = useState('pending');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const apply = useCallback((res: Awaited<ReturnType<typeof fetchOrgs>>) => {
    if (res.error) {
      setError('Could not load organisations. Please try again.');
      return;
    }
    setError('');
    setOrgs((res.data ?? []) as Org[]);
  }, []);

  // Admins only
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
        .select('role')
        .eq('id', session.user.id)
        .single();
      if (profile?.role !== 'admin') {
        router.replace('/coc');
        return;
      }
      const res = await fetchOrgs();
      if (!cancelled) {
        apply(res);
        setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [router, apply]);

  async function change(org: Org, status: string) {
    setBusyId(org.id);
    setError('');
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`/api/admin/organisations/${org.id}/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token ?? ''}`,
      },
      body: JSON.stringify({ status, note: notes[org.id] ?? '' }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error ?? `Could not update the organisation (error ${res.status}).`);
      setBusyId(null);
      return;
    }
    setNotes((n) => ({ ...n, [org.id]: '' }));
    apply(await fetchOrgs());
    setBusyId(null);
  }

  if (!ready) return <main className="min-h-screen bg-blue-950" />;

  const count = (s: string) => (s === 'all' ? orgs.length : orgs.filter((o) => o.status === s).length);
  const visible = filter === 'all' ? orgs : orgs.filter((o) => o.status === filter);

  return (
    <main className="min-h-screen bg-slate-50 font-sans text-slate-900">
      <header className="bg-blue-900 sticky top-0 z-40 shadow-lg">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link href="/coc" aria-label="Back to the Operations Center" className="p-1 -ml-1">
            <ArrowLeft className="w-6 h-6 text-blue-200 hover:text-white" />
          </Link>
          <div className="flex-grow">
            <h1 className="text-white font-black text-lg uppercase tracking-tight leading-none">
              Organisations
            </h1>
            <p className="text-blue-300 text-[10px] font-bold tracking-widest mt-1 uppercase">
              Admin only
            </p>
          </div>
          <button onClick={async () => apply(await fetchOrgs())} aria-label="Refresh" className="p-2">
            <RefreshCw className="w-5 h-5 text-blue-300 hover:text-white" />
          </button>
        </div>
      </header>

      <div className="max-w-4xl mx-auto p-4 space-y-4">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-2 rounded-full text-xs font-black uppercase whitespace-nowrap border-2 transition-all ${
                filter === f
                  ? 'bg-blue-900 border-blue-900 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
              }`}
            >
              {f === 'all' ? 'All' : f} ({count(f)})
            </button>
          ))}
        </div>

        {error && <p role="alert" className="text-red-600 text-xs font-bold text-center">{error}</p>}

        {visible.length === 0 && (
          <div className="bg-white rounded-2xl p-8 border border-slate-100 shadow-sm text-center">
            <p className="text-slate-500 text-sm font-medium">No organisations in this view.</p>
          </div>
        )}

        {visible.map((org) => (
          <div key={org.id} className="bg-white rounded-2xl p-5 border border-slate-100 shadow-sm space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-blue-900 font-black text-lg">{org.name}</p>
                <p className="text-slate-500 text-xs font-bold uppercase mt-0.5">
                  {org.type === 'regulator' ? 'Regulator' : 'Response organisation'} •{' '}
                  {categoryLabels[org.category] ?? org.category}
                </p>
              </div>
              <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${statusColors[org.status] ?? ''}`}>
                {org.status}
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Contact</p>
                <p className="font-bold text-slate-800">{org.contact_person}</p>
                <a href={`tel:${org.phone}`} className="flex items-center gap-2 text-blue-700 hover:underline font-semibold">
                  <Phone className="w-4 h-4" /> {org.phone}
                </a>
                <a href={`mailto:${org.contact_email}`} className="flex items-center gap-2 text-blue-700 hover:underline font-semibold break-all">
                  <Mail className="w-4 h-4 flex-shrink-0" /> {org.contact_email}
                </a>
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Coverage and location</p>
                <p className="font-semibold text-slate-700">Covers: {org.coverage_area}</p>
                {org.location && (
                  <p className="flex items-center gap-2 text-slate-600 font-medium">
                    <MapPin className="w-4 h-4 text-slate-400" /> {org.location}
                  </p>
                )}
                {org.head_office_address && (
                  <p className="text-slate-600 font-medium">Head office: {org.head_office_address}</p>
                )}
              </div>
            </div>

            <p className="text-[10px] text-slate-400 font-bold uppercase">
              Registered {new Date(org.created_at).toLocaleString()}
              {org.verified_at ? ` • Approved ${new Date(org.verified_at).toLocaleString()}` : ''}
            </p>
            {org.status_note && (
              <p className="text-xs text-slate-600 font-medium bg-slate-50 rounded-xl p-3">
                Note: {org.status_note}
              </p>
            )}

            <div className="space-y-3 border-t border-slate-100 pt-4">
              <textarea
                value={notes[org.id] ?? ''}
                onChange={(e) => setNotes((n) => ({ ...n, [org.id]: e.target.value }))}
                rows={2}
                maxLength={500}
                placeholder="Add a note (optional), for example how you checked this organisation"
                className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300"
              />
              <div className="flex flex-wrap gap-2">
                {(actions[org.status] ?? []).map((a) => (
                  <button
                    key={a.status}
                    onClick={() => change(org, a.status)}
                    disabled={busyId === org.id}
                    className={`px-4 py-3 rounded-xl font-black uppercase text-xs transition-all active:scale-95 disabled:opacity-60 flex items-center gap-2 ${
                      a.primary
                        ? 'bg-orange-600 hover:bg-orange-700 text-white'
                        : 'bg-white border-2 border-slate-200 hover:border-slate-300 text-slate-700'
                    }`}
                  >
                    {busyId === org.id && <Loader className="w-3.5 h-3.5 animate-spin" />}
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}