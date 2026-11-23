import mongoose, { Document, Schema } from 'mongoose';

export interface IWorkoutSession extends Document {
  userId: mongoose.Types.ObjectId;
  clientSessionId: string;
  workoutSlug: string;
  workoutTitle: string;
  durationSeconds: number;
  caloriesBurned: number;
  exercisesCompleted: number;
  totalExercises: number;
  feedback?: 'too_easy' | 'just_right' | 'too_hard';
  status: 'completed' | 'abandoned';
  notes?: string;
  completedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WorkoutSessionSchema = new Schema<IWorkoutSession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    clientSessionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    workoutSlug: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    workoutTitle: {
      type: String,
      required: true,
      trim: true,
    },
    durationSeconds: {
      type: Number,
      required: true,
      min: 0,
    },
    caloriesBurned: {
      type: Number,
      required: true,
      min: 0,
    },
    exercisesCompleted: {
      type: Number,
      default: 0,
    },
    totalExercises: {
      type: Number,
      default: 0,
    },
    feedback: {
      type: String,
      enum: ['too_easy', 'just_right', 'too_hard', null],
      default: null,
    },
    status: {
      type: String,
      enum: ['completed', 'abandoned'],
      default: 'completed',
      index: true,
    },
    notes: {
      type: String,
      default: '',
    },
    completedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

WorkoutSessionSchema.index({ userId: 1, completedAt: -1 });

export const WorkoutSession = mongoose.model<IWorkoutSession>('WorkoutSession', WorkoutSessionSchema);
