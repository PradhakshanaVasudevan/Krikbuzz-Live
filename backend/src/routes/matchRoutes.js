import { Router } from 'express';
import * as matchController from '../controllers/matchController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createMatchSchema, recordBallSchema } from '../validators/matchValidators.js';

const router = Router();

// Admin-only simulator controls (registered before /:id to avoid path collision)
router.get(
  '/simulator/status',
  authenticate,
  authorize('admin'),
  matchController.getSimulatorStatus
);
router.post(
  '/simulator/start',
  authenticate,
  authorize('admin'),
  matchController.startSimulator
);
router.post(
  '/simulator/stop',
  authenticate,
  authorize('admin'),
  matchController.stopSimulator
);

// Public read endpoints (exact competition API contracts)
router.get('/', matchController.listMatches);
router.get('/:id', matchController.getMatch);
router.get('/:id/balls', matchController.getMatchBalls);

// Admin-only match & delivery creation
router.post('/', authenticate, authorize('admin'), validate(createMatchSchema), matchController.createMatch);
router.post(
  '/:id/balls',
  authenticate,
  authorize('admin'),
  validate(recordBallSchema),
  matchController.recordBall
);

export default router;
