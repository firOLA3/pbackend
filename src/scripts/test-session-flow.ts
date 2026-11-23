import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { User } from '../models/user.model.js';
import { WorkoutSession } from '../models/session.model.js';
import { generateAccessToken } from '../utils/jwt.js';

const API_BASE = 'http://localhost:5000/api';

async function runSessionFlowTest() {
  console.log('=== STARTING WORKOUT SESSION END-TO-END FLOW TEST ===');

  try {
    await connectDB();
    console.log('Connected to Database');

    // 1. Get or create test user
    let user = await User.findOne({ email: 'session_test@pulsefit.app' });
    if (!user) {
      user = await User.create({
        email: 'session_test@pulsefit.app',
        name: 'Session Tester',
        username: 'sessiontester',
        isEmailVerified: true,
        stats: {
          totalWorkouts: 0,
          totalCalories: 0,
          totalMinutes: 0,
          streakDays: 0,
        },
      });
      console.log('Created test user:', user._id.toString());
    } else {
      // reset stats for deterministic test
      user.stats = {
        totalWorkouts: 0,
        totalCalories: 0,
        totalMinutes: 0,
        streakDays: 0,
      };
      await user.save();
    }

    const token = generateAccessToken({
      userId: user._id.toString(),
      email: user.email,
      role: 'user',
    });
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // Clean up previous test sessions for this user
    await WorkoutSession.deleteMany({ userId: user._id });

    // 2. Submit a completed workout session
    const testSessionId = `test_sess_${Date.now()}`;
    const payload = {
      clientSessionId: testSessionId,
      workoutSlug: 'full-body-burn',
      workoutTitle: 'Full Body Burn',
      durationSeconds: 1800, // 30 min
      caloriesBurned: 320,
      exercisesCompleted: 12,
      totalExercises: 12,
      feedback: 'just_right',
      status: 'completed',
    };

    console.log('1. Submitting new workout session...');
    const postRes = await fetch(`${API_BASE}/workouts/sessions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payload),
    });

    const postData: any = await postRes.json();
    console.log('Post Session Status:', postRes.status);
    console.log('Post Session Response:', postData.message, postData.stats);

    if (postRes.status !== 201 || !postData.success) {
      throw new Error(`Failed to save session: ${JSON.stringify(postData)}`);
    }

    // 3. Test Idempotency: Submit same clientSessionId again
    console.log('2. Testing Idempotency (resending same clientSessionId)...');
    const duplicateRes = await fetch(`${API_BASE}/workouts/sessions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payload),
    });

    const duplicateData: any = await duplicateRes.json();
    console.log('Duplicate Status:', duplicateRes.status, duplicateData.message);
    if (duplicateRes.status !== 200) {
      throw new Error(`Idempotency check failed: expected 200, got ${duplicateRes.status}`);
    }

    // 4. Test Fetching Sessions List
    console.log('3. Fetching user session history...');
    const getRes = await fetch(`${API_BASE}/workouts/sessions`, {
      method: 'GET',
      headers: authHeaders,
    });

    const getData: any = await getRes.json();
    console.log('Get Sessions Count:', getData.count);
    if (getData.count < 1) {
      throw new Error('Expected at least 1 session in history');
    }

    // 5. Verify User Stats Persistence
    const freshUser = await User.findById(user._id);
    console.log('Fresh User Stats in DB:', freshUser?.stats);
    if (
      freshUser?.stats.totalWorkouts !== 1 ||
      freshUser?.stats.totalCalories !== 320 ||
      freshUser?.stats.totalMinutes !== 30 ||
      freshUser?.stats.streakDays !== 1
    ) {
      throw new Error(`User stats mismatch: ${JSON.stringify(freshUser?.stats)}`);
    }

    console.log('✅ ALL WORKOUT SESSION TESTS PASSED SUCCESSFULLY!');
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
}

runSessionFlowTest();
