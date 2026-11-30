import { connectDB } from '../config/db.js';
import mongoose from 'mongoose';
import { createApp } from '../app.js';
import { User } from '../models/user.model.js';
import { WorkoutSession } from '../models/session.model.js';
import { generateAccessToken } from '../utils/jwt.js';
import { type Server } from 'http';

const PORT = 5003;
const BASE_URL = `http://localhost:${PORT}/api`;

const runWorkoutTests = async () => {
  console.log('\n--- 🧪 STARTING PHASE 1.5 WORKOUTS & PROGRAMS TESTS ---');
  await connectDB();
  const app = createApp();

  const server: Server = await new Promise((resolve) => {
    const s = app.listen(PORT, () => {
      console.log(`[TestServer] Running on ${PORT}`);
      resolve(s);
    });
  });

  try {
    // 1. Fetch All Workouts
    console.log('\n1. Testing GET /api/workouts');
    const resAll = await fetch(`${BASE_URL}/workouts`);
    const dataAll = (await resAll.json()) as any;
    if (resAll.status === 200 && dataAll.success && dataAll.count >= 8) {
      console.log(`✅ Fetched ${dataAll.count} workouts (Total in DB: ${dataAll.total})`);
    } else {
      throw new Error(`Failed to fetch workouts: ${JSON.stringify(dataAll)}`);
    }

    // 2. Filter Workouts by Category (strength)
    console.log('\n2. Testing GET /api/workouts?category=strength');
    const resCat = await fetch(`${BASE_URL}/workouts?category=strength`);
    const dataCat = (await resCat.json()) as any;
    if (resCat.status === 200 && dataCat.data.every((w: any) => w.category === 'strength')) {
      console.log(`✅ Successfully filtered category: strength (${dataCat.count} workouts found)`);
    } else {
      throw new Error(`Category filter failed: ${JSON.stringify(dataCat)}`);
    }

    // 3. Search Workouts (search=burn)
    console.log('\n3. Testing GET /api/workouts?search=burn');
    const resSearch = await fetch(`${BASE_URL}/workouts?search=burn`);
    const dataSearch = (await resSearch.json()) as any;
    if (resSearch.status === 200 && dataSearch.data.some((w: any) => w.slug === 'full-body-burn')) {
      console.log(`✅ Search query matched 'full-body-burn' workout`);
    } else {
      throw new Error(`Search failed: ${JSON.stringify(dataSearch)}`);
    }

    // 4. Workout Details with Enriched Exercise Data (GET /api/workouts/full-body-burn)
    console.log('\n4. Testing GET /api/workouts/full-body-burn');
    const resDetail = await fetch(`${BASE_URL}/workouts/full-body-burn`);
    const dataDetail = (await resDetail.json()) as any;
    if (
      resDetail.status === 200 &&
      dataDetail.success &&
      dataDetail.data.steps.length === 12 &&
      dataDetail.data.steps[0].exerciseDetails?.primaryMuscles
    ) {
      console.log(`✅ Workout detail fetched: ${dataDetail.data.title}`);
      console.log(`   Step 1 exercise name: ${dataDetail.data.steps[0].exerciseDetails.name}`);
      console.log(`   Step 1 muscles: ${dataDetail.data.steps[0].exerciseDetails.primaryMuscles.join(', ')}`);
      console.log(`   Step 1 MET: ${dataDetail.data.steps[0].exerciseDetails.met}`);
    } else {
      throw new Error(`Failed to fetch workout details: ${JSON.stringify(dataDetail)}`);
    }

    // 5. Fetch All Programs (GET /api/programs)
    console.log('\n5. Testing GET /api/programs');
    const resProg = await fetch(`${BASE_URL}/programs`);
    const dataProg = (await resProg.json()) as any;
    if (resProg.status === 200 && dataProg.success && dataProg.count >= 2) {
      console.log(`✅ Fetched ${dataProg.count} programs: ${dataProg.data.map((p: any) => p.title).join(', ')}`);
    } else {
      throw new Error(`Failed to fetch programs: ${JSON.stringify(dataProg)}`);
    }

    // 6. Program Details with Enriched Schedule (GET /api/programs/core-starter)
    console.log('\n6. Testing GET /api/programs/core-starter');
    const resProgDetail = await fetch(`${BASE_URL}/programs/core-starter`);
    const dataProgDetail = (await resProgDetail.json()) as any;
    if (
      resProgDetail.status === 200 &&
      dataProgDetail.success &&
      dataProgDetail.data.weeks.length === 4 &&
      dataProgDetail.data.weeks[0].schedule[0].workout?.title
    ) {
      console.log(`✅ Program details fetched: ${dataProgDetail.data.title}`);
      console.log(`   Week 1 Day 1 workout: ${dataProgDetail.data.weeks[0].schedule[0].workout.title}`);
    } else {
      throw new Error(`Failed to fetch program details: ${JSON.stringify(dataProgDetail)}`);
    }

    // 7. Authenticate User and Test Save / Unsave Workout
    console.log('\n7. Testing Save / Unsave Workout (POST / DELETE /api/workouts/:slug/save)');
    const testUser = await User.create({
      email: `test_save_${Date.now()}@example.com`,
      name: 'Test Saver',
      isEmailVerified: true,
      role: 'user',
    });
    const token = generateAccessToken({
      userId: testUser._id.toString(),
      email: testUser.email,
      role: testUser.role,
    });

    // Save workout
    const saveRes = await fetch(`${BASE_URL}/workouts/full-body-burn/save`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
    const saveData = (await saveRes.json()) as any;
    if (saveRes.status === 200 && saveData.savedWorkouts.includes('full-body-burn')) {
      console.log(`✅ Saved workout 'full-body-burn' for user`);
    } else {
      throw new Error(`Failed to save workout: ${JSON.stringify(saveData)}`);
    }

    // Get saved workouts
    const getSavedRes = await fetch(`${BASE_URL}/workouts/saved`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const getSavedData = (await getSavedRes.json()) as any;
    if (getSavedRes.status === 200 && getSavedData.count === 1 && getSavedData.data[0].slug === 'full-body-burn') {
      console.log(`✅ Successfully retrieved saved workouts (count: 1)`);
    } else {
      throw new Error(`Failed to get saved workouts: ${JSON.stringify(getSavedData)}`);
    }

    // Unsave workout
    const unsaveRes = await fetch(`${BASE_URL}/workouts/full-body-burn/save`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const unsaveData = (await unsaveRes.json()) as any;
    if (unsaveRes.status === 200 && !unsaveData.savedWorkouts.includes('full-body-burn')) {
      console.log(`✅ Successfully unsaved workout 'full-body-burn'`);
    } else {
      throw new Error(`Failed to unsave workout: ${JSON.stringify(unsaveData)}`);
    }

    // 8. Filter Workouts by Duration & Equipment
    console.log('\n8. Testing GET /api/workouts?maxDuration=30&equipment=mat');
    const resFilter = await fetch(`${BASE_URL}/workouts?maxDuration=30&equipment=mat`);
    const dataFilter = (await resFilter.json()) as any;
    if (
      resFilter.status === 200 &&
      dataFilter.data.every((w: any) => (w.durationMinutes || 0) <= 30)
    ) {
      console.log(`✅ Filtered workouts cleanly (${dataFilter.count} <= 30m w/ mat)`);
    } else {
      throw new Error(`Duration/equipment filter failed: ${JSON.stringify(dataFilter)}`);
    }

    // 9. Create Session, Update Notes & Aggregate Progress Stats
    console.log('\n9. Testing Session Notes & Timeframe Stats (/sessions/stats)');
    const sessRes = await fetch(`${BASE_URL}/workouts/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        clientSessionId: `test_ux_${Date.now()}`,
        workoutSlug: 'full-body-burn',
        workoutTitle: 'Full Body Burn',
        durationSeconds: 1500,
        caloriesBurned: 260,
        exercisesCompleted: 8,
        totalExercises: 8,
        status: 'completed',
      }),
    });
    const sessData = (await sessRes.json()) as any;
    if (sessRes.status !== 201 || !sessData.data?._id) {
      throw new Error(`Session creation failed: ${JSON.stringify(sessData)}`);
    }

    const patchNoteRes = await fetch(`${BASE_URL}/workouts/sessions/${sessData.data._id}/notes`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ notes: 'Felt strong on last set!' }),
    });
    const patchNoteData = (await patchNoteRes.json()) as any;
    if (patchNoteRes.status !== 200 || patchNoteData.data?.notes !== 'Felt strong on last set!') {
      throw new Error(`Note update failed: ${JSON.stringify(patchNoteData)}`);
    }

    const statsRes = await fetch(`${BASE_URL}/workouts/sessions/stats?range=week`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const statsData = (await statsRes.json()) as any;
    if (
      statsRes.status !== 200 ||
      statsData.data?.totals?.workouts !== 1 ||
      statsData.data?.buckets?.length !== 7
    ) {
      throw new Error(`Stats aggregation failed: ${JSON.stringify(statsData)}`);
    }
    console.log('✅ Session notes and weekly stats aggregation verified.');

    // Cleanup test user and sessions
    await WorkoutSession.deleteMany({ userId: testUser._id });
    await User.findByIdAndDelete(testUser._id);

    console.log('\n🎉 ALL PHASE 1.5 WORKOUT & PROGRAM TESTS PASSED!');
  } finally {
    server.close();
    await mongoose.disconnect();
  }
};

runWorkoutTests().catch((err) => {
  console.error('\n❌ Test run failed:', err);
  process.exit(1);
});
