import { Innings } from '../models/Innings.js';
import { ensureDemoMatch, recordDelivery } from './matchService.js';

const WEIGHTED_DELIVERIES = [
  { weight: 24, runsOffBat: 0, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 26, runsOffBat: 1, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 12, runsOffBat: 2, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 2, runsOffBat: 3, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 13, runsOffBat: 4, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 7, runsOffBat: 6, extraType: 'none', extraRuns: 0, isWicket: false },
  { weight: 5, runsOffBat: 0, extraType: 'none', extraRuns: 0, isWicket: true },
  { weight: 4, runsOffBat: 0, extraType: 'wide', extraRuns: 1, isWicket: false },
  { weight: 3, runsOffBat: 0, extraType: 'no_ball', extraRuns: 1, isWicket: false },
  { weight: 2, runsOffBat: 0, extraType: 'bye', extraRuns: 1, isWicket: false },
  { weight: 2, runsOffBat: 0, extraType: 'leg_bye', extraRuns: 1, isWicket: false },
];

const WICKET_OUTCOMES = ['bowled', 'caught', 'lbw', 'run_out', 'stumped'];

function pickRandomDelivery(rng = Math.random) {
  const totalWeight = WEIGHTED_DELIVERIES.reduce((sum, item) => sum + item.weight, 0);
  let cursor = rng() * totalWeight;
  let chosen = WEIGHTED_DELIVERIES[0];

  for (const item of WEIGHTED_DELIVERIES) {
    cursor -= item.weight;
    if (cursor <= 0) {
      chosen = item;
      break;
    }
  }

  return {
    runsOffBat: chosen.runsOffBat,
    extraType: chosen.extraType,
    extraRuns: chosen.extraRuns,
    isWicket: chosen.isWicket,
    wicketType: chosen.isWicket
      ? WICKET_OUTCOMES[Math.floor(rng() * WICKET_OUTCOMES.length)]
      : 'none',
  };
}

/**
 * Always-live singleton ball simulator.
 * - Independent of the HTTP request lifecycle
 * - Guarantees at least one delivery every 3 seconds (default 2500ms)
 * - Single-instance & single-flight locks prevent duplicate deliveries
 */
class BallSimulator {
  constructor() {
    this.timer = null;
    this.isRunning = false;
    this.isTicking = false;
    this.intervalMs = 2500;
    this.matchId = null;
    this.lastTickAt = null;
    this.lastSeq = 0;
    this.ticksGenerated = 0;
    this.onBallPublished = null; // Future hook for M3 WebSocket broadcaster
  }

  setBallListener(listener) {
    this.onBallPublished = typeof listener === 'function' ? listener : null;
  }

  async start({ intervalMs = 2500, matchId = null } = {}) {
    // Singleton guard: never start a second concurrent simulator loop in this process
    if (this.isRunning) {
      return this.getStatus();
    }

    // Clamp to guarantee at least one delivery every 3 seconds when active
    this.intervalMs = Math.max(500, Math.min(2900, Number(intervalMs) || 2500));

    if (matchId) {
      this.matchId = String(matchId);
    } else {
      const demoMatch = await ensureDemoMatch();
      this.matchId = demoMatch._id.toString();
      this.lastSeq = demoMatch.lastSeq || 0;
    }

    this.isRunning = true;

    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        console.error('[BallSimulator] Tick failed:', err.message);
      });
    }, this.intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    console.log(
      `Ball simulator started (matchId: ${this.matchId}, interval: ${this.intervalMs}ms)`
    );
    return this.getStatus();
  }

  async tick(customDelivery = null) {
    // Single-flight guard: prevents overlapping writes if a DB write is slow
    if (this.isTicking || !this.matchId) {
      return null;
    }

    this.isTicking = true;
    try {
      const match = await ensureDemoMatch();
      const targetMatchId = this.matchId || match._id.toString();
      const activeInnings = await Innings.findOne({
        matchId: targetMatchId,
        edition: match.edition,
        inningsNumber: match.currentInnings,
      }).lean();

      const generated = customDelivery || pickRandomDelivery();
      const deliveryInput = {
        ...generated,
        batter: generated.batter || activeInnings?.currentBatters?.striker || 'Striker',
        bowler: generated.bowler || activeInnings?.currentBowler || 'Bowler',
      };

      // Persists delivery to MongoDB BEFORE publishing to listeners
      const result = await recordDelivery(targetMatchId, deliveryInput, { autoLoop: true });
      this.lastTickAt = new Date().toISOString();
      this.lastSeq = result.ball.seq;
      this.ticksGenerated += 1;

      if (this.onBallPublished) {
        this.onBallPublished(result);
      }

      return result;
    } catch (err) {
      // Gracefully skip duplicate sequence race conditions without crashing the loop
      if (err?.code === 11000) {
        return null;
      }
      throw err;
    } finally {
      this.isTicking = false;
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
    return this.getStatus();
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
      isTicking: this.isTicking,
      matchId: this.matchId,
      intervalMs: this.intervalMs,
      lastTickAt: this.lastTickAt,
      lastSeq: this.lastSeq,
      ticksGenerated: this.ticksGenerated,
    };
  }
}

export const ballSimulator = new BallSimulator();
export { pickRandomDelivery };
