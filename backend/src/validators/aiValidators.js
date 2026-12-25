import { z } from 'zod';

export const AI_INSIGHT_TYPES = ['summary', 'momentum', 'players', 'post_match'];

export const generateInsightSchema = z.object({
  type: z.enum(AI_INSIGHT_TYPES).default('summary'),
  forceRefresh: z.boolean().optional().default(false),
});

export function parseInsightType(raw) {
  if (!raw) return 'summary';
  const candidate = String(raw).trim().toLowerCase();
  return AI_INSIGHT_TYPES.includes(candidate) ? candidate : null;
}

/**
 * Strict Zod schema validating Gemini's structured JSON output.
 * Prevents malformed or oversized responses from reaching clients.
 */
export const aiOutputSchema = z.object({
  headline: z.string().trim().min(3).max(140),
  summary: z.string().trim().min(10).max(900),
  sections: z
    .array(
      z.object({
        title: z.string().trim().min(2).max(80),
        body: z.string().trim().min(5).max(700),
      })
    )
    .min(1)
    .max(5),
  keyTakeaways: z.array(z.string().trim().min(3).max(220)).min(1).max(6),
});
