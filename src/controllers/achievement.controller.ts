import { Request, Response } from 'express';
import { User } from '../models/user.model.js';
import { INITIAL_ACHIEVEMENTS } from '../models/achievement.model.js';

export const getAchievements = async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = (req as any).user;
    const userId = authUser?._id || (req as any).tokenPayload?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const user = await User.findById(userId).lean();
    if (!user) {
      res.status(404).json({ success: false, message: 'User not found' });
      return;
    }

    const stats = user.stats || {
      totalWorkouts: 0,
      totalCalories: 0,
      totalMinutes: 0,
      streakDays: 0,
    };

    const points = user.points || 0;
    const level = user.level || 1;

    const nextLevelThresholds: Record<number, number> = {
      1: 250,
      2: 750,
      3: 1500,
      4: 3000,
      5: 5000,
    };
    const nextLevelPoints = nextLevelThresholds[level] || (level * 1000);

    const unlockedMap = new Map<string, Date>();
    (user.unlockedBadges || []).forEach((b) => {
      unlockedMap.set(b.badgeId, b.unlockedAt);
    });

    // 1. Badges
    const badgeDefs = INITIAL_ACHIEVEMENTS.filter((a) => a.type === 'badge');
    const badges = badgeDefs.map((b) => {
      const unlocked = unlockedMap.has(b.id);
      return {
        id: b.id,
        title: b.title,
        description: b.description,
        category: b.category,
        unlocked,
        unlockedAt: unlockedMap.get(b.id) || null,
        targetValue: b.targetValue,
      };
    });

    // 2. Milestones with real-time progression
    const milestoneDefs = INITIAL_ACHIEVEMENTS.filter((a) => a.type === 'milestone');
    const milestones = milestoneDefs.map((m) => {
      let current = 0;
      if (m.category === 'workout') {
        current = stats.totalWorkouts || 0;
      } else if (m.category === 'streak') {
        current = stats.streakDays || 0;
      } else if (m.category === 'calories') {
        current = stats.totalCalories || 0;
      }

      const clampedCurrent = Math.min(current, m.targetValue);
      const progressRatio = Math.min(1, clampedCurrent / m.targetValue);
      const completed = current >= m.targetValue;

      return {
        id: m.id,
        title: m.title,
        description: m.description,
        current: clampedCurrent,
        target: m.targetValue,
        unit: m.unit,
        progressRatio,
        completed,
      };
    });

    const completedMilestones = milestones.filter((m) => m.completed).length;
    const inProgressMilestones = milestones.length - completedMilestones;

    res.status(200).json({
      success: true,
      data: {
        points,
        level,
        nextLevelPoints,
        completedMilestones,
        inProgressMilestones,
        badges,
        milestones,
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch achievements',
      error: error.message,
    });
  }
};
