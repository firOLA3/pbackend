import { Request, Response } from 'express';
import { WorkoutSession } from '../models/session.model.js';
import { User } from '../models/user.model.js';
import { Notification } from '../models/notification.model.js';
import { INITIAL_ACHIEVEMENTS } from '../models/achievement.model.js';

export const calculateLevel = (points: number): number => {
  if (points >= 3000) return 5;
  if (points >= 1500) return 4;
  if (points >= 750) return 3;
  if (points >= 250) return 2;
  return 1;
};

/**
 * Helper to calculate daily streak based on UTC calendar dates
 */
const calculateStreak = (lastDate?: Date, newDate: Date = new Date()): number => {
  if (!lastDate) return 1;

  const lastUtc = new Date(Date.UTC(lastDate.getUTCFullYear(), lastDate.getUTCMonth(), lastDate.getUTCDate()));
  const newUtc = new Date(Date.UTC(newDate.getUTCFullYear(), newDate.getUTCMonth(), newDate.getUTCDate()));

  const diffMs = newUtc.getTime() - lastUtc.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    // Same day, streak continues
    return 0; // indicates no increment needed
  } else if (diffDays === 1) {
    // Consecutive day
    return 1; // indicates increment by 1
  } else {
    // Streak broken, reset to 1
    return -1; // indicates reset to 1
  }
};

/**
 * POST /api/workouts/sessions
 * Record a completed or partial workout session (idempotent via clientSessionId)
 */
export const saveSession = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const {
      clientSessionId,
      workoutSlug,
      workoutTitle,
      durationSeconds = 0,
      caloriesBurned = 0,
      exercisesCompleted = 0,
      totalExercises = 0,
      feedback = null,
      status = 'completed',
      notes = '',
      completedAt = new Date(),
    } = req.body;

    if (!clientSessionId || !workoutSlug || !workoutTitle) {
      res.status(400).json({
        success: false,
        message: 'clientSessionId, workoutSlug, and workoutTitle are required',
      });
      return;
    }

    // 1. Idempotency Check: Return existing if already recorded
    const existing = await WorkoutSession.findOne({ clientSessionId });
    if (existing) {
      res.status(200).json({
        success: true,
        message: 'Session already recorded (idempotent response)',
        data: existing,
      });
      return;
    }

    const completedDate = new Date(completedAt);

    // 2. Create and persist new session
    const session = await WorkoutSession.create({
      userId,
      clientSessionId,
      workoutSlug,
      workoutTitle,
      durationSeconds: Math.max(0, Math.round(durationSeconds)),
      caloriesBurned: Math.max(0, Math.round(caloriesBurned)),
      exercisesCompleted: Math.max(0, exercisesCompleted),
      totalExercises: Math.max(0, totalExercises),
      feedback,
      status,
      notes,
      completedAt: completedDate,
    });

    // 3. Atomically update user totals & calculate streak
    const user = await User.findById(userId);
    let updatedStats = user?.stats;
    const newlyUnlockedBadges: Array<{ id: string; title: string; description: string; icon?: string }> = [];

    if (user) {
      if (!user.stats) {
        user.stats = {
          totalWorkouts: 0,
          totalCalories: 0,
          totalMinutes: 0,
          streakDays: 0,
        };
      }

      const minutes = Math.round(durationSeconds / 60);
      user.stats.totalWorkouts = (user.stats.totalWorkouts || 0) + 1;
      user.stats.totalCalories = (user.stats.totalCalories || 0) + Math.round(caloriesBurned);
      user.stats.totalMinutes = (user.stats.totalMinutes || 0) + minutes;

      const streakDelta = calculateStreak(user.stats.lastWorkoutDate, completedDate);
      if (streakDelta === 1) {
        user.stats.streakDays = (user.stats.streakDays || 0) + 1;
      } else if (streakDelta === -1) {
        user.stats.streakDays = 1;
      } else if (!user.stats.streakDays) {
        user.stats.streakDays = 1;
      }
      user.stats.lastWorkoutDate = completedDate;

      // 4. Points & Level Progression (Phase 2)
      // 50 base points per workout + 10 points per streak day
      const earnedPoints = 50 + (user.stats.streakDays || 1) * 10;
      user.points = (user.points || 0) + earnedPoints;
      user.level = calculateLevel(user.points);

      // 5. Evaluate Badges & Milestones Unlocks (Phase 2)
      const existingBadgeIds = new Set((user.unlockedBadges || []).map((b) => b.badgeId));

      const checkUnlock = (badgeId: string, condition: boolean) => {
        if (condition && !existingBadgeIds.has(badgeId)) {
          const badgeDef = INITIAL_ACHIEVEMENTS.find((a) => a.id === badgeId);
          if (badgeDef) {
            newlyUnlockedBadges.push({
              id: badgeDef.id,
              title: badgeDef.title,
              description: badgeDef.description,
              icon: badgeDef.icon,
            });
            if (!user.unlockedBadges) user.unlockedBadges = [];
            user.unlockedBadges.push({
              badgeId: badgeDef.id,
              unlockedAt: completedDate,
            });
            existingBadgeIds.add(badgeId);
          }
        }
      };

      // Check conditions
      checkUnlock('starter', (user.stats.totalWorkouts || 0) >= 1);
      checkUnlock('on_fire', (user.stats.streakDays || 0) >= 3);
      checkUnlock('habit_hero', (user.stats.streakDays || 0) >= 7);
      checkUnlock('unstoppable', (user.stats.streakDays || 0) >= 14);
      checkUnlock('high_burn', (user.stats.totalCalories || 0) >= 1000);
      checkUnlock('titan', (user.stats.totalCalories || 0) >= 10000);
      checkUnlock('century_club', (user.stats.totalWorkouts || 0) >= 10);
      checkUnlock('veteran', (user.stats.totalWorkouts || 0) >= 50);
      checkUnlock('legend', (user.stats.totalWorkouts || 0) >= 100);

      const hour = completedDate.getHours();
      const dayOfWeek = completedDate.getDay();
      checkUnlock('early_bird', hour < 8);
      checkUnlock('night_owl', hour >= 21);
      checkUnlock('weekend_warrior', dayOfWeek === 0 || dayOfWeek === 6);

      // Create in-app notifications for each newly unlocked badge
      if (newlyUnlockedBadges.length > 0) {
        for (const b of newlyUnlockedBadges) {
          await Notification.create({
            userId,
            type: 'badge_unlocked',
            title: 'New badge unlocked!',
            message: `You earned ${b.title}: ${b.description}. Keep up the great work!`,
            timestampText: 'Just now',
            read: false,
            section: 'Today',
            data: { badgeId: b.id },
          }).catch(() => null);
        }
      }

      await user.save();
      updatedStats = user.stats;
    }

    res.status(201).json({
      success: true,
      message: 'Workout session recorded successfully',
      data: session,
      stats: updatedStats,
      points: user?.points || 0,
      level: user?.level || 1,
      newlyUnlockedBadges,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to record workout session',
      error: error.message,
    });
  }
};

/**
 * GET /api/workouts/sessions
 * List workout history for authenticated user
 */
export const getSessions = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
    const skip = (page - 1) * limit;

    const [sessions, total] = await Promise.all([
      WorkoutSession.find({ userId })
        .sort({ completedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      WorkoutSession.countDocuments({ userId }),
    ]);

    res.status(200).json({
      success: true,
      count: sessions.length,
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      data: sessions,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve workout sessions',
      error: error.message,
    });
  }
};

/**
 * GET /api/workouts/sessions/:id
 * Retrieve single workout session details
 */
export const getSessionById = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { id } = req.params;

    const session = await WorkoutSession.findOne({ _id: id, userId }).lean();
    if (!session) {
      res.status(404).json({ success: false, message: 'Workout session not found' });
      return;
    }

    res.status(200).json({
      success: true,
      data: session,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch session detail',
      error: error.message,
    });
  }
};
