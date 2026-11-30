import mongoose, { Types } from 'mongoose';
import { User, type IUser } from '../models/user.model.js';
import { Notification } from '../models/notification.model.js';
import {
  Block,
  Comment,
  Follow,
  HiddenPost,
  Like,
  Mute,
  Post,
} from '../models/community.model.js';
import { Challenge, ChallengeParticipant } from '../models/challenge.model.js';
import { isWithinQuietHours, sendPushToUser } from './push.service.js';

const BLOCKED_TERMS = [
  'kill yourself',
  'kys',
  'nazi',
  'slur_placeholder',
  'free crypto giveaway',
  'buy followers',
];

export const containsObjectionableText = (text: string): boolean => {
  const lower = text.toLowerCase();
  return BLOCKED_TERMS.some((term) => lower.includes(term));
};

export const formatRelativeTime = (date: Date): string => {
  const diffMs = Math.max(0, Date.now() - date.getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

export const formatOrdinal = (rank: number): string => {
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rank}th`;
  switch (rank % 10) {
    case 1:
      return `${rank}st`;
    case 2:
      return `${rank}nd`;
    case 3:
      return `${rank}rd`;
    default:
      return `${rank}th`;
  }
};

export interface UserSafetySets {
  blockedIds: Set<string>; // Bidirectional: users I blocked OR users who blocked me
  blockedByMeIds: Set<string>;
  mutedIds: Set<string>;
  hiddenPostIds: Set<string>;
  followingIds: Set<string>;
}

/**
 * Fetches bidirectional blocks, viewer mutes, hidden posts, and following sets
 * in parallel so every feed, search, profile, comment, and leaderboard read enforces isolation.
 */
export const getSafetySetsForUser = async (userId: Types.ObjectId): Promise<UserSafetySets> => {
  const [blocksOut, blocksIn, mutes, hiddenPosts, follows] = await Promise.all([
    Block.find({ blockerId: userId }).select('blockedId').lean(),
    Block.find({ blockedId: userId }).select('blockerId').lean(),
    Mute.find({ muterId: userId }).select('mutedId').lean(),
    HiddenPost.find({ userId }).select('postId').lean(),
    Follow.find({ followerId: userId }).select('followingId').lean(),
  ]);

  const blockedByMeIds = new Set(blocksOut.map((b) => b.blockedId.toString()));
  const blockedIds = new Set<string>([
    ...blockedByMeIds,
    ...blocksIn.map((b) => b.blockerId.toString()),
  ]);

  return {
    blockedIds,
    blockedByMeIds,
    mutedIds: new Set(mutes.map((m) => m.mutedId.toString())),
    hiddenPostIds: new Set(hiddenPosts.map((h) => h.postId.toString())),
    followingIds: new Set(follows.map((f) => f.followingId.toString())),
  };
};

export const createGroupedSocialNotification = async (params: {
  recipientId: Types.ObjectId;
  actorId: Types.ObjectId;
  actorName: string;
  type: 'social_like' | 'challenge' | 'system';
  groupKey: string;
  message: string;
  postId?: string;
  challengeId?: string;
  actionKind: 'like' | 'comment' | 'follow' | 'challenge';
}): Promise<void> => {
  if (params.recipientId.toString() === params.actorId.toString()) return;

  const recipient = await User.findById(params.recipientId)
    .select('notificationSettings')
    .lean();
  if (!recipient) return;

  const settings = recipient.notificationSettings;
  if (
    (params.actionKind === 'like' || params.actionKind === 'comment') &&
    settings?.likesComments === false
  ) {
    return;
  }
  if (params.actionKind === 'challenge' && settings?.communityUpdates === false) {
    return;
  }
  if (isWithinQuietHours(settings?.quietHoursStart, settings?.quietHoursEnd)) {
    return;
  }

  // Group unread likes/comments on the same target so popular posts do not flood alerts
  const existingUnread = await Notification.findOne({
    userId: params.recipientId,
    read: false,
    'data.groupKey': params.groupKey,
  });

  if (existingUnread) {
    const prevActors: string[] = Array.isArray(existingUnread.data?.actorNames)
      ? existingUnread.data!.actorNames
      : [];
    const nextActors = prevActors.includes(params.actorName)
      ? prevActors
      : [params.actorName, ...prevActors];

    const othersCount = Math.max(0, nextActors.length - 1);
    const leadActor = nextActors[0] || params.actorName;
    const actionPhrase =
      params.actionKind === 'like'
        ? 'liked your post'
        : params.actionKind === 'comment'
          ? 'commented on your post'
          : params.actionKind === 'follow'
            ? 'started following you'
            : 'joined your challenge';

    existingUnread.title =
      othersCount > 0
        ? `${leadActor} and ${othersCount} other${othersCount === 1 ? '' : 's'} ${actionPhrase}`
        : `${leadActor} ${actionPhrase}`;
    existingUnread.message = params.message;
    existingUnread.timestampText = 'Just now';
    existingUnread.data = {
      ...existingUnread.data,
      actorNames: nextActors.slice(0, 20),
    };
    await existingUnread.save();

    sendPushToUser({
      userId: params.recipientId,
      title: existingUnread.title,
      body: params.message,
      category:
        params.actionKind === 'like' || params.actionKind === 'comment'
          ? 'likesComments'
          : 'communityUpdates',
      channelId: 'community',
      data: { postId: params.postId, challengeId: params.challengeId },
    }).catch(() => {});
    return;
  }

  const singleVerb =
    params.actionKind === 'like'
      ? 'liked your post'
      : params.actionKind === 'comment'
        ? 'commented on your post'
        : params.actionKind === 'follow'
          ? 'started following you'
          : 'joined your challenge';

  const notifTitle = `${params.actorName} ${singleVerb}`;
  await Notification.create({
    userId: params.recipientId,
    type: params.type,
    title: notifTitle,
    message: params.message,
    read: false,
    timestampText: 'Just now',
    section: 'Today',
    data: {
      groupKey: params.groupKey,
      postId: params.postId,
      challengeId: params.challengeId,
      actorNames: [params.actorName],
    },
  });

  sendPushToUser({
    userId: params.recipientId,
    title: notifTitle,
    body: params.message,
    category:
      params.actionKind === 'like' || params.actionKind === 'comment'
        ? 'likesComments'
        : 'communityUpdates',
    channelId: 'community',
    data: { postId: params.postId, challengeId: params.challengeId },
  }).catch(() => {});
};

export interface PostDto {
  id: string;
  author: {
    id: string;
    name: string;
    username: string;
    avatarUrl?: string;
    level: number;
    isOfficial?: boolean;
  };
  text: string;
  hashtags: string[];
  photoUrl?: string;
  workoutSummary?: {
    workoutSlug: string;
    workoutTitle: string;
    durationMinutes: number;
    caloriesBurned: number;
  };
  badgeId?: string;
  visibility: string;
  isOfficial: boolean;
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  isOwnPost: boolean;
  isFollowingAuthor: boolean;
  timeAgo: string;
  createdAt: Date;
}

export const serializePostsForViewer = async (
  posts: any[],
  viewerId: Types.ObjectId,
  followingIds: Set<string>
): Promise<PostDto[]> => {
  if (posts.length === 0) return [];

  const authorIds = Array.from(new Set(posts.map((p) => p.authorId.toString()))).map(
    (id) => new mongoose.Types.ObjectId(id)
  );
  const postIds = posts.map((p) => p._id);

  const [authors, likedDocs] = await Promise.all([
    User.find({ _id: { $in: authorIds } })
      .select('name username avatarUrl level email')
      .lean(),
    Like.find({ userId: viewerId, targetType: 'post', targetId: { $in: postIds } })
      .select('targetId')
      .lean(),
  ]);

  const authorMap = new Map(authors.map((a) => [a._id.toString(), a]));
  const likedSet = new Set(likedDocs.map((l) => l.targetId.toString()));

  return posts.map((p) => {
    const authorDoc = authorMap.get(p.authorId.toString());
    const fallbackHandle = authorDoc?.name
      ? authorDoc.name.toLowerCase().replace(/[^a-z0-9]/g, '')
      : 'member';
    const isOfficial = Boolean(
      p.isOfficial || authorDoc?.email?.endsWith('.coach@pulsefit.internal')
    );

    return {
      id: p._id.toString(),
      author: {
        id: p.authorId.toString(),
        name: authorDoc?.name || 'PulseFit Member',
        username: authorDoc?.username || fallbackHandle,
        avatarUrl: authorDoc?.avatarUrl,
        level: authorDoc?.level || 1,
        isOfficial,
      },
      text: p.text,
      hashtags: p.hashtags || [],
      photoUrl: p.photoUrl,
      workoutSummary: p.workoutSummary,
      badgeId: p.badgeId,
      visibility: p.visibility,
      isOfficial,
      likeCount: p.likeCount || 0,
      commentCount: p.commentCount || 0,
      likedByMe: likedSet.has(p._id.toString()),
      isOwnPost: p.authorId.toString() === viewerId.toString(),
      isFollowingAuthor: followingIds.has(p.authorId.toString()),
      timeAgo: formatRelativeTime(new Date(p.createdAt)),
      createdAt: p.createdAt,
    };
  });
};

let seedPromise: Promise<void> | null = null;

/**
 * Seeds official PulseFit challenges and labeled starter community profiles/posts
 * if none exist yet, so the Community tab is rich and engaging on first launch.
 */
export const ensureCommunitySeeded = async (): Promise<void> => {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const challengeCount = await Challenge.countDocuments();
      const postCount = await Post.countDocuments();
      if (challengeCount > 0 && postCount > 0) return;

      // 1. Seed official community trainer profiles (matching Figma frames)
      const coachProfiles = [
        {
          email: 'sarahfit.coach@pulsefit.internal',
          name: 'SarahFit',
          username: 'sarahfit',
          bio: 'Early runs, heavy lifts. Official PulseFit community coach.',
          level: 5,
          points: 7890,
          stats: { totalWorkouts: 128, totalCalories: 41200, totalMinutes: 3920, streakDays: 21 },
        },
        {
          email: 'miketrainer.coach@pulsefit.internal',
          name: 'Mike_Trainer',
          username: 'mike_trainer',
          bio: 'Strength & conditioning coach · Trainer.',
          level: 4,
          points: 5420,
          stats: { totalWorkouts: 94, totalCalories: 31800, totalMinutes: 2810, streakDays: 14 },
        },
        {
          email: 'ellafit.coach@pulsefit.internal',
          name: 'EllaFit',
          username: 'ellafit',
          bio: 'Mobility, core & daily step streaks.',
          level: 3,
          points: 3120,
          stats: { totalWorkouts: 56, totalCalories: 17400, totalMinutes: 1680, streakDays: 9 },
        },
        {
          email: 'gymqueen.coach@pulsefit.internal',
          name: 'GymQueen',
          username: 'gymqueen',
          bio: 'PRs, HIIT & Saturday crew workouts.',
          level: 4,
          points: 4650,
          stats: { totalWorkouts: 78, totalCalories: 26300, totalMinutes: 2340, streakDays: 12 },
        },
      ];

      const coachDocs: IUser[] = [];
      for (const profile of coachProfiles) {
        let existing = await User.findOne({ email: profile.email });
        if (!existing) {
          existing = await User.create({
            email: profile.email,
            name: profile.name,
            username: profile.username,
            bio: profile.bio,
            isEmailVerified: true,
            level: profile.level,
            points: profile.points,
            stats: profile.stats,
            onboarding: {
              completed: true,
              step: 6,
              goals: ['build_strength', 'stay_consistent'],
              level: 'intermediate',
              weeklyDays: ['mon', 'tue', 'thu', 'fri', 'sat'],
              remindersEnabled: false,
            },
          });
        }
        coachDocs.push(existing);
      }

      const [sarah, mike, ella, gymQueen] = coachDocs;

      // 2. Seed starter challenges
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;

      if (challengeCount === 0) {
        const createdChallenges = await Challenge.insertMany([
          {
            slug: 'fitness-30',
            title: '30-Day Fitness Challenge',
            subtitle: 'Complete 20 workouts in 30 days',
            description:
              'Build lasting consistency by checking in after any workout session throughout the 30-day block.',
            type: 'fitness',
            goalValue: 1,
            goalUnit: 'workout / day',
            rewardBadgeId: 'habit_hero',
            startDate: new Date(now - 5 * dayMs),
            endDate: new Date(now + 25 * dayMs),
            isFeatured: true,
            rulesSummary:
              'Complete any PulseFit workout and log 1 daily check-in (100 pts per workout day). Verified sessions from your history are prioritized.',
            participantCount: 4,
          },
          {
            slug: 'step-challenge',
            title: 'Step Challenge',
            subtitle: '10,000 steps per day',
            description:
              'Hit 10,000 steps a day to earn a point. Steps sync from Apple Health & Google Fit. The top 10 at the end earn the Step Master badge.',
            type: 'steps',
            goalValue: 10000,
            goalUnit: '10,000 steps',
            rewardBadgeId: 'step_master',
            startDate: new Date(now - 15 * dayMs),
            endDate: new Date(now + 15 * dayMs),
            isFeatured: false,
            rulesSummary:
              'Hit 10,000 verified steps in a day from Connected Devices to earn 1 challenge point (+50 weekly leaderboard pts). Manual entries do not score.',
            participantCount: 3,
          },
          {
            slug: 'pushup-30',
            title: '30-Day Pushup Challenge',
            subtitle: 'Daily upper-body strength builder',
            description:
              'Stay accountable with daily pushup sets or upper-body strength workouts.',
            type: 'pushups',
            goalValue: 25,
            goalUnit: '25 reps / day',
            rewardBadgeId: 'unstoppable',
            startDate: new Date(now - 10 * dayMs),
            endDate: new Date(now + 20 * dayMs),
            isFeatured: false,
            rulesSummary:
              'Log at least 25 pushups or finish an upper-body workout once per day to earn 100 pts toward the weekly leaderboard.',
            participantCount: 3,
          },
        ]);

        const stepChallenge = createdChallenges.find((c) => c.slug === 'step-challenge');
        const fitnessChallenge = createdChallenges.find((c) => c.slug === 'fitness-30');
        const pushupChallenge = createdChallenges.find((c) => c.slug === 'pushup-30');

        if (stepChallenge) {
          await ChallengeParticipant.insertMany([
            { challengeId: stepChallenge._id, userId: sarah._id, points: 26, dailyLogs: [] },
            { challengeId: stepChallenge._id, userId: mike._id, points: 25, dailyLogs: [] },
            { challengeId: stepChallenge._id, userId: ella._id, points: 24, dailyLogs: [] },
          ]);
        }
        if (fitnessChallenge) {
          await ChallengeParticipant.insertMany([
            { challengeId: fitnessChallenge._id, userId: sarah._id, points: 1800, dailyLogs: [] },
            { challengeId: fitnessChallenge._id, userId: mike._id, points: 1600, dailyLogs: [] },
            { challengeId: fitnessChallenge._id, userId: ella._id, points: 1400, dailyLogs: [] },
            { challengeId: fitnessChallenge._id, userId: gymQueen._id, points: 1200, dailyLogs: [] },
          ]);
        }
        if (pushupChallenge) {
          await ChallengeParticipant.insertMany([
            { challengeId: pushupChallenge._id, userId: mike._id, points: 900, dailyLogs: [] },
            { challengeId: pushupChallenge._id, userId: sarah._id, points: 800, dailyLogs: [] },
            { challengeId: pushupChallenge._id, userId: ella._id, points: 700, dailyLogs: [] },
          ]);
        }
      }

      // 3. Seed official starter community posts (Figma #2430:525 & #2362:2588)
      if (postCount === 0) {
        const post1 = await Post.create({
          authorId: sarah._id,
          text: 'Lost 6 kg in 30 days! Consistency is key. Showing up even for 20 minutes adds up fast. #PulseFit #Streak',
          hashtags: ['#PulseFit', '#Streak'],
          workoutSummary: {
            workoutSlug: 'full-body-burn',
            workoutTitle: 'Full Body Burn',
            durationMinutes: 44,
            caloriesBurned: 318,
          },
          badgeId: 'habit_hero',
          visibility: 'everyone',
          isOfficial: true,
          likeCount: 342,
          commentCount: 2,
          createdAt: new Date(now - 2 * 60 * 60 * 1000),
        });

        await Comment.insertMany([
          {
            postId: post1._id,
            authorId: mike._id,
            text: 'Huge milestone! Way to stay consistent.',
            likeCount: 14,
            createdAt: new Date(now - 90 * 60 * 1000),
          },
          {
            postId: post1._id,
            authorId: ella._id,
            text: 'Day 5 of the pushup challenge. Let’s go!',
            likeCount: 8,
            createdAt: new Date(now - 45 * 60 * 1000),
          },
        ]);

        const post2 = await Post.create({
          authorId: mike._id,
          text: 'Motivation gets you started. Habit keeps you going — let the streak do it for you. #FullBodyBurn #PulseFit',
          hashtags: ['#FullBodyBurn', '#PulseFit'],
          workoutSummary: {
            workoutSlug: 'upper-body-strength',
            workoutTitle: 'Upper Body Strength',
            durationMinutes: 35,
            caloriesBurned: 260,
          },
          visibility: 'everyone',
          isOfficial: true,
          likeCount: 198,
          commentCount: 1,
          createdAt: new Date(now - 4 * 60 * 60 * 1000),
        });

        await Comment.create({
          postId: post2._id,
          authorId: sarah._id,
          text: 'Needed this today. Thank you!',
          likeCount: 19,
          createdAt: new Date(now - 2 * 60 * 60 * 1000),
        });

        await Post.create({
          authorId: gymQueen._id,
          text: 'Great session today! Crushed lower body mobility before joining the 30-Day Fitness Challenge crew. #PulseFit',
          hashtags: ['#PulseFit'],
          visibility: 'everyone',
          isOfficial: true,
          likeCount: 89,
          commentCount: 0,
          createdAt: new Date(now - 6 * 60 * 60 * 1000),
        });
      }
    } catch (err) {
      seedPromise = null;
      throw err;
    }
  })();

  return seedPromise;
};
