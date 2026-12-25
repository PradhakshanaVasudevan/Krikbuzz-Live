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
const { User } = await import('../src/models/User.js');
const { Match } = await import('../src/models/Match.js');
const { Innings } = await import('../src/models/Innings.js');
const { Ball } = await import('../src/models/Ball.js');
const { ballSimulator } = await import('../src/services/ballSimulator.js');
const { wsHub } = await import('../src/sockets/wsHub.js');

function clone(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'function') continue;
    if (k === '_id' || k === 'matchId' || k === 'inningsId') {
      out[k] = String(v);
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

function expectUpgradeRejected(url, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      ws.terminate();
      resolve(res.statusCode);
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected WebSocket upgrade rejection, but connection opened'));
    });
    ws.once('error', () => {
      // Handled by unexpected-response
    });
  });
}

describe('Native WebSocket engine (/ws)', () => {
  const matches = new Map();
  const inningsStore = new Map();
  const ballsStore = [];
  const users = new Map();
  const orig = {};

  let server;
  let baseUrl;
  let wsBaseUrl;
  let fanToken;
  let adminToken;

  const newId = () => new mongoose.Types.ObjectId();

  function makeMatchDoc(raw) {
    return {
      ...raw,
      inningsSnapshots: (raw.inningsSnapshots || []).map((s) => ({ ...s })),
      scoreSummary: { ...(raw.scoreSummary || {}) },
      async save() {
        matches.set(String(this._id), clone(this));
        return this;
      },
      toJSON() {
        const out = clone(this);
        out.id = String(this._id);
        delete out._id;
        return out;
      },
    };
  }

  function makeInningsDoc(raw) {
    return {
      ...raw,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0, ...(raw.extras || {}) },
      currentBatters: { striker: '', nonStriker: '', ...(raw.currentBatters || {}) },
      async save() {
        inningsStore.set(String(this._id), clone(this));
        return this;
      },
      toJSON() {
        const out = clone(this);
        out.id = String(this._id);
        out.matchId = String(this.matchId);
        delete out._id;
        return out;
      },
    };
  }

  function makeBallDoc(raw) {
    return {
      ...raw,
      toJSON() {
        const out = clone(this);
        out.id = String(this._id);
        out.matchId = String(this.matchId);
        out.inningsId = String(this.inningsId);
        delete out._id;
        return out;
      },
    };
  }

  before(async () => {
    orig.userFindById = User.findById;
    orig.matchFind = Match.find;
    orig.matchFindOne = Match.findOne;
    orig.matchFindById = Match.findById;
    orig.matchCreate = Match.create;
    orig.matchExists = Match.exists;
    orig.inningsFind = Innings.find;
    orig.inningsFindOne = Innings.findOne;
    orig.inningsCreate = Innings.create;
    orig.ballFind = Ball.find;
    orig.ballFindOne = Ball.findOne;
    orig.ballCreate = Ball.create;

    const fanId = newId();
    const adminId = newId();
    users.set(String(fanId), {
      _id: fanId,
      name: 'WS Fan',
      email: 'wsfan@test.local',
      role: 'fan',
      toPublicJSON: () => ({ id: String(fanId), name: 'WS Fan', email: 'wsfan@test.local', role: 'fan' }),
    });
    users.set(String(adminId), {
      _id: adminId,
      name: 'WS Admin',
      email: 'wsadmin@test.local',
      role: 'admin',
      toPublicJSON: () => ({ id: String(adminId), name: 'WS Admin', email: 'wsadmin@test.local', role: 'admin' }),
    });

    fanToken = jwt.sign({ sub: String(fanId), role: 'fan' }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      algorithm: 'HS256',
    });
    adminToken = jwt.sign({ sub: String(adminId), role: 'admin' }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      algorithm: 'HS256',
    });

    User.findById = async (id) => users.get(String(id)) || null;
    Match.find = () => ({ sort: async () => [...matches.values()].map(makeMatchDoc) });
    Match.findOne = (query = {}) => {
      const found = [...matches.values()].find((m) =>
        query.isDemo !== undefined ? m.isDemo === query.isDemo : true
      );
      return {
        sort: async () => (found ? makeMatchDoc(found) : null),
        then: (resolve, reject) =>
          Promise.resolve(found ? makeMatchDoc(found) : null).then(resolve, reject),
      };
    };
    Match.findById = async (id) => {
      const raw = matches.get(String(id));
      return raw ? makeMatchDoc(raw) : null;
    };
    Match.exists = async ({ _id }) => (matches.has(String(_id)) ? { _id } : null);
    Match.create = async (payload) => {
      const _id = newId();
      const raw = {
        _id,
        status: 'live',
        currentInnings: 1,
        edition: 1,
        lastSeq: 0,
        result: '',
        isDemo: false,
        scoreSummary: {},
        inningsSnapshots: [],
        ...clone(payload),
      };
      matches.set(String(_id), raw);
      return makeMatchDoc(raw);
    };

    Innings.find = (query = {}) => ({
      sort: async () =>
        [...inningsStore.values()]
          .filter(
            (i) =>
              String(i.matchId) === String(query.matchId) &&
              (query.edition === undefined || i.edition === query.edition)
          )
          .sort((a, b) => a.inningsNumber - b.inningsNumber)
          .map(makeInningsDoc),
    });
    Innings.findOne = (query = {}) => {
      const found = [...inningsStore.values()].find(
        (i) =>
          String(i.matchId) === String(query.matchId) &&
          (query.edition === undefined || i.edition === query.edition) &&
          (query.inningsNumber === undefined || i.inningsNumber === query.inningsNumber)
      );
      return {
        lean: async () => (found ? clone(found) : null),
        then: (resolve, reject) =>
          Promise.resolve(found ? makeInningsDoc(found) : null).then(resolve, reject),
      };
    };
    Innings.create = async (payload) => {
      const _id = newId();
      const raw = {
        _id,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        target: null,
        requiredRunRate: null,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
        status: 'in_progress',
        currentBatters: { striker: '', nonStriker: '' },
        currentBowler: '',
        ...clone(payload),
      };
      inningsStore.set(String(_id), raw);
      return makeInningsDoc(raw);
    };

    Ball.find = (query = {}) => ({
      sort: async (sortSpec = {}) => {
        let filtered = ballsStore.filter(
          (b) =>
            String(b.matchId) === String(query.matchId) &&
            (query.edition === undefined || b.edition === query.edition) &&
            (query.seq?.$gt === undefined || b.seq > query.seq.$gt)
        );
        const dir = sortSpec.seq === -1 ? -1 : 1;
        return filtered.sort((a, b) => (a.seq - b.seq) * dir).map(makeBallDoc);
      },
    });
    Ball.findOne = (query = {}) => ({
      sort: (sortSpec = {}) => ({
        select: () => ({
          lean: async () => {
            const filtered = ballsStore.filter(
              (b) => String(b.matchId) === String(query.matchId)
            );
            if (!filtered.length) return null;
            const dir = sortSpec.seq === -1 ? -1 : 1;
            const sorted = [...filtered].sort((a, b) => (a.seq - b.seq) * dir);
            return clone(sorted[0]);
          },
        }),
      }),
    });
    Ball.create = async (payload) => {
      const dup = ballsStore.find(
        (b) => String(b.matchId) === String(payload.matchId) && b.seq === payload.seq
      );
      if (dup) {
        const err = new Error('Duplicate seq');
        err.code = 11000;
        throw err;
      }
      const _id = newId();
      const raw = { _id, ...clone(payload) };
      ballsStore.push(raw);
      return makeBallDoc(raw);
    };

    server = http.createServer(app);
    wsHub.attach(server, { path: '/ws', heartbeatIntervalMs: 60000 });
    ballSimulator.setBallListener((result) => {
      wsHub.broadcastBall(result);
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}/ws`;
  });

  beforeEach(() => {
    ballSimulator.stop();
    ballSimulator.matchId = null;
    ballSimulator.lastSeq = 0;
    ballSimulator.ticksGenerated = 0;
    matches.clear();
    inningsStore.clear();
    ballsStore.length = 0;
  });

  after(async () => {
    ballSimulator.stop();
    ballSimulator.setBallListener(null);
    await wsHub.close();
    await new Promise((resolve) => server.close(resolve));

    User.findById = orig.userFindById;
    Match.find = orig.matchFind;
    Match.findOne = orig.matchFindOne;
    Match.findById = orig.matchFindById;
    Match.create = orig.matchCreate;
    Match.exists = orig.matchExists;
    Innings.find = orig.inningsFind;
    Innings.findOne = orig.inningsFindOne;
    Innings.create = orig.inningsCreate;
    Ball.find = orig.ballFind;
    Ball.findOne = orig.ballFindOne;
    Ball.create = orig.ballCreate;
  });

  test('Rejects missing token (401), invalid token (401), and disallowed Origin (403)', async () => {
    const noTokenStatus = await expectUpgradeRejected(wsBaseUrl);
    assert.equal(noTokenStatus, 401);

    const badTokenStatus = await expectUpgradeRejected(`${wsBaseUrl}?token=not-valid-jwt`);
    assert.equal(badTokenStatus, 401);

    const expiredToken = jwt.sign({ sub: '000000000000000000000001', role: 'fan' }, process.env.JWT_SECRET, {
      expiresIn: -10,
      algorithm: 'HS256',
    });
    const expiredStatus = await expectUpgradeRejected(`${wsBaseUrl}?token=${expiredToken}`);
    assert.equal(expiredStatus, 401);

    const badOriginStatus = await expectUpgradeRejected(`${wsBaseUrl}?token=${fanToken}`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(badOriginStatus, 403);
  });

  test('Connects with query token & Bearer header, handles ping and invalid payloads gracefully', async () => {
    const ws1 = new WebSocket(
      `${wsBaseUrl}?token=${encodeURIComponent(fanToken)}`,
      { headers: { Origin: 'https://krikbuzz-live.vercel.app' } }
    );
    const welcome = await waitForMessage(ws1, (m) => m.type === 'connected');
    assert.equal(welcome.user.role, 'fan');

    ws1.send('not-json');
    const jsonErr = await waitForMessage(ws1, (m) => m.type === 'error');
    assert.match(jsonErr.error, /Invalid JSON/);

    ws1.send(JSON.stringify({ type: 'unknown_cmd' }));
    const cmdErr = await waitForMessage(ws1, (m) => m.type === 'error');
    assert.match(cmdErr.error, /Unsupported message type/);

    ws1.send(JSON.stringify({ type: 'ping' }));
    const pong = await waitForMessage(ws1, (m) => m.type === 'pong');
    assert.ok(pong.timestamp);

    ws1.close();

    // Also accept Authorization: Bearer header
    const ws2 = new WebSocket(wsBaseUrl, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const welcome2 = await waitForMessage(ws2, (m) => m.type === 'connected');
    assert.equal(welcome2.user.role, 'admin');
    ws2.close();

    // Also accept Sec-WebSocket-Protocol (`krikbuzz-v1, bearer.<jwt>`) without echoing JWT back
    const ws3 = new WebSocket(wsBaseUrl, ['krikbuzz-v1', `bearer.${fanToken}`]);
    const welcome3 = await waitForMessage(ws3, (m) => m.type === 'connected');
    assert.equal(welcome3.user.role, 'fan');
    assert.equal(ws3.protocol, 'krikbuzz-v1');
    ws3.close();
  });

  test('Broadcasts simulator balls live, supports since replay on subscribe, and cleans up rooms', async () => {
    const status = await ballSimulator.start({ intervalMs: 2500 });
    const matchId = status.matchId;

    // Persist 2 balls before client connects
    await ballSimulator.tick({ runsOffBat: 4 });
    await ballSimulator.tick({ runsOffBat: 1 });

    // Connect and subscribe with since=1 -> expects replay containing seq 2
    const ws = new WebSocket(`${wsBaseUrl}?token=${encodeURIComponent(fanToken)}`);
    await waitForMessage(ws, (m) => m.type === 'connected');

    const subscribedPromise = waitForMessage(ws, (m) => m.type === 'subscribed');
    const replayPromise = waitForMessage(ws, (m) => m.type === 'replay');
    ws.send(JSON.stringify({ type: 'subscribe', matchId, since: 1 }));

    const sub = await subscribedPromise;
    assert.equal(sub.matchId, matchId);
    assert.equal(sub.lastSeq, 2);

    const replay = await replayPromise;
    assert.deepEqual(
      replay.balls.map((b) => b.seq),
      [2]
    );

    // Live simulator ball broadcasts seq 3 immediately
    const liveBallPromise = waitForMessage(ws, (m) => m.type === 'ball');
    await ballSimulator.tick({ runsOffBat: 6 });
    const liveBall = await liveBallPromise;
    assert.equal(liveBall.matchId, matchId);
    assert.equal(liveBall.seq, 3);
    assert.equal(liveBall.ball.runsOffBat, 6);
    assert.equal(liveBall.innings.totalRuns, 11);

    // Manual admin POST /api/matches/:id/balls also broadcasts seq 4
    const manualBallPromise = waitForMessage(ws, (m) => m.type === 'ball' && m.seq === 4);
    const postRes = await fetch(`${baseUrl}/api/matches/${matchId}/balls`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ extraType: 'wide', extraRuns: 1, batter: 'Rohit', bowler: 'Starc' }),
    });
    assert.equal(postRes.status, 201);
    const manualEvent = await manualBallPromise;
    assert.equal(manualEvent.ball.isLegal, false);
    assert.equal(manualEvent.innings.totalRuns, 12);

    // Unsubscribe cleans up room
    const unsubPromise = waitForMessage(ws, (m) => m.type === 'unsubscribed');
    ws.send(JSON.stringify({ type: 'unsubscribe', matchId }));
    await unsubPromise;
    assert.equal(wsHub.getStats().rooms[matchId], undefined);

    ws.close();
  });
});
