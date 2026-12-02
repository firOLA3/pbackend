export type PlanDayKey =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export type FitnessLevel = 'beginner' | 'intermediate' | 'advanced';

export interface PlanWorkoutCandidate {
  slug: string;
  title: string;
  category: string;
  difficulty: string;
  durationMinutes: number;
  estimatedCalories: number;
  badge?: string;
}

export interface GeneratedScheduledDay {
  dayOfWeek: PlanDayKey;
  dayName: string;
  isRestDay: boolean;
  workoutSlug?: string;
  workoutTitle?: string;
  workoutCategory?: string;
  durationMinutes?: number;
  estimatedCalories?: number;
  badge?: string;
}

export const DAYS_OF_WEEK: PlanDayKey[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export const DAY_DISPLAY_NAMES: Record<PlanDayKey, string> = {
  monday: 'Monday',
  tuesday: 'Tuesday',
  wednesday: 'Wednesday',
  thursday: 'Thursday',
  friday: 'Friday',
  saturday: 'Saturday',
  sunday: 'Sunday',
};

export const normalizeDay = (day: string): string => {
  const d = day.trim().toLowerCase();
  if (d.startsWith('mon')) return 'monday';
  if (d.startsWith('tue')) return 'tuesday';
  if (d.startsWith('wed')) return 'wednesday';
  if (d.startsWith('thu')) return 'thursday';
  if (d.startsWith('fri')) return 'friday';
  if (d.startsWith('sat')) return 'saturday';
  if (d.startsWith('sun')) return 'sunday';
  return d;
};

export const normalizeSelectedDays = (rawDays: string[] = []): PlanDayKey[] => {
  const valid = rawDays
    .map(normalizeDay)
    .filter((d): d is PlanDayKey => DAYS_OF_WEEK.includes(d as PlanDayKey));
  const unique = Array.from(new Set(valid));
  return unique.length > 0 ? unique : ['monday', 'wednesday', 'friday'];
};

export const filterWorkoutsByLevel = <T extends PlanWorkoutCandidate>(
  allWorkouts: T[],
  level: FitnessLevel
): T[] => {
  const eligible = allWorkouts.filter((w) => {
    if (level === 'beginner') return w.difficulty === 'beginner' || w.difficulty === 'intermediate';
    if (level === 'intermediate') return true;
    if (level === 'advanced') return w.difficulty === 'intermediate' || w.difficulty === 'advanced';
    return true;
  });
  return eligible.length > 0 ? eligible : allWorkouts;
};

export const buildGoalPrioritySequence = <T extends PlanWorkoutCandidate>(
  eligibleWorkouts: T[],
  goals: string[]
): T[] => {
  const strengthWorkouts = eligibleWorkouts.filter((w) => w.category === 'strength');
  const hiitWorkouts = eligibleWorkouts.filter(
    (w) => w.category === 'hiit' || w.category === 'cardio'
  );
  const coreWorkouts = eligibleWorkouts.filter((w) => w.category === 'core');
  const flexWorkouts = eligibleWorkouts.filter((w) => w.category === 'flexibility');

  const prioritySequence: T[] = [];
  const hasGoal = (g: string) =>
    goals.some((item) => item.toLowerCase().includes(g.toLowerCase()));

  if (hasGoal('lose_weight') || hasGoal('fat_loss') || hasGoal('cardio')) {
    const hiitFirst = hiitWorkouts.find((w) => w.slug === 'hiit-cardio') || hiitWorkouts[0];
    const fullBody =
      strengthWorkouts.find((w) => w.slug === 'full-body-burn') || strengthWorkouts[0];
    const core = coreWorkouts[0] || strengthWorkouts[1];
    const lower =
      strengthWorkouts.find((w) => w.slug === 'lower-body-strength') || strengthWorkouts[0];
    [hiitFirst, fullBody, core, lower].filter(Boolean).forEach((w) => prioritySequence.push(w!));
  } else if (hasGoal('build_muscle') || hasGoal('strength') || hasGoal('hypertrophy')) {
    const upper =
      strengthWorkouts.find((w) => w.slug === 'upper-body-strength') || strengthWorkouts[0];
    const lower =
      strengthWorkouts.find((w) => w.slug === 'lower-body-strength') || strengthWorkouts[1];
    const full =
      strengthWorkouts.find((w) => w.slug === 'full-body-burn') || strengthWorkouts[0];
    const arms =
      strengthWorkouts.find((w) => w.slug === 'arms-shoulders-blast') || coreWorkouts[0];
    [upper, lower, full, arms].filter(Boolean).forEach((w) => prioritySequence.push(w!));
  } else if (hasGoal('flexibility') || hasGoal('mobility') || hasGoal('yoga')) {
    const mob = flexWorkouts.find((w) => w.slug === 'squat-mobility-flow') || flexWorkouts[0];
    const yoga = flexWorkouts.find((w) => w.slug === 'morning-yoga-flow') || flexWorkouts[1];
    const core = coreWorkouts[0] || strengthWorkouts[0];
    const full =
      strengthWorkouts.find((w) => w.slug === 'full-body-burn') || strengthWorkouts[0];
    [mob, full, yoga, core].filter(Boolean).forEach((w) => prioritySequence.push(w!));
  } else {
    const full =
      strengthWorkouts.find((w) => w.slug === 'full-body-burn') || eligibleWorkouts[0];
    const hiit = hiitWorkouts[0] || eligibleWorkouts[1];
    const core = coreWorkouts[0] || eligibleWorkouts[2];
    const upper =
      strengthWorkouts.find((w) => w.slug === 'upper-body-strength') || eligibleWorkouts[0];
    [full, hiit, core, upper].filter(Boolean).forEach((w) => prioritySequence.push(w!));
  }

  eligibleWorkouts.forEach((w) => {
    if (!prioritySequence.some((p) => p.slug === w.slug)) {
      prioritySequence.push(w);
    }
  });

  return prioritySequence;
};

export const buildWeeklySchedule = <T extends PlanWorkoutCandidate>(
  selectedDays: PlanDayKey[],
  prioritySequence: T[]
): GeneratedScheduledDay[] => {
  const selectedSet = new Set(selectedDays);
  let cursor = 0;

  return DAYS_OF_WEEK.map((dayKey) => {
    if (!selectedSet.has(dayKey)) {
      return {
        dayOfWeek: dayKey,
        dayName: DAY_DISPLAY_NAMES[dayKey],
        isRestDay: true,
      };
    }

    const assigned = prioritySequence[cursor % prioritySequence.length];
    cursor += 1;

    return {
      dayOfWeek: dayKey,
      dayName: DAY_DISPLAY_NAMES[dayKey],
      isRestDay: false,
      workoutSlug: assigned.slug,
      workoutTitle: assigned.title,
      workoutCategory: assigned.category,
      durationMinutes: assigned.durationMinutes,
      estimatedCalories: assigned.estimatedCalories,
      badge: assigned.badge,
    };
  });
};
