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
const { Prediction } = await import('../src/models/Prediction.js');
const { computeMatchPrediction } = await import('../src/utils/predictionEngine.js');

const realMongoUri = process.env.TEST_MONGO_URI || process.env.MONGO_URI || '';

function clone(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'function') continue;
    if (k === '_id' || k === 'matchId' || k === 'userId') out[k] = String(v);
    else out[k] = clone(v);
  }
  return out;
}

describe('Prediction estimation engine', () => {
  const baseMatch = {
    teams: {
      home: { name: 'India', shortName: 'IND' },
      away: { name: 'Australia', shortName: 'AUS' },
    },
    format: 'T20',
    oversLimit: 5,
    status: 'live',
    currentInnings: 1,
  };

  test('Pre-match / 0 legal balls returns balanced 50/50 calculated estimate', () => {
    const res = computeMatchPrediction(baseMatch, [
      { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 0, wickets: 0, legalBalls: 0 },
    ]);
    assert.equal(res.isEstimate, true);
    assert.equal(res.label, 'Calculated Estimate');
    assert.equal(res.homeWinProbability, 50);
    assert.equal(res.awayWinProbability, 50);
    assert.equal(res.confidence, 'low');
    assert.ok(res.parScore > 0);
  });

  test('Innings 1 strong scoring boosts batting team estimate (never 100%)', () => {
    const res = computeMatchPrediction(baseMatch, [
      { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 45, wickets: 1, legalBalls: 18 },
    ]);
    assert.equal(res.isEstimate, true);
    assert.ok(res.homeWinProbability > 60);
    assert.ok(res.homeWinProbability <= 97);
    assert.equal(res.homeWinProbability + res.awayWinProbability, 100);
    assert.ok(res.projectedTotal > 50);
  });

  test('Innings 2 chase model favors easy chase and penalizes steep chase', () => {
    const chaseMatch = { ...baseMatch, currentInnings: 2 };

    const easy = computeMatchPrediction(chaseMatch, [
      { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 30, wickets: 6, legalBalls: 30 },
      { inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', totalRuns: 24, wickets: 1, legalBalls: 12, target: 31 },
    ]);
    assert.equal(easy.isEstimate, true);
    assert.ok(easy.awayWinProbability > 70);

    const steep = computeMatchPrediction(chaseMatch, [
      { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 70, wickets: 2, legalBalls: 30 },
      { inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', totalRuns: 10, wickets: 7, legalBalls: 18, target: 71 },
    ]);
    assert.equal(steep.isEstimate, true);
    assert.ok(steep.homeWinProbability > 75);
  });

  test('Completed match returns actual result (isEstimate: false) with 100/0 or 50/50 tie', () => {
    const completed = computeMatchPrediction(
      { ...baseMatch, status: 'completed', currentInnings: 2, result: 'India won by 10 runs' },
      [
        { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 50, wickets: 3, legalBalls: 30 },
        { inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', totalRuns: 40, wickets: 8, legalBalls: 30, target: 51 },
      ]
    );
    assert.equal(completed.isEstimate, false);
    assert.equal(completed.label, 'Actual Match Result');
    assert.equal(completed.actualWinner, 'India');
    assert.equal(completed.homeWinProbability, 100);
    assert.equal(completed.awayWinProbability, 0);

    const tied = computeMatchPrediction(
      { ...baseMatch, status: 'completed', currentInnings: 2, result: 'Match tied' },
      [
        { inningsNumber: 1, battingTeam: 'India', bowlingTeam: 'Australia', totalRuns: 40, wickets: 5, legalBalls: 30 },
        { inningsNumber: 2, battingTeam: 'Australia', bowlingTeam: 'India', totalRuns: 40, wickets: 5, legalBalls: 30, target: 41 },
      ]
    );
    assert.equal(tied.isEstimate, false);
    assert.equal(tied.actualWinner, 'Tie');
    assert.equal(tied.homeWinProbability, 50);
    assert.equal(tied.awayWinProbability, 50);
  });
});

describe('Prediction APIs, validation & RBAC (in-memory Mongoose store)', () => {
  const matches = new Map();
  const inningsStore = new Map();
  const predictions = new Map();
  const users = new Map();
  const orig = {};

  let server;
  let baseUrl;
  let fan1Token;
  let fan2Token;
  let adminToken;
  let liveMatchId;

  const newId = () => new mongoose.Types.ObjectId();

  function makePredDoc(raw) {
    return {
      ...raw,
      async save() {
        predictions.set(String(this._id), clone(this));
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

  before(async () => {
    orig.userFindById = User.findById;
    orig.matchFindById = Match.findById;
    orig.inningsFind = Innings.find;
    orig.predFind = Prediction.find;
    orig.predFindOne = Prediction.findOne;
    orig.predCreate = Prediction.create;
    orig.predFindOneAndDelete = Prediction.findOneAndDelete;

    const fan1Id = newId();
    const fan2Id = newId();
    const adminId = newId();
    for (const [id, name, role] of [
      [fan1Id, 'Fan One', 'fan'],
      [fan2Id, 'Fan Two', 'fan'],
      [adminId, 'Admin', 'admin'],
    ]) {
      users.set(String(id), {
        _id: id,
        name,
        email: `${name.toLowerCase().replace(' ', '')}@test.local`,
        role,
        toPublicJSON: () => ({ id: String(id), name, email: `${name.toLowerCase().replace(' ', '')}@test.local`, role }),
      });
    }

    fan1Token = jwt.sign({ sub: String(fan1Id), role: 'fan' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    fan2Token = jwt.sign({ sub: String(fan2Id), role: 'fan' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    adminToken = jwt.sign({ sub: String(adminId), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });

    User.findById = async (id) => users.get(String(id)) || null;
    Match.findById = async (id) => matches.get(String(id)) || null;
    Innings.find = (q = {}) => ({
      sort: async () =>
        [...inningsStore.values()]
          .filter((i) => String(i.matchId) === String(q.matchId) && i.edition === q.edition)
          .sort((a, b) => a.inningsNumber - b.inningsNumber),
    });

    Prediction.find = async (q = {}) =>
      [...predictions.values()]
        .filter((p) => String(p.matchId) === String(q.matchId) && p.edition === q.edition)
        .map(makePredDoc);
    Prediction.findOne = async (q = {}) => {
      const found = [...predictions.values()].find(
        (p) =>
          String(p.matchId) === String(q.matchId) &&
          p.edition === q.edition &&
          String(p.userId) === String(q.userId)
      );
      return found ? makePredDoc(found) : null;
    };
    Prediction.create = async (payload) => {
      const _id = newId();
      const raw = { _id, status: 'pending', ...clone(payload) };
      predictions.set(String(_id), raw);
      return makePredDoc(raw);
    };
    Prediction.findOneAndDelete = async (q = {}) => {
      for (const [id, p] of predictions.entries()) {
        if (
          String(p.matchId) === String(q.matchId) &&
          p.edition === q.edition &&
          String(p.userId) === String(q.userId)
        ) {
          predictions.delete(id);
          return makePredDoc(p);
        }
      }
      return null;
    };

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    matches.clear();
    inningsStore.clear();
    predictions.clear();

    const mId = newId();
    liveMatchId = String(mId);
    matches.set(liveMatchId, {
      _id: mId,
      teams: {
        home: { name: 'India', shortName: 'IND' },
        away: { name: 'Australia', shortName: 'AUS' },
      },
      format: 'T20',
      oversLimit: 5,
      status: 'live',
      currentInnings: 1,
      edition: 1,
      result: '',
    });
    const iId = newId();
    inningsStore.set(String(iId), {
      _id: iId,
      matchId: mId,
      edition: 1,
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      totalRuns: 28,
      wickets: 1,
      legalBalls: 12,
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    User.findById = orig.userFindById;
    Match.findById = orig.matchFindById;
    Innings.find = orig.inningsFind;
    Prediction.find = orig.predFind;
    Prediction.findOne = orig.predFindOne;
    Prediction.create = orig.predCreate;
    Prediction.findOneAndDelete = orig.predFindOneAndDelete;
  });

  test('Requires auth (401) and validates invalid matchId / team / runs', async () => {
    const noAuth = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`);
    assert.equal(noAuth.status, 401);

    const badId = await fetch(`${baseUrl}/api/matches/not-an-id/predictions`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(badId.status, 400);

    const badTeam = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'Mars XI' }),
    });
    assert.equal(badTeam.status, 400);

    const badRuns = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'India', predictedTotalRuns: 999 }),
    });
    assert.equal(badRuns.status, 400);
  });

  test('Creates, updates, aggregates community poll, and withdraws predictions cleanly', async () => {
    // Fan 1 creates (201)
    const createRes = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'India', predictedTotalRuns: 52, note: 'Strong batting' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.prediction.predictedWinner, 'India');
    assert.equal(created.community.totalVotes, 1);
    assert.equal(created.community.homePercentage, 100);
    assert.equal(created.estimate.isEstimate, true);

    // Fan 2 votes Australia
    const fan2Res = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ predictedWinner: 'Australia', predictedTotalRuns: 48 }),
    });
    assert.equal(fan2Res.status, 201);
    const fan2Data = await fan2Res.json();
    assert.equal(fan2Data.community.totalVotes, 2);
    assert.equal(fan2Data.community.homePercentage, 50);
    assert.equal(fan2Data.community.awayPercentage, 50);
    assert.equal(fan2Data.community.averagePredictedRuns, 50);

    // Fan 1 updates (200) — totalVotes stays 2
    const updateRes = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'Australia', predictedTotalRuns: 44 }),
    });
    assert.equal(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.equal(updated.community.totalVotes, 2);
    assert.equal(updated.community.awayPercentage, 100);

    // Admin-only /all route blocks fan (403) and allows admin (200)
    const fanAll = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions/all`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(fanAll.status, 403);

    const adminAll = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions/all`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminAll.status, 200);
    const adminBody = await adminAll.json();
    assert.equal(adminBody.predictions.length, 2);

    // Withdraw own prediction
    const delRes = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(delRes.status, 200);

    const delAgain = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(delAgain.status, 404);
  });

  test('Completed match blocks changes (409) and grades existing prediction outcome', async () => {
    await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'India' }),
    });

    // Mark match complete with India winning
    const match = matches.get(liveMatchId);
    match.status = 'completed';
    match.currentInnings = 2;
    match.result = 'India won by 8 runs';
    const inn2Id = newId();
    inningsStore.set(String(inn2Id), {
      _id: inn2Id,
      matchId: match._id,
      edition: 1,
      inningsNumber: 2,
      battingTeam: 'Australia',
      bowlingTeam: 'India',
      totalRuns: 20,
      wickets: 6,
      legalBalls: 30,
      target: 29,
    });

    const lockedPost = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan1Token}` },
      body: JSON.stringify({ predictedWinner: 'Australia' }),
    });
    assert.equal(lockedPost.status, 409);

    const lockedDel = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(lockedDel.status, 409);

    const getRes = await fetch(`${baseUrl}/api/matches/${liveMatchId}/predictions`, {
      headers: { Authorization: `Bearer ${fan1Token}` },
    });
    assert.equal(getRes.status, 200);
    const body = await getRes.json();
    assert.equal(body.estimate.isEstimate, false);
    assert.equal(body.estimate.actualWinner, 'India');
    assert.equal(body.myPrediction.status, 'correct');
  });
});

describe('MongoDB Atlas live prediction persistence', () => {
  const skipReason = realMongoUri
    ? false
    : 'MONGO_URI / TEST_MONGO_URI is not set in this environment';

  test('enforces unique (matchId, edition, userId) index in Atlas', { skip: skipReason }, async () => {
    await connectDB(realMongoUri);
    const matchId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    try {
      await Prediction.create({ matchId, edition: 1, userId, predictedWinner: 'India' });
      await assert.rejects(
        () => Prediction.create({ matchId, edition: 1, userId, predictedWinner: 'Australia' }),
        (err) => err?.code === 11000
      );
    } finally {
      await Prediction.deleteMany({ matchId, userId });
      await disconnectDB();
    }
  });
});
