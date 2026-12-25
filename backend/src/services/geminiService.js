import mongoose from 'mongoose';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { Match } from '../models/Match.js';
import { Innings } from '../models/Innings.js';
import { Ball } from '../models/Ball.js';
import { ApiError } from '../utils/ApiError.js';
import { buildGroundedMatchContext } from '../utils/aiContextBuilder.js';
import { aiInsightCache } from '../utils/aiCache.js';
import { ChatRateLimiter } from '../utils/chatRateLimiter.js';
import { aiOutputSchema } from '../validators/aiValidators.js';

const DEFAULT_TIMEOUT_MS = 15000;
const AI_DISCLAIMER =
  'AI-generated interpretation grounded strictly in persisted match statistics.';

// Per-user rate limit for forced/live AI generations (3 requests per 60 seconds)
export const aiRateLimiter = new ChatRateLimiter({
  maxMessages: 3,
  windowMs: 60000,
});

let customClientOverride = null;
let cachedDefaultClient = null;
let cachedDefaultKey = '';

/**
 * Allows automated tests to inject a mocked Gemini client without calling live paid APIs.
 */
export function setGeminiClientOverride(client) {
  customClientOverride = client;
}

function getGeminiClient() {
  if (customClientOverride) return customClientOverride;

  if (!env.geminiApiKey) {
    throw new ApiError(503, 'Gemini AI insights are not configured on the server.');
  }

  if (!cachedDefaultClient || cachedDefaultKey !== env.geminiApiKey) {
    cachedDefaultClient = new GoogleGenAI({ apiKey: env.geminiApiKey });
    cachedDefaultKey = env.geminiApiKey;
  }

  return cachedDefaultClient;
}

function assertValidObjectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid match ID format');
  }
}

function buildCacheKey(matchId, edition, type) {
  return `${matchId}:${edition}:${type}`;
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  // Strip optional markdown code fences if model adds them
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unwrapped);
  } catch {
    return null;
  }
}

function buildSystemPrompt(type, context) {
  const taskMap = {
    summary:
      'Produce a concise match situation summary covering batting & bowling performance, momentum shifts, chase pressure (if applicable), and key takeaways.',
    momentum:
      'Analyze current momentum, recent over swings, turning points, and chase or defending pressure based strictly on recent deliveries.',
    players:
      'Analyze key batter and bowler performances using only the provided persisted statistics (runs, balls, strike rate, wickets, economy).',
    post_match:
      'Produce a post-match wrap-up highlighting the official final result, standout verified performances, turning points, and key takeaways.',
  };

  return [
    'You are a professional cricket analyst for Krikbuzz Live.',
    'STRICT GROUNDING RULES:',
    '- Use ONLY the verified match JSON provided below.',
    '- NEVER invent or modify scores, wickets, overs, player names, statistics, or match results.',
    '- If a statistic is not present in the data, do not guess it.',
    '- Do not refer to predictions as guaranteed facts.',
    '- Respond ONLY with a valid JSON object matching this exact structure (no markdown fences, no extra text):',
    '{"headline":"string (<=120 chars)","summary":"string (<=800 chars)","sections":[{"title":"string","body":"string"}],"keyTakeaways":["string"]}',
    `TASK (${type}): ${taskMap[type] || taskMap.summary}`,
    '',
    'VERIFIED_MATCH_DATA:',
    JSON.stringify({
      match: context.matchMeta,
      innings: context.inningsSummaries,
      stats: context.stats,
    }),
  ].join('\n');
}

function mapGeminiError(err) {
  if (err instanceof ApiError) return err;

  const msg = String(err?.message || '').toLowerCase();
  const status = err?.status || err?.statusCode || err?.code;

  if (err?.name === 'TimeoutError' || msg.includes('timed out') || msg.includes('timeout')) {
    return new ApiError(504, 'AI insight request timed out. Please try again.');
  }
  if (status === 429 || msg.includes('quota') || msg.includes('rate limit') || msg.includes('resource_exhausted')) {
    return new ApiError(429, 'AI provider rate limit reached. Please try again shortly.');
  }
  if (status === 503 || status === 502 || status === 500 || msg.includes('unavailable') || msg.includes('network')) {
    return new ApiError(503, 'AI insight service is temporarily unavailable.');
  }

  return new ApiError(502, 'Unable to generate AI insight right now.');
}

async function callGeminiWithTimeout(client, { model, prompt, timeoutMs }) {
  let timer;
  const timeoutPromise = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new Error('Gemini API request timed out');
      timeoutErr.name = 'TimeoutError';
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.3,
          maxOutputTokens: 700,
        },
      }),
      timeoutPromise,
    ]);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

async function loadMatchContext(matchId) {
  assertValidObjectId(matchId);

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  const inningsList = await Innings.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ inningsNumber: 1 });

  const balls = await Ball.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ seq: 1 });

  const context = buildGroundedMatchContext(match, inningsList, balls);
  return { match, context };
}

export function getAiStatus() {
  return {
    configured: Boolean(customClientOverride || env.geminiApiKey),
    model: env.geminiModel,
  };
}

/**
 * Returns grounded match stats and any cached AI insight WITHOUT calling Gemini.
 */
export async function getCachedMatchInsight(matchId, type = 'summary') {
  const { match, context } = await loadMatchContext(matchId);
  const cacheKey = buildCacheKey(match._id.toString(), match.edition, type);
  const cachedEntry = aiInsightCache.get(cacheKey, context.sourceSnapshot.lastSeq);

  return {
    matchId: match._id.toString(),
    type,
    configured: Boolean(customClientOverride || env.geminiApiKey),
    model: env.geminiModel,
    hasSufficientData: context.hasSufficientData,
    insufficientReason: context.insufficientReason,
    cached: Boolean(cachedEntry),
    generatedAt: cachedEntry?.generatedAt || null,
    sourceSnapshot: cachedEntry?.sourceSnapshot || context.sourceSnapshot,
    stats: context.stats,
    insight: cachedEntry?.insight || null,
  };
}

/**
 * Generates (or serves cached) grounded Gemini AI insight for a match.
 * Read-only over persisted Match/Innings/Ball records.
 */
export async function generateMatchInsight({
  matchId,
  userId,
  type = 'summary',
  forceRefresh = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const { match, context } = await loadMatchContext(matchId);

  if (!context.hasSufficientData) {
    return {
      matchId: match._id.toString(),
      type,
      configured: Boolean(customClientOverride || env.geminiApiKey),
      model: env.geminiModel,
      hasSufficientData: false,
      insufficientReason: context.insufficientReason,
      cached: false,
      generatedAt: null,
      sourceSnapshot: context.sourceSnapshot,
      stats: context.stats,
      insight: null,
    };
  }

  if (type === 'post_match' && match.status !== 'completed') {
    throw new ApiError(409, 'Post-match summary is only available after the match is completed.');
  }

  const cacheKey = buildCacheKey(match._id.toString(), match.edition, type);

  if (!forceRefresh) {
    const cachedEntry = aiInsightCache.get(cacheKey, context.sourceSnapshot.lastSeq);
    if (cachedEntry) {
      return {
        matchId: match._id.toString(),
        type,
        configured: true,
        model: env.geminiModel,
        hasSufficientData: true,
        insufficientReason: null,
        cached: true,
        generatedAt: cachedEntry.generatedAt,
        sourceSnapshot: cachedEntry.sourceSnapshot,
        stats: context.stats,
        insight: cachedEntry.insight,
      };
    }
  }

  // Enforce per-user rate limit only when invoking Gemini API
  const rateCheck = aiRateLimiter.check(userId);
  if (!rateCheck.allowed) {
    const err = new ApiError(
      429,
      `AI refresh limit reached. Please wait ${Math.ceil(rateCheck.retryAfterMs / 1000)}s.`
    );
    err.retryAfterMs = rateCheck.retryAfterMs;
    throw err;
  }

  const client = getGeminiClient();
  const prompt = buildSystemPrompt(type, context);

  let rawResponse;
  try {
    rawResponse = await callGeminiWithTimeout(client, {
      model: env.geminiModel,
      prompt,
      timeoutMs,
    });
  } catch (err) {
    throw mapGeminiError(err);
  }

  const text = rawResponse?.text;
  const parsedJson = extractJsonObject(text);
  const validated = aiOutputSchema.safeParse(parsedJson);

  if (!validated.success) {
    throw new ApiError(502, 'AI provider returned an invalid insight format.');
  }

  const insight = {
    ...validated.data,
    isAiGenerated: true,
    disclaimer: AI_DISCLAIMER,
  };
  const generatedAt = new Date().toISOString();

  aiInsightCache.set(
    cacheKey,
    {
      insight,
      generatedAt,
      sourceSnapshot: context.sourceSnapshot,
    },
    {
      lastSeq: context.sourceSnapshot.lastSeq,
      matchStatus: match.status,
    }
  );

  return {
    matchId: match._id.toString(),
    type,
    configured: true,
    model: env.geminiModel,
    hasSufficientData: true,
    insufficientReason: null,
    cached: false,
    generatedAt,
    sourceSnapshot: context.sourceSnapshot,
    stats: context.stats,
    insight,
  };
}
