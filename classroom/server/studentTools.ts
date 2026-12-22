// Round 16, for students: reminder choices, big projects in small steps, anonymous lesson feedback, the volunteer
// hours log and the AI literacy course.
import { randomBytes, randomUUID } from 'node:crypto';
import { LITERACY } from '../literacy';
import type { CalendarItem, FeedbackRequest, ReminderGroup, ReminderHow, ReminderPrefs, VolunteerEntry, WorkStep } from '../shared';
import { callModel } from './ai';
import type { AppCtx } from './context';
import { HttpError, num, str, type AssignmentRow, type Row } from './core';
import { DEFAULT_QUIET, heldUntil } from './late';
import { addDays, localDate, zonedToUtc } from './study';

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

// ---------- reminders ----------
export const LEADS = [72, 48, 24, 12, 3, 1];
const GROUPS: ReminderGroup[] = ['work', 'marks', 'class', 'messages', 'study', 'clubs'];
/** Which switch a notification belongs to. Anything not listed (safety, emergencies, absences, buses) can't be turned off. */
const GROUP_OF: Record<string, ReminderGroup> = {
  assigned: 'work', due_soon: 'work', late: 'work', extended: 'work', excused: 'work', practice: 'work', step: 'work', project: 'work',
  graded: 'marks', report: 'marks', badge: 'marks',
  post: 'class', note: 'class', event: 'class', class: 'class', announcement: 'class', survey: 'class', office: 'class', feedback: 'class', form: 'class', interview: 'class',
  message: 'messages', digest: 'marks', alert: 'work', lunch: 'class', invite: 'class',
  study: 'study', flashcards: 'study', reminder: 'study', challenge: 'study', group: 'study', peer: 'study', review: 'study', test_prep: 'study',
  club: 'clubs',
};
export const DEFAULT_REMINDERS: ReminderPrefs = { leads: [24], how: { work: 'popup', marks: 'popup', class: 'popup', messages: 'popup', study: 'popup', clubs: 'popup' }, quiet: DEFAULT_QUIET };
export function parseReminders(raw: string | null | undefined): ReminderPrefs {
  try {
    const p = raw ? (JSON.parse(raw) as Partial<ReminderPrefs>) : {};
    return { leads: p.leads ?? DEFAULT_REMINDERS.leads, how: { ...DEFAULT_REMINDERS.how, ...p.how }, quiet: { ...DEFAULT_QUIET, ...p.quiet } };
  } catch {
    return DEFAULT_REMINDERS;
  }
}
/** The reminder that is due now: the shortest lead the student chose that still covers the hours left. */
export const leadFor = (leads: number[], hoursLeft: number): number | null => [...leads].sort((a, b) => a - b).find((l) => hoursLeft <= l) ?? null;

// ---------- steps ----------
const PLANS: { match: RegExp; steps: string[] }[] = [
  { match: /\blab\b/i, steps: ['Read the lab and write your question', 'Collect and tidy your data', 'Make your graph or table', 'Write what the data shows', 'Check it against the instructions'] },
  { match: /\b(essay|report|article|paragraph|research)\b/i, steps: ['Pick your angle and write one main question', 'Find and note three sources', 'Make an outline', 'Write a rough draft', 'Revise, then check your sources'] },
  { match: /\b(presentation|slides?|speech|video|poster)\b/i, steps: ['Choose the one thing people should remember', 'Gather facts and pictures', 'Put the parts in order', 'Make the first version', 'Practise out loud and fix what drags'] },
  { match: /\b(test|quiz|exam)\b/i, steps: ['List the topics and mark the shaky ones', 'Review the shaky topics', 'Do practice questions', 'Redo the ones you missed', 'Short review, then rest'] },
];
const GENERAL = ['Read everything and list what is asked', 'Do the part you are surest about', 'Do the hardest part', 'Finish the rest', 'Check your work against the instructions'];

/** Spreads steps over the days from tomorrow to the day before it is due. */
export function spreadSteps(titles: string[], today: string, dueOn: string): { title: string; dueOn: string }[] {
  const days = Math.max(0, Math.round((Date.parse(dueOn) - Date.parse(today)) / 864e5) - 1);
  return titles.map((title, i) => ({ title, dueOn: addDays(today, days <= 0 ? 0 : Math.max(1, Math.round(((i + 1) * days) / titles.length))) }));
}

export function registerStudentTools(ctx: AppCtx) {
  const { db, route, now } = ctx;

  // ---------- reminders ----------
  const prefsOf = (userId: string) => parseReminders(db.get<{ reminders: string }>('SELECT reminders FROM users WHERE id = ?', [userId])?.reminders);
  route('GET', '/me/reminders', (c) => ({ prefs: prefsOf(ctx.requireUser(c).id), leads: LEADS }));
  route('PUT', '/me/reminders', (c) => {
    const u = ctx.requireUser(c);
    const how = (c.body.how && typeof c.body.how === 'object' ? c.body.how : {}) as Record<string, unknown>;
    const q = (c.body.quiet && typeof c.body.quiet === 'object' ? c.body.quiet : {}) as Record<string, unknown>;
    const p: ReminderPrefs = {
      leads: LEADS.filter((l) => Array.isArray(c.body.leads) && (c.body.leads as unknown[]).includes(l)),
      how: Object.fromEntries(GROUPS.map((g) => [g, how[g] === 'off' || how[g] === 'list' ? (how[g] as ReminderHow) : 'popup'])) as ReminderPrefs['how'],
      quiet: { on: q.on === true, from: isTime(q.from) ? q.from : DEFAULT_QUIET.from, to: isTime(q.to) ? q.to : DEFAULT_QUIET.to, weekends: q.weekends === true },
    };
    db.run('UPDATE users SET reminders = ? WHERE id = ?', [JSON.stringify(p), u.id]);
    return { prefs: p, leads: LEADS };
  });
  /** How a notification should reach this person right now. */
  const delivery = (userId: string, kind: string): ReminderHow => {
    const group = GROUP_OF[kind];
    if (!group) return 'popup';
    const raw = db.get<{ reminders: string }>('SELECT reminders FROM users WHERE id = ?', [userId])?.reminders;
    if (!raw) return 'popup';
    const p = parseReminders(raw);
    if (p.how[group] !== 'popup') return p.how[group];
    return heldUntil(p.quiet, now(), ctx.localTz(userId)) ? 'list' : 'popup';
  };

  // ---------- break it down ----------
  const stepsOf = (aid: string, sid: string): WorkStep[] =>
    db.all<{ id: string; title: string; due_on: string; done_at: string | null }>('SELECT * FROM work_steps WHERE assignment_id = ? AND student_id = ? ORDER BY ord', [aid, sid]).map((s) => ({ id: s.id, title: s.title, dueOn: s.due_on, done: !!s.done_at }));
  const myAssignment = (c: Parameters<AppCtx['requireStudent']>[0], id: string) => {
    const u = ctx.requireStudent(c);
    const a = ctx.assignmentRow(id);
    if (!ctx.isAssigned(a.id, u.id) || a.status !== 'published') throw new HttpError(404, 'Assignment not found.');
    return { u, a };
  };
  const dueDay = (a: AssignmentRow, sid: string) => {
    const due = ctx.cellFor(a, sid)?.dueAt;
    return due ? localDate(due, ctx.localTz(sid)) : addDays(ctx.todayOf(sid), 8);
  };
  route('GET', '/assignments/:id/steps', (c, [id]) => {
    const { u, a } = myAssignment(c, id!);
    return stepsOf(a.id, u.id);
  });
  route('POST', '/assignments/:id/steps/suggest', async (c, [id]) => {
    const { u, a } = myAssignment(c, id!);
    const about = `${a.title} ${a.instructions}`;
    let titles = (a.kind === 'test' ? PLANS[3] : PLANS.find((p) => p.match.test(about)))?.steps ?? GENERAL;
    const ai = ctx.schoolAi(u.school_id, 'break it down', a.class_id);
    if (ai.provider !== 'demo') {
      const out = await callModel(ai, {
        system: 'Split a school project into 4 to 6 steps a student can each finish in one sitting. Name what to do, never what to answer or conclude, and never include facts from the topic. Under 12 words each. Reply with a JSON array of strings only.',
        history: [{ role: 'user', content: `Title: ${a.title}\nInstructions: ${a.instructions.slice(0, 3000)}` }],
      }).catch(() => '');
      try {
        const list = JSON.parse(out.match(/\[[\s\S]*\]/)?.[0] ?? '[]') as unknown[];
        if (list.length >= 3) titles = list.slice(0, 8).map((x) => String(x).slice(0, 120));
      } catch {
        // The ready-made plan is fine.
      }
    }
    return spreadSteps(titles, ctx.todayOf(u.id), dueDay(a, u.id));
  });
  route('PUT', '/assignments/:id/steps', (c, [id]) => {
    const { u, a } = myAssignment(c, id!);
    const last = dueDay(a, u.id);
    const list = (Array.isArray(c.body.steps) ? (c.body.steps as Row[]) : []).slice(0, 20).map((s) => {
      if (!isDate(s.dueOn)) throw new HttpError(400, 'Give each step a date.');
      if (s.dueOn > last) throw new HttpError(400, 'Each step has to be done by the due date.');
      return { title: str(s, 'title', { max: 120 }), dueOn: s.dueOn, done: s.done === true };
    });
    db.tx(() => {
      db.run('DELETE FROM work_steps WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
      list.forEach((s, i) => db.run('INSERT INTO work_steps (id, assignment_id, student_id, ord, title, due_on, done_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), a.id, u.id, i, s.title, s.dueOn, s.done ? now() : null]));
    });
    return stepsOf(a.id, u.id);
  });
  ctx.addCalendar((u, from, to): CalendarItem[] => {
    if (u.role !== 'student') return [];
    const tz = ctx.localTz(u.id);
    return db
      .all<{ id: string; title: string; due_on: string; done_at: string | null; aid: string; atitle: string; class_id: string; cname: string }>(
        `SELECT s.id, s.title, s.due_on, s.done_at, a.id AS aid, a.title AS atitle, a.class_id, k.name AS cname FROM work_steps s JOIN assignments a ON a.id = s.assignment_id JOIN classes k ON k.id = a.class_id
         LEFT JOIN submissions x ON x.assignment_id = a.id AND x.student_id = s.student_id WHERE s.student_id = ? AND x.submitted_at IS NULL AND s.due_on >= ? AND s.due_on <= ?`,
        [u.id, localDate(from, tz), localDate(to, tz)],
      )
      .map((s) => ({ id: `step:${s.id}`, type: 'step', title: s.title, classId: s.class_id, className: `${s.cname}, ${s.atitle}`, at: zonedToUtc(`${s.due_on}T12:00`, tz), allDay: true, kind: 'step', link: `assignment/${s.aid}`, status: s.done_at ? 'done' : '' }));
  });

  // ---------- lesson feedback ----------
  const MIN_ANSWERS = 3;
  route('GET', '/classes/:id/feedback', (c, [id]) => {
    const u = ctx.requireUser(c);
    const k = ctx.memberClass(u, id!);
    return db.all<{ id: string; title: string; closed: number; created_at: string }>('SELECT * FROM feedback_requests WHERE class_id = ? ORDER BY created_at DESC LIMIT 20', [k.id]).map((r): FeedbackRequest => {
      const rows = db.all<{ rating: number; helped: string; unclear: string }>('SELECT rating, helped, unclear FROM feedback_answers WHERE request_id = ? ORDER BY id', [r.id]);
      const staff = u.role !== 'student';
      return {
        id: r.id,
        title: r.title,
        closed: !!r.closed,
        createdAt: r.created_at,
        answered: staff ? rows.length : 0,
        // Listed in random id order, so the first answer isn't the first student to finish.
        results: staff && rows.length >= MIN_ANSWERS ? { counts: [1, 2, 3, 4].map((n) => rows.filter((x) => x.rating === n).length), helped: rows.map((x) => x.helped).filter(Boolean), unclear: rows.map((x) => x.unclear).filter(Boolean) } : null,
        mine: !!db.get('SELECT 1 FROM feedback_done WHERE request_id = ? AND student_id = ?', [r.id, u.id]),
      };
    });
  });
  route('POST', '/classes/:id/feedback', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const rid = randomUUID();
    const title = str(c.body, 'title', { max: 120 });
    db.run('INSERT INTO feedback_requests (id, class_id, title, created_at) VALUES (?, ?, ?, ?)', [rid, k.id, title, now()]);
    for (const s of ctx.studentsIn(k.id)) ctx.notify(s.id, { kind: 'feedback', title: `How did it go? ${title}`, body: `${k.name}. Takes a minute, and nobody sees your name.`, link: `class/${k.id}` });
    return { id: rid };
  });
  route('PUT', '/feedback/:id', (c, [id]) => {
    const r = db.get<{ class_id: string }>('SELECT class_id FROM feedback_requests WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Not found.');
    ctx.teacherClass(ctx.requireStaff(c), r.class_id);
    db.run('UPDATE feedback_requests SET closed = ? WHERE id = ?', [c.body.closed === false ? 0 : 1, id!]);
    return { ok: true };
  });
  route('POST', '/feedback/:id/answer', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const r = db.get<{ class_id: string; closed: number }>('SELECT class_id, closed FROM feedback_requests WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Not found.');
    ctx.memberClass(u, r.class_id);
    if (r.closed) throw new HttpError(409, 'Your teacher closed this one.');
    if (db.get('SELECT 1 FROM feedback_done WHERE request_id = ? AND student_id = ?', [id!, u.id])) throw new HttpError(409, 'You already answered. Thank you!');
    const rating = num(c.body, 'rating', null, 1, 4);
    if (rating === null) throw new HttpError(400, 'Pick how it went.');
    const helped = str(c.body, 'helped', { optional: true, max: 500 });
    const unclear = str(c.body, 'unclear', { optional: true, max: 500 });
    db.tx(() => {
      db.run('INSERT INTO feedback_done (request_id, student_id) VALUES (?, ?)', [id!, u.id]);
      db.run('INSERT INTO feedback_answers (id, request_id, rating, helped, unclear) VALUES (?, ?, ?, ?, ?)', [randomUUID(), id!, Math.round(rating), helped, unclear]);
    });
    return { ok: true };
  });

  // ---------- volunteer hours ----------
  type VRow = { id: string; student_id: string; place: string; activity: string; done_on: string; hours: number; supervisor: string; email: string; token: string; status: VolunteerEntry['status']; answered_by: string; note: string };
  const entry = (v: VRow, own: boolean): VolunteerEntry => ({ id: v.id, place: v.place, activity: v.activity, doneOn: v.done_on, hours: v.hours, supervisor: v.supervisor, email: v.email, status: v.status, answeredBy: v.answered_by, note: v.note, token: own && v.status === 'waiting' ? v.token : null });
  const goalOf = (schoolId: string) => db.get<{ g: number }>('SELECT volunteer_goal AS g FROM schools WHERE id = ?', [schoolId])?.g ?? 40;
  route('GET', '/me/volunteer', (c) => {
    const u = ctx.requireStudent(c);
    const list = db.all<VRow>('SELECT * FROM volunteer_hours WHERE student_id = ? ORDER BY done_on DESC', [u.id]).map((v) => entry(v, true));
    const sum = (s: string) => list.filter((v) => v.status === s).reduce((t, v) => t + v.hours, 0);
    return { goal: goalOf(u.school_id), confirmed: sum('confirmed'), waiting: sum('waiting'), entries: list };
  });
  route('POST', '/me/volunteer', (c) => {
    const u = ctx.requireStudent(c);
    if (!isDate(c.body.doneOn) || c.body.doneOn > ctx.todayOf(u.id)) throw new HttpError(400, 'Pick the day you volunteered. It can’t be in the future.');
    const hours = num(c.body, 'hours', null, 0.25, 24);
    if (hours === null) throw new HttpError(400, 'How many hours was it?');
    const email = str(c.body, 'email', { max: 200 }).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter your supervisor’s email.');
    if (email === u.email.toLowerCase()) throw new HttpError(400, 'You can’t be your own supervisor.');
    const id = randomUUID();
    db.run('INSERT INTO volunteer_hours (id, school_id, student_id, place, activity, done_on, hours, supervisor, email, token, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id, u.school_id, u.id, str(c.body, 'place', { max: 120 }), str(c.body, 'activity', { max: 500 }), c.body.doneOn, hours, str(c.body, 'supervisor', { max: 100 }), email, randomBytes(24).toString('base64url'), now(),
    ]);
    return entry(db.get<VRow>('SELECT * FROM volunteer_hours WHERE id = ?', [id])!, true);
  });
  route('DELETE', '/me/volunteer/:id', (c, [id]) => {
    db.run("DELETE FROM volunteer_hours WHERE id = ? AND student_id = ? AND status != 'confirmed'", [id!, ctx.requireStudent(c).id]);
    return { ok: true };
  });
  const byToken = (token: string) => {
    const v = db.get<VRow>('SELECT * FROM volunteer_hours WHERE token = ?', [token]);
    if (!v) throw new HttpError(404, 'This link has expired, or the student removed the entry.');
    return v;
  };
  /** The supervisor's page. They have no account: the link is what lets them answer. */
  route('GET', '/confirm-hours/:token', (_c, [token]) => {
    const v = byToken(token!);
    return { student: ctx.nameOf(v.student_id), place: v.place, activity: v.activity, doneOn: v.done_on, hours: v.hours, supervisor: v.supervisor, status: v.status };
  });
  route('POST', '/confirm-hours/:token', (c, [token]) => {
    const v = byToken(token!);
    // The student has the link too, so a signed-in student can't use it.
    if (c.user?.role === 'student') throw new HttpError(403, 'Your supervisor has to open this link on their own device.');
    if (v.status !== 'waiting') throw new HttpError(409, 'This was already answered.');
    const yes = c.body.confirm === true;
    db.run('UPDATE volunteer_hours SET status = ?, answered_by = ?, note = ?, answered_at = ? WHERE id = ?', [yes ? 'confirmed' : 'declined', str(c.body, 'name', { max: 100 }), str(c.body, 'note', { optional: true, max: 500 }), now(), v.id]);
    ctx.notify(v.student_id, { kind: 'volunteer', title: yes ? `${v.hours} volunteer hours confirmed` : 'Your supervisor did not confirm your hours', body: `${v.place}, ${v.done_on}.`, link: 'volunteer' });
    return { ok: true, status: yes ? 'confirmed' : 'declined' };
  });
  const mayTrack = (c: Parameters<AppCtx['requireStaff']>[0]) => {
    const u = ctx.requireStaff(c);
    if (u.role !== 'admin' && db.get<{ c: string | null }>('SELECT counsellor_id AS c FROM schools WHERE id = ?', [u.school_id])?.c !== u.id) throw new HttpError(403, 'Only the office and the counsellor can see this.');
    return u;
  };
  route('GET', '/school/volunteer', (c) => {
    const u = mayTrack(c);
    const rows = db.all<VRow>('SELECT * FROM volunteer_hours WHERE school_id = ? ORDER BY done_on DESC', [u.school_id]);
    return {
      goal: goalOf(u.school_id),
      students: db.all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role = 'student' ORDER BY name", [u.school_id]).map((s) => {
        const mine = rows.filter((v) => v.student_id === s.id);
        const sum = (st: string) => mine.filter((v) => v.status === st).reduce((t, v) => t + v.hours, 0);
        return { ...s, confirmed: sum('confirmed'), waiting: sum('waiting'), entries: mine.map((v) => entry(v, false)) };
      }),
    };
  });
  route('PUT', '/school/volunteer', (c) => {
    const u = ctx.requireAdmin(c);
    db.run('UPDATE schools SET volunteer_goal = ? WHERE id = ?', [Math.round(num(c.body, 'goal', 40, 0, 500)!), u.school_id]);
    return { ok: true };
  });

  // ---------- AI literacy ----------
  const passed = (id: string) => new Map(db.all<{ lesson: string; passed_at: string }>('SELECT lesson, passed_at FROM literacy_progress WHERE user_id = ?', [id]).map((r) => [r.lesson, r.passed_at]));
  route('GET', '/me/literacy', (c) => {
    const u = ctx.requireUser(c);
    const p = passed(u.id);
    const done = LITERACY.filter((l) => p.has(l.id));
    return {
      passed: done.map((l) => l.id),
      certifiedOn: done.length === LITERACY.length ? [...p.values()].sort().at(-1)! : null,
      inPortfolio: !!db.get("SELECT 1 FROM portfolio_items WHERE student_id = ? AND title = 'AI literacy certificate'", [u.id]),
      name: u.name,
    };
  });
  route('POST', '/me/literacy/:id', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const l = LITERACY.find((x) => x.id === id);
    if (!l) throw new HttpError(404, 'Lesson not found.');
    const given = Array.isArray(c.body.answers) ? (c.body.answers as unknown[]).map(Number) : [];
    const right = l.checks.map((q, i) => given[i] === q.answer);
    const ok = right.every(Boolean);
    if (ok) db.run('INSERT OR IGNORE INTO literacy_progress (user_id, lesson, passed_at) VALUES (?, ?, ?)', [u.id, l.id, now()]);
    return { right, passed: ok };
  });
  route('POST', '/me/literacy-certificate', (c) => {
    const u = ctx.requireStudent(c);
    if (passed(u.id).size < LITERACY.length) throw new HttpError(409, 'Finish all five lessons first.');
    if (!db.get("SELECT 1 FROM portfolio_items WHERE student_id = ? AND title = 'AI literacy certificate'", [u.id]))
      db.run("INSERT INTO portfolio_items (id, student_id, title, class_name, content, created_at) VALUES (?, ?, 'AI literacy certificate', 'TeachAID', ?, ?)", [randomUUID(), u.id, `Completed five lessons on using AI well: ${LITERACY.map((l) => l.title.toLowerCase()).join('; ')}.`, now()]);
    return { ok: true };
  });

  return {
    delivery,
    leadsOf: (userId: string) => prefsOf(userId).leads,
    tick: () => {
      // The morning of each step, from 7 a.m. where the student is.
      for (const s of db.all<{ id: string; student_id: string; title: string; due_on: string; aid: string; atitle: string }>(
        `SELECT s.id, s.student_id, s.title, s.due_on, a.id AS aid, a.title AS atitle FROM work_steps s JOIN assignments a ON a.id = s.assignment_id
         LEFT JOIN submissions x ON x.assignment_id = a.id AND x.student_id = s.student_id WHERE s.done_at IS NULL AND x.submitted_at IS NULL AND s.due_on >= ? AND s.due_on <= ?`,
        [addDays(now().slice(0, 10), -1), addDays(now().slice(0, 10), 1)],
      )) {
        const tz = ctx.localTz(s.student_id);
        if (localDate(now(), tz) !== s.due_on || now() < zonedToUtc(`${s.due_on}T07:00`, tz)) continue;
        ctx.notifyOnce(s.student_id, { kind: 'step', title: `Today’s step: ${s.title}`, body: s.atitle, link: `assignment/${s.aid}`, key: `step:${s.id}` });
      }
    },
  };
}
