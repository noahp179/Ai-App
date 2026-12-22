import type { AiPolicy, Flag } from '../shared';
import { demoTutor } from './ai';
import { generateQuestion, hasGenerator } from './learning';

/** Days until the next review of a skill, by review step. Each good review moves one step further apart. */
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30];

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function localDate(at: Date | string, tz: string | null | undefined): string {
  const d = typeof at === 'string' ? new Date(at) : at;
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
}

/** First review step for a skill the student has never reviewed, from how well they know it now. */
export function firstStep(mastery: number): number {
  return mastery >= 80 ? 2 : mastery >= 60 ? 1 : 0;
}

/** After a review: a good score moves the skill further out, a weak one brings it back tomorrow. */
export function nextStep(step: number, fraction: number): number {
  if (fraction >= 0.67) return Math.min(REVIEW_INTERVALS.length - 1, step + 1);
  return 0;
}

/** Minutes a student should plan for a piece of work. */
export function estimateMinutes(kind: string, questionCount: number, timeLimit: number | null): number {
  if (kind === 'test') return timeLimit ?? Math.max(20, questionCount * 5);
  return Math.max(10, Math.min(60, questionCount * 5));
}

export interface PlanItem {
  key: string;
  kind: 'overdue' | 'due' | 'test_prep' | 'review' | 'practice' | 'study';
  title: string;
  detail: string;
  className: string;
  classId: string;
  link: string;
  minutes: number;
  done: boolean;
  /** Sort weight: lower comes first. */
  rank: number;
}

/** Orders the day: catch-up first, then what's due soonest, then reviews, then the rest; done items sink. */
export function orderPlan(items: PlanItem[]): PlanItem[] {
  return [...items].sort((a, b) => Number(a.done) - Number(b.done) || a.rank - b.rank || a.title.localeCompare(b.title));
}

export const FACILITATOR_RULES = [
  'You are the AI facilitator of a secondary-school study group. Several classmates share this chat.',
  'Your job is to get the students explaining ideas to each other. Ask short guiding questions, invite quieter members by name, and point out when two members disagree so they can work it out.',
  'Never give the answer to any homework, quiz or test question, and never say whether a student\'s answer to assigned work is right or wrong. If asked, say you cannot answer that and ask the group a question that helps them get there themselves.',
  'Keep replies under 90 words. Use plain language.',
].join('\n');

export function facilitatorPrompt(className: string, materials: string, members: string[]): string {
  return `${FACILITATOR_RULES}\nClass: ${className}. Members: ${members.join(', ')}.\n${materials ? `Use only these class notes as your source:\n${materials.slice(0, 6000)}` : ''}`;
}

/** The built-in facilitator for schools without an AI key: a tutor hint, turned back to the group. */
export function demoFacilitator(policy: AiPolicy, message: string, flags: Flag[], asker: string, others: string[]): string {
  const hint = demoTutor(policy, message, flags);
  const next = others[0];
  const turn = next
    ? `${next}, how would you explain the first step to ${asker}? ${others[1] ? `${others[1]}, do you agree, or would you start somewhere else?` : `${asker}, see if that matches what you were thinking.`}`
    : `${asker}, try explaining your first step in the chat. Writing it out often shows where you're stuck.`;
  return `${hint}\n\n${turn}`;
}

const TOPIC_CODES: [RegExp, string][] = [
  [/discriminant/i, 'B1.3'],
  [/factor/i, 'B1.1'],
  [/quadratic|parabola/i, 'B1.2'],
  [/word problem|real.?life/i, 'B1.4'],
  [/slope/i, 'A2.1'],
  [/intercept|y = mx/i, 'A2.2'],
  [/system|substitut|elimination/i, 'A1.1'],
  [/trig|sin|cos|tan/i, 'C1.1'],
  [/equation|solve/i, 'A2.3'],
];

/** "Quiz me on…" in self-study: a fresh practice question on the topic, never an assigned one. */
export function demoPractice(message: string, seed: string): string | null {
  if (!/\b(quiz|test) me\b|practice (question|problem)|give me (a|one|another)/i.test(message)) return null;
  const code = TOPIC_CODES.find(([re]) => re.test(message))?.[1];
  if (!code || !hasGenerator(code)) return null;
  const q = generateQuestion(code, seed, 'practice');
  if (!q) return null;
  return `Here's one to try:\n\n**${q.prompt}**\n\nWork it out on paper, then tell me your first step and what you got. Want an easier or harder one after?`;
}

/** The instant (ISO, UTC) of a wall-clock time like 2026-12-21T23:59 in a time zone. */
export function zonedToUtc(local: string, tz: string): string {
  const guess = Date.parse(`${local}:00Z`);
  const shown = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  let t = guess - (shown(guess) - guess);
  t -= shown(t) - guess;
  return new Date(t).toISOString();
}
