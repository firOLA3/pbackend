import { Router } from 'express';
import {
  listChallenges,
  getWeeklyLeaderboard,
  getChallengeDetail,
  joinChallenge,
  leaveChallenge,
  checkInChallenge,
} from '../controllers/challenge.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = Router();

router.use(authenticateToken);

router.get('/', listChallenges);
router.get('/leaderboard/weekly', getWeeklyLeaderboard);
router.get('/:slug', getChallengeDetail);
router.post('/:slug/join', joinChallenge);
router.post('/:slug/leave', leaveChallenge);
router.post('/:slug/check-in', checkInChallenge);

export default router;
