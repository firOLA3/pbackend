import mongoose, { Document, Schema } from 'mongoose';
import bcrypt from 'bcryptjs';

export interface IAuthProvider {
  provider: 'email' | 'google' | 'apple';
  providerId?: string;
}

export interface ICodeDetails {
  codeHash?: string;
  expiresAt?: Date;
  lastSentAt?: Date;
}

export interface IOnboardingData {
  completed: boolean;
  step: number;
  goals: string[];
  level?: 'beginner' | 'intermediate' | 'advanced';
  weeklyDays: string[];
  preferredTime?: string;
  remindersEnabled: boolean;
  gender?: string;
  age?: number;
  heightCm?: number;
  weightKg?: number;
  targetWeightKg?: number;
  units?: 'metric' | 'imperial';
  healthKitConnected?: boolean;
  notificationsAllowed?: boolean;
}

export interface IUnlockedBadge {
  badgeId: string;
  unlockedAt: Date;
}

export interface IDevicesSettings {
  appleHealth: boolean;
  googleFit: boolean;
  readSteps: boolean;
  readCalories: boolean;
  readWeight: boolean;
  readHeartRate: boolean;
  writeWorkouts: boolean;
  lastSyncDate?: Date;
}

export interface INotificationSettings {
  workoutReminders: boolean;
  streakAlerts: boolean;
  communityUpdates: boolean;
  likesComments: boolean;
  weeklySummary: boolean;
  tipsNews: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
}

export type SupportedLanguage = 'en' | 'es' | 'fr' | 'pt' | 'de' | 'it';
export type AppearanceMode = 'light' | 'dark' | 'system';

export interface IUserPreferences {
  language: SupportedLanguage;
  appearance: AppearanceMode;
}

export interface ISubscription {
  tier: 'free' | 'premium';
  plan: 'monthly' | 'yearly' | null;
  status: 'none' | 'trialing' | 'active' | 'canceled' | 'expired';
  trialStartedAt?: Date;
  trialEndsAt?: Date;
  renewsAt?: Date;
  provider?: 'apple' | 'google' | 'revenuecat' | 'sandbox' | null;
  productId?: string;
  entitlementId?: string;
  store?: string;
  lastVerifiedAt?: Date;
}

export interface IUserStats {
  totalWorkouts: number;
  totalCalories: number;
  totalMinutes: number;
  streakDays?: number;
  lastWorkoutDate?: Date;
}

export interface IUser extends Document {
  email: string;
  passwordHash?: string;
  name: string;
  username?: string;
  bio?: string;
  avatarUrl?: string;
  authProviders: IAuthProvider[];
  isEmailVerified: boolean;
  verificationCode?: ICodeDetails;
  passwordResetCode?: ICodeDetails;
  refreshTokens: string[];
  timezone: string;
  savedWorkouts: string[];
  onboarding: IOnboardingData;
  stats: IUserStats;
  points: number;
  level: number;
  unlockedBadges: IUnlockedBadge[];
  devices: IDevicesSettings;
  pushToken?: string;
  notificationSettings: INotificationSettings;
  preferences: IUserPreferences;
  subscription: ISubscription;
  role: 'user' | 'admin';
  createdAt: Date;
  updatedAt: Date;

  comparePassword(candidatePassword: string): Promise<boolean>;
}

const AuthProviderSchema = new Schema<IAuthProvider>(
  {
    provider: { type: String, enum: ['email', 'google', 'apple'], required: true },
    providerId: { type: String },
  },
  { _id: false }
);

const CodeDetailsSchema = new Schema<ICodeDetails>(
  {
    codeHash: { type: String },
    expiresAt: { type: Date },
    lastSentAt: { type: Date },
  },
  { _id: false }
);

const OnboardingSchema = new Schema<IOnboardingData>(
  {
    completed: { type: Boolean, default: false },
    step: { type: Number, default: 1 },
    goals: [{ type: String }],
    level: {
      type: String,
      enum: ['beginner', 'intermediate', 'advanced'],
      default: 'beginner',
    },
    weeklyDays: [{ type: String }],
    preferredTime: { type: String, default: '08:00' },
    remindersEnabled: { type: Boolean, default: true },
    gender: { type: String },
    age: { type: Number },
    heightCm: { type: Number },
    weightKg: { type: Number },
    targetWeightKg: { type: Number },
    units: { type: String, enum: ['metric', 'imperial'], default: 'metric' },
    healthKitConnected: { type: Boolean, default: false },
    notificationsAllowed: { type: Boolean, default: false },
  },
  { _id: false }
);

const UserStatsSchema = new Schema<IUserStats>(
  {
    totalWorkouts: { type: Number, default: 0 },
    totalCalories: { type: Number, default: 0 },
    totalMinutes: { type: Number, default: 0 },
    streakDays: { type: Number, default: 0 },
    lastWorkoutDate: { type: Date },
  },
  { _id: false }
);

const UnlockedBadgeSchema = new Schema<IUnlockedBadge>(
  {
    badgeId: { type: String, required: true },
    unlockedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DevicesSettingsSchema = new Schema<IDevicesSettings>(
  {
    appleHealth: { type: Boolean, default: false },
    googleFit: { type: Boolean, default: false },
    readSteps: { type: Boolean, default: true },
    readCalories: { type: Boolean, default: true },
    readWeight: { type: Boolean, default: false },
    readHeartRate: { type: Boolean, default: false },
    writeWorkouts: { type: Boolean, default: true },
    lastSyncDate: { type: Date },
  },
  { _id: false }
);

const NotificationSettingsSchema = new Schema<INotificationSettings>(
  {
    workoutReminders: { type: Boolean, default: true },
    streakAlerts: { type: Boolean, default: true },
    communityUpdates: { type: Boolean, default: false },
    likesComments: { type: Boolean, default: true },
    weeklySummary: { type: Boolean, default: true },
    tipsNews: { type: Boolean, default: false },
    quietHoursStart: { type: String, default: '22:00' },
    quietHoursEnd: { type: String, default: '06:00' },
  },
  { _id: false }
);

const PreferencesSchema = new Schema<IUserPreferences>(
  {
    language: {
      type: String,
      enum: ['en', 'es', 'fr', 'pt', 'de', 'it'],
      default: 'en',
    },
    appearance: {
      type: String,
      enum: ['light', 'dark', 'system'],
      default: 'light',
    },
  },
  { _id: false }
);

const SubscriptionSchema = new Schema<ISubscription>(
  {
    tier: { type: String, enum: ['free', 'premium'], default: 'free' },
    plan: { type: String, enum: ['monthly', 'yearly', null], default: null },
    status: {
      type: String,
      enum: ['none', 'trialing', 'active', 'canceled', 'expired'],
      default: 'none',
    },
    trialStartedAt: { type: Date },
    trialEndsAt: { type: Date },
    renewsAt: { type: Date },
    provider: { type: String, enum: ['apple', 'google', 'revenuecat', 'sandbox', null], default: null },
    productId: { type: String },
    entitlementId: { type: String },
    store: { type: String },
    lastVerifiedAt: { type: Date },
  },
  { _id: false }
);

const UserSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    passwordHash: { type: String },
    name: { type: String, default: '' },
    username: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    bio: { type: String, default: '' },
    avatarUrl: { type: String, default: '' },
    authProviders: [AuthProviderSchema],
    isEmailVerified: { type: Boolean, default: false, index: true },
    verificationCode: CodeDetailsSchema,
    passwordResetCode: CodeDetailsSchema,
    refreshTokens: [{ type: String }],
    timezone: { type: String, default: 'UTC' },
    savedWorkouts: [{ type: String, default: [] }],
    onboarding: { type: OnboardingSchema, default: () => ({}) },
    stats: { type: UserStatsSchema, default: () => ({}) },
    points: { type: Number, default: 0 },
    level: { type: Number, default: 1 },
    unlockedBadges: [UnlockedBadgeSchema],
    devices: { type: DevicesSettingsSchema, default: () => ({}) },
    pushToken: { type: String },
    notificationSettings: { type: NotificationSettingsSchema, default: () => ({}) },
    preferences: { type: PreferencesSchema, default: () => ({}) },
    subscription: { type: SubscriptionSchema, default: () => ({}) },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
  },
  {
    timestamps: true,
  }
);

UserSchema.methods.comparePassword = async function (candidatePassword: string): Promise<boolean> {
  if (!this.passwordHash) return false;
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

export const User = mongoose.model<IUser>('User', UserSchema);

