// What an administrator decides and watches for the whole school: which parts of TeachAID are on, who goes in which
// class, and how the school is doing. Teachers set the AI level of their own classes here too.
import { FEATURES, isFeature } from '../features';
import type { AiMode, ClassAiLevel, FillMix, FillPlan, SchoolHealth } from '../shared';
import type { AppCtx } from './context';
import { HttpError, num, type ClassRow, type UserRow } from './core';
import { addDays } from './study';
import type { Timetable } from './timetable';

const MODES: AiMode[] = ['off', 'hints', 'tutor', 'open'];
const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const shuffled = <T>(xs: T[], rnd: () => number) => xs.map((x) => ({ x, r: rnd() })).sort((a, b) => a.r - b.r).map((x) => x.x);

// ---------- putting students in classes ----------
export interface FillSection {
  id: string;
  /** Places left after the students who stay. */
  room: number;
  /** How many are staying, and what they average. */
  staying: { score: number | null }[];
}
export interface FillStudent {
  id: string;
  score: number | null;
  /** Sections this student can't go in because another class of theirs meets then. */
  blocked: Set<string>;
}

/** Shares students out between sections of the same course. Nobody is dropped in a section that clashes for them. */
export function fillSections(students: FillStudent[], sections: FillSection[], mix: FillMix, rnd: () => number): { placed: Map<string, string>; left: Map<string, 'full' | 'clash'> } {
  const placed = new Map<string, string>();
  const left = new Map<string, 'full' | 'clash'>();
  const count = new Map(sections.map((s) => [s.id, 0]));
  const total = new Map(sections.map((s) => [s.id, s.staying.length]));
  const free = (s: FillSection) => s.room - count.get(s.id)!;
  const put = (st: FillStudent, s: FillSection) => {
    placed.set(st.id, s.id);
    count.set(s.id, count.get(s.id)! + 1);
    total.set(s.id, total.get(s.id)! + 1);
  };
  const open = (st: FillStudent) => sections.filter((s) => free(s) > 0 && !st.blocked.has(s.id));
  const miss = (st: FillStudent) => left.set(st.id, sections.some((s) => free(s) > 0) ? 'clash' : 'full');
  const smallest = (list: FillSection[]) => [...list].sort((a, b) => total.get(a.id)! - total.get(b.id)!)[0]!;
  const pool = shuffled(students, rnd);
  const marked = pool.filter((s) => s.score !== null).sort((a, b) => b.score! - a.score!);
  const unmarked = pool.filter((s) => s.score === null);

  if (mix === 'similar') {
    // The strongest fill the first section, and so on down. Each section takes an equal share, up to its limit.
    // Students with no marks are spread afterwards, on top of that share.
    const share = Math.ceil((sections.reduce((t, s) => t + s.staying.length, 0) + marked.length) / Math.max(1, sections.length));
    for (const st of marked) {
      const can = open(st);
      // When every share is used up, the students still to place are the lowest, so they join the last section.
      const s = can.find((x) => total.get(x.id)! < share) ?? can[can.length - 1];
      if (s) put(st, s);
      else miss(st);
    }
  } else if (mix === 'balanced') {
    // In order of marks, each student goes to the section that has had the fewest, then the lowest average so far.
    const sum = new Map(sections.map((s) => [s.id, s.staying.reduce((t, x) => t + (x.score ?? 0), 0)]));
    const seen = new Map(sections.map((s) => [s.id, s.staying.filter((x) => x.score !== null).length]));
    for (const st of marked) {
      const can = open(st);
      if (!can.length) {
        miss(st);
        continue;
      }
      const s = can.sort((a, b) => total.get(a.id)! - total.get(b.id)! || sum.get(a.id)! / Math.max(1, seen.get(a.id)!) - sum.get(b.id)! / Math.max(1, seen.get(b.id)!))[0]!;
      put(st, s);
      sum.set(s.id, sum.get(s.id)! + st.score!);
      seen.set(s.id, seen.get(s.id)! + 1);
    }
  }
  for (const st of mix === 'random' ? pool : unmarked) {
    const can = open(st);
    if (can.length) put(st, smallest(can));
    else miss(st);
  }
  return { placed, left };
}

export function registerSchoolControl(ctx: AppCtx, timetable: Timetable) {
  const { db, route, now } = ctx;

  // ---------- parts of TeachAID the school uses ----------
  route('GET', '/school/features', (c) => ({ off: ctx.featuresOff(ctx.requireAdmin(c).school_id) }));
  route('PUT', '/school/features', (c) => {
    const u = ctx.requireAdmin(c);
    if (!Array.isArray(c.body.off)) throw new HttpError(400, 'Pick what is on and off.');
    const asked = new Set((c.body.off as unknown[]).filter(isFeature));
    const off = FEATURES.filter((f) => asked.has(f.id)).map((f) => f.id);
    db.run('UPDATE schools SET features_off = ? WHERE id = ?', [JSON.stringify(off), u.school_id]);
    // Everyone signed in sees the menu change without reloading.
    for (const p of db.all<{ id: string }>('SELECT id FROM users WHERE school_id = ?', [u.school_id])) ctx.publish(p.id, 'features', { off });
    return { off };
  });

  // ---------- how much AI help a class gets ----------
  /** Open homework that was posted with another level. */
  const otherLevel = (classId: string) => Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignments WHERE class_id = ? AND status = 'published' AND kind != 'test' AND practice_for IS NULL AND (due_at IS NULL OR due_at > ?) AND ai_mode != ?", [classId, now(), ctx.classAi(classId).level])!.n);
  /** Only the people who teach the class. An administrator recommends a level and can see the one in use. */
  const picksLevel = (u: UserRow, k: ClassRow) => k.teacher_id === u.id || ctx.markingClassIds(u).includes(k.id);
  const levelView = (u: UserRow, k: ClassRow): ClassAiLevel & { openWork: number } => ({ ...ctx.classAi(k.id), canChange: picksLevel(u, k), openWork: otherLevel(k.id) });
  route('GET', '/classes/:id/ai-level', (c, [id]) => {
    const u = ctx.requireStaff(c);
    return levelView(u, ctx.teacherClass(u, id!));
  });
  route('PUT', '/classes/:id/ai-level', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    if (!picksLevel(u, k)) throw new HttpError(403, `${ctx.nameOf(k.teacher_id)} chooses the AI level for this class. You can change what the school recommends.`);
    const level = c.body.level === null ? '' : c.body.level;
    if (level !== '' && !MODES.includes(level as AiMode)) throw new HttpError(400, 'Pick a level.');
    db.tx(() => {
      db.run('UPDATE classes SET ai_level = ? WHERE id = ?', [level as string, k.id]);
      // Tests keep their own setting, and so does work that is already closed.
      if (c.body.openWork === true)
        db.run("UPDATE assignments SET ai_mode = ? WHERE class_id = ? AND status IN ('published', 'draft') AND kind != 'test' AND practice_for IS NULL AND (due_at IS NULL OR due_at > ?)", [ctx.classAi(k.id).level, k.id, now()]);
    });
    return levelView(u, k);
  });

  // ---------- filling classes ----------
  type Mark = { student_id: string; subject: string; avg: number };
  const scoresFor = (schoolId: string, subject: string) => {
    const by = new Map<string, number>();
    const rows = db.all<Mark>(
      `SELECT s.student_id, LOWER(k.subject) AS subject, AVG(g.final_percent) AS avg FROM grades g JOIN submissions s ON s.id = g.submission_id JOIN assignments a ON a.id = s.assignment_id JOIN classes k ON k.id = a.class_id
       WHERE k.school_id = ? AND NOT (g.needs_review = 1 AND g.status != 'reviewed') GROUP BY s.student_id, LOWER(k.subject)`,
      [schoolId],
    );
    const all = new Map<string, number[]>();
    for (const r of rows) all.set(r.student_id, [...(all.get(r.student_id) ?? []), r.avg]);
    for (const [sid, xs] of all) by.set(sid, xs.reduce((a, b) => a + b, 0) / xs.length);
    // Marks in the same subject say more than marks overall.
    if (subject) for (const r of rows) if (r.subject === subject.toLowerCase()) by.set(r.student_id, r.avg);
    return by;
  };
  const gradeOfStudent = (schoolId: string) => {
    const out = new Map<string, number>();
    for (const r of db.all<{ sid: string; grade: number; n: number }>('SELECT e.student_id AS sid, k.grade, COUNT(*) AS n FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.school_id = ? AND k.grade IS NOT NULL GROUP BY e.student_id, k.grade ORDER BY n, k.grade', [schoolId])) out.set(r.sid, r.grade);
    return out;
  };
  route('GET', '/school/fill-classes', (c) => {
    const u = ctx.requireAdmin(c);
    const grades = gradeOfStudent(u.school_id);
    const students = db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'student'", [u.school_id]);
    const levels = [...new Set(grades.values())].sort((a, b) => a - b).map((grade) => ({ grade, students: [...grades.values()].filter((g) => g === grade).length }));
    const inAny = new Set(db.all<{ s: string }>('SELECT DISTINCT e.student_id AS s FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.school_id = ?', [u.school_id]).map((r) => r.s));
    return {
      levels,
      noClass: students.filter((s) => !inAny.has(s.id)).length,
      everyone: students.length,
      classes: db.all<{ id: string; name: string; subject: string; grade: number | null; teacherName: string; students: number }>('SELECT k.id, k.name, k.subject, k.grade, t.name AS teacherName, (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = k.id) AS students FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.subject, k.name', [u.school_id]),
    };
  });
  route('POST', '/school/fill-classes', (c) => {
    const u = ctx.requireAdmin(c);
    const ids = [...new Set(Array.isArray(c.body.classIds) ? (c.body.classIds as unknown[]).map(String) : [])].slice(0, 20);
    if (!ids.length) throw new HttpError(400, 'Pick the classes to fill.');
    const targets = ids.map((id) => {
      const k = ctx.classFor(id);
      if (k.school_id !== u.school_id) throw new HttpError(404, 'Class not found.');
      return k;
    });
    const inTargets = new Map<string, string>();
    for (const k of targets) for (const s of ctx.studentsIn(k.id)) inTargets.set(s.id, k.id);

    // Saving sends back the plan that was shown, so what the office agreed to is what happens.
    if (c.body.plan && typeof c.body.plan === 'object') {
      const plan = Object.entries(c.body.plan as Record<string, unknown>).slice(0, 2000);
      let added = 0;
      let moved = 0;
      db.tx(() => {
        for (const [sid, to] of plan) {
          const k = targets.find((x) => x.id === to);
          if (!k || !db.get("SELECT 1 FROM users WHERE id = ? AND school_id = ? AND role = 'student'", [sid, u.school_id])) throw new HttpError(409, 'The class lists changed since this was made. Make the plan again.');
          const from = inTargets.get(sid);
          if (from === k.id) continue;
          if (from) {
            if (handedIn(from, sid)) throw new HttpError(409, 'A student has handed in work since this was made. Make the plan again.');
            db.run('DELETE FROM enrollments WHERE class_id = ? AND student_id = ?', [from, sid]);
            moved++;
          } else added++;
          ctx.enroll(k, sid);
          ctx.notify(sid, { kind: 'class', title: `You are in ${k.name}`, body: `${ctx.nameOf(k.teacher_id)}’s class.`, link: `class/${k.id}` });
        }
      });
      return { added, moved };
    }

    const mix: FillMix = c.body.mix === 'similar' || c.body.mix === 'random' ? c.body.mix : 'balanced';
    const max = Math.round(num(c.body, 'max', 30, 1, 60)!);
    const reshuffle = c.body.reshuffle === true;
    const who = String(c.body.who ?? 'everyone');
    const grades = gradeOfStudent(u.school_id);
    const inAny = new Set(db.all<{ s: string }>('SELECT DISTINCT e.student_id AS s FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.school_id = ?', [u.school_id]).map((r) => r.s));
    const everyone = db.all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role = 'student' ORDER BY name", [u.school_id]);
    const wanted = everyone.filter((s) => (who === 'everyone' ? true : who === 'none' ? !inAny.has(s.id) : grades.get(s.id) === Number(who)));
    const scores = scoresFor(u.school_id, targets.find((k) => k.subject)?.subject ?? '');
    const score = (id: string) => scores.get(id) ?? null;
    /** Anyone already in one of these classes stays, unless the office is starting over and they have no work there. */
    const stays = (id: string) => inTargets.has(id) && !(reshuffle && !handedIn(inTargets.get(id)!, id));
    const nameById = new Map(everyone.map((s) => [s.id, s.name]));
    const staying = new Map(targets.map((k) => [k.id, [...inTargets].filter(([sid, cid]) => cid === k.id && stays(sid)).map(([sid]) => sid)]));
    const toPlace = [...new Set([...wanted.map((s) => s.id), ...(reshuffle ? inTargets.keys() : [])])].filter((id) => !stays(id));
    if (!toPlace.length) throw new HttpError(400, 'Everyone you picked is already in one of these classes.');
    const clashOf = timetable.clashesFor(u.school_id, targets.map((k) => k.id));
    const { placed, left } = fillSections(
      toPlace.map((id) => ({ id, score: score(id), blocked: clashOf(id) })),
      targets.map((k) => ({ id: k.id, room: Math.max(0, max - staying.get(k.id)!.length), staying: staying.get(k.id)!.map((id) => ({ score: score(id) })) })),
      mix,
      Math.random,
    );
    const plan: FillPlan = {
      sections: targets.map((k) => {
        const people = [...staying.get(k.id)!.map((id) => ({ id, isNew: false })), ...[...placed].filter(([, to]) => to === k.id).map(([id]) => ({ id, isNew: inTargets.get(id) !== k.id }))];
        const marks = people.map((p) => score(p.id)).filter((x) => x !== null);
        return {
          classId: k.id,
          name: k.name,
          teacherName: ctx.nameOf(k.teacher_id),
          staying: people.filter((p) => !p.isNew).length,
          students: people.map((p) => ({ id: p.id, name: nameById.get(p.id) ?? '', average: score(p.id) === null ? null : round1(score(p.id)!), isNew: p.isNew })).sort((a, b) => a.name.localeCompare(b.name)),
          average: mean(marks),
          low: marks.length ? round1(Math.min(...marks)) : null,
          high: marks.length ? round1(Math.max(...marks)) : null,
        };
      }),
      left: [...left].map(([id, why]) => ({ id, name: nameById.get(id) ?? '', why: why === 'full' ? 'Every class is full.' : 'Has another class at the same time as every class with places left.' })),
      unmarked: toPlace.filter((id) => score(id) === null).length,
      tied: targets.length > 1 ? toPlace.filter((id) => targets.length - clashOf(id).size === 1).length : 0,
    };
    return plan;
  });
  const handedIn = (classId: string, studentId: string) => !!db.get('SELECT 1 FROM submissions s JOIN assignments a ON a.id = s.assignment_id WHERE a.class_id = ? AND s.student_id = ?', [classId, studentId]);

  // ---------- how the whole school is doing ----------
  type WorkRow = { cid: string; sid: string; due: string | null; done: string | null; p: number | null; waiting: number };
  route('GET', '/school/health', (c): SchoolHealth => {
    const u = ctx.requireAdmin(c);
    const at = now();
    const today = ctx.todayOf(u.id);
    const asked = Number(c.url.searchParams.get('grade'));
    const every = db.all<{ id: string; name: string; subject: string; grade: number | null; teacher_id: string }>('SELECT id, name, subject, grade, teacher_id FROM classes WHERE school_id = ?', [u.school_id]);
    const levels = [...new Set(every.map((k) => k.grade).filter((g) => g !== null))].sort((a, b) => a - b);
    const grade = levels.includes(asked) ? asked : null;
    const classes = new Map(every.filter((k) => grade === null || k.grade === grade).map((k) => [k.id, k]));
    const term = db.get<{ name: string; starts_on: string }>('SELECT name, starts_on FROM terms WHERE school_id = ? AND starts_on <= ? AND ends_on >= ? ORDER BY starts_on DESC', [u.school_id, today, today]);
    const since = term?.starts_on ?? addDays(today, -120);
    const members = db.all<{ cid: string; sid: string }>('SELECT e.class_id AS cid, e.student_id AS sid FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.school_id = ?', [u.school_id]).filter((m) => classes.has(m.cid));

    // The same rule as every class page: work that was due and never handed in counts as zero.
    const work = db
      .all<WorkRow>(
        `SELECT a.class_id AS cid, t.student_id AS sid, COALESCE(t.due_override, a.due_at) AS due,
           CASE WHEN s.revising = 1 OR s.submitted_at IS NOT NULL THEN COALESCE(s.first_submitted_at, s.submitted_at) END AS done,
           CASE WHEN g.needs_review = 1 AND g.status != 'reviewed' THEN NULL ELSE g.final_percent END AS p,
           CASE WHEN s.submitted_at IS NOT NULL AND (g.submission_id IS NULL OR (g.needs_review = 1 AND g.status != 'reviewed')) THEN 1 ELSE 0 END AS waiting
         FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id JOIN classes k ON k.id = a.class_id JOIN enrollments e ON e.class_id = k.id AND e.student_id = t.student_id
         LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = t.student_id LEFT JOIN grades g ON g.submission_id = s.id
         WHERE k.school_id = ? AND a.status = 'published' AND a.practice_for IS NULL AND t.excused = 0 AND a.published_at >= ?`,
        [u.school_id, since],
      )
      .filter((r) => classes.has(r.cid));
    const marks = work.flatMap((r) => {
      const missing = !r.done && !!r.due && r.due < at;
      const p = missing ? 0 : r.done ? r.p : null;
      return p === null ? [] : [{ cid: r.cid, sid: r.sid, p, day: (r.due && r.due < at ? r.due : (r.done ?? r.due)!).slice(0, 10), missing }];
    });
    const due = work.filter((r) => r.due && r.due < at).map((r) => ({ day: r.due!.slice(0, 10), ok: !!r.done && r.done <= r.due! }));
    const here = db
      .all<{ cid: string; day: string; ok: number; n: number }>("SELECT x.class_id AS cid, x.date AS day, SUM(CASE WHEN x.status IN ('present', 'late') THEN 1 ELSE 0 END) AS ok, COUNT(*) AS n FROM attendance x JOIN classes k ON k.id = x.class_id WHERE k.school_id = ? AND x.date >= ? GROUP BY x.class_id, x.date", [u.school_id, since])
      .filter((r) => classes.has(r.cid));
    const attendance = (list: typeof here) => {
      const n = list.reduce((t, r) => t + r.n, 0);
      return n ? round1((100 * list.reduce((t, r) => t + r.ok, 0)) / n) : null;
    };
    const share = (list: { ok: boolean }[]) => (list.length ? round1((100 * list.filter((x) => x.ok).length) / list.length) : null);
    // Each student counts once per class, however much work the class gets.
    const perSeat = (list: { cid: string; sid: string; p: number }[]) => {
      const seat = new Map<string, number[]>();
      for (const m of list) {
        const key = `${m.cid}|${m.sid}`;
        const row = seat.get(key);
        if (row) row.push(m.p);
        else seat.set(key, [m.p]);
      }
      return [...seat].map(([key, xs]) => ({ cid: key.split('|')[0]!, sid: key.split('|')[1]!, average: xs.reduce((a, b) => a + b, 0) / xs.length }));
    };
    const seats = perSeat(marks);
    const lately = addDays(today, -28);
    const earlier = addDays(today, -56);
    const inRange = (from: string, to: string) => (x: { day: string }) => x.day > from && x.day <= to;
    const change = (a: number | null, b: number | null) => (a === null || b === null ? null : round1(a - b));
    const seatMean = (list: typeof marks) => mean(perSeat(list).map((x) => x.average));

    const monday = addDays(today, 1 - ctx.weekdayOf(today));
    // Only finished weeks: one test handed back on a Monday would look like the whole week.
    const weeks = Array.from({ length: 10 }, (_, i) => addDays(monday, (i - 10) * 7))
      .filter((w) => addDays(w, 6) >= since)
      .map((week) => {
        const end = addDays(week, 6);
        const on = (x: { day: string }) => x.day >= week && x.day <= end;
        return { week, average: seatMean(marks.filter(on)), attendance: attendance(here.filter(on)), onTime: share(due.filter(on)) };
      });
    const subjectOf = (cid: string) => {
      const k = classes.get(cid)!;
      return k.subject.trim() || k.name.replace(/[\s,()-]*\b\d+\b.*$/, '').trim() || k.name;
    };
    const group = <K>(keyOf: (cid: string) => K | null) => {
      const keys = [...new Set([...classes.keys()].map(keyOf))].filter((x): x is NonNullable<typeof x> => x !== null);
      return keys.map((key) => {
        const mine = (x: { cid: string }) => keyOf(x.cid) === key;
        return {
          key,
          average: mean(seats.filter(mine).map((x) => x.average)),
          change: change(seatMean(marks.filter(mine).filter(inRange(lately, today))), seatMean(marks.filter(mine).filter(inRange(earlier, lately)))),
          attendance: attendance(here.filter(mine)),
          students: new Set(members.filter(mine).map((m) => m.sid)).size,
          classes: [...classes.keys()].filter((cid) => keyOf(cid) === key).length,
        };
      });
    };
    const byStudent = new Map<string, number[]>();
    for (const s of seats) byStudent.set(s.sid, [...(byStudent.get(s.sid) ?? []), s.average]);
    const averages = [...byStudent.values()].map((xs) => xs.reduce((a, b) => a + b, 0) / xs.length);
    const BANDS: [string, number, number][] = [['Below 50', -1, 50], ['50 to 59', 50, 60], ['60 to 69', 60, 70], ['70 to 79', 70, 80], ['80 to 100', 80, 101]];

    // Things the office can act on today. People are counted, never named.
    const attention: SchoolHealth['attention'] = [];
    const clock = new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: ctx.localTz(u.id) });
    const late = [...classes.keys()].filter((cid) => ctx.days.meetingsOn(cid, today).some((m) => m.ends <= clock) && members.some((m) => m.cid === cid) && !db.get('SELECT 1 FROM attendance WHERE class_id = ? AND date = ?', [cid, today]));
    const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;
    if (late.length) attention.push({ id: 'attendance', text: `${plural(late.length, 'class has', 'classes have')} not taken attendance today`, detail: 'The class is over and nobody was marked.', href: 'school/attendance', urgent: true });
    const clashing = timetable.clashCount(u);
    if (clashing) attention.push({ id: 'timetable', text: `The timetable has ${plural(clashing, 'clash', 'clashes')}`, detail: 'A teacher or a room is booked twice at the same time.', href: 'school/timetable', urgent: true });
    const weekAgo = new Date(Date.parse(at) - 7 * 864e5).toISOString();
    const waiting = work.filter((r) => r.waiting && r.done && r.done < weekAgo);
    if (waiting.length) {
      const teachers = new Set(waiting.map((r) => classes.get(r.cid)!.teacher_id)).size;
      attention.push({ id: 'grading', text: `${plural(waiting.length, 'piece of work has', 'pieces of work have')} waited over a week for a grade`, detail: `From ${plural(teachers, 'teacher', 'teachers')}.`, href: 'school/overview', urgent: false });
    }
    const subjects = group(subjectOf).map(({ key, ...x }) => ({ subject: key, ...x })).sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
    for (const s of [...subjects].filter((x) => x.change !== null && x.change <= -5).sort((a, b) => a.change! - b.change!).slice(0, 2)) attention.push({ id: `subject:${s.subject}`, text: `${s.subject} is down ${Math.abs(Math.round(s.change!))} points`, detail: 'Average over the last 4 weeks, compared with the 4 weeks before.', href: 'school/overview', urgent: false });
    const missing = new Map<string, number>();
    for (const m of marks) if (m.missing) missing.set(`${m.cid}|${m.sid}`, (missing.get(`${m.cid}|${m.sid}`) ?? 0) + 1);
    const support = new Set([...seats.filter((s) => s.average < 60).map((s) => s.sid), ...[...missing].filter(([, n]) => n >= 2).map(([key]) => key.split('|')[1]!)]).size;
    const students = new Set(members.map((m) => m.sid)).size;
    if (support) attention.push({ id: 'support', text: `${plural(support, 'student', 'students')} may need support`, detail: `Below 60% in a class, or two or more pieces of work overdue. That is ${students ? Math.round((100 * support) / students) : 0}% of students.`, href: 'school/overview', urgent: false });

    return {
      levels,
      grade,
      since,
      term: term?.name ?? '',
      totals: { students, classes: classes.size, teachers: new Set([...classes.values()].map((k) => k.teacher_id)).size },
      average: { now: mean(seats.map((s) => s.average)), change: change(seatMean(marks.filter(inRange(lately, today))), seatMean(marks.filter(inRange(earlier, lately)))) },
      attendance: { now: attendance(here), change: change(attendance(here.filter(inRange(lately, today))), attendance(here.filter(inRange(earlier, lately)))) },
      onTime: { now: share(due), change: change(share(due.filter(inRange(lately, today))), share(due.filter(inRange(earlier, lately)))) },
      weeks,
      subjects,
      byLevel: group((cid) => classes.get(cid)!.grade)
        .map(({ key, ...x }) => ({ grade: key, ...x }))
        .sort((a, b) => a.grade - b.grade),
      spread: BANDS.map(([label, from, to]) => ({ label, students: averages.filter((x) => x >= from && x < to).length })),
      attention,
    };
  });
}
