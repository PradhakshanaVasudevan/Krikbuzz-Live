import { CheckCircle2, MessageSquare, Radio, Sparkles, Trophy } from 'lucide-react';
import Navbar from '../components/layout/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const UPCOMING_MODULES = [
  {
    icon: Radio,
    title: 'Live Scoreboard & Commentary',
    status: 'Upcoming',
    description: 'Real-time ball-by-ball score updates over native WebSockets (/ws).',
  },
  {
    icon: Trophy,
    title: 'Match Predictions',
    status: 'Upcoming',
    description: 'Predict match winners and over milestones with live fan leaderboards.',
  },
  {
    icon: MessageSquare,
    title: 'Live Fan Chat',
    status: 'Upcoming',
    description: 'Instant match-room discussions synchronized across connected fans.',
  },
  {
    icon: Sparkles,
    title: 'Gemini AI Match Insights',
    status: 'Upcoming',
    description: 'On-demand tactical previews, momentum shifts, and innings recaps.',
  },
];

export default function DashboardPage() {
  const { user } = useAuth();

  return (
    <div className="min-h-screen bg-[#070d16] text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {/* Session Verification Hero Card */}
        <section className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-[#0b1f1c] via-slate-900/90 to-slate-950 p-6 shadow-xl sm:p-8">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-500/10 blur-3xl"
          />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Authenticated Session Active</span>
              </div>
              <h1 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Welcome to the pavilion, {user?.name}
              </h1>
              <p className="mt-1.5 text-sm text-slate-400">
                Signed in as <span className="font-medium text-slate-200">{user?.email}</span>
              </p>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-1 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 sm:items-end">
              <span className="text-[11px] font-medium uppercase tracking-widest text-slate-500">
                Account Role
              </span>
              <span
                className={`rounded-full px-3 py-0.5 text-xs font-semibold uppercase tracking-wide ${
                  user?.role === 'admin'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {user?.role}
              </span>
            </div>
          </div>
        </section>

        {/* Upcoming Match Centre Modules */}
        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-slate-400">
            Match Centre Modules
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {UPCOMING_MODULES.map(({ icon: Icon, title, status, description }) => (
              <div
                key={title}
                className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 transition hover:border-slate-700"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                    {status}
                  </span>
                </div>
                <h3 className="mt-4 text-base font-semibold text-white">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-400">{description}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
