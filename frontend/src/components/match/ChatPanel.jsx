import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
  Shield,
  Trash2,
} from 'lucide-react';
import {
  deleteChatMessageAdmin,
  fetchChatHistory,
  sendChatMessageHttp,
} from '../../services/chatService.js';

const MAX_LENGTH = 300;

function generateClientId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatMessageTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function ChatPanel({
  matchId,
  token,
  currentUser,
  wsStatus,
  sendChatViaWs,
  chatEventsRef,
}) {
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [error, setError] = useState('');

  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [moderatingId, setModeratingId] = useState('');

  const endRef = useRef(null);
  const shouldScrollRef = useRef(true);

  const upsertMessage = useCallback((incoming) => {
    if (!incoming?.id) return;
    setMessages((prev) => {
      // Match by persisted id OR optimistic clientMessageId
      const existingIdx = prev.findIndex(
        (m) =>
          (m.id && m.id === incoming.id) ||
          (incoming.clientMessageId &&
            m.clientMessageId &&
            m.clientMessageId === incoming.clientMessageId)
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = { ...incoming, deliveryState: 'sent' };
        return next;
      }
      return [...prev, { ...incoming, deliveryState: 'sent' }];
    });
  }, []);

  const loadHistory = useCallback(
    async ({ before = null } = {}) => {
      if (!matchId || !token) return;
      if (before) setIsLoadingOlder(true);
      else setIsLoading(true);
      setError('');

      try {
        const data = await fetchChatHistory(matchId, token, { limit: 50, before });
        const incoming = Array.isArray(data?.messages) ? data.messages : [];

        if (before) {
          shouldScrollRef.current = false;
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const uniqueOlder = incoming.filter((m) => !seen.has(m.id));
            return [...uniqueOlder, ...prev];
          });
        } else {
          shouldScrollRef.current = true;
          setMessages(incoming.map((m) => ({ ...m, deliveryState: 'sent' })));
        }
        setHasMore(Boolean(data?.hasMore));
        setNextBefore(data?.nextBefore || null);
      } catch (err) {
        setError(err.message || 'Unable to load chat messages.');
      } finally {
        setIsLoading(false);
        setIsLoadingOlder(false);
      }
    },
    [matchId, token]
  );

  // Load initial history
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Register live chat event handlers on the shared WebSocket hub ref
  useEffect(() => {
    if (!chatEventsRef) return undefined;

    chatEventsRef.current = {
      onMessage: (payload) => {
        if (payload?.matchId !== matchId || !payload?.message) return;
        shouldScrollRef.current = true;
        upsertMessage(payload.message);
      },
      onDeleted: (payload) => {
        if (payload?.matchId !== matchId || !payload?.message?.id) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.message.id ? { ...payload.message, deliveryState: 'sent' } : m
          )
        );
      },
      onAck: (payload) => {
        if (payload?.matchId !== matchId || !payload?.message) return;
        upsertMessage(payload.message);
        setIsSending(false);
      },
      onError: (payload) => {
        if (payload?.matchId && payload.matchId !== matchId) return;
        setSendError(payload?.error || 'Failed to deliver message.');
        setIsSending(false);
        if (payload?.clientMessageId) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientMessageId === payload.clientMessageId
                ? { ...m, deliveryState: 'failed', errorText: payload.error }
                : m
            )
          );
        }
      },
    };

    return () => {
      chatEventsRef.current = null;
    };
  }, [chatEventsRef, matchId, upsertMessage]);

  useEffect(() => {
    if (shouldScrollRef.current && endRef.current) {
      endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length]);

  const dispatchMessage = async (content, existingClientId = null) => {
    const trimmed = content.trim();
    if (!trimmed) {
      setSendError('Message cannot be empty.');
      return;
    }
    if (trimmed.length > MAX_LENGTH) {
      setSendError(`Message must not exceed ${MAX_LENGTH} characters.`);
      return;
    }

    setSendError('');
    setIsSending(true);
    shouldScrollRef.current = true;

    const clientMessageId = existingClientId || generateClientId();

    const optimistic = {
      id: existingClientId ? undefined : `temp-${clientMessageId}`,
      matchId,
      userId: currentUser?.id,
      userName: currentUser?.name || 'You',
      userRole: currentUser?.role || 'fan',
      content: trimmed,
      clientMessageId,
      isDeleted: false,
      createdAt: new Date().toISOString(),
      deliveryState: 'sending',
    };

    setMessages((prev) => {
      if (existingClientId) {
        return prev.map((m) =>
          m.clientMessageId === existingClientId
            ? { ...m, deliveryState: 'sending', errorText: '' }
            : m
        );
      }
      return [...prev, optimistic];
    });

    // Prefer live native WebSocket; fall back seamlessly to REST POST when WS is unavailable
    const sentOverWs =
      wsStatus === 'live' && typeof sendChatViaWs === 'function'
        ? sendChatViaWs({ content: trimmed, clientMessageId })
        : false;

    if (sentOverWs) {
      // Safety unlock in case ack is delayed
      window.setTimeout(() => setIsSending(false), 1200);
      return;
    }

    try {
      const res = await sendChatMessageHttp(matchId, { content: trimmed, clientMessageId }, token);
      if (res?.message) {
        upsertMessage(res.message);
      }
    } catch (err) {
      setSendError(err.message || 'Unable to send message.');
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? { ...m, deliveryState: 'failed', errorText: err.message }
            : m
        )
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const content = draft;
    if (!content.trim()) {
      setSendError('Please enter a message before sending.');
      return;
    }
    setDraft('');
    await dispatchMessage(content);
  };

  const handleDeleteMessage = async (messageId) => {
    setModeratingId(messageId);
    setSendError('');
    try {
      const res = await deleteChatMessageAdmin(matchId, messageId, token);
      if (res?.message) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...res.message, deliveryState: 'sent' } : m))
        );
      }
    } catch (err) {
      setSendError(err.message || 'Unable to remove message.');
    } finally {
      setModeratingId('');
    }
  };

  const isAdmin = currentUser?.role === 'admin';
  const charsLeft = MAX_LENGTH - draft.length;

  return (
    <section className="flex h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/70 shadow-xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageCircle className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-white">Live Fan Chat</h2>
        </div>
        <span className="text-[11px] font-medium text-slate-400">
          {wsStatus === 'live' ? 'Real-time via /ws' : 'HTTP fallback active'}
        </span>
      </div>

      {/* Messages Area */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {isLoading && (
          <div className="space-y-3">
            {[1, 2, 3].map((k) => (
              <div key={k} className="h-14 w-3/4 animate-pulse rounded-xl bg-slate-800/70" />
            ))}
          </div>
        )}

        {!isLoading && error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-center">
            <AlertCircle className="mx-auto h-5 w-5 text-rose-400" />
            <p className="mt-1.5 text-xs text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => loadHistory()}
              className="mt-3 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !error && hasMore && (
          <div className="text-center">
            <button
              type="button"
              onClick={() => loadHistory({ before: nextBefore })}
              disabled={isLoadingOlder}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-300 disabled:opacity-50 cursor-pointer"
            >
              {isLoadingOlder && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>Load older messages</span>
            </button>
          </div>
        )}

        {!isLoading && !error && messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center py-10 text-center">
            <MessageCircle className="h-8 w-8 text-slate-600" />
            <p className="mt-3 text-sm font-medium text-slate-300">No messages yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Start the conversation about the match!
            </p>
          </div>
        )}

        {!isLoading &&
          messages.map((msg) => {
            const isOwn = msg.userId && currentUser?.id && String(msg.userId) === String(currentUser.id);
            const isFailed = msg.deliveryState === 'failed';
            const isPending = msg.deliveryState === 'sending';
            const canModerate = isAdmin && !msg.isDeleted && msg.id && !String(msg.id).startsWith('temp-');

            return (
              <div
                key={msg.id || msg.clientMessageId}
                className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-sm sm:max-w-[75%] ${
                    msg.isDeleted
                      ? 'border-slate-800 bg-slate-900/50 text-slate-500 italic'
                      : isFailed
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-100'
                        : isOwn
                          ? 'border-emerald-500/30 bg-emerald-500/15 text-slate-100'
                          : 'border-slate-800 bg-slate-950/75 text-slate-100'
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`font-semibold ${isOwn ? 'text-emerald-300' : 'text-slate-300'}`}>
                      {isOwn ? 'You' : msg.userName}
                    </span>
                    {msg.userRole === 'admin' && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                        <Shield className="h-2.5 w-2.5" />
                        Admin
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500">
                      {formatMessageTime(msg.createdAt)}
                    </span>

                    {canModerate && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMessage(msg.id)}
                        disabled={moderatingId === msg.id}
                        aria-label="Remove message"
                        title="Remove message (Admin)"
                        className="ml-1 text-slate-500 transition hover:text-rose-400 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  <p className="break-words leading-relaxed">{msg.content}</p>

                  {isPending && (
                    <p className="mt-1 text-[10px] text-slate-400">Sending...</p>
                  )}

                  {isFailed && (
                    <div className="mt-1.5 flex items-center gap-2 text-[10px] text-rose-300">
                      <span>Failed to send</span>
                      <button
                        type="button"
                        onClick={() => dispatchMessage(msg.content, msg.clientMessageId)}
                        className="inline-flex items-center gap-0.5 font-semibold underline hover:text-white cursor-pointer"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Retry
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-800/80 bg-slate-950/60 p-3 sm:p-4"
      >
        {sendError && (
          <div
            role="alert"
            className="mb-2.5 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>{sendError}</span>
          </div>
        )}

        <div className="flex items-end gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (sendError) setSendError('');
              }}
              maxLength={MAX_LENGTH}
              placeholder="Say something about the match..."
              className="w-full rounded-xl border border-slate-700/80 bg-slate-900 py-2.5 pl-3.5 pr-14 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
            <span
              className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] tabular-nums ${
                charsLeft < 30 ? 'text-amber-400' : 'text-slate-500'
              }`}
            >
              {charsLeft}
            </span>
          </div>

          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
      </form>
    </section>
  );
}
