import { Link } from 'react-router-dom';
import { ChevronRight, MapPin, Radio } from 'lucide-react';
import { formatRunRate } from '../../utils/matchFormatting.js';

function getTeamShort(match, teamName) {
  if (match.teams?.home?.name === teamName) return match.teams.home.shortName;
  if (match.teams?.away?.name === teamName) return match.teams.away.shortName;
  return (teamName || 'TM').slice(0, 3).toUpperCase();
}

export default function MatchCard({ match }) {
  const summary = match.scoreSummary || {};
  const snapshots = match.inningsSnapshots || [];
  const isLive = match.status === 'live';

  const firstInnings = snapshots.find((s) => s.inningsNumber === 1);
  const secondInnings = snapshots.find((s) => s.inningsNumber === 2);

  return (
    <Link
      to={`/matches/${match.id}`}
      className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/95 via-[#0c1624] to-[#08121d] p-5 shadow-lg shadow-black/30 transition hover:border-emerald-500/40 hover:shadow-emerald-950/30"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-emerald-500/5 blur-2xl transition group-hover:bg-emerald-500/10"
      />

      {/* Top Meta Bar */}
      <div className="relative flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              <Radio className="h-3 w-3 animate-pulse" />
              Live
            </span>
          ) : (
            <span className="rounded-full border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              {match.status}
            </span>
          )}
          <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            {match.format} • {match.oversLimit} ov
          </span>
        </div>

        <span className="truncate text-[11px] font-medium text-slate-500">
          {match.edition > 1 ? `Match #${match.edition}` : match.series}
        </span>
      </div>

      {/* Team Score Rows */}
      <div className="relative mt-5 space-y-3">
        {[
          { team: match.teams?.home, snap: snapshots.find((s) => s.battingTeam === match.teams?.home?.name) },
          { team: match.teams?.away, snap: snapshots.find((s) => s.battingTeam === match.teams?.away?.name) },
        ].map(({ team, snap }) => {
          const isBatting = summary.battingTeam === team?.name && isLive;
          return (
            <div key={team?.shortName || team?.name} className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 text-xs font-extrabold tracking-wide text-white shadow-inner"
                  style={{ backgroundColor: `${team?.color || '#10b981'}26` }}
                >
                  {team?.shortName || 'TM'}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p
                      className={`truncate text-sm font-semibold ${
                        isBatting ? 'text-white' : 'text-slate-300'
                      }`}
                    >
                      {team?.name}
                    </p>
                    {isBatting && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {snap ? `CRR ${formatRunRate(snap.runRate)}` : 'Yet to bat'}
                  </p>
                </div>
              </div>

              <div className="text-right tabular-nums">
                {snap ? (
                  <>
                    <p
                      className={`text-lg font-extrabold tracking-tight ${
                        isBatting ? 'text-white' : 'text-slate-300'
                      }`}
                    >
                      {snap.totalRuns}/{snap.wickets}
                    </p>
                    <p className="text-[11px] text-slate-400">({snap.overs} ov)</p>
                  </>
                ) : (
                  <p className="text-sm font-medium text-slate-500">—</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer Status & Venue */}
      <div className="relative mt-5 flex items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-emerald-300/90">
            {match.status === 'completed' || (match.currentInnings === 2 && match.result)
              ? match.result
              : secondInnings?.target
                ? `${getTeamShort(match, secondInnings.battingTeam)} target ${secondInnings.target}`
                : firstInnings
                  ? `${match.tossWinner} chose to ${match.tossDecision}`
                  : 'Match in progress'}
          </p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-slate-500">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{match.venue}</span>
          </p>
        </div>

        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-700/80 bg-slate-800/60 text-slate-300 transition group-hover:border-emerald-500/40 group-hover:bg-emerald-500/15 group-hover:text-emerald-300">
          <ChevronRight className="h-4 w-4" />
        </span>
      </div>
    </Link>
  );
}
