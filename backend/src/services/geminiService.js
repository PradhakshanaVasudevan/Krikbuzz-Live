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
const MAX_OUTPUT_TOKENS = 1500;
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

function normalizeApiKey(rawKey) {
  return String(rawKey || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function getGeminiClient() {
  if (customClientOverride) return customClientOverride;

  const cleanKey = normalizeApiKey(env.geminiApiKey);
  if (!cleanKey) {
    throw new ApiError(503, 'Gemini AI insights are not configured on the server.');
  }

  if (!cachedDefaultClient || cachedDefaultKey !== cleanKey) {
    cachedDefaultClient = new GoogleGenAI({ apiKey: cleanKey });
    cachedDefaultKey = cleanKey;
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

export function sanitizeProviderMessage(rawMessage) {
  const text = String(rawMessage || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|api_key|apiKey|token)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > 300) {
    return `${text.slice(0, 300)}...`;
  }
  return text;
}

function logGeminiDiagnostic(err, { model, type }) {
  if (env.nodeEnv === 'test') return;
  const status = err?.status || err?.statusCode || null;
  const code = err?.code || err?.error?.status || null;
  console.error('[GeminiError]', {
    provider: 'gemini',
    model,
    type,
    name: err?.name || 'Error',
    status,
    code,
    message: sanitizeProviderMessage(err?.message),
  });
}

function mapGeminiError(err) {
  if (err instanceof ApiError) return err;

  const rawMsg = String(err?.message || '');
  const msg = rawMsg.toLowerCase();
  const status = Number(err?.status || err?.statusCode || 0);
  const code = String(err?.code || err?.error?.status || '').toUpperCase();

  if (err?.name === 'TimeoutError' || msg.includes('timed out') || msg.includes('timeout')) {
    return new ApiError(504, 'AI insight request timed out. Please try again.');
  }
  if (
    status === 429 ||
    code === 'RESOURCE_EXHAUSTED' ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted')
  ) {
    return new ApiError(429, 'AI provider rate limit reached. Please try again shortly.');
  }
  if (
    status === 401 ||
    status === 403 ||
    code === 'UNAUTHENTICATED' ||
    code === 'PERMISSION_DENIED' ||
    msg.includes('api key not valid') ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthenticated')
  ) {
    return new ApiError(503, 'AI service authentication failed. Please contact the administrator.');
  }
  if (
    status === 404 ||
    code === 'NOT_FOUND' ||
    (msg.includes('model') && msg.includes('not found'))
  ) {
    return new ApiError(503, 'Configured AI model is unavailable.');
  }
  if (status === 400 || code === 'INVALID_ARGUMENT' || msg.includes('invalid_argument')) {
    return new ApiError(502, 'AI request configuration was rejected by the provider.');
  }
  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    msg.includes('unavailable') ||
    msg.includes('network')
  ) {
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
    // Omit deprecated `temperature` for compatibility with gemini-3.5-flash-lite & newer models.
    // Generous maxOutputTokens prevents thinking tokens from truncating structured JSON output.
    const response = await Promise.race([
      client.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          maxOutputTokens: MAX_OUTPUT_TOKENS,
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
    // Always return latest live snapshot alongside live stats; keep cached generation snapshot separate
    sourceSnapshot: context.sourceSnapshot,
    insightSnapshot: cachedEntry?.sourceSnapshot || null,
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
      insightSnapshot: null,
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
        sourceSnapshot: context.sourceSnapshot,
        insightSnapshot: cachedEntry.sourceSnapshot,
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
    logGeminiDiagnostic(err, { model: env.geminiModel, type });
    throw mapGeminiError(err);
  }

  const text = rawResponse?.text;
  const parsedJson = extractJsonObject(text);
  const validated = aiOutputSchema.safeParse(parsedJson);

  if (!validated.success) {
    if (env.nodeEnv !== 'test') {
      console.error('[GeminiInvalidOutput]', {
        provider: 'gemini',
        model: env.geminiModel,
        type,
        finishReason: rawResponse?.candidates?.[0]?.finishReason || null,
        textLength: typeof text === 'string' ? text.length : 0,
        parsedJson: Boolean(parsedJson),
        issueCount: validated.error?.issues?.length || 0,
      });
    }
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
    insightSnapshot: context.sourceSnapshot,
    stats: context.stats,
    insight,
  };
}
