import { ShieldCheck } from 'lucide-react';
import Navbar from '../components/layout/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function AdminPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-[#070d16] text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <div className="rounded-2xl border border-amber-500/30 bg-slate-900/80 p-6 sm:p-8">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-2xl font-bold text-white">Admin Console</h1>
          <p className="mt-2 text-sm text-slate-400">
            Access granted for <span className="font-medium text-amber-300">{user?.email}</span>{' '}
            (role: <span className="font-medium uppercase text-amber-300">{user?.role}</span>).
            Match management controls will be added in upcoming modules.
          </p>
        </div>
      </main>
    </div>
  );
}
