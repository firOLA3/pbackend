import { Router } from 'express';
import {
  getWorkouts,
  getWorkoutBySlug,
  getSavedWorkouts,
  saveWorkout,
  unsaveWorkout,
} from '../controllers/workout.controller.js';
import {
  saveSession,
  getSessions,
  getSessionById,
  updateSessionNotes,
  getSessionStats,
} from '../controllers/session.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = Router();

// Public routes
router.get('/', getWorkouts);

// Protected routes (order matters: /saved and /sessions before /:slug so they are not treated as slugs)
router.get('/saved', authenticateToken as any, getSavedWorkouts);
router.post('/:slug/save', authenticateToken as any, saveWorkout);
router.delete('/:slug/save', authenticateToken as any, unsaveWorkout);

// Session routes (keep /sessions/stats before /sessions/:id)
router.post('/sessions', authenticateToken as any, saveSession);
router.get('/sessions', authenticateToken as any, getSessions);
router.get('/sessions/stats', authenticateToken as any, getSessionStats);
router.get('/sessions/:id', authenticateToken as any, getSessionById);
router.patch('/sessions/:id/notes', authenticateToken as any, updateSessionNotes);

// Public route for workout details
router.get('/:slug', getWorkoutBySlug);

export default router;

