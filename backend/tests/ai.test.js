import test, { describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-key-at-least-32-bytes';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CLIENT_ORIGIN = 'https://krikbuzz-live.vercel.app';
process.env.GEMINI_API_KEY = '';

const { default: app } = await import('../src/app.js');
const { User } = await import('../src/models/User.js');
const { Match } = await import('../src/models/Match.js');
const { Innings } = await import('../src/models/Innings.js');
const { Ball } = await import('../src/models/Ball.js');
const { buildGroundedMatchContext } = await import('../src/utils/aiContextBuilder.js');
const { AiInsightCache, aiInsightCache } = await import('../src/utils/aiCache.js');
const {
  aiRateLimiter,
  generateMatchInsight,
  sanitizeProviderMessage,
  setGeminiClientOverride,
} = await import('../src/services/geminiService.js');

function validAiJson(headline = 'India cruising past par') {
  return JSON.stringify({
    headline,
    summary: 'India have scored rapidly with wickets in hand based on the persisted deliveries.',
    sections: [
      { title: 'Batting', body: 'Rohit leads the charge with crisp boundaries.' },
      { title: 'Bowling', body: 'Starc picked up a wicket but conceded runs early.' },
    ],
    keyTakeaways: [
      'Current run rate sits well above the 5-over baseline.',
      'Next over will be pivotal for both sides.',
    ],
  });
}

describe('AI grounded context builder & cache', () => {
  test('Computes exact batting/bowling stats, excludes wides from balls faced, excludes byes from bowler runs', () => {
    const match = {
      title: 'India vs Australia',
      format: 'T20',
      oversLimit: 5,
      edition: 1,
      currentInnings: 1,
      lastSeq: 4,
      status: 'live',
      teams: { home: { name: 'India' }, away: { name: 'Australia' } },
    };
    const inningsList = [
      {
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 13,
        wickets: 1,
        legalBalls: 3,
        overs: '0.3',
        runRate: 26,
      },
    ];
    const balls = [
      { seq: 1, edition: 1, inningsNumber: 1, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 4, totalRuns: 4, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '4' },
      { seq: 2, edition: 1, inningsNumber: 1, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 0, totalRuns: 1, isLegal: false, isWicket: false, extras: { type: 'wide', runs: 1 }, badge: 'WD' },
      { seq: 3, edition: 1, inningsNumber: 1, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 6, totalRuns: 6, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '6' },
      { seq: 4, edition: 1, inningsNumber: 1, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 0, totalRuns: 2, isLegal: true, isWicket: true, wicketType: 'run_out', dismissedBatter: 'Gill', extras: { type: 'bye', runs: 2 }, badge: 'W' },
    ];

    const ctx = buildGroundedMatchContext(match, inningsList, balls);
    assert.equal(ctx.hasSufficientData, true);
    assert.equal(ctx.stats.batters[0].name, 'Rohit');
    assert.equal(ctx.stats.batters[0].runs, 10);
    assert.equal(ctx.stats.batters[0].balls, 3); // wide excluded!
    assert.equal(ctx.stats.bowlers[0].runsConceded, 11); // 2 byes excluded!
    assert.equal(ctx.stats.bowlers[0].wickets, 0); // run_out excluded!
    assert.equal(ctx.stats.bowlers[0].legalBalls, 3);

    // Ensure zero PII keys appear anywhere in context
    const serialized = JSON.stringify(ctx);
    assert.equal(serialized.includes('email'), false);
    assert.equal(serialized.includes('password'), false);
    assert.equal(serialized.includes('token'), false);
  });

  test('AiInsightCache invalidates after TTL or >=3 new balls on live matches', () => {
    const cache = new AiInsightCache({ maxEntries: 2, ttlMs: 10000 });
    cache.set('k1', { ok: true }, { lastSeq: 5, matchStatus: 'live' }, 1000);

    assert.deepEqual(cache.get('k1', 7, 2000), { ok: true });
    assert.equal(cache.get('k1', 8, 2000), null); // progressed >= 3 balls

    cache.set('k2', { ok: true }, { lastSeq: 5, matchStatus: 'live' }, 1000);
    assert.equal(cache.get('k2', 5, 12000), null); // expired TTL
  });

  test('buildGroundedMatchContext suppresses stale result during live first innings', () => {
    const match = {
      title: 'India vs Australia',
      format: 'T20',
      oversLimit: 5,
      edition: 2,
      currentInnings: 1,
      lastSeq: 32,
      status: 'live',
      result: 'Australia won by 7 wickets',
      teams: { home: { name: 'India' }, away: { name: 'Australia' } },
    };
    const inningsList = [
      {
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 8,
        wickets: 0,
        legalBalls: 2,
        overs: '0.2',
        runRate: 24,
      },
    ];
    const ctx = buildGroundedMatchContext(match, inningsList, []);
    assert.equal(ctx.matchMeta.result, '');
  });
});

describe('Gemini AI APIs, mocked provider, errors, caching & rate limit', () => {
  const matches = new Map();
  const inningsStore = new Map();
  const ballsStore = [];
  const users = new Map();
  const orig = {};

  let server;
  let baseUrl;
  let fanToken;
  let fanId;
  let matchId;

  const newId = () => new mongoose.Types.ObjectId();

  before(async () => {
    orig.userFindById = User.findById;
    orig.matchFindById = Match.findById;
    orig.inningsFind = Innings.find;
    orig.ballFind = Ball.find;

    fanId = newId();
    users.set(String(fanId), {
      _id: fanId,
      name: 'AI Test Fan',
      email: 'aifan@secret.local',
      role: 'fan',
      toPublicJSON: () => ({ id: String(fanId), name: 'AI Test Fan', email: 'aifan@secret.local', role: 'fan' }),
    });
    fanToken = jwt.sign({ sub: String(fanId), role: 'fan' }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      algorithm: 'HS256',
    });

    User.findById = async (id) => users.get(String(id)) || null;
    Match.findById = async (id) => matches.get(String(id)) || null;
    Innings.find = (q = {}) => ({
      sort: async () =>
        [...inningsStore.values()]
          .filter((i) => String(i.matchId) === String(q.matchId) && i.edition === q.edition)
          .sort((a, b) => a.inningsNumber - b.inningsNumber),
    });
    Ball.find = (q = {}) => ({
      sort: async () =>
        ballsStore
          .filter((b) => String(b.matchId) === String(q.matchId) && b.edition === q.edition)
          .sort((a, b) => a.seq - b.seq),
    });

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    aiInsightCache.clear();
    aiRateLimiter.reset();
    setGeminiClientOverride(null);
    matches.clear();
    inningsStore.clear();
    ballsStore.length = 0;

    const mId = newId();
    matchId = String(mId);
    matches.set(matchId, {
      _id: mId,
      title: 'India vs Australia',
      format: 'T20',
      oversLimit: 5,
      venue: 'Wankhede Stadium',
      edition: 1,
      currentInnings: 1,
      lastSeq: 3,
      status: 'live',
      result: '',
      teams: { home: { name: 'India' }, away: { name: 'Australia' } },
    });
    const iId = newId();
    inningsStore.set(String(iId), {
      _id: iId,
      matchId: mId,
      edition: 1,
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      totalRuns: 14,
      wickets: 0,
      legalBalls: 3,
      overs: '0.3',
      runRate: 28,
      status: 'in_progress',
    });
    ballsStore.push(
      { matchId: mId, edition: 1, inningsNumber: 1, seq: 1, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 4, totalRuns: 4, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '4' },
      { matchId: mId, edition: 1, inningsNumber: 1, seq: 2, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 6, totalRuns: 6, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '6' },
      { matchId: mId, edition: 1, inningsNumber: 1, seq: 3, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 4, totalRuns: 4, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '4' }
    );
  });

  after(async () => {
    setGeminiClientOverride(null);
    await new Promise((resolve) => server.close(resolve));
    User.findById = orig.userFindById;
    Match.findById = orig.matchFindById;
    Innings.find = orig.inningsFind;
    Ball.find = orig.ballFind;
  });

  test('Requires authentication (401), validates type (400), and never leaks API keys', async () => {
    assert.equal((await fetch(`${baseUrl}/api/matches/${matchId}/ai`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, { method: 'POST' })).status,
      401
    );

    const badType = await fetch(`${baseUrl}/api/matches/${matchId}/ai?type=invalid`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(badType.status, 400);

    const statusRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/status`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.deepEqual(Object.keys(statusBody).sort(), ['configured', 'model']);
    assert.equal('apiKey' in statusBody, false);
  });

  test('Returns insufficient-data explanation without calling Gemini when <2 deliveries exist', async () => {
    let called = false;
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          called = true;
          return { text: validAiJson() };
        },
      },
    });
    ballsStore.length = 1;

    const res = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.hasSufficientData, false);
    assert.equal(data.insight, null);
    assert.equal(called, false);
  });

  test('Generates grounded insight, caches response, never sends PII, and never mutates match data', async () => {
    let callCount = 0;
    let capturedPrompt = '';
    let capturedConfig = null;
    setGeminiClientOverride({
      models: {
        generateContent: async ({ contents, config }) => {
          callCount += 1;
          capturedPrompt = contents;
          capturedConfig = config;
          return { text: validAiJson('Rohit sparks explosive start') };
        },
      },
    });

    const beforeRuns = [...inningsStore.values()][0].totalRuns;

    const r1 = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary' }),
    });
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.cached, false);
    assert.equal(d1.insight.isAiGenerated, true);
    assert.equal(d1.insight.headline, 'Rohit sparks explosive start');
    assert.equal(d1.sourceSnapshot.totalRuns, 14);
    assert.equal(callCount, 1);

    // Ensure deprecated temperature is omitted and output token limit is adequate for JSON
    assert.equal('temperature' in capturedConfig, false);
    assert.equal(capturedConfig.responseMimeType, 'application/json');
    assert.ok(capturedConfig.maxOutputTokens >= 1500);

    // Ensure zero PII or secrets leaked into prompt
    assert.equal(capturedPrompt.includes('aifan@secret.local'), false);
    assert.equal(capturedPrompt.includes(fanToken), false);
    assert.equal(capturedPrompt.includes('JWT_SECRET'), false);

    // Second call returns cached insight without calling Gemini again
    const r2 = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary' }),
    });
    assert.equal(r2.status, 200);
    const d2 = await r2.json();
    assert.equal(d2.cached, true);
    assert.equal(d2.insightSnapshot.lastSeq, 3);
    assert.equal(d2.sourceSnapshot.lastSeq, 3);
    assert.equal(callCount, 1);

    // Advance match by 2 balls (still inside live cache window of < 3 balls):
    // verified sourceSnapshot & stats MUST reflect Seq #5 while insightSnapshot stays Seq #3
    const mDoc = matches.get(matchId);
    const iDoc = [...inningsStore.values()][0];
    mDoc.lastSeq = 5;
    iDoc.totalRuns = 20;
    iDoc.legalBalls = 5;
    iDoc.overs = '0.5';
    iDoc.runRate = 24;
    ballsStore.push(
      { matchId: mDoc._id, edition: 1, inningsNumber: 1, seq: 4, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 2, totalRuns: 2, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '2' },
      { matchId: mDoc._id, edition: 1, inningsNumber: 1, seq: 5, over: 0, batter: 'Rohit', bowler: 'Starc', runsOffBat: 4, totalRuns: 4, isLegal: true, isWicket: false, extras: { type: 'none', runs: 0 }, badge: '4' }
    );

    const cachedGetRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai?type=summary`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(cachedGetRes.status, 200);
    const cachedGet = await cachedGetRes.json();
    assert.equal(cachedGet.cached, true);
    assert.equal(cachedGet.sourceSnapshot.lastSeq, 5);
    assert.equal(cachedGet.sourceSnapshot.totalRuns, 20);
    assert.equal(cachedGet.stats.batters[0].runs, 20);
    assert.equal(cachedGet.insightSnapshot.lastSeq, 3);
    assert.equal(cachedGet.insightSnapshot.totalRuns, 14);
    assert.equal(callCount, 1); // zero extra Gemini calls!

    // Match data remains completely unchanged (still 20, not overwritten)
    assert.equal(iDoc.totalRuns, 20);

    // post_match blocked on live match (409)
    const pmRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'post_match' }),
    });
    assert.equal(pmRes.status, 409);
  });

  test('Handles invalid JSON (502), timeouts (504), upstream 429, upstream 503, and user rate limit (429)', async () => {
    // 1. Invalid non-JSON response -> 502
    setGeminiClientOverride({
      models: { generateContent: async () => ({ text: 'not-valid-json' }) },
    });
    const invalidRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary', forceRefresh: true }),
    });
    assert.equal(invalidRes.status, 502);

    // 2. Provider 429 -> 429
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          const e = new Error('RESOURCE_EXHAUSTED');
          e.status = 429;
          throw e;
        },
      },
    });
    const quotaRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'momentum', forceRefresh: true }),
    });
    assert.equal(quotaRes.status, 429);

    // 3. Provider 503 -> 503
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          const e = new Error('Service unavailable');
          e.status = 503;
          throw e;
        },
      },
    });
    const outageRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'players', forceRefresh: true }),
    });
    assert.equal(outageRes.status, 503);

    // 4. Per-user rate limit blocks 4th forced generation -> 429 + Retry-After
    const limitedRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary', forceRefresh: true }),
    });
    assert.equal(limitedRes.status, 429);
    assert.ok(limitedRes.headers.get('retry-after'));

    // 5. Timeout guard -> 504
    aiRateLimiter.reset();
    setGeminiClientOverride({
      models: {
        generateContent: async () => new Promise((resolve) => setTimeout(() => resolve({ text: validAiJson() }), 250)),
      },
    });
    await assert.rejects(
      () =>
        generateMatchInsight({
          matchId,
          userId: String(fanId),
          type: 'summary',
          forceRefresh: true,
          timeoutMs: 30,
        }),
      (err) => err?.statusCode === 504
    );
  });

  test('Maps 400/403/404 provider errors safely and redacts secrets from diagnostic messages', async () => {
    // 1. Secret redaction check
    const raw =
      'Request failed for https://example.com?key=AIzaSySecret1234567890 with Bearer my.jwt.token';
    const sanitized = sanitizeProviderMessage(raw);
    assert.equal(sanitized.includes('AIzaSySecret1234567890'), false);
    assert.equal(sanitized.includes('my.jwt.token'), false);
    assert.match(sanitized, /\[REDACTED/);

    // 2. 400 INVALID_ARGUMENT -> 502 safe config message
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          const e = new Error('INVALID_ARGUMENT: unsupported parameter');
          e.status = 400;
          throw e;
        },
      },
    });
    const badArgRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'summary', forceRefresh: true }),
    });
    assert.equal(badArgRes.status, 502);
    const badArgBody = await badArgRes.json();
    assert.match(badArgBody.error, /configuration was rejected/i);

    // 3. 403 / API_KEY_INVALID -> 503 safe auth message
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          const e = new Error('API key not valid. Please pass a valid API key.');
          e.status = 403;
          throw e;
        },
      },
    });
    const authErrRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'momentum', forceRefresh: true }),
    });
    assert.equal(authErrRes.status, 503);
    const authErrBody = await authErrRes.json();
    assert.match(authErrBody.error, /authentication failed/i);

    // 4. 404 model not found -> 503 safe model message
    setGeminiClientOverride({
      models: {
        generateContent: async () => {
          const e = new Error('models/gemini-bad is not found for API version v1beta');
          e.status = 404;
          throw e;
        },
      },
    });
    const modelErrRes = await fetch(`${baseUrl}/api/matches/${matchId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ type: 'players', forceRefresh: true }),
    });
    assert.equal(modelErrRes.status, 503);
    const modelErrBody = await modelErrRes.json();
    assert.match(modelErrBody.error, /model is unavailable/i);
  });
});
