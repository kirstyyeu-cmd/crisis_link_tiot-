"use client";
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, Inbox } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';

// Temporary page. The real dashboard (invitations, accept or reject) comes in the next step.
export default function OrgHome() {
  const router = useRouter();
  const [orgName, setOrgName] = useState('');
  const [ready, setReady] = useState(false);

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
        .select('name, status')
        .eq('owner_user_id', session.user.id)
        .maybeSingle();
      if (!org || org.status !== 'verified') {
        await supabase.auth.signOut();
        router.replace('/org-login');
        return;
      }
      if (!cancelled) {
        setOrgName(org.name);
        setReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  async function signOut() {
    await supabase.auth.signOut();
    router.replace('/org-login');
  }

  if (!ready) return <main className="min-h-screen bg-blue-900" />;

  return (
    <main className="min-h-screen bg-slate-50 font-sans">
      <header className="bg-blue-900 shadow-lg">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between">
          <div>
            <h1 className="text-white font-black text-lg uppercase tracking-tight leading-none">
              Crisis <span className="text-orange-400">Link</span>
            </h1>
            <p className="text-blue-300 text-[10px] font-bold tracking-widest mt-1 uppercase">{orgName}</p>
          </div>
          <button onClick={signOut} aria-label="Sign out" className="p-2">
            <LogOut className="w-5 h-5 text-blue-300 hover:text-white" />
          </button>
        </div>
      </header>
      <div className="max-w-3xl mx-auto p-4">
        <div className="bg-white rounded-2xl p-8 border border-slate-100 shadow-sm text-center space-y-3">
          <Inbox className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-blue-900 font-black">Your organisation is approved</p>
          <p className="text-slate-500 text-sm font-medium">
            Task invitations will appear here once the Operations Center starts sending them.
          </p>
        </div>
      </div>
    </main>
  );
}