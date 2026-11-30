import { Router } from 'express';
import {
  getMe,
  updateOnboarding,
  updateProfile,
  uploadAvatar,
  checkUsername,
  updateDevices,
  updateNotificationSettings,
  updatePreferences,
  savePushToken,
  startTrial,
  changeSubscriptionPlan,
  cancelSubscription,
  restorePurchases,
  syncRevenueCatSubscription,
  exportUserData,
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

// Notification settings & quiet hours (Phase 2 & 3)
router.put('/notification-settings', authenticateToken, updateNotificationSettings);

// App language & appearance preferences
router.put('/preferences', authenticateToken, updatePreferences);

// Push token registration (Phase 2)
router.post('/push-token', authenticateToken, savePushToken);

// Subscription & billing entitlement (Phase 3)
router.post('/subscription/start-trial', authenticateToken, startTrial);
router.post('/subscription/change-plan', authenticateToken, changeSubscriptionPlan);
router.post('/subscription/cancel', authenticateToken, cancelSubscription);
router.post('/subscription/restore', authenticateToken, restorePurchases);
router.post('/subscription/revenuecat-sync', authenticateToken, syncRevenueCatSubscription);

// Personal data export (Phase 3)
router.get('/export', authenticateToken, exportUserData);

export default router;

