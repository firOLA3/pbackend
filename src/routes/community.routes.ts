import { Router } from 'express';
import {
  getFeed,
  getTrending,
  createPost,
  getPostDetail,
  updatePost,
  deletePost,
  togglePostLike,
  addComment,
  deleteComment,
  toggleCommentLike,
  hidePost,
  muteUser,
  unmuteUser,
  blockUser,
  unblockUser,
  createReport,
  listReports,
  takeModerationAction,
  searchUsers,
  getSuggestedUsers,
  matchContacts,
  getUserPublicProfile,
  followUser,
  unfollowUser,
  getFollowersList,
  getFollowingList,
} from '../controllers/community.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';
import { communityActionLimiter } from '../middleware/rate-limit.middleware.js';

const router = Router();

// All community routes require authentication
router.use(authenticateToken);

// Feeds
router.get('/feed', getFeed);
router.get('/trending', getTrending);

// Posts CRUD & engagement
router.post('/posts', communityActionLimiter, createPost);
router.get('/posts/:postId', getPostDetail);
router.patch('/posts/:postId', updatePost);
router.delete('/posts/:postId', deletePost);
router.post('/posts/:postId/like', togglePostLike);
router.post('/posts/:postId/hide', hidePost);
router.post('/posts/:postId/comments', communityActionLimiter, addComment);

// Comments engagement
router.post('/comments/:commentId/like', toggleCommentLike);
router.delete('/comments/:commentId', deleteComment);

// Reports & moderation queue
router.post('/reports', communityActionLimiter, createReport);
router.get('/moderation/reports', listReports);
router.post('/moderation/reports/:reportId/action', takeModerationAction);

// Find friends & user discovery (must precede /users/:targetUserId)
router.get('/users/search', searchUsers);
router.get('/users/suggestions', getSuggestedUsers);
router.post('/users/match-contacts', matchContacts);

// Public user profiles, follows, mute & block
router.get('/users/:targetUserId', getUserPublicProfile);
router.post('/users/:targetUserId/follow', communityActionLimiter, followUser);
router.delete('/users/:targetUserId/follow', unfollowUser);
router.get('/users/:targetUserId/followers', getFollowersList);
router.get('/users/:targetUserId/following', getFollowingList);
router.post('/users/:targetUserId/mute', muteUser);
router.delete('/users/:targetUserId/mute', unmuteUser);
router.post('/users/:targetUserId/block', blockUser);
router.delete('/users/:targetUserId/block', unblockUser);

export default router;
