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

    const includeToday = req.query.includeTodayWorkout === 'true';
    const todayWorkout = includeToday ? await resolveTodayWorkoutForPlan(plan) : undefined;

    res.status(200).json({
      success: true,
      message: 'Plan generated successfully',
      data: plan,
      ...(todayWorkout !== undefined ? { todayWorkout } : {}),
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to generate plan',
      error: error.message,
    });
  }
};

const DAYS_OF_WEEK = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const resolveTodayWorkoutForPlan = async (plan: any) => {
  const schedule: Array<{ dayOfWeek?: string; isRestDay?: boolean; workoutSlug?: string }> =
    Array.isArray(plan?.schedule) ? plan.schedule : [];
  const todayKey = DAYS_OF_WEEK[new Date().getDay()];
  const todayEntry = schedule.find((s) => s.dayOfWeek === todayKey);
  const chosenDay =
    todayEntry && !todayEntry.isRestDay && todayEntry.workoutSlug
      ? todayEntry
      : schedule.find((s) => !s.isRestDay && s.workoutSlug);

  if (chosenDay?.workoutSlug) {
    const workout = await Workout.findOne({ slug: chosenDay.workoutSlug }).lean();
    if (workout) return workout;
  }

  return Workout.findOne({ isFeatured: true }).lean();
};

export const getMyPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    const plan = await Plan.findOne({ userId: user._id }).lean();

    // If user doesn't have a plan yet, generate one automatically
    if (!plan) {
      return generateUserPlan(req, res);
    }

    const includeToday = req.query.includeTodayWorkout === 'true';
    const todayWorkout = includeToday ? await resolveTodayWorkoutForPlan(plan) : undefined;

    res.status(200).json({
      success: true,
      data: plan,
      ...(todayWorkout !== undefined ? { todayWorkout } : {}),
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user plan',
      error: error.message,
    });
  }
};
