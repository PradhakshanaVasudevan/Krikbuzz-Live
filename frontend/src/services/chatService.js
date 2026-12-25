import { apiRequest } from './api.js';

export function fetchChatHistory(matchId, token, { limit = 50, before } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set('before', before);
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`, {
    method: 'GET',
    token,
  });
}

export function sendChatMessageHttp(matchId, { content, clientMessageId }, token) {
  return apiRequest(`/matches/${encodeURIComponent(matchId)}/chat`, {
    method: 'POST',
    body: { content, clientMessageId },
    token,
  });
}

export function deleteChatMessageAdmin(matchId, messageId, token, reason = 'Removed by moderator') {
  return apiRequest(
    `/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}`,
    {
      method: 'DELETE',
      body: { reason },
      token,
    }
  );
}
