import mongoose, { Document, Schema, Types } from 'mongoose';

export type PostVisibility = 'everyone' | 'followers' | 'only_me';

export interface IPostWorkoutSummary {
  workoutSlug: string;
  workoutTitle: string;
  durationMinutes: number;
  caloriesBurned: number;
}

export interface IPost extends Document {
  authorId: Types.ObjectId;
  text: string;
  hashtags: string[];
  photoUrl?: string;
  attachedSessionId?: Types.ObjectId;
  workoutSummary?: IPostWorkoutSummary;
  badgeId?: string;
  visibility: PostVisibility;
  isOfficial?: boolean;
  likeCount: number;
  commentCount: number;
  isHiddenByModerator: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const PostWorkoutSummarySchema = new Schema<IPostWorkoutSummary>(
  {
    workoutSlug: { type: String, required: true },
    workoutTitle: { type: String, required: true },
    durationMinutes: { type: Number, required: true },
    caloriesBurned: { type: Number, required: true },
  },
  { _id: false }
);

const PostSchema = new Schema<IPost>(
  {
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    text: { type: String, required: true, trim: true, maxlength: 280 },
    hashtags: [{ type: String, trim: true }],
    photoUrl: { type: String },
    attachedSessionId: { type: Schema.Types.ObjectId, ref: 'WorkoutSession' },
    workoutSummary: { type: PostWorkoutSummarySchema },
    badgeId: { type: String, trim: true },
    visibility: {
      type: String,
      enum: ['everyone', 'followers', 'only_me'],
      default: 'everyone',
      index: true,
    },
    isOfficial: { type: Boolean, default: false },
    likeCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },
    isHiddenByModerator: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

PostSchema.index({ createdAt: -1 });
PostSchema.index({ authorId: 1, createdAt: -1 });
PostSchema.index({ likeCount: -1, createdAt: -1 });

export const Post = mongoose.model<IPost>('Post', PostSchema);

export interface IComment extends Document {
  postId: Types.ObjectId;
  authorId: Types.ObjectId;
  parentCommentId?: Types.ObjectId;
  text: string;
  likeCount: number;
  isHiddenByModerator: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CommentSchema = new Schema<IComment>(
  {
    postId: { type: Schema.Types.ObjectId, ref: 'Post', required: true, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    parentCommentId: { type: Schema.Types.ObjectId, ref: 'Comment' },
    text: { type: String, required: true, trim: true, maxlength: 280 },
    likeCount: { type: Number, default: 0, min: 0 },
    isHiddenByModerator: { type: Boolean, default: false },
  },
  { timestamps: true }
);

CommentSchema.index({ postId: 1, createdAt: 1 });

export const Comment = mongoose.model<IComment>('Comment', CommentSchema);

export interface ILike extends Document {
  userId: Types.ObjectId;
  targetType: 'post' | 'comment';
  targetId: Types.ObjectId;
  createdAt: Date;
}

const LikeSchema = new Schema<ILike>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['post', 'comment'], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

LikeSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });
LikeSchema.index({ targetType: 1, targetId: 1 });

export const Like = mongoose.model<ILike>('Like', LikeSchema);

export interface IFollow extends Document {
  followerId: Types.ObjectId;
  followingId: Types.ObjectId;
  createdAt: Date;
}

const FollowSchema = new Schema<IFollow>(
  {
    followerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    followingId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

FollowSchema.index({ followerId: 1, followingId: 1 }, { unique: true });

export const Follow = mongoose.model<IFollow>('Follow', FollowSchema);

export interface IBlock extends Document {
  blockerId: Types.ObjectId;
  blockedId: Types.ObjectId;
  createdAt: Date;
}

const BlockSchema = new Schema<IBlock>(
  {
    blockerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    blockedId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

BlockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });

export const Block = mongoose.model<IBlock>('Block', BlockSchema);

export interface IMute extends Document {
  muterId: Types.ObjectId;
  mutedId: Types.ObjectId;
  createdAt: Date;
}

const MuteSchema = new Schema<IMute>(
  {
    muterId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    mutedId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

MuteSchema.index({ muterId: 1, mutedId: 1 }, { unique: true });

export const Mute = mongoose.model<IMute>('Mute', MuteSchema);

export interface IHiddenPost extends Document {
  userId: Types.ObjectId;
  postId: Types.ObjectId;
  createdAt: Date;
}

const HiddenPostSchema = new Schema<IHiddenPost>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    postId: { type: Schema.Types.ObjectId, ref: 'Post', required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

HiddenPostSchema.index({ userId: 1, postId: 1 }, { unique: true });

export const HiddenPost = mongoose.model<IHiddenPost>('HiddenPost', HiddenPostSchema);

export interface IReport extends Document {
  reporterId: Types.ObjectId;
  targetType: 'post' | 'comment' | 'user';
  targetId: Types.ObjectId;
  reason: 'spam' | 'harassment' | 'inappropriate' | 'misinformation' | 'other';
  details?: string;
  status: 'pending' | 'reviewed' | 'removed' | 'dismissed';
  actionTakenBy?: Types.ObjectId;
  actionNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReportSchema = new Schema<IReport>(
  {
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    targetType: { type: String, enum: ['post', 'comment', 'user'], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true, index: true },
    reason: {
      type: String,
      enum: ['spam', 'harassment', 'inappropriate', 'misinformation', 'other'],
      default: 'inappropriate',
    },
    details: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ['pending', 'reviewed', 'removed', 'dismissed'],
      default: 'pending',
      index: true,
    },
    actionTakenBy: { type: Schema.Types.ObjectId, ref: 'User' },
    actionNotes: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

export const Report = mongoose.model<IReport>('Report', ReportSchema);
