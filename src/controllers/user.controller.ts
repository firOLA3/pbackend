import { type Response, type NextFunction } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { User, type IUser } from '../models/user.model.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import {
  onboardingStepSchema,
  updateProfileSchema,
  checkUsernameSchema,
  uploadAvatarSchema,
} from '../validations/user.validation.js';

const AVATARS_DIR = path.join(process.cwd(), 'public', 'avatars');
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const removeLocalAvatarFile = async (avatarUrl?: string): Promise<void> => {
  if (!avatarUrl || !avatarUrl.startsWith('/static/avatars/')) return;
  try {
    const filename = path.basename(avatarUrl);
    await fs.unlink(path.join(AVATARS_DIR, filename));
  } catch {
    // Ignore missing file errors
  }
};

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
    notificationSettings: user.notificationSettings,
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

    let resolvedMime = mimeType || 'image/jpeg';
    let base64Payload = image.trim();

    const dataUriMatch = base64Payload.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
    if (dataUriMatch) {
      resolvedMime = dataUriMatch[1].toLowerCase();
      base64Payload = dataUriMatch[2];
    }
    if (resolvedMime === 'image/pjpeg') resolvedMime = 'image/jpeg';

    const ext = MIME_TO_EXT[resolvedMime];
    if (!ext) {
      res.status(400).json({
        success: false,
        message: 'Unsupported image format. Please choose a JPEG, PNG, or WebP photo.',
      });
      return;
    }

    const buffer = Buffer.from(base64Payload, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ success: false, message: 'Uploaded image is empty or invalid.' });
      return;
    }
    if (buffer.length > MAX_AVATAR_BYTES) {
      res.status(400).json({
        success: false,
        message: 'Image exceeds the 5 MB size limit. Please select a smaller photo.',
      });
      return;
    }

    await fs.mkdir(AVATARS_DIR, { recursive: true });
    const filename = `avatar-${req.user._id.toString()}-${Date.now()}.${ext}`;
    await fs.writeFile(path.join(AVATARS_DIR, filename), buffer);

    const previousAvatarUrl = req.user.avatarUrl;
    req.user.avatarUrl = `/static/avatars/${filename}`;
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
    if (!user.notificationSettings) {
      user.notificationSettings = {
        workoutReminders: true,
        streakAlerts: true,
        communityUpdates: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '06:00',
      };
    }

    const {
      workoutReminders,
      streakAlerts,
      communityUpdates,
      quietHoursStart,
      quietHoursEnd,
    } = req.body;

    if (workoutReminders !== undefined) user.notificationSettings.workoutReminders = Boolean(workoutReminders);
    if (streakAlerts !== undefined) user.notificationSettings.streakAlerts = Boolean(streakAlerts);
    if (communityUpdates !== undefined) user.notificationSettings.communityUpdates = Boolean(communityUpdates);
    if (quietHoursStart !== undefined) user.notificationSettings.quietHoursStart = quietHoursStart;
    if (quietHoursEnd !== undefined) user.notificationSettings.quietHoursEnd = quietHoursEnd;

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

    const { pushToken } = req.body;
    if (!pushToken) {
      res.status(400).json({ success: false, message: 'pushToken is required' });
      return;
    }

    req.user.pushToken = pushToken;
    await req.user.save();

    res.status(200).json({
      success: true,
      message: 'Push token registered successfully',
    });
  } catch (error) {
    next(error);
  }
};
