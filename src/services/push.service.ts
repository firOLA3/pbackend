import { Types } from 'mongoose';
import { User, type INotificationSettings } from '../models/user.model.js';

export type PushCategory =
  | 'workoutReminders'
  | 'streakAlerts'
  | 'communityUpdates'
  | 'likesComments'
  | 'weeklySummary'
  | 'tipsNews'
  | 'system';

const EXPO_PUSH_TOKEN_REGEX = /^Expo(nent)?PushToken\[[^\]]+\]$/;

/** Checks whether a string matches an Expo Push Token format. */
export const isValidExpoPushToken = (token?: string | null): boolean =>
  typeof token === 'string' && EXPO_PUSH_TOKEN_REGEX.test(token.trim());

/** Evaluates whether the given (or current) UTC minute falls inside the user's configured quiet hours. */
export const isWithinQuietHours = (
  startHHMM?: string,
  endHHMM?: string,
  now: Date = new Date()
): boolean => {
  if (!startHHMM || !endHHMM) return false;
  const parseMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  };
  const start = parseMinutes(startHHMM);
  const end = parseMinutes(endHHMM);
  if (start === null || end === null || start === end) return false;

  const current = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
};

const isCategoryAllowed = (
  category: PushCategory,
  settings?: Partial<INotificationSettings>
): boolean => {
  if (!settings || category === 'system') return true;
  if (category === 'workoutReminders') return settings.workoutReminders !== false;
  if (category === 'streakAlerts') return settings.streakAlerts !== false;
  if (category === 'communityUpdates') return settings.communityUpdates === true;
  if (category === 'likesComments') return settings.likesComments !== false;
  if (category === 'weeklySummary') return settings.weeklySummary !== false;
  if (category === 'tipsNews') return settings.tipsNews === true;
  return true;
};

/**
 * Sends a single push notification via Expo Push API while honoring user opt-outs
 * and quiet hours. Clears stale tokens when Expo returns DeviceNotRegistered.
 */
export const sendPushToUser = async (params: {
  userId: Types.ObjectId | string;
  title: string;
  body: string;
  category: PushCategory;
  channelId?: 'workout-reminders' | 'community' | 'default';
  data?: Record<string, unknown>;
  bypassQuietHours?: boolean;
}): Promise<boolean> => {
  try {
    const user = await User.findById(params.userId)
      .select('pushToken notificationSettings')
      .lean();
    if (!user?.pushToken || !isValidExpoPushToken(user.pushToken)) {
      return false;
    }

    const settings = user.notificationSettings;
    if (!isCategoryAllowed(params.category, settings)) {
      return false;
    }

    if (
      !params.bypassQuietHours &&
      isWithinQuietHours(settings?.quietHoursStart, settings?.quietHoursEnd)
    ) {
      return false;
    }

    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: user.pushToken.trim(),
        sound: 'default',
        title: params.title,
        body: params.body,
        channelId: params.channelId || 'default',
        data: params.data || {},
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) return false;
    const payload = (await response.json().catch(() => null)) as {
      data?: { status?: string; details?: { error?: string } };
    } | null;

    if (payload?.data?.details?.error === 'DeviceNotRegistered') {
      await User.updateOne({ _id: params.userId }, { $unset: { pushToken: 1 } }).catch(() => {});
      return false;
    }

    return payload?.data?.status === 'ok';
  } catch {
    return false;
  }
};
