import { z } from 'zod';

export const onboardingStepSchema = z.object({
  step: z.number().int().min(1).max(6).optional(),
  completed: z.boolean().optional(),
  goals: z.array(z.string()).optional(),
  level: z.enum(['beginner', 'intermediate', 'advanced']).optional(),
  weeklyDays: z.array(z.string()).optional(),
  preferredTime: z.string().optional(),
  remindersEnabled: z.boolean().optional(),
  gender: z.string().optional(),
  age: z.number().int().min(10).max(120).optional(),
  heightCm: z.number().positive().max(300).optional(),
  weightKg: z.number().positive().max(500).optional(),
  targetWeightKg: z.number().positive().max(500).optional(),
  units: z.enum(['metric', 'imperial']).optional(),
  healthKitConnected: z.boolean().optional(),
  notificationsAllowed: z.boolean().optional(),
  timezone: z.string().optional(),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Name cannot be empty').max(60).optional(),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(25, 'Username must be at most 25 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores')
    .toLowerCase()
    .optional(),
  bio: z.string().max(250, 'Bio cannot exceed 250 characters').optional(),
  avatarUrl: z
    .string()
    .refine(
      (val) => val === '' || /^https?:\/\/.+/.test(val) || val.startsWith('/static/'),
      'Avatar must be a valid URL or static path'
    )
    .optional(),
  timezone: z.string().optional(),
  units: z.enum(['metric', 'imperial']).optional(),
});

export const uploadAvatarSchema = z.object({
  image: z.string().min(1, 'Image data is required'),
  mimeType: z.string().optional(),
});

export const checkUsernameSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(25, 'Username must be at most 25 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores')
    .toLowerCase(),
});

export const startTrialSchema = z.object({
  plan: z.enum(['monthly', 'yearly']),
  provider: z.enum(['apple', 'google', 'revenuecat', 'sandbox']).optional(),
});

export const changePlanSchema = z.object({
  plan: z.enum(['monthly', 'yearly']),
});

export const restorePurchasesSchema = z.object({
  provider: z.enum(['apple', 'google', 'revenuecat', 'sandbox']).optional(),
});

export const syncRevenueCatSchema = z.object({
  productIdentifier: z.string().trim().max(120).optional(),
  entitlementId: z.string().trim().max(80).default('premium'),
  plan: z.enum(['monthly', 'yearly']).optional(),
  store: z.string().trim().max(40).optional(),
  isActive: z.boolean(),
  willRenew: z.boolean().optional(),
  periodType: z.enum(['TRIAL', 'INTRO', 'NORMAL', 'PROMOTIONAL', 'PREPAID']).optional(),
  expirationDate: z.string().datetime().nullable().optional(),
});

export const updateNotificationSettingsSchema = z.object({
  workoutReminders: z.boolean().optional(),
  streakAlerts: z.boolean().optional(),
  communityUpdates: z.boolean().optional(),
  likesComments: z.boolean().optional(),
  weeklySummary: z.boolean().optional(),
  tipsNews: z.boolean().optional(),
  quietHoursStart: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'quietHoursStart must use HH:MM 24-hour format')
    .optional(),
  quietHoursEnd: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'quietHoursEnd must use HH:MM 24-hour format')
    .optional(),
});

export const updatePreferencesSchema = z.object({
  language: z.enum(['en', 'es', 'fr', 'pt', 'de', 'it']).optional(),
  appearance: z.enum(['light', 'dark', 'system']).optional(),
});

