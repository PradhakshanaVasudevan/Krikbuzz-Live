import { Router } from 'express';
import * as predictionController from '../controllers/predictionController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { upsertPredictionSchema } from '../validators/predictionValidators.js';

const router = Router({ mergeParams: true });

// Authenticated fan/admin prediction endpoints
router.get('/', authenticate, predictionController.getPredictions);
router.post('/', authenticate, validate(upsertPredictionSchema), predictionController.upsertPrediction);
router.delete('/me', authenticate, predictionController.deleteMyPrediction);

// Admin-only full prediction oversight
router.get('/all', authenticate, authorize('admin'), predictionController.listAllPredictions);

export default router;
