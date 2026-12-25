import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Trash2,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import {
  deleteMyPrediction,
  fetchMatchPredictions,
  saveMatchPrediction,
} from '../../services/predictionService.js';

const CONFIDENCE_STYLES = {
  low: 'border-slate-700 bg-slate-800/80 text-slate-300',
  medium: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
  high: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  final: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
};

export default function PredictionPanel({ match, token, liveSeq = 0 }) {
  const matchId = match?.id;
  const homeTeam = match?.teams?.home;
  const awayTeam = match?.teams?.away;

  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Form state
  const [selectedWinner, setSelectedWinner] = useState('');
  const [predictedRuns, setPredictedRuns] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadPredictions = useCallback(
    async ({ silent = false, syncForm = false } = {}) => {
      if (!matchId || !token) return;
      if (silent) setIsRefreshing(true);
      else setIsLoading(true);
      setError('');

      try {
        const res = await fetchMatchPredictions(matchId, token);
        setData(res);
        if (syncForm) {
          setSelectedWinner(res.myPrediction?.predictedWinner || '');
          setPredictedRuns(
            res.myPrediction?.predictedTotalRuns !== null &&
              res.myPrediction?.predictedTotalRuns !== undefined
              ? String(res.myPrediction.predictedTotalRuns)
              : ''
          );
          setNote(res.myPrediction?.note || '');
        }
      } catch (err) {
        setError(err.message || 'Unable to load match predictions.');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [matchId, token]
  );

  // Initial load (hydrates form with existing prediction if any)
  useEffect(() => {
    loadPredictions({ syncForm: true });
  }, [loadPredictions]);

  // Refresh live win probability estimate silently as new deliveries arrive
  useEffect(() => {
    if (!liveSeq || !data) return;
    loadPredictions({ silent: true, syncForm: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSeq]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!selectedWinner) {
      setFormError('Please pick a winning team first.');
      return;
    }

    let parsedRuns = null;
    if (predictedRuns.trim() !== '') {
      const num = Number(predictedRuns);
      if (!Number.isInteger(num) || num < 0 || num > 600) {
        setFormError('Predicted total must be a whole number between 0 and 600.');
        return;
      }
      parsedRuns = num;
    }

    if (note.trim().length > 160) {
      setFormError('Note must not exceed 160 characters.');
      return;
    }

    setIsSaving(true);
    try {
      const res = await saveMatchPrediction(
        matchId,
        {
          predictedWinner: selectedWinner,
          predictedTotalRuns: parsedRuns,
          note: note.trim(),
        },
        token
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              estimate: res.estimate,
              community: res.community,
              myPrediction: res.prediction,
            }
          : prev
      );
      setFormSuccess(
        data?.myPrediction ? 'Your prediction has been updated.' : 'Prediction locked in!'
      );
    } catch (err) {
      setFormError(err.message || 'Unable to save prediction.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleWithdraw = async () => {
    setFormError('');
    setFormSuccess('');
    setIsDeleting(true);
    try {
      await deleteMyPrediction(matchId, token);
      setSelectedWinner('');
      setPredictedRuns('');
      setNote('');
      setFormSuccess('Your prediction has been withdrawn.');
      await loadPredictions({ silent: true, syncForm: false });
    } catch (err) {
      setFormError(err.message || 'Unable to withdraw prediction.');
    } finally {
      setIsDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-52 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        <div className="h-64 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center"
      >
        <AlertCircle className="mx-auto h-6 w-6 text-rose-400" />
        <p className="mt-2 text-sm text-rose-200">{error}</p>
        <button
          type="button"
          onClick={() => loadPredictions({ syncForm: true })}
          className="mt-4 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const estimate = data?.estimate;
  const community = data?.community || {
    totalVotes: 0,
    homeVotes: 0,
    awayVotes: 0,
    homePercentage: 0,
    awayPercentage: 0,
    averagePredictedRuns: null,
  };
  const myPrediction = data?.myPrediction;
  const isCompleted = data?.matchStatus === 'completed';

  return (
    <div className="space-y-5">
      {/* Card 1: Calculated Win Probability Estimate (or Actual Result) */}
      <section className="rounded-2xl border border-slate-800/90 bg-gradient-to-br from-slate-900/95 via-[#0c1624] to-[#08121d] p-5 shadow-xl sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {estimate?.isEstimate ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                <TrendingUp className="h-3 w-3" />
                Calculated Estimate
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Trophy className="h-3 w-3" />
                Actual Match Result
              </span>
            )}

            {estimate?.confidence && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  CONFIDENCE_STYLES[estimate.confidence] || CONFIDENCE_STYLES.low
                }`}
              >
                {estimate.confidence === 'final' ? 'Final' : `${estimate.confidence} confidence`}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => loadPredictions({ silent: true, syncForm: false })}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/70 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Dual Win Probability Bar */}
        <div className="mt-5">
          <div className="flex items-end justify-between gap-4 tabular-nums">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                {estimate?.homeTeam || homeTeam?.name}
              </p>
              <p className="text-3xl font-black text-white sm:text-4xl">
                {estimate?.homeWinProbability ?? 50}%
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                {estimate?.awayTeam || awayTeam?.name}
              </p>
              <p className="text-3xl font-black text-white sm:text-4xl">
                {estimate?.awayWinProbability ?? 50}%
              </p>
            </div>
          </div>

          <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-full bg-slate-800 p-0.5">
            <div
              className="h-full rounded-l-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-500"
              style={{ width: `${estimate?.homeWinProbability ?? 50}%` }}
            />
            <div
              className="h-full rounded-r-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-500"
              style={{ width: `${estimate?.awayWinProbability ?? 50}%` }}
            />
          </div>
        </div>

        {/* Projected Score & Factors */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              {isCompleted ? 'Final Outcome' : 'Projected / Par Score'}
            </p>
            {isCompleted ? (
              <p className="mt-1 text-sm font-semibold text-amber-300">
                {estimate?.actualResult || 'Match completed'}
              </p>
            ) : (
              <p className="mt-1 text-lg font-bold tabular-nums text-white">
                {estimate?.projectedTotal ?? '—'}{' '}
                <span className="text-xs font-normal text-slate-400">
                  (par {estimate?.parScore ?? '—'})
                </span>
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
              Fan Poll Average Total
            </p>
            <p className="mt-1 text-lg font-bold tabular-nums text-white">
              {community.averagePredictedRuns !== null ? `${community.averagePredictedRuns} runs` : '—'}
              <span className="ml-2 text-xs font-normal text-slate-400">
                ({community.totalVotes} vote{community.totalVotes === 1 ? '' : 's'})
              </span>
            </p>
          </div>
        </div>

        {estimate?.factors?.length > 0 && (
          <ul className="mt-4 space-y-1.5 border-t border-slate-800/80 pt-3.5 text-xs text-slate-300">
            {estimate.factors.map((factor) => (
              <li key={factor} className="flex items-start gap-2">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span>{factor}</span>
              </li>
            ))}
          </ul>
        )}

        <p className="mt-3 text-[11px] text-slate-500">
          {estimate?.isEstimate
            ? `Disclaimer: ${estimate.methodology} Estimates are not guaranteed match outcomes.`
            : estimate?.methodology}
        </p>
      </section>

      {/* Card 2: Fan Prediction Form & Community Poll */}
      <section className="rounded-2xl border border-slate-800/90 bg-slate-900/70 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white">Your Match Prediction</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {isCompleted
                ? 'Predictions are closed because this match is complete.'
                : 'Pick your winner and optionally forecast the innings total.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-300">
            <Users className="h-3 w-3 text-emerald-400" />
            {community.totalVotes} fan pick{community.totalVotes === 1 ? '' : 's'}
          </span>
        </div>

        {myPrediction && isCompleted && (
          <div
            className={`mt-4 flex items-center justify-between rounded-xl border px-4 py-3 text-xs font-semibold ${
              myPrediction.status === 'correct'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : myPrediction.status === 'incorrect'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
            }`}
          >
            <span>Your pick: {myPrediction.predictedWinner}</span>
            <span className="uppercase tracking-wider">{myPrediction.status}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* Team Pick Buttons with Community Percentage */}
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                team: homeTeam,
                votes: community.homeVotes,
                pct: community.homePercentage,
                accent: 'emerald',
              },
              {
                team: awayTeam,
                votes: community.awayVotes,
                pct: community.awayPercentage,
                accent: 'amber',
              },
            ].map(({ team, votes, pct, accent }) => {
              const isSelected = selectedWinner === team?.name;
              const selectedStyles =
                accent === 'emerald'
                  ? 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-500/25'
                  : 'border-amber-400 bg-amber-500/15 ring-2 ring-amber-500/25';

              return (
                <button
                  key={team?.name}
                  type="button"
                  disabled={isCompleted}
                  onClick={() => setSelectedWinner(team?.name || '')}
                  className={`flex flex-col items-start rounded-xl border p-4 text-left transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-65 ${
                    isSelected
                      ? selectedStyles
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">{team?.name}</span>
                    <span className="text-xs font-extrabold tabular-nums text-slate-200">
                      {pct}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        accent === 'emerald' ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="mt-1.5 text-[11px] text-slate-400">
                    {votes} vote{votes === 1 ? '' : 's'}
                  </span>
                </button>
              );
            })}
          </div>

          {!isCompleted && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="pred-runs"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Predicted total runs <span className="text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="pred-runs"
                    type="number"
                    min="0"
                    max="600"
                    step="1"
                    value={predictedRuns}
                    onChange={(e) => setPredictedRuns(e.target.value)}
                    placeholder={`e.g. ${estimate?.parScore ?? 45}`}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pred-note"
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Quick rationale <span className="text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="pred-note"
                    type="text"
                    maxLength={160}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Why will they win?"
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>{formError}</span>
                </div>
              )}

              {formSuccess && (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{formSuccess}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
                >
                  {isSaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{myPrediction ? 'Update prediction' : 'Submit prediction'}</span>
                </button>

                {myPrediction && (
                  <button
                    type="button"
                    onClick={handleWithdraw}
                    disabled={isDeleting}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-60 cursor-pointer"
                  >
                    {isDeleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>Withdraw</span>
                  </button>
                )}
              </div>
            </>
          )}
        </form>
      </section>
    </div>
  );
}
