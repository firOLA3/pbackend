import { type Response, type NextFunction } from 'express';
import { SupportTicket } from '../models/support-ticket.model.js';
import { ClientErrorLog } from '../models/client-error.model.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { saveBase64ImageFile } from '../utils/media.util.js';
import {
  clientErrorSchema,
  contactSupportSchema,
  submitFeedbackSchema,
} from '../validations/support.validation.js';

/**
 * POST /api/support/contact
 * Stores a user support inquiry (optional screenshot upload) in MongoDB
 */
export const createSupportTicket = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const validated = contactSupportSchema.parse(req.body);

    let screenshotUrl: string | undefined;
    if (validated.screenshot && validated.screenshot.trim().length > 0) {
      const saved = await saveBase64ImageFile(
        validated.screenshot,
        validated.screenshotMimeType,
        'support',
        req.user?._id?.toString() || 'guest'
      );
      screenshotUrl = saved.url;
    }

    const ticket = await SupportTicket.create({
      userId: req.user?._id,
      type: 'support',
      topic: validated.topic,
      email: validated.email,
      message: validated.message,
      screenshotUrl,
      includeDeviceInfo: false,
      status: 'open',
    });

    res.status(201).json({
      success: true,
      message: 'Support request received. We usually reply within 24 hours.',
      data: {
        id: ticket._id,
        topic: ticket.topic,
        email: ticket.email,
        screenshotUrl: ticket.screenshotUrl,
        status: ticket.status,
        createdAt: ticket.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/support/feedback
 * Stores product feedback or in-app star rating in MongoDB
 */
export const submitFeedback = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const validated = submitFeedbackSchema.parse(req.body);

    const hasDetails =
      Boolean(validated.rating) ||
      Boolean(validated.category) ||
      (validated.tags && validated.tags.length > 0) ||
      (validated.message && validated.message.length > 0);

    if (!hasDetails) {
      res.status(400).json({
        success: false,
        message: 'Please select a topic or share brief feedback before submitting.',
      });
      return;
    }

    const ticket = await SupportTicket.create({
      userId: req.user?._id,
      type: validated.type,
      rating: validated.rating,
      category: validated.category,
      tags: validated.tags || [],
      message: validated.message || '',
      includeDeviceInfo: Boolean(validated.includeDeviceInfo),
      deviceInfo: validated.includeDeviceInfo ? validated.deviceInfo : undefined,
      status: 'open',
    });

    res.status(201).json({
      success: true,
      message:
        validated.type === 'rating'
          ? 'Thank you for rating PulseFit!'
          : 'Thank you! Your feedback has been sent to our team.',
      data: {
        id: ticket._id,
        type: ticket.type,
        rating: ticket.rating,
        category: ticket.category,
        tags: ticket.tags,
        status: ticket.status,
        createdAt: ticket.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/support/my-tickets
 * Returns the authenticated user's submitted support requests and feedback
 */
export const listMyTickets = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const tickets = await SupportTicket.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.status(200).json({
      success: true,
      data: tickets,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/support/client-errors
 * Persists anonymized client crash/error reports with a 30-day TTL index
 */
export const logClientError = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const validated = clientErrorSchema.parse(req.body);
    await ClientErrorLog.create({
      userId: req.user?._id,
      message: validated.message,
      stack: validated.stack,
      screen: validated.screen,
      platform: validated.platform,
      appVersion: validated.appVersion,
      isFatal: Boolean(validated.isFatal),
    });

    res.status(201).json({ success: true });
  } catch (error) {
    next(error);
  }
};
