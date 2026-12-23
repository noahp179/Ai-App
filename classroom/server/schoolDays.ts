// Which timetable day a date is, and when a class meets on it. Schools run a normal week or a cycle (Day 1 to Day N)
// that skips weekends and days with no school, and a class can run all year or for one term.
import type { Db } from '../../src/core/db/database';
import type { TimetableDay } from '../shared';

export interface Closure {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
}
export interface Meeting {
  weekday: number;
  starts: string;
  ends: string;
  room: string;
}

const WEEK = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const weekdayOf = (date: string) => ((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const next = (date: string, n = 1) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export function schoolDays(db: Db) {
  const cycleOf = (schoolId: string) => {
    const s = db.get<{ cycle_days: number; cycle_start: string }>('SELECT cycle_days, cycle_start FROM schools WHERE id = ?', [schoolId]);
    return { days: s?.cycle_days ?? 0, start: s?.cycle_start ?? '' };
  };
  const closures = (schoolId: string): Closure[] => db.all<Closure>('SELECT id, name, starts_on AS startsOn, ends_on AS endsOn FROM no_school WHERE school_id = ? ORDER BY starts_on', [schoolId]);
  const closedOn = (schoolId: string, date: string) => closures(schoolId).find((x) => x.startsOn <= date && date <= x.endsOn) ?? null;

  /** The timetable day a date falls on: 1 for Monday, or 1 for Day 1. Null when there is no school. */
  const dayOf = (schoolId: string, date: string): number | null => {
    const cycle = cycleOf(schoolId);
    const off = closures(schoolId);
    const closed = (d: string) => off.some((x) => x.startsOn <= d && d <= x.endsOn);
    if (closed(date)) return null;
    if (!cycle.days) return weekdayOf(date);
    const open = (d: string) => weekdayOf(d) <= 5 && !closed(d);
    if (!open(date) || !cycle.start) return null;
    // School days from the start of the cycle to this date. Four years either way is as far as a timetable reaches.
    let n = 0;
    const back = date < cycle.start;
    for (let d = cycle.start, i = 0; d !== date && i < 1500; d = next(d, back ? -1 : 1), i++) if (open(back ? next(d, -1) : d)) n += back ? -1 : 1;
    return ((n % cycle.days) + cycle.days) % cycle.days + 1;
  };
  /** The days across the top of the timetable. A normal week shows Saturday and Sunday only when a class meets then. */
  const daysOf = (schoolId: string, used: number[] = []): TimetableDay[] => {
    const cycle = cycleOf(schoolId);
    if (cycle.days) return Array.from({ length: cycle.days }, (_, i) => ({ day: i + 1, label: `Day ${i + 1}`, short: `Day ${i + 1}` }));
    return WEEK.slice(1)
      .map((label, i) => ({ day: i + 1, label, short: label.slice(0, 3) }))
      .filter((d) => d.day <= 5 || used.includes(d.day));
  };
  const runsOn = (classId: string, date: string) => {
    const t = db.get<{ starts_on: string; ends_on: string }>('SELECT t.starts_on, t.ends_on FROM classes k JOIN terms t ON t.id = k.term_id WHERE k.id = ?', [classId]);
    return !t || (t.starts_on <= date && date <= t.ends_on);
  };
  /** When a class meets on a date, in order. Empty on days off and outside the class's term. */
  const meetingsOn = (classId: string, date: string): Meeting[] => {
    const k = db.get<{ school_id: string }>('SELECT school_id FROM classes WHERE id = ?', [classId]);
    const day = k ? dayOf(k.school_id, date) : null;
    if (day === null || !runsOn(classId, date)) return [];
    return db.all<Meeting>('SELECT weekday, starts, ends, room FROM class_periods WHERE class_id = ? AND weekday = ? ORDER BY starts', [classId, day]);
  };
  /** The dates a class meets between two days, both included. A class with no times yet counts every school day. */
  const classDates = (classId: string, from: string, to: string): string[] => {
    const k = db.get<{ school_id: string }>('SELECT school_id FROM classes WHERE id = ?', [classId])!;
    const days = new Set(db.all<{ weekday: number }>('SELECT DISTINCT weekday FROM class_periods WHERE class_id = ?', [classId]).map((p) => p.weekday));
    const out: string[] = [];
    for (let d = from; d <= to && out.length < 200; d = next(d)) {
      const day = dayOf(k.school_id, d);
      if (day !== null && runsOn(classId, d) && (days.size ? days.has(day) : weekdayOf(d) <= 5)) out.push(d);
    }
    return out;
  };
  return { cycleOf, closures, closedOn, dayOf, daysOf, meetingsOn, classDates };
}
export type SchoolDays = ReturnType<typeof schoolDays>;
