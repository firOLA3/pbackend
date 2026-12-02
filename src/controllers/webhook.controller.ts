import { type Request, type Response, type NextFunction } from 'express';
import { Types } from 'mongoose';
import { ENV } from '../config/env.js';
import { User } from '../models/user.model.js';
import {
  applySubscriptionEntitlementUpdate,
  inferPlanFromProductId,
} from '../services/revenuecat.service.js';

interface RevenueCatWebhookEvent {
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  product_id?: string;
  entitlement_ids?: string[] | null;
  period_type?: string;
  store?: string;
  expiration_at_ms?: number | null;
}

const ACTIVE_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'NON_RENEWING_PURCHASE',
  'UNCANCELLATION',
  'PRODUCT_CHANGE',
  'SUBSCRIPTION_EXTENDED',
]);

/**
 * POST /api/webhooks/revenuecat
 * Processes RevenueCat billing lifecycle events and updates User.subscription idempotently.
 */
export const handleRevenueCatWebhook = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (ENV.NODE_ENV === 'production' && !ENV.REVENUECAT_WEBHOOK_AUTH_TOKEN) {
      res.status(503).json({
        success: false,
        message: 'Webhook authorization token is not configured for production.',
      });
      return;
    }

    if (ENV.REVENUECAT_WEBHOOK_AUTH_TOKEN) {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
      if (token !== ENV.REVENUECAT_WEBHOOK_AUTH_TOKEN) {
        res.status(401).json({ success: false, message: 'Invalid webhook authorization' });
        return;
      }
    }

    const event = (req.body?.event || req.body) as RevenueCatWebhookEvent | undefined;
    if (!event?.type) {
      res.status(400).json({ success: false, message: 'Missing RevenueCat event payload' });
      return;
    }

    const candidateIds = [
      event.app_user_id,
      event.original_app_user_id,
      ...(Array.isArray(event.aliases) ? event.aliases : []),
    ].filter((id): id is string => typeof id === 'string' && Types.ObjectId.isValid(id));

    if (candidateIds.length === 0) {
      res.status(200).json({ success: true, ignored: true, reason: 'No matching Mongo user ID' });
      return;
    }

    const user = await User.findById(candidateIds[0]);
    if (!user) {
      res.status(200).json({ success: true, ignored: true, reason: 'User not found' });
      return;
    }

    const eventType = event.type.toUpperCase();
    const expMs = typeof event.expiration_at_ms === 'number' ? event.expiration_at_ms : null;

    if (eventType === 'EXPIRATION') {
      await applySubscriptionEntitlementUpdate(user, {
        isActive: false,
        willRenew: false,
        periodType: event.period_type,
        plan: inferPlanFromProductId(event.product_id, user.subscription?.plan) || undefined,
        productIdentifier: event.product_id,
        entitlementId: event.entitlement_ids?.[0] || 'premium',
        store: event.store,
        expirationDate: expMs,
      });
    } else if (eventType === 'CANCELLATION' || eventType === 'BILLING_ISSUE') {
      const stillValid = expMs === null || expMs > Date.now();
      await applySubscriptionEntitlementUpdate(user, {
        isActive: stillValid,
        willRenew: false,
        periodType: event.period_type,
        plan: inferPlanFromProductId(event.product_id, user.subscription?.plan) || undefined,
        productIdentifier: event.product_id,
        entitlementId: event.entitlement_ids?.[0] || 'premium',
        store: event.store,
        expirationDate: expMs,
      });
    } else if (ACTIVE_EVENTS.has(eventType)) {
      await applySubscriptionEntitlementUpdate(user, {
        isActive: true,
        willRenew: eventType !== 'NON_RENEWING_PURCHASE',
        periodType: event.period_type,
        plan: inferPlanFromProductId(event.product_id, user.subscription?.plan) || undefined,
        productIdentifier: event.product_id,
        entitlementId: event.entitlement_ids?.[0] || 'premium',
        store: event.store,
        expirationDate: expMs,
      });
    }

    res.status(200).json({ success: true, received: eventType });
  } catch (error) {
    next(error);
  }
};
