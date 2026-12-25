import * as geminiService from '../services/geminiService.js';
import { parseInsightType } from '../validators/aiValidators.js';
import { ApiError } from '../utils/ApiError.js';

export function getAiStatus(_req, res) {
  return res.status(200).json(geminiService.getAiStatus());
}

export async function getMatchInsight(req, res, next) {
  try {
    const type = parseInsightType(req.query.type);
    if (!type) {
      throw new ApiError(400, 'Query parameter "type" must be summary, momentum, players, or post_match');
    }

    const result = await geminiService.getCachedMatchInsight(req.params.id, type);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function generateMatchInsight(req, res, next) {
  try {
    const result = await geminiService.generateMatchInsight({
      matchId: req.params.id,
      userId: req.user.id,
      type: req.body.type,
      forceRefresh: req.body.forceRefresh,
    });
    return res.status(200).json(result);
  } catch (err) {
    if (err?.retryAfterMs) {
      res.setHeader('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    }
    return next(err);
  }
}
