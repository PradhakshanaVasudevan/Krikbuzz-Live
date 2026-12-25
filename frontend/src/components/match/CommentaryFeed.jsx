import { getBadgeClasses } from '../../utils/matchFormatting.js';

export default function CommentaryFeed({ balls = [] }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  if (ordered.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-8 text-center">
        <p className="text-sm font-medium text-slate-300">No deliveries recorded yet</p>
        <p className="mt-1 text-xs text-slate-500">
          Ball-by-ball commentary will appear here as soon as the match begins.
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-slate-800/80 overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/65">
      {ordered.map((ball) => (
        <article
          key={ball.id || ball.seq}
          className="flex items-start gap-3.5 p-4 transition hover:bg-slate-800/35"
        >
          {/* Over + Sequence */}
          <div className="w-12 shrink-0 text-center tabular-nums">
            <p className="text-sm font-bold text-white">{ball.displayOver}</p>
            <p className="text-[10px] text-slate-500">#{ball.seq}</p>
          </div>

          {/* Delivery Badge */}
          <div
            className={`mt-0.5 flex h-9 min-w-[2.5rem] shrink-0 items-center justify-center rounded-full border px-2 text-xs font-extrabold tabular-nums ${getBadgeClasses(
              ball.badge
            )}`}
          >
            {ball.badge}
          </div>

          {/* Commentary Text */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-300">
                {ball.bowler} <span className="font-normal text-slate-500">to</span>{' '}
                {ball.batter}
                {!ball.isLegal && (
                  <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-sky-300">
                    Extra ball
                  </span>
                )}
              </p>
              {ball.scoreSnapshot && (
                <span className="text-[11px] font-semibold tabular-nums text-emerald-400">
                  {ball.scoreSnapshot.totalRuns}/{ball.scoreSnapshot.wickets} ({ball.scoreSnapshot.overs})
                </span>
              )}
            </div>
            <p className="mt-1 text-sm leading-relaxed text-slate-200">{ball.commentary}</p>
          </div>
        </article>
      ))}
    </div>
  );
}
