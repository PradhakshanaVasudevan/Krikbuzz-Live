import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveWebSocketUrl } from '../services/config.js';

const INITIAL_RETRY_MS = 1000;
const MAX_RETRY_MS = 15000;

/**
 * Shared native WebSocket hook for /ws handling BOTH live match score updates
 * and isolated match fan chat subscriptions over a single connection.
 */
export function useMatchSocket({
  matchId,
  token,
  enabled = true,
  chatEnabled = true,
  getLastSeq,
  onBall,
  onReplay,
  onChatMessage,
  onChatDeleted,
  onChatAck,
  onChatError,
}) {
  const [status, setStatus] = useState('connecting');
  const [lastError, setLastError] = useState('');

  const socketRef = useRef(null);
  const callbacksRef = useRef({
    getLastSeq,
    onBall,
    onReplay,
    onChatMessage,
    onChatDeleted,
    onChatAck,
    onChatError,
    chatEnabled,
  });

  useEffect(() => {
    callbacksRef.current = {
      getLastSeq,
      onBall,
      onReplay,
      onChatMessage,
      onChatDeleted,
      onChatAck,
      onChatError,
      chatEnabled,
    };
  }, [getLastSeq, onBall, onReplay, onChatMessage, onChatDeleted, onChatAck, onChatError, chatEnabled]);

  useEffect(() => {
    if (!enabled || !matchId || !token) {
      setStatus('closed');
      return undefined;
    }

    const wsUrl = resolveWebSocketUrl();
    if (!wsUrl) {
      setStatus('fallback');
      setLastError('WebSocket endpoint is not configured');
      return undefined;
    }

    let cancelled = false;
    let socket = null;
    let retryTimer = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;

      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        // Authenticate via Sec-WebSocket-Protocol so the JWT stays out of URLs & proxy logs
        socket = new WebSocket(wsUrl, ['krikbuzz-v1', `bearer.${token}`]);
        socketRef.current = socket;
      } catch {
        setStatus('fallback');
        setLastError('Unable to open WebSocket connection');
        return;
      }

      socket.addEventListener('open', () => {
        if (cancelled) {
          socket.close(1000, 'Component unmounted');
          return;
        }
        attempt = 0;
        setLastError('');
        setStatus('live');

        const since = callbacksRef.current.getLastSeq?.() ?? 0;
        socket.send(
          JSON.stringify({
            type: 'subscribe',
            matchId,
            since,
          })
        );

        if (callbacksRef.current.chatEnabled) {
          socket.send(
            JSON.stringify({
              type: 'chat_subscribe',
              matchId,
            })
          );
        }
      });

      socket.addEventListener('message', (event) => {
        if (cancelled) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (payload.type) {
          case 'ball':
            callbacksRef.current.onBall?.(payload);
            break;
          case 'replay':
            callbacksRef.current.onReplay?.(payload);
            break;
          case 'chat_message':
            callbacksRef.current.onChatMessage?.(payload);
            break;
          case 'chat_deleted':
            callbacksRef.current.onChatDeleted?.(payload);
            break;
          case 'chat_ack':
            callbacksRef.current.onChatAck?.(payload);
            break;
          case 'chat_error':
            callbacksRef.current.onChatError?.(payload);
            break;
          case 'error':
            if (payload.error) setLastError(payload.error);
            break;
          default:
            break;
        }
      });

      socket.addEventListener('error', () => {
        if (cancelled) return;
        setLastError('Real-time connection interrupted');
      });

      socket.addEventListener('close', (event) => {
        if (socketRef.current === socket) {
          socketRef.current = null;
        }
        if (cancelled) return;

        if (event.code === 1000) {
          setStatus('closed');
          return;
        }

        attempt += 1;
        const delay = Math.min(INITIAL_RETRY_MS * 2 ** (attempt - 1), MAX_RETRY_MS);
        setStatus(attempt >= 2 ? 'fallback' : 'reconnecting');

        retryTimer = window.setTimeout(() => {
          connect();
        }, delay);
      });
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) {
        window.clearTimeout(retryTimer);
      }
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        try {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'unsubscribe', matchId }));
            if (callbacksRef.current.chatEnabled) {
              socket.send(JSON.stringify({ type: 'chat_unsubscribe', matchId }));
            }
          }
          socket.close(1000, 'Navigated away');
        } catch {
          // Ignore close errors during unmount
        }
      }
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [enabled, matchId, token]);

  const sendChatMessage = useCallback(
    ({ content, clientMessageId }) => {
      const ws = socketRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !matchId) {
        return false;
      }
      try {
        ws.send(
          JSON.stringify({
            type: 'chat_send',
            matchId,
            content,
            clientMessageId,
          })
        );
        return true;
      } catch {
        return false;
      }
    },
    [matchId]
  );

  return { status, lastError, sendChatMessage };
}
