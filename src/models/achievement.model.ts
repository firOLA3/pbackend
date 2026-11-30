import mongoose, { Document, Schema } from 'mongoose';

export interface IAchievementDefinition {
  id: string;
  title: string;
  description: string;
  type: 'badge' | 'milestone';
  category: 'workout' | 'streak' | 'calories' | 'time';
  targetValue: number;
  unit?: string;
  icon?: string;
  sortOrder: number;
}

export interface IAchievement extends Omit<Document, 'id'>, IAchievementDefinition {
  createdAt: Date;
  updatedAt: Date;
}

const AchievementSchema = new Schema<IAchievement>(
  {
    id: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    type: { type: String, enum: ['badge', 'milestone'], required: true },
    category: { type: String, enum: ['workout', 'streak', 'calories', 'time'], required: true },
    targetValue: { type: Number, required: true },
    unit: { type: String },
    icon: { type: String },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Achievement = mongoose.model<IAchievement>('Achievement', AchievementSchema);

export const INITIAL_ACHIEVEMENTS: IAchievementDefinition[] = [
  // 12 Core Badges
  {
    id: 'starter',
    title: 'Starter',
    description: 'Completed 1st workout',
    type: 'badge',
    category: 'workout',
    targetValue: 1,
    sortOrder: 1,
  },
  {
    id: 'on_fire',
    title: 'On Fire',
    description: '3-day streak',
    type: 'badge',
    category: 'streak',
    targetValue: 3,
    sortOrder: 2,
  },
  {
    id: 'high_burn',
    title: 'High Burn',
    description: 'Burned 1,000+ kcal',
    type: 'badge',
    category: 'calories',
    targetValue: 1000,
    sortOrder: 3,
  },
  {
    id: 'habit_hero',
    title: 'Habit Hero',
    description: '7-day streak',
    type: 'badge',
    category: 'streak',
    targetValue: 7,
    sortOrder: 4,
  },
  {
    id: 'century_club',
    title: 'Century Club',
    description: 'Completed 10 workouts',
    type: 'badge',
    category: 'workout',
    targetValue: 10,
    sortOrder: 5,
  },
  {
    id: 'unstoppable',
    title: 'Unstoppable',
    description: '14-day consistency',
    type: 'badge',
    category: 'streak',
    targetValue: 14,
    sortOrder: 6,
  },
  {
    id: 'titan',
    title: 'Titan',
    description: 'Burned 10,000+ kcal',
    type: 'badge',
    category: 'calories',
    targetValue: 10000,
    sortOrder: 7,
  },
  {
    id: 'veteran',
    title: 'Veteran',
    description: 'Completed 50 workouts',
    type: 'badge',
    category: 'workout',
    targetValue: 50,
    sortOrder: 8,
  },
  {
    id: 'legend',
    title: 'Legend',
    description: 'Completed 100 workouts',
    type: 'badge',
    category: 'workout',
    targetValue: 100,
    sortOrder: 9,
  },
  {
    id: 'early_bird',
    title: 'Early Bird',
    description: 'Completed a workout before 8:00 AM',
    type: 'badge',
    category: 'time',
    targetValue: 1,
    sortOrder: 10,
  },
  {
    id: 'night_owl',
    title: 'Night Owl',
    description: 'Completed a workout after 9:00 PM',
    type: 'badge',
    category: 'time',
    targetValue: 1,
    sortOrder: 11,
  },
  {
    id: 'weekend_warrior',
    title: 'Weekend Warrior',
    description: 'Crushed a workout on Saturday or Sunday',
    type: 'badge',
    category: 'time',
    targetValue: 1,
    sortOrder: 12,
  },
  {
    id: 'step_master',
    title: 'Step Master',
    description: 'Completed the Step Challenge leaderboard goal',
    type: 'badge',
    category: 'workout',
    targetValue: 10000,
    sortOrder: 13,
  },

  // 6 Milestones (Figma #2353:1601)
  {
    id: 'milestone_first_workout',
    title: 'First workout',
    description: 'Get started on your fitness journey',
    type: 'milestone',
    category: 'workout',
    targetValue: 1,
    unit: 'workout',
    sortOrder: 101,
  },
  {
    id: 'milestone_streak_3',
    title: '3-day streak',
    description: 'Build your initial habit',
    type: 'milestone',
    category: 'streak',
    targetValue: 3,
    unit: 'days',
    sortOrder: 102,
  },
  {
    id: 'milestone_workouts_50',
    title: '50 workouts',
    description: 'Halfway to the century mark',
    type: 'milestone',
    category: 'workout',
    targetValue: 50,
    unit: 'workouts',
    sortOrder: 103,
  },
  {
    id: 'milestone_cal_10k',
    title: '10K calories burned',
    description: 'A major energy expenditure milestone',
    type: 'milestone',
    category: 'calories',
    targetValue: 10000,
    unit: 'kcal',
    sortOrder: 104,
  },
  {
    id: 'milestone_streak_14',
    title: '14-day consistency',
    description: 'Two full weeks of unwavering commitment',
    type: 'milestone',
    category: 'streak',
    targetValue: 14,
    unit: 'days',
    sortOrder: 105,
  },
  {
    id: 'milestone_workouts_100',
    title: '100 workouts',
    description: 'The elite century club milestone',
    type: 'milestone',
    category: 'workout',
    targetValue: 100,
    unit: 'workouts',
    sortOrder: 106,
  },
];
