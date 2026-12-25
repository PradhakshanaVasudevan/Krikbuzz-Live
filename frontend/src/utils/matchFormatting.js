export function getBadgeClasses(badge = '0') {
  const normalized = String(badge).toUpperCase();
  if (normalized === 'W') {
    return 'bg-rose-500/20 text-rose-300 border-rose-500/40 ring-1 ring-rose-500/20';
  }
  if (normalized === '6') {
    return 'bg-amber-500/20 text-amber-300 border-amber-400/50 ring-1 ring-amber-400/25';
  }
  if (normalized === '4') {
    return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50 ring-1 ring-emerald-400/25';
  }
  if (
    normalized.includes('WD') ||
    normalized.includes('NB') ||
    normalized.endsWith('B')
  ) {
    return 'bg-sky-500/15 text-sky-300 border-sky-400/35';
  }
  if (normalized === '0') {
    return 'bg-slate-800/90 text-slate-400 border-slate-700/80';
  }
  return 'bg-slate-800 text-slate-100 border-slate-600/80';
}

/**
 * Groups ordered balls (ascending seq) into descending over-by-over summary buckets.
 */
export function groupBallsByOver(balls = []) {
  const map = new Map();

  for (const ball of balls) {
    const key = `${ball.inningsNumber}-${ball.over}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        inningsNumber: ball.inningsNumber,
        overNumber: ball.over + 1, // Human-friendly 1-based over display
        bowler: ball.bowler,
        runs: 0,
        wickets: 0,
        balls: [],
      });
    }
    const group = map.get(key);
    group.runs += ball.totalRuns || 0;
    if (ball.isWicket) group.wickets += 1;
    group.bowler = ball.bowler || group.bowler;
    group.balls.push(ball);
  }

  return [...map.values()].sort((a, b) => {
    if (b.inningsNumber !== a.inningsNumber) return b.inningsNumber - a.inningsNumber;
    return b.overNumber - a.overNumber;
  });
}

export function formatRunRate(rate) {
  if (rate === null || rate === undefined || Number.isNaN(Number(rate))) return '—';
  return Number(rate).toFixed(2);
}
