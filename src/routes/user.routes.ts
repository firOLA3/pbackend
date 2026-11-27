import { Router } from 'express';
import {
  getMe,
  updateOnboarding,
  updateProfile,
  uploadAvatar,
  checkUsername,
  updateDevices,
  updateNotificationSettings,
  savePushToken,
} from '../controllers/user.controller.js';
import { authenticateToken } from '../middleware/auth.middleware.js';

const router = Router();

// Current user profile
router.get('/me', authenticateToken, getMe);

// Onboarding progress
router.put('/onboarding', authenticateToken, updateOnboarding);

// Profile management
router.put('/profile', authenticateToken, updateProfile);
router.post('/avatar', authenticateToken, uploadAvatar);

// Username availability check
router.get('/check-username', checkUsername);

// Connected devices preferences (Phase 2)
router.put('/devices', authenticateToken, updateDevices);

// Notification settings & quiet hours (Phase 2)
router.put('/notification-settings', authenticateToken, updateNotificationSettings);

// Push token registration (Phase 2)
router.post('/push-token', authenticateToken, savePushToken);

export default router;

