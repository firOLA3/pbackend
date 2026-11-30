import http from 'http';
import { connectDB } from '../config/db.js';
import { createApp } from '../app.js';
import { User } from '../models/user.model.js';
import { SupportTicket } from '../models/support-ticket.model.js';
import { Notification } from '../models/notification.model.js';

const runPhase3IntegrationTest = async () => {
  console.log('🧪 Starting Phase 3: Subscription, Support, Data Export & Cascade Integration Tests...');
  await connectDB();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(5003, () => resolve()));
  const baseUrl = 'http://localhost:5003/api';

  const testEmail = `test_phase3_${Date.now()}@pulsefit.test`;
  const testPassword = 'Password123!';
  let accessToken = '';
  let userId = '';

  try {
    // 1. Setup test user
    console.log('\n1️⃣ Creating and verifying test user...');
    const signupRes = await fetch(`${baseUrl}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password: testPassword, name: 'Phase3 Tester' }),
    });
    const signupData = (await signupRes.json()) as any;
    if (!signupData.success) throw new Error(`Signup failed: ${JSON.stringify(signupData)}`);

    const userDoc = await User.findOne({ email: testEmail });
    if (!userDoc) throw new Error('Test user not found');
    userDoc.isEmailVerified = true;
    await userDoc.save();
    userId = userDoc._id.toString();

    const signinRes = await fetch(`${baseUrl}/auth/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    const signinData = (await signinRes.json()) as any;
    accessToken = signinData.tokens.accessToken;
    if (signinData.user?.subscription?.tier !== 'free') {
      throw new Error(`Expected initial tier 'free', got: ${JSON.stringify(signinData.user?.subscription)}`);
    }
    console.log('   ✅ Verified initial subscription tier is "free".');

    // 2. Start 7-day trial -> switch plan -> restore -> cancel
    console.log('\n2️⃣ Testing Subscription Trial, Plan Switch, Restore & Cancel...');
    const trialRes = await fetch(`${baseUrl}/users/subscription/start-trial`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ plan: 'yearly', provider: 'sandbox' }),
    });
    const trialData = (await trialRes.json()) as any;
    if (
      !trialRes.ok ||
      trialData.data?.subscription?.tier !== 'premium' ||
      trialData.data?.subscription?.status !== 'trialing' ||
      trialData.data?.subscription?.plan !== 'yearly'
    ) {
      throw new Error(`Start trial failed: ${JSON.stringify(trialData)}`);
    }

    const changeRes = await fetch(`${baseUrl}/users/subscription/change-plan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ plan: 'monthly' }),
    });
    const changeData = (await changeRes.json()) as any;
    if (!changeRes.ok || changeData.data?.subscription?.plan !== 'monthly') {
      throw new Error(`Change plan failed: ${JSON.stringify(changeData)}`);
    }

    const restoreRes = await fetch(`${baseUrl}/users/subscription/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ provider: 'google' }),
    });
    const restoreData = (await restoreRes.json()) as any;
    if (!restoreRes.ok || !restoreData.restored || restoreData.data?.subscription?.tier !== 'premium') {
      throw new Error(`Restore purchases failed: ${JSON.stringify(restoreData)}`);
    }

    const cancelRes = await fetch(`${baseUrl}/users/subscription/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    const cancelData = (await cancelRes.json()) as any;
    if (!cancelRes.ok || cancelData.data?.subscription?.status !== 'canceled') {
      throw new Error(`Cancel subscription failed: ${JSON.stringify(cancelData)}`);
    }

    const rcSyncRes = await fetch(`${baseUrl}/users/subscription/revenuecat-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        productIdentifier: 'pulsefit_yearly_5999',
        entitlementId: 'premium',
        plan: 'yearly',
        store: 'PLAY_STORE',
        isActive: true,
        willRenew: true,
        periodType: 'NORMAL',
      }),
    });
    const rcSyncData = (await rcSyncRes.json()) as any;
    if (
      !rcSyncRes.ok ||
      rcSyncData.data?.subscription?.tier !== 'premium' ||
      rcSyncData.data?.subscription?.status !== 'active' ||
      rcSyncData.data?.subscription?.provider !== 'google'
    ) {
      throw new Error(`RevenueCat sync failed: ${JSON.stringify(rcSyncData)}`);
    }

    const rcWebhookRes = await fetch(`${baseUrl}/webhooks/revenuecat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: {
          type: 'EXPIRATION',
          app_user_id: userId,
          product_id: 'pulsefit_yearly_5999',
          entitlement_ids: ['premium'],
          store: 'PLAY_STORE',
        },
      }),
    });
    const rcWebhookData = (await rcWebhookRes.json()) as any;
    if (!rcWebhookRes.ok || rcWebhookData.received !== 'EXPIRATION') {
      throw new Error(`RevenueCat webhook failed: ${JSON.stringify(rcWebhookData)}`);
    }

    const afterExpUser = await User.findById(userId);
    if (afterExpUser?.subscription?.tier !== 'free' || afterExpUser?.subscription?.status !== 'expired') {
      throw new Error(`Expected expired subscription after webhook, got: ${JSON.stringify(afterExpUser?.subscription)}`);
    }
    console.log('   ✅ Trial, plan switch, restore, cancellation, RevenueCat sync & webhook verified.');

    // 2.5 Preferences (Language, Appearance) & Extended Notification Settings + Quiet Hours
    console.log('\n2️⃣.5 Testing Language, Appearance & Notification Quiet Hours...');
    const prefRes = await fetch(`${baseUrl}/users/preferences`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ language: 'es', appearance: 'dark' }),
    });
    const prefData = (await prefRes.json()) as any;
    if (
      !prefRes.ok ||
      prefData.data?.preferences?.language !== 'es' ||
      prefData.data?.preferences?.appearance !== 'dark'
    ) {
      throw new Error(`Preferences update failed: ${JSON.stringify(prefData)}`);
    }

    const badNotifRes = await fetch(`${baseUrl}/users/notification-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ quietHoursStart: 'not-a-time' }),
    });
    if (badNotifRes.status !== 400) {
      throw new Error(`Expected 400 for invalid quietHoursStart, got ${badNotifRes.status}`);
    }

    const notifRes = await fetch(`${baseUrl}/users/notification-settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        likesComments: false,
        weeklySummary: false,
        tipsNews: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
      }),
    });
    const notifData = (await notifRes.json()) as any;
    if (
      !notifRes.ok ||
      notifData.data?.likesComments !== false ||
      notifData.data?.tipsNews !== true ||
      notifData.data?.quietHoursStart !== '23:00' ||
      notifData.data?.quietHoursEnd !== '07:00'
    ) {
      throw new Error(`Notification settings update failed: ${JSON.stringify(notifData)}`);
    }
    console.log('   ✅ Preferences & extended notification quiet hours verified.');

    // 3. Contact Support with optional screenshot upload
    console.log('\n3️⃣ Testing Contact Support (POST /api/support/contact) with screenshot...');
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const supportRes = await fetch(`${baseUrl}/support/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        topic: 'Billing',
        email: testEmail,
        message: 'Testing screenshot attachment and support persistence.',
        screenshot: tinyPngBase64,
        screenshotMimeType: 'image/png',
      }),
    });
    const supportData = (await supportRes.json()) as any;
    const screenshotUrl: string | undefined = supportData?.data?.screenshotUrl;
    const isValidScreenshotUrl =
      Boolean(screenshotUrl?.startsWith('/static/support/')) ||
      Boolean(screenshotUrl?.startsWith('https://res.cloudinary.com/'));
    if (supportRes.status !== 201 || !isValidScreenshotUrl || !screenshotUrl) {
      throw new Error(`Contact support failed: ${JSON.stringify(supportData)}`);
    }

    const imgCheck = await fetch(
      screenshotUrl.startsWith('http') ? screenshotUrl : `http://localhost:5003${screenshotUrl}`
    );
    if (!imgCheck.ok) {
      throw new Error(`Uploaded support screenshot not reachable: ${imgCheck.status}`);
    }
    console.log('   ✅ Support ticket & static screenshot stored and reachable.');

    // 4. Send Feedback & List My Tickets
    console.log('\n4️⃣ Testing Feedback submission (POST /api/support/feedback)...');
    const feedbackRes = await fetch(`${baseUrl}/support/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        type: 'feedback',
        rating: 3,
        tags: ['Workouts', 'Design'],
        message: 'More mobility routines please!',
        includeDeviceInfo: true,
        deviceInfo: { platform: 'android', osVersion: '34', appVersion: '1.0.0 (100)' },
      }),
    });
    const feedbackData = (await feedbackRes.json()) as any;
    if (feedbackRes.status !== 201 || feedbackData.data?.rating !== 3) {
      throw new Error(`Submit feedback failed: ${JSON.stringify(feedbackData)}`);
    }

    const ticketsRes = await fetch(`${baseUrl}/support/my-tickets`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const ticketsData = (await ticketsRes.json()) as any;
    if (!ticketsRes.ok || !Array.isArray(ticketsData.data) || ticketsData.data.length < 2) {
      throw new Error(`Expected >= 2 tickets, got: ${JSON.stringify(ticketsData)}`);
    }
    console.log('   ✅ Feedback saved and ticket listing verified.');

    // 5. Data Export
    console.log('\n5️⃣ Testing Personal Data Export (GET /api/users/export)...');
    const exportRes = await fetch(`${baseUrl}/users/export`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const exportData = (await exportRes.json()) as any;
    const payload = exportData?.data;
    if (
      !exportRes.ok ||
      !payload?.exportedAt ||
      payload?.profile?.email !== testEmail ||
      !Array.isArray(payload?.notifications) ||
      payload.notifications.length < 1 ||
      !Array.isArray(payload?.supportTickets) ||
      payload.supportTickets.length < 2
    ) {
      throw new Error(`Invalid export payload: ${JSON.stringify(exportData)}`);
    }
    console.log('   ✅ Personal data export returned full user profile, notifications & tickets.');

    // 6. Delete Account Cascade Verification
    console.log('\n6️⃣ Testing Account Deletion Cascade Cleanup...');
    const deleteRes = await fetch(`${baseUrl}/auth/account`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ confirmText: 'DELETE' }),
    });
    const deleteData = (await deleteRes.json()) as any;
    if (!deleteRes.ok || !deleteData.success) {
      throw new Error(`Account deletion failed: ${JSON.stringify(deleteData)}`);
    }

    const remainingUser = await User.findById(userId);
    const remainingTickets = await SupportTicket.countDocuments({ userId });
    const remainingNotifications = await Notification.countDocuments({ userId });
    const imgAfterDelete = await fetch(
      screenshotUrl.startsWith('http') ? screenshotUrl : `http://localhost:5003${screenshotUrl}`
    );

    if (
      remainingUser ||
      remainingTickets !== 0 ||
      remainingNotifications !== 0 ||
      imgAfterDelete.status !== 404
    ) {
      throw new Error(
        `Cascade cleanup incomplete: user=${Boolean(remainingUser)}, tickets=${remainingTickets}, notifications=${remainingNotifications}, imgStatus=${imgAfterDelete.status}`
      );
    }
    console.log('   ✅ Account, notifications, support tickets & uploaded files cleanly cascaded.');
    console.log('\n🎉 All 6/6 Phase 3 integration checks passed!');
  } finally {
    await User.deleteMany({ email: testEmail });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

runPhase3IntegrationTest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  });
