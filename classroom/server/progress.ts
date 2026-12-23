// Points, levels, streaks and badges. Everything is worked out from what students already do (turning
// work in on time, using the tutor honestly, finishing practice, mastering skills), so there is nothing
// to game separately and nothing to store. There is deliberately no class leaderboard.

export interface SubFact {
  title: string;
  kind: string;
  practice: boolean;
  submittedAt: string;
  dueAt: string | null;
  percent: number | null;
  aiScore: number | null;
  thinkingFull: boolean;
}
export interface ProgressInput {
  submissions: SubFact[];
  honestQuestions: string[];
  activeDays: string[];
  /** When each skill reached 80%: the date of the latest graded work on it. */
  mastered: string[];
  today: string;
}
export interface XpEvent {
  at: string;
  points: number;
  label: string;
}
export interface BadgeView {
  id: string;
  name: string;
  description: string;
  icon: string;
  earned: boolean;
  progress: number;
  progressText: string;
}
export interface ProgressView {
  xp: number;
  level: number;
  levelXp: number;
  levelSize: number;
  streak: number;
  bestStreak: number;
  weekXp: number;
  badges: BadgeView[];
  recent: XpEvent[];
}

export const LEVEL_SIZE = 250;
const day = (iso: string) => iso.slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());

/** School-day streaks: weekends without activity don't break a streak. */
export function streaks(days: string[], today: string): { current: number; best: number } {
  const set = new Set(days);
  let current = 0;
  let d = set.has(today) ? today : addDays(today, -1);
  for (let guard = 0; guard < 400; guard++) {
    if (set.has(d)) current++;
    else if (!weekend(d)) break;
    d = addDays(d, -1);
  }
  let best = 0;
  let run = 0;
  const sorted = [...set].sort();
  if (sorted.length) {
    for (let x = sorted[0]!; x <= today; x = addDays(x, 1)) {
      if (set.has(x)) best = Math.max(best, ++run);
      else if (!weekend(x)) run = 0;
    }
  }
  return { current, best: Math.max(best, current) };
}

export function computeProgress(input: ProgressInput): ProgressView {
  const events: XpEvent[] = [];
  let onTime = 0;
  let honestAi = 0;
  let practiceDone = 0;
  let thinker = 0;
  let topTest = 0;
  for (const s of input.submissions) {
    const late = !!(s.dueAt && s.submittedAt > s.dueAt);
    if (s.practice) {
      practiceDone++;
      events.push({ at: s.submittedAt, points: 30, label: `Finished ${s.title}` });
    } else if (late) events.push({ at: s.submittedAt, points: 20, label: `Turned in ${s.title}` });
    else {
      onTime++;
      events.push({ at: s.submittedAt, points: 50, label: `Turned in ${s.title} on time` });
    }
    if (s.percent !== null && s.percent >= 80) events.push({ at: s.submittedAt, points: 30, label: `Scored ${Math.round(s.percent)}% on ${s.title}` });
    if (s.aiScore !== null && s.aiScore >= 80) events.push({ at: s.submittedAt, points: 40, label: `Used AI well on ${s.title}` });
    if (s.aiScore !== null && s.aiScore >= 85) honestAi++;
    if (s.thinkingFull) thinker++;
    if (s.kind === 'test' && (s.percent ?? 0) >= 90) topTest++;
  }
  const perDay = new Map<string, number>();
  for (const at of input.honestQuestions) {
    const d = day(at);
    const n = perDay.get(d) ?? 0;
    if (n < 10) events.push({ at, points: 5, label: 'Asked the tutor a good question' });
    perDay.set(d, n + 1);
  }
  for (const d of new Set(input.activeDays)) events.push({ at: `${d}T12:00:00.000Z`, points: 10, label: 'Studied that day' });
  for (const at of input.mastered) events.push({ at, points: 25, label: 'Mastered a curriculum skill' });

  const xp = events.reduce((t, e) => t + e.points, 0);
  const { current, best } = streaks(input.activeDays, input.today);
  const weekStart = addDays(input.today, -6);
  const badge = (id: string, name: string, description: string, icon: string, have: number, need: number): BadgeView => ({
    id,
    name,
    description,
    icon,
    earned: have >= need,
    progress: Math.min(1, have / need),
    progressText: `${Math.min(have, need)} / ${need}`,
  });
  // Group the per-question events so the recent list reads well.
  const merged = new Map<string, XpEvent>();
  for (const e of events) {
    const key = e.label === 'Asked the tutor a good question' || e.label === 'Mastered a curriculum skill' ? `${e.label}:${day(e.at)}` : `${e.label}:${e.at}`;
    const m = merged.get(key);
    if (m) {
      m.points += e.points;
      if (!/×\d+$/.test(m.label)) m.label = `${m.label} ×2`;
      else m.label = m.label.replace(/×(\d+)$/, (_, n) => `×${Number(n) + 1}`);
    } else merged.set(key, { ...e });
  }
  return {
    xp,
    level: Math.floor(xp / LEVEL_SIZE) + 1,
    levelXp: xp % LEVEL_SIZE,
    levelSize: LEVEL_SIZE,
    streak: current,
    bestStreak: best,
    weekXp: events.filter((e) => day(e.at) >= weekStart).reduce((t, e) => t + e.points, 0),
    badges: [
      badge('first_steps', 'First steps', 'Turn in your first assignment.', '1', input.submissions.length, 1),
      badge('on_time', 'Right on time', 'Turn in 5 assignments on time.', '⏱', onTime, 5),
      badge('honest', 'Honest learner', 'Score 85+ for AI use on 3 assignments.', '✓', honestAi, 3),
      badge('curious', 'Curious mind', 'Ask the tutor 25 honest questions.', '?', input.honestQuestions.length, 25),
      badge('practice', 'Practice makes progress', 'Finish 3 personal practice sets.', '↻', practiceDone, 3),
      badge('streak', 'On a roll', 'Study 5 school days in a row.', '≈', best, 5),
      badge('thinker', 'Clear thinker', 'Get full marks for your working on a show-your-thinking assignment.', '✎', thinker, 1),
      badge('skills', 'Skill builder', 'Reach 80% on 5 curriculum skills.', '★', input.mastered.length, 5),
      badge('top_test', 'Top marks', 'Score 90% or more on a test.', '◆', topTest, 1),
    ],
    recent: [...merged.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12),
  };
}
