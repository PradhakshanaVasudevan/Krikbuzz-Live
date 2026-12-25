import { z } from 'zod';

export const upsertPredictionSchema = z.object({
  predictedWinner: z
    .string({ error: 'Please select a team winner' })
    .trim()
    .min(2, 'Please select a valid team')
    .max(80, 'Team name is too long'),
  predictedTotalRuns: z
    .union([z.coerce.number().int().min(0, 'Runs cannot be negative').max(600, 'Runs must not exceed 600'), z.null()])
    .optional(),
  note: z
    .string()
    .trim()
    .max(160, 'Note must not exceed 160 characters')
    .optional()
    .default(''),
});
