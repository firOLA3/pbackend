import crypto from 'node:crypto';
import http from 'http';
import { connectDB } from '../config/db.js';
import { createApp } from '../app.js';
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
import { ChallengeParticipant } from '../models/challenge.model.js';

const sha256 = (val: string) =>
  crypto.createHash('sha256').update(val.trim().toLowerCase()).digest('hex');

const createVerifiedUser = async (
  baseUrl: string,
  email: string,
  name: string,
  username: string
) => {
  const password = 'Password123!';
  const signupRes = await fetch(`${baseUrl}/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  });
  const signupData = (await signupRes.json()) as any;
  if (!signupData.success) throw new Error(`Signup failed: ${JSON.stringify(signupData)}`);

  const doc = await User.findOne({ email });
  if (!doc) throw new Error('User not found after signup');
  doc.isEmailVerified = true;
  doc.username = username;
  await doc.save();

  const signinRes = await fetch(`${baseUrl}/auth/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const signinData = (await signinRes.json()) as any;
  if (!signinData.tokens?.accessToken) {
    throw new Error(`Signin failed: ${JSON.stringify(signinData)}`);
  }

  return {
    id: doc._id.toString(),
    email,
    token: signinData.tokens.accessToken as string,
  };
};

const runPhase4IntegrationTest = async () => {
  console.log('🧪 Starting Phase 4: Community, Challenges, Leaderboards & Moderation Tests...');
  await connectDB();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(5004, () => resolve()));
  const baseUrl = 'http://localhost:5004/api';

  const ts = Date.now();
  const emailA = `p4_alice_${ts}@pulsefit.test`;
  const emailB = `p4_bob_${ts}@pulsefit.test`;
  const emailC = `p4_mod_${ts}@pulsefit.test`;

  let userA: { id: string; email: string; token: string } | null = null;
  let userB: { id: string; email: string; token: string } | null = null;
  let userC: { id: string; email: string; token: string } | null = null;

  try {
    // 1. Setup Users A, B, and Moderator C
    console.log('\n1️⃣ Creating verified test athletes & moderator...');
    userA = await createVerifiedUser(baseUrl, emailA, 'Alice Runner', `alice_${ts}`);
    userB = await createVerifiedUser(baseUrl, emailB, 'Bob Lifter', `bob_${ts}`);
    userC = await createVerifiedUser(baseUrl, emailC, 'Mod Admin', `mod_${ts}`);
    await User.findByIdAndUpdate(userC.id, { role: 'admin' });

    // Create a verified WorkoutSession for Alice
    const sessionDoc = await WorkoutSession.create({
      userId: userA.id,
      clientSessionId: `p4_sess_${ts}`,
      workoutSlug: 'full-body-burn',
      workoutTitle: 'Full Body Burn',
      durationSeconds: 1800,
      caloriesBurned: 310,
      exercisesCompleted: 8,
      totalExercises: 8,
      status: 'completed',
    });
    console.log('   ✅ Test accounts and verified workout session created.');

    // 2. Seeded Feed, Trending & Challenges
    console.log('\n2️⃣ Testing seeded feed, trending & weekly leaderboard...');
    const feedRes = await fetch(`${baseUrl}/community/feed?tab=for_you&page=1&limit=10`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const feedData = (await feedRes.json()) as any;
    if (!feedRes.ok || !Array.isArray(feedData.data?.posts) || feedData.data.posts.length === 0) {
      throw new Error(`Expected seeded community feed posts, got: ${JSON.stringify(feedData)}`);
    }

    const lbRes = await fetch(`${baseUrl}/challenges/leaderboard/weekly`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const lbData = (await lbRes.json()) as any;
    if (!lbRes.ok || typeof lbData.data?.myRank !== 'number') {
      throw new Error(`Leaderboard check failed: ${JSON.stringify(lbData)}`);
    }
    console.log('   ✅ Seeded community feed and weekly leaderboard loaded cleanly.');

    // 3. Post Creation: Profanity filter, Forged Session Guard, Photo Upload, Visibility
    console.log('\n3️⃣ Testing post creation, filters & verified workout attachment...');
    const badTextRes = await fetch(`${baseUrl}/community/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        text: 'This is spam free crypto giveaway content!',
        visibility: 'everyone',
      }),
    });
    if (badTextRes.status !== 400) {
      throw new Error(`Expected 400 for filtered text, got ${badTextRes.status}`);
    }

    const forgedSessRes = await fetch(`${baseUrl}/community/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({
        text: 'Trying to claim Alice workout!',
        attachedSessionId: sessionDoc._id.toString(),
        visibility: 'everyone',
      }),
    });
    if (forgedSessRes.status !== 403) {
      throw new Error(`Expected 403 for forged workout attachment, got ${forgedSessRes.status}`);
    }

    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const postARes = await fetch(`${baseUrl}/community/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        text: 'Crushed my morning Full Body Burn! #PulseFit',
        attachedSessionId: sessionDoc._id.toString(),
        photo: tinyPngBase64,
        photoMimeType: 'image/png',
        visibility: 'followers',
      }),
    });
    const postAData = (await postARes.json()) as any;
    const postId: string = postAData?.data?.id;
    const photoUrl: string = postAData?.data?.photoUrl;
    const validPhotoUrl =
      Boolean(photoUrl?.startsWith('/static/community/')) ||
      Boolean(photoUrl?.startsWith('https://res.cloudinary.com/'));
    if (
      postARes.status !== 201 ||
      !postId ||
      postAData.data?.workoutSummary?.workoutTitle !== 'Full Body Burn' ||
      !validPhotoUrl
    ) {
      throw new Error(`Post creation failed: ${JSON.stringify(postAData)}`);
    }

    // Followers-only visibility check: Bob cannot view before following Alice
    const privateCheck = await fetch(`${baseUrl}/community/posts/${postId}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    if (privateCheck.status !== 403) {
      throw new Error(`Expected 403 for followers-only post before following, got ${privateCheck.status}`);
    }
    console.log('   ✅ Filters, workout authenticity, photo upload & followers-only privacy verified.');

    // 4. Follow, Comments, Replies & Concurrent Like Idempotency
    console.log('\n4️⃣ Testing follow graph, comments/replies & concurrent like safety...');
    const followRes = await fetch(`${baseUrl}/community/users/${userA.id}/follow`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    if (!followRes.ok) throw new Error('Bob failed to follow Alice');

    const followingFeed = await fetch(`${baseUrl}/community/feed?tab=following`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    const followingFeedData = (await followingFeed.json()) as any;
    if (!followingFeedData.data?.posts?.some((p: any) => p.id === postId)) {
      throw new Error('Followers-only post missing from Following feed after follow');
    }

    // Fire 3 concurrent 'like' requests from Bob to verify no double count
    const bobToken = userB.token;
    const likeResponses = await Promise.all([1, 2, 3].map(() =>
      fetch(`${baseUrl}/community/posts/${postId}/like`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({ desiredState: 'like' }),
      }).then((r) => r.json() as Promise<any>)
    ));
    const maxLikeCount = Math.max(...likeResponses.map((r) => r.data?.likeCount || 0));
    if (maxLikeCount !== 1) {
      throw new Error(`Concurrent like race leaked! Expected likeCount=1, got ${maxLikeCount}`);
    }

    const commentRes = await fetch(`${baseUrl}/community/posts/${postId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userB.token}`,
      },
      body: JSON.stringify({ text: 'Awesome work Alice!' }),
    });
    const commentData = (await commentRes.json()) as any;
    const commentId = commentData?.data?.id;
    if (commentRes.status !== 201 || !commentId) {
      throw new Error(`Comment creation failed: ${JSON.stringify(commentData)}`);
    }

    const replyRes = await fetch(`${baseUrl}/community/posts/${postId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ text: 'Thanks Bob!', parentCommentId: commentId }),
    });
    if (replyRes.status !== 201) {
      throw new Error('Reply to comment failed');
    }
    console.log('   ✅ Following visibility, concurrent like idempotency, and comment replies verified.');

    // 5. Find Friends Search & Privacy-Preserving SHA-256 Contact Matching
    console.log('\n5️⃣ Testing Find Friends search & SHA-256 contact matching...');
    const searchRes = await fetch(`${baseUrl}/community/users/search?q=bob_${ts}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const searchData = (await searchRes.json()) as any;
    if (!searchRes.ok || !searchData.data?.some((u: any) => u.id === userB!.id)) {
      throw new Error(`User search missed Bob: ${JSON.stringify(searchData)}`);
    }

    const matchRes = await fetch(`${baseUrl}/community/users/match-contacts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        hashedContacts: [sha256(emailB), sha256('unregistered@example.com')],
      }),
    });
    const matchData = (await matchRes.json()) as any;
    if (
      !matchRes.ok ||
      matchData.data?.length !== 1 ||
      matchData.data[0].id !== userB.id
    ) {
      throw new Error(`Hashed contact match unexpected: ${JSON.stringify(matchData)}`);
    }
    console.log('   ✅ Search & SHA-256 contact matching verified.');

    // 6. Challenges Anti-Cheat & Check-In
    console.log('\n6️⃣ Testing Step Challenge anti-cheat & check-in...');
    const joinRes = await fetch(`${baseUrl}/challenges/step-challenge/join`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    if (!joinRes.ok) throw new Error('Join step-challenge failed');

    const manualCheatRes = await fetch(`${baseUrl}/challenges/step-challenge/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ value: 12000, source: 'manual' }),
    });
    if (manualCheatRes.status !== 400) {
      throw new Error(`Expected manual step source rejection (400), got ${manualCheatRes.status}`);
    }

    const impossibleStepsRes = await fetch(`${baseUrl}/challenges/step-challenge/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ value: 95000, source: 'apple_health' }),
    });
    if (impossibleStepsRes.status !== 400) {
      throw new Error(`Expected impossible steps rejection (400), got ${impossibleStepsRes.status}`);
    }

    const validCheckInRes = await fetch(`${baseUrl}/challenges/step-challenge/check-in`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({ value: 11200, source: 'apple_health' }),
    });
    const validCheckInData = (await validCheckInRes.json()) as any;
    if (!validCheckInRes.ok || validCheckInData.data?.points !== 1) {
      throw new Error(`Valid step check-in failed: ${JSON.stringify(validCheckInData)}`);
    }
    console.log('   ✅ Step challenge anti-cheat and valid synced check-in verified.');

    // 7. Bidirectional Block Leak Tests & Admin Moderation Action
    console.log('\n7️⃣ Testing bidirectional block isolation & moderation report queue...');
    const blockRes = await fetch(`${baseUrl}/community/users/${userB.id}/block`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    if (!blockRes.ok) throw new Error('Block failed');

    // Bob should no longer appear in Alice's search or post comments, and Alice's profile/post must return 404 to Bob
    const [bobSearchFromAlice, aliceProfileFromBob, postFromBob, postCommentsFromAlice] =
      await Promise.all([
        fetch(`${baseUrl}/community/users/search?q=bob_${ts}`, {
          headers: { Authorization: `Bearer ${userA.token}` },
        }).then((r) => r.json() as Promise<any>),
        fetch(`${baseUrl}/community/users/${userA.id}`, {
          headers: { Authorization: `Bearer ${userB.token}` },
        }),
        fetch(`${baseUrl}/community/posts/${postId}`, {
          headers: { Authorization: `Bearer ${userB.token}` },
        }),
        fetch(`${baseUrl}/community/posts/${postId}`, {
          headers: { Authorization: `Bearer ${userA.token}` },
        }).then((r) => r.json() as Promise<any>),
      ]);

    if (
      bobSearchFromAlice.data?.some((u: any) => u.id === userB!.id) ||
      aliceProfileFromBob.status !== 404 ||
      postFromBob.status !== 404 ||
      postCommentsFromAlice.data?.comments?.some((c: any) => c.author.id === userB!.id)
    ) {
      throw new Error('Bidirectional block leak detected!');
    }

    // Admin reports & moderation remove test on Alice's post via Mod C
    const reportRes = await fetch(`${baseUrl}/community/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userC.token}`,
      },
      body: JSON.stringify({ targetType: 'post', targetId: postId, reason: 'spam' }),
    });
    const reportData = (await reportRes.json()) as any;
    const reportId = reportData?.data?.id;
    if (reportRes.status !== 201 || !reportId) {
      throw new Error(`Report creation failed: ${JSON.stringify(reportData)}`);
    }

    const modActionRes = await fetch(`${baseUrl}/community/moderation/reports/${reportId}/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userC.token}`,
      },
      body: JSON.stringify({ action: 'remove', notes: 'Integration test removal' }),
    });
    if (!modActionRes.ok) throw new Error('Moderation removal failed');

    const postAfterMod = await fetch(`${baseUrl}/community/posts/${postId}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    if (postAfterMod.status !== 404) {
      throw new Error(`Expected removed post to return 404, got ${postAfterMod.status}`);
    }
    console.log('   ✅ Bidirectional block leak guards & moderation queue verified.');

    // 8. Account Deletion Cascade Cleanup (including /static/community/ photo)
    console.log('\n8️⃣ Testing Phase 4 cascade deletion cleanup...');
    for (const u of [userA, userB, userC]) {
      const delRes = await fetch(`${baseUrl}/auth/account`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${u.token}`,
        },
        body: JSON.stringify({ confirmText: 'DELETE' }),
      });
      if (!delRes.ok) throw new Error(`Account delete failed for ${u.email}`);
    }

    const imgAfterDelete = await fetch(
      photoUrl.startsWith('http') ? photoUrl : `http://localhost:5004${photoUrl}`
    );
    const leftoverPosts = await Post.countDocuments({ _id: postId });
    const leftoverBlocks = await Block.countDocuments({ blockerId: userA.id });
    const leftoverEntries = await ChallengeParticipant.countDocuments({ userId: userA.id });

    if (
      imgAfterDelete.status !== 404 ||
      leftoverPosts !== 0 ||
      leftoverBlocks !== 0 ||
      leftoverEntries !== 0
    ) {
      throw new Error(
        `Phase 4 cascade incomplete: img=${imgAfterDelete.status}, posts=${leftoverPosts}, blocks=${leftoverBlocks}, entries=${leftoverEntries}`
      );
    }

    console.log('   ✅ Community posts, photos, blocks, comments & challenge entries cascaded.');
    console.log('\n🎉 All 8/8 Phase 4 integration test suites passed!');
  } finally {
    const cleanupIds = [userA?.id, userB?.id, userC?.id].filter(Boolean) as string[];
    if (cleanupIds.length > 0) {
      await Promise.allSettled([
        Post.deleteMany({ authorId: { $in: cleanupIds } }),
        Comment.deleteMany({ authorId: { $in: cleanupIds } }),
        Like.deleteMany({ userId: { $in: cleanupIds } }),
        Follow.deleteMany({ $or: [{ followerId: { $in: cleanupIds } }, { followingId: { $in: cleanupIds } }] }),
        Block.deleteMany({ $or: [{ blockerId: { $in: cleanupIds } }, { blockedId: { $in: cleanupIds } }] }),
        Mute.deleteMany({ $or: [{ muterId: { $in: cleanupIds } }, { mutedId: { $in: cleanupIds } }] }),
        HiddenPost.deleteMany({ userId: { $in: cleanupIds } }),
        Report.deleteMany({ reporterId: { $in: cleanupIds } }),
        ChallengeParticipant.deleteMany({ userId: { $in: cleanupIds } }),
        WorkoutSession.deleteMany({ userId: { $in: cleanupIds } }),
        User.deleteMany({ _id: { $in: cleanupIds } }),
      ]);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

runPhase4IntegrationTest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  });
