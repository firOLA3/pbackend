import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { type Response, type NextFunction } from 'express';
import { User } from '../models/user.model.js';
import { WorkoutSession } from '../models/session.model.js';
import {
  Block,
  Comment,
  Follow,
  HiddenPost,
  Like,
  Mute,
  Post,
  Report,
} from '../models/community.model.js';
import { type AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { removeLocalStaticFile, saveBase64ImageFile } from '../utils/media.util.js';
import {
  createCommentSchema,
  createPostSchema,
  createReportSchema,
  matchContactsSchema,
  moderationActionSchema,
  updatePostSchema,
} from '../validations/community.validation.js';
import {
  containsObjectionableText,
  createGroupedSocialNotification,
  ensureCommunitySeeded,
  formatRelativeTime,
  getSafetySetsForUser,
  serializePostsForViewer,
} from '../services/community.service.js';

const paramStr = (v: string | string[] | undefined): string =>
  Array.isArray(v) ? (v[0] || '') : (v || '');

const toObjectIds = (ids: Iterable<string>) =>
  Array.from(ids)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));

const normalizeObjectionableGuard = (text: string, res: Response): boolean => {
  if (containsObjectionableText(text)) {
    res.status(400).json({
      success: false,
      message: 'This content violates PulseFit community guidelines and cannot be posted.',
    });
    return true;
  }
  return false;
};

const getVisibleAuthorFilter = (
  viewerId: mongoose.Types.ObjectId,
  followingIds: Set<string>,
  excludeIds: Set<string>
) => {
  const excludedObjectIds = toObjectIds(excludeIds);
  const followingObjectIds = toObjectIds(
    Array.from(followingIds).filter((id) => !excludeIds.has(id))
  );

  return {
    isHiddenByModerator: false,
    ...(excludedObjectIds.length > 0 ? { authorId: { $nin: excludedObjectIds } } : {}),
    $or: [
      { visibility: 'everyone' },
      { authorId: viewerId },
      ...(followingObjectIds.length > 0
        ? [{ visibility: 'followers', authorId: { $in: followingObjectIds } }]
        : []),
    ],
  };
};

/**
 * GET /api/community/feed?tab=for_you|following&page=1&limit=10
 */
export const getFeed = async (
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

    const tab = req.query.tab === 'following' ? 'following' : 'for_you';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 10));
    const skip = (page - 1) * limit;

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const excludeAuthors = new Set<string>([...safety.blockedIds, ...safety.mutedIds]);
    const hiddenPostObjectIds = toObjectIds(safety.hiddenPostIds);

    let query: Record<string, any>;
    if (tab === 'following') {
      const visibleFollowing = toObjectIds(
        Array.from(safety.followingIds).filter((id) => !excludeAuthors.has(id))
      );
      if (visibleFollowing.length === 0) {
        res.status(200).json({
          success: true,
          data: { posts: [], page, hasMore: false, nextPage: null },
        });
        return;
      }
      query = {
        isHiddenByModerator: false,
        authorId: { $in: visibleFollowing },
        visibility: { $in: ['everyone', 'followers'] },
        ...(hiddenPostObjectIds.length > 0 ? { _id: { $nin: hiddenPostObjectIds } } : {}),
      };
    } else {
      query = {
        ...getVisibleAuthorFilter(viewerId, safety.followingIds, excludeAuthors),
        ...(hiddenPostObjectIds.length > 0 ? { _id: { $nin: hiddenPostObjectIds } } : {}),
      };
    }

    const rawPosts = await Post.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit + 1)
      .lean();

    const hasMore = rawPosts.length > limit;
    const sliced = hasMore ? rawPosts.slice(0, limit) : rawPosts;
    const posts = await serializePostsForViewer(sliced, viewerId, safety.followingIds);

    res.status(200).json({
      success: true,
      data: {
        posts,
        page,
        hasMore,
        nextPage: hasMore ? page + 1 : null,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/trending?limit=5
 */
export const getTrending = async (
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

    const limit = Math.min(15, Math.max(1, Number(req.query.limit) || 5));
    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const excludeAuthors = new Set<string>([...safety.blockedIds, ...safety.mutedIds]);
    const hiddenPostObjectIds = toObjectIds(safety.hiddenPostIds);

    const recentWindow = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const query = {
      ...getVisibleAuthorFilter(viewerId, safety.followingIds, excludeAuthors),
      createdAt: { $gte: recentWindow },
      ...(hiddenPostObjectIds.length > 0 ? { _id: { $nin: hiddenPostObjectIds } } : {}),
    };

    const rawPosts = await Post.find(query)
      .sort({ likeCount: -1, commentCount: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    const posts = await serializePostsForViewer(rawPosts, viewerId, safety.followingIds);

    res.status(200).json({
      success: true,
      data: posts,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/posts
 */
export const createPost = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const validated = createPostSchema.parse(req.body);
    if (normalizeObjectionableGuard(validated.text, res)) return;

    const viewerId = req.user._id as mongoose.Types.ObjectId;

    // Verify attached workout session belongs to this author (prevents forged cards)
    let attachedSessionId: mongoose.Types.ObjectId | undefined;
    let workoutSummary:
      | {
          workoutSlug: string;
          workoutTitle: string;
          durationMinutes: number;
          caloriesBurned: number;
        }
      | undefined;

    if (validated.attachedSessionId) {
      if (!mongoose.Types.ObjectId.isValid(validated.attachedSessionId)) {
        res.status(400).json({ success: false, message: 'Invalid workout session reference.' });
        return;
      }
      const session = await WorkoutSession.findOne({
        _id: validated.attachedSessionId,
        userId: viewerId,
      }).lean();

      if (!session) {
        res.status(403).json({
          success: false,
          message: 'You can only attach workout summaries from your own completed sessions.',
        });
        return;
      }

      attachedSessionId = session._id as mongoose.Types.ObjectId;
      workoutSummary = {
        workoutSlug: session.workoutSlug,
        workoutTitle: session.workoutTitle,
        durationMinutes: Math.max(1, Math.round(session.durationSeconds / 60)),
        caloriesBurned: session.caloriesBurned || 0,
      };
    }

    // Verify badge attachment belongs to author
    let verifiedBadgeId: string | undefined;
    if (validated.badgeId) {
      const unlocked = req.user.unlockedBadges?.some((b) => b.badgeId === validated.badgeId);
      if (!unlocked) {
        res.status(400).json({
          success: false,
          message: 'You can only share badges you have unlocked.',
        });
        return;
      }
      verifiedBadgeId = validated.badgeId;
    }

    let photoUrl: string | undefined;
    if (validated.photo && validated.photo.trim().length > 0) {
      const saved = await saveBase64ImageFile(
        validated.photo,
        validated.photoMimeType,
        'community',
        viewerId.toString()
      );
      photoUrl = saved.url;
    }

    const hashtagsFromText = (validated.text.match(/#[A-Za-z0-9_]+/g) || []).slice(0, 6);
    const mergedTags = Array.from(
      new Set([...(validated.hashtags || []), ...hashtagsFromText].map((t) =>
        t.startsWith('#') ? t : `#${t}`
      ))
    ).slice(0, 6);

    const created = await Post.create({
      authorId: viewerId,
      text: validated.text,
      hashtags: mergedTags,
      photoUrl,
      attachedSessionId,
      workoutSummary,
      badgeId: verifiedBadgeId,
      visibility: validated.visibility,
      isOfficial: false,
    });

    const safety = await getSafetySetsForUser(viewerId);
    const [serialized] = await serializePostsForViewer([created.toObject()], viewerId, safety.followingIds);

    res.status(201).json({
      success: true,
      message: 'Post shared with community!',
      data: serialized,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/posts/:postId
 */
export const getPostDetail = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const post = await Post.findById(postId).lean();

    if (!post || post.isHiddenByModerator) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }

    const authorIdStr = post.authorId.toString();
    if (safety.blockedIds.has(authorIdStr)) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }

    const isOwner = authorIdStr === viewerId.toString();
    if (post.visibility === 'only_me' && !isOwner) {
      res.status(403).json({ success: false, message: 'This post is private.' });
      return;
    }
    if (
      post.visibility === 'followers' &&
      !isOwner &&
      !safety.followingIds.has(authorIdStr)
    ) {
      res.status(403).json({
        success: false,
        message: 'Follow this member to view followers-only posts.',
      });
      return;
    }

    const [serializedPost] = await serializePostsForViewer([post], viewerId, safety.followingIds);

    const blockedObjectIds = toObjectIds(safety.blockedIds);
    const rawComments = await Comment.find({
      postId: post._id,
      isHiddenByModerator: false,
      ...(blockedObjectIds.length > 0 ? { authorId: { $nin: blockedObjectIds } } : {}),
    })
      .sort({ createdAt: 1 })
      .lean();

    const commentAuthorIds = toObjectIds(rawComments.map((c) => c.authorId.toString()));
    const commentIds = rawComments.map((c) => c._id);

    const [commentAuthors, commentLikes] = await Promise.all([
      User.find({ _id: { $in: commentAuthorIds } })
        .select('name username avatarUrl level')
        .lean(),
      Like.find({ userId: viewerId, targetType: 'comment', targetId: { $in: commentIds } })
        .select('targetId')
        .lean(),
    ]);

    const authorMap = new Map(commentAuthors.map((a) => [a._id.toString(), a]));
    const likedCommentSet = new Set(commentLikes.map((l) => l.targetId.toString()));

    const comments = rawComments.map((c) => {
      const a = authorMap.get(c.authorId.toString());
      return {
        id: c._id.toString(),
        postId: c.postId.toString(),
        parentCommentId: c.parentCommentId ? c.parentCommentId.toString() : undefined,
        author: {
          id: c.authorId.toString(),
          name: a?.name || 'PulseFit Member',
          username: a?.username || 'member',
          avatarUrl: a?.avatarUrl,
          level: a?.level || 1,
        },
        text: c.text,
        likeCount: c.likeCount || 0,
        likedByMe: likedCommentSet.has(c._id.toString()),
        isOwnComment: c.authorId.toString() === viewerId.toString(),
        timeAgo: formatRelativeTime(new Date(c.createdAt)),
        createdAt: c.createdAt,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        post: serializedPost,
        comments,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/community/posts/:postId
 */
export const updatePost = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    const validated = updatePostSchema.parse(req.body);
    if (validated.text && normalizeObjectionableGuard(validated.text, res)) return;

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    if (post.authorId.toString() !== viewerId.toString()) {
      res.status(403).json({ success: false, message: 'You can only edit your own posts.' });
      return;
    }

    if (validated.text !== undefined) {
      post.text = validated.text;
      post.hashtags = Array.from(new Set(validated.text.match(/#[A-Za-z0-9_]+/g) || [])).slice(
        0,
        6
      );
    }
    if (validated.visibility !== undefined) {
      post.visibility = validated.visibility;
    }
    await post.save();

    const safety = await getSafetySetsForUser(viewerId);
    const [serialized] = await serializePostsForViewer([post.toObject()], viewerId, safety.followingIds);

    res.status(200).json({ success: true, data: serialized });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/community/posts/:postId
 */
export const deletePost = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    const post = await Post.findById(postId);
    if (!post) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }
    if (post.authorId.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      res.status(403).json({ success: false, message: 'You can only delete your own posts.' });
      return;
    }

    await removeLocalStaticFile(post.photoUrl, 'community');
    const comments = await Comment.find({ postId: post._id }).select('_id').lean();
    const commentIds = comments.map((c) => c._id);

    await Promise.all([
      Post.findByIdAndDelete(post._id),
      Comment.deleteMany({ postId: post._id }),
      Like.deleteMany({ targetType: 'post', targetId: post._id }),
      ...(commentIds.length > 0
        ? [Like.deleteMany({ targetType: 'comment', targetId: { $in: commentIds } })]
        : []),
      HiddenPost.deleteMany({ postId: post._id }),
    ]);

    res.status(200).json({ success: true, message: 'Post deleted.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/posts/:postId/like
 * Atomic idempotent like toggle supporting optional desiredState ('like' | 'unlike')
 */
export const togglePostLike = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const post = await Post.findById(postId);

    if (!post || post.isHiddenByModerator || safety.blockedIds.has(post.authorId.toString())) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }

    const desiredState = req.body?.desiredState as 'like' | 'unlike' | undefined;
    let liked = false;
    let delta = 0;

    if (desiredState === 'unlike' || !desiredState) {
      const deleted = await Like.findOneAndDelete({
        userId: viewerId,
        targetType: 'post',
        targetId: post._id,
      });
      if (deleted) {
        liked = false;
        delta = -1;
      } else if (desiredState === 'unlike') {
        liked = false;
        delta = 0;
      } else {
        // Attempt atomic insert; duplicate key 11000 prevents double increment under rapid retries
        try {
          await Like.create({ userId: viewerId, targetType: 'post', targetId: post._id });
          liked = true;
          delta = 1;
        } catch (err: any) {
          if (err?.code === 11000) {
            liked = true;
            delta = 0;
          } else {
            throw err;
          }
        }
      }
    } else if (desiredState === 'like') {
      try {
        await Like.create({ userId: viewerId, targetType: 'post', targetId: post._id });
        liked = true;
        delta = 1;
      } catch (err: any) {
        if (err?.code === 11000) {
          liked = true;
          delta = 0;
        } else {
          throw err;
        }
      }
    }

    if (delta !== 0) {
      post.likeCount = Math.max(0, (post.likeCount || 0) + delta);
      await post.save();
    }

    if (delta > 0) {
      await createGroupedSocialNotification({
        recipientId: post.authorId,
        actorId: viewerId,
        actorName: req.user.username ? `@${req.user.username}` : req.user.name || 'A member',
        type: 'social_like',
        groupKey: `like:post:${post._id.toString()}`,
        message: post.text.slice(0, 80),
        postId: post._id.toString(),
        actionKind: 'like',
      });
    }

    res.status(200).json({
      success: true,
      data: {
        postId: post._id.toString(),
        liked,
        likeCount: post.likeCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/posts/:postId/comments
 */
export const addComment = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    const validated = createCommentSchema.parse(req.body);
    if (normalizeObjectionableGuard(validated.text, res)) return;

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const post = await Post.findById(postId);

    if (!post || post.isHiddenByModerator || safety.blockedIds.has(post.authorId.toString())) {
      res.status(404).json({ success: false, message: 'Post not found.' });
      return;
    }

    let parentCommentId: mongoose.Types.ObjectId | undefined;
    if (validated.parentCommentId) {
      if (!mongoose.Types.ObjectId.isValid(validated.parentCommentId)) {
        res.status(400).json({ success: false, message: 'Invalid parent comment ID.' });
        return;
      }
      const parent = await Comment.findOne({ _id: validated.parentCommentId, postId: post._id });
      if (!parent) {
        res.status(404).json({ success: false, message: 'Parent comment not found.' });
        return;
      }
      parentCommentId = parent._id as mongoose.Types.ObjectId;
    }

    const comment = await Comment.create({
      postId: post._id,
      authorId: viewerId,
      parentCommentId,
      text: validated.text,
    });

    post.commentCount = (post.commentCount || 0) + 1;
    await post.save();

    await createGroupedSocialNotification({
      recipientId: post.authorId,
      actorId: viewerId,
      actorName: req.user.username ? `@${req.user.username}` : req.user.name || 'A member',
      type: 'social_like',
      groupKey: `comment:post:${post._id.toString()}`,
      message: validated.text.slice(0, 80),
      postId: post._id.toString(),
      actionKind: 'comment',
    });

    res.status(201).json({
      success: true,
      data: {
        id: comment._id.toString(),
        postId: post._id.toString(),
        parentCommentId: parentCommentId ? parentCommentId.toString() : undefined,
        author: {
          id: viewerId.toString(),
          name: req.user.name || 'PulseFit Member',
          username: req.user.username || 'member',
          avatarUrl: req.user.avatarUrl,
          level: req.user.level || 1,
        },
        text: comment.text,
        likeCount: 0,
        likedByMe: false,
        isOwnComment: true,
        timeAgo: 'Just now',
        createdAt: comment.createdAt,
        postCommentCount: post.commentCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/community/comments/:commentId
 */
export const deleteComment = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const commentId = paramStr(req.params.commentId);
    if (!mongoose.Types.ObjectId.isValid(commentId)) {
      res.status(400).json({ success: false, message: 'Invalid comment ID.' });
      return;
    }

    const comment = await Comment.findById(commentId);
    if (!comment) {
      res.status(404).json({ success: false, message: 'Comment not found.' });
      return;
    }
    if (comment.authorId.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      res.status(403).json({ success: false, message: 'You can only delete your own comments.' });
      return;
    }

    await Comment.findByIdAndDelete(comment._id);
    await Like.deleteMany({ targetType: 'comment', targetId: comment._id });
    const count = await Comment.countDocuments({
      postId: comment.postId,
      isHiddenByModerator: false,
    });
    await Post.findByIdAndUpdate(comment.postId, { commentCount: count });

    res.status(200).json({
      success: true,
      message: 'Comment deleted.',
      data: { commentCount: count },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/comments/:commentId/like
 */
export const toggleCommentLike = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const commentId = paramStr(req.params.commentId);
    if (!mongoose.Types.ObjectId.isValid(commentId)) {
      res.status(400).json({ success: false, message: 'Invalid comment ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const comment = await Comment.findById(commentId);
    if (!comment || comment.isHiddenByModerator) {
      res.status(404).json({ success: false, message: 'Comment not found.' });
      return;
    }

    const deleted = await Like.findOneAndDelete({
      userId: viewerId,
      targetType: 'comment',
      targetId: comment._id,
    });

    let liked = false;
    let delta = 0;
    if (deleted) {
      liked = false;
      delta = -1;
    } else {
      try {
        await Like.create({ userId: viewerId, targetType: 'comment', targetId: comment._id });
        liked = true;
        delta = 1;
      } catch (err: any) {
        if (err?.code === 11000) {
          liked = true;
          delta = 0;
        } else {
          throw err;
        }
      }
    }

    if (delta !== 0) {
      comment.likeCount = Math.max(0, (comment.likeCount || 0) + delta);
      await comment.save();
    }

    res.status(200).json({
      success: true,
      data: {
        commentId: comment._id.toString(),
        liked,
        likeCount: comment.likeCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/posts/:postId/hide
 */
export const hidePost = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const postId = paramStr(req.params.postId);
    if (!mongoose.Types.ObjectId.isValid(postId)) {
      res.status(400).json({ success: false, message: 'Invalid post ID.' });
      return;
    }

    await HiddenPost.updateOne(
      { userId: req.user._id, postId },
      { $setOnInsert: { userId: req.user._id, postId } },
      { upsert: true }
    );

    res.status(200).json({ success: true, message: 'Post hidden from your feed.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST & DELETE /api/community/users/:targetUserId/mute
 */
export const muteUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }
    if (targetUserId === req.user._id.toString()) {
      res.status(400).json({ success: false, message: 'You cannot mute yourself.' });
      return;
    }

    await Mute.updateOne(
      { muterId: req.user._id, mutedId: targetUserId },
      { $setOnInsert: { muterId: req.user._id, mutedId: targetUserId } },
      { upsert: true }
    );

    res.status(200).json({ success: true, message: 'User muted from your feed.' });
  } catch (error) {
    next(error);
  }
};

export const unmuteUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    const targetUserId = paramStr(req.params.targetUserId);
    await Mute.deleteOne({ muterId: req.user._id, mutedId: targetUserId });
    res.status(200).json({ success: true, message: 'User unmuted.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST & DELETE /api/community/users/:targetUserId/block
 */
export const blockUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }
    if (targetUserId === req.user._id.toString()) {
      res.status(400).json({ success: false, message: 'You cannot block yourself.' });
      return;
    }

    await Block.updateOne(
      { blockerId: req.user._id, blockedId: targetUserId },
      { $setOnInsert: { blockerId: req.user._id, blockedId: targetUserId } },
      { upsert: true }
    );

    // Sever follows in both directions when a block occurs
    await Follow.deleteMany({
      $or: [
        { followerId: req.user._id, followingId: targetUserId },
        { followerId: targetUserId, followingId: req.user._id },
      ],
    });

    res.status(200).json({
      success: true,
      message: 'User blocked. You will no longer see each other in PulseFit Community.',
    });
  } catch (error) {
    next(error);
  }
};

export const unblockUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    const targetUserId = paramStr(req.params.targetUserId);
    await Block.deleteOne({ blockerId: req.user._id, blockedId: targetUserId });
    res.status(200).json({ success: true, message: 'User unblocked.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/reports
 */
export const createReport = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const validated = createReportSchema.parse(req.body);
    if (!mongoose.Types.ObjectId.isValid(validated.targetId)) {
      res.status(400).json({ success: false, message: 'Invalid targetId.' });
      return;
    }

    const report = await Report.create({
      reporterId: req.user._id,
      targetType: validated.targetType,
      targetId: validated.targetId,
      reason: validated.reason,
      details: validated.details,
      status: 'pending',
    });

    // If user reported a post, also hide it immediately for that reporter
    if (validated.targetType === 'post') {
      await HiddenPost.updateOne(
        { userId: req.user._id, postId: validated.targetId },
        { $setOnInsert: { userId: req.user._id, postId: validated.targetId } },
        { upsert: true }
      );
    }

    res.status(201).json({
      success: true,
      message:
        'Thank you for reporting. Our moderation team reviews community reports within 24 hours.',
      data: { id: report._id.toString(), status: report.status },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/moderation/reports (admin only)
 */
export const listReports = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    if (req.user.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Moderator access required.' });
      return;
    }

    const allowedStatuses = new Set(['open', 'reviewed', 'dismissed', 'removed']);
    const rawStatus = req.query.status;
    if (rawStatus !== undefined && (typeof rawStatus !== 'string' || !allowedStatuses.has(rawStatus))) {
      res.status(400).json({ success: false, message: 'Invalid report status filter' });
      return;
    }
    const statusFilter = rawStatus ? { status: rawStatus } : {};
    const reports = await Report.find(statusFilter).sort({ createdAt: -1 }).limit(100).lean();
    res.status(200).json({ success: true, data: reports });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/moderation/reports/:reportId/action (admin only)
 */
export const takeModerationAction = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }
    if (req.user.role !== 'admin') {
      res.status(403).json({ success: false, message: 'Moderator access required.' });
      return;
    }

    const reportId = paramStr(req.params.reportId);
    if (!mongoose.Types.ObjectId.isValid(reportId)) {
      res.status(400).json({ success: false, message: 'Invalid reportId.' });
      return;
    }

    const validated = moderationActionSchema.parse(req.body);
    const report = await Report.findById(reportId);
    if (!report) {
      res.status(404).json({ success: false, message: 'Report not found.' });
      return;
    }

    if (validated.action === 'remove') {
      if (report.targetType === 'post') {
        await Post.findByIdAndUpdate(report.targetId, { isHiddenByModerator: true });
      } else if (report.targetType === 'comment') {
        const c = await Comment.findByIdAndUpdate(report.targetId, { isHiddenByModerator: true });
        if (c) {
          const count = await Comment.countDocuments({
            postId: c.postId,
            isHiddenByModerator: false,
          });
          await Post.findByIdAndUpdate(c.postId, { commentCount: count });
        }
      }
      report.status = 'removed';
    } else if (validated.action === 'dismiss') {
      report.status = 'dismissed';
    } else {
      report.status = 'reviewed';
    }

    report.actionTakenBy = req.user._id as mongoose.Types.ObjectId;
    report.actionNotes = validated.notes;
    await report.save();

    res.status(200).json({ success: true, data: report });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/users/search?q=...
 */
export const searchUsers = async (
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

    const q = String(req.query.q || '').trim().replace(/^@/, '');
    if (!q) {
      res.status(200).json({ success: true, data: [] });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const excludedIds = toObjectIds([...safety.blockedIds, viewerId.toString()]);
    const safeRegex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

    const matches = await User.find({
      _id: { $nin: excludedIds },
      isEmailVerified: true,
      $or: [{ name: safeRegex }, { username: safeRegex }],
    })
      .select('name username avatarUrl bio level')
      .limit(20)
      .lean();

    res.status(200).json({
      success: true,
      data: matches.map((u) => ({
        id: u._id.toString(),
        name: u.name || 'PulseFit Member',
        username: u.username || 'member',
        avatarUrl: u.avatarUrl,
        bio: u.bio,
        level: u.level || 1,
        isFollowing: safety.followingIds.has(u._id.toString()),
      })),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/users/suggestions
 */
export const getSuggestedUsers = async (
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
    const excludedIds = toObjectIds([...safety.blockedIds, viewerId.toString()]);

    const candidates = await User.find({
      _id: { $nin: excludedIds },
      isEmailVerified: true,
    })
      .select('name username avatarUrl bio level points email')
      .sort({ points: -1, createdAt: -1 })
      .limit(15)
      .lean();

    const myFollowingObjectIds = toObjectIds(safety.followingIds);
    const candidateIds = candidates.map((c) => c._id);

    // Compute mutual follower overlap cleanly
    const mutualLinks =
      myFollowingObjectIds.length > 0 && candidateIds.length > 0
        ? await Follow.find({
            followerId: { $in: myFollowingObjectIds },
            followingId: { $in: candidateIds },
          })
            .select('followingId')
            .lean()
        : [];

    const mutualCountMap = new Map<string, number>();
    for (const link of mutualLinks) {
      const k = link.followingId.toString();
      mutualCountMap.set(k, (mutualCountMap.get(k) || 0) + 1);
    }

    res.status(200).json({
      success: true,
      data: candidates.map((u) => ({
        id: u._id.toString(),
        name: u.name || 'PulseFit Member',
        username: u.username || 'member',
        avatarUrl: u.avatarUrl,
        bio: u.bio,
        level: u.level || 1,
        mutualCount: mutualCountMap.get(u._id.toString()) || 0,
        isOfficial: Boolean(u.email?.endsWith('.coach@pulsefit.internal')),
        isFollowing: safety.followingIds.has(u._id.toString()),
      })),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/community/users/match-contacts
 * Compares SHA-256 hashed contact emails without receiving or storing raw address books
 */
export const matchContacts = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const { hashedContacts } = matchContactsSchema.parse(req.body);
    if (hashedContacts.length === 0) {
      res.status(200).json({ success: true, data: [] });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    const excludedIds = toObjectIds([...safety.blockedIds, viewerId.toString()]);
    const targetHashSet = new Set(hashedContacts.map((h) => h.toLowerCase()));

    const candidateUsers = await User.find({
      _id: { $nin: excludedIds },
      isEmailVerified: true,
    })
      .select('email name username avatarUrl bio level')
      .lean();

    const matched = candidateUsers
      .filter((u) => {
        if (!u.email) return false;
        const digest = crypto
          .createHash('sha256')
          .update(u.email.trim().toLowerCase())
          .digest('hex');
        return targetHashSet.has(digest);
      })
      .map((u) => ({
        id: u._id.toString(),
        name: u.name || 'PulseFit Member',
        username: u.username || 'member',
        avatarUrl: u.avatarUrl,
        bio: u.bio,
        level: u.level || 1,
        isFollowing: safety.followingIds.has(u._id.toString()),
      }));

    res.status(200).json({ success: true, data: matched });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/users/:targetUserId
 */
export const getUserPublicProfile = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);

    if (safety.blockedIds.has(targetUserId)) {
      res.status(404).json({ success: false, message: 'Profile not found.' });
      return;
    }

    const target = await User.findById(targetUserId)
      .select('name username avatarUrl bio level stats email')
      .lean();
    if (!target) {
      res.status(404).json({ success: false, message: 'Profile not found.' });
      return;
    }

    const isFollowing = safety.followingIds.has(targetUserId);
    const isSelf = targetUserId === viewerId.toString();

    const allowedVisibility = isSelf
      ? ['everyone', 'followers', 'only_me']
      : isFollowing
        ? ['everyone', 'followers']
        : ['everyone'];

    const [followersCount, followingCount, rawPosts] = await Promise.all([
      Follow.countDocuments({ followingId: target._id }),
      Follow.countDocuments({ followerId: target._id }),
      Post.find({
        authorId: target._id,
        isHiddenByModerator: false,
        visibility: { $in: allowedVisibility },
        ...(safety.hiddenPostIds.size > 0
          ? { _id: { $nin: toObjectIds(safety.hiddenPostIds) } }
          : {}),
      })
        .sort({ createdAt: -1 })
        .limit(15)
        .lean(),
    ]);

    const posts = await serializePostsForViewer(rawPosts, viewerId, safety.followingIds);

    res.status(200).json({
      success: true,
      data: {
        profile: {
          id: target._id.toString(),
          name: target.name || 'PulseFit Member',
          username: target.username || 'member',
          avatarUrl: target.avatarUrl,
          bio: target.bio || '',
          level: target.level || 1,
          workoutsCount: target.stats?.totalWorkouts || 0,
          followersCount,
          followingCount,
          isFollowing,
          isMuted: safety.mutedIds.has(targetUserId),
          isSelf,
          isOfficial: Boolean(target.email?.endsWith('.coach@pulsefit.internal')),
        },
        posts,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST & DELETE /api/community/users/:targetUserId/follow
 */
export const followUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    if (targetUserId === viewerId.toString()) {
      res.status(400).json({ success: false, message: 'You cannot follow yourself.' });
      return;
    }

    const safety = await getSafetySetsForUser(viewerId);
    if (safety.blockedIds.has(targetUserId)) {
      res.status(403).json({ success: false, message: 'Unable to follow this user.' });
      return;
    }

    const target = await User.findById(targetUserId).select('_id').lean();
    if (!target) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }

    const existing = await Follow.findOne({ followerId: viewerId, followingId: target._id });
    if (!existing) {
      try {
        await Follow.create({ followerId: viewerId, followingId: target._id });
        await createGroupedSocialNotification({
          recipientId: target._id as mongoose.Types.ObjectId,
          actorId: viewerId,
          actorName: req.user.username ? `@${req.user.username}` : req.user.name || 'A member',
          type: 'social_like',
          groupKey: `follow:${target._id.toString()}:${viewerId.toString()}`,
          message: 'Check out their profile in Community.',
          actionKind: 'follow',
        });
      } catch (err: any) {
        if (err?.code !== 11000) throw err;
      }
    }

    const followersCount = await Follow.countDocuments({ followingId: target._id });
    res.status(200).json({
      success: true,
      data: { isFollowing: true, followersCount },
    });
  } catch (error) {
    next(error);
  }
};

export const unfollowUser = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }

    await Follow.deleteOne({ followerId: req.user._id, followingId: targetUserId });
    const followersCount = await Follow.countDocuments({ followingId: targetUserId });

    res.status(200).json({
      success: true,
      data: { isFollowing: false, followersCount },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/community/users/:targetUserId/followers & /following
 */
const listFollowConnections = async (
  mode: 'followers' | 'following',
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: 'Authentication required' });
      return;
    }

    const targetUserId = paramStr(req.params.targetUserId);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      res.status(400).json({ success: false, message: 'Invalid user ID.' });
      return;
    }

    const viewerId = req.user._id as mongoose.Types.ObjectId;
    const safety = await getSafetySetsForUser(viewerId);
    if (safety.blockedIds.has(targetUserId)) {
      res.status(404).json({ success: false, message: 'User not found.' });
      return;
    }

    const edges =
      mode === 'followers'
        ? await Follow.find({ followingId: targetUserId }).select('followerId').lean()
        : await Follow.find({ followerId: targetUserId }).select('followingId').lean();

    const userIds = edges
      .map((e: any) => (mode === 'followers' ? e.followerId : e.followingId).toString())
      .filter((id) => !safety.blockedIds.has(id));

    const users = await User.find({ _id: { $in: toObjectIds(userIds) } })
      .select('name username avatarUrl level')
      .lean();

    res.status(200).json({
      success: true,
      data: users.map((u) => ({
        id: u._id.toString(),
        name: u.name || 'PulseFit Member',
        username: u.username || 'member',
        avatarUrl: u.avatarUrl,
        level: u.level || 1,
        isFollowing: safety.followingIds.has(u._id.toString()),
      })),
    });
  } catch (error) {
    next(error);
  }
};

export const getFollowersList = (req: AuthenticatedRequest, res: Response, next: NextFunction) =>
  listFollowConnections('followers', req, res, next);

export const getFollowingList = (req: AuthenticatedRequest, res: Response, next: NextFunction) =>
  listFollowConnections('following', req, res, next);
