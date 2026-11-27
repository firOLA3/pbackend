import { Router } from 'express';
import { getAchievements } from '../controllers/achievement.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = Router();

router.get('/', authenticateToken, getAchievements);

export default router;
