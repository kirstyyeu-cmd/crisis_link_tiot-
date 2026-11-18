"use client";
import { useState, useRef, type FormEvent } from 'react';
import Link from 'next/link';
import { Building2, CheckCircle } from 'lucide-react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';
import PasswordInput from '@/components/Passwordinput';

const categories = [
  { value: 'fire', label: 'Fire and rescue' },
  { value: 'power', label: 'Power (electricity)' },
  { value: 'water', label: 'Water and sanitation' },
  { value: 'health', label: 'Health services' },
  { value: 'search_and_rescue', label: 'Search and rescue' },
  { value: 'shelter', label: 'Shelter' },
  { value: 'security', label: 'Security' },
  { value: 'disaster_management', label: 'Disaster risk management' },
  { value: 'other', label: 'Other' },
];

const inputClass =
  'w-full p-3 bg-slate-50 border-2 border-slate-200 rounded-xl outline-none text-slate-900 placeholder:text-slate-300 font-semibold focus:border-blue-900 transition-all';
const labelClass = 'text-blue-900 text-xs font-black uppercase tracking-wide';

export default function OrgRegisterPage() {
  const [form, setForm] = useState({
    name: '', type: 'organisation', category: '', coverage_area: '',
    contact_person: '', email: '', phone: '', location: '',
    head_office_address: '', password: '', confirm: '',
  });
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [token, setToken] = useState('');
  const tsRef = useRef<TurnstileInstance | null>(null);

  function set(field: string, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!form.category) return setError('Please choose what kind of crisis you respond to.');
    if (form.password.length < 8) return setError('Password must be at least 8 characters.');
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    if (!token) return setError('Please wait for the bot check to finish.');

    setLoading(true);
    try {
      const { confirm, ...payload } = form;
      void confirm;
      const res = await fetch('/api/org/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, turnstile_token: token }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? `Could not register (error ${res.status}).`);
        tsRef.current?.reset();
        setToken('');
        return;
      }
      setDone(true);
    } catch {
      setError('Could not reach the server. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-blue-900 p-4 font-sans">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden my-6">

        <div className="bg-blue-900 p-8 flex flex-col items-center text-white text-center border-b-4 border-orange-600">
          <div className="mb-4 w-12 h-12 bg-white/20 rounded-full flex items-center justify-center">
            <Building2 className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-lg font-black uppercase tracking-wider">Register your organisation</h1>
          <p className="text-blue-300 text-xs font-bold uppercase tracking-widest mt-1">
            Respond to crises in your area
          </p>
        </div>

        {done ? (
          <div className="p-8 space-y-4 text-center">
            <CheckCircle className="w-10 h-10 text-green-600 mx-auto" />
            <p className="text-blue-900 font-black text-lg">Registration received</p>
            <p className="text-slate-600 text-sm leading-relaxed">
              We sent a confirmation link to <span className="font-bold">{form.email}</span>. Open it to
              confirm your email. After that, the platform team will check your details. You can sign in
              once your organisation has been approved.
            </p>
            <Link href="/org-login"
              className="block w-full bg-orange-600 hover:bg-orange-700 text-white font-black py-4 rounded-xl uppercase tracking-wide text-sm">
              Go to organisation sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-8 space-y-4">
            <div className="flex flex-col gap-2">
              <label htmlFor="name" className={labelClass}>Organisation name</label>
              <input id="name" required value={form.name} onChange={(e) => set('name', e.target.value)}
                placeholder="e.g. City Fire Brigade" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="type" className={labelClass}>Type</label>
              <select id="type" value={form.type} onChange={(e) => set('type', e.target.value)} className={inputClass}>
                <option value="organisation">Response organisation</option>
                <option value="regulator">Regulator or authority</option>
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="category" className={labelClass}>What do you respond to?</label>
              <select id="category" required value={form.category} onChange={(e) => set('category', e.target.value)} className={inputClass}>
                <option value="">Choose one</option>
                {categories.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="coverage" className={labelClass}>Area you cover</label>
              <input id="coverage" required value={form.coverage_area} onChange={(e) => set('coverage_area', e.target.value)}
                placeholder="e.g. Bulawayo and surrounding areas" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="contact" className={labelClass}>Contact person</label>
              <input id="contact" required autoComplete="name" value={form.contact_person} onChange={(e) => set('contact_person', e.target.value)}
                placeholder="Full name" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="email" className={labelClass}>Email address (used to sign in)</label>
              <input id="email" type="email" required autoComplete="email" value={form.email} onChange={(e) => set('email', e.target.value)}
                placeholder="operations@example.com" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="phone" className={labelClass}>Phone number</label>
              <input id="phone" type="tel" required autoComplete="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)}
                placeholder="+263 77 123 4567" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="location" className={labelClass}>Town or city</label>
              <input id="location" value={form.location} onChange={(e) => set('location', e.target.value)}
                placeholder="e.g. Bulawayo" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="head" className={labelClass}>Head office address</label>
              <input id="head" value={form.head_office_address} onChange={(e) => set('head_office_address', e.target.value)}
                placeholder="Street, suburb, town" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="password" className={labelClass}>Password</label>
              <PasswordInput id="password" required autoComplete="new-password" value={form.password}
                onChange={(e) => set('password', e.target.value)} placeholder="At least 8 characters" className={inputClass} />
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="confirm" className={labelClass}>Confirm password</label>
              <PasswordInput id="confirm" required autoComplete="new-password" value={form.confirm}
                onChange={(e) => set('confirm', e.target.value)} placeholder="••••••••" className={inputClass} />
            </div>

            <div className="flex justify-center pt-1">
              {process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? (
                <Turnstile
                  ref={tsRef}
                  siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY}
                  onSuccess={setToken}
                  onExpire={() => setToken('')}
                  options={{ theme: 'light' }}
                />
              ) : (
                <p className="text-red-600 text-xs font-bold">The bot check is not set up yet.</p>
              )}
            </div>

            {error && <p role="alert" className="text-red-600 text-xs font-bold text-center">{error}</p>}

            <button type="submit" disabled={loading}
              className="w-full bg-orange-600 hover:bg-orange-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-black py-4 rounded-xl shadow-lg uppercase tracking-wide transition-all active:scale-[0.98] text-sm">
              {loading ? 'Registering...' : 'Register organisation'}
            </button>

            <p className="text-center text-xs text-slate-500 font-semibold">
              Already registered?{' '}
              <Link href="/org-login" className="text-blue-700 hover:underline font-bold">Sign in</Link>
            </p>
          </form>
        )}
      </div>
    </main>
  );
}