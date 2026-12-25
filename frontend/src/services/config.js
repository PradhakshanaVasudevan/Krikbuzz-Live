const normalizeBaseUrl = (url) => (url || '').trim().replace(/\/+$/, '');

// Read strictly from Vite environment variables — no hardcoded localhost URLs.
export const API_BASE_URL =
  normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL) || (import.meta.env.DEV ? '/api' : '');

export const WS_URL = normalizeBaseUrl(import.meta.env.VITE_WS_URL);

/**
 * Resolves the native WebSocket endpoint URL for the active environment.
 * - Uses VITE_WS_URL when configured (required for Vercel -> Render production).
 * - In local Vite dev only, falls back to same-origin /ws so the Vite proxy is used.
 * - Never falls back to hardcoded localhost URLs in production.
 * - Does not embed JWTs in the query string; auth is sent via Sec-WebSocket-Protocol.
 */
export function resolveWebSocketUrl() {
  let base = WS_URL;

  if (!base && import.meta.env.DEV && typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${protocol}//${window.location.host}/ws`;
  }

  if (!base) return '';

  try {
    return new URL(base).toString();
  } catch {
    return '';
  }
}
