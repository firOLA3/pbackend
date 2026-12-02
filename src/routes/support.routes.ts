import { Router } from 'express';
import {
  createSupportTicket,
  submitFeedback,
  listMyTickets,
  logClientError,
} from '../controllers/support.controller.js';
import { authenticateToken, optionalAuthToken } from '../middleware/auth.middleware.js';
import { telemetryLimiter } from '../middleware/rate-limit.middleware.js';

const router = Router();

// Support inquiry & feedback can include authenticated user context when logged in
router.post('/contact', optionalAuthToken, createSupportTicket);
router.post('/feedback', optionalAuthToken, submitFeedback);
router.post('/client-errors', telemetryLimiter, optionalAuthToken, logClientError);

// User ticket history requires authentication
router.get('/my-tickets', authenticateToken, listMyTickets);

export default router;
