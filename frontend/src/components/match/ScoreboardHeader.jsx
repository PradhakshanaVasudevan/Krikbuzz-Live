import { MapPin, Radio, RefreshCw } from 'lucide-react';
import { formatRunRate } from '../../utils/matchFormatting.js';

export default function ScoreboardHeader({
  match,
  activeInnings,
  inningsList = [],
  onRefresh,
  isRefreshing,
}) {
  const isLive = match.status === 'live';
  const extras = activeInnings?.extras || {};

  return (
    <section className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-[#0b1f22] via-[#0b1523] to-[#08101c] p-5 shadow-2xl shadow-black/40 sm:p-7">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-emerald-500/12 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-amber-500/8 blur-3xl"
      />

      {/* Top Strip */}
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-emerald-300">
              <Radio className="h-3 w-3 animate-pulse" />
              Live
            </span>
          ) : (
            <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-slate-300">
              {match.status}
            </span>
          )}
          <span className="text-xs font-medium text-slate-400">
            {match.series} • {match.format} ({match.oversLimit} ov)
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>Sync</span>
        </button>
      </div>

      {/* Main Broadcast Score */}
      <div className="relative mt-5 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400/90">
            Innings {activeInnings?.inningsNumber || match.currentInnings} •{' '}
            {activeInnings?.battingTeam || match.scoreSummary?.battingTeam}
          </p>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-3 tabular-nums">
            <h1 className="text-5xl font-black tracking-tight text-white sm:text-6xl">
              {activeInnings?.totalRuns ?? 0}
              <span className="text-emerald-400">/</span>
              {activeInnings?.wickets ?? 0}
            </h1>
            <span className="text-lg font-semibold text-slate-300 sm:text-xl">
              ({activeInnings?.overs || '0.0'} / {match.oversLimit} ov)
            </span>
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-400">
            <MapPin className="h-3.5 w-3.5 text-slate-500" />
            <span>{match.venue}</span>
            <span className="text-slate-600">•</span>
            <span>Seq #{match.lastSeq ?? 0}</span>
          </p>
        </div>

        {/* Stat Tiles */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:gap-3">
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Run Rate
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-white">
              {formatRunRate(activeInnings?.runRate)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Legal Balls
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-white">
              {activeInnings?.legalBalls ?? 0}
              <span className="text-xs font-normal text-slate-500">
                /{match.oversLimit * 6}
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              {activeInnings?.target ? 'Target / RRR' : 'Extras'}
            </p>
            {activeInnings?.target ? (
              <p className="mt-1 text-lg font-bold tabular-nums text-amber-300">
                {activeInnings.target}{' '}
                <span className="text-xs font-medium text-amber-200/70">
                  ({formatRunRate(activeInnings.requiredRunRate)})
                </span>
              </p>
            ) : (
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {extras.total ?? 0}
              </p>
            )}
          </div>
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Breakdown
            </p>
            <p className="mt-1.5 text-[11px] font-medium tabular-nums text-slate-300">
              W{extras.wides ?? 0} NB{extras.noBalls ?? 0} B{extras.byes ?? 0} LB{extras.legByes ?? 0}
            </p>
          </div>
        </div>
      </div>

      {/* Match Status / Crease Strip */}
      <div className="relative mt-5 flex flex-col gap-3 border-t border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
          {activeInnings?.currentBatters?.striker && (
            <span className="text-slate-300">
              <span className="text-slate-500">Crease:</span>{' '}
              <span className="font-semibold text-white">
                {activeInnings.currentBatters.striker}*
              </span>
              {activeInnings.currentBatters.nonStriker && (
                <span className="text-slate-400">
                  , {activeInnings.currentBatters.nonStriker}
                </span>
              )}
            </span>
          )}
          {activeInnings?.currentBowler && (
            <span className="text-slate-300">
              <span className="text-slate-500">Bowler:</span>{' '}
              <span className="font-semibold text-amber-300">
                {activeInnings.currentBowler}
              </span>
            </span>
          )}
        </div>

        <p className="text-xs font-semibold text-emerald-300">
          {match.status === 'completed' || (match.currentInnings === 2 && match.result)
            ? match.result
            : inningsList.length === 1 || match.currentInnings === 1
              ? `${match.tossWinner} won toss & chose to ${match.tossDecision}`
              : ''}
        </p>
      </div>
    </section>
  );
}
