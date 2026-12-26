import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Layers, MessageCircle, MessageSquareText, Radio, RefreshCw, Sparkles, TrendingUp, WifiOff } from 'lucide-react';
import Navbar from '../components/layout/Navbar.jsx';
import ScoreboardHeader from '../components/match/ScoreboardHeader.jsx';
import OverSummary from '../components/match/OverSummary.jsx';
import CommentaryFeed from '../components/match/CommentaryFeed.jsx';
import PredictionPanel from '../components/match/PredictionPanel.jsx';
import ChatPanel from '../components/match/ChatPanel.jsx';
import AiInsightsPanel from '../components/match/AiInsightsPanel.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import { fetchMatchBallsSince, fetchMatchDetails } from '../services/matchService.js';

const CONNECTION_BADGES = {
  live: {
    label: 'Live WS',
    icon: Radio,
    className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    pulse: true,
  },
  connecting: {
    label: 'Connecting…',
    icon: RefreshCw,
    className: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    spin: true,
  },
  reconnecting: {
    label: 'Reconnecting…',
    icon: RefreshCw,
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    spin: true,
  },
  fallback: {
    label: 'HTTP fallback',
    icon: WifiOff,
    className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  },
  closed: {
    label: 'Offline',
    icon: WifiOff,
    className: 'border-slate-700 bg-slate-900 text-slate-400',
  },
};

export default function MatchCentrePage() {
  const { id } = useParams();
  const { token, user } = useAuth();

  const [match, setMatch] = useState(null);
  const [inningsList, setInningsList] = useState([]);
  const [balls, setBalls] = useState([]);
  const [selectedInnings, setSelectedInnings] = useState(null);
  const [activeTab, setActiveTab] = useState('commentary');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');

  const lastSeqRef = useRef(0);
  const editionRef = useRef(null);
  const currentInningsRef = useRef(null);
  const chatEventsRef = useRef(null);

  const loadFullMatch = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError('');

      try {
        const data = await fetchMatchDetails(id);
        setMatch(data.match);
        setInningsList(data.innings || []);
        const nextBalls = data.balls || [];
        setBalls(nextBalls);

        editionRef.current = data.match?.edition ?? 1;
        currentInningsRef.current = data.match?.currentInnings ?? 1;
        lastSeqRef.current = Math.max(
          data.match?.lastSeq || 0,
          ...nextBalls.map((b) => b.seq || 0),
          0
        );
        setSelectedInnings((prev) =>
          prev && (data.innings || []).some((i) => i.inningsNumber === prev)
            ? prev
            : data.match?.currentInnings || 1
        );
      } catch (err) {
        setError(err.message || 'Unable to load match details.');
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [id]
  );

  const mergeIncomingBalls = useCallback(
    (incoming = []) => {
      if (!Array.isArray(incoming) || incoming.length === 0) return;

      const latest = incoming[incoming.length - 1];

      // Refresh full snapshot when edition loops or a new innings starts
      if (
        (editionRef.current && latest.edition !== editionRef.current) ||
        (currentInningsRef.current && latest.inningsNumber !== currentInningsRef.current)
      ) {
        loadFullMatch({ silent: true });
        return;
      }

      lastSeqRef.current = Math.max(lastSeqRef.current, latest.seq);
      setBalls((prev) => {
        const seen = new Set(prev.map((b) => b.seq));
        const unique = incoming.filter((b) => !seen.has(b.seq));
        if (unique.length === 0) return prev;
        return [...prev, ...unique].sort((a, b) => a.seq - b.seq);
      });

      const snap = latest.scoreSnapshot;
      if (snap) {
        setInningsList((prev) =>
          prev.map((inn) =>
            inn.inningsNumber === latest.inningsNumber
              ? {
                  ...inn,
                  totalRuns: snap.totalRuns,
                  wickets: snap.wickets,
                  legalBalls: snap.legalBalls,
                  overs: snap.overs,
                  runRate: snap.runRate,
                }
              : inn
          )
        );
        setMatch((prev) =>
          prev
            ? {
                ...prev,
                lastSeq: Math.max(prev.lastSeq || 0, latest.seq),
              }
            : prev
        );
      }
    },
    [loadFullMatch]
  );

  const handleWsBall = useCallback(
    (payload) => {
      if (!payload?.ball) return;

      if (payload.transition === 'match_looped' || payload.transition === 'innings_2_started') {
        loadFullMatch({ silent: true });
        return;
      }

      mergeIncomingBalls([payload.ball]);

      if (payload.innings) {
        setInningsList((prev) => {
          const exists = prev.some((i) => i.inningsNumber === payload.innings.inningsNumber);
          if (!exists) return [...prev, payload.innings];
          return prev.map((i) =>
            i.inningsNumber === payload.innings.inningsNumber ? payload.innings : i
          );
        });
      }

      if (payload.match) {
        editionRef.current = payload.match.edition;
        currentInningsRef.current = payload.match.currentInnings;
        setMatch(payload.match);
      }
    },
    [loadFullMatch, mergeIncomingBalls]
  );

  const handleWsReplay = useCallback(
    (payload) => {
      if (Array.isArray(payload?.balls) && payload.balls.length > 0) {
        mergeIncomingBalls(payload.balls);
      }
    },
    [mergeIncomingBalls]
  );

  const getLastSeq = useCallback(() => lastSeqRef.current, []);

  const handleChatMessage = useCallback((payload) => {
    chatEventsRef.current?.onMessage?.(payload);
  }, []);

  const handleChatDeleted = useCallback((payload) => {
    chatEventsRef.current?.onDeleted?.(payload);
  }, []);

  const handleChatAck = useCallback((payload) => {
    chatEventsRef.current?.onAck?.(payload);
  }, []);

  const handleChatError = useCallback((payload) => {
    chatEventsRef.current?.onError?.(payload);
  }, []);

  // Single shared native WebSocket connection for BOTH live scores and isolated fan chat
  const { status: wsStatus, sendChatMessage } = useMatchSocket({
    matchId: id,
    token,
    enabled: Boolean(match),
    chatEnabled: true,
    getLastSeq,
    onBall: handleWsBall,
    onReplay: handleWsReplay,
    onChatMessage: handleChatMessage,
    onChatDeleted: handleChatDeleted,
    onChatAck: handleChatAck,
    onChatError: handleChatError,
  });

  // Fallback HTTP replay ONLY when WebSocket is degraded/unavailable
  const syncFallback = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const data = await fetchMatchBallsSince(id, lastSeqRef.current);
      if (Array.isArray(data?.balls) && data.balls.length > 0) {
        mergeIncomingBalls(data.balls);
      }
    } catch {
      // Tolerate transient fallback errors
    } finally {
      setIsRefreshing(false);
    }
  }, [id, mergeIncomingBalls]);

  useEffect(() => {
    loadFullMatch();
  }, [loadFullMatch]);

  useEffect(() => {
    if (!match || match.status !== 'live') return undefined;
    if (wsStatus !== 'fallback' && wsStatus !== 'reconnecting') return undefined;

    const timer = window.setInterval(() => {
      syncFallback();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [match, wsStatus, syncFallback]);

  const activeInnings = useMemo(() => {
    if (!inningsList.length) return null;
    return (
      inningsList.find((i) => i.inningsNumber === selectedInnings) ||
      inningsList[inningsList.length - 1]
    );
  }, [inningsList, selectedInnings]);

  const filteredBalls = useMemo(() => {
    if (!activeInnings) return balls;
    return balls.filter((b) => b.inningsNumber === activeInnings.inningsNumber);
  }, [activeInnings, balls]);

  const badge = CONNECTION_BADGES[wsStatus] || CONNECTION_BADGES.connecting;
  const BadgeIcon = badge.icon;

  return (
    <div className="min-h-screen bg-[#070d16] text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-9">
        <div className="mb-5 flex items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 transition hover:text-emerald-300"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to matches</span>
          </Link>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${badge.className}`}
          >
            <BadgeIcon
              className={`h-3 w-3 ${badge.pulse ? 'animate-pulse' : ''} ${
                badge.spin ? 'animate-spin' : ''
              }`}
            />
            {badge.label}
          </span>
        </div>

        {/* Loading State */}
        {isLoading && (
          <div className="space-y-4">
            <div className="h-64 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
            <div className="h-12 w-64 animate-pulse rounded-xl bg-slate-900/60" />
            <div className="h-72 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
          </div>
        )}

        {/* Error State */}
        {!isLoading && error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center"
          >
            <AlertCircle className="mx-auto h-7 w-7 text-rose-400" />
            <h1 className="mt-3 text-lg font-semibold text-white">Could not load match</h1>
            <p className="mt-1 text-sm text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => loadFullMatch()}
              className="mt-5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Match Content */}
        {!isLoading && !error && match && (
          <div className="space-y-6">
            <ScoreboardHeader
              match={match}
              activeInnings={activeInnings}
              inningsList={inningsList}
              onRefresh={() => loadFullMatch({ silent: true })}
              isRefreshing={isRefreshing}
            />

            {/* Innings Switcher & View Tabs */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              {inningsList.length > 0 && (
                <div className="inline-flex flex-wrap gap-2">
                  {inningsList.map((inn) => (
                    <button
                      key={inn.inningsNumber}
                      type="button"
                      onClick={() => setSelectedInnings(inn.inningsNumber)}
                      className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                        activeInnings?.inningsNumber === inn.inningsNumber
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      {inn.battingTeam} {inn.totalRuns}/{inn.wickets} ({inn.overs})
                    </button>
                  ))}
                </div>
              )}

              <div className="inline-flex self-start rounded-xl border border-slate-800 bg-slate-900/80 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('commentary')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'commentary'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  Commentary
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('overs')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'overs'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Overs
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('predictions')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'predictions'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5" />
                  Predictions
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'chat'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  Chat
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('ai')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === 'ai'
                      ? 'bg-emerald-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Insights
                </button>
              </div>
            </div>

            {activeTab === 'commentary' && <CommentaryFeed balls={filteredBalls} />}
            {activeTab === 'overs' && <OverSummary balls={filteredBalls} />}
            {activeTab === 'predictions' && (
              <PredictionPanel match={match} token={token} liveSeq={match.lastSeq || 0} />
            )}
            {activeTab === 'chat' && (
              <ChatPanel
                matchId={match.id}
                token={token}
                currentUser={user}
                wsStatus={wsStatus}
                sendChatViaWs={sendChatMessage}
                chatEventsRef={chatEventsRef}
              />
            )}
            {activeTab === 'ai' && (
              <AiInsightsPanel
                match={match}
                token={token}
                liveSeq={match.lastSeq || 0}
                edition={match.edition || 1}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
