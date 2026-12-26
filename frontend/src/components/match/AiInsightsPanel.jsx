import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { fetchCachedAiInsight, generateAiInsight } from '../../services/aiService.js';

const INSIGHT_MODES = [
  { key: 'summary', label: 'Summary' },
  { key: 'momentum', label: 'Momentum' },
  { key: 'players', label: 'Players' },
  { key: 'post_match', label: 'Post-Match' },
];

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function AiInsightsPanel({ match, token, liveSeq = 0, edition = 1 }) {
  const matchId = match?.id;
  const isCompleted = match?.status === 'completed';

  const [mode, setMode] = useState('summary');
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const isGeneratingRef = useRef(false);
  const requestIdRef = useRef(0);
  const lastSyncedEditionRef = useRef(edition);

  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  const loadCached = useCallback(
    async ({ silent = false } = {}) => {
      if (!matchId || !token) return;
      if (silent && isGeneratingRef.current) return;

      const reqId = ++requestIdRef.current;
      if (!silent) {
        setIsLoading(true);
        setError('');
        setActionError('');
      }

      try {
        const res = await fetchCachedAiInsight(matchId, mode, token);
        // Ignore stale responses if a newer load or generation completed meanwhile
        if (reqId !== requestIdRef.current || (silent && isGeneratingRef.current)) return;
        setData(res);
      } catch (err) {
        if (reqId !== requestIdRef.current || silent) return;
        setError(err.message || 'Unable to load AI insights.');
      } finally {
        if (!silent && reqId === requestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [matchId, mode, token]
  );

  useEffect(() => {
    lastSyncedEditionRef.current = edition;
    loadCached({ silent: false });
  }, [loadCached, edition]);

  // Refresh verified live stats & cache status on new deliveries without calling Gemini
  useEffect(() => {
    if (!liveSeq || isLoading || isGeneratingRef.current) return;
    if (lastSyncedEditionRef.current !== edition) {
      lastSyncedEditionRef.current = edition;
    }
    loadCached({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSeq]);

  const handleGenerate = async (forceRefresh = false) => {
    const reqId = ++requestIdRef.current;
    setActionError('');
    setIsGenerating(true);
    try {
      const res = await generateAiInsight(matchId, { type: mode, forceRefresh }, token);
      if (reqId === requestIdRef.current) {
        setData(res);
      }
    } catch (err) {
      if (reqId === requestIdRef.current) {
        setActionError(err.message || 'Unable to generate AI insight right now.');
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setIsGenerating(false);
      }
    }
  };

  const source = data?.sourceSnapshot;
  const insightSource = data?.insightSnapshot || data?.sourceSnapshot;
  const isInsightBehindLive = Boolean(
    data?.insight &&
      source &&
      insightSource &&
      (insightSource.edition !== source.edition || insightSource.lastSeq < source.lastSeq)
  );
  const insight = data?.insight;
  const stats = data?.stats;
  const postMatchLocked = mode === 'post_match' && !isCompleted;

  return (
    <div className="space-y-5">
      {/* Mode Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
          {INSIGHT_MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                mode === m.key
                  ? 'bg-emerald-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => handleGenerate(Boolean(insight))}
          disabled={
            isLoading ||
            isGenerating ||
            !data?.hasSufficientData ||
            postMatchLocked ||
            !data?.configured
          }
          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-950/40 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
        >
          {isGenerating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Analyzing…</span>
            </>
          ) : insight ? (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Regenerate</span>
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              <span>Generate AI Insight</span>
            </>
          )}
        </button>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="space-y-4">
          <div className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        </div>
      )}

      {/* Load Error */}
      {!isLoading && error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center"
        >
          <AlertCircle className="mx-auto h-6 w-6 text-rose-400" />
          <p className="mt-2 text-sm text-rose-200">{error}</p>
          <button
            type="button"
            onClick={loadCached}
            className="mt-4 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Content */}
      {!isLoading && !error && data && (
        <>
          {/* Action Error (rate limit, timeout, unconfigured, invalid response) */}
          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{actionError}</span>
            </div>
          )}

          {/* AI Interpretation Card */}
          <section className="relative overflow-hidden rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-[#0b1f22] via-slate-900/95 to-[#08121d] p-5 shadow-xl sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  <Sparkles className="h-3 w-3" />
                  AI-Generated Insight
                </span>
                {data.cached && (
                  <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                    Cached
                  </span>
                )}
                {isInsightBehindLive && (
                  <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300 tabular-nums">
                    Insight @ Seq #{insightSource.lastSeq}
                  </span>
                )}
                {data.model && (
                  <span className="text-[11px] font-medium text-slate-500">{data.model}</span>
                )}
              </div>

              {data.generatedAt && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Clock className="h-3 w-3" />
                  {formatTime(data.generatedAt)}
                </span>
              )}
            </div>

            {/* Insufficient Data / Unconfigured / Post-match Lock / Empty States */}
            {!data.configured ? (
              <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
                Gemini AI is not configured yet on the backend. Verified match statistics are still
                shown below.
              </div>
            ) : postMatchLocked ? (
              <div className="mt-5 rounded-xl border border-slate-700/80 bg-slate-950/60 p-4 text-sm text-slate-300">
                Post-match summary unlocks once this match is marked completed. Try{' '}
                <strong className="text-emerald-300">Summary</strong>,{' '}
                <strong className="text-emerald-300">Momentum</strong>, or{' '}
                <strong className="text-emerald-300">Players</strong> while the match is live.
              </div>
            ) : !data.hasSufficientData ? (
              <div className="mt-5 rounded-xl border border-slate-700/80 bg-slate-950/60 p-4 text-sm text-slate-300">
                {data.insufficientReason ||
                  'Not enough deliveries yet to produce a reliable AI insight.'}
              </div>
            ) : !insight ? (
              <div className="mt-6 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-5 py-8 text-center">
                <Sparkles className="mx-auto h-7 w-7 text-emerald-400/80" />
                <p className="mt-3 text-sm font-semibold text-white">
                  Ready to analyze {source?.battingTeam} vs {source?.bowlingTeam}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Click <span className="font-semibold text-emerald-300">Generate AI Insight</span>{' '}
                  to analyze {source?.ballsAnalyzed} persisted deliveries (up to Seq #
                  {source?.lastSeq}).
                </p>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-white">
                    {insight.headline}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-200">{insight.summary}</p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {insight.sections?.map((sec) => (
                    <div
                      key={sec.title}
                      className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-4"
                    >
                      <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                        {sec.title}
                      </h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{sec.body}</p>
                    </div>
                  ))}
                </div>

                {insight.keyTakeaways?.length > 0 && (
                  <div className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                      Key Takeaways
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-xs text-slate-200">
                      {insight.keyTakeaways.map((point) => (
                        <li key={point} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <p className="border-t border-slate-800/80 pt-3 text-[11px] text-slate-500">
                  {insight.disclaimer} Insight generated from Edition #{insightSource?.edition},
                  Innings #{insightSource?.inningsNumber}, Score {insightSource?.totalRuns}/
                  {insightSource?.wickets} ({insightSource?.overs} ov), Seq #{insightSource?.lastSeq}{' '}
                  ({insightSource?.ballsAnalyzed} deliveries).
                  {isInsightBehindLive && source && (
                    <span className="text-amber-300/90">
                      {' '}
                      Live match is now at Seq #{source.lastSeq} ({source.totalRuns}/{source.wickets}
                      , {source.overs} ov).
                    </span>
                  )}
                </p>
              </div>
            )}
          </section>

          {/* Verified Match Statistics (Source of Truth) */}
          <section className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-200">
                <Database className="h-3 w-3 text-emerald-400" />
                Verified Match Stats (Source of Truth)
              </span>
              {source && (
                <span className="text-[11px] tabular-nums text-slate-400">
                  Live stats: {source.totalRuns}/{source.wickets} ({source.overs} ov) • Seq #
                  {source.lastSeq}
                </span>
              )}
            </div>

            {stats?.momentum && stats.momentum.sampleBalls > 0 && (
              <div className="mt-4 grid grid-cols-3 gap-2.5 text-center tabular-nums">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Last {stats.momentum.sampleBalls} Balls
                  </p>
                  <p className="mt-1 text-lg font-bold text-white">{stats.momentum.runs} runs</p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Boundaries
                  </p>
                  <p className="mt-1 text-lg font-bold text-emerald-400">
                    {stats.momentum.boundaries}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Wickets
                  </p>
                  <p className="mt-1 text-lg font-bold text-rose-400">{stats.momentum.wickets}</p>
                </div>
              </div>
            )}

            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              {/* Batting Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-slate-950/50">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Batter</th>
                      <th className="px-2 py-2 text-right">R</th>
                      <th className="px-2 py-2 text-right">B</th>
                      <th className="px-2 py-2 text-right">4s/6s</th>
                      <th className="px-3 py-2 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {stats?.batters?.length > 0 ? (
                      stats.batters.map((b) => (
                        <tr key={b.name}>
                          <td className="px-3 py-2 font-medium text-slate-200">
                            {b.name}
                            {!b.isOut && <span className="ml-1 text-emerald-400">*</span>}
                          </td>
                          <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                          <td className="px-2 py-2 text-right text-slate-400">{b.balls}</td>
                          <td className="px-2 py-2 text-right text-slate-400">
                            {b.fours}/{b.sixes}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-300">{b.strikeRate}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                          No batting data recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Bowling Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800/80 bg-slate-950/50">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Bowler</th>
                      <th className="px-2 py-2 text-right">O</th>
                      <th className="px-2 py-2 text-right">R</th>
                      <th className="px-2 py-2 text-right">W</th>
                      <th className="px-3 py-2 text-right">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {stats?.bowlers?.length > 0 ? (
                      stats.bowlers.map((bw) => (
                        <tr key={bw.name}>
                          <td className="px-3 py-2 font-medium text-slate-200">{bw.name}</td>
                          <td className="px-2 py-2 text-right text-slate-400">{bw.overs}</td>
                          <td className="px-2 py-2 text-right text-slate-300">{bw.runsConceded}</td>
                          <td className="px-2 py-2 text-right font-bold text-amber-300">
                            {bw.wickets}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-300">{bw.economy}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                          No bowling data recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
