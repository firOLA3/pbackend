import { z } from 'zod';

export const createPostSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Post text cannot be empty')
    .max(280, 'Posts cannot exceed 280 characters'),
  hashtags: z.array(z.string().trim().max(40)).max(6).optional(),
  photo: z.string().optional(),
  photoMimeType: z.string().optional(),
  attachedSessionId: z.string().trim().optional(),
  badgeId: z.string().trim().max(50).optional(),
  visibility: z.enum(['everyone', 'followers', 'only_me']).default('everyone'),
});

export const updatePostSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Post text cannot be empty')
    .max(280, 'Posts cannot exceed 280 characters')
    .optional(),
  visibility: z.enum(['everyone', 'followers', 'only_me']).optional(),
});

export const createCommentSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Comment cannot be empty')
    .max(280, 'Comments cannot exceed 280 characters'),
  parentCommentId: z.string().trim().optional(),
});

export const createReportSchema = z.object({
  targetType: z.enum(['post', 'comment', 'user']),
  targetId: z.string().trim().min(1, 'targetId is required'),
  reason: z
    .enum(['spam', 'harassment', 'inappropriate', 'misinformation', 'other'])
    .default('inappropriate'),
  details: z.string().trim().max(500).optional(),
});

export const matchContactsSchema = z.object({
  hashedContacts: z
    .array(z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Contacts must be SHA-256 hex digests'))
    .max(500),
});

export const challengeCheckInSchema = z.object({
  dateKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'dateKey must be YYYY-MM-DD')
    .optional(),
  value: z.number().min(0, 'Value must be non-negative').max(200000, 'Value is out of range'),
  source: z
    .enum(['apple_health', 'google_fit', 'health_connect', 'workout_session', 'manual'])
    .default('apple_health'),
});

export const moderationActionSchema = z.object({
  action: z.enum(['remove', 'dismiss', 'warn']),
  notes: z.string().trim().max(500).optional(),
});
