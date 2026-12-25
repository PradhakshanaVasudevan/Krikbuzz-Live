import { apiRequest } from './api.js';

export function fetchCachedAiInsight(matchId, type, token) {
  const params = new URLSearchParams({ type });
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/ai?${params.toString()}`, {
    method: 'GET',
    token,
  });
}

export function generateAiInsight(matchId, { type = 'summary', forceRefresh = false }, token) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/ai/generate`, {
    method: 'POST',
    body: { type, forceRefresh },
    token,
  });
}
