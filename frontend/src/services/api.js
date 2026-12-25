import { API_BASE_URL } from './config.js';

export class ApiClientError extends Error {
  constructor(message, status, details = []) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.details = details;
  }
}

export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  if (!API_BASE_URL) {
    throw new ApiClientError(
      'API base URL is not configured. Please set VITE_API_BASE_URL.',
      0
    );
  }

  const headers = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiClientError(
      'Unable to reach the server. Please check your connection and try again.',
      0
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ApiClientError(
      data?.error || 'Something went wrong. Please try again.',
      response.status,
      data?.details || []
    );
  }

  return data;
}
