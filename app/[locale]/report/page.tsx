"use client";
import React, { useState, useRef, useEffect, useCallback, useSyncExternalStore } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';
import { supabase } from '@/lib/supabaseClient';
import type { InfraType } from '@/lib/overpass';
import { compressImage } from '@/lib/imageutils';
import { queueReport, listQueued, removeQueued } from '@/lib/offlineQueue';
import {
  MapPin, Droplets, Camera, Upload, CheckCircle, Send, Grid3x3,
  Loader, X, Plus, Info, WifiOff, Road, Building2, Waves, Zap,
  MoreHorizontal, ArrowLeft, User, FileText, Star, MessageSquare,
} from 'lucide-react';

const InfrastructureMap = dynamic(
  () => import('@/components/report/infrastructureMap'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-64 bg-slate-100 rounded-2xl flex items-center justify-center border-2 border-dashed border-slate-200">
        <div className="flex items-center gap-2">
          <Loader className="w-4 h-4 text-slate-400 animate-spin" />
          <p className="text-slate-400 text-sm font-bold uppercase tracking-wide">Loading map...</p>
        </div>
      </div>
    ),
  }
);

// ── Data ───────────────────────────────────────────────────────────────────
const infraTypes = [
  { value: 'road',     label: 'Road network',         mapType: 'Road',     icon: <Road className="w-6 h-6" /> },
  { value: 'building', label: 'Structure / building', mapType: 'Building', icon: <Building2 className="w-6 h-6" /> },
  { value: 'bridge',   label: 'Bridge / crossing',    mapType: 'Bridge',   icon: <Waves className="w-6 h-6" /> },
  { value: 'water',    label: 'Water supply / pipe',  mapType: 'Water',    icon: <Droplets className="w-6 h-6" /> },
  { value: 'power',    label: 'Power grid / lines',   mapType: 'Power',    icon: <Zap className="w-6 h-6" /> },
  { value: 'other',    label: 'Other',                mapType: 'Other',    icon: <MoreHorizontal className="w-6 h-6" /> },
];

const damageOptions = [
  { value: 'minimal',   label: 'Minimal',   desc: 'Minor damage, still functional',  dot: 'bg-green-500',  border: 'border-green-400',  badge: 'bg-green-100 text-green-800' },
  { value: 'medium',    label: 'Medium',    desc: 'Significant damage, limited use', dot: 'bg-yellow-400', border: 'border-yellow-400', badge: 'bg-yellow-100 text-yellow-800' },
  { value: 'destroyed', label: 'Destroyed', desc: 'Total loss, not functional',      dot: 'bg-red-600',    border: 'border-red-400',    badge: 'bg-red-100 text-red-800' },
];

const MAX_PHOTOS = 4;
const MAX_TOTAL_PHOTO_BYTES = 3.8 * 1024 * 1024;
const inputClass =
  'w-full p-4 bg-slate-50 border-2 border-slate-200 rounded-2xl focus:border-blue-900 text-slate-900 font-semibold outline-none placeholder:text-slate-300 transition-all';

type Photo = { file: File; url: string };

type Success = {
  ref: string;
  infraLabel: string;
  assetName: string;
  coords: string;
  damageValue: string;
  photos: string[];
  phone: string;
};

type SendResult =
  | { ok: true; ref: string }
  | { ok: false; message: string; retry: boolean };

// ── Helpers ────────────────────────────────────────────────────────────────
function subscribeOnline(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

// Sends one report to our own server, which checks it and saves it
async function sendReport(
  fields: Record<string, string>,
  photos: File[],
  token: string
): Promise<SendResult> {
  const body = new FormData();
  Object.entries(fields).forEach(([key, value]) => body.append(key, value));
  if (token) body.append('turnstile_token', token);
  photos.forEach((file, i) => body.append('photos', file, `photo-${i + 1}.jpg`));

  const headers: Record<string, string> = {};
  const { data: { session } } = await supabase.auth.getSession();
  if (session) headers.Authorization = `Bearer ${session.access_token}`;

  try {
    const res = await fetch('/api/reports', { method: 'POST', headers, body });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.reference_no) return { ok: true, ref: json.reference_no };
    return {
      ok: false,
      message: json.error ?? `Could not send your report (error ${res.status}).`,
      retry: res.status >= 500,
    };
  } catch {
    return { ok: false, message: 'Could not reach the server.', retry: true };
  }
}

// ── Success modal ──────────────────────────────────────────────────────────
function SuccessModal({ data, signedIn, onAnother, onHome }: {
  data: Success;
  signedIn: boolean;
  onAnother: () => void;
  onHome: () => void;
}) {
  const damage = damageOptions.find((d) => d.value === data.damageValue);

  const steps = [
    { label: 'Submitted',    sub: 'Just now, report received',        done: true,  active: false },
    { label: 'Under review', sub: 'A responder is being assigned',    done: false, active: true },
    { label: 'Responded',    sub: 'Action taken on the ground',       done: false, active: false },
    { label: 'Resolved',     sub: 'Issue has been fully addressed',   done: false, active: false },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70">
      <div
        className="w-full max-w-2xl bg-white rounded-t-3xl overflow-hidden"
        style={{ animation: 'slideUp 0.35s cubic-bezier(0.32,0.72,0,1)' }}
      >
        <div className="bg-blue-900 px-6 pt-8 pb-7 text-center">
          <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-8 h-8 text-white" />
          </div>
          <h2 className="text-white font-black text-2xl uppercase tracking-tight mb-2">Report submitted</h2>
          <p className="text-blue-200 text-sm font-medium">Your incident report has been received</p>
        </div>

        <div className="px-6 pt-6 pb-2 overflow-y-auto max-h-[60vh]">
          <div className="border-2 border-slate-200 rounded-2xl p-5 mb-5">
            <p className="text-blue-900 font-black text-2xl text-center tracking-widest mb-1 font-mono">
              {data.ref}
            </p>
            <p className="text-slate-500 text-xs font-bold text-center mb-4 leading-relaxed">
              Save this reference number. {signedIn
                ? 'You can also find this report under My reports.'
                : `Use it with your phone number (${data.phone}) to track your report.`}
            </p>
            <hr className="border-slate-100 mb-3" />

            <div className="space-y-2.5 mb-5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 text-sm font-semibold">Infrastructure</span>
                <span className="text-slate-800 text-sm font-bold">{data.infraLabel}</span>
              </div>
              {data.assetName && (
                <div className="flex items-start justify-between gap-4">
                  <span className="text-slate-500 text-sm font-semibold">Selected place</span>
                  <span className="text-slate-800 text-sm font-bold text-right underline decoration-orange-500 decoration-2">
                    {data.assetName}
                  </span>
                </div>
              )}
              {data.coords && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 text-sm font-semibold">Coordinates</span>
                  <span className="text-slate-800 font-mono text-xs bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                    {data.coords}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-slate-500 text-sm font-semibold">Damage level</span>
                <span className={`text-xs font-black uppercase px-3 py-1 rounded-full ${damage?.badge ?? 'bg-slate-100 text-slate-600'}`}>
                  {damage?.label ?? 'Not set'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 text-sm font-semibold">Status</span>
                <span className="text-xs font-black uppercase px-3 py-1 rounded-full bg-blue-100 text-blue-800">
                  Submitted
                </span>
              </div>
            </div>

            {data.photos.length > 0 && (
              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Photos sent</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {data.photos.map((src, idx) => (
                    <div key={idx} className="relative aspect-[4/3] rounded-xl overflow-hidden shadow-sm border border-slate-200 bg-slate-50">
                      <img src={src} alt="" className="w-full h-full object-cover" />
                      <div className="absolute bottom-1.5 left-1.5 right-1.5 bg-black/60 backdrop-blur-[2px] p-1.5 rounded-lg text-white flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-orange-400 flex-shrink-0" />
                        <div className="min-w-0 flex-1 leading-none">
                          <p className="text-[9px] font-black tracking-tight truncate uppercase">
                            {data.assetName || `${data.infraLabel}`}
                          </p>
                          {data.coords && (
                            <p className="text-[8px] font-mono text-slate-300 tracking-tighter truncate mt-0.5">
                              {data.coords}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <p className="text-slate-400 text-[10px] font-black uppercase tracking-widest mb-3">Report progress</p>
          <div className="relative pl-6 mb-5">
            <div className="absolute left-[7px] top-2 bottom-2 w-0.5 bg-slate-200" />
            {steps.map((step, i) => (
              <div key={i} className="flex items-start gap-4 mb-4 relative">
                <div className={`w-4 h-4 rounded-full flex-shrink-0 -ml-6 mt-0.5 z-10 border-2 ${
                  step.done   ? 'bg-blue-900 border-blue-900' :
                  step.active ? 'bg-white border-blue-900 ring-4 ring-blue-100' :
                                'bg-white border-slate-200'
                }`} />
                <div>
                  <p className={`text-sm font-black uppercase tracking-tight ${step.done || step.active ? 'text-slate-900' : 'text-slate-400'}`}>
                    {step.label}
                  </p>
                  <p className={`text-xs mt-0.5 font-medium ${step.done || step.active ? 'text-slate-500' : 'text-slate-300'}`}>
                    {step.sub}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="bg-slate-50 rounded-2xl p-4 mb-5 flex gap-3 items-start">
            <Info className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" />
            <p className="text-slate-500 text-xs font-medium leading-relaxed">
              If there is no response within <span className="text-blue-900 font-black">48 hours</span>, you
              may resubmit, or your report will be automatically re-escalated.
            </p>
          </div>
        </div>

        <div className="px-6 pb-10 pt-2 space-y-3 bg-white">
          <button
            onClick={onAnother}
            className="w-full py-4 bg-orange-600 hover:bg-orange-700 text-white font-black uppercase text-base rounded-2xl transition-all active:scale-[0.98] flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Submit another report
          </button>
          <button
            onClick={onHome}
            className="w-full py-3.5 border-2 border-slate-200 hover:border-slate-300 text-slate-600 font-black uppercase text-sm rounded-2xl transition-all active:scale-[0.98]"
          >
            {signedIn ? 'Go to my dashboard' : 'Go to home'}
          </button>
        </div>
      </div>
      <style>{`@keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }`}</style>
    </div>
  );
}

// ── Main report page ───────────────────────────────────────────────────────
export default function ReportPage() {
  const router = useRouter();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

  // Reporter details
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');

  // Incident
  const [infra, setInfra] = useState('road');
  const [damage, setDamage] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [photoError, setPhotoError] = useState('');

  // Location
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsPoint, setGpsPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [locationSource, setLocationSource] = useState<'gps' | 'map'>('gps');
  const [addressGuess, setAddressGuess] = useState('');
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [locationDescription, setLocationDescription] = useState('');
  const [assetName, setAssetName] = useState('');
  const [osmId, setOsmId] = useState('');

  // Sending
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [success, setSuccess] = useState<Success | null>(null);

  // Reports saved on this device while offline
  const [queued, setQueued] = useState(0);
  const [syncNotice, setSyncNotice] = useState('');
  const [tick, setTick] = useState(0);
  const flushing = useRef(false);
  const failedAt = useRef(0);

  // Bot check (only for people who are not signed in)
  const [tsToken, setTsToken] = useState('');
  const tsRef = useRef<TurnstileInstance | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const refreshQueued = useCallback(async () => {
    try {
      setQueued((await listQueued()).length);
    } catch {
      /* storage not available */
    }
  }, []);

  // Location from the device
  const requestGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      return;
    }
    setGpsStatus('loading');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setGpsPoint(point);
        setCoords(point);
        setLocationSource('gps');
        setAssetName('');
        setOsmId('');
        setGpsStatus('ok');
      },
      () => setGpsStatus('error'),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }, []);

  useEffect(() => {
    const timer = setTimeout(requestGps, 0);
    return () => clearTimeout(timer);
  }, [requestGps]);

  // Fill in the details of a signed-in reporter
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) {
        setSignedIn(false);
        return;
      }
      setSignedIn(true);
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, phone, address')
        .eq('id', session.user.id)
        .single();
      if (cancelled || !profile) return;
      setName((v) => v || profile.full_name || '');
      setPhone((v) => v || profile.phone || '');
      setAddress((v) => v || profile.address || '');
    })();
    return () => { cancelled = true; };
  }, []);

  // How many reports are waiting on this device
  useEffect(() => {
    listQueued().then((items) => setQueued(items.length)).catch(() => {});
  }, []);

  // Re-check saved reports every 30 seconds
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(id);
  }, []);

  // Send saved reports whenever the device is back online
  useEffect(() => {
    if (!online || queued === 0 || signedIn === null || flushing.current) return;
    if (!signedIn && !tsToken) return;
    if (Date.now() - failedAt.current < 30000) return;

    flushing.current = true;
    (async () => {
      try {
        const [item] = await listQueued();
        if (item) {
          const res = await sendReport(item.fields, item.photos, tsToken);
          if (res.ok) {
            await removeQueued(item.id);
            setSyncNotice(`A saved report was sent. Reference number: ${res.ref}`);
          } else if (res.retry) {
            failedAt.current = Date.now();
          } else {
            await removeQueued(item.id);
            setSyncNotice(`A saved report could not be sent: ${res.message}`);
          }
        }
      } catch {
        failedAt.current = Date.now();
      } finally {
        if (!signedIn) {
          tsRef.current?.reset();
          setTsToken('');
        }
        flushing.current = false;
        await refreshQueued();
      }
    })();
  }, [online, queued, signedIn, tsToken, tick, refreshQueued]);

  // Photos
  async function handlePhotos(files: FileList | null) {
    if (!files) return;
    setPhotoError('');
    const picked = Array.from(files).slice(0, MAX_PHOTOS - photos.length);
    if (picked.length === 0) return;

    setCompressing(true);
    const added: Photo[] = [];
    for (const original of picked) {
      const small = await compressImage(original);
      if (small) added.push({ file: small, url: URL.createObjectURL(small) });
      else setPhotoError('One photo could not be used. Please use a JPG or PNG photo.');
    }
    setPhotos((prev) => [...prev, ...added].slice(0, MAX_PHOTOS));
    setCompressing(false);
  }

  function removePhoto(index: number) {
    setPhotos((prev) => {
      URL.revokeObjectURL(prev[index].url);
      return prev.filter((_, i) => i !== index);
    });
  }

  // Sending
  function validate(): string {
    if (name.trim().length < 2) return 'Please enter your full name.';
    if (!/^\+?[0-9\s-]{7,15}$/.test(phone.trim())) return 'Please enter a valid phone number.';
    if (address.trim().length < 3) return 'Please enter your address.';
    if (!coords && locationDescription.trim().length < 5) {
      return 'Please allow your location, search and tap the map, or describe where the incident is in words.';
    }
    if (photos.length === 0) return 'Please add at least one photo.';
    if (photos.reduce((sum, p) => sum + p.file.size, 0) > MAX_TOTAL_PHOTO_BYTES) {
      return 'The photos are too large to send. Please remove one.';
    }
    if (!damage) return 'Please choose a damage level.';
    if (signedIn === null) return 'Please wait a moment and try again.';
    if (online && !signedIn && !tsToken) return 'Please wait for the bot check to finish.';
    return '';
  }

  async function handleSubmit() {
    const problem = validate();
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError('');
    setSubmitting(true);

    const fields: Record<string, string> = {
      name: name.trim(),
      phone: phone.trim(),
      address: address.trim(),
      infrastructure_type: infra,
      damage_level: damage,
      description: description.trim(),
      location_description: locationDescription.trim() || (addressGuess ? `Near ${addressGuess}` : ''),
      asset_name: assetName,
      osm_id: osmId,
    };
    if (coords) {
      fields.latitude = String(coords.lat);
      fields.longitude = String(coords.lng);
    }
    const files = photos.map((p) => p.file);

    if (online) {
      const res = await sendReport(fields, files, tsToken);
      if (!signedIn) {
        tsRef.current?.reset();
        setTsToken('');
      }
      if (res.ok) {
        setSuccess({
          ref: res.ref,
          infraLabel: infraTypes.find((i) => i.value === infra)?.label ?? infra,
          assetName,
          coords: coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : '',
          damageValue: damage,
          photos: photos.map((p) => p.url),
          phone: phone.trim(),
        });
        setSubmitting(false);
        return;
      }
      if (!res.retry) {
        setFormError(res.message);
        setSubmitting(false);
        return;
      }
    }

    // Offline, or the server could not be reached: keep the report on this device
    try {
      await queueReport({ fields, photos: files });
      await refreshQueued();
      resetForm();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setFormError(
        'The report could not be sent and this device cannot save it. Please try again when you have a connection.'
      );
    }
    setSubmitting(false);
  }

  function resetForm() {
    photos.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
    setCoords(null);
    setLocationSource('gps');
    setAddressGuess('');
    setInfra('road');
    setDamage('');
    setDescription('');
    setLocationDescription('');
    setAssetName('');
    setOsmId('');
    setPhotoError('');
    setFormError('');
    setSuccess(null);
    requestGps();
  }

  const selectedInfra = infraTypes.find((i) => i.value === infra);

  return (
    <>
      <main className="min-h-screen bg-slate-50 flex flex-col items-center">

        {/* Header */}
        <header className="w-full bg-blue-900 p-5 text-white flex items-center gap-4 shadow-lg sticky top-0 z-40">
          <Link href={signedIn ? '/community' : '/'} aria-label="Back" className="p-1 -ml-1">
            <ArrowLeft className="w-6 h-6 text-blue-200 hover:text-white" />
          </Link>
          <div>
            <h1 className="font-black uppercase tracking-tight text-lg">Report an incident</h1>
            <p className="text-blue-200 text-xs font-bold uppercase tracking-widest">Crisis Link</p>
          </div>
        </header>

        {/* Banners */}
        {!online && (
          <div className="w-full bg-yellow-400 px-4 py-3 flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-yellow-900 flex-shrink-0" />
            <p className="text-yellow-900 text-xs font-black">
              You are offline. You can still fill in this report. It will be saved on your device and sent when you reconnect.
            </p>
          </div>
        )}
        {queued > 0 && (
          <div className="w-full bg-blue-800 px-4 py-3 flex items-center gap-2">
            <Loader className={`w-4 h-4 text-white flex-shrink-0 ${online ? 'animate-spin' : ''}`} />
            <p className="text-white text-xs font-bold">
              {queued} report{queued === 1 ? '' : 's'} saved on this device.{' '}
              {online ? 'Sending now...' : 'They will be sent when you are back online.'}
            </p>
          </div>
        )}
        {syncNotice && (
          <div className="w-full bg-green-600 px-4 py-3 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-white flex-shrink-0" />
            <p className="text-white text-xs font-bold flex-1">{syncNotice}</p>
            <button onClick={() => setSyncNotice('')} aria-label="Dismiss" className="text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {gpsStatus === 'loading' && (
          <div className="w-full bg-blue-800 px-4 py-2 flex items-center justify-center gap-2">
            <Loader className="w-3 h-3 text-white animate-spin" />
            <p className="text-white text-xs font-bold">Getting your location...</p>
          </div>
        )}

        <div className="w-full max-w-2xl p-5 space-y-6 bg-white mt-2 rounded-t-3xl flex-grow shadow-inner">

          {/* Your details */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">Your details</h2>
            </div>
            <p className="text-slate-500 text-xs font-medium leading-relaxed">
              The response team uses these to contact you about this report.
              {signedIn === false && (
                <> Have an account? <Link href="/com_login" className="text-blue-700 font-bold underline">Sign in</Link> to fill these in automatically.</>
              )}
            </p>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
              placeholder="Full name" className={inputClass} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" autoComplete="tel"
              placeholder="Phone number, e.g. +263 77 123 4567" className={inputClass} />
            <input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address"
              placeholder="Your address (street, suburb, town)" className={inputClass} />
          </section>

          {/* Location */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">Incident location</h2>
            </div>

            <div className="flex items-center justify-between gap-3 p-4 bg-slate-50 border-2 border-slate-200 rounded-2xl">
              <div className="min-w-0">
                {coords ? (
                  <>
                    <p className="text-green-600 text-xs font-black flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" /> {locationSource === 'gps' ? 'Location captured (GPS)' : 'Location set on the map'}
                    </p>
                    <p className="text-slate-700 font-mono text-sm mt-0.5">
                      {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                    </p>
                  </>
                ) : (
                  <p className="text-slate-500 text-sm font-semibold">
                    {gpsStatus === 'loading'
                      ? 'Searching for your location...'
                      : gpsStatus === 'error'
                      ? 'GPS not available. Search or tap the map, or describe it below.'
                      : 'Location not captured yet.'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={requestGps}
                disabled={gpsStatus === 'loading'}
                className="px-3 py-2 bg-white border-2 border-slate-200 text-blue-900 rounded-xl font-bold text-xs uppercase flex items-center gap-1 hover:bg-slate-50 active:scale-95 transition-all disabled:opacity-50 flex-shrink-0"
              >
                <MapPin className="w-3.5 h-3.5" />
                {coords ? 'Refresh GPS' : 'Get GPS'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-blue-900" />
                <p className="text-blue-900 font-black uppercase text-xs tracking-widest">
                  Describe the location {coords ? '(optional)' : ''}
                </p>
              </div>
              <textarea
                value={locationDescription}
                onChange={(e) => setLocationDescription(e.target.value)}
                rows={3}
                placeholder="e.g. Red brick house on the corner of Samora Machel and Jason Moyo, next to the OK Supermarket..."
                className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300 transition-all"
              />
              <p className="text-slate-400 text-xs font-medium">
                If GPS is not available, include nearby landmarks or street names so a responder can find the place.
              </p>
            </div>

            {online ? (
              <InfrastructureMap
                gps={gpsPoint}
                selected={coords}
                selectedInfraType={(selectedInfra?.mapType ?? 'Road') as InfraType}
                onAddressFound={setAddressGuess}
                onLocationChange={(point) => {
                  setCoords(point);
                  setLocationSource('map');
                }}
                onFeatureSelect={(feature) => {
                  setAssetName(feature?.readable_name ?? '');
                  setOsmId(feature?.osm_id ?? '');
                  if (feature) {
                    // Tapping a road, building or site also picks the matching type
                    const match = infraTypes.find((i) => i.mapType === feature.infra_type);
                    if (match) setInfra(match.value);
                  }
                }}
              />
            ) : (
              <p className="text-slate-500 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl p-3">
                The map needs an internet connection. You can still use GPS or describe the location in words.
              </p>
            )}
          </section>

          {/* Infrastructure type */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Grid3x3 className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">Select infrastructure type</h2>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
              {infraTypes.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setInfra(item.value)}
                  className={`flex flex-col items-center justify-center p-3 aspect-square border-2 rounded-2xl transition-all ${
                    infra === item.value
                      ? 'bg-blue-50 border-blue-900 shadow-lg scale-105'
                      : 'bg-slate-50 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <span className={`mb-2 ${infra === item.value ? 'text-blue-900' : 'text-slate-500'}`}>
                    {item.icon}
                  </span>
                  <span className={`text-[10px] font-bold uppercase tracking-tight text-center leading-tight ${
                    infra === item.value ? 'text-blue-900' : 'text-slate-600'
                  }`}>
                    {item.label}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Photos */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">Photos</h2>
            </div>

            <div className="grid grid-cols-4 gap-3">
              {Array.from({ length: MAX_PHOTOS }).map((_, i) => (
                <div key={i} className="aspect-square rounded-xl overflow-hidden border-2 border-dashed border-slate-300 relative bg-slate-100">
                  {photos[i] ? (
                    <>
                      <img src={photos[i].url} alt="" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removePhoto(i)}
                        aria-label="Remove photo"
                        className="absolute top-1 right-1 w-6 h-6 bg-red-600 rounded-full flex items-center justify-center text-white shadow-md hover:bg-red-700 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-300">
                      {compressing && i === photos.length
                        ? <Loader className="w-6 h-6 animate-spin" />
                        : <Plus className="w-7 h-7" />}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <input ref={cameraRef} type="file" accept="image/*" capture="environment" multiple className="hidden"
              onChange={(e) => { handlePhotos(e.target.files); e.target.value = ''; }} />
            <input ref={fileRef} type="file" accept="image/*" multiple className="hidden"
              onChange={(e) => { handlePhotos(e.target.files); e.target.value = ''; }} />

            {photos.length < MAX_PHOTOS && (
              <div className="flex gap-3">
                <button type="button" onClick={() => cameraRef.current?.click()} disabled={compressing}
                  className="flex-1 py-4 bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white font-bold uppercase text-sm rounded-xl flex items-center justify-center gap-2 transition-all active:scale-95">
                  <Camera className="w-5 h-5" /> Take photo
                </button>
                <button type="button" onClick={() => fileRef.current?.click()} disabled={compressing}
                  className="flex-1 py-4 bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white font-bold uppercase text-sm rounded-xl flex items-center justify-center gap-2 transition-all active:scale-95">
                  <Upload className="w-5 h-5" /> Upload file
                </button>
              </div>
            )}
            {photoError && <p role="alert" className="text-red-600 text-xs font-bold">{photoError}</p>}
            <p className="text-center text-slate-400 text-[10px] font-bold uppercase tracking-widest">
              {photos.length}/{MAX_PHOTOS} photos. At least 1 is required. Large photos are shrunk automatically to save data.
            </p>
          </section>

          {/* Damage level */}
          <section className="space-y-4 bg-slate-50 p-5 rounded-3xl border border-slate-100 shadow-inner">
            <div className="flex items-center gap-2">
              <Star className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">Damage level</h2>
            </div>
            <p className="text-slate-600 text-sm font-medium">Choose the level that best matches what you can see.</p>
            <div className="grid grid-cols-1 gap-3">
              {damageOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setDamage(option.value)}
                  className={`p-4 bg-white border-2 rounded-2xl text-left flex items-start gap-4 transition-all ${
                    damage === option.value
                      ? `${option.border} shadow-lg scale-[1.02]`
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className={`w-5 h-5 ${option.dot} rounded-full mt-0.5 flex-shrink-0`} />
                  <div className="flex-1">
                    <h4 className={`font-black uppercase text-sm ${damage === option.value ? 'text-slate-950' : 'text-slate-800'}`}>
                      {option.label}
                    </h4>
                    <p className={`text-xs mt-0.5 ${damage === option.value ? 'text-slate-700 font-medium' : 'text-slate-500'}`}>
                      {option.desc}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* What happened */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-900" />
              <h2 className="text-blue-900 font-black uppercase text-sm tracking-widest">What happened? (optional)</h2>
            </div>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Add anything that will help the responders, for example whether people are in danger."
              className="w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 text-sm font-medium outline-none resize-none placeholder:text-slate-300 transition-all"
            />
          </section>

          {/* Bot check, only when not signed in */}
          {online && signedIn === false && (
            <div className="flex justify-center">
              {process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? (
                <Turnstile
                  ref={tsRef}
                  siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
                  onSuccess={setTsToken}
                  onExpire={() => setTsToken('')}
                  options={{ theme: 'light' }}
                />
              ) : (
                <p className="text-red-600 text-xs font-bold">The bot check is not set up yet.</p>
              )}
            </div>
          )}

          {/* Submit */}
          <div className="pt-2 pb-10">
            {formError && (
              <p role="alert" className="text-red-600 text-sm font-bold text-center mb-3">{formError}</p>
            )}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting || compressing}
              className="w-full py-5 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-black uppercase text-xl rounded-2xl shadow-xl transition-all active:scale-[0.98] flex items-center justify-center gap-3"
            >
              {submitting ? (
                <><Loader className="w-5 h-5 animate-spin" /> Sending report...</>
              ) : (
                <><Send className="w-5 h-5" /> Submit report</>
              )}
            </button>
            <p className="text-center text-slate-400 text-[10px] font-bold uppercase mt-3 tracking-tighter">
              This is an official crisis log. Intentional false reporting is subject to verification.
            </p>
          </div>
        </div>
      </main>

      {success && (
        <SuccessModal
          data={success}
          signedIn={Boolean(signedIn)}
          onAnother={resetForm}
          onHome={() => {
            resetForm();
            router.push(signedIn ? '/community' : '/');
          }}
        />
      )}
    </>
  );
}