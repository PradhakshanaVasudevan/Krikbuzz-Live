import { Router } from 'express';
import * as aiController from '../controllers/aiController.js';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { generateInsightSchema } from '../validators/aiValidators.js';

const router = Router({ mergeParams: true });

// All AI endpoints require JWT authentication
router.get('/status', authenticate, aiController.getAiStatus);
router.get('/', authenticate, aiController.getMatchInsight);
router.post('/generate', authenticate, validate(generateInsightSchema), aiController.generateMatchInsight);

export default router;
