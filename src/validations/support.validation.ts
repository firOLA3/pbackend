import { z } from 'zod';

export const contactSupportSchema = z.object({
  topic: z
    .string()
    .trim()
    .min(1, 'Please choose a topic')
    .max(40, 'Topic is too long'),
  email: z.string().trim().email('Please enter a valid email address'),
  message: z
    .string()
    .trim()
    .min(5, 'Please describe your issue (at least 5 characters)')
    .max(3000, 'Message cannot exceed 3000 characters'),
  screenshot: z.string().optional(),
  screenshotMimeType: z.string().optional(),
});

export const submitFeedbackSchema = z.object({
  type: z.enum(['feedback', 'rating']).default('feedback'),
  rating: z.number().int().min(1).max(5).optional(),
  category: z.string().trim().max(40).optional(),
  tags: z.array(z.string().trim().max(40)).max(6).optional(),
  message: z.string().trim().max(3000, 'Message cannot exceed 3000 characters').optional(),
  includeDeviceInfo: z.boolean().optional(),
  deviceInfo: z
    .object({
      platform: z.string().max(40).optional(),
      osVersion: z.string().max(40).optional(),
      appVersion: z.string().max(40).optional(),
      modelName: z.string().max(80).optional(),
    })
    .optional(),
});

export const clientErrorSchema = z.object({
  message: z.string().trim().min(1, 'message is required').max(600),
  stack: z.string().max(2500).optional(),
  screen: z.string().trim().max(80).optional(),
  platform: z.string().trim().max(30).optional(),
  appVersion: z.string().trim().max(30).optional(),
  isFatal: z.boolean().optional(),
});
