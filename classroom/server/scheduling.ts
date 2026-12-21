// Calendar helpers: the iCal feed, per-day workload, and the auto-scheduler that spreads
// assignments over the least busy school days. Pure functions, so they are easy to test.

export interface FeedItem {
  uid: string;
  title: string;
  description: string;
  /** ISO time. All-day items use only the date part. */
  at: string;
  allDay: boolean;
  url: string;
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
const icsTime = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDate = (iso: string) => iso.slice(0, 10).replace(/-/g, '');

/** Lines longer than 75 bytes must be folded (RFC 5545). */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 73) {
    out.push(rest.slice(0, 73));
    rest = ` ${rest.slice(73)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

export function buildIcs(calendarName: string, items: FeedItem[], stamp: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TeachAID//Classroom//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(calendarName)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H'];
  for (const it of items) {
    lines.push('BEGIN:VEVENT', `UID:${it.uid}@teachaid`, `DTSTAMP:${icsTime(stamp)}`);
    if (it.allDay) {
      const next = new Date(Date.parse(`${it.at.slice(0, 10)}T00:00:00Z`) + 864e5).toISOString();
      lines.push(`DTSTART;VALUE=DATE:${icsDate(it.at)}`, `DTEND;VALUE=DATE:${icsDate(next)}`);
    } else {
      lines.push(`DTSTART:${icsTime(it.at)}`, `DTEND:${icsTime(it.at)}`);
    }
    lines.push(`SUMMARY:${icsText(it.title)}`);
    if (it.description) lines.push(`DESCRIPTION:${icsText(it.description)}`);
    if (it.url) lines.push(`URL:${it.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** The local calendar date (YYYY-MM-DD) of an ISO time, for a UTC offset in minutes as JavaScript's getTimezoneOffset gives it. */
export function localDate(iso: string, tzOffsetMin: number): string {
  return new Date(Date.parse(iso) - tzOffsetMin * 60_000).toISOString().slice(0, 10);
}

export interface DayLoad {
  date: string;
  /** Work due that day for students in this class, across all of their classes. */
  due: number;
  tests: number;
  /** A no-school day or a weekend. */
  blocked: boolean;
  reason: string;
  titles: string[];
}

export interface LoadItem {
  /** ISO due time or event time. */
  at: string;
  title: string;
  kind: 'homework' | 'practice' | 'test' | 'event' | 'no_school';
  /** How many of the class's students it affects. */
  students: number;
}

/** Builds a day-by-day load for `days` days from `fromDate` (YYYY-MM-DD, local). */
export function dayLoads(fromDate: string, days: number, items: LoadItem[], classSize: number, tzOffsetMin: number): DayLoad[] {
  const out: DayLoad[] = [];
  const start = Date.parse(`${fromDate}T00:00:00Z`);
  const byDate = new Map<string, LoadItem[]>();
  for (const it of items) {
    const d = localDate(it.at, tzOffsetMin);
    byDate.set(d, [...(byDate.get(d) ?? []), it]);
  }
  for (let i = 0; i < days; i++) {
    const date = new Date(start + i * 864e5).toISOString().slice(0, 10);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const list = byDate.get(date) ?? [];
    const noSchool = list.find((x) => x.kind === 'no_school');
    const size = Math.max(1, classSize);
    out.push({
      date,
      // Count work in "whole-class equivalents", so one individual review set doesn't look like a full assignment.
      due: Math.round(list.filter((x) => x.kind !== 'no_school' && x.kind !== 'event').reduce((s, x) => s + Math.min(1, x.students / size), 0) * 10) / 10,
      tests: list.filter((x) => x.kind === 'test').length,
      blocked: dow === 0 || dow === 6 || !!noSchool,
      reason: noSchool ? noSchool.title : dow === 0 || dow === 6 ? 'Weekend' : '',
      titles: list.map((x) => x.title),
    });
  }
  return out;
}

/** The least busy open school day, preferring earlier days and days without tests. */
export function suggestDay(loads: DayLoad[], isTest = false): string | null {
  let best: DayLoad | null = null;
  let bestScore = Infinity;
  loads.forEach((d, i) => {
    if (d.blocked) return;
    // Tests weigh more, and a test on a day with another test is avoided hardest.
    const score = d.due + d.tests * (isTest ? 3 : 1.5) + i * 0.08;
    if (score < bestScore) {
      bestScore = score;
      best = d;
    }
  });
  return (best as DayLoad | null)?.date ?? null;
}

export interface PlanInput {
  id: string;
  title: string;
  kind: 'homework' | 'practice' | 'test';
}

/**
 * Spreads assignments in order across the window, one slot each, each on the least busy open day
 * in its slot, and posts each one `postDaysBefore` school days before it is due.
 */
export function planSchedule(items: PlanInput[], loads: DayLoad[], postDaysBefore: number): { id: string; dueDate: string; postDate: string }[] {
  if (!items.length) return [];
  const open = loads.filter((d) => !d.blocked);
  if (!open.length) return [];
  const extra = new Map<string, number>();
  const plan: { id: string; dueDate: string; postDate: string }[] = [];
  const slot = open.length / items.length;
  items.forEach((it, i) => {
    const from = Math.floor(i * slot);
    const to = Math.max(from + 1, Math.floor((i + 1) * slot));
    const window = open.slice(from, to).map((d) => ({ ...d, due: d.due + (extra.get(d.date) ?? 0) }));
    const due = suggestDay(window, it.kind === 'test') ?? open[from]!.date;
    extra.set(due, (extra.get(due) ?? 0) + 1);
    const idx = loads.findIndex((d) => d.date === due);
    let post = idx;
    let n = postDaysBefore;
    while (post > 0 && n > 0) {
      post--;
      if (!loads[post]!.blocked) n--;
    }
    plan.push({ id: it.id, dueDate: due, postDate: loads[Math.max(0, post)]!.date });
  });
  return plan;
}
