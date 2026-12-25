/**
 * Sliding-window per-user rate limiter for live fan chat.
 * Shared across both WebSocket (`chat_send`) and REST (`POST /chat`) paths.
 */
export class ChatRateLimiter {
  constructor({ maxMessages = 5, windowMs = 10000 } = {}) {
    this.maxMessages = maxMessages;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  check(userId, now = Date.now()) {
    const key = String(userId);
    const cutoff = now - this.windowMs;
    const timestamps = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxMessages) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(250, oldest + this.windowMs - now);
      this.buckets.set(key, timestamps);
      return { allowed: false, retryAfterMs };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return { allowed: true, retryAfterMs: 0 };
  }

  reset() {
    this.buckets.clear();
  }

  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }
}

export const chatRateLimiter = new ChatRateLimiter({
  maxMessages: 5,
  windowMs: 10000,
});
