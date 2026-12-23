// Round 18, for schools: emergency alerts, surveys, staff training, the timetable and booking rooms and equipment.
import { randomUUID } from 'node:crypto';
import type { BellPeriod, Bookable, EmergencyBoard, EmergencyNow, SurveyGroup, SurveyQuestion, SurveyResults, SurveyView, TimetableSlot, TrainingLesson } from '../shared';
import { TRAINING } from '../training';
import type { AppCtx } from './context';
import { HttpError, num, str, type Row, type UserRow } from './core';
import { addDays, zonedToUtc } from './study';

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const EMERGENCIES: Record<string, string> = { lockdown: 'Lockdown', hold: 'Hold and secure', evacuate: 'Evacuate', shelter: 'Shelter in place', weather: 'Severe weather', closed: 'School is closed', other: 'Urgent notice' };
/** Below this many answers a group's results stay hidden. */
export const SURVEY_MIN = 5;
const overlaps = (a: { starts: string; ends: string }, b: { starts: string; ends: string }) => a.starts < b.ends && b.starts < a.ends;

export function registerSchoolLife(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const groupOf = (u: { role: string }): SurveyGroup => (u.role === 'student' ? 'students' : u.role === 'parent' ? 'parents' : 'staff');
  const everyone = (schoolId: string) => db.all<{ id: string; name: string; role: string }>('SELECT id, name, role FROM users WHERE school_id = ? ORDER BY name', [schoolId]);
  /** Parents belong to the schools of the children they may see. */
  const schoolsOf = (u: UserRow) => (u.role === 'parent' ? [...new Set(ctx.childrenOf(u.id).map((ch) => db.get<{ s: string }>('SELECT school_id AS s FROM users WHERE id = ?', [ch.id])!.s))] : [u.school_id]);
  const peopleIn = (schoolId: string) => everyone(schoolId).filter((p) => p.role !== 'parent' || ctx.childrenOf(p.id).length > 0);

  // ---------- emergency alerts ----------
  type EmRow = { id: string; school_id: string; kind: string; drill: number; inside: string; families: string; started_at: string; ended_at: string | null; all_clear: string };
  const live = (schoolId: string) => db.get<EmRow>('SELECT * FROM emergencies WHERE school_id = ? AND ended_at IS NULL', [schoolId]);
  const titleOf = (e: EmRow) => `${e.drill ? 'DRILL: ' : ''}${EMERGENCIES[e.kind] ?? 'Urgent notice'}`;
  const updatesOf = (id: string) => db.all<{ inside: string; families: string; at: string }>('SELECT inside, families, at FROM emergency_updates WHERE emergency_id = ? ORDER BY at DESC, rowid DESC', [id]);
  /** Reaches everyone at once. This kind is never filtered by reminder choices, digests or quiet hours. */
  const broadcast = (e: EmRow, title: string, inside: string, families: string) => {
    for (const p of peopleIn(e.school_id)) {
      ctx.publish(p.id, 'emergency', { id: e.id });
      const text = p.role === 'parent' ? families : inside;
      if (text) ctx.notify(p.id, { kind: 'emergency', title, body: text, link: '' });
    }
  };
  route('GET', '/emergency', (c): { now: EmergencyNow | null } => {
    const u = ctx.requireUser(c);
    const e = schoolsOf(u).map(live).find((x) => x);
    if (!e) return { now: null };
    const parent = u.role === 'parent';
    const ups = updatesOf(e.id);
    const texts = [...ups.map((x) => ({ text: parent ? x.families : x.inside, at: x.at })), { text: parent ? e.families : e.inside, at: e.started_at }].filter((x) => x.text);
    if (!texts.length) return { now: null };
    const mine = db.get<{ status: 'safe' | 'help'; note: string }>('SELECT status, note FROM emergency_checkins WHERE emergency_id = ? AND user_id = ?', [e.id, u.id]);
    return { now: { id: e.id, kind: e.kind, title: titleOf(e), drill: !!e.drill, text: texts[0]!.text, startedAt: e.started_at, updates: texts.slice(1), mine: mine ?? null, staff: !parent && u.role !== 'student' } };
  });
  const board = (e: EmRow): EmergencyBoard => ({
    id: e.id, title: titleOf(e), drill: !!e.drill, inside: e.inside, families: e.families, startedAt: e.started_at, endedAt: e.ended_at, updates: updatesOf(e.id),
    staff: db.all<EmergencyBoard['staff'][number]>("SELECT u.id, u.name, k.status, COALESCE(k.note, '') AS note, k.at FROM users u LEFT JOIN emergency_checkins k ON k.user_id = u.id AND k.emergency_id = ? WHERE u.school_id = ? AND u.role IN ('teacher', 'admin') AND u.password_hash != '' ORDER BY CASE WHEN k.status = 'help' THEN 0 WHEN k.status IS NULL THEN 1 ELSE 2 END, u.name", [e.id, e.school_id]),
  });
  route('GET', '/school/emergency', (c) => {
    const u = ctx.requireAdmin(c);
    const e = live(u.school_id);
    return { live: e ? board(e) : null, past: db.all<EmRow>('SELECT * FROM emergencies WHERE school_id = ? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 10', [u.school_id]).map(board) };
  });
  route('POST', '/school/emergency', (c) => {
    const u = ctx.requireAdmin(c);
    if (live(u.school_id)) throw new HttpError(409, 'An alert is already on. Post an update to it, or end it first.');
    const kind = String(c.body.kind ?? '');
    if (!EMERGENCIES[kind]) throw new HttpError(400, 'Pick what is happening.');
    const e: EmRow = { id: randomUUID(), school_id: u.school_id, kind, drill: c.body.drill === true ? 1 : 0, inside: str(c.body, 'inside', { max: 1000 }), families: str(c.body, 'families', { optional: true, max: 1000 }), started_at: now(), ended_at: null, all_clear: '' };
    db.run('INSERT INTO emergencies (id, school_id, kind, drill, inside, families, started_by, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [e.id, e.school_id, e.kind, e.drill, e.inside, e.families, u.id, e.started_at]);
    broadcast(e, titleOf(e), e.inside, e.families);
    return board(e);
  });
  const liveNow = (u: UserRow) => {
    const e = live(u.school_id);
    if (!e) throw new HttpError(409, 'No alert is on.');
    return e;
  };
  route('POST', '/school/emergency/update', (c) => {
    const u = ctx.requireAdmin(c);
    const e = liveNow(u);
    const inside = str(c.body, 'inside', { optional: true, max: 1000 });
    const families = str(c.body, 'families', { optional: true, max: 1000 });
    if (!inside && !families) throw new HttpError(400, 'Write the update.');
    db.run('INSERT INTO emergency_updates (id, emergency_id, inside, families, at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), e.id, inside, families, now()]);
    broadcast(e, `Update: ${titleOf(e)}`, inside, families);
    return board(e);
  });
  route('POST', '/school/emergency/end', (c) => {
    const u = ctx.requireAdmin(c);
    const e = liveNow(u);
    const text = str(c.body, 'text', { optional: true, max: 1000 }) || 'It is safe to go back to normal.';
    const toldFamilies = !!e.families || updatesOf(e.id).some((x) => x.families);
    db.run('UPDATE emergencies SET ended_at = ?, all_clear = ? WHERE id = ?', [now(), text, e.id]);
    broadcast(e, `All clear: ${titleOf(e)}`, text, toldFamilies ? text : '');
    return { ok: true };
  });
  route('POST', '/emergency/check-in', (c) => {
    const u = ctx.requireStaff(c);
    const e = liveNow(u);
    const status = c.body.status === 'help' ? 'help' : 'safe';
    const note = str(c.body, 'note', { optional: true, max: 300 });
    const before = db.get<{ status: string }>('SELECT status FROM emergency_checkins WHERE emergency_id = ? AND user_id = ?', [e.id, u.id]);
    db.run('INSERT INTO emergency_checkins (emergency_id, user_id, status, note, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(emergency_id, user_id) DO UPDATE SET status = excluded.status, note = excluded.note, at = excluded.at', [e.id, u.id, status, note, now()]);
    for (const ad of everyone(u.school_id).filter((x) => x.role === 'admin')) {
      ctx.publish(ad.id, 'emergency', { id: e.id });
      if (status === 'help' && before?.status !== 'help') ctx.notify(ad.id, { kind: 'emergency', title: `${u.name} needs help`, body: note, link: 'school/emergency' });
    }
    return { ok: true };
  });

  // ---------- surveys ----------
  type SurveyRow = { id: string; school_id: string; title: string; intro: string; audience: string; questions: string; closes_on: string; shared: number };
  const surveyView = (s: SurveyRow, u: UserRow): SurveyView => ({
    id: s.id, title: s.title, intro: s.intro, audience: JSON.parse(s.audience) as SurveyGroup[], questions: JSON.parse(s.questions) as SurveyQuestion[], closesOn: s.closes_on, open: s.closes_on >= ctx.todayOf(u.id), shared: !!s.shared,
    answered: !!db.get('SELECT 1 FROM survey_done WHERE survey_id = ? AND user_id = ?', [s.id, u.id]),
  });
  const results = (s: SurveyRow, u: UserRow): SurveyResults => {
    const v = surveyView(s, u);
    const people = peopleIn(s.school_id);
    return {
      ...v,
      groups: v.audience.map((group) => {
        const rows = db.all<{ answers: string }>('SELECT answers FROM survey_answers WHERE survey_id = ? AND grp = ? ORDER BY id', [s.id, group]).map((r) => JSON.parse(r.answers) as Record<string, string | number>);
        return {
          group,
          asked: people.filter((p) => groupOf(p) === group).length,
          answered: rows.length,
          questions: rows.length < SURVEY_MIN ? null : v.questions.map((q) => ({
            id: q.id,
            counts: q.type === 'text' ? [] : (q.type === 'scale' ? [1, 2, 3, 4, 5] : q.choices!.map((_, i) => i)).map((x) => rows.filter((r) => r[q.id] === x).length),
            // Each question is sorted on its own, so one person's comments can't be read side by side.
            texts: q.type === 'text' ? rows.map((r) => String(r[q.id] ?? '')).filter(Boolean).sort((a, b) => a.localeCompare(b)) : [],
          })),
        };
      }),
    };
  };
  const askedOf = (u: UserRow) => schoolsOf(u).flatMap((sid) => db.all<SurveyRow>('SELECT * FROM surveys WHERE school_id = ? ORDER BY created_at DESC', [sid])).filter((s) => (JSON.parse(s.audience) as string[]).includes(groupOf(u)));
  route('GET', '/surveys', (c) => {
    const u = ctx.requireUser(c);
    // Someone who can still answer doesn't see the results first.
    return askedOf(u).map((s) => {
      const v = surveyView(s, u);
      const r = v.shared && (!v.open || v.answered) ? results(s, u) : null;
      // Written comments can name people, so only the office reads them.
      for (const g of r?.groups ?? []) for (const q of g.questions ?? []) q.texts = [];
      return { ...v, results: r };
    });
  });
  route('POST', '/surveys/:id/answer', (c, [id]) => {
    const u = ctx.requireUser(c);
    const s = askedOf(u).find((x) => x.id === id);
    if (!s) throw new HttpError(404, 'Survey not found.');
    const v = surveyView(s, u);
    if (!v.open) throw new HttpError(409, 'This survey has closed.');
    if (v.answered) throw new HttpError(409, 'You already answered. Thank you!');
    const given = (c.body.answers ?? {}) as Record<string, unknown>;
    const out: Record<string, string | number> = {};
    for (const q of v.questions) {
      const a = given[q.id];
      if (q.type === 'text') out[q.id] = String(a ?? '').trim().slice(0, 1000);
      else {
        const n = Number(a);
        const ok = q.type === 'scale' ? n >= 1 && n <= 5 : n >= 0 && n < q.choices!.length;
        if (a === undefined || a === null || !Number.isInteger(n) || !ok) throw new HttpError(400, `Answer “${q.prompt}” first.`);
        out[q.id] = n;
      }
    }
    db.tx(() => {
      db.run('INSERT INTO survey_done (survey_id, user_id) VALUES (?, ?)', [s.id, u.id]);
      db.run('INSERT INTO survey_answers (id, survey_id, grp, answers) VALUES (?, ?, ?, ?)', [randomUUID(), s.id, groupOf(u), JSON.stringify(out)]);
    });
    return { ok: true };
  });
  route('GET', '/school/surveys', (c) => {
    const u = ctx.requireAdmin(c);
    return db.all<SurveyRow>('SELECT * FROM surveys WHERE school_id = ? ORDER BY created_at DESC', [u.school_id]).map((s) => results(s, u));
  });
  route('POST', '/school/surveys', (c) => {
    const u = ctx.requireAdmin(c);
    const audience = (['students', 'parents', 'staff'] as SurveyGroup[]).filter((g) => Array.isArray(c.body.audience) && (c.body.audience as unknown[]).includes(g));
    if (!audience.length) throw new HttpError(400, 'Pick who to ask.');
    const questions = (Array.isArray(c.body.questions) ? (c.body.questions as Row[]) : []).slice(0, 20).map((q, i): SurveyQuestion => {
      const type = q.type === 'choice' || q.type === 'text' ? q.type : 'scale';
      const choices = Array.isArray(q.choices) ? (q.choices as unknown[]).map((x) => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 8) : [];
      if (type === 'choice' && choices.length < 2) throw new HttpError(400, 'A question with choices needs at least two.');
      return { id: `q${i + 1}`, type, prompt: str(q, 'prompt', { max: 300 }), ...(type === 'choice' ? { choices } : {}) };
    });
    if (!questions.length) throw new HttpError(400, 'Add a question.');
    if (!isDate(c.body.closesOn) || c.body.closesOn < ctx.todayOf(u.id)) throw new HttpError(400, 'Pick a closing day that is still to come.');
    const id = randomUUID();
    const title = str(c.body, 'title', { max: 140 });
    db.run('INSERT INTO surveys (id, school_id, author_id, title, intro, audience, questions, closes_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, u.school_id, u.id, title, str(c.body, 'intro', { optional: true, max: 1000 }), JSON.stringify(audience), JSON.stringify(questions), c.body.closesOn, now()]);
    for (const p of peopleIn(u.school_id)) if (p.id !== u.id && audience.includes(groupOf(p))) ctx.notify(p.id, { kind: 'survey', title: `Your school is asking: ${title}`, body: 'Anonymous. Takes a couple of minutes.', link: 'surveys' });
    return { id };
  });
  route('PUT', '/school/surveys/:id', (c, [id]) => {
    const u = ctx.requireAdmin(c);
    const s = db.get<SurveyRow>('SELECT * FROM surveys WHERE id = ? AND school_id = ?', [id!, u.school_id]);
    if (!s) throw new HttpError(404, 'Survey not found.');
    if (c.body.close === true) db.run('UPDATE surveys SET closes_on = ? WHERE id = ?', [addDays(ctx.todayOf(u.id), -1), s.id]);
    if (typeof c.body.shared === 'boolean') db.run('UPDATE surveys SET shared = ? WHERE id = ?', [c.body.shared ? 1 : 0, s.id]);
    return { ok: true };
  });

  // ---------- staff training ----------
  type OwnLesson = { id: string; title: string; body: string; minutes: number };
  const lessonsFor = (schoolId: string) => [...TRAINING.map((t) => ({ ...t, own: false })), ...db.all<OwnLesson>('SELECT id, title, body, minutes FROM training_lessons WHERE school_id = ? ORDER BY created_at', [schoolId]).map((l) => ({ ...l, checks: [] as (typeof TRAINING)[number]['checks'], own: true }))];
  const required = (schoolId: string) => new Map(db.all<{ lesson_id: string; due_on: string | null }>('SELECT lesson_id, due_on FROM training_required WHERE school_id = ?', [schoolId]).map((r) => [r.lesson_id, r.due_on]));
  const doneBy = (uid: string) => db.all<{ lesson_id: string; title: string; minutes: number; done_at: string }>('SELECT * FROM training_done WHERE user_id = ? ORDER BY done_at', [uid]);
  route('GET', '/training', (c) => {
    const u = ctx.requireStaff(c);
    const req = required(u.school_id);
    const done = doneBy(u.id);
    return {
      name: u.name,
      lessons: lessonsFor(u.school_id).map((l): TrainingLesson => ({ id: l.id, title: l.title, minutes: l.minutes, body: l.body, own: l.own, checks: l.checks.map((q) => ({ q: q.q, choices: q.choices })), required: req.has(l.id), dueOn: req.get(l.id) ?? null, doneAt: done.find((d) => d.lesson_id === l.id)?.done_at ?? null })),
      record: done.map((d) => ({ title: d.title, minutes: d.minutes, doneAt: d.done_at })),
    };
  });
  route('POST', '/training/:id', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const l = lessonsFor(u.school_id).find((x) => x.id === id);
    if (!l) throw new HttpError(404, 'Lesson not found.');
    const given = Array.isArray(c.body.answers) ? (c.body.answers as unknown[]).map(Number) : [];
    const right = l.checks.map((q, i) => given[i] === q.answer);
    const passed = right.every(Boolean);
    if (passed) db.run('INSERT OR IGNORE INTO training_done (user_id, lesson_id, title, minutes, done_at) VALUES (?, ?, ?, ?, ?)', [u.id, l.id, l.title, l.minutes, now()]);
    return { right, passed, why: l.checks.map((q, i) => (right[i] ? q.why : '')) };
  });
  route('GET', '/school/training', (c) => {
    const u = ctx.requireAdmin(c);
    const req = required(u.school_id);
    return {
      lessons: lessonsFor(u.school_id).map((l) => ({ id: l.id, title: l.title, minutes: l.minutes, own: l.own, required: req.has(l.id), dueOn: req.get(l.id) ?? null })),
      staff: everyone(u.school_id)
        .filter((p) => groupOf(p) === 'staff')
        .map((p) => {
          const d = doneBy(p.id);
          return { id: p.id, name: p.name, done: d.map((x) => x.lesson_id), minutes: d.reduce((t, x) => t + x.minutes, 0) };
        }),
    };
  });
  route('PUT', '/school/training/:id', (c, [id]) => {
    const u = ctx.requireAdmin(c);
    const l = lessonsFor(u.school_id).find((x) => x.id === id);
    if (!l) throw new HttpError(404, 'Lesson not found.');
    if (c.body.required !== true) db.run('DELETE FROM training_required WHERE school_id = ? AND lesson_id = ?', [u.school_id, l.id]);
    else {
      const due = isDate(c.body.dueOn) ? c.body.dueOn : null;
      const had = required(u.school_id).has(l.id);
      db.run('INSERT INTO training_required (school_id, lesson_id, due_on) VALUES (?, ?, ?) ON CONFLICT(school_id, lesson_id) DO UPDATE SET due_on = excluded.due_on', [u.school_id, l.id, due]);
      if (!had) for (const p of everyone(u.school_id)) if (groupOf(p) === 'staff' && p.id !== u.id && !doneBy(p.id).some((d) => d.lesson_id === l.id)) ctx.notify(p.id, { kind: 'training', title: `Training to finish: ${l.title}`, body: `About ${l.minutes} minutes.`, link: `training/${l.id}`, key: `training:${l.id}` });
    }
    return { ok: true };
  });
  route('POST', '/school/training', (c) => {
    const u = ctx.requireAdmin(c);
    const id = randomUUID();
    db.run('INSERT INTO training_lessons (id, school_id, title, body, minutes, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, u.school_id, str(c.body, 'title', { max: 120 }), str(c.body, 'body', { max: 20_000 }), Math.round(num(c.body, 'minutes', 10, 1, 480)!), now()]);
    return { id };
  });
  route('DELETE', '/school/training/:id', (c, [id]) => {
    const u = ctx.requireAdmin(c);
    // People keep the credit they earned: the record holds its own copy of the title and minutes.
    db.run('DELETE FROM training_lessons WHERE id = ? AND school_id = ?', [id!, u.school_id]);
    db.run('DELETE FROM training_required WHERE lesson_id = ? AND school_id = ?', [id!, u.school_id]);
    return { ok: true };
  });

  // ---------- timetable ----------
  const bells = (schoolId: string) => db.all<BellPeriod>('SELECT name, starts, ends FROM bell_periods WHERE school_id = ? ORDER BY ord', [schoolId]);
  const allSlots = (schoolId: string) =>
    db.all<TimetableSlot>('SELECT k.id AS classId, k.name AS className, k.teacher_id AS teacherId, t.name AS teacherName, p.weekday, p.starts, p.ends, p.room FROM class_periods p JOIN classes k ON k.id = p.class_id JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY p.weekday, p.starts, k.name', [schoolId]);
  const sameRoom = (a: string, b: string) => {
    const clean = (s: string) => s.toLowerCase().replace(/^room\s+/, '').trim();
    return !!clean(a) && clean(a) === clean(b);
  };
  const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  /** Two classes in one room, or one teacher in two places, at the same time. Listed once, with the days. */
  const clashes = (slots: TimetableSlot[]) => {
    const found = new Map<string, number[]>();
    slots.forEach((a, i) => {
      for (const b of slots.slice(i + 1)) {
        if (a.weekday !== b.weekday || a.classId === b.classId || !overlaps(a, b)) continue;
        const [x, y] = [a.className, b.className].sort();
        const add = (text: string) => found.set(text, [...(found.get(text) ?? []), a.weekday]);
        if (sameRoom(a.room, b.room)) add(`${x} and ${y} are both in ${a.room}`);
        if (a.teacherId === b.teacherId) add(`${a.teacherName} has ${x} and ${y} at the same time`);
      }
    });
    return [...found].map(([text, days]) => `${text}, ${days.length === 5 ? 'every day' : days.map((d) => DAYS[d]).join(', ')}.`);
  };
  route('GET', '/timetable', (c) => {
    const u = ctx.requireUser(c);
    const slots = allSlots(u.school_id);
    if (u.role === 'student') return { bells: bells(u.school_id), slots: slots.filter((s) => ctx.isEnrolled(s.classId, u.id)) };
    const mine = new Set(ctx.staffClassIds(u));
    return { bells: bells(u.school_id), slots: slots.filter((s) => (u.role === 'admin' ? s.teacherId === u.id : mine.has(s.classId))) };
  });
  route('GET', '/school/timetable', (c) => {
    const u = ctx.requireAdmin(c);
    const slots = allSlots(u.school_id);
    return { bells: bells(u.school_id), slots, clashes: clashes(slots), classes: db.all<{ id: string; name: string; teacherName: string }>('SELECT k.id, k.name, t.name AS teacherName FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.name', [u.school_id]) };
  });
  route('PUT', '/school/bells', (c) => {
    const u = ctx.requireAdmin(c);
    const list = (Array.isArray(c.body.bells) ? (c.body.bells as Row[]) : []).slice(0, 15).map((b) => {
      if (!isTime(b.starts) || !isTime(b.ends) || b.ends <= b.starts) throw new HttpError(400, 'Each period needs a start and a later end.');
      return { name: str(b, 'name', { max: 40 }), starts: b.starts, ends: b.ends };
    });
    list.sort((a, b) => a.starts.localeCompare(b.starts));
    if (list.some((b, i) => i > 0 && overlaps(list[i - 1]!, b))) throw new HttpError(400, 'Two periods overlap.');
    db.tx(() => {
      db.run('DELETE FROM bell_periods WHERE school_id = ?', [u.school_id]);
      list.forEach((b, i) => db.run('INSERT INTO bell_periods (school_id, ord, name, starts, ends) VALUES (?, ?, ?, ?, ?)', [u.school_id, i, b.name, b.starts, b.ends]));
    });
    return list;
  });
  /** Puts a class in one bell period and room on the days picked, replacing where it was. */
  route('PUT', '/school/timetable/:id', (c, [id]) => {
    const u = ctx.requireAdmin(c);
    const k = ctx.classFor(id!);
    if (k.school_id !== u.school_id) throw new HttpError(404, 'Class not found.');
    const bell = bells(u.school_id)[Number(c.body.period)];
    if (!bell) throw new HttpError(400, 'Pick a period.');
    const days = Array.isArray(c.body.days) ? [...new Set((c.body.days as unknown[]).map(Number))].filter((d) => d >= 1 && d <= 7) : [];
    if (!days.length) throw new HttpError(400, 'Pick at least one day.');
    const room = str(c.body, 'room', { optional: true, max: 30 });
    db.tx(() => {
      db.run('DELETE FROM class_periods WHERE class_id = ?', [k.id]);
      for (const d of days) db.run('INSERT INTO class_periods (id, class_id, weekday, starts, ends, room) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), k.id, d, bell.starts, bell.ends, room]);
    });
    return { clashes: clashes(allSlots(u.school_id)) };
  });

  // ---------- booking rooms and equipment ----------
  type Item = { id: string; school_id: string; kind: 'room' | 'equipment'; name: string; details: string; quantity: number };
  type Booking = { id: string; item_id: string; user_id: string; day: string; starts: string; ends: string; quantity: number; why: string };
  /** What is left of an item in a stretch of a day, and who has the rest. A class timetabled in a room holds it. */
  const freeIn = (it: Item, day: string, span: { starts: string; ends: string }, slots: TimetableSlot[]) => {
    const held = db.all<Booking>('SELECT * FROM bookings WHERE item_id = ? AND day = ?', [it.id, day]).filter((b) => overlaps(b, span));
    const cls = it.kind === 'room' ? slots.find((s) => s.weekday === ctx.weekdayOf(day) && sameRoom(s.room, it.name) && overlaps(s, span)) : undefined;
    const free = cls ? 0 : Math.max(0, it.quantity - held.reduce((t, b) => t + b.quantity, 0));
    return { free, held, why: cls ? cls.className : held.map((b) => `${ctx.nameOf(b.user_id)}${it.quantity > 1 ? ` (${b.quantity})` : ''}`).join(', ') };
  };
  route('GET', '/bookings', (c) => {
    const u = ctx.requireStaff(c);
    const day = isDate(c.url.searchParams.get('date')) ? c.url.searchParams.get('date')! : ctx.todayOf(u.id);
    const periods = bells(u.school_id);
    const slots = allSlots(u.school_id);
    return {
      day,
      bells: periods,
      items: db.all<Item>('SELECT * FROM bookables WHERE school_id = ? ORDER BY kind DESC, name', [u.school_id]).map((it): Bookable => ({
        id: it.id, kind: it.kind, name: it.name, details: it.details, quantity: it.quantity,
        slots: periods.map((p) => {
          const f = freeIn(it, day, p, slots);
          const mine = f.held.find((b) => b.user_id === u.id);
          return { free: f.free, why: f.why, mine: mine ? { id: mine.id, quantity: mine.quantity } : null };
        }),
      })),
    };
  });
  route('POST', '/bookings', (c) => {
    const u = ctx.requireStaff(c);
    const it = db.get<Item>('SELECT * FROM bookables WHERE id = ? AND school_id = ?', [str(c.body, 'itemId', { max: 64 }), u.school_id]);
    if (!it) throw new HttpError(404, 'That is no longer on the list.');
    const span = bells(u.school_id)[Number(c.body.period)];
    if (!span) throw new HttpError(400, 'Pick a period.');
    if (!isDate(c.body.date) || c.body.date < ctx.todayOf(u.id)) throw new HttpError(400, 'Pick a day that is still to come.');
    const quantity = Math.round(num(c.body, 'quantity', 1, 1, it.quantity)!);
    const weeks = Math.round(num(c.body, 'weeks', 1, 1, 20)!);
    const why = str(c.body, 'why', { optional: true, max: 120 });
    const slots = allSlots(u.school_id);
    const days = Array.from({ length: weeks }, (_, w) => addDays(c.body.date as string, w * 7));
    db.tx(() => {
      for (const d of days) {
        const f = freeIn(it, d, span, slots);
        if (f.free < quantity) throw new HttpError(409, `${it.name} is ${f.free ? `down to ${f.free}` : 'taken'} on ${d}${f.why ? ` (${f.why})` : ''}. Nothing was booked.`);
        db.run('INSERT INTO bookings (id, item_id, user_id, day, starts, ends, quantity, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [randomUUID(), it.id, u.id, d, span.starts, span.ends, quantity, why]);
      }
    });
    return { booked: days.length };
  });
  route('DELETE', '/bookings/:id', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const b = db.get<Booking & { name: string; school_id: string }>('SELECT b.*, i.name, i.school_id FROM bookings b JOIN bookables i ON i.id = b.item_id WHERE b.id = ?', [id!]);
    if (!b || b.school_id !== u.school_id || (b.user_id !== u.id && u.role !== 'admin')) throw new HttpError(404, 'Booking not found.');
    db.run('DELETE FROM bookings WHERE id = ?', [b.id]);
    if (b.user_id !== u.id) ctx.notify(b.user_id, { kind: 'booking', title: `Your booking was cancelled: ${b.name}`, body: `${b.day}, ${b.starts}. Ask the office if you still need it.`, link: 'bookings' });
    return { ok: true };
  });
  route('POST', '/school/bookables', (c) => {
    const u = ctx.requireAdmin(c);
    const id = randomUUID();
    const kind = c.body.kind === 'equipment' ? 'equipment' : 'room';
    db.run('INSERT INTO bookables (id, school_id, kind, name, details, quantity) VALUES (?, ?, ?, ?, ?, ?)', [id, u.school_id, kind, str(c.body, 'name', { max: 60 }), str(c.body, 'details', { optional: true, max: 200 }), kind === 'room' ? 1 : Math.round(num(c.body, 'quantity', 1, 1, 1000)!)]);
    return { id };
  });
  route('DELETE', '/school/bookables/:id', (c, [id]) => {
    db.run('DELETE FROM bookables WHERE id = ? AND school_id = ?', [id!, ctx.requireAdmin(c).school_id]);
    return { ok: true };
  });
  ctx.addCalendar((u, from, to) => {
    if (u.role === 'student' || u.role === 'parent') return [];
    const tz = ctx.localTz(u.id);
    return db
      .all<Booking & { name: string }>('SELECT b.*, i.name FROM bookings b JOIN bookables i ON i.id = b.item_id WHERE b.user_id = ? AND b.day >= ? AND b.day <= ?', [u.id, from.slice(0, 10), to.slice(0, 10)])
      .map((b) => ({ id: `booking:${b.id}`, type: 'meeting', title: `Booked: ${b.name}`, classId: '', className: b.why, at: zonedToUtc(`${b.day}T${b.starts}`, tz), allDay: false, kind: 'booking', link: 'bookings', status: '' }));
  });
}
