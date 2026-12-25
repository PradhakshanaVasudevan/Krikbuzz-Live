import { Activity, ShieldCheck, Radio } from 'lucide-react';

const HIGHLIGHTS = [
  {
    icon: Radio,
    title: 'Real-Time Score Centre',
    description: 'Built for native WebSocket streaming with instant ball-by-ball updates.',
  },
  {
    icon: Activity,
    title: 'Fan & Admin Roles',
    description: 'Strict server-side JWT authentication and role-based access control.',
  },
  {
    icon: ShieldCheck,
    title: 'Production-Ready Security',
    description: 'Encrypted bcrypt passwords, Zod validation, and Atlas persistence.',
  },
];

export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="min-h-screen bg-[#070d16] text-slate-100 lg:grid lg:grid-cols-12">
      {/* Left Brand Panel (visible on desktop) */}
      <aside className="relative hidden overflow-hidden border-r border-slate-800/80 bg-gradient-to-br from-[#081523] via-[#07111c] to-[#061813] p-12 lg:col-span-5 lg:flex lg:flex-col lg:justify-between">
        {/* Subtle pitch-lines decoration */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-emerald-500/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-amber-500/10 blur-3xl"
        />

        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-lg shadow-emerald-950/60">
              <span className="h-3.5 w-3.5 rounded-full bg-slate-950 ring-2 ring-white/85" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </h1>
              <p className="text-xs font-medium uppercase tracking-widest text-emerald-300/80">
                India AI Open Round 2
              </p>
            </div>
          </div>

          <h2 className="mt-14 text-3xl font-bold leading-tight tracking-tight text-white">
            Every ball, every edge,{' '}
            <span className="text-emerald-400">live in one stadium hub.</span>
          </h2>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-400">
            Sign in to enter the real-time cricket match centre with secure fan access and
            upcoming live commentary, predictions, and AI-powered match insights.
          </p>
        </div>

        <ul className="relative mt-12 space-y-5">
          {HIGHLIGHTS.map(({ icon: Icon, title: itemTitle, description }) => (
            <li key={itemTitle} className="flex items-start gap-3.5">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-100">{itemTitle}</p>
                <p className="text-xs leading-relaxed text-slate-400">{description}</p>
              </div>
            </li>
          ))}
        </ul>
      </aside>

      {/* Form Panel */}
      <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10 sm:px-6 lg:col-span-7">
        {/* Mobile Brand Header */}
        <div className="mb-8 flex items-center gap-2.5 lg:hidden">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-lg shadow-emerald-950/60">
            <span className="h-3 w-3 rounded-full bg-slate-950 ring-2 ring-white/85" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight text-white">
              Krikbuzz <span className="text-emerald-400">Live</span>
            </span>
            <p className="text-[10px] font-medium uppercase tracking-widest text-slate-400">
              Real-Time Match Centre
            </p>
          </div>
        </div>

        <div className="w-full max-w-md rounded-2xl border border-slate-800/90 bg-slate-900/75 p-6 shadow-2xl shadow-black/40 backdrop-blur sm:p-8">
          <div className="mb-6">
            <h2 className="text-2xl font-bold tracking-tight text-white">{title}</h2>
            <p className="mt-1.5 text-sm text-slate-400">{subtitle}</p>
          </div>

          {children}

          {footer && (
            <div className="mt-6 border-t border-slate-800/80 pt-5 text-center text-sm text-slate-400">
              {footer}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
