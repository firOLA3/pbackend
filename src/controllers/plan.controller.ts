import { type Request, type Response } from 'express';
import { Plan } from '../models/plan.model.js';
import { Workout } from '../models/workout.model.js';
import {
  buildGoalPrioritySequence,
  buildWeeklySchedule,
  filterWorkoutsByLevel,
  normalizeSelectedDays,
} from '../utils/planRules.util.js';

export const generateUserPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const onboarding = user.onboarding || {};
    const level: 'beginner' | 'intermediate' | 'advanced' = onboarding.level || 'beginner';
    const goals: string[] = onboarding.goals?.length > 0 ? onboarding.goals : ['keep_fit'];
    const preferredTime: string = onboarding.preferredTime || '07:00';
    const selectedDays = normalizeSelectedDays(onboarding.weeklyDays || []);

    const allWorkouts = await Workout.find().lean();
    if (!allWorkouts || allWorkouts.length === 0) {
      return res.status(500).json({ success: false, message: 'No workouts available in the database' });
    }

    const eligibleWorkouts = filterWorkoutsByLevel(allWorkouts, level);
    const prioritySequence = buildGoalPrioritySequence(eligibleWorkouts, goals);
    const schedule = buildWeeklySchedule(selectedDays, prioritySequence);

    const plan = await Plan.findOneAndUpdate(
      { userId: user._id },
      {
        level,
        goals,
        sessionsPerWeek: selectedDays.length,
        preferredDays: selectedDays,
        preferredTime,
        schedule,
        generatedAt: new Date(),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({
      success: true,
      message: 'Plan generated successfully',
      data: plan,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to generate plan',
      error: error.message,
    });
  }
};

export const getMyPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    let plan = await Plan.findOne({ userId: user._id }).lean();

    // If user doesn't have a plan yet, generate one automatically
    if (!plan) {
      return generateUserPlan(req, res);
    }

    res.status(200).json({
      success: true,
      data: plan,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user plan',
      error: error.message,
    });
  }
};
