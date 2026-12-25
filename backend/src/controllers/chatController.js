import * as chatService from '../services/chatService.js';
import { wsHub } from '../sockets/wsHub.js';
import { parseChatLimit } from '../validators/chatValidators.js';
import { ApiError } from '../utils/ApiError.js';

export async function getChatHistory(req, res, next) {
  try {
    const limit = parseChatLimit(req.query.limit);
    if (limit === null) {
      throw new ApiError(400, 'Query parameter "limit" must be a positive integer');
    }

    const before = req.query.before ? String(req.query.before) : null;
    const result = await chatService.getChatHistory(req.params.id, { limit, before });
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function postChatMessage(req, res, next) {
  try {
    const result = await chatService.sendChatMessage({
      matchId: req.params.id,
      user: req.user,
      content: req.body?.content,
      clientMessageId: req.body?.clientMessageId,
    });

    if (!result.duplicate) {
      wsHub.broadcastChatMessage(req.params.id, result.message);
    }

    return res.status(result.duplicate ? 200 : 201).json({
      message: result.message,
      duplicate: result.duplicate,
    });
  } catch (err) {
    if (err?.retryAfterMs) {
      res.setHeader('Retry-After', String(Math.ceil(err.retryAfterMs / 1000)));
    }
    return next(err);
  }
}

export async function deleteChatMessage(req, res, next) {
  try {
    const result = await chatService.deleteChatMessage({
      matchId: req.params.id,
      messageId: req.params.messageId,
      adminUser: req.user,
      reason: req.body?.reason,
    });

    wsHub.broadcastChatDelete(req.params.id, result.message);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}
