import * as matchService from '../services/matchService.js';
import { ballSimulator } from '../services/ballSimulator.js';
import { wsHub } from '../sockets/wsHub.js';
import { parseSinceParam } from '../validators/matchValidators.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';

export async function listMatches(_req, res, next) {
  try {
    const matches = await matchService.listMatches();
    return res.status(200).json({ matches });
  } catch (err) {
    return next(err);
  }
}

export async function getMatch(req, res, next) {
  try {
    const details = await matchService.getMatchDetails(req.params.id);
    return res.status(200).json(details);
  } catch (err) {
    return next(err);
  }
}

/**
 * Exact competition contract:
 * GET /api/matches/:id/balls?since=<seq> -> { "balls": [...] }
 */
export async function getMatchBalls(req, res, next) {
  try {
    const since = parseSinceParam(req.query.since);
    if (since === null) {
      throw new ApiError(400, 'Query parameter "since" must be a non-negative integer');
    }

    const result = await matchService.getBallsSince(req.params.id, since);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function createMatch(req, res, next) {
  try {
    const match = await matchService.createMatch(req.body);
    return res.status(201).json({ match });
  } catch (err) {
    return next(err);
  }
}

export async function recordBall(req, res, next) {
  try {
    const result = await matchService.recordDelivery(req.params.id, req.body, {
      autoLoop: false,
    });
    wsHub.broadcastBall(result);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
}

export function getSimulatorStatus(_req, res) {
  return res.status(200).json({ simulator: ballSimulator.getStatus() });
}

export async function startSimulator(req, res, next) {
  try {
    const intervalMs = req.body?.intervalMs ?? env.simulatorIntervalMs;
    const status = await ballSimulator.start({ intervalMs });
    return res.status(200).json({ simulator: status });
  } catch (err) {
    return next(err);
  }
}

export function stopSimulator(_req, res) {
  const status = ballSimulator.stop();
  return res.status(200).json({ simulator: status });
}
