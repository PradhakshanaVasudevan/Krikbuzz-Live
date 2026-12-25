import { Router } from 'express';
import * as chatController from '../controllers/chatController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { moderateMessageSchema, sendChatMessageSchema } from '../validators/chatValidators.js';

const router = Router({ mergeParams: true });

// Authenticated fan/admin chat endpoints
router.get('/', authenticate, chatController.getChatHistory);
router.post('/', authenticate, validate(sendChatMessageSchema), chatController.postChatMessage);

// Admin-only chat moderation
router.delete(
  '/:messageId',
  authenticate,
  authorize('admin'),
  validate(moderateMessageSchema),
  chatController.deleteChatMessage
);

export default router;
