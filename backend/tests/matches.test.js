import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-key-at-least-32-bytes';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CLIENT_ORIGIN = 'https://krikbuzz-live.vercel.app';

const { default: app } = await import('../src/app.js');
const { connectDB, disconnectDB } = await import('../src/config/db.js');
const { User } = await import('../src/models/User.js');
const { Match } = await import('../src/models/Match.js');
const { Innings } = await import('../src/models/Innings.js');
const { Ball } = await import('../src/models/Ball.js');
const { ballSimulator } = await import('../src/services/ballSimulator.js');
const { ensureDemoMatch } = await import('../src/services/matchService.js');
const {
  applyDeliveryToInningsState,
  calculateRequiredRunRate,
  calculateRunRate,
  evaluateDelivery,
  formatOvers,
  getBallBadge,
} = await import('../src/utils/cricketScoring.js');
const { resolveSafeTestMongoUri } = await import('./testDbGuard.js');

const safeTestDb = resolveSafeTestMongoUri();

function startServer(expressApp) {
  return new Promise((resolve) => {
    const server = http.createServer(expressApp);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function stopServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

describe('Cricket scoring engine', () => {
  test('formats overs and calculates run rate accurately', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(11), '1.5');
    assert.equal(formatOvers(120), '20.0');

    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(15, 9), 10);
    assert.equal(calculateRunRate(50, 30), 10);

    assert.equal(calculateRequiredRunRate(51, 21, 12, 5), 10);
    assert.equal(calculateRequiredRunRate(51, 51, 12, 5), 0);
    assert.equal(calculateRequiredRunRate(51, 40, 30, 5), null);
  });

  test('handles dot balls, singles, doubles, fours, sixes, and wickets', () => {
    let state = { totalRuns: 0, wickets: 0, legalBalls: 0, extras: {} };

    for (const runs of [0, 1, 2, 4, 6]) {
      const delivery = evaluateDelivery({ runsOffBat: runs });
      assert.equal(delivery.isLegal, true);
      assert.equal(delivery.totalRuns, runs);
      state = applyDeliveryToInningsState(state, delivery, 20);
    }

    assert.equal(state.totalRuns, 13);
    assert.equal(state.legalBalls, 5);
    assert.equal(state.overs, '0.5');

    const wicket = evaluateDelivery({ isWicket: true, wicketType: 'bowled' });
    assert.equal(wicket.isLegal, true);
    assert.equal(wicket.isWicket, true);
    assert.equal(getBallBadge(wicket), 'W');
    state = applyDeliveryToInningsState(state, wicket, 20);

    assert.equal(state.wickets, 1);
    assert.equal(state.legalBalls, 6);
    assert.equal(state.overs, '1.0');
    assert.equal(state.runRate, 13);
  });

  test('wides and no-balls add runs but do NOT increase legal-ball count', () => {
    let state = { totalRuns: 0, wickets: 0, legalBalls: 0, extras: {} };

    const wide = evaluateDelivery({ extraType: 'wide', extraRuns: 1 });
    assert.equal(wide.isLegal, false);
    assert.equal(wide.totalRuns, 1);
    assert.equal(getBallBadge(wide), 'WD');
    state = applyDeliveryToInningsState(state, wide, 5);
    assert.equal(state.legalBalls, 0);
    assert.equal(state.totalRuns, 1);
    assert.equal(state.extras.wides, 1);

    const noBallWithFour = evaluateDelivery({ extraType: 'no_ball', extraRuns: 1, runsOffBat: 4 });
    assert.equal(noBallWithFour.isLegal, false);
    assert.equal(noBallWithFour.totalRuns, 5);
    assert.equal(getBallBadge(noBallWithFour), '4NB');
    state = applyDeliveryToInningsState(state, noBallWithFour, 5);
    assert.equal(state.legalBalls, 0);
    assert.equal(state.totalRuns, 6);
    assert.equal(state.extras.noBalls, 1);
  });

  test('byes and leg-byes increase legal-ball count and track extras', () => {
    let state = { totalRuns: 0, wickets: 0, legalBalls: 0, extras: {} };

    const bye = evaluateDelivery({ extraType: 'bye', extraRuns: 2, runsOffBat: 4 });
    assert.equal(bye.isLegal, true);
    assert.equal(bye.runsOffBat, 0);
    assert.equal(bye.totalRuns, 2);
    assert.equal(getBallBadge(bye), '2B');
    state = applyDeliveryToInningsState(state, bye, 5);

    const legBye = evaluateDelivery({ extraType: 'leg_bye', extraRuns: 1 });
    assert.equal(legBye.isLegal, true);
    assert.equal(legBye.totalRuns, 1);
    assert.equal(getBallBadge(legBye), '1LB');
    state = applyDeliveryToInningsState(state, legBye, 5);

    assert.equal(state.legalBalls, 2);
    assert.equal(state.totalRuns, 3);
    assert.equal(state.extras.byes, 2);
    assert.equal(state.extras.legByes, 1);
    assert.equal(state.extras.total, 3);
  });
});

describe('Match APIs, replay, simulator & RBAC (in-memory Mongoose store)', () => {
  const matches = new Map();
  const inningsStore = new Map();
  const ballsStore = [];
  const users = new Map();

  const orig = {};
  let server;
  let baseUrl;
  let fanToken;
  let adminToken;

  const newId = () => new mongoose.Types.ObjectId();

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

  function makeMatchDoc(raw) {
    const doc = {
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
    return doc;
  }

  function makeInningsDoc(raw) {
    const doc = {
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
    return doc;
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
    // Save originals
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

    // Seed fan & admin users
    const fanId = newId();
    const adminId = newId();
    users.set(String(fanId), {
      _id: fanId,
      name: 'Demo Fan',
      email: 'fan@test.local',
      role: 'fan',
      toPublicJSON() {
        return { id: String(fanId), name: 'Demo Fan', email: 'fan@test.local', role: 'fan' };
      },
    });
    users.set(String(adminId), {
      _id: adminId,
      name: 'Demo Admin',
      email: 'admin@test.local',
      role: 'admin',
      toPublicJSON() {
        return { id: String(adminId), name: 'Demo Admin', email: 'admin@test.local', role: 'admin' };
      },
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

    Match.find = () => ({
      sort: async () => [...matches.values()].map(makeMatchDoc),
    });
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
        filtered = filtered.sort((a, b) => (a.seq - b.seq) * dir);
        return filtered.map(makeBallDoc);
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
        const err = new Error('Duplicate ball seq');
        err.code = 11000;
        throw err;
      }
      const _id = newId();
      const raw = { _id, ...clone(payload) };
      ballsStore.push(raw);
      return makeBallDoc(raw);
    };

    ({ server, baseUrl } = await startServer(app));
  });

  beforeEach(() => {
    ballSimulator.stop();
    ballSimulator.matchId = null;
    ballSimulator.lastSeq = 0;
    ballSimulator.ticksGenerated = 0;
    ballSimulator.setBallListener(null);
    matches.clear();
    inningsStore.clear();
    ballsStore.length = 0;
  });

  after(async () => {
    ballSimulator.stop();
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
    await stopServer(server);
  });

  test('Admin can create match, record deliveries, and replay ordered balls using since=<seq>', async () => {
    const createRes = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'India vs England',
        format: 'T20',
        oversLimit: 1,
        venue: 'Eden Gardens',
        teams: {
          home: { name: 'India', shortName: 'IND' },
          away: { name: 'England', shortName: 'ENG' },
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const { match } = await createRes.json();
    assert.equal(match.title, 'India vs England');

    // List matches
    const listRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.matches.length, 1);

    // Record: four, wide (illegal), six, wicket
    const deliveries = [
      { runsOffBat: 4, batter: 'Rohit', bowler: 'Archer' },
      { extraType: 'wide', extraRuns: 1, batter: 'Rohit', bowler: 'Archer' },
      { runsOffBat: 6, batter: 'Rohit', bowler: 'Archer' },
      { isWicket: true, wicketType: 'caught', batter: 'Rohit', bowler: 'Archer' },
    ];

    for (const d of deliveries) {
      const r = await fetch(`${baseUrl}/api/matches/${match.id}/balls`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(d),
      });
      assert.equal(r.status, 201);
    }

    // Exact competition contract: GET /api/matches/:id/balls?since=<seq> -> { balls: [...] }
    const allRes = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=0`);
    assert.equal(allRes.status, 200);
    const allData = await allRes.json();
    assert.deepEqual(Object.keys(allData), ['balls']);
    assert.deepEqual(
      allData.balls.map((b) => b.seq),
      [1, 2, 3, 4]
    );
    assert.equal(allData.balls[1].isLegal, false); // wide is illegal
    assert.equal(allData.balls[3].scoreSnapshot.totalRuns, 11);
    assert.equal(allData.balls[3].scoreSnapshot.legalBalls, 3);
    assert.equal(allData.balls[3].scoreSnapshot.wickets, 1);
    assert.equal(allData.balls[3].scoreSnapshot.overs, '0.3');

    // Replay since=2 -> only seq 3 and 4
    const replayRes = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=2`);
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.deepEqual(
      replayData.balls.map((b) => b.seq),
      [3, 4]
    );

    // Invalid since param -> 400
    const badSince = await fetch(`${baseUrl}/api/matches/${match.id}/balls?since=-1`);
    assert.equal(badSince.status, 400);
  });

  test('Fan and unauthenticated users are blocked from admin match/simulator operations', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/simulator/start`, { method: 'POST' });
    assert.equal(noAuth.status, 401);

    const fanStart = await fetch(`${baseUrl}/api/matches/simulator/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanStart.status, 403);

    const fanStop = await fetch(`${baseUrl}/api/matches/simulator/stop`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanStop.status, 403);

    const fanCreate = await fetch(`${baseUrl}/api/matches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({
        title: 'Unauthorized Match',
        venue: 'Nowhere',
        teams: {
          home: { name: 'Team A', shortName: 'TMA' },
          away: { name: 'Team B', shortName: 'TMB' },
        },
      }),
    });
    assert.equal(fanCreate.status, 403);
  });

  test('Ball simulator is singleton, persists before publishing, enforces <=3s interval, and resumes seq cleanly on restart', async () => {
    const events = [];
    ballSimulator.setBallListener((result) => {
      // Confirm delivery is already persisted in Ball collection before listener fires
      const persisted = ballsStore.find((b) => b.seq === result.ball.seq);
      assert.ok(persisted);
      events.push(result.ball.seq);
    });

    const status1 = await ballSimulator.start({ intervalMs: 5000 }); // clamped to <= 2900ms
    assert.equal(status1.isRunning, true);
    assert.ok(status1.intervalMs <= 2900);

    // Calling start again returns same running singleton (no duplicate timers)
    const status2 = await ballSimulator.start({ intervalMs: 1000 });
    assert.equal(status2.intervalMs, status1.intervalMs);

    await ballSimulator.tick({ runsOffBat: 4 });
    await ballSimulator.tick({ runsOffBat: 1 });
    assert.deepEqual(events, [1, 2]);

    // Simulate process restart: stop, clear in-memory lastSeq, restart
    ballSimulator.stop();
    ballSimulator.matchId = null;
    ballSimulator.lastSeq = 0;

    await ballSimulator.start({ intervalMs: 2500 });
    await ballSimulator.tick({ runsOffBat: 6 });
    assert.deepEqual(events, [1, 2, 3]);
    assert.deepEqual(
      ballsStore.map((b) => b.seq),
      [1, 2, 3]
    );
  });

  test('Demo simulator transitions innings 1 -> 2 and loops forever with strictly increasing seq', async () => {
    await ballSimulator.start({ intervalMs: 2500 });
    // In demo match (oversLimit: 5), 30 legal dot balls finish innings 1 -> starts innings 2
    for (let i = 0; i < 30; i += 1) {
      await ballSimulator.tick({ runsOffBat: i === 0 ? 2 : 0, extraType: 'none', extraRuns: 0 });
    }
    const midMatch = [...matches.values()][0];
    assert.equal(midMatch.currentInnings, 2);
    assert.equal(midMatch.lastSeq, 30);

    // Chase target of 3 runs on the very first ball of innings 2 -> triggers loop to edition 2!
    const loopResult = await ballSimulator.tick({ runsOffBat: 4, extraType: 'none', extraRuns: 0 });
    assert.equal(loopResult.transition, 'match_looped');
    assert.equal(loopResult.match.edition, 2);
    assert.equal(loopResult.match.currentInnings, 1);
    assert.equal(loopResult.match.status, 'live');
    assert.equal(loopResult.match.result, ''); // stale winner MUST be cleared on loop
    assert.equal(loopResult.match.lastSeq, 31); // seq NEVER resets!
    assert.equal(ballsStore.length, 31);

    // Subsequent ball in Edition 2 Innings 1 must keep result empty
    const nextBall = await ballSimulator.tick({ runsOffBat: 1, extraType: 'none', extraRuns: 0 });
    assert.equal(nextBall.match.result, '');
  });

  test('ensureDemoMatch clears stale winner result when resuming a live first innings', async () => {
    const staleDemo = await Match.create({
      title: 'India vs Australia',
      format: 'T20',
      oversLimit: 5,
      venue: 'Wankhede Stadium, Mumbai',
      teams: {
        home: { name: 'India', shortName: 'IND' },
        away: { name: 'Australia', shortName: 'AUS' },
      },
      status: 'live',
      currentInnings: 1,
      edition: 2,
      lastSeq: 30,
      result: 'Australia won by 8 wickets',
      isDemo: true,
    });
    await Innings.create({
      matchId: staleDemo._id,
      edition: 2,
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      status: 'in_progress',
    });

    const resumed = await ensureDemoMatch();
    assert.equal(resumed.status, 'live');
    assert.equal(resumed.currentInnings, 1);
    assert.equal(resumed.result, '');
  });
});

describe('MongoDB Atlas live match persistence', () => {
  test('persists Match, Innings, and Ball with unique (matchId, seq) index', { skip: safeTestDb.skipReason }, async () => {
    await connectDB(safeTestDb.uri);
    await Promise.all([Match.init(), Innings.init(), Ball.init()]);
    let createdMatch;
    try {
      createdMatch = await Match.create({
        title: 'Atlas Persistence Check',
        format: 'T20',
        oversLimit: 5,
        venue: 'Test Ground',
        teams: {
          home: { name: 'Alpha', shortName: 'ALP' },
          away: { name: 'Beta', shortName: 'BET' },
        },
      });
      const inn = await Innings.create({
        matchId: createdMatch._id,
        edition: 1,
        inningsNumber: 1,
        battingTeam: 'Alpha',
        bowlingTeam: 'Beta',
      });
      await Ball.create({
        matchId: createdMatch._id,
        inningsId: inn._id,
        edition: 1,
        inningsNumber: 1,
        seq: 1,
        over: 0,
        ballInOver: 1,
        displayOver: '0.1',
        runsOffBat: 4,
        totalRuns: 4,
        isLegal: true,
        batter: 'A',
        bowler: 'B',
        badge: '4',
        commentary: 'Four!',
        scoreSnapshot: { totalRuns: 4, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 24 },
      });

      await assert.rejects(
        () =>
          Ball.create({
            matchId: createdMatch._id,
            inningsId: inn._id,
            edition: 1,
            inningsNumber: 1,
            seq: 1,
            over: 0,
            ballInOver: 1,
            displayOver: '0.1',
            runsOffBat: 0,
            totalRuns: 0,
            isLegal: true,
            batter: 'A',
            bowler: 'B',
            badge: '0',
            commentary: 'Dup',
            scoreSnapshot: { totalRuns: 4, wickets: 0, legalBalls: 1, overs: '0.1', runRate: 24 },
          }),
        (err) => err?.code === 11000
      );
    } finally {
      if (createdMatch) {
        await Ball.deleteMany({ matchId: createdMatch._id });
        await Innings.deleteMany({ matchId: createdMatch._id });
        await Match.deleteOne({ _id: createdMatch._id });
      }
      await disconnectDB();
    }
  });
});
