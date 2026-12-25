import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Radio, RefreshCw, Trophy } from 'lucide-react';
import Navbar from '../components/layout/Navbar.jsx';
import MatchCard from '../components/match/MatchCard.jsx';
import { fetchMatches } from '../services/matchService.js';

export default function MatchesPage() {
  const [matches, setMatches] = useState([]);
  const [filter, setFilter] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');

  const loadMatches = useCallback(async ({ silent = false } = {}) => {
    if (silent) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError('');
    try {
      const data = await fetchMatches();
      setMatches(Array.isArray(data?.matches) ? data.matches : []);
    } catch (err) {
      setError(err.message || 'Unable to load matches right now.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  const filteredMatches =
    filter === 'live' ? matches.filter((m) => m.status === 'live') : matches;
  const liveCount = matches.filter((m) => m.status === 'live').length;

  return (
    <div className="min-h-screen bg-[#070d16] text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-10">
        {/* Broadcast Page Header */}
        <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-emerald-300">
              <Radio className="h-3 w-3 animate-pulse" />
              <span>{liveCount} Live Match{liveCount === 1 ? '' : 'es'}</span>
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              Live Match Centre
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Follow real-time scores, overs, and ball-by-ball commentary.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/80 p-1">
              {[
                { key: 'all', label: 'All' },
                { key: 'live', label: 'Live' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    filter === tab.key
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => loadMatches({ silent: true })}
              disabled={isRefreshing || isLoading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </section>

        {/* Error State */}
        {error && (
          <div
            role="alert"
            className="mt-6 flex flex-col gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5 text-sm text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => loadMatches()}
              className="self-start rounded-lg bg-rose-500/20 px-3.5 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30 sm:self-auto cursor-pointer"
            >
              Try again
            </button>
          </div>
        )}

        {/* Loading Skeleton */}
        {isLoading && (
          <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
            {[1, 2].map((key) => (
              <div
                key={key}
                className="h-56 animate-pulse rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5"
              >
                <div className="h-5 w-28 rounded-full bg-slate-800" />
                <div className="mt-6 space-y-4">
                  <div className="h-9 w-full rounded-xl bg-slate-800/80" />
                  <div className="h-9 w-full rounded-xl bg-slate-800/80" />
                </div>
                <div className="mt-6 h-4 w-2/3 rounded bg-slate-800/70" />
              </div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {!isLoading && !error && filteredMatches.length === 0 && (
          <div className="mt-7 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800 text-slate-400">
              <Trophy className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-white">No matches found</h2>
            <p className="mt-1 text-sm text-slate-400">
              {filter === 'live'
                ? 'There are no live matches right now. Try viewing all matches.'
                : 'Matches will appear here once scheduled or started by the simulator.'}
            </p>
            {filter === 'live' && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="mt-5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
              >
                Show all matches
              </button>
            )}
          </div>
        )}

        {/* Match Grid */}
        {!isLoading && filteredMatches.length > 0 && (
          <section className="mt-7 grid gap-4 md:grid-cols-2">
            {filteredMatches.map((match) => (
              <MatchCard key={match.id} match={match} />
            ))}
          </section>
        )}
      </main>
    </div>
  );
}
