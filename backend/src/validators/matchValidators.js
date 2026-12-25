import { z } from 'zod';
import { EXTRA_TYPES, WICKET_TYPES } from '../utils/cricketScoring.js';

export const createMatchSchema = z.object({
  title: z.string({ error: 'Title is required' }).trim().min(3).max(120),
  series: z.string().trim().max(120).optional(),
  format: z.enum(['T20', 'ODI', 'DEMO']).default('T20'),
  oversLimit: z.coerce.number().int().min(1).max(50).default(20),
  venue: z.string({ error: 'Venue is required' }).trim().min(2).max(120),
  teams: z.object({
    home: z.object({
      name: z.string().trim().min(2).max(60),
      shortName: z.string().trim().min(2).max(6).toUpperCase(),
      color: z.string().trim().max(20).optional(),
    }),
    away: z.object({
      name: z.string().trim().min(2).max(60),
      shortName: z.string().trim().min(2).max(6).toUpperCase(),
      color: z.string().trim().max(20).optional(),
    }),
  }),
  tossWinner: z.string().trim().max(60).optional(),
  tossDecision: z.enum(['bat', 'bowl']).default('bat'),
});

export const recordBallSchema = z.object({
  runsOffBat: z.coerce.number().int().min(0).max(6).default(0),
  extraType: z.enum(EXTRA_TYPES).default('none'),
  extraRuns: z.coerce.number().int().min(0).max(10).default(0),
  isWicket: z.boolean().default(false),
  wicketType: z.enum(WICKET_TYPES).default('none'),
  batter: z.string().trim().min(1).max(80).default('Striker'),
  bowler: z.string().trim().min(1).max(80).default('Bowler'),
  dismissedBatter: z.string().trim().max(80).optional(),
  commentary: z.string().trim().max(400).optional(),
});

export function parseSinceParam(rawSince) {
  if (rawSince === undefined || rawSince === '') return 0;
  const parsed = Number(rawSince);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}
