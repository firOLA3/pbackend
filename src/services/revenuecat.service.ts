import { ENV } from '../config/env.js';
import { type ISubscription, type IUser } from '../models/user.model.js';
import { Notification } from '../models/notification.model.js';

export interface VerifiedEntitlementInput {
  isActive: boolean;
  willRenew?: boolean;
  periodType?: string;
  plan?: 'monthly' | 'yearly';
  productIdentifier?: string;
  entitlementId?: string;
  store?: string;
  expirationDate?: string | number | null;
}

export const inferPlanFromProductId = (
  productId?: string | null,
  fallback?: 'monthly' | 'yearly' | null
): 'monthly' | 'yearly' | null => {
  const lower = (productId || '').toLowerCase();
  if (lower.includes('year') || lower.includes('annual')) return 'yearly';
  if (lower.includes('month')) return 'monthly';
  return fallback || null;
};

export const mapStoreToProvider = (store?: string | null): ISubscription['provider'] => {
  const normalized = (store || '').toUpperCase();
  if (normalized === 'APP_STORE' || normalized === 'MAC_APP_STORE' || normalized === 'APPLE') {
    return 'apple';
  }
  if (normalized === 'PLAY_STORE' || normalized === 'GOOGLE') {
    return 'google';
  }
  if (normalized === 'PROMOTIONAL' || normalized === 'RC_BILLING') {
    return 'revenuecat';
  }
  return 'revenuecat';
};

/**
 * Verifies subscriber entitlements against RevenueCat REST v1 API when REVENUECAT_SECRET_API_KEY
 * is configured on the server so client state cannot spoof active subscriptions.
 */
export const verifyRevenueCatSubscriber = async (
  appUserId: string,
  entitlementId: string = 'premium'
): Promise<VerifiedEntitlementInput | null> => {
  if (!ENV.REVENUECAT_SECRET_API_KEY) {
    return null;
  }

  const res = await fetch(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${ENV.REVENUECAT_SECRET_API_KEY}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    }
  );

  if (!res.ok) {
    throw new Error(`RevenueCat verification returned HTTP ${res.status}`);
  }

  const body = (await res.json()) as {
    subscriber?: {
      entitlements?: Record<
        string,
        {
          expires_date?: string | null;
          product_identifier?: string;
          purchase_date?: string;
        }
      >;
      subscriptions?: Record<
        string,
        {
          expires_date?: string | null;
          unsubscribe_detected_at?: string | null;
          period_type?: string;
          store?: string;
        }
      >;
    };
  };

  const ent =
    body.subscriber?.entitlements?.[entitlementId] ||
    Object.values(body.subscriber?.entitlements || {})[0];

  if (!ent) {
    return {
      isActive: false,
      entitlementId,
    };
  }

  const expiresMs = ent.expires_date ? new Date(ent.expires_date).getTime() : null;
  const isActive = expiresMs === null || expiresMs > Date.now();
  const subDetails = ent.product_identifier
    ? body.subscriber?.subscriptions?.[ent.product_identifier]
    : undefined;

  return {
    isActive,
    willRenew: subDetails ? !subDetails.unsubscribe_detected_at : isActive,
    periodType: (subDetails?.period_type || 'normal').toUpperCase(),
    plan: inferPlanFromProductId(ent.product_identifier) || undefined,
    productIdentifier: ent.product_identifier,
    entitlementId,
    store: subDetails?.store,
    expirationDate: ent.expires_date || null,
  };
};

/**
 * Applies a normalized store/RevenueCat entitlement state onto User.subscription
 * and persists the document.
 */
export const applySubscriptionEntitlementUpdate = async (
  user: IUser,
  input: VerifiedEntitlementInput
): Promise<boolean> => {
  const prevTier = user.subscription?.tier || 'free';
  const now = new Date();
  const expirationDate =
    input.expirationDate !== undefined && input.expirationDate !== null
      ? new Date(input.expirationDate)
      : undefined;
  const validExp =
    expirationDate && !Number.isNaN(expirationDate.getTime()) ? expirationDate : undefined;

  const isTrial = input.periodType === 'TRIAL' || input.periodType === 'trial';
  const resolvedPlan =
    input.plan || inferPlanFromProductId(input.productIdentifier, user.subscription?.plan || 'yearly');

  let status: ISubscription['status'] = 'none';
  if (input.isActive) {
    if (input.willRenew === false) {
      status = 'canceled';
    } else if (isTrial) {
      status = 'trialing';
    } else {
      status = 'active';
    }
  } else if (user.subscription?.status && user.subscription.status !== 'none') {
    status = 'expired';
  }

  user.subscription = {
    tier: input.isActive ? 'premium' : 'free',
    plan: resolvedPlan,
    status,
    trialStartedAt: isTrial ? user.subscription?.trialStartedAt || now : user.subscription?.trialStartedAt,
    trialEndsAt: isTrial && validExp ? validExp : user.subscription?.trialEndsAt,
    renewsAt: validExp || user.subscription?.renewsAt,
    provider: mapStoreToProvider(input.store),
    productId: input.productIdentifier || user.subscription?.productId,
    entitlementId: input.entitlementId || user.subscription?.entitlementId || 'premium',
    store: input.store || user.subscription?.store,
    lastVerifiedAt: now,
  };

  await user.save();

  const newlyUnlocked = prevTier !== 'premium' && user.subscription.tier === 'premium';
  if (newlyUnlocked) {
    await Notification.create({
      userId: user._id,
      type: 'system',
      title: 'PulseFit Premium active',
      message: `Your ${resolvedPlan || 'Premium'} subscription is active and synced across devices.`,
      read: false,
      timestampText: 'Just now',
      section: 'Today',
    }).catch(() => {});
  }

  return newlyUnlocked;
};
