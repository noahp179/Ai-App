// Late work rules and quiet hours: the arithmetic, kept free of the database so it is easy to test.
import type { LatePolicy, QuietHours } from '../shared';
import { addDays, localDate, zonedToUtc } from './study';

const DAY = 86_400_000;

export const DEFAULT_LATE: LatePolicy = { on: false, graceDays: 1, perDay: 5, max: 20 };
export const DEFAULT_QUIET: QuietHours = { on: false, from: '17:00', to: '08:00', weekends: true };

function parse<T extends object>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}
export const parseLate = (raw: string | null | undefined): LatePolicy => parse(raw, DEFAULT_LATE);
export const parseQuiet = (raw: string | null | undefined): QuietHours => parse(raw, DEFAULT_QUIET);

/** Whole or part days past the due date (10 minutes late is 1 day late). */
export function daysLate(dueAt: string | null, submittedAt: string | null): number {
  if (!dueAt || !submittedAt) return 0;
  return Math.max(0, Math.ceil((Date.parse(submittedAt) - Date.parse(dueAt)) / DAY));
}
/** Percent points taken off for handing in this many days late. */
export function latePenalty(p: LatePolicy, days: number): number {
  if (!p.on) return 0;
  return Math.min(p.max, Math.max(0, days - p.graceDays) * p.perDay);
}
/** The rule in one sentence, for students and parents. */
export function lateRuleText(p: LatePolicy): string {
  if (!p.on) return '';
  const grace = p.graceDays ? `You have ${p.graceDays} grace day${p.graceDays === 1 ? '' : 's'}. After that, late` : 'Late';
  return `${grace} work loses ${p.perDay}% per day, up to ${p.max}%.`;
}

const weekend = (date: string) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

/** When a message sent now should reach someone with these quiet hours, or null when it can go straight through. */
export function heldUntil(q: QuietHours, at: string, tz: string): string | null {
  if (!q.on || q.from === q.to) return null;
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const today = localDate(at, tz);
  const hm = time(at);
  const overnight = q.from > q.to;
  const quietNow = (q.weekends && weekend(today)) || (overnight ? hm >= q.from || hm < q.to : hm >= q.from && hm < q.to);
  if (!quietNow) return null;
  // The next end of quiet hours, skipping the weekend when it counts as quiet.
  let day = hm < q.to ? today : addDays(today, 1);
  while (q.weekends && weekend(day)) day = addDays(day, 1);
  return zonedToUtc(`${day}T${q.to}`, tz);
}
