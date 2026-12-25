import { apiRequest } from './api.js';

export function fetchMatches() {
  return apiRequest('/matches');
}

export function fetchMatchDetails(matchId) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}`);
}

/**
 * Uses the exact competition API contract:
 * GET /api/matches/:id/balls?since=<seq> -> { balls: [...] }
 */
export function fetchMatchBallsSince(matchId, since = 0) {
  const safeSince = Number.isInteger(since) && since >= 0 ? since : 0;
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/balls?since=${safeSince}`);
}
