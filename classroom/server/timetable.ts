// The school timetable: the days and periods, the parts of the year, which class meets when, and filling it in
// without putting anyone in two places at once.
import { randomUUID } from 'node:crypto';
import type { BellPeriod, SchoolTimetable, TimetableClass, TimetableSlot, TimetableTerm } from '../shared';
import type { AppCtx } from './context';
import { HttpError, num, str, type Row, type UserRow } from './core';
import { weekdayOf } from './schoolDays';

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const overlaps = (a: { starts: string; ends: string }, b: { starts: string; ends: string }) => a.starts < b.ends && b.starts < a.ends;
const cleanRoom = (s: string) => s.toLowerCase().replace(/^room\s+/, '').trim();
export const sameRoom = (a: string, b: string) => !!cleanRoom(a) && cleanRoom(a) === cleanRoom(b);

// ---------- filling the timetable ----------
export interface FillClass {
  id: string;
  name: string;
  teacherId: string;
  /** Bits for the parts of the year it runs. Two classes can only clash when they share one. */
  mask: number;
  room: string;
  students: string[];
  grade?: number | null;
}
export interface Placed {
  classId: string;
  day: number;
  period: number;
}
/** What a try starts from: classes already on the timetable, which stay where they are. */
export interface FillInput {
  classes: FillClass[];
  days: number[];
  periods: number;
  /** How many times each class should meet over the whole cycle. */
  meets: number;
  /** Cells each class already has. Several for one class time that runs across periods. */
  kept: Placed[];
  /** How many separate times each class already meets. */
  had: Map<string, number>;
  rnd: () => number;
}

/** Tries a few orders and keeps the one that places the most. Nobody is ever put in two places at once. */
export function fillTimetable(input: FillInput): { placed: Placed[]; short: { classId: string; missing: number }[] } {
  const { classes, days, periods, meets, kept, had, rnd } = input;
  const byId = new Map(classes.map((k) => [k.id, k]));
  const load = new Map<string, number>();
  const add = (key: string) => load.set(key, (load.get(key) ?? 0) + 1);
  for (const k of classes) for (const who of [k.teacherId, ...k.students]) add(who);
  const inGrade = new Map<number, Set<string>>();
  for (const k of classes) if (typeof k.grade === 'number') inGrade.set(k.grade, new Set([...(inGrade.get(k.grade) ?? []), ...k.students]));
  // The classes that are hardest to place go first: those with the busiest people in them.
  const hard = (k: FillClass) => Math.max(load.get(k.teacherId) ?? 0, ...k.students.map((s) => load.get(s) ?? 0)) * 100 + k.students.length;
  const order = classes.map((k) => ({ k, h: hard(k) })).sort((a, b) => b.h - a.h);
  let best: { placed: Placed[]; short: { classId: string; missing: number }[]; gap: number } | null = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const busy = new Map<string, number[]>();
    const cell = (day: number, period: number) => days.indexOf(day) * periods + period;
    const whoIn = (k: FillClass) => [`t:${k.teacherId}`, ...(k.room ? [`r:${cleanRoom(k.room)}`] : []), ...k.students.map((s) => `s:${s}`)];
    const mark = (k: FillClass, at: number) => {
      for (const w of whoIn(k)) {
        const row = busy.get(w) ?? new Array<number>(days.length * periods).fill(0);
        row[at]! |= k.mask;
        busy.set(w, row);
      }
    };
    const used = new Map<string, Placed[]>();
    const filled = new Array<number>(days.length * periods).fill(0);
    // A class with nobody in it yet goes where most of its grade is free, so there is someone to fill it with.
    const away = (k: FillClass, at: number) => {
      const grade = k.students.length || typeof k.grade !== 'number' ? undefined : inGrade.get(k.grade);
      return grade?.size ? [...grade].filter((s) => (busy.get(`s:${s}`)?.[at] ?? 0) & k.mask).length / grade.size : 0;
    };
    for (const p of kept) {
      const k = byId.get(p.classId);
      if (!k || !days.includes(p.day)) continue;
      mark(k, cell(p.day, p.period));
      filled[cell(p.day, p.period)]! += 1;
      used.set(k.id, [...(used.get(k.id) ?? []), p]);
    }
    const placed: Placed[] = [];
    const count = new Map(had);
    const list = order.map((o) => ({ ...o, j: o.h * (1 + rnd() * attempt * 0.08) })).sort((a, b) => b.j - a.j);
    // One meeting each, round by round, so no class takes every good time before the others have any.
    for (let round = 0; round < meets; round++) {
      for (const { k } of list) {
        if ((count.get(k.id) ?? 0) > round) continue;
        const mine = used.get(k.id) ?? [];
        const rows = whoIn(k).map((w) => busy.get(w)).filter((x) => x !== undefined);
        let pick: { day: number; period: number } | null = null;
        let low = Infinity;
        // The first meeting goes to a time of day these people have free most days, so the class can keep it all week.
        const taken = mine.length ? [] : Array.from({ length: periods }, (_, period) => days.filter((day) => rows.some((r) => (r[cell(day, period)]! & k.mask) !== 0)).length / days.length);
        for (const day of days)
          for (let period = 0; period < periods; period++) {
            const at = cell(day, period);
            if (rows.some((r) => (r[at]! & k.mask) !== 0)) continue;
            const today = mine.filter((m) => m.day === day);
            // One meeting a day where that is possible, spread through the week, at the same time of day.
            const near = Math.min(3, ...mine.filter((m) => m.day !== day).map((m) => Math.abs(days.indexOf(m.day) - days.indexOf(day))));
            const score = today.length * 50 + (mine.length && !mine.some((m) => m.period === period) ? 4 : 0) - near + filled[at]! * 0.6 + away(k, at) * 30 + (taken[period] ?? 0) * 6 + rnd() * 0.5;
            if (score < low) {
              low = score;
              pick = { day, period };
            }
          }
        if (!pick) continue;
        const p = { classId: k.id, ...pick };
        placed.push(p);
        used.set(k.id, [...mine, p]);
        count.set(k.id, (count.get(k.id) ?? 0) + 1);
        mark(k, cell(p.day, p.period));
        filled[cell(p.day, p.period)]! += 1;
      }
    }
    const short = classes.map((k) => ({ classId: k.id, missing: Math.max(0, meets - (count.get(k.id) ?? 0)) })).filter((x) => x.missing > 0);
    const gap = short.reduce((t, x) => t + x.missing, 0);
    if (!best || gap < best.gap) best = { placed, short, gap };
    if (!gap) break;
  }
  return { placed: best!.placed, short: best!.short };
}

export function registerTimetable(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const bells = (schoolId: string): BellPeriod[] =>
    db.all<{ name: string; starts: string; ends: string; is_break: number }>('SELECT name, starts, ends, is_break FROM bell_periods WHERE school_id = ? ORDER BY ord', [schoolId]).map((b) => ({ name: b.name, starts: b.starts, ends: b.ends, isBreak: !!b.is_break }));
  const allSlots = (schoolId: string) =>
    db.all<TimetableSlot>(
      'SELECT k.id AS classId, k.name AS className, k.teacher_id AS teacherId, t.name AS teacherName, p.weekday, p.starts, p.ends, p.room, k.term_id AS termId FROM class_periods p JOIN classes k ON k.id = p.class_id JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY p.weekday, p.starts, k.name',
      [schoolId],
    );
  const termsOf = (schoolId: string) => db.all<TimetableTerm>('SELECT id, name, starts_on AS startsOn, ends_on AS endsOn FROM terms WHERE school_id = ? ORDER BY starts_on', [schoolId]);
  /** Which of the school's terms a class runs in, as bits. All year is every bit. */
  const maskOf = (terms: TimetableTerm[], termId: string | null) => {
    const t = terms.find((x) => x.id === termId);
    if (!t) return -1;
    return terms.reduce((m, x, i) => (x.startsOn <= t.endsOn && t.startsOn <= x.endsOn ? m | (1 << i) : m), 0);
  };
  const dayName = (u: UserRow, day: number) => ctx.days.daysOf(u.school_id, [day]).find((d) => d.day === day)?.label ?? `Day ${day}`;

  /** Two classes in one room, or one teacher in two places, at the same time in the same part of the year. */
  const clashes = (u: UserRow, slots: TimetableSlot[]) => {
    const terms = termsOf(u.school_id);
    const shown = ctx.days.daysOf(u.school_id, slots.map((s) => s.weekday));
    const known = new Set(shown.map((d) => d.day));
    const found = new Map<string, Set<number>>();
    const byDay = new Map<number, TimetableSlot[]>();
    for (const s of slots) byDay.set(s.weekday, [...(byDay.get(s.weekday) ?? []), s]);
    for (const list of byDay.values())
      list.forEach((a, i) => {
        for (const b of list.slice(i + 1)) {
          if (a.classId === b.classId || !overlaps(a, b) || !(maskOf(terms, a.termId) & maskOf(terms, b.termId))) continue;
          const [x, y] = [a.className, b.className].sort();
          const add = (text: string) => found.set(text, (found.get(text) ?? new Set<number>()).add(a.weekday));
          if (sameRoom(a.room, b.room)) add(`${x} and ${y} are both in ${a.room}`);
          if (a.teacherId === b.teacherId) add(`${a.teacherName} has ${x} and ${y} at the same time`);
        }
      });
    const out = [...found].map(([text, on]) => `${text}, ${on.size === shown.length && shown.length > 1 ? 'every day' : [...on].map((d) => dayName(u, d)).join(', ')}.`);
    const lost = [...new Set(slots.filter((s) => !known.has(s.weekday)).map((s) => s.className))];
    if (lost.length) out.push(`${lost.join(', ')}: some times are on a day this timetable no longer has. Give ${lost.length === 1 ? 'it' : 'them'} new times.`);
    return out;
  };

  route('GET', '/timetable', (c) => {
    const u = ctx.requireUser(c);
    const all = allSlots(u.school_id);
    const mine = new Set(ctx.staffClassIds(u));
    const slots = u.role === 'student' ? all.filter((s) => ctx.isEnrolled(s.classId, u.id)) : all.filter((s) => (u.role === 'admin' ? s.teacherId === u.id : mine.has(s.classId)));
    const today = ctx.todayOf(u.id);
    // Only the parts of the year someone has different classes in are worth a menu.
    const terms = termsOf(u.school_id).filter((t) => slots.some((s) => s.termId === t.id));
    return {
      bells: bells(u.school_id),
      slots,
      days: ctx.days.daysOf(u.school_id, slots.map((s) => s.weekday)),
      terms,
      today: ctx.days.dayOf(u.school_id, today),
      closed: ctx.days.closedOn(u.school_id, today)?.name ?? '',
    };
  });

  const classesOf = (schoolId: string): TimetableClass[] =>
    db.all<TimetableClass>(
      'SELECT k.id, k.name, k.subject, k.grade, k.teacher_id AS teacherId, t.name AS teacherName, k.term_id AS termId, (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = k.id) AS students FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.name',
      [schoolId],
    );
  const fillClasses = (schoolId: string, slots: TimetableSlot[]): FillClass[] => {
    const terms = termsOf(schoolId);
    const inClass = new Map<string, string[]>();
    for (const e of db.all<{ class_id: string; student_id: string }>('SELECT e.class_id, e.student_id FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.school_id = ?', [schoolId])) inClass.set(e.class_id, [...(inClass.get(e.class_id) ?? []), e.student_id]);
    return classesOf(schoolId).map((k) => ({ id: k.id, name: k.name, teacherId: k.teacherId, mask: maskOf(terms, k.termId), room: slots.find((s) => s.classId === k.id && s.room)?.room ?? '', students: inClass.get(k.id) ?? [], grade: k.grade }));
  };
  /** How often each class can meet and still leave the busiest student and teacher without a clash. */
  const suggest = (classes: FillClass[], cells: number, days: number) => {
    const load = new Map<string, number[]>();
    const add = (who: string, mask: number) => {
      const row = load.get(who) ?? new Array<number>(8).fill(0);
      for (let i = 0; i < 8; i++) if (mask & (1 << i)) row[i]! += 1;
      load.set(who, row);
    };
    for (const k of classes) {
      add(`t:${k.teacherId}`, k.mask);
      for (const s of k.students) add(`s:${s}`, k.mask);
    }
    const most = Math.max(1, ...[...load.values()].flat());
    return Math.max(1, Math.min(days, Math.floor(cells / most)));
  };
  const view = (u: UserRow): SchoolTimetable => {
    const slots = allSlots(u.school_id);
    const b = bells(u.school_id);
    const days = ctx.days.daysOf(u.school_id, slots.map((s) => s.weekday));
    const today = ctx.todayOf(u.id);
    const day = ctx.days.dayOf(u.school_id, today);
    return {
      bells: b,
      days,
      slots,
      clashes: clashes(u, slots),
      classes: classesOf(u.school_id),
      teachers: db.all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != '' ORDER BY name", [u.school_id]),
      terms: termsOf(u.school_id),
      cycle: ctx.days.cycleOf(u.school_id),
      todayIs: day === null ? '' : dayName(u, day),
      closures: ctx.days.closures(u.school_id),
      suggestedMeets: suggest(fillClasses(u.school_id, slots), b.filter((x) => !x.isBreak).length * Math.max(5, ctx.days.cycleOf(u.school_id).days || 5), ctx.days.cycleOf(u.school_id).days || 5),
    };
  };
  route('GET', '/school/timetable', (c) => view(ctx.requireAdmin(c)));
  route('PUT', '/school/bells', (c) => {
    const u = ctx.requireAdmin(c);
    const list = (Array.isArray(c.body.bells) ? (c.body.bells as Row[]) : []).slice(0, 20).map((b) => {
      if (!isTime(b.starts) || !isTime(b.ends) || b.ends <= b.starts) throw new HttpError(400, 'Each period needs a start and a later end.');
      return { name: str(b, 'name', { max: 40 }), starts: b.starts, ends: b.ends, isBreak: b.isBreak === true };
    });
    list.sort((a, b) => a.starts.localeCompare(b.starts));
    if (list.some((b, i) => i > 0 && overlaps(list[i - 1]!, b))) throw new HttpError(400, 'Two periods overlap.');
    const before = bells(u.school_id);
    db.tx(() => {
      db.run('DELETE FROM bell_periods WHERE school_id = ?', [u.school_id]);
      list.forEach((b, i) => db.run('INSERT INTO bell_periods (school_id, ord, name, starts, ends, is_break) VALUES (?, ?, ?, ?, ?, ?)', [u.school_id, i, b.name, b.starts, b.ends, b.isBreak ? 1 : 0]));
      // A period that keeps its name takes its classes along to the new time.
      for (const old of before) {
        const to = list.filter((b) => b.name === old.name);
        if (to.length !== 1 || before.filter((b) => b.name === old.name).length !== 1 || (to[0]!.starts === old.starts && to[0]!.ends === old.ends)) continue;
        db.run("UPDATE class_periods SET starts = 'm' || ?, ends = ? WHERE starts = ? AND ends = ? AND class_id IN (SELECT id FROM classes WHERE school_id = ?)", [to[0]!.starts, to[0]!.ends, old.starts, old.ends, u.school_id]);
      }
      db.run("UPDATE class_periods SET starts = substr(starts, 2) WHERE starts LIKE 'm%'");
    });
    return list;
  });
  /** The shape of the year: a normal week or a cycle of days, and the days with no school. */
  route('PUT', '/school/calendar', (c) => {
    const u = ctx.requireAdmin(c);
    if (c.body.cycleDays !== undefined) {
      const n = Math.round(num(c.body, 'cycleDays', 0, 0, 10)!);
      if (n === 1) throw new HttpError(400, 'A cycle needs at least two days.');
      const start = c.body.cycleStart;
      if (n && (!isDate(start) || weekdayOf(start) > 5)) throw new HttpError(400, 'Pick the weekday that is Day 1.');
      db.run('UPDATE schools SET cycle_days = ?, cycle_start = ? WHERE id = ?', [n, n ? (start as string) : '', u.school_id]);
    }
    if (Array.isArray(c.body.closures)) {
      const list = (c.body.closures as Row[]).slice(0, 60).map((x) => {
        const name = str(x, 'name', { max: 60 });
        const endsOn = x.endsOn || x.startsOn;
        if (!isDate(x.startsOn) || !isDate(endsOn) || endsOn < x.startsOn) throw new HttpError(400, `${name}: give a first day and a last day, in that order.`);
        return { name, startsOn: x.startsOn, endsOn };
      });
      db.tx(() => {
        db.run('DELETE FROM no_school WHERE school_id = ?', [u.school_id]);
        for (const x of list) db.run('INSERT INTO no_school (id, school_id, name, starts_on, ends_on) VALUES (?, ?, ?, ?, ?)', [randomUUID(), u.school_id, x.name, x.startsOn, x.endsOn]);
      });
    }
    return view(u);
  });
  const ownClass = (u: UserRow, id: string) => {
    const k = ctx.classFor(id);
    if (k.school_id !== u.school_id) throw new HttpError(404, 'Class not found.');
    return k;
  };
  const termIn = (u: UserRow, v: unknown) => {
    if (v === null || v === '' || v === undefined) return null;
    const t = termsOf(u.school_id).find((x) => x.id === v);
    if (!t) throw new HttpError(400, 'That part of the year is no longer on the list.');
    return t.id;
  };
  /** Adds a class for a teacher, so the office can build the year before anyone signs in. */
  route('POST', '/school/classes', (c) => {
    const u = ctx.requireAdmin(c);
    const teacherId = str(c.body, 'teacherId', { max: 64 });
    if (!db.get("SELECT 1 FROM users WHERE id = ? AND school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [teacherId, u.school_id])) throw new HttpError(400, 'Pick a teacher from your school.');
    const names = [...new Set(str(c.body, 'names', { max: 2000 }).split('\n').map((x) => x.trim().slice(0, 100)).filter(Boolean))].slice(0, 30);
    const subject = str(c.body, 'subject', { optional: true, max: 60 });
    const termId = termIn(u, c.body.termId);
    const made = names.map((name) => ({ id: randomUUID(), name }));
    db.tx(() => {
      for (const k of made) db.run('INSERT INTO classes (id, school_id, teacher_id, name, subject, join_code, created_at, grade, term_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [k.id, u.school_id, teacherId, k.name, subject, ctx.joinCode(), now(), ctx.guessGrade(k.name), termId]);
    });
    if (teacherId !== u.id) ctx.notify(teacherId, { kind: 'class', title: made.length === 1 ? `New class: ${made[0]!.name}` : `${made.length} new classes`, body: made.map((k) => k.name).join(', ').slice(0, 200), link: made.length === 1 ? `class/${made[0]!.id}` : '' });
    return { classes: made };
  });
  /**
   * Sets when a class meets. `meets` lists every time and can differ from day to day. `period` with `days` puts the
   * class in one period on the days picked. Either way it replaces what was there.
   */
  route('PUT', '/school/timetable/:id', (c, [id]) => {
    const u = ctx.requireAdmin(c);
    const k = ownClass(u, id!);
    const last = ctx.days.cycleOf(u.school_id).days || 7;
    if (c.body.termId !== undefined) db.run('UPDATE classes SET term_id = ? WHERE id = ?', [termIn(u, c.body.termId), k.id]);
    let list: { day: number; starts: string; ends: string; room: string }[] | null = null;
    if (Array.isArray(c.body.meets)) {
      list = (c.body.meets as Row[]).slice(0, 60).map((m) => {
        const day = Number(m.day);
        if (!Number.isInteger(day) || day < 1 || day > last || !isTime(m.starts) || !isTime(m.ends) || m.ends <= m.starts) throw new HttpError(400, 'Each class time needs a day, a start and a later end.');
        return { day, starts: m.starts, ends: m.ends, room: str(m, 'room', { optional: true, max: 30 }) };
      });
      const twice = list.find((a, i) => list!.slice(i + 1).some((b) => a.day === b.day && overlaps(a, b)));
      if (twice) throw new HttpError(400, `${k.name} is already on then.`);
    } else if (c.body.period !== undefined) {
      const bell = bells(u.school_id)[Number(c.body.period)];
      if (!bell) throw new HttpError(400, 'Pick a period.');
      const days = Array.isArray(c.body.days) ? [...new Set((c.body.days as unknown[]).map(Number))].filter((d) => d >= 1 && d <= last) : [];
      if (!days.length) throw new HttpError(400, 'Pick at least one day.');
      const room = str(c.body, 'room', { optional: true, max: 30 });
      list = days.map((day) => ({ day, starts: bell.starts, ends: bell.ends, room }));
    }
    if (list)
      db.tx(() => {
        db.run('DELETE FROM class_periods WHERE class_id = ?', [k.id]);
        for (const m of list) db.run('INSERT INTO class_periods (id, class_id, weekday, starts, ends, room) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), k.id, m.day, m.starts, m.ends, m.room]);
      });
    return { clashes: clashes(u, allSlots(u.school_id)) };
  });
  /** Fills the timetable without clashes. Shows the plan first; the same plan is sent back to save it. */
  route('POST', '/school/timetable/fill', (c) => {
    const u = ctx.requireAdmin(c);
    const periods = bells(u.school_id).filter((b) => !b.isBreak);
    if (!periods.length) throw new HttpError(400, 'Set up the periods in the school day first.');
    const all = allSlots(u.school_id);
    const startOver = c.body.startOver === true;
    if (Array.isArray(c.body.save)) {
      const days = new Set(ctx.days.daysOf(u.school_id).map((d) => d.day));
      const rows = (c.body.save as Row[]).slice(0, 5000).map((m) => {
        const k = ownClass(u, String(m.classId));
        const p = periods.find((b) => b.starts === m.starts && b.ends === m.ends);
        if (!p || !days.has(Number(m.weekday))) throw new HttpError(409, 'The periods changed since this was made. Fill the timetable again.');
        return { classId: k.id, day: Number(m.weekday), starts: p.starts, ends: p.ends, room: str(m, 'room', { optional: true, max: 30 }) };
      });
      db.tx(() => {
        if (startOver) db.run('DELETE FROM class_periods WHERE class_id IN (SELECT id FROM classes WHERE school_id = ?)', [u.school_id]);
        for (const m of rows) db.run('INSERT INTO class_periods (id, class_id, weekday, starts, ends, room) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), m.classId, m.day, m.starts, m.ends, m.room]);
      });
      return { saved: rows.length };
    }
    const days = ctx.days.daysOf(u.school_id).map((d) => d.day);
    const meets = Math.round(num(c.body, 'meets', 1, 1, days.length * 2)!);
    const classes = fillClasses(u.school_id, all);
    if (!classes.length) throw new HttpError(400, 'Add your classes first.');
    const keep = startOver ? [] : all;
    const had = new Map<string, number>();
    for (const s of keep) had.set(s.classId, (had.get(s.classId) ?? 0) + 1);
    const kept = keep.flatMap((s) => periods.flatMap((p, i) => (overlaps(p, s) ? [{ classId: s.classId, day: s.weekday, period: i }] : [])));
    const out = fillTimetable({ classes, days, periods: periods.length, meets, kept, had, rnd: Math.random });
    const byId = new Map(classesOf(u.school_id).map((k) => [k.id, k]));
    const slots = out.placed.map((p): TimetableSlot => {
      const k = byId.get(p.classId)!;
      return { classId: k.id, className: k.name, teacherId: k.teacherId, teacherName: k.teacherName, weekday: p.day, starts: periods[p.period]!.starts, ends: periods[p.period]!.ends, room: classes.find((x) => x.id === k.id)!.room, termId: k.termId };
    });
    return { slots, short: out.short.map((x) => ({ name: byId.get(x.classId)!.name, missing: x.missing })), classes: new Set(slots.map((s) => s.classId)).size };
  });
  // Days with no school show on everyone's calendar.
  ctx.addCalendar((u, from, to) =>
    ctx.days.closures(u.school_id).flatMap((x) => {
      const out = [];
      for (let t = Date.parse(`${x.startsOn}T12:00:00Z`); t <= Date.parse(`${x.endsOn}T12:00:00Z`); t += 864e5) {
        const at = new Date(t).toISOString();
        if (at >= from && at < to && weekdayOf(at.slice(0, 10)) <= 5) out.push({ id: `closed:${x.id}:${at.slice(0, 10)}`, type: 'event' as const, title: x.name, classId: '', className: '', at, allDay: true, kind: 'no_school', link: 'calendar', status: '' });
      }
      return out;
    }),
  );
  return {
    bells,
    allSlots,
    clashCount: (u: UserRow) => clashes(u, allSlots(u.school_id)).length,
    /** For each student, which of these classes meet while another class of theirs does. */
    clashesFor: (schoolId: string, targets: string[]) => {
      const slots = allSlots(schoolId);
      const terms = termsOf(schoolId);
      const hits = new Map<string, Set<string>>();
      for (const t of targets)
        for (const a of slots.filter((s) => s.classId === t))
          for (const b of slots) if (!targets.includes(b.classId) && a.weekday === b.weekday && overlaps(a, b) && maskOf(terms, a.termId) & maskOf(terms, b.termId)) hits.set(b.classId, (hits.get(b.classId) ?? new Set<string>()).add(t));
      return (studentId: string) => {
        const out = new Set<string>();
        for (const [cid, blocked] of hits) if (ctx.isEnrolled(cid, studentId)) for (const t of blocked) out.add(t);
        return out;
      };
    },
  };
}
export type Timetable = ReturnType<typeof registerTimetable>;
