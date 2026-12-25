const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

function getParRunRate(format = 'T20', oversLimit = 20) {
  if (format === 'ODI' || oversLimit >= 40) return 5.8;
  if (oversLimit <= 6) return 8.8;
  return 8.2;
}

function getConfidence(totalLegalBalls, totalMatchBalls) {
  if (totalMatchBalls <= 0) return 'low';
  const progress = totalLegalBalls / totalMatchBalls;
  if (progress < 0.2) return 'low';
  if (progress < 0.55) return 'medium';
  return 'high';
}

function buildTeamProbabilities({ homeName, awayName, battingTeam, battingWinProb }) {
  const safeBatting = clamp(Math.round(battingWinProb), 3, 97);
  const safeBowling = 100 - safeBatting;

  if (battingTeam === homeName) {
    return { homeWinProbability: safeBatting, awayWinProbability: safeBowling };
  }
  return { homeWinProbability: safeBowling, awayWinProbability: safeBatting };
}

function resolveActualWinner(match, inningsList = []) {
  const first = inningsList.find((i) => i.inningsNumber === 1);
  const second = inningsList.find((i) => i.inningsNumber === 2);

  if (first && second) {
    if (second.totalRuns >= (second.target || first.totalRuns + 1)) {
      return second.battingTeam;
    }
    if (second.totalRuns === first.totalRuns) {
      return 'Tie';
    }
    return second.bowlingTeam;
  }

  // Fallback to result text if snapshots aren't complete
  const result = String(match?.result || '');
  const home = match?.teams?.home?.name;
  const away = match?.teams?.away?.name;
  if (home && result.startsWith(home)) return home;
  if (away && result.startsWith(away)) return away;
  if (result.toLowerCase().includes('tied')) return 'Tie';
  return null;
}

/**
 * Pure read-only match outcome estimator.
 * Clearly distinguishes calculated live estimates (`isEstimate: true`) from
 * final actual results (`isEstimate: false`).
 */
export function computeMatchPrediction(match, inningsList = []) {
  const homeTeam = match?.teams?.home?.name || 'Home';
  const awayTeam = match?.teams?.away?.name || 'Away';
  const oversLimit = Math.max(1, Number(match?.oversLimit) || 5);
  const maxInningsBalls = oversLimit * 6;
  const parRunRate = getParRunRate(match?.format, oversLimit);
  const parScore = Math.round(oversLimit * parRunRate);

  // Completed match: return ACTUAL result, never an estimate
  if (match?.status === 'completed') {
    const winner = resolveActualWinner(match, inningsList);
    let homeWinProbability = 50;
    let awayWinProbability = 50;
    if (winner === homeTeam) {
      homeWinProbability = 100;
      awayWinProbability = 0;
    } else if (winner === awayTeam) {
      homeWinProbability = 0;
      awayWinProbability = 100;
    }

    return {
      isEstimate: false,
      label: 'Actual Match Result',
      matchStatus: 'completed',
      homeTeam,
      awayTeam,
      homeWinProbability,
      awayWinProbability,
      projectedTotal: null,
      parScore,
      confidence: 'final',
      actualWinner: winner,
      actualResult: match.result || (winner ? `${winner} won` : 'Match completed'),
      factors: ['Match is complete — displaying final result instead of a forecast.'],
      methodology: 'Derived from final recorded innings scores.',
    };
  }

  const activeInnings =
    inningsList.find((i) => i.inningsNumber === match?.currentInnings) ||
    inningsList[inningsList.length - 1] ||
    null;

  // Upcoming or no deliveries bowled yet
  if (!activeInnings || match?.status === 'upcoming' || (activeInnings.legalBalls === 0 && !activeInnings.target)) {
    return {
      isEstimate: true,
      label: 'Calculated Estimate',
      matchStatus: match?.status || 'upcoming',
      homeTeam,
      awayTeam,
      homeWinProbability: 50,
      awayWinProbability: 50,
      projectedTotal: parScore,
      parScore,
      confidence: 'low',
      actualWinner: null,
      actualResult: null,
      factors: [
        `Pre-match baseline set to ${homeTeam} 50% / ${awayTeam} 50%.`,
        `Estimated par score for ${oversLimit} overs: ${parScore} runs.`,
      ],
      methodology: 'Statistical estimate based on format par rate, run rate, and wickets in hand.',
    };
  }

  const totalRuns = Number(activeInnings.totalRuns) || 0;
  const wickets = clamp(Number(activeInnings.wickets) || 0, 0, 10);
  const legalBalls = clamp(Number(activeInnings.legalBalls) || 0, 0, maxInningsBalls);
  const remainingBalls = Math.max(0, maxInningsBalls - legalBalls);
  const wicketsInHand = Math.max(0, 10 - wickets);
  const currentRunRate = legalBalls > 0 ? (totalRuns * 6) / legalBalls : parRunRate;
  const factors = [];

  // Innings 1: Project total score and compare against format par
  if (activeInnings.inningsNumber === 1) {
    const progress = legalBalls / maxInningsBalls;
    const wicketFactor = Math.max(0.45, 1 - wickets * 0.055);
    const blendedFutureRate =
      (currentRunRate * Math.min(0.7, 0.25 + progress * 0.5) +
        parRunRate * (1 - Math.min(0.7, 0.25 + progress * 0.5))) *
      wicketFactor;

    const projectedTotal = Math.round(totalRuns + (remainingBalls / 6) * blendedFutureRate);
    const scoreDelta = projectedTotal - parScore;
    const normalizedDiff = scoreDelta / Math.max(12, parScore * 0.25);
    const logisticProb = 1 / (1 + Math.exp(-normalizedDiff * 1.15));
    const battingWinProb = logisticProb * 100;

    const { homeWinProbability, awayWinProbability } = buildTeamProbabilities({
      homeName: homeTeam,
      awayName: awayTeam,
      battingTeam: activeInnings.battingTeam,
      battingWinProb,
    });

    factors.push(
      `Projected 1st innings total: ${projectedTotal} runs (par: ${parScore}).`
    );
    factors.push(
      `${activeInnings.battingTeam} have ${wicketsInHand} wicket${wicketsInHand !== 1 ? 's' : ''} in hand with ${remainingBalls} legal ball${remainingBalls !== 1 ? 's' : ''} left.`
    );
    if (legalBalls > 0) {
      factors.push(`Current run rate: ${currentRunRate.toFixed(2)} rpo vs par ${parRunRate.toFixed(2)} rpo.`);
    }

    return {
      isEstimate: true,
      label: 'Calculated Estimate',
      matchStatus: 'live',
      homeTeam,
      awayTeam,
      homeWinProbability,
      awayWinProbability,
      projectedTotal,
      parScore,
      confidence: getConfidence(legalBalls, maxInningsBalls * 2),
      actualWinner: null,
      actualResult: null,
      factors,
      methodology: 'Statistical estimate based on blended run rate, wickets in hand, and format par score.',
    };
  }

  // Innings 2: Chase win probability model
  const target = Number(activeInnings.target) || parScore + 1;
  const runsNeeded = Math.max(0, target - totalRuns);
  const requiredRunRate =
    runsNeeded === 0 ? 0 : remainingBalls > 0 ? (runsNeeded * 6) / remainingBalls : 99;

  const ballsProgress = maxInningsBalls + legalBalls;
  const confidence = getConfidence(ballsProgress, maxInningsBalls * 2);

  let battingWinProb;
  if (runsNeeded === 0) {
    battingWinProb = 97;
  } else if (remainingBalls === 0 || wicketsInHand === 0) {
    battingWinProb = 3;
  } else {
    // Combine run-rate pressure with remaining batting resources
    const rateEdge = (Math.max(currentRunRate, parRunRate * 0.85) - requiredRunRate) / Math.max(2.5, parRunRate * 0.45);
    const resourceRatio =
      Math.pow(wicketsInHand / 10, 0.72) * Math.pow(remainingBalls / maxInningsBalls, 0.55);
    const neededRatio = runsNeeded / Math.max(1, target);
    const logit = rateEdge * 0.95 + (resourceRatio - neededRatio) * 2.2;
    battingWinProb = (1 / (1 + Math.exp(-logit))) * 100;
  }

  const { homeWinProbability, awayWinProbability } = buildTeamProbabilities({
    homeName: homeTeam,
    awayName: awayTeam,
    battingTeam: activeInnings.battingTeam,
    battingWinProb,
  });

  const projectedTotal =
    legalBalls > 0
      ? Math.round(
          totalRuns + (remainingBalls / 6) * currentRunRate * Math.max(0.5, 1 - wickets * 0.045)
        )
      : target;

  factors.push(
    `${activeInnings.battingTeam} need ${runsNeeded} run${runsNeeded !== 1 ? 's' : ''} from ${remainingBalls} legal ball${remainingBalls !== 1 ? 's' : ''}.`
  );
  factors.push(
    `Required RR: ${requiredRunRate === 99 ? '∞' : requiredRunRate.toFixed(2)} rpo • Wickets in hand: ${wicketsInHand}.`
  );
  if (legalBalls > 0) {
    factors.push(`Current run rate: ${currentRunRate.toFixed(2)} rpo.`);
  }

  return {
    isEstimate: true,
    label: 'Calculated Estimate',
    matchStatus: 'live',
    homeTeam,
    awayTeam,
    homeWinProbability,
    awayWinProbability,
    projectedTotal,
    parScore: target - 1,
    confidence,
    actualWinner: null,
    actualResult: null,
    factors,
    methodology: 'Statistical chase model combining required run rate, wickets in hand, and remaining balls.',
  };
}
