import mongoose from 'mongoose';
import { Match } from '../models/Match.js';
import { Innings } from '../models/Innings.js';
import { Ball } from '../models/Ball.js';
import { ApiError } from '../utils/ApiError.js';
import {
  applyDeliveryToInningsState,
  evaluateDelivery,
  getBallBadge,
} from '../utils/cricketScoring.js';

export const DEMO_LINEUPS = {
  IND: {
    name: 'India',
    shortName: 'IND',
    color: '#10b981',
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Hardik Pandya',
      'Rishabh Pant',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Mohammed Siraj',
    ],
    bowlers: ['Jasprit Bumrah', 'Mohammed Siraj', 'Hardik Pandya', 'Kuldeep Yadav', 'Ravindra Jadeja'],
  },
  AUS: {
    name: 'Australia',
    shortName: 'AUS',
    color: '#f59e0b',
    batters: [
      'Travis Head',
      'David Warner',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Josh Hazlewood',
    ],
    bowlers: ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Glenn Maxwell', 'Adam Zampa'],
  },
};

function assertValidObjectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid match ID format');
  }
}

function buildScoreSummary(innings) {
  return {
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: innings.overs,
    runRate: innings.runRate,
    target: innings.target ?? null,
    requiredRunRate: innings.requiredRunRate ?? null,
  };
}

function buildDefaultCommentary({ batter, bowler, delivery, badge }) {
  if (delivery.isWicket) {
    return `${bowler} strikes! ${batter} is out (${delivery.wicketType.replace('_', ' ')}). Big breakthrough!`;
  }
  if (delivery.extraType === 'wide') {
    return `${bowler} drifts down the leg side — ${delivery.extraRuns > 1 ? `${delivery.extraRuns} wides` : 'wide ball'}.`;
  }
  if (delivery.extraType === 'no_ball') {
    return `Overstepped by ${bowler}! No-ball${delivery.runsOffBat > 0 ? ` and ${batter} scores ${delivery.runsOffBat} off the bat` : ''}.`;
  }
  if (delivery.extraType === 'bye') {
    return `Missed by keeper — ${delivery.extraRuns} bye${delivery.extraRuns > 1 ? 's' : ''} taken.`;
  }
  if (delivery.extraType === 'leg_bye') {
    return `Off the pads, they sneak ${delivery.extraRuns} leg bye${delivery.extraRuns > 1 ? 's' : ''}.`;
  }
  if (delivery.runsOffBat === 6) {
    return `SIX! ${batter} launches ${bowler} high into the stands!`;
  }
  if (delivery.runsOffBat === 4) {
    return `FOUR! Crisp timing from ${batter}, races past the boundary rope.`;
  }
  if (delivery.runsOffBat === 0) {
    return `Dot ball. Tight line from ${bowler}, defended solidly by ${batter}.`;
  }
  return `${batter} works ${bowler} for ${badge} run${delivery.runsOffBat > 1 ? 's' : ''}.`;
}

function getLineupForTeam(teamName, fallbackNames = ['Batter 1', 'Batter 2'], fallbackBowlers = ['Bowler 1']) {
  const entry = Object.values(DEMO_LINEUPS).find(
    (team) => team.name.toLowerCase() === String(teamName).toLowerCase()
  );
  if (entry) {
    return { batters: entry.batters, bowlers: entry.bowlers };
  }
  return { batters: fallbackNames, bowlers: fallbackBowlers };
}

/**
 * Ensures the persistent always-live demo match exists and has its active innings initialized.
 */
export async function ensureDemoMatch() {
  let match = await Match.findOne({ isDemo: true }).sort({ createdAt: 1 });

  if (!match) {
    const home = DEMO_LINEUPS.IND;
    const away = DEMO_LINEUPS.AUS;

    match = await Match.create({
      title: `${home.name} vs ${away.name}`,
      series: 'India AI Open Live Demo',
      format: 'T20',
      oversLimit: 5,
      venue: 'Wankhede Stadium, Mumbai',
      teams: {
        home: { name: home.name, shortName: home.shortName, color: home.color },
        away: { name: away.name, shortName: away.shortName, color: away.color },
      },
      tossWinner: home.name,
      tossDecision: 'bat',
      status: 'live',
      currentInnings: 1,
      edition: 1,
      lastSeq: 0,
      isDemo: true,
    });

    const innings = await Innings.create({
      matchId: match._id,
      edition: 1,
      inningsNumber: 1,
      battingTeam: home.name,
      bowlingTeam: away.name,
      status: 'in_progress',
      currentBatters: {
        striker: home.batters[0],
        nonStriker: home.batters[1],
      },
      currentBowler: away.bowlers[0],
    });

    match.scoreSummary = buildScoreSummary(innings);
    match.inningsSnapshots = [buildScoreSummary(innings)];
    await match.save();
    return match;
  }

  // Reconcile lastSeq against persisted balls to avoid duplicates after restart
  const latestBall = await Ball.findOne({ matchId: match._id }).sort({ seq: -1 }).select('seq').lean();
  const authoritativeSeq = Math.max(match.lastSeq || 0, latestBall?.seq || 0);
  let dirty = false;
  if (authoritativeSeq !== match.lastSeq) {
    match.lastSeq = authoritativeSeq;
    dirty = true;
  }

  // Defensively clear any stale winner/result text on a live first innings
  if (match.status === 'live' && match.currentInnings === 1 && match.result) {
    match.result = '';
    dirty = true;
  }

  if (dirty) {
    await match.save();
  }

  const activeInnings = await Innings.findOne({
    matchId: match._id,
    edition: match.edition,
    inningsNumber: match.currentInnings,
  });

  if (!activeInnings) {
    const battingTeam = match.currentInnings === 1 ? match.teams.home.name : match.teams.away.name;
    const bowlingTeam = match.currentInnings === 1 ? match.teams.away.name : match.teams.home.name;
    const batLineup = getLineupForTeam(battingTeam);
    const bowlLineup = getLineupForTeam(bowlingTeam);

    const created = await Innings.create({
      matchId: match._id,
      edition: match.edition,
      inningsNumber: match.currentInnings,
      battingTeam,
      bowlingTeam,
      status: 'in_progress',
      currentBatters: {
        striker: batLineup.batters[0],
        nonStriker: batLineup.batters[1] || batLineup.batters[0],
      },
      currentBowler: bowlLineup.bowlers[0],
    });

    match.scoreSummary = buildScoreSummary(created);
    await match.save();
  }

  return match;
}

export async function listMatches() {
  const matches = await Match.find().sort({ isDemo: -1, updatedAt: -1 });
  return matches.map((m) => m.toJSON());
}

export async function getMatchDetails(matchId) {
  assertValidObjectId(matchId);
  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  const inningsList = await Innings.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ inningsNumber: 1 });

  const currentBalls = await Ball.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ seq: 1 });

  return {
    match: match.toJSON(),
    innings: inningsList.map((i) => i.toJSON()),
    balls: currentBalls.map((b) => b.toJSON()),
  };
}

/**
 * Competition contract endpoint helper:
 * GET /api/matches/:id/balls?since=<seq> -> { balls: [...] }
 */
export async function getBallsSince(matchId, since = 0) {
  assertValidObjectId(matchId);
  const exists = await Match.exists({ _id: matchId });
  if (!exists) {
    throw new ApiError(404, 'Match not found');
  }

  const balls = await Ball.find({
    matchId,
    seq: { $gt: since },
  }).sort({ seq: 1 });

  return { balls: balls.map((b) => b.toJSON()) };
}

export async function createMatch(payload) {
  const homeBatsFirst = payload.tossDecision === 'bat'
    ? (payload.tossWinner ? payload.tossWinner === payload.teams.home.name : true)
    : (payload.tossWinner ? payload.tossWinner !== payload.teams.home.name : false);

  const battingTeam = homeBatsFirst ? payload.teams.home.name : payload.teams.away.name;
  const bowlingTeam = homeBatsFirst ? payload.teams.away.name : payload.teams.home.name;

  const match = await Match.create({
    ...payload,
    tossWinner: payload.tossWinner || payload.teams.home.name,
    status: 'live',
    currentInnings: 1,
    edition: 1,
    lastSeq: 0,
    isDemo: false,
  });

  const batLineup = getLineupForTeam(battingTeam);
  const bowlLineup = getLineupForTeam(bowlingTeam);

  const innings = await Innings.create({
    matchId: match._id,
    edition: 1,
    inningsNumber: 1,
    battingTeam,
    bowlingTeam,
    status: 'in_progress',
    currentBatters: {
      striker: batLineup.batters[0],
      nonStriker: batLineup.batters[1] || batLineup.batters[0],
    },
    currentBowler: bowlLineup.bowlers[0],
  });

  match.scoreSummary = buildScoreSummary(innings);
  match.inningsSnapshots = [buildScoreSummary(innings)];
  await match.save();

  return match.toJSON();
}

/**
 * Persists a single delivery with a monotonically increasing seq number,
 * updates innings totals, and manages innings/loop transitions.
 */
export async function recordDelivery(matchId, deliveryInput, options = {}) {
  assertValidObjectId(matchId);
  const { autoLoop = false } = options;

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  let innings = await Innings.findOne({
    matchId: match._id,
    edition: match.edition,
    inningsNumber: match.currentInnings,
  });

  if (!innings) {
    throw new ApiError(409, 'Active innings not found for this match');
  }

  // If match is completed and not auto-looping, reject further deliveries
  if (match.status === 'completed' && !autoLoop) {
    throw new ApiError(409, 'Match is already completed');
  }

  // Re-check max seq in Ball collection to protect against stale Match.lastSeq
  const latestBall = await Ball.findOne({ matchId: match._id }).sort({ seq: -1 }).select('seq').lean();
  const nextSeq = Math.max(match.lastSeq || 0, latestBall?.seq || 0) + 1;

  const delivery = evaluateDelivery(deliveryInput);
  const nextState = applyDeliveryToInningsState(innings, delivery, match.oversLimit);
  const badge = getBallBadge(delivery);

  const batter = deliveryInput.batter || innings.currentBatters?.striker || 'Striker';
  const bowler = deliveryInput.bowler || innings.currentBowler || 'Bowler';
  const commentary =
    deliveryInput.commentary ||
    buildDefaultCommentary({ batter, bowler, delivery, badge });

  // Persist Ball document FIRST before updating match/innings or publishing
  const ball = await Ball.create({
    matchId: match._id,
    inningsId: innings._id,
    edition: match.edition,
    inningsNumber: innings.inningsNumber,
    seq: nextSeq,
    over: nextState.over,
    ballInOver: nextState.ballInOver,
    displayOver: nextState.displayOver,
    runsOffBat: delivery.runsOffBat,
    extras: {
      type: delivery.extraType,
      runs: delivery.extraRuns,
    },
    totalRuns: delivery.totalRuns,
    isLegal: delivery.isLegal,
    isWicket: delivery.isWicket,
    wicketType: delivery.wicketType,
    dismissedBatter: delivery.isWicket ? deliveryInput.dismissedBatter || batter : '',
    batter,
    bowler,
    badge,
    commentary,
    scoreSnapshot: {
      totalRuns: nextState.totalRuns,
      wickets: nextState.wickets,
      legalBalls: nextState.legalBalls,
      overs: nextState.overs,
      runRate: nextState.runRate,
    },
  });

  // Update active innings document
  innings.totalRuns = nextState.totalRuns;
  innings.wickets = nextState.wickets;
  innings.legalBalls = nextState.legalBalls;
  innings.overs = nextState.overs;
  innings.runRate = nextState.runRate;
  innings.requiredRunRate = nextState.requiredRunRate;
  innings.extras = nextState.extras;
  innings.status = nextState.isInningsComplete ? 'completed' : 'in_progress';

  // Rotate striker/non-striker & bowlers cleanly for live realism
  const batLineup = getLineupForTeam(innings.battingTeam);
  const bowlLineup = getLineupForTeam(innings.bowlingTeam);

  if (delivery.isWicket && nextState.wickets < 10) {
    const nextBatterIdx = Math.min(batLineup.batters.length - 1, nextState.wickets + 1);
    innings.currentBatters.striker = batLineup.batters[nextBatterIdx];
  } else {
    const totalRunCountForStrike = delivery.runsOffBat + (delivery.extraType === 'bye' || delivery.extraType === 'leg_bye' ? delivery.extraRuns : 0);
    if (totalRunCountForStrike % 2 === 1) {
      const prevStriker = innings.currentBatters.striker;
      innings.currentBatters.striker = innings.currentBatters.nonStriker;
      innings.currentBatters.nonStriker = prevStriker;
    }
  }

  // Rotate strike & bowler at end of every completed over
  if (delivery.isLegal && nextState.legalBalls % 6 === 0 && !nextState.isInningsComplete) {
    const prevStriker = innings.currentBatters.striker;
    innings.currentBatters.striker = innings.currentBatters.nonStriker;
    innings.currentBatters.nonStriker = prevStriker;

    const completedOvers = Math.floor(nextState.legalBalls / 6);
    innings.currentBowler = bowlLineup.bowlers[completedOvers % bowlLineup.bowlers.length];
  }

  await innings.save();

  // Persist Match sequence & summary
  match.lastSeq = nextSeq;
  match.status = 'live';
  const updatedSummary = buildScoreSummary(innings);
  match.scoreSummary = updatedSummary;

  const existingSnapIdx = match.inningsSnapshots.findIndex(
    (s) => s.inningsNumber === innings.inningsNumber
  );
  if (existingSnapIdx >= 0) {
    match.inningsSnapshots[existingSnapIdx] = updatedSummary;
  } else {
    match.inningsSnapshots.push(updatedSummary);
  }

  // Handle innings completion transitions
  let transition = null;
  if (nextState.isInningsComplete) {
    if (innings.inningsNumber === 1) {
      const target = innings.totalRuns + 1;
      const nextBattingTeam = innings.bowlingTeam;
      const nextBowlingTeam = innings.battingTeam;
      const nextBatLineup = getLineupForTeam(nextBattingTeam);
      const nextBowlLineup = getLineupForTeam(nextBowlingTeam);

      const secondInnings = await Innings.create({
        matchId: match._id,
        edition: match.edition,
        inningsNumber: 2,
        battingTeam: nextBattingTeam,
        bowlingTeam: nextBowlingTeam,
        target,
        requiredRunRate: Number(((target * 6) / (match.oversLimit * 6)).toFixed(2)),
        status: 'in_progress',
        currentBatters: {
          striker: nextBatLineup.batters[0],
          nonStriker: nextBatLineup.batters[1] || nextBatLineup.batters[0],
        },
        currentBowler: nextBowlLineup.bowlers[0],
      });

      match.currentInnings = 2;
      match.result = `${nextBattingTeam} need ${target} runs to win`;
      match.scoreSummary = buildScoreSummary(secondInnings);
      match.inningsSnapshots.push(buildScoreSummary(secondInnings));
      transition = 'innings_2_started';
    } else {
      // Innings 2 complete — determine result
      const firstInningsSnap = match.inningsSnapshots.find((s) => s.inningsNumber === 1);
      if (nextState.targetReached) {
        const wicketsLeft = Math.max(1, 10 - innings.wickets);
        match.result = `${innings.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft > 1 ? 's' : ''}`;
      } else if (firstInningsSnap && innings.totalRuns === firstInningsSnap.totalRuns) {
        match.result = 'Match tied';
      } else {
        const runMargin = firstInningsSnap
          ? Math.max(1, firstInningsSnap.totalRuns - innings.totalRuns)
          : 0;
        match.result = `${innings.bowlingTeam} won by ${runMargin} run${runMargin > 1 ? 's' : ''}`;
      }

      if (autoLoop) {
        // Loop forever seamlessly while keeping match.lastSeq monotonically increasing
        match.edition += 1;
        match.currentInnings = 1;
        const firstBat = match.teams.home.name;
        const firstBowl = match.teams.away.name;
        const firstBatLineup = getLineupForTeam(firstBat);
        const firstBowlLineup = getLineupForTeam(firstBowl);

        const freshInnings = await Innings.create({
          matchId: match._id,
          edition: match.edition,
          inningsNumber: 1,
          battingTeam: firstBat,
          bowlingTeam: firstBowl,
          status: 'in_progress',
          currentBatters: {
            striker: firstBatLineup.batters[0],
            nonStriker: firstBatLineup.batters[1] || firstBatLineup.batters[0],
          },
          currentBowler: firstBowlLineup.bowlers[0],
        });

        match.status = 'live';
        match.result = '';
        match.inningsSnapshots = [buildScoreSummary(freshInnings)];
        match.scoreSummary = buildScoreSummary(freshInnings);
        transition = 'match_looped';
      } else {
        match.status = 'completed';
        transition = 'match_completed';
      }
    }
  } else if (innings.inningsNumber === 2 && innings.target) {
    const runsNeeded = Math.max(0, innings.target - innings.totalRuns);
    const ballsLeft = Math.max(0, match.oversLimit * 6 - innings.legalBalls);
    match.result = `${innings.battingTeam} need ${runsNeeded} run${runsNeeded !== 1 ? 's' : ''} from ${ballsLeft} ball${ballsLeft !== 1 ? 's' : ''}`;
  }

  await match.save();

  return {
    ball: ball.toJSON(),
    innings: innings.toJSON(),
    match: match.toJSON(),
    transition,
  };
}
