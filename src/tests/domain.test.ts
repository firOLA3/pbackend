import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoalPrioritySequence,
  buildWeeklySchedule,
  filterWorkoutsByLevel,
  normalizeDay,
  normalizeSelectedDays,
  type PlanWorkoutCandidate,
} from '../utils/planRules.util.js';
import { calculateLevel } from '../controllers/session.controller.js';
import { isValidExpoPushToken, isWithinQuietHours } from '../services/push.service.js';
import { inferPlanFromProductId, mapStoreToProvider } from '../services/revenuecat.service.js';
import { generateSixDigitCode, verifySixDigitCode } from '../services/email.service.js';

const SAMPLE_WORKOUTS: PlanWorkoutCandidate[] = [
  {
    slug: 'hiit-cardio',
    title: 'HIIT Cardio',
    category: 'hiit',
    difficulty: 'intermediate',
    durationMinutes: 25,
    estimatedCalories: 310,
  },
  {
    slug: 'full-body-burn',
    title: 'Full Body Burn',
    category: 'strength',
    difficulty: 'beginner',
    durationMinutes: 30,
    estimatedCalories: 260,
  },
  {
    slug: 'upper-body-strength',
    title: 'Upper Body Strength',
    category: 'strength',
    difficulty: 'intermediate',
    durationMinutes: 35,
    estimatedCalories: 280,
  },
  {
    slug: 'lower-body-strength',
    title: 'Lower Body Strength',
    category: 'strength',
    difficulty: 'advanced',
    durationMinutes: 40,
    estimatedCalories: 340,
  },
  {
    slug: 'squat-mobility-flow',
    title: 'Squat Mobility Flow',
    category: 'flexibility',
    difficulty: 'beginner',
    durationMinutes: 20,
    estimatedCalories: 120,
  },
  {
    slug: 'core-and-stability',
    title: 'Core & Stability',
    category: 'core',
    difficulty: 'beginner',
    durationMinutes: 20,
    estimatedCalories: 150,
  },
];

test('planRules: normalizes weekday abbreviations and builds 7-day schedule', () => {
  assert.equal(normalizeDay('Mon'), 'monday');
  assert.equal(normalizeDay(' wednesday '), 'wednesday');

  const days = normalizeSelectedDays(['Mon', 'Wed', 'Fri', 'Mon', 'invalid']);
  assert.deepEqual(days, ['monday', 'wednesday', 'friday']);

  const defaults = normalizeSelectedDays([]);
  assert.deepEqual(defaults, ['monday', 'wednesday', 'friday']);
});

test('planRules: filters workouts by fitness level and prioritizes goal category', () => {
  const beginnerPool = filterWorkoutsByLevel(SAMPLE_WORKOUTS, 'beginner');
  assert.equal(beginnerPool.some((w) => w.difficulty === 'advanced'), false);

  const advancedPool = filterWorkoutsByLevel(SAMPLE_WORKOUTS, 'advanced');
  assert.equal(advancedPool.some((w) => w.difficulty === 'beginner'), false);

  const fatLossSeq = buildGoalPrioritySequence(SAMPLE_WORKOUTS, ['lose_weight']);
  assert.equal(fatLossSeq[0].slug, 'hiit-cardio');

  const strengthSeq = buildGoalPrioritySequence(SAMPLE_WORKOUTS, ['build_muscle']);
  assert.equal(strengthSeq[0].slug, 'upper-body-strength');

  const schedule = buildWeeklySchedule(['monday', 'friday'], strengthSeq);
  assert.equal(schedule.length, 7);
  assert.equal(schedule[0].isRestDay, false);
  assert.equal(schedule[0].workoutSlug, 'upper-body-strength');
  assert.equal(schedule[1].isRestDay, true);
  assert.equal(schedule[4].isRestDay, false);
});

test('session: calculateLevel enforces PulseFit level thresholds (1..5)', () => {
  assert.equal(calculateLevel(0), 1);
  assert.equal(calculateLevel(249), 1);
  assert.equal(calculateLevel(250), 2);
  assert.equal(calculateLevel(749), 2);
  assert.equal(calculateLevel(750), 3);
  assert.equal(calculateLevel(1499), 3);
  assert.equal(calculateLevel(1500), 4);
  assert.equal(calculateLevel(2999), 4);
  assert.equal(calculateLevel(3000), 5);
});

test('push: validates Expo tokens and quiet-hour intervals including overnight wrap', () => {
  assert.equal(isValidExpoPushToken('ExponentPushToken[abc123]'), true);
  assert.equal(isValidExpoPushToken('ExpoPushToken[xyz]'), true);
  assert.equal(isValidExpoPushToken('device_token_123'), false);

  assert.equal(isWithinQuietHours('22:00', '06:00', new Date('2026-01-01T23:30:00Z')), true);
  assert.equal(isWithinQuietHours('22:00', '06:00', new Date('2026-01-01T05:15:00Z')), true);
  assert.equal(isWithinQuietHours('22:00', '06:00', new Date('2026-01-01T14:00:00Z')), false);
  assert.equal(isWithinQuietHours('09:00', '17:00', new Date('2026-01-01T12:00:00Z')), true);
  assert.equal(isWithinQuietHours('09:00', '17:00', new Date('2026-01-01T18:00:00Z')), false);
  assert.equal(isWithinQuietHours('22:00', '22:00', new Date('2026-01-01T22:00:00Z')), false);
});

test('revenuecat: infers billing cycle and store provider accurately', () => {
  assert.equal(inferPlanFromProductId('pulsefit_yearly_5999'), 'yearly');
  assert.equal(inferPlanFromProductId('pulsefit_monthly_999'), 'monthly');
  assert.equal(mapStoreToProvider('PLAY_STORE'), 'google');
  assert.equal(mapStoreToProvider('APP_STORE'), 'apple');
  assert.equal(mapStoreToProvider('RC_BILLING'), 'revenuecat');
});

test('email: generates and verifies 6-digit OTP hashes and rejects wrong/expired codes', async () => {
  const { rawCode, codeHash, expiresAt } = await generateSixDigitCode(15);
  assert.match(rawCode, /^\d{6}$/);

  const ok = await verifySixDigitCode(rawCode, codeHash, expiresAt);
  assert.equal(ok.valid, true);

  const wrong = await verifySixDigitCode('000000', codeHash, expiresAt);
  assert.equal(wrong.valid, rawCode === '000000');

  const expired = await verifySixDigitCode(rawCode, codeHash, new Date(Date.now() - 1000));
  assert.equal(expired.valid, false);

  const missing = await verifySixDigitCode(rawCode);
  assert.equal(missing.valid, false);
});
