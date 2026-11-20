"use client";
import { useState, useEffect, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Lock, LogIn, AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import PasswordInput from '@/components/Passwordinput';

const STAFF_ROLES = ['coordinator', 'admin'];

const inputClass =
  'w-full p-3.5 bg-[#222222] border border-[#3a3a3a] rounded-xl text-slate-200 placeholder:text-neutral-600 outline-none font-semibold text-sm transition-all focus:border-sky-400';
const labelClass = 'block text-neutral-500 font-bold text-sm mb-2';

export default function COCLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);

  // Staff who are already signed in go straight to the Operations Center
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', session.user.id)
          .single();
        if (profile && STAFF_ROLES.includes(profile.role)) {
          router.replace('/coc');
          return;
        }
      }
      if (!cancelled) setChecking(false);
    })();
    return () => { cancelled = true; };
  }, [router]);

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Please enter both email and password.');
      return;
    }
    setLoading(true);
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      // One message for every failure, so nobody can tell which accounts exist
      const denied = 'Access denied. Invalid credentials or no staff access.';

      if (signInError || !data.user) {
        setError(denied);
        return;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', data.user.id)
        .single();

      if (!profile || !STAFF_ROLES.includes(profile.role)) {
        await supabase.auth.signOut();
        setError(denied);
        return;
      }

      router.push('/coc');
    } catch {
      setError('An error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  if (checking) return <main className="min-h-screen bg-[#0a0a0a]" />;

  return (
    <main className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center p-4 font-sans">

      {/* Restricted access notice */}
      <div className="w-full max-w-sm mb-4 bg-[#222222] border border-[#3a3a3a] rounded-2xl px-5 py-3 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-fuchsia-400 flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-fuchsia-400 font-black text-xs uppercase tracking-wide">
            Restricted access portal
          </p>
          <p className="text-neutral-500 text-xs font-medium mt-0.5 leading-relaxed">
            This system is strictly reserved for authorised personnel. Unauthorised access attempts are logged.
          </p>
        </div>
      </div>

      {/* Card with gradient border */}
      <div
        className="w-full max-w-sm p-[2px] rounded-[26px]"
        style={{ background: 'radial-gradient(circle at 100% 100%, #38bdf8 0%, #8b7cf6 22%, #d020e0 50%, #e01fe0 100%)' }}
      >
        <div className="bg-[#222222] rounded-[24px] overflow-hidden">

          {/* Header */}
          <div className="px-6 pt-8 pb-6 text-center">
            <div className="flex items-center justify-center mb-4">
              <div
                className="w-12 h-12 rounded-xl flex items-center justify-center"
                style={{ background: 'linear-gradient(135deg, #d946ef, #38bdf8)' }}
              >
                <Lock className="w-6 h-6 text-white" />
              </div>
            </div>
            <h1 className="text-slate-100 font-black text-xl uppercase tracking-tight">Operations Center</h1>
            <p className="text-neutral-500 text-xs font-bold uppercase tracking-widest mt-1">Staff authentication</p>
          </div>

          {/* Form */}
          <form onSubmit={handleLogin} className="px-8 pb-8 space-y-5">

            <div>
              <label htmlFor="email" className={labelClass}>Email address</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setError(''); }}
                placeholder="you@example.com"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="password" className={labelClass}>Password</label>
              <PasswordInput
                id="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
                placeholder="••••••••••••"
                className={inputClass}
              />
            </div>

            {error && (
              <div role="alert" className="flex items-start gap-2 p-3 bg-red-950/40 border border-red-900 rounded-xl">
                <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                <p className="text-red-300 text-xs font-semibold leading-relaxed">{error}</p>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-4 disabled:opacity-60 text-white font-black uppercase text-sm rounded-xl shadow-lg transition-all active:scale-[0.98] tracking-wide flex items-center justify-center gap-2 hover:brightness-110"
              style={{ background: 'linear-gradient(90deg, #c026d3, #38bdf8)' }}
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Verifying identity...
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  Sign in to Operations Center
                </>
              )}
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[#3a3a3a]" />
              <span className="flex-shrink mx-4 text-neutral-600 text-[10px] font-black uppercase tracking-widest">
                Not operations staff?
              </span>
              <div className="flex-grow border-t border-[#3a3a3a]" />
            </div>

            <Link
              href="/com_login"
              className="block w-full py-3.5 border border-[#3a3a3a] text-neutral-400 hover:text-white hover:border-sky-400 font-black uppercase text-xs rounded-xl transition-all text-center tracking-wide"
            >
              Switch to community portal
            </Link>
          </form>

          <div className="px-8 py-4 border-t border-[#3a3a3a] text-center">
            <p className="text-neutral-600 text-[10px] font-bold uppercase tracking-widest">
              Crisis Operations Center • Authorised personnel only
            </p>
          </div>
        </div>
      </div>

      <Link href="/" className="mt-6 text-neutral-500 hover:text-neutral-300 text-xs font-medium transition-colors">
        ← Back to home page
      </Link>
    </main>
  );
}