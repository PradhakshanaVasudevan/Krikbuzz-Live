export const EXTRA_TYPES = ['none', 'wide', 'no_ball', 'bye', 'leg_bye'];

export const WICKET_TYPES = [
  'none',
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
];

/**
 * Formats legal ball count into standard cricket overs notation (e.g. 8 -> "1.2", 6 -> "1.0").
 */
export function formatOvers(legalBalls = 0) {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Computes current run rate (runs per over) rounded to 2 decimal places.
 */
export function calculateRunRate(totalRuns = 0, legalBalls = 0) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

/**
 * Computes required run rate for a chase.
 * Returns 0 when target is achieved, or null when no balls remain and target is not reached.
 */
export function calculateRequiredRunRate(target, totalRuns, legalBalls, oversLimit) {
  if (!target || target <= 0) return null;
  const runsNeeded = target - totalRuns;
  if (runsNeeded <= 0) return 0;
  const remainingBalls = oversLimit * 6 - legalBalls;
  if (remainingBalls <= 0) return null;
  return Number(((runsNeeded * 6) / remainingBalls).toFixed(2));
}

/**
 * Calculates the scoring impact of a single delivery.
 * Only non-wide, non-no_ball deliveries count as legal deliveries.
 */
export function evaluateDelivery({
  runsOffBat = 0,
  extraType = 'none',
  extraRuns = 0,
  isWicket = false,
  wicketType = 'none',
} = {}) {
  if (!EXTRA_TYPES.includes(extraType)) {
    throw new Error(`Invalid extra type: ${extraType}`);
  }

  let normalizedRunsOffBat = Math.max(0, Math.floor(runsOffBat));
  let normalizedExtraRuns = Math.max(0, Math.floor(extraRuns));

  if (extraType === 'none') {
    normalizedExtraRuns = 0;
  } else if (extraType === 'wide') {
    // Wide always carries at least 1 penalty run and no bat runs
    normalizedRunsOffBat = 0;
    normalizedExtraRuns = Math.max(1, normalizedExtraRuns);
  } else if (extraType === 'no_ball') {
    // No-ball always carries at least 1 penalty run; bat runs are still credited
    normalizedExtraRuns = Math.max(1, normalizedExtraRuns);
  } else if (extraType === 'bye' || extraType === 'leg_bye') {
    normalizedRunsOffBat = 0;
    normalizedExtraRuns = Math.max(1, normalizedExtraRuns);
  }

  const isLegal = extraType !== 'wide' && extraType !== 'no_ball';
  const totalRuns = normalizedRunsOffBat + normalizedExtraRuns;
  const normalizedWicketType = isWicket
    ? WICKET_TYPES.includes(wicketType) && wicketType !== 'none'
      ? wicketType
      : 'caught'
    : 'none';

  return {
    runsOffBat: normalizedRunsOffBat,
    extraType,
    extraRuns: normalizedExtraRuns,
    totalRuns,
    isLegal,
    isWicket: Boolean(isWicket),
    wicketType: normalizedWicketType,
  };
}

/**
 * Computes the next innings totals after applying an evaluated delivery.
 */
export function applyDeliveryToInningsState(state, delivery, oversLimit = 20) {
  const nextTotalRuns = (state.totalRuns || 0) + delivery.totalRuns;
  const nextLegalBalls = (state.legalBalls || 0) + (delivery.isLegal ? 1 : 0);
  const nextWickets = Math.min(10, (state.wickets || 0) + (delivery.isWicket ? 1 : 0));

  const prevExtras = state.extras || {};
  const nextExtras = {
    wides: (prevExtras.wides || 0) + (delivery.extraType === 'wide' ? delivery.extraRuns : 0),
    noBalls: (prevExtras.noBalls || 0) + (delivery.extraType === 'no_ball' ? delivery.extraRuns : 0),
    byes: (prevExtras.byes || 0) + (delivery.extraType === 'bye' ? delivery.extraRuns : 0),
    legByes: (prevExtras.legByes || 0) + (delivery.extraType === 'leg_bye' ? delivery.extraRuns : 0),
  };
  nextExtras.total =
    nextExtras.wides + nextExtras.noBalls + nextExtras.byes + nextExtras.legByes;

  // Over index (0-based) and ball label
  const overIndex = delivery.isLegal
    ? Math.floor((nextLegalBalls - 1) / 6)
    : Math.floor((state.legalBalls || 0) / 6);
  const ballInOver = delivery.isLegal
    ? ((nextLegalBalls - 1) % 6) + 1
    : ((state.legalBalls || 0) % 6) + 1;

  const overs = formatOvers(nextLegalBalls);
  const displayOver = delivery.isLegal
    ? formatOvers(nextLegalBalls)
    : `${overIndex}.${(state.legalBalls || 0) % 6}`;
  const runRate = calculateRunRate(nextTotalRuns, nextLegalBalls);
  const target = state.target || null;
  const requiredRunRate = target
    ? calculateRequiredRunRate(target, nextTotalRuns, nextLegalBalls, oversLimit)
    : null;

  const targetReached = Boolean(target && nextTotalRuns >= target);
  const allOut = nextWickets >= 10;
  const oversCompleted = nextLegalBalls >= oversLimit * 6;
  const isInningsComplete = targetReached || allOut || oversCompleted;

  return {
    totalRuns: nextTotalRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    overs,
    runRate,
    requiredRunRate,
    extras: nextExtras,
    over: overIndex,
    ballInOver,
    displayOver,
    isInningsComplete,
    targetReached,
    allOut,
    oversCompleted,
  };
}

/**
 * Generates a compact ball badge label for over-by-over summary pills.
 */
export function getBallBadge(delivery) {
  if (delivery.isWicket) return 'W';
  if (delivery.extraType === 'wide') {
    return delivery.extraRuns > 1 ? `${delivery.extraRuns}WD` : 'WD';
  }
  if (delivery.extraType === 'no_ball') {
    return delivery.runsOffBat > 0 ? `${delivery.runsOffBat}NB` : 'NB';
  }
  if (delivery.extraType === 'bye') return `${delivery.extraRuns}B`;
  if (delivery.extraType === 'leg_bye') return `${delivery.extraRuns}LB`;
  return String(delivery.runsOffBat);
}
