import mongoose from 'mongoose';
import { type Response, type NextFunction } from 'express';
import { User } from '../models/user.model.js';
import { Challenge, ChallengeParticipant } from '../models/challenge.model.js';
import { Notification } from '../models/notification.model.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { challengeCheckInSchema } from '../validations/community.validation.js';
import {
  ensureCommunitySeeded,
  formatOrdinal,
  getSafetySetsForUser,
} from '../services/community.service.js';

const getDaysRemaining = (endDate: Date) => {
  const ms = endDate.getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
};

const formatDateRange = (startDate: Date, endDate: Date) => {
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
  return `${fmt(startDate)} – ${fmt(endDate)} · Ends in ${getDaysRemaining(endDate)} days`;
};

const getTodayDateKey = () => new Date().toISOString().slice(0, 10);

/**
 * GET /api/challenges
 */
export const listChallenges = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    await ensureCommunitySeeded();

    const challenges = await Challenge.find({})
      .sort({ isFeatured: -1, startDate: -1 })
      .lean();

    const myEntries = await ChallengeParticipant.find({ userId: req.user._id }).lean();
    const myMap = new Map(myEntries.map((e) => [e.challengeId.toString(), e]));

    const data = challenges.map((c) => {
      const entry = myMap.get(c._id.toString());
      return {
        id: c._id.toString(),
        slug: c.slug,
        title: c.title,
        subtitle: c.subtitle,
        description: c.description,
        type: c.type,
        goalValue: c.goalValue,
        goalUnit: c.goalUnit,
        rewardBadgeId: c.rewardBadgeId,
        isFeatured: c.isFeatured,
        rulesSummary: c.rulesSummary,
        participantCount: c.participantCount,
        dateLabel: formatDateRange(new Date(c.startDate), new Date(c.endDate)),
        daysRemaining: getDaysRemaining(new Date(c.endDate)),
        joined: Boolean(entry),
        myPoints: entry?.points || 0,
      };
    });

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/challenges/leaderboard/weekly
 */
export const getWeeklyLeaderboard = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    await ensureCommunitySeeded();

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const blockedIds = Array.from(safety.blockedIds)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const candidates = await User.find({
      _id: { $nin: blockedIds },
      isEmailVerified: true,
    })
      .select('name username avatarUrl level points stats email')
      .lean();

    const challengeTotals = await ChallengeParticipant.aggregate([
      { $group: { _id: '$userId', challengePoints: { $sum: '$points' } } },
    ]);
    const challengePtMap = new Map(
      challengeTotals.map((row) => [row._id.toString(), row.challengePoints || 0])
    );

    const ranked = candidates
      .map((u) => {
        const weeklyPoints = (u.points || 0) + (challengePtMap.get(u._id.toString()) || 0);
        return {
          userId: u._id.toString(),
          name: u.name || 'PulseFit Member',
          username: u.username || 'member',
          avatarUrl: u.avatarUrl,
          level: u.level || 1,
          points: weeklyPoints,
          isMe: u._id.toString() === viewerId.toString(),
          isFollowing: safety.followingIds.has(u._id.toString()),
        };
      })
      .sort((a, b) => b.points - a.points);

    const withRank = ranked.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    const me = withRank.find((item) => item.isMe);
    const myRank = me?.rank || withRank.length + 1;
    const myPoints = me?.points || req.user.points || 0;

    res.status(200).json({
      success: true,
      data: {
        weekLabel: 'This week’s leaderboard',
        myRank,
        myOrdinal: formatOrdinal(myRank),
        myPoints,
        summaryText: `You’re ${formatOrdinal(myRank)} with ${myPoints.toLocaleString()} pts`,
        entries: withRank.slice(0, 25),
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/challenges/:slug
 */
export const getChallengeDetail = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    await ensureCommunitySeeded();

    const challenge = await Challenge.findOne({ slug: req.params.slug }).lean();
    if (!challenge) {
      res.status(404).json({ success: false, message: 'Challenge not found.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const blockedObjectIds = Array.from(safety.blockedIds)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const [myEntry, rawTop] = await Promise.all([
      ChallengeParticipant.findOne({ challengeId: challenge._id, userId: viewerId }).lean(),
      ChallengeParticipant.find({
        challengeId: challenge._id,
        ...(blockedObjectIds.length > 0 ? { userId: { $nin: blockedObjectIds } } : {}),
      })
        .sort({ points: -1, joinedAt: 1 })
        .limit(15)
        .lean(),
    ]);

    const userIds = rawTop.map((p) => p.userId);
    const users = await User.find({ _id: { $in: userIds } })
      .select('name username avatarUrl level')
      .lean();
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    const todayKey = getTodayDateKey();
    const checkedInToday = Boolean(myEntry?.dailyLogs?.some((l) => l.dateKey === todayKey));

    const topParticipants = rawTop.map((entry, idx) => {
      const u = userMap.get(entry.userId.toString());
      return {
        rank: idx + 1,
        userId: entry.userId.toString(),
        name: u?.name || 'PulseFit Member',
        username: u?.username || 'member',
        avatarUrl: u?.avatarUrl,
        level: u?.level || 1,
        points: entry.points || 0,
        isMe: entry.userId.toString() === viewerId.toString(),
      };
    });

    res.status(200).json({
      success: true,
      data: {
        id: challenge._id.toString(),
        slug: challenge.slug,
        title: challenge.title,
        subtitle: challenge.subtitle,
        description: challenge.description,
        type: challenge.type,
        goalValue: challenge.goalValue,
        goalUnit: challenge.goalUnit,
        rewardBadgeId: challenge.rewardBadgeId,
        rulesSummary: challenge.rulesSummary,
        participantCount: challenge.participantCount,
        dateLabel: formatDateRange(new Date(challenge.startDate), new Date(challenge.endDate)),
        daysRemaining: getDaysRemaining(new Date(challenge.endDate)),
        joined: Boolean(myEntry),
        myPoints: myEntry?.points || 0,
        checkedInToday,
        topParticipants,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/challenges/:slug/join
 */
export const joinChallenge = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    await ensureCommunitySeeded();

    const challenge = await Challenge.findOne({ slug: req.params.slug });
    if (!challenge) {
      res.status(404).json({ success: false, message: 'Challenge not found.' });
      return;
    }

    const existing = await ChallengeParticipant.findOne({
      challengeId: challenge._id,
      userId: req.user._id,
    });

    if (!existing) {
      await ChallengeParticipant.create({
        challengeId: challenge._id,
        userId: req.user._id,
        points: 0,
        dailyLogs: [],
      });
      challenge.participantCount = await ChallengeParticipant.countDocuments({
        challengeId: challenge._id,
      });
      await challenge.save();

      if (req.user.notificationSettings?.communityUpdates !== false) {
        await Notification.create({
          userId: req.user._id,
          type: 'challenge',
          title: `Joined ${challenge.title}`,
          message: `${challenge.subtitle}. Check in daily to climb the leaderboard!`,
          read: false,
          timestampText: 'Just now',
          section: 'Today',
          data: { challengeId: challenge.slug },
        });
      }
    }

    res.status(200).json({
      success: true,
      message: `Joined ${challenge.title}!`,
      data: {
        joined: true,
        participantCount: challenge.participantCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/challenges/:slug/leave
 */
export const leaveChallenge = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const challenge = await Challenge.findOne({ slug: req.params.slug });
    if (!challenge) {
      res.status(404).json({ success: false, message: 'Challenge not found.' });
      return;
    }

    await ChallengeParticipant.deleteOne({
      challengeId: challenge._id,
      userId: req.user._id,
    });

    challenge.participantCount = await ChallengeParticipant.countDocuments({
      challengeId: challenge._id,
    });
    await challenge.save();

    res.status(200).json({
      success: true,
      message: `Left ${challenge.title}. Your health data remains private.`,
      data: {
        joined: false,
        participantCount: challenge.participantCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/challenges/:slug/check-in
 * Validates daily goal check-ins with anti-cheat limits
 */
export const checkInChallenge = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const challenge = await Challenge.findOne({ slug: req.params.slug });
    if (!challenge) {
      res.status(404).json({ success: false, message: 'Challenge not found.' });
      return;
    }

    const participant = await ChallengeParticipant.findOne({
      challengeId: challenge._id,
      userId: req.user._id,
    });
    if (!participant) {
      res.status(400).json({ success: false, message: 'Join this challenge before checking in.' });
      return;
    }

    const validated = challengeCheckInSchema.parse(req.body);
    const dateKey = validated.dateKey || getTodayDateKey();

    if (participant.dailyLogs.some((l) => l.dateKey === dateKey)) {
      res.status(400).json({
        success: false,
        message: 'Today’s progress has already been recorded for this challenge.',
      });
      return;
    }

    // Anti-cheat scoring rules from Pulse_Fit_Phase_Plans 4.5:
    if (challenge.type === 'steps') {
      if (validated.source === 'manual') {
        res.status(400).json({
          success: false,
          message:
            'Ranked Step Challenge points require synced Apple Health or Google Fit activity.',
        });
        return;
      }
      if (validated.value > 50000) {
        res.status(400).json({
          success: false,
          message: 'Step count exceeds realistic daily maximum (50,000 steps).',
        });
        return;
      }
      if (validated.value < challenge.goalValue) {
        res.status(400).json({
          success: false,
          message: `Reach ${challenge.goalValue.toLocaleString()} steps to earn today’s challenge point.`,
        });
        return;
      }
    } else if (validated.value < challenge.goalValue) {
      res.status(400).json({
        success: false,
        message: `Log at least ${challenge.goalValue} ${challenge.goalUnit} to score today.`,
      });
      return;
    }

    const challengePointsAwarded = challenge.type === 'steps' ? 1 : 100;
    const xpBonus = challenge.type === 'steps' ? 50 : 100;

    participant.dailyLogs.push({
      dateKey,
      value: validated.value,
      pointsAwarded: challengePointsAwarded,
      source: validated.source,
      loggedAt: new Date(),
    });
    participant.points = (participant.points || 0) + challengePointsAwarded;
    await participant.save();

    // Update user XP and check Step Master badge reward
    req.user.points = (req.user.points || 0) + xpBonus;
    let badgeUnlocked: string | null = null;
    if (
      challenge.rewardBadgeId &&
      !req.user.unlockedBadges.some((b) => b.badgeId === challenge.rewardBadgeId)
    ) {
      // Top 10 participants on step challenge or first goal milestone on fitness/pushup earn badge preview
      const topTen = await ChallengeParticipant.find({ challengeId: challenge._id })
        .sort({ points: -1 })
        .limit(10)
        .select('userId')
        .lean();
      if (topTen.some((p) => p.userId.toString() === req.user!._id.toString())) {
        req.user.unlockedBadges.push({
          badgeId: challenge.rewardBadgeId,
          unlockedAt: new Date(),
        });
        badgeUnlocked = challenge.rewardBadgeId;
      }
    }
    await req.user.save();

    res.status(200).json({
      success: true,
      message: `Checked in! +${challengePointsAwarded} challenge pts & +${xpBonus} XP earned.`,
      data: {
        points: participant.points,
        pointsAwarded: challengePointsAwarded,
        xpBonus,
        badgeUnlocked,
        checkedInToday: true,
      },
    });
  } catch (error) {
    next(error);
  }
};
