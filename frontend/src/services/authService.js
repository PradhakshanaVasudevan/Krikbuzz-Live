import { apiRequest } from './api.js';

export function signupRequest({ name, email, password }) {
  return apiRequest('/auth/signup', {
    method: 'POST',
    body: { name, email, password },
  });
}

export function loginRequest({ email, password }) {
  return apiRequest('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

export function fetchCurrentUser(token) {
  return apiRequest('/auth/me', {
    method: 'GET',
    token,
  });
}
