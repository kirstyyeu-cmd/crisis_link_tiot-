"use client";
import { useState, useEffect, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Lock, LogIn, AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import PasswordInput from '@/components/Passwordinput';

const STAFF_ROLES = ['coordinator', 'admin'];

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

  if (checking) return <main className="min-h-screen bg-blue-950" />;

  return (
    <main className="min-h-screen bg-blue-950 flex flex-col items-center justify-center p-4 font-sans">

      {/* Restricted access notice */}
      <div className="w-full max-w-sm mb-4 bg-orange-600/20 border border-orange-500/40 rounded-2xl px-5 py-3 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-orange-400 flex-shrink-0 mt-0.5" />
        <div>
          <p className="text-orange-400 font-black text-xs uppercase tracking-wide">
            Restricted access portal
          </p>
          <p className="text-orange-200/70 text-xs font-medium mt-0.5 leading-relaxed">
            This system is strictly reserved for authorised personnel. Unauthorised access attempts are logged.
          </p>
        </div>
      </div>

      {/* Login card */}
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl overflow-hidden">

        {/* Header */}
        <div className="bg-blue-900 px-6 pt-8 pb-7 text-center relative">
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage: `radial-gradient(circle, white 1px, transparent 1px)`,
              backgroundSize: '20px 20px',
            }}
          />
          <div className="relative z-10">
            <div className="flex items-center justify-center mb-4">
              <div className="w-12 h-12 bg-orange-600 rounded-xl flex items-center justify-center">
                <Lock className="w-6 h-6 text-white" />
              </div>
            </div>
            <h1 className="text-white font-black text-xl uppercase tracking-tight">Operations Center</h1>
            <p className="text-blue-200 text-xs font-bold uppercase tracking-widest mt-1">Staff authentication</p>
          </div>
        </div>

        <div className="h-1.5 bg-gradient-to-r from-orange-600 via-orange-500 to-orange-600" />

        {/* Form */}
        <form onSubmit={handleLogin} className="px-8 py-8 space-y-5 bg-white">

          <div>
            <label htmlFor="email" className="block text-blue-900 font-black uppercase text-[11px] mb-2 tracking-wider">
              Email address
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(''); }}
              placeholder="you@example.com"
              className="w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 placeholder:text-slate-300 outline-none font-semibold transition-all text-sm"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-blue-900 font-black uppercase text-[11px] mb-2 tracking-wider">
              Password
            </label>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }}
              placeholder="••••••••••••"
              className="w-full p-3.5 bg-slate-50 border-2 border-slate-200 rounded-xl focus:border-blue-900 text-slate-900 placeholder:text-slate-300 outline-none font-semibold transition-all text-sm"
            />
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl">
              <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" />
              <p className="text-red-600 text-xs font-semibold leading-relaxed">{error}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-4 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white font-black uppercase text-sm rounded-xl shadow-lg transition-all active:scale-[0.98] tracking-wide flex items-center justify-center gap-2"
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
            <div className="flex-grow border-t border-slate-100" />
            <span className="flex-shrink mx-4 text-slate-300 text-[10px] font-black uppercase tracking-widest">
              Not operations staff?
            </span>
            <div className="flex-grow border-t border-slate-100" />
          </div>

          <Link
            href="/com_login"
            className="block w-full py-3.5 border-2 border-blue-900 text-blue-900 hover:bg-blue-50 font-black uppercase text-xs rounded-xl transition-all text-center tracking-wide"
          >
            Switch to community portal
          </Link>
        </form>

        <div className="bg-slate-50 px-8 py-4 border-t border-slate-100 text-center">
          <p className="text-slate-400 text-[10px] font-bold uppercase tracking-widest">
            Crisis Operations Center • Authorised personnel only
          </p>
        </div>
      </div>

      <Link href="/" className="mt-6 text-blue-300/60 hover:text-blue-200 text-xs font-medium transition-colors">
        ← Back to home page
      </Link>
    </main>
  );
}