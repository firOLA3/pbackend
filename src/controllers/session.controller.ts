import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { WorkoutSession } from '../models/session.model.js';
import { User } from '../models/user.model.js';
import { Notification } from '../models/notification.model.js';
import { INITIAL_ACHIEVEMENTS } from '../models/achievement.model.js';
import { sendPushToUser } from '../services/push.service.js';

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

          sendPushToUser({
            userId,
            title: 'New badge unlocked!',
            body: `You earned ${b.title}: ${b.description}`,
            category: 'streakAlerts',
            channelId: 'community',
            data: { badgeId: b.id, screen: 'Achievements' },
          }).catch(() => {});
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

    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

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

/**
 * PATCH /api/workouts/sessions/:id/notes
 * Save or update personal post-workout notes on a logged session
 */
export const updateSessionNotes = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

    const rawNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 500) : '';

    const session = await WorkoutSession.findOneAndUpdate(
      { _id: id, userId },
      { $set: { notes: rawNotes } },
      { new: true }
    ).lean();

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
      message: 'Failed to update session notes',
      error: error.message,
    });
  }
};

/**
 * GET /api/workouts/sessions/stats?range=week|month|year
 * Aggregates workout stats and time buckets for the Progress tab
 */
export const getSessionStats = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const rawRange = String(req.query.range || 'week').toLowerCase();
    const range: 'week' | 'month' | 'year' =
      rawRange === 'month' || rawRange === 'year' ? rawRange : 'week';

    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;

    let currentStart: Date;
    let prevStart: Date;

    if (range === 'week') {
      currentStart = new Date(now.getTime() - 6 * dayMs);
      currentStart.setHours(0, 0, 0, 0);
      prevStart = new Date(currentStart.getTime() - 7 * dayMs);
    } else if (range === 'month') {
      currentStart = new Date(now.getTime() - 27 * dayMs);
      currentStart.setHours(0, 0, 0, 0);
      prevStart = new Date(currentStart.getTime() - 28 * dayMs);
    } else {
      currentStart = new Date(now.getFullYear(), now.getMonth() - 11, 1, 0, 0, 0, 0);
      prevStart = new Date(now.getFullYear(), now.getMonth() - 23, 1, 0, 0, 0, 0);
    }

    const sessions = await WorkoutSession.find({
      userId,
      completedAt: { $gte: prevStart },
    })
      .select('completedAt durationSeconds caloriesBurned')
      .lean();

    const currentSessions = sessions.filter((s) => new Date(s.completedAt) >= currentStart);
    const prevSessions = sessions.filter(
      (s) => new Date(s.completedAt) >= prevStart && new Date(s.completedAt) < currentStart
    );

    const sumMetrics = (list: typeof sessions) =>
      list.reduce(
        (acc, s) => ({
          workouts: acc.workouts + 1,
          calories: acc.calories + Math.round(s.caloriesBurned || 0),
          minutes: acc.minutes + Math.max(1, Math.round((s.durationSeconds || 0) / 60)),
        }),
        { workouts: 0, calories: 0, minutes: 0 }
      );

    const totals = sumMetrics(currentSessions);
    const prevTotals = sumMetrics(prevSessions);

    const deltaPercent =
      prevTotals.calories > 0
        ? Math.round(((totals.calories - prevTotals.calories) / prevTotals.calories) * 100)
        : totals.calories > 0
          ? 100
          : 0;

    let buckets: Array<{ label: string; workouts: number; calories: number; minutes: number }> = [];

    if (range === 'week') {
      buckets = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(currentStart.getTime() + i * dayMs);
        const nextD = new Date(d.getTime() + dayMs);
        const daySlice = currentSessions.filter((s) => {
          const ts = new Date(s.completedAt);
          return ts >= d && ts < nextD;
        });
        const label = d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2);
        return { label, ...sumMetrics(daySlice) };
      });
    } else if (range === 'month') {
      buckets = Array.from({ length: 4 }, (_, i) => {
        const wStart = new Date(currentStart.getTime() + i * 7 * dayMs);
        const wEnd = new Date(wStart.getTime() + 7 * dayMs);
        const slice = currentSessions.filter((s) => {
          const ts = new Date(s.completedAt);
          return ts >= wStart && ts < wEnd;
        });
        return { label: `W${i + 1}`, ...sumMetrics(slice) };
      });
    } else {
      buckets = Array.from({ length: 12 }, (_, i) => {
        const mStart = new Date(currentStart.getFullYear(), currentStart.getMonth() + i, 1);
        const mEnd = new Date(currentStart.getFullYear(), currentStart.getMonth() + i + 1, 1);
        const slice = currentSessions.filter((s) => {
          const ts = new Date(s.completedAt);
          return ts >= mStart && ts < mEnd;
        });
        const label = mStart.toLocaleDateString('en-US', { month: 'short' }).slice(0, 1);
        return { label, ...sumMetrics(slice) };
      });
    }

    res.status(200).json({
      success: true,
      data: {
        range,
        totals,
        deltaPercent,
        buckets,
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to aggregate workout stats',
      error: error.message,
    });
  }
};
