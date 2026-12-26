import { calculateRunRate, formatOvers } from './cricketScoring.js';

const MIN_BALLS_FOR_INSIGHT = 2;

function round2(val) {
  return Number((val || 0).toFixed(2));
}

function computeBattingStats(balls) {
  const map = new Map();

  for (const ball of balls) {
    const name = ball.batter || 'Batter';
    if (!map.has(name)) {
      map.set(name, {
        name,
        inningsNumber: ball.inningsNumber,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
      });
    }
    const stat = map.get(name);
    stat.runs += Number(ball.runsOffBat) || 0;
    // Wide deliveries do not count as balls faced by batter
    if (ball.extras?.type !== 'wide') {
      stat.balls += 1;
    }
    if (ball.runsOffBat === 4) stat.fours += 1;
    if (ball.runsOffBat === 6) stat.sixes += 1;
    if (ball.isWicket) {
      const outName = ball.dismissedBatter || name;
      if (!map.has(outName)) {
        map.set(outName, {
          name: outName,
          inningsNumber: ball.inningsNumber,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          isOut: true,
        });
      } else {
        map.get(outName).isOut = true;
      }
    }
  }

  return [...map.values()]
    .map((s) => ({
      ...s,
      strikeRate: s.balls > 0 ? round2((s.runs * 100) / s.balls) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 6);
}

function computeBowlingStats(balls) {
  const map = new Map();

  for (const ball of balls) {
    const name = ball.bowler || 'Bowler';
    if (!map.has(name)) {
      map.set(name, {
        name,
        inningsNumber: ball.inningsNumber,
        legalBalls: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      });
    }
    const stat = map.get(name);
    const extraType = ball.extras?.type || 'none';
    if (ball.isLegal) stat.legalBalls += 1;
    // Byes and leg-byes are not charged against bowler's runs conceded
    if (extraType !== 'bye' && extraType !== 'leg_bye') {
      stat.runsConceded += Number(ball.totalRuns) || 0;
    }
    if (extraType === 'wide') stat.wides += 1;
    if (extraType === 'no_ball') stat.noBalls += 1;
    if (ball.isWicket && ball.wicketType !== 'run_out') {
      stat.wickets += 1;
    }
  }

  return [...map.values()]
    .map((s) => ({
      ...s,
      overs: formatOvers(s.legalBalls),
      economy: s.legalBalls > 0 ? calculateRunRate(s.runsConceded, s.legalBalls) : 0,
    }))
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
    .slice(0, 6);
}

function computeOversSummary(balls) {
  const map = new Map();
  for (const ball of balls) {
    const key = `${ball.inningsNumber}-${ball.over}`;
    if (!map.has(key)) {
      map.set(key, {
        inningsNumber: ball.inningsNumber,
        overNumber: ball.over + 1,
        bowler: ball.bowler,
        runs: 0,
        wickets: 0,
        boundaries: 0,
      });
    }
    const entry = map.get(key);
    entry.runs += Number(ball.totalRuns) || 0;
    if (ball.isWicket) entry.wickets += 1;
    if (ball.runsOffBat === 4 || ball.runsOffBat === 6) entry.boundaries += 1;
  }
  return [...map.values()].sort(
    (a, b) => a.inningsNumber - b.inningsNumber || a.overNumber - b.overNumber
  );
}

/**
 * Builds a strictly sanitized, PII-free, authoritative cricket data context
 * from persisted Match, Innings, and Ball records.
 * Never includes user accounts, emails, passwords, JWTs, or private chat messages.
 */
export function buildGroundedMatchContext(match, inningsList = [], balls = []) {
  const activeInnings =
    inningsList.find((i) => i.inningsNumber === match?.currentInnings) ||
    inningsList[inningsList.length - 1] ||
    null;

  const editionBalls = balls
    .filter((b) => (match?.edition ? b.edition === match.edition : true))
    .sort((a, b) => a.seq - b.seq);

  const activeBalls = activeInnings
    ? editionBalls.filter((b) => b.inningsNumber === activeInnings.inningsNumber)
    : editionBalls;

  const hasSufficientData = Boolean(activeInnings && editionBalls.length >= MIN_BALLS_FOR_INSIGHT);

  const recentBalls = activeBalls.slice(-12);
  const recentRuns = recentBalls.reduce((sum, b) => sum + (Number(b.totalRuns) || 0), 0);
  const recentWickets = recentBalls.filter((b) => b.isWicket).length;
  const recentBoundaries = recentBalls.filter((b) => b.runsOffBat === 4 || b.runsOffBat === 6).length;

  const batters = computeBattingStats(activeBalls);
  const bowlers = computeBowlingStats(activeBalls);
  const oversSummary = computeOversSummary(editionBalls);

  const maxBalls = (Number(match?.oversLimit) || 5) * 6;
  const chase =
    activeInnings?.inningsNumber === 2 && activeInnings.target
      ? {
          target: activeInnings.target,
          runsNeeded: Math.max(0, activeInnings.target - (activeInnings.totalRuns || 0)),
          ballsRemaining: Math.max(0, maxBalls - (activeInnings.legalBalls || 0)),
          requiredRunRate: activeInnings.requiredRunRate ?? null,
        }
      : null;

  const sourceSnapshot = {
    edition: match?.edition ?? 1,
    inningsNumber: activeInnings?.inningsNumber ?? 1,
    battingTeam: activeInnings?.battingTeam ?? match?.teams?.home?.name ?? '',
    bowlingTeam: activeInnings?.bowlingTeam ?? match?.teams?.away?.name ?? '',
    lastSeq: match?.lastSeq ?? editionBalls[editionBalls.length - 1]?.seq ?? 0,
    totalRuns: activeInnings?.totalRuns ?? 0,
    wickets: activeInnings?.wickets ?? 0,
    legalBalls: activeInnings?.legalBalls ?? 0,
    overs: activeInnings?.overs ?? '0.0',
    runRate: activeInnings?.runRate ?? 0,
    ballsAnalyzed: editionBalls.length,
    matchStatus: match?.status ?? 'live',
  };

  return {
    hasSufficientData,
    insufficientReason: hasSufficientData
      ? null
      : `At least ${MIN_BALLS_FOR_INSIGHT} recorded deliveries are required before generating reliable AI insights.`,
    sourceSnapshot,
    matchMeta: {
      title: match?.title || '',
      format: match?.format || 'T20',
      oversLimit: match?.oversLimit || 5,
      venue: match?.venue || '',
      status: match?.status || 'live',
      // Never leak a stale winner/result string while a live first innings is in progress
      result:
        match?.status === 'live' && match?.currentInnings === 1 ? '' : match?.result || '',
      homeTeam: match?.teams?.home?.name || '',
      awayTeam: match?.teams?.away?.name || '',
    },
    inningsSummaries: inningsList.map((i) => ({
      inningsNumber: i.inningsNumber,
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      totalRuns: i.totalRuns,
      wickets: i.wickets,
      overs: i.overs,
      legalBalls: i.legalBalls,
      runRate: i.runRate,
      target: i.target ?? null,
      extras: i.extras || {},
      status: i.status,
    })),
    stats: {
      batters,
      bowlers,
      oversSummary,
      chase,
      momentum: {
        sampleBalls: recentBalls.length,
        runs: recentRuns,
        wickets: recentWickets,
        boundaries: recentBoundaries,
        badges: recentBalls.map((b) => b.badge),
      },
    },
  };
}
