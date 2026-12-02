import mongoose, { Document, Schema, Types } from 'mongoose';

export type ChallengeType = 'fitness' | 'pushups' | 'steps';

export interface IChallenge extends Document {
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  type: ChallengeType;
  goalValue: number;
  goalUnit: string;
  rewardBadgeId?: string;
  startDate: Date;
  endDate: Date;
  isFeatured: boolean;
  rulesSummary: string;
  participantCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const ChallengeSchema = new Schema<IChallenge>(
  {
    slug: { type: String, required: true, unique: true, trim: true, index: true },
    title: { type: String, required: true, trim: true },
    subtitle: { type: String, required: true, trim: true },
    description: { type: String, required: true, trim: true },
    type: { type: String, enum: ['fitness', 'pushups', 'steps'], required: true },
    goalValue: { type: Number, required: true },
    goalUnit: { type: String, required: true },
    rewardBadgeId: { type: String },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isFeatured: { type: Boolean, default: false, index: true },
    rulesSummary: { type: String, required: true },
    participantCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

export const Challenge = mongoose.model<IChallenge>('Challenge', ChallengeSchema);

export interface IChallengeDailyLog {
  dateKey: string; // YYYY-MM-DD
  value: number;
  pointsAwarded: number;
  source: 'apple_health' | 'google_fit' | 'health_connect' | 'workout_session' | 'manual';
  loggedAt: Date;
}

export interface IChallengeParticipant extends Document {
  challengeId: Types.ObjectId;
  userId: Types.ObjectId;
  points: number;
  dailyLogs: IChallengeDailyLog[];
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ChallengeDailyLogSchema = new Schema<IChallengeDailyLog>(
  {
    dateKey: { type: String, required: true },
    value: { type: Number, required: true, min: 0 },
    pointsAwarded: { type: Number, required: true, min: 0 },
    source: {
      type: String,
      enum: ['apple_health', 'google_fit', 'health_connect', 'workout_session', 'manual'],
      required: true,
    },
    loggedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ChallengeParticipantSchema = new Schema<IChallengeParticipant>(
  {
    challengeId: { type: Schema.Types.ObjectId, ref: 'Challenge', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    points: { type: Number, default: 0, min: 0, index: true },
    dailyLogs: [ChallengeDailyLogSchema],
    joinedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

ChallengeParticipantSchema.index({ challengeId: 1, userId: 1 }, { unique: true });
ChallengeParticipantSchema.index({ challengeId: 1, points: -1 });

export const ChallengeParticipant = mongoose.model<IChallengeParticipant>(
  'ChallengeParticipant',
  ChallengeParticipantSchema
);
