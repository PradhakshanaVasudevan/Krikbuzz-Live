import * as predictionService from '../services/predictionService.js';

export async function getPredictions(req, res, next) {
  try {
    const result = await predictionService.getMatchPredictions(req.params.id, req.user?.id);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function upsertPrediction(req, res, next) {
  try {
    const result = await predictionService.upsertPrediction(
      req.params.id,
      req.user.id,
      req.body
    );
    return res.status(result.created ? 201 : 200).json({
      prediction: result.prediction,
      estimate: result.estimate,
      community: result.community,
    });
  } catch (err) {
    return next(err);
  }
}

export async function deleteMyPrediction(req, res, next) {
  try {
    const result = await predictionService.deleteMyPrediction(req.params.id, req.user.id);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

export async function listAllPredictions(req, res, next) {
  try {
    const result = await predictionService.listAllPredictions(req.params.id);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}
