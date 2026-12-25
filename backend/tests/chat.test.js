import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-key-at-least-32-bytes';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CLIENT_ORIGIN = 'https://krikbuzz-live.vercel.app';

const { default: app } = await import('../src/app.js');
const { connectDB, disconnectDB } = await import('../src/config/db.js');
const { User } = await import('../src/models/User.js');
const { Match } = await import('../src/models/Match.js');
const { ChatMessage, MAX_CHAT_LENGTH } = await import('../src/models/ChatMessage.js');
const { chatRateLimiter, ChatRateLimiter } = await import('../src/utils/chatRateLimiter.js');
const { checkMessageModeration, parseChatLimit, sendChatMessageSchema } = await import('../src/validators/chatValidators.js');
const { wsHub } = await import('../src/sockets/wsHub.js');

const realMongoUri = process.env.TEST_MONGO_URI || process.env.MONGO_URI || '';

function clone(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return new Date(obj.getTime());
  if (Array.isArray(obj)) return obj.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'function') continue;
    if (k === '_id' || k === 'matchId' || k === 'userId' || k === 'deletedBy') {
      out[k] = v ? String(v) : v;
    } else {
      out[k] = clone(v);
    }
  }
  return out;
}

function waitForMessage(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    const onMsg = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Chat validation, moderation & rate limiting', () => {
  test('Rejects empty/whitespace and oversized messages; strips control chars', () => {
    assert.equal(sendChatMessageSchema.safeParse({ content: '   ' }).success, false);
    assert.equal(
      sendChatMessageSchema.safeParse({ content: 'a'.repeat(MAX_CHAT_LENGTH + 1) }).success,
      false
    );

    const clean = sendChatMessageSchema.safeParse({ content: 'What a shot!\u0007' });
    assert.equal(clean.success, true);
    assert.equal(clean.data.content, 'What a shot!');
  });

  test('Moderation blocks abusive text, repeated char flood, and multi-link spam', () => {
    assert.equal(checkMessageModeration('Great bowling spell!').allowed, true);
    assert.equal(checkMessageModeration('what the fuck man').allowed, false);
    assert.equal(checkMessageModeration('gooooooooooool').allowed, false);
    assert.equal(
      checkMessageModeration('Visit https://a.com and https://b.com').allowed,
      false
    );
  });

  test('parseChatLimit clamps to [1, 100] and rejects invalid input', () => {
    assert.equal(parseChatLimit(undefined), 50);
    assert.equal(parseChatLimit('25'), 25);
    assert.equal(parseChatLimit('500'), 100);
    assert.equal(parseChatLimit('0'), null);
    assert.equal(parseChatLimit('abc'), null);
  });

  test('ChatRateLimiter enforces per-user sliding window and resets after expiry', () => {
    const limiter = new ChatRateLimiter({ maxMessages: 2, windowMs: 5000 });
    const t0 = 10000;

    assert.equal(limiter.check('userA', t0).allowed, true);
    assert.equal(limiter.check('userA', t0 + 100).allowed, true);
    const blocked = limiter.check('userA', t0 + 200);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterMs > 0);

    // Other user is completely unaffected
    assert.equal(limiter.check('userB', t0 + 200).allowed, true);

    // After window passes, userA can send again
    assert.equal(limiter.check('userA', t0 + 5100).allowed, true);
  });
});

describe('Chat REST APIs, WS chat rooms, pagination & moderation (in-memory store)', () => {
  const matches = new Map();
  const chatStore = [];
  const users = new Map();
  const orig = {};

  let server;
  let baseUrl;
  let wsBaseUrl;
  let fan1Token;
  let fan2Token;
  let adminToken;
  let matchId;
  let seqTime = 1;

  const newId = () => new mongoose.Types.ObjectId();

  function makeChatDoc(raw) {
    return {
      ...raw,
      async save() {
        const idx = chatStore.findIndex((m) => String(m._id) === String(this._id));
        const snapshot = clone(this);
        if (idx >= 0) chatStore[idx] = snapshot;
        else chatStore.push(snapshot);
        return this;
      },
      toJSON() {
        const out = clone(this);
        out.id = String(this._id);
        out.createdAt = new Date(this.createdAt).toISOString();
        out.updatedAt = new Date(this.updatedAt).toISOString();
        delete out._id;
        return out;
      },
    };
  }

  before(async () => {
    orig.userFindById = User.findById;
    orig.matchFindById = Match.findById;
    orig.matchExists = Match.exists;
    orig.chatFind = ChatMessage.find;
    orig.chatFindOne = ChatMessage.findOne;
    orig.chatCreate = ChatMessage.create;

    const fan1Id = newId();
    const fan2Id = newId();
    const adminId = newId();
    for (const [id, name, role] of [
      [fan1Id, 'Chat Fan 1', 'fan'],
      [fan2Id, 'Chat Fan 2', 'fan'],
      [adminId, 'Chat Admin', 'admin'],
    ]) {
      users.set(String(id), {
        _id: id,
        name,
        email: `${name.toLowerCase().replace(/\s+/g, '')}@test.local`,
        role,
        toPublicJSON: () => ({ id: String(id), name, email: `${name.toLowerCase().replace(/\s+/g, '')}@test.local`, role }),
      });
    }

    fan1Token = jwt.sign({ sub: String(fan1Id), role: 'fan' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    fan2Token = jwt.sign({ sub: String(fan2Id), role: 'fan' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    adminToken = jwt.sign({ sub: String(adminId), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });

    User.findById = async (id) => users.get(String(id)) || null;
    Match.findById = async (id) => matches.get(String(id)) || null;
    Match.exists = async ({ _id }) => (matches.has(String(_id)) ? { _id } : null);

    ChatMessage.find = (q = {}) => {
      const filtered = () =>
        chatStore
          .filter((m) => {
            if (String(m.matchId) !== String(q.matchId)) return false;
            if (q.createdAt?.$lt) {
              return new Date(m.createdAt).getTime() < q.createdAt.$lt.getTime();
            }
            return true;
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return {
        sort: () => ({
          limit: async (n) => filtered().slice(0, n).map(makeChatDoc),
        }),
      };
    };
    ChatMessage.findOne = async (q = {}) => {
      const found = chatStore.find((m) => {
        if (q._id && String(m._id) !== String(q._id)) return false;
        if (q.matchId && String(m.matchId) !== String(q.matchId)) return false;
        if (q.userId && String(m.userId) !== String(q.userId)) return false;
        if (q.clientMessageId && m.clientMessageId !== q.clientMessageId) return false;
        return true;
      });
      return found ? makeChatDoc(found) : null;
    };
    ChatMessage.create = async (payload) => {
      if (payload.clientMessageId) {
        const dup = chatStore.find(
          (m) =>
            String(m.matchId) === String(payload.matchId) &&
            String(m.userId) === String(payload.userId) &&
            m.clientMessageId === payload.clientMessageId
        );
        if (dup) {
          const err = new Error('Duplicate clientMessageId');
          err.code = 11000;
          throw err;
        }
      }
      const _id = newId();
      const ts = new Date(Date.now() + seqTime * 1000);
      seqTime += 1;
      const raw = {
        _id,
        isDeleted: false,
        deletedBy: null,
        deletedReason: '',
        createdAt: ts,
        updatedAt: ts,
        ...clone(payload),
      };
      chatStore.push(raw);
      return makeChatDoc(raw);
    };

    server = http.createServer(app);
    wsHub.attach(server, { path: '/ws', heartbeatIntervalMs: 60000 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}/ws`;
  });

  beforeEach(() => {
    chatRateLimiter.reset();
    matches.clear();
    chatStore.length = 0;
    seqTime = 1;

    const mId = newId();
    matchId = String(mId);
    matches.set(matchId, {
      _id: mId,
      lastSeq: 0,
      status: 'live',
      teams: { home: { name: 'India' }, away: { name: 'Australia' } },
    });
  });

  after(async () => {
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));
    User.findById = orig.userFindById;
    Match.findById = orig.matchFindById;
    Match.exists = orig.matchExists;
    ChatMessage.find = orig.chatFind;
    ChatMessage.findOne = orig.chatFindOne;
    ChatMessage.create = orig.chatCreate;
  });

  test('Blocks unauthenticated access (401), validates limit/content, and deduplicates clientMessageId', async () => {
    assert.equal((await fetch(`${baseUrl}/api/matches/${matchId}/chat`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: 'Hi' }),
        })
      ).status,
      401
    );

    const badLimit = await fetch(`${baseUrl}/api/matches/${matchId}/chat?limit=0`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(badLimit.status, 400);

    const emptyPost = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ content: '   ' }),
    });
    assert.equal(emptyPost.status, 400);

    // First send creates (201)
    const first = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ content: 'Come on India!', clientMessageId: 'cid-1' }),
    });
    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.equal(firstBody.duplicate, false);

    // Retry with same clientMessageId returns 200 duplicate without inserting again
    const retry = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ content: 'Come on India!', clientMessageId: 'cid-1' }),
    });
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.duplicate, true);
    assert.equal(retryBody.message.id, firstBody.message.id);
    assert.equal(chatStore.length, 1);
  });

  test('Enforces REST rate limit (429) and supports paginated history', async () => {
    for (let i = 1; i <= 5; i += 1) {
      const r = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
        body: JSON.stringify({ content: `Message ${i}` }),
      });
      assert.equal(r.status, 201);
    }

    const flooded = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ content: 'Message 6 flood' }),
    });
    assert.equal(flooded.status, 429);
    assert.ok(flooded.headers.get('retry-after'));

    // Page 1: limit=2 returns newest 2 in oldest->newest order + nextBefore cursor
    const p1Res = await fetch(`${baseUrl}/api/matches/${matchId}/chat?limit=2`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(p1Res.status, 200);
    const p1 = await p1Res.json();
    assert.deepEqual(
      p1.messages.map((m) => m.content),
      ['Message 4', 'Message 5']
    );
    assert.equal(p1.hasMore, true);
    assert.ok(p1.nextBefore);

    // Page 2 using `before`
    const p2Res = await fetch(
      `${baseUrl}/api/matches/${matchId}/chat?limit=2&before=${encodeURIComponent(p1.nextBefore)}`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );
    const p2 = await p2Res.json();
    assert.deepEqual(
      p2.messages.map((m) => m.content),
      ['Message 2', 'Message 3']
    );
    assert.equal(p2.hasMore, true);
  });

  test('WS chat rooms deliver live messages & admin deletions while staying isolated from score rooms', async () => {
    const scoreOnlyWs = new WebSocket(`${wsBaseUrl}?token=${encodeURIComponent(fan1Token)}`);
    const chatWs = new WebSocket(`${wsBaseUrl}?token=${encodeURIComponent(fan2Token)}`);
    await Promise.all([
      waitForMessage(scoreOnlyWs, (m) => m.type === 'connected'),
      waitForMessage(chatWs, (m) => m.type === 'connected'),
    ]);

    // Subscribe scoreOnlyWs ONLY to match score room (NOT chat room)
    scoreOnlyWs.send(JSON.stringify({ type: 'subscribe', matchId }));
    await waitForMessage(scoreOnlyWs, (m) => m.type === 'subscribed');

    // Subscribe chatWs to chat room
    chatWs.send(JSON.stringify({ type: 'chat_subscribe', matchId }));
    await waitForMessage(chatWs, (m) => m.type === 'chat_subscribed');

    let scoreClientGotChat = false;
    scoreOnlyWs.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'chat_message' || msg.type === 'chat_deleted') {
        scoreClientGotChat = true;
      }
    });

    // Send over WS -> expects chat_ack + chat_message in chat room
    const ackPromise = waitForMessage(chatWs, (m) => m.type === 'chat_ack');
    const msgPromise = waitForMessage(chatWs, (m) => m.type === 'chat_message');
    chatWs.send(
      JSON.stringify({
        type: 'chat_send',
        matchId,
        content: 'Massive six incoming!',
        clientMessageId: 'ws-cid-1',
      })
    );

    const ack = await ackPromise;
    const delivered = await msgPromise;
    assert.equal(ack.duplicate, false);
    assert.equal(delivered.message.content, 'Massive six incoming!');
    assert.equal(scoreClientGotChat, false);

    // Admin moderation DELETE: fan rejected (403), admin allowed (200) and broadcast!
    const fanDel = await fetch(`${baseUrl}/api/matches/${matchId}/chat/${delivered.message.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(fanDel.status, 403);

    const delEventPromise = waitForMessage(chatWs, (m) => m.type === 'chat_deleted');
    const adminDel = await fetch(`${baseUrl}/api/matches/${matchId}/chat/${delivered.message.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ reason: 'Off-topic' }),
    });
    assert.equal(adminDel.status, 200);
    const delEvent = await delEventPromise;
    assert.equal(delEvent.message.isDeleted, true);
    assert.equal(delEvent.message.content, '[Message removed by moderator]');

    // Score broadcasting still works cleanly to scoreOnlyWs
    const ballPromise = waitForMessage(scoreOnlyWs, (m) => m.type === 'ball');
    wsHub.broadcastBall({
      ball: { seq: 1, runsOffBat: 4 },
      innings: { totalRuns: 4 },
      match: { id: matchId },
      transition: null,
    });
    const ballMsg = await ballPromise;
    assert.equal(ballMsg.seq, 1);

    // Unsubscribe cleans up chat room
    const unsubPromise = waitForMessage(chatWs, (m) => m.type === 'chat_unsubscribed');
    chatWs.send(JSON.stringify({ type: 'chat_unsubscribe', matchId }));
    await unsubPromise;
    assert.equal(wsHub.getStats().chatRooms[matchId], undefined);

    scoreOnlyWs.close();
    chatWs.close();
  });
});

describe('MongoDB Atlas live chat persistence', () => {
  const skipReason = realMongoUri
    ? false
    : 'MONGO_URI / TEST_MONGO_URI is not set in this environment';

  test('persists ChatMessage and enforces unique (matchId, userId, clientMessageId)', { skip: skipReason }, async () => {
    await connectDB(realMongoUri);
    const matchId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    try {
      await ChatMessage.create({
        matchId,
        userId,
        userName: 'Atlas Fan',
        userRole: 'fan',
        content: 'Hello Atlas!',
        clientMessageId: 'atlas-dup-key',
      });
      await assert.rejects(
        () =>
          ChatMessage.create({
            matchId,
            userId,
            userName: 'Atlas Fan',
            userRole: 'fan',
            content: 'Duplicate!',
            clientMessageId: 'atlas-dup-key',
          }),
        (err) => err?.code === 11000
      );
    } finally {
      await ChatMessage.deleteMany({ matchId, userId });
      await disconnectDB();
    }
  });
});
