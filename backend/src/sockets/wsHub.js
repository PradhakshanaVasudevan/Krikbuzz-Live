import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { WebSocket, WebSocketServer } from 'ws';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Match } from '../models/Match.js';
import { getBallsSince } from '../services/matchService.js';
import { sendChatMessage } from '../services/chatService.js';

const HEARTBEAT_INTERVAL_MS = 30000;
const MAX_PAYLOAD_BYTES = 16 * 1024; // 16 KB max incoming frame

function writeUpgradeError(socket, statusCode, reason) {
  const body = JSON.stringify({ error: reason });
  socket.write(
    `HTTP/1.1 ${statusCode} ${reason}\r\n` +
      'Content-Type: application/json\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      'Connection: close\r\n\r\n' +
      body
  );
  socket.destroy();
}

function safeSend(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

const WS_SUBPROTOCOL = 'krikbuzz-v1';

function extractToken(reqUrl, req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  // Prefer Sec-WebSocket-Protocol (`krikbuzz-v1, bearer.<jwt>`) so browser JWTs
  // stay out of upgrade URLs and proxy/CDN access logs.
  const protoHeader = req.headers['sec-websocket-protocol'];
  if (typeof protoHeader === 'string' && protoHeader.trim()) {
    const entries = protoHeader.split(',').map((p) => p.trim());
    const bearerEntry = entries.find((entry) => entry.startsWith('bearer.'));
    if (bearerEntry) {
      return bearerEntry.slice(7).trim();
    }
  }

  // Fallback for clients/tools passing ?token=<jwt>
  const queryToken = reqUrl.searchParams.get('token');
  if (queryToken && queryToken.trim()) {
    return queryToken.trim();
  }

  return '';
}

function isOriginAllowed(origin) {
  // Allow non-browser clients (CLI, server-to-server, automated tests)
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  return env.clientOrigins.includes(normalized);
}

/**
 * Native WebSocket hub mounted at /ws using the `ws` package.
 * Handles JWT authentication, Origin validation, match subscriptions,
 * sequence-based replay, heartbeat monitoring, and live ball broadcasting.
 */
class MatchWebSocketHub {
  constructor() {
    this.wss = null;
    this.server = null;
    this.upgradeHandler = null;
    this.heartbeatTimer = null;
    // Live match score rooms: matchId -> Set<WebSocket>
    this.rooms = new Map();
    // WebSocket -> Set<matchId>
    this.clientRooms = new Map();
    // Isolated fan chat rooms: matchId -> Set<WebSocket> (never blocks score broadcasts)
    this.chatRooms = new Map();
    // WebSocket -> Set<matchId>
    this.clientChatRooms = new Map();
  }

  attach(httpServer, { path = '/ws', heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS } = {}) {
    if (this.wss) {
      return this;
    }

    this.server = httpServer;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
      // Never echo bearer.<jwt> back in Sec-WebSocket-Protocol response header
      handleProtocols: (protocols) => (protocols.has(WS_SUBPROTOCOL) ? WS_SUBPROTOCOL : false),
    });

    this.upgradeHandler = async (req, socket, head) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        if (reqUrl.pathname !== path) {
          return;
        }

        // 1. Validate browser Origin against configured CORS allowlist
        if (!isOriginAllowed(req.headers.origin)) {
          writeUpgradeError(socket, 403, 'Forbidden');
          return;
        }

        // 2. Authenticate JWT from ?token= query param or Authorization: Bearer header
        const token = extractToken(reqUrl, req);
        if (!token) {
          writeUpgradeError(socket, 401, 'Unauthorized');
          return;
        }

        let payload;
        try {
          payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
        } catch {
          writeUpgradeError(socket, 401, 'Unauthorized');
          return;
        }

        if (!payload?.sub) {
          writeUpgradeError(socket, 401, 'Unauthorized');
          return;
        }

        const user = await User.findById(payload.sub);
        if (!user) {
          writeUpgradeError(socket, 401, 'Unauthorized');
          return;
        }

        // 3. Complete WebSocket handshake
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          ws.user = user.toPublicJSON();
          ws.isAlive = true;
          this.wss.emit('connection', ws, req);
        });
      } catch {
        if (!socket.destroyed) {
          writeUpgradeError(socket, 500, 'Internal Server Error');
        }
      }
    };

    this.server.on('upgrade', this.upgradeHandler);

    this.wss.on('connection', (ws) => {
      this.clientRooms.set(ws, new Set());
      this.clientChatRooms.set(ws, new Set());

      safeSend(ws, {
        type: 'connected',
        user: ws.user,
        timestamp: new Date().toISOString(),
      });

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (raw) => {
        this.handleMessage(ws, raw).catch(() => {
          safeSend(ws, { type: 'error', error: 'Failed to process message' });
        });
      });

      ws.on('close', () => {
        this.removeClient(ws);
      });

      ws.on('error', () => {
        this.removeClient(ws);
      });
    });

    // Heartbeat to detect and clean up stale/dead connections
    this.heartbeatTimer = setInterval(() => {
      if (!this.wss) return;
      for (const ws of this.wss.clients) {
        if (ws.isAlive === false) {
          this.removeClient(ws);
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          this.removeClient(ws);
          ws.terminate();
        }
      }
    }, heartbeatIntervalMs);

    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }

    return this;
  }

  async handleMessage(ws, raw) {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      safeSend(ws, { type: 'error', error: 'Invalid JSON payload' });
      return;
    }

    if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
      safeSend(ws, { type: 'error', error: 'Message must include a string "type" field' });
      return;
    }

    switch (message.type) {
      case 'ping':
        safeSend(ws, { type: 'pong', timestamp: new Date().toISOString() });
        return;

      case 'subscribe':
        await this.handleSubscribe(ws, message);
        return;

      case 'unsubscribe':
        this.handleUnsubscribe(ws, message);
        return;

      case 'chat_subscribe':
        await this.handleChatSubscribe(ws, message);
        return;

      case 'chat_unsubscribe':
        this.handleChatUnsubscribe(ws, message);
        return;

      case 'chat_send':
        await this.handleChatSend(ws, message);
        return;

      default:
        safeSend(ws, { type: 'error', error: `Unsupported message type: ${message.type}` });
    }
  }

  async handleSubscribe(ws, message) {
    const matchId = typeof message.matchId === 'string' ? message.matchId.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(matchId)) {
      safeSend(ws, { type: 'error', error: 'Invalid matchId for subscription' });
      return;
    }

    const match = await Match.findById(matchId);
    if (!match) {
      safeSend(ws, { type: 'error', error: 'Match not found' });
      return;
    }

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(ws);

    const joined = this.clientRooms.get(ws);
    if (joined) joined.add(matchId);

    safeSend(ws, {
      type: 'subscribed',
      matchId,
      lastSeq: match.lastSeq ?? 0,
    });

    // Optional sequence-based replay so reconnecting clients catch up seamlessly
    if (message.since !== undefined) {
      const since = Number(message.since);
      if (!Number.isInteger(since) || since < 0) {
        safeSend(ws, { type: 'error', error: '"since" must be a non-negative integer' });
        return;
      }

      const { balls } = await getBallsSince(matchId, since);
      safeSend(ws, {
        type: 'replay',
        matchId,
        since,
        balls,
      });
    }
  }

  handleUnsubscribe(ws, message) {
    const matchId = typeof message.matchId === 'string' ? message.matchId.trim() : '';
    if (!matchId) {
      safeSend(ws, { type: 'error', error: 'matchId is required to unsubscribe' });
      return;
    }

    const room = this.rooms.get(matchId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) this.rooms.delete(matchId);
    }

    const joined = this.clientRooms.get(ws);
    if (joined) joined.delete(matchId);

    safeSend(ws, { type: 'unsubscribed', matchId });
  }

  async handleChatSubscribe(ws, message) {
    const matchId = typeof message.matchId === 'string' ? message.matchId.trim() : '';
    if (!mongoose.Types.ObjectId.isValid(matchId)) {
      safeSend(ws, { type: 'chat_error', error: 'Invalid matchId for chat subscription' });
      return;
    }

    const exists = await Match.exists({ _id: matchId });
    if (!exists) {
      safeSend(ws, { type: 'chat_error', error: 'Match not found' });
      return;
    }

    let room = this.chatRooms.get(matchId);
    if (!room) {
      room = new Set();
      this.chatRooms.set(matchId, room);
    }
    room.add(ws);

    const joined = this.clientChatRooms.get(ws);
    if (joined) joined.add(matchId);

    safeSend(ws, { type: 'chat_subscribed', matchId });
  }

  handleChatUnsubscribe(ws, message) {
    const matchId = typeof message.matchId === 'string' ? message.matchId.trim() : '';
    if (!matchId) {
      safeSend(ws, { type: 'chat_error', error: 'matchId is required to leave chat' });
      return;
    }

    const room = this.chatRooms.get(matchId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) this.chatRooms.delete(matchId);
    }

    const joined = this.clientChatRooms.get(ws);
    if (joined) joined.delete(matchId);

    safeSend(ws, { type: 'chat_unsubscribed', matchId });
  }

  async handleChatSend(ws, message) {
    const matchId = typeof message.matchId === 'string' ? message.matchId.trim() : '';
    const clientMessageId =
      typeof message.clientMessageId === 'string' ? message.clientMessageId.trim() : undefined;

    try {
      const result = await sendChatMessage({
        matchId,
        user: ws.user,
        content: message.content,
        clientMessageId,
      });

      safeSend(ws, {
        type: 'chat_ack',
        matchId,
        clientMessageId,
        messageId: result.message.id,
        duplicate: result.duplicate,
        message: result.message,
      });

      if (!result.duplicate) {
        this.broadcastChatMessage(matchId, result.message);
      }
    } catch (err) {
      safeSend(ws, {
        type: 'chat_error',
        matchId,
        clientMessageId,
        status: err?.statusCode || 400,
        error: err?.message || 'Unable to send chat message',
        retryAfterMs: err?.retryAfterMs || undefined,
      });
    }
  }

  removeClient(ws) {
    const joined = this.clientRooms.get(ws);
    if (joined) {
      for (const matchId of joined) {
        const room = this.rooms.get(matchId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) {
            this.rooms.delete(matchId);
          }
        }
      }
      this.clientRooms.delete(ws);
    }

    const joinedChat = this.clientChatRooms.get(ws);
    if (joinedChat) {
      for (const matchId of joinedChat) {
        const room = this.chatRooms.get(matchId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) {
            this.chatRooms.delete(matchId);
          }
        }
      }
      this.clientChatRooms.delete(ws);
    }
  }

  /**
   * Broadcasts a newly persisted ball delivery to all subscribers of that match.
   */
  broadcastBall(result) {
    if (!result?.ball || !result?.match?.id) return 0;
    const matchId = String(result.match.id);
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return 0;

    const payload = {
      type: 'ball',
      matchId,
      seq: result.ball.seq,
      ball: result.ball,
      innings: result.innings,
      match: result.match,
      transition: result.transition ?? null,
    };

    let sent = 0;
    for (const client of room) {
      if (safeSend(client, payload)) {
        sent += 1;
      }
    }
    return sent;
  }

  /**
   * Broadcasts a persisted chat message strictly to that match's chat room.
   */
  broadcastChatMessage(matchId, message) {
    const room = this.chatRooms.get(String(matchId));
    if (!room || room.size === 0) return 0;

    const payload = {
      type: 'chat_message',
      matchId: String(matchId),
      message,
    };

    let sent = 0;
    for (const client of room) {
      if (safeSend(client, payload)) {
        sent += 1;
      }
    }
    return sent;
  }

  /**
   * Broadcasts an admin soft-delete moderation event to the match chat room.
   */
  broadcastChatDelete(matchId, message) {
    const room = this.chatRooms.get(String(matchId));
    if (!room || room.size === 0) return 0;

    const payload = {
      type: 'chat_deleted',
      matchId: String(matchId),
      message,
    };

    let sent = 0;
    for (const client of room) {
      if (safeSend(client, payload)) {
        sent += 1;
      }
    }
    return sent;
  }

  getStats() {
    let totalClients = 0;
    if (this.wss) {
      totalClients = this.wss.clients.size;
    }
    const rooms = {};
    for (const [matchId, clients] of this.rooms.entries()) {
      rooms[matchId] = clients.size;
    }
    const chatRooms = {};
    for (const [matchId, clients] of this.chatRooms.entries()) {
      chatRooms[matchId] = clients.size;
    }
    return { totalClients, rooms, chatRooms };
  }

  close() {
    return new Promise((resolve) => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }

      if (this.server && this.upgradeHandler) {
        this.server.removeListener('upgrade', this.upgradeHandler);
        this.upgradeHandler = null;
      }

      this.rooms.clear();
      this.clientRooms.clear();
      this.chatRooms.clear();
      this.clientChatRooms.clear();

      if (!this.wss) {
        this.server = null;
        return resolve();
      }

      for (const client of this.wss.clients) {
        try {
          client.close(1001, 'Server shutting down');
        } catch {
          client.terminate();
        }
      }

      const activeWss = this.wss;
      this.wss = null;
      this.server = null;
      activeWss.close(() => resolve());
    });
  }
}

export const wsHub = new MatchWebSocketHub();
