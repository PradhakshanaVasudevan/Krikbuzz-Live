/**
 * Bounded in-memory cache for AI insights to control Gemini API cost and latency.
 */
export class AiInsightCache {
  constructor({ maxEntries = 100, ttlMs = 30000 } = {}) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.entries = new Map();
  }

  get(key, currentSeq = 0, now = Date.now()) {
    const entry = this.entries.get(key);
    if (!entry) return null;

    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }

    // Invalidate live cache if match progressed significantly (more than 3 new balls)
    if (entry.matchStatus === 'live' && currentSeq - entry.lastSeq >= 3) {
      this.entries.delete(key);
      return null;
    }

    return entry.value;
  }

  set(key, value, { lastSeq = 0, matchStatus = 'live' } = {}, now = Date.now()) {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const oldestKey = this.entries.keys().next().value;
      this.entries.delete(oldestKey);
    }

    // Completed matches can be cached longer (10 min) since data no longer changes
    const effectiveTtl = matchStatus === 'completed' ? 600000 : this.ttlMs;
    this.entries.set(key, {
      value,
      lastSeq,
      matchStatus,
      expiresAt: now + effectiveTtl,
    });
  }

  clear() {
    this.entries.clear();
  }
}

export const aiInsightCache = new AiInsightCache({
  maxEntries: 100,
  ttlMs: 30000,
});
