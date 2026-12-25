import mongoose from 'mongoose';
import { Match } from '../models/Match.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { ApiError } from '../utils/ApiError.js';
import { chatRateLimiter } from '../utils/chatRateLimiter.js';
import { checkMessageModeration, sendChatMessageSchema } from '../validators/chatValidators.js';

function assertValidObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, `Invalid ${label} format`);
  }
}

/**
 * Returns match-specific chat history ordered oldest -> newest for display,
 * with cursor pagination via `before` (ISO timestamp).
 */
export async function getChatHistory(matchId, { limit = 50, before = null } = {}) {
  assertValidObjectId(matchId, 'match ID');

  const exists = await Match.exists({ _id: matchId });
  if (!exists) {
    throw new ApiError(404, 'Match not found');
  }

  const query = { matchId };
  if (before) {
    const beforeDate = new Date(before);
    if (Number.isNaN(beforeDate.getTime())) {
      throw new ApiError(400, 'Query parameter "before" must be a valid ISO timestamp');
    }
    query.createdAt = { $lt: beforeDate };
  }

  // Fetch limit + 1 newest-first to determine whether older pages exist
  const docs = await ChatMessage.find(query)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1);

  const hasMore = docs.length > limit;
  const pageDocs = hasMore ? docs.slice(0, limit) : docs;
  const ordered = [...pageDocs].reverse().map((d) => d.toJSON());

  const nextBefore =
    hasMore && ordered.length > 0 ? new Date(ordered[0].createdAt).toISOString() : null;

  return {
    matchId: String(matchId),
    messages: ordered,
    hasMore,
    nextBefore,
  };
}

/**
 * Validates, rate-limits, moderates, deduplicates, and persists a chat message.
 * Must persist BEFORE broadcasting to subscribers.
 */
export async function sendChatMessage({ matchId, user, content, clientMessageId }) {
  assertValidObjectId(matchId, 'match ID');

  if (!user?.id) {
    throw new ApiError(401, 'Authentication required');
  }

  // 1. Validate message structure & length
  const parsed = sendChatMessageSchema.safeParse({ content, clientMessageId });
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new ApiError(400, firstIssue?.message || 'Invalid chat message');
  }

  // 2. Ensure match exists
  const exists = await Match.exists({ _id: matchId });
  if (!exists) {
    throw new ApiError(404, 'Match not found');
  }

  // 3. Idempotent deduplication BEFORE charging rate limit
  if (parsed.data.clientMessageId) {
    const existing = await ChatMessage.findOne({
      matchId,
      userId: user.id,
      clientMessageId: parsed.data.clientMessageId,
    });
    if (existing) {
      return { message: existing.toJSON(), duplicate: true };
    }
  }

  // 4. Sliding-window rate limit per user
  const rateCheck = chatRateLimiter.check(user.id);
  if (!rateCheck.allowed) {
    const err = new ApiError(
      429,
      `You are sending messages too quickly. Please wait ${Math.ceil(
        rateCheck.retryAfterMs / 1000
      )}s.`
    );
    err.retryAfterMs = rateCheck.retryAfterMs;
    throw err;
  }

  // 5. Basic content moderation filter
  const modCheck = checkMessageModeration(parsed.data.content);
  if (!modCheck.allowed) {
    throw new ApiError(400, modCheck.reason);
  }

  // 6. Persist to MongoDB
  try {
    const payload = {
      matchId,
      userId: user.id,
      userName: user.name,
      userRole: user.role === 'admin' ? 'admin' : 'fan',
      content: parsed.data.content,
    };
    if (parsed.data.clientMessageId) {
      payload.clientMessageId = parsed.data.clientMessageId;
    }

    const doc = await ChatMessage.create(payload);
    return { message: doc.toJSON(), duplicate: false };
  } catch (err) {
    if (err?.code === 11000 && parsed.data.clientMessageId) {
      const existing = await ChatMessage.findOne({
        matchId,
        userId: user.id,
        clientMessageId: parsed.data.clientMessageId,
      });
      if (existing) {
        return { message: existing.toJSON(), duplicate: true };
      }
    }
    throw err;
  }
}

/**
 * Admin moderation: soft-deletes a chat message while preserving room order.
 */
export async function deleteChatMessage({ matchId, messageId, adminUser, reason = 'Removed by moderator' }) {
  assertValidObjectId(matchId, 'match ID');
  assertValidObjectId(messageId, 'message ID');

  const doc = await ChatMessage.findOne({ _id: messageId, matchId });
  if (!doc) {
    throw new ApiError(404, 'Chat message not found');
  }

  doc.isDeleted = true;
  doc.content = '[Message removed by moderator]';
  doc.deletedBy = adminUser.id;
  doc.deletedReason = reason || 'Removed by moderator';
  await doc.save();

  return { message: doc.toJSON() };
}
