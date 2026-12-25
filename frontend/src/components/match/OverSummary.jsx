import { getBadgeClasses, groupBallsByOver } from '../../utils/matchFormatting.js';

export default function OverSummary({ balls = [] }) {
  const overGroups = groupBallsByOver(balls);

  if (overGroups.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5 text-center">
        <p className="text-sm text-slate-400">Waiting for the first delivery of this innings.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {overGroups.map((over) => (
        <div
          key={over.key}
          className="rounded-2xl border border-slate-800/80 bg-slate-900/65 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-emerald-300 tabular-nums">
                Over {over.overNumber}
              </span>
              <span className="text-xs text-slate-400">{over.bowler}</span>
            </div>

            <div className="flex items-center gap-3 text-xs tabular-nums">
              <span className="font-semibold text-white">{over.runs} runs</span>
              {over.wickets > 0 && (
                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-300">
                  {over.wickets} wkt{over.wickets > 1 ? 's' : ''}
                </span>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {over.balls.map((ball) => (
              <span
                key={ball.id || ball.seq}
                title={`Seq #${ball.seq} — ${ball.displayOver}: ${ball.commentary}`}
                className={`inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-full border px-2 text-xs font-bold tabular-nums ${getBadgeClasses(
                  ball.badge
                )}`}
              >
                {ball.badge}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
