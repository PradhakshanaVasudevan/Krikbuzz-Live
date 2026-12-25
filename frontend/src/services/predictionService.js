import { apiRequest } from './api.js';

export function fetchMatchPredictions(matchId, token) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'GET',
    token,
  });
}

export function saveMatchPrediction(matchId, payload, token) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: 'POST',
    body: payload,
    token,
  });
}

export function deleteMyPrediction(matchId, token) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/predictions/me`, {
    method: 'DELETE',
    token,
  });
}
