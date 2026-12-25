import mongoose from 'mongoose';
import { Match } from '../models/Match.js';
import { Innings } from '../models/Innings.js';
import { Prediction } from '../models/Prediction.js';
import { ApiError } from '../utils/ApiError.js';
import { computeMatchPrediction } from '../utils/predictionEngine.js';

function assertValidObjectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(400, 'Invalid match ID format');
  }
}

function summarizeCommunityPredictions(predictions = [], homeTeam, awayTeam) {
  const totalVotes = predictions.length;
  let homeVotes = 0;
  let awayVotes = 0;
  let runsSum = 0;
  let runsCount = 0;

  for (const pred of predictions) {
    if (pred.predictedWinner === homeTeam) homeVotes += 1;
    else if (pred.predictedWinner === awayTeam) awayVotes += 1;

    if (typeof pred.predictedTotalRuns === 'number' && !Number.isNaN(pred.predictedTotalRuns)) {
      runsSum += pred.predictedTotalRuns;
      runsCount += 1;
    }
  }

  return {
    totalVotes,
    homeVotes,
    awayVotes,
    homePercentage: totalVotes > 0 ? Math.round((homeVotes / totalVotes) * 100) : 0,
    awayPercentage: totalVotes > 0 ? Math.round((awayVotes / totalVotes) * 100) : 0,
    averagePredictedRuns: runsCount > 0 ? Math.round(runsSum / runsCount) : null,
  };
}

function resolveWinnerFromMatch(match, inningsList = []) {
  if (match.status !== 'completed') return null;
  const estimate = computeMatchPrediction(match, inningsList);
  return estimate.actualWinner || null;
}

function formatPredictionWithOutcome(predDoc, match, actualWinner) {
  const pred = predDoc.toJSON ? predDoc.toJSON() : { ...predDoc };
  if (match.status === 'completed' && actualWinner) {
    if (actualWinner === 'Tie') {
      pred.status = 'void';
    } else {
      pred.status = pred.predictedWinner === actualWinner ? 'correct' : 'incorrect';
    }
  }
  return pred;
}

/**
 * Returns live calculated win probability estimate (clearly distinguished from
 * actual results), community vote breakdown, and the caller's own prediction.
 */
export async function getMatchPredictions(matchId, userId) {
  assertValidObjectId(matchId);

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  const inningsList = await Innings.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ inningsNumber: 1 });

  const allPredictions = await Prediction.find({
    matchId: match._id,
    edition: match.edition,
  });

  const estimate = computeMatchPrediction(match, inningsList);
  const actualWinner = resolveWinnerFromMatch(match, inningsList);
  const homeTeam = match.teams?.home?.name || 'Home';
  const awayTeam = match.teams?.away?.name || 'Away';
  const community = summarizeCommunityPredictions(allPredictions, homeTeam, awayTeam);

  const myDoc = userId
    ? allPredictions.find((p) => String(p.userId) === String(userId)) || null
    : null;

  return {
    matchId: match._id.toString(),
    edition: match.edition,
    matchStatus: match.status,
    estimate,
    community,
    myPrediction: myDoc ? formatPredictionWithOutcome(myDoc, match, actualWinner) : null,
  };
}

/**
 * Creates or updates the authenticated user's prediction for the current match edition.
 * Rejects predictions for completed matches or invalid team names.
 */
export async function upsertPrediction(matchId, userId, payload) {
  assertValidObjectId(matchId);

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  if (match.status === 'completed') {
    throw new ApiError(409, 'Predictions are closed for completed matches');
  }

  const homeTeam = match.teams?.home?.name;
  const awayTeam = match.teams?.away?.name;
  const matchedTeam = [homeTeam, awayTeam].find(
    (name) => name && name.toLowerCase() === payload.predictedWinner.trim().toLowerCase()
  );

  if (!matchedTeam) {
    throw new ApiError(400, `Predicted winner must be either "${homeTeam}" or "${awayTeam}"`);
  }

  const existing = await Prediction.findOne({
    matchId: match._id,
    edition: match.edition,
    userId,
  });

  let created = false;
  let saved;

  const normalizedRuns =
    payload.predictedTotalRuns === undefined ? null : payload.predictedTotalRuns;

  if (existing) {
    existing.predictedWinner = matchedTeam;
    existing.predictedTotalRuns = normalizedRuns;
    existing.note = payload.note || '';
    saved = await existing.save();
  } else {
    created = true;
    saved = await Prediction.create({
      matchId: match._id,
      edition: match.edition,
      userId,
      predictedWinner: matchedTeam,
      predictedTotalRuns: normalizedRuns,
      note: payload.note || '',
      status: 'pending',
    });
  }

  const summary = await getMatchPredictions(matchId, userId);

  return {
    created,
    prediction: saved.toJSON(),
    estimate: summary.estimate,
    community: summary.community,
  };
}

/**
 * Allows an authenticated user to withdraw their own prediction before match completion.
 */
export async function deleteMyPrediction(matchId, userId) {
  assertValidObjectId(matchId);

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  if (match.status === 'completed') {
    throw new ApiError(409, 'Predictions cannot be removed after match completion');
  }

  const removed = await Prediction.findOneAndDelete({
    matchId: match._id,
    edition: match.edition,
    userId,
  });

  if (!removed) {
    throw new ApiError(404, 'No prediction found to delete');
  }

  return { deleted: true, id: removed._id.toString() };
}

/**
 * Admin-only listing of all submitted predictions for the current match edition.
 */
export async function listAllPredictions(matchId) {
  assertValidObjectId(matchId);

  const match = await Match.findById(matchId);
  if (!match) {
    throw new ApiError(404, 'Match not found');
  }

  const inningsList = await Innings.find({
    matchId: match._id,
    edition: match.edition,
  }).sort({ inningsNumber: 1 });

  const actualWinner = resolveWinnerFromMatch(match, inningsList);
  const docs = await Prediction.find({
    matchId: match._id,
    edition: match.edition,
  });

  return {
    matchId: match._id.toString(),
    edition: match.edition,
    predictions: docs.map((d) => formatPredictionWithOutcome(d, match, actualWinner)),
  };
}
