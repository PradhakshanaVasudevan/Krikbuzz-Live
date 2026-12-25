import { z } from 'zod';
import { MAX_CHAT_LENGTH } from '../models/ChatMessage.js';

// Conservative moderation filter for clearly abusive or spam patterns
const BLOCKED_PATTERNS = [
  /\b(fuck|fucking|shit|bitch|bastard|asshole|dickhead|motherfucker)\b/i,
  /\b(buy now|free crypto|click here|whatsapp me)\b/i,
];

const URL_REGEX = /https?:\/\/\S+/gi;

export const sendChatMessageSchema = z.object({
  content: z
    .string({ error: 'Message content is required' })
    .transform((val) => val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim())
    .refine((val) => val.length > 0, { error: 'Message cannot be empty' })
    .refine((val) => val.length <= MAX_CHAT_LENGTH, {
      error: `Message must not exceed ${MAX_CHAT_LENGTH} characters`,
    }),
  clientMessageId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional(),
});

export const moderateMessageSchema = z.object({
  reason: z.string().trim().max(120).optional().default('Removed by moderator'),
});

/**
 * Checks validated message content against basic moderation rules.
 * Returns { allowed: true } or { allowed: false, reason: string }.
 */
export function checkMessageModeration(content) {
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(content)) {
      return {
        allowed: false,
        reason: 'Message blocked by chat moderation guidelines',
      };
    }
  }

  // Excessive repeated character flood (e.g. "aaaaaaaaaaaaa")
  if (/(.)\1{9,}/.test(content)) {
    return {
      allowed: false,
      reason: 'Message blocked for excessive repeated characters',
    };
  }

  // Prevent multi-link spam
  const urls = content.match(URL_REGEX) || [];
  if (urls.length > 1) {
    return {
      allowed: false,
      reason: 'Messages may not contain multiple links',
    };
  }

  return { allowed: true };
}

export function parseChatLimit(rawLimit) {
  if (rawLimit === undefined || rawLimit === '') return 50;
  const num = Number(rawLimit);
  if (!Number.isInteger(num) || num < 1) return null;
  return Math.min(num, 100);
}
