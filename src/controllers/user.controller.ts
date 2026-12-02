import { ENV } from '../config/env.js';
import { type Response, type NextFunction } from 'express';
import {
  User,
  type INotificationSettings,
  type ISubscription,
  type IUser,
  type IUserPreferences,
} from '../models/user.model.js';
import { Plan } from '../models/plan.model.js';
import { WorkoutSession } from '../models/session.model.js';
import { Notification } from '../models/notification.model.js';
import { SupportTicket } from '../models/support-ticket.model.js';
import { Comment, Post } from '../models/community.model.js';
import { ChallengeParticipant } from '../models/challenge.model.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { saveBase64ImageFile, removeLocalStaticFile } from '../utils/media.util.js';
import {
  onboardingStepSchema,
  updateProfileSchema,
  checkUsernameSchema,
  uploadAvatarSchema,
  startTrialSchema,
  changePlanSchema,
  restorePurchasesSchema,
  syncRevenueCatSchema,
  updateNotificationSettingsSchema,
  updatePreferencesSchema,
} from '../validations/user.validation.js';
import {
  applySubscriptionEntitlementUpdate,
  verifyRevenueCatSubscriber,
} from '../services/revenuecat.service.js';

export const removeLocalAvatarFile = async (avatarUrl?: string): Promise<void> => {
  await removeLocalStaticFile(avatarUrl, 'avatars');
};

const normalizeNotificationSettings = (
  settings?: Partial<INotificationSettings>
): INotificationSettings => ({
  workoutReminders: settings?.workoutReminders ?? true,
  streakAlerts: settings?.streakAlerts ?? true,
  communityUpdates: settings?.communityUpdates ?? false,
  likesComments: settings?.likesComments ?? true,
  weeklySummary: settings?.weeklySummary ?? true,
  tipsNews: settings?.tipsNews ?? false,
  quietHoursStart: settings?.quietHoursStart ?? '22:00',
  quietHoursEnd: settings?.quietHoursEnd ?? '06:00',
});

const normalizePreferences = (prefs?: Partial<IUserPreferences>): IUserPreferences => ({
  language: prefs?.language ?? 'en',
  appearance: prefs?.appearance ?? 'light',
});

const normalizeSubscription = (sub?: ISubscription): ISubscription => ({
  tier: sub?.tier ?? 'free',
  plan: sub?.plan ?? null,
  status: sub?.status ?? 'none',
  trialStartedAt: sub?.trialStartedAt,
  trialEndsAt: sub?.trialEndsAt,
  renewsAt: sub?.renewsAt,
  provider: sub?.provider ?? null,
});

export const sanitizeUser = (user: IUser) => {
  return {
    id: user._id,
    email: user.email,
    name: user.name,
    username: user.username,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    isEmailVerified: user.isEmailVerified,
    authProviders: user.authProviders.map((p) => p.provider),
    timezone: user.timezone,
    onboarding: user.onboarding,
    stats: user.stats,
    points: user.points || 0,
    level: user.level || 1,
    unlockedBadges: user.unlockedBadges || [],
    devices: user.devices,
    notificationSettings: normalizeNotificationSettings(user.notificationSettings),
    preferences: normalizePreferences(user.preferences),
    subscription: normalizeSubscription(user.subscription),
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

/**
 * GET /api/users/me
 * Returns the current authenticated user's profile and state
 */
export const getMe = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    res.status(200).json({
      success: true,
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/onboarding
 * Progressively updates onboarding steps and stores preferences
 */
export const updateOnboarding = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const validatedData = onboardingStepSchema.parse(req.body);
    const user = req.user;

    // Merge onboarding subdocument fields
    if (validatedData.step !== undefined) user.onboarding.step = validatedData.step;
    if (validatedData.completed !== undefined) user.onboarding.completed = validatedData.completed;
    if (validatedData.goals !== undefined) user.onboarding.goals = validatedData.goals;
    if (validatedData.level !== undefined) user.onboarding.level = validatedData.level;
    if (validatedData.weeklyDays !== undefined) user.onboarding.weeklyDays = validatedData.weeklyDays;
    if (validatedData.preferredTime !== undefined) user.onboarding.preferredTime = validatedData.preferredTime;
    if (validatedData.remindersEnabled !== undefined) user.onboarding.remindersEnabled = validatedData.remindersEnabled;
    if (validatedData.gender !== undefined) user.onboarding.gender = validatedData.gender;
    if (validatedData.age !== undefined) user.onboarding.age = validatedData.age;
    if (validatedData.heightCm !== undefined) user.onboarding.heightCm = validatedData.heightCm;
    if (validatedData.weightKg !== undefined) user.onboarding.weightKg = validatedData.weightKg;
    if (validatedData.targetWeightKg !== undefined) user.onboarding.targetWeightKg = validatedData.targetWeightKg;
    if (validatedData.units !== undefined) user.onboarding.units = validatedData.units;
    if (validatedData.healthKitConnected !== undefined) user.onboarding.healthKitConnected = validatedData.healthKitConnected;
    if (validatedData.notificationsAllowed !== undefined) user.onboarding.notificationsAllowed = validatedData.notificationsAllowed;

    // Timezone update if supplied
    if (validatedData.timezone) {
      user.timezone = validatedData.timezone;
    }

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Onboarding progress saved',
      data: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/profile
 * Updates public user profile details (name, username, bio, avatar, units, timezone)
 */
export const updateProfile = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const validatedData = updateProfileSchema.parse(req.body);
    const user = req.user;

    // Check username uniqueness if changed
    if (validatedData.username && validatedData.username !== user.username) {
      const existingUser = await User.findOne({
        username: validatedData.username,
        _id: { $ne: user._id },
      });

      if (existingUser) {
        res.status(409).json({
          success: false,
          message: 'Username is already taken. Please choose another.',
        });
        return;
      }

      user.username = validatedData.username;
    }

    if (validatedData.name !== undefined) user.name = validatedData.name;
    if (validatedData.bio !== undefined) user.bio = validatedData.bio;
    if (validatedData.avatarUrl !== undefined) {
      if (validatedData.avatarUrl === '') {
        await removeLocalAvatarFile(user.avatarUrl);
        user.avatarUrl = undefined;
      } else {
        user.avatarUrl = validatedData.avatarUrl;
      }
    }
    if (validatedData.timezone !== undefined) user.timezone = validatedData.timezone;
    if (validatedData.units !== undefined) user.onboarding.units = validatedData.units;

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/avatar
 * Decodes base64 image upload, stores it in public/avatars, and updates user.avatarUrl
 */
export const uploadAvatar = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { image, mimeType } = uploadAvatarSchema.parse(req.body);
    const saved = await saveBase64ImageFile(
      image,
      mimeType,
      'avatars',
      req.user._id.toString()
    );

    const previousAvatarUrl = req.user.avatarUrl;
    req.user.avatarUrl = saved.url;
    await req.user.save();
    if (previousAvatarUrl && previousAvatarUrl !== req.user.avatarUrl) {
      await removeLocalAvatarFile(previousAvatarUrl);
    }

    res.status(200).json({
      success: true,
      message: 'Profile photo updated successfully',
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/users/check-username?username=...
 * Checks whether a proposed username is available
 */
export const checkUsername = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { username } = checkUsernameSchema.parse(req.query);

    const existingUser = await User.findOne({ username });

    if (!existingUser) {
      res.status(200).json({ success: true, available: true });
      return;
    }

    // If current authenticated user already owns this username, it's available for them
    const isOwnUsername = req.user && existingUser._id.toString() === req.user._id.toString();

    res.status(200).json({
      success: true,
      available: !!isOwnUsername,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/devices
 * Updates connected device preferences (Apple Health, Google Fit, permission toggles)
 */
export const updateDevices = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const user = req.user;
    if (!user.devices) {
      user.devices = {
        appleHealth: false,
        googleFit: false,
        readSteps: true,
        readCalories: true,
        readWeight: false,
        readHeartRate: false,
        writeWorkouts: true,
      };
    }

    const {
      appleHealth,
      googleFit,
      readSteps,
      readCalories,
      readWeight,
      readHeartRate,
      writeWorkouts,
    } = req.body;

    if (appleHealth !== undefined) user.devices.appleHealth = Boolean(appleHealth);
    if (googleFit !== undefined) user.devices.googleFit = Boolean(googleFit);
    if (readSteps !== undefined) user.devices.readSteps = Boolean(readSteps);
    if (readCalories !== undefined) user.devices.readCalories = Boolean(readCalories);
    if (readWeight !== undefined) user.devices.readWeight = Boolean(readWeight);
    if (readHeartRate !== undefined) user.devices.readHeartRate = Boolean(readHeartRate);
    if (writeWorkouts !== undefined) user.devices.writeWorkouts = Boolean(writeWorkouts);

    user.devices.lastSyncDate = new Date();
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Device preferences saved',
      data: user.devices,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/notification-settings
 * Updates notifications and quiet hours
 */
export const updateNotificationSettings = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const user = req.user;
    const current = normalizeNotificationSettings(user.notificationSettings);
    const validated = updateNotificationSettingsSchema.parse(req.body);

    user.notificationSettings = {
      workoutReminders: validated.workoutReminders ?? current.workoutReminders,
      streakAlerts: validated.streakAlerts ?? current.streakAlerts,
      communityUpdates: validated.communityUpdates ?? current.communityUpdates,
      likesComments: validated.likesComments ?? current.likesComments,
      weeklySummary: validated.weeklySummary ?? current.weeklySummary,
      tipsNews: validated.tipsNews ?? current.tipsNews,
      quietHoursStart: validated.quietHoursStart ?? current.quietHoursStart,
      quietHoursEnd: validated.quietHoursEnd ?? current.quietHoursEnd,
    };

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Notification settings updated',
      data: user.notificationSettings,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/preferences
 * Updates language and appearance (light, dark, system)
 */
export const updatePreferences = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const user = req.user;
    const current = normalizePreferences(user.preferences);
    const validated = updatePreferencesSchema.parse(req.body);

    user.preferences = {
      language: validated.language ?? current.language,
      appearance: validated.appearance ?? current.appearance,
    };

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Preferences updated',
      data: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/push-token
 * Registers the device push token
 */
export const savePushToken = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { pushToken } = req.body || {};
    if (typeof pushToken !== 'string' || !pushToken.trim() || pushToken.trim().length > 255) {
      res.status(400).json({ success: false, message: 'pushToken must be a valid non-empty string' });
      return;
    }

    req.user.pushToken = pushToken.trim();
    await req.user.save();

    res.status(200).json({
      success: true,
      message: 'Push token registered successfully',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/subscription/start-trial
 * Starts a 7-day PulseFit Premium preview/sandbox trial and persists entitlement
 */
export const startTrial = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { plan, provider } = startTrialSchema.parse(req.body);
    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    req.user.subscription = {
      tier: 'premium',
      plan,
      status: 'trialing',
      trialStartedAt: req.user.subscription?.trialStartedAt || now,
      trialEndsAt,
      renewsAt: trialEndsAt,
      provider: provider || 'sandbox',
    };

    await req.user.save();

    await Notification.create({
      userId: req.user._id,
      type: 'system',
      title: 'PulseFit Premium trial started',
      message: `Your 7-day ${plan} Premium trial is active until ${trialEndsAt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })}.`,
      read: false,
      timestampText: 'Just now',
      section: 'Today',
    });

    res.status(200).json({
      success: true,
      message: '7-day Premium trial started',
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/subscription/change-plan
 * Switches an active or trialing subscription between monthly and yearly billing cycles
 */
export const changeSubscriptionPlan = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { plan } = changePlanSchema.parse(req.body);
    const sub = req.user.subscription;

    if (!sub || sub.tier !== 'premium' || sub.status === 'none' || sub.status === 'expired') {
      res.status(400).json({
        success: false,
        message: 'Start a trial or active subscription before switching plans.',
      });
      return;
    }

    sub.plan = plan;
    if (sub.status === 'canceled') {
      sub.status = sub.trialEndsAt && sub.trialEndsAt.getTime() > Date.now() ? 'trialing' : 'active';
    }
    await req.user.save();

    res.status(200).json({
      success: true,
      message: `Switched subscription plan to ${plan}.`,
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/subscription/cancel
 * Marks subscription renewal as canceled while retaining remaining trial/period access
 */
export const cancelSubscription = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const sub = req.user.subscription;
    if (!sub || sub.tier !== 'premium' || sub.status === 'none') {
      res.status(400).json({
        success: false,
        message: 'No active subscription to cancel.',
      });
      return;
    }

    sub.status = 'canceled';
    await req.user.save();

    res.status(200).json({
      success: true,
      message: 'Auto-renewal canceled. Manage store billing in your device account settings.',
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/subscription/restore
 * Revalidates existing entitlement state for Restore purchases actions
 */
export const restorePurchases = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    restorePurchasesSchema.parse(req.body || {});
    const sub = req.user.subscription;
    const now = Date.now();

    if (!sub || !sub.plan || sub.status === 'none') {
      res.status(200).json({
        success: true,
        restored: false,
        message: 'No previous PulseFit Premium purchase or active trial was found for this account.',
        data: sanitizeUser(req.user),
      });
      return;
    }

    const endMs = sub.renewsAt?.getTime() || sub.trialEndsAt?.getTime() || 0;
    if (endMs > 0 && endMs < now && sub.status !== 'active') {
      sub.tier = 'free';
      sub.status = 'expired';
      await req.user.save();

      res.status(200).json({
        success: true,
        restored: false,
        message: 'Your previous trial or subscription period has expired.',
        data: sanitizeUser(req.user),
      });
      return;
    }

    sub.tier = 'premium';
    if (sub.status === 'expired') {
      sub.status = 'active';
    }
    await req.user.save();

    res.status(200).json({
      success: true,
      restored: true,
      message: 'Your PulseFit Premium entitlement is active and synced.',
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users/subscription/revenuecat-sync
 * Syncs a client-completed RevenueCat purchase/restore with backend entitlements,
 * verifying server-side via RevenueCat REST API when REVENUECAT_SECRET_API_KEY is configured.
 */
export const syncRevenueCatSubscription = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const parsed = syncRevenueCatSchema.parse(req.body || {});
    if (ENV.NODE_ENV === 'production' && !ENV.REVENUECAT_SECRET_API_KEY) {
      res.status(503).json({
        success: false,
        message: 'Store subscription verification requires RevenueCat server credentials in production.',
      });
      return;
    }

    let serverVerified = null;
    if (ENV.REVENUECAT_SECRET_API_KEY) {
      serverVerified = await verifyRevenueCatSubscriber(
        req.user._id.toString(),
        parsed.entitlementId
      );
    }

    if (ENV.NODE_ENV === 'production' && !serverVerified) {
      res.status(502).json({
        success: false,
        message: 'Unable to verify subscription status with RevenueCat.',
      });
      return;
    }

    const effective = serverVerified || parsed;
    await applySubscriptionEntitlementUpdate(req.user, effective);

    res.status(200).json({
      success: true,
      verifiedByServer: Boolean(serverVerified),
      message: effective.isActive
        ? 'Your PulseFit Premium store subscription is active and synced.'
        : 'Subscription status synced.',
      data: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/users/export
 * Aggregates all user-owned PulseFit data as structured JSON for Download my data
 */
export const exportUserData = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const userId = req.user._id;
    const [plans, workoutSessions, notifications, supportTickets, posts, comments, challengeParticipations] =
      await Promise.all([
        Plan.find({ userId }).sort({ createdAt: -1 }).lean(),
        WorkoutSession.find({ userId }).sort({ completedAt: -1 }).lean(),
        Notification.find({ userId }).sort({ createdAt: -1 }).lean(),
        SupportTicket.find({ userId }).sort({ createdAt: -1 }).lean(),
        Post.find({ authorId: userId }).sort({ createdAt: -1 }).lean(),
        Comment.find({ authorId: userId }).sort({ createdAt: -1 }).lean(),
        ChallengeParticipant.find({ userId }).sort({ joinedAt: -1 }).lean(),
      ]);

    res.status(200).json({
      success: true,
      data: {
        exportedAt: new Date().toISOString(),
        app: 'PulseFit',
        version: '1.0.0',
        profile: sanitizeUser(req.user),
        savedWorkouts: req.user.savedWorkouts || [],
        plans,
        workoutSessions,
        notifications,
        supportTickets,
        posts,
        comments,
        challengeParticipations,
      },
    });
  } catch (error) {
    next(error);
  }
};
