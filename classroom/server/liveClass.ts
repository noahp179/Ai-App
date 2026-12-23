// Round 14, live classroom: quiz game, focus mode, seating plans and groups, substitute plan and hall passes.
import { randomUUID } from 'node:crypto';
import type { FocusRoster, FocusSession, HallPass, LiveNow, Question, QuizView, SeatingPlan, SubPlanClass } from '../shared';
import { instantiate, seeded } from '../variants';
import type { AppCtx } from './context';
import { HttpError, num, str, type UserRow } from './core';
import { localDate } from './study';

const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
export type QuizQuestion = { prompt: string; choices: string[]; correct: number; explanation: string };

/** Turns bank questions into quick multiple choice. Number questions get believable wrong answers; written ones are left out. */
export function toQuiz(questions: Question[], seed: string): QuizQuestion[] {
  const rnd = seeded(seed);
  const shuffle = <T>(xs: T[]) => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const out: QuizQuestion[] = [];
  for (const raw of questions) {
    const q = instantiate(raw, rnd);
    let wrong: string[] = [];
    if (q.type === 'mc') wrong = (q.choices ?? []).filter((c) => c !== q.answer);
    else if (q.type === 'numeric' && Number.isFinite(Number(q.answer))) {
      const n = Number(q.answer);
      const step = Number.isInteger(n) ? Math.max(1, Math.round(Math.abs(n) * 0.1)) : Math.abs(n) * 0.1 || 0.1;
      const tidy = (x: number) => String(Math.round(x * 1000) / 1000);
      wrong = [...new Set([n * 2, n + step, n - step, -n, n / 2, n + 2 * step].map(tidy))].filter((x) => x !== tidy(n));
    }
    if (!wrong.length) continue;
    const choices = shuffle([q.answer, ...shuffle(wrong).slice(0, 3)]);
    out.push({ prompt: q.prompt, choices, correct: choices.indexOf(q.answer), explanation: q.explanation ?? '' });
  }
  return out;
}
/** 1000 for an instant right answer down to 500 at the buzzer. */
export const quizPoints = (right: boolean, msUsed: number, seconds: number) => (right ? 500 + Math.round(500 * Math.max(0, 1 - msUsed / (seconds * 1000))) : 0);

/** Splits students into groups. Balanced mixes strong and weak; similar keeps them together. */
export function makeGroups<T extends { score: number | null }>(students: T[], size: number, mode: 'random' | 'balanced' | 'similar', rnd: () => number): T[][] {
  const n = Math.max(1, Math.round(students.length / size));
  const pool = students.map((s) => ({ s, r: rnd() })).sort((a, b) => a.r - b.r).map((x) => x.s);
  if (mode !== 'random') {
    const known = pool.map((s) => s.score).filter((x): x is number => x !== null);
    const mid = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 0;
    pool.sort((a, b) => (b.score ?? mid) - (a.score ?? mid));
  }
  const groups: T[][] = Array.from({ length: n }, () => []);
  if (mode === 'similar') {
    let at = 0;
    groups.forEach((g, i) => {
      const take = Math.floor(pool.length / n) + (i < pool.length % n ? 1 : 0);
      g.push(...pool.slice(at, at + take));
      at += take;
    });
  } else pool.forEach((s, i) => groups[Math.floor(i / n) % 2 === 0 ? i % n : n - 1 - (i % n)]!.push(s));
  return groups.filter((g) => g.length);
}

export function registerLiveClass(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const ms = () => Date.parse(now());
  const staffOf = (classId: string) => {
    const owner = db.get<{ teacher_id: string }>('SELECT teacher_id FROM classes WHERE id = ?', [classId])!.teacher_id;
    const others = db.all<{ user_id: string }>('SELECT user_id FROM class_teachers WHERE class_id = ?', [classId]).map((r) => r.user_id);
    return [...new Set([owner, ...others])].filter((id) => {
      const u = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
      return !!u && ctx.staffClassIds(u).includes(classId);
    });
  };
  const tellClass = (classId: string, event: string, data: Record<string, unknown>) => {
    for (const s of ctx.studentsIn(classId)) ctx.publish(s.id, event, data);
    for (const t of staffOf(classId)) ctx.publish(t, event, data);
  };
  const classIdsOf = (u: UserRow) => (u.role === 'student' ? db.all<{ class_id: string }>('SELECT class_id FROM enrollments WHERE student_id = ?', [u.id]).map((r) => r.class_id) : ctx.staffClassIds(u));

  // ---------- live quiz game ----------
  type Game = { id: string; class_id: string; host_id: string; title: string; questions: string; seconds: number; state: QuizView['state']; q_index: number; q_started_at: string | null; created_at: string };
  type Ans = { user_id: string; q_index: number; choice: number; correct: number; points: number };
  const gameRow = (id: string) => {
    const g = db.get<Game>('SELECT * FROM quiz_games WHERE id = ?', [id]);
    if (!g) throw new HttpError(404, 'Quiz not found.');
    return g;
  };
  const hostGame = (u: UserRow, id: string) => {
    const g = gameRow(id);
    ctx.teacherClass(u, g.class_id);
    return g;
  };
  const msLeft = (g: Game) => (g.state === 'question' && g.q_started_at ? Math.max(0, Date.parse(g.q_started_at) + g.seconds * 1000 - ms()) : 0);
  const playerIds = (id: string) => db.all<{ user_id: string }>('SELECT user_id FROM quiz_players WHERE game_id = ? ORDER BY joined_at', [id]).map((r) => r.user_id);
  /** Closes the question when time is up or everyone has answered, whoever looks first. */
  const settle = (g: Game): Game => {
    if (g.state !== 'question') return g;
    const players = playerIds(g.id).length;
    const answered = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM quiz_answers WHERE game_id = ? AND q_index = ?', [g.id, g.q_index])!.n);
    if (msLeft(g) > 0 && !(players && answered >= players)) return g;
    db.run("UPDATE quiz_games SET state = 'answer' WHERE id = ?", [g.id]);
    return { ...g, state: 'answer' };
  };
  const quizView = (g0: Game, u: UserRow): QuizView => {
    const g = settle(g0);
    const qs = JSON.parse(g.questions) as QuizQuestion[];
    const q = qs[g.q_index] ?? null;
    const isHost = u.role !== 'student';
    const all = db.all<Ans>('SELECT user_id, q_index, choice, correct, points FROM quiz_answers WHERE game_id = ?', [g.id]);
    const open = g.state === 'question';
    const now_ = all.filter((a) => a.q_index === g.q_index);
    // While a question is open, scores leave it out: a jump in someone's score would give the answer away.
    const players = playerIds(g.id)
      .map((id) => ({ id, name: ctx.nameOf(id), score: all.filter((a) => a.user_id === id && !(open && a.q_index === g.q_index)).reduce((t, a) => t + a.points, 0), gained: open ? 0 : (now_.find((a) => a.user_id === id)?.points ?? 0) }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const mine = now_.find((a) => a.user_id === u.id);
    const meAt = players.findIndex((p) => p.id === u.id);
    const showQ = (open || g.state === 'answer') && q;
    return {
      id: g.id,
      classId: g.class_id,
      title: g.title,
      state: g.state,
      index: g.q_index,
      total: qs.length,
      seconds: g.seconds,
      msLeft: msLeft(g),
      isHost,
      question: showQ ? { prompt: q.prompt, choices: q.choices } : null,
      correct: g.state === 'answer' && q ? q.correct : null,
      explanation: g.state === 'answer' && q ? q.explanation : '',
      counts: g.state === 'answer' && q ? q.choices.map((_, i) => now_.filter((a) => a.choice === i).length) : [],
      answered: now_.length,
      players: isHost || g.state === 'done' ? players : players.slice(0, 5),
      me: isHost ? null : { joined: meAt >= 0, choice: mine?.choice ?? null, right: open || !mine ? null : !!mine.correct, gained: open ? 0 : (mine?.points ?? 0), score: players[meAt]?.score ?? 0, rank: meAt + 1 },
    };
  };
  const changed = (g: { id: string; class_id: string }) => tellClass(g.class_id, 'quiz', { gameId: g.id });
  route('GET', '/classes/:id/quizzes', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    return db
      .all<Game>('SELECT * FROM quiz_games WHERE class_id = ? ORDER BY created_at DESC LIMIT 10', [k.id])
      .map((g) => ({ id: g.id, title: g.title, state: g.state, createdAt: g.created_at, questions: (JSON.parse(g.questions) as unknown[]).length, players: playerIds(g.id).length }));
  });
  route('POST', '/classes/:id/quizzes', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const bank = db.get<{ id: string; title: string; questions: string }>('SELECT id, title, questions FROM question_banks WHERE id = ? AND school_id = ?', [str(c.body, 'bankId'), u.school_id]);
    if (!bank) throw new HttpError(404, 'Question bank not found.');
    // A bank that feeds a test still being written must not be played: the game shows the answers.
    for (const a of db.all<{ id: string; title: string; draws: string }>("SELECT a.id, a.title, a.draws FROM assignments a JOIN classes k ON k.id = a.class_id WHERE k.school_id = ? AND a.status = 'published' AND a.draws LIKE '%' || ? || '%'", [u.school_id, bank.id]))
      if (!ctx.reviewIsOpen(a.id)) throw new HttpError(409, `"${a.title}" draws its questions from this bank and isn't past due yet. Playing it now would show students the answers.`);
    const gid = randomUUID();
    const want = num(c.body, 'count', 10, 1, 30)!;
    const pool = toQuiz(JSON.parse(bank.questions) as Question[], gid);
    if (!pool.length) throw new HttpError(400, 'This bank has no multiple choice or number questions to play.');
    const rnd = seeded(`${gid}:order`);
    const picked = pool.map((q) => ({ q, r: rnd() })).sort((a, b) => a.r - b.r).slice(0, want).map((x) => x.q);
    db.run("UPDATE quiz_games SET state = 'done', ended_at = ? WHERE class_id = ? AND state != 'done'", [now(), k.id]);
    db.run('INSERT INTO quiz_games (id, class_id, host_id, title, questions, seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [gid, k.id, u.id, bank.title, JSON.stringify(picked), num(c.body, 'seconds', 20, 5, 120)!, now()]);
    changed({ id: gid, class_id: k.id });
    return { id: gid };
  });
  const player = (u: UserRow, id: string) => {
    const g = gameRow(id);
    ctx.memberClass(u, g.class_id);
    return g;
  };
  route('GET', '/quizzes/:id', (c, [id]) => {
    const u = ctx.requireUser(c);
    return quizView(player(u, id!), u);
  });
  route('POST', '/quizzes/:id/join', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const g = player(u, id!);
    if (g.state === 'done') throw new HttpError(409, 'This quiz is over.');
    db.run('INSERT OR IGNORE INTO quiz_players (game_id, user_id, joined_at) VALUES (?, ?, ?)', [g.id, u.id, now()]);
    for (const t of staffOf(g.class_id)) ctx.publish(t, 'quiz', { gameId: g.id });
    return quizView(g, u);
  });
  route('POST', '/quizzes/:id/answer', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const g = settle(player(u, id!));
    const q = (JSON.parse(g.questions) as QuizQuestion[])[g.q_index];
    if (g.state !== 'question' || !q || num(c.body, 'index', -1, -1, 100) !== g.q_index) throw new HttpError(409, 'Time is up for that question.');
    if (!playerIds(g.id).includes(u.id)) throw new HttpError(403, 'Join the quiz first.');
    const choice = num(c.body, 'choice', null, 0, q.choices.length - 1);
    if (choice === null || !Number.isInteger(choice)) throw new HttpError(400, 'Pick an answer.');
    if (db.get('SELECT 1 FROM quiz_answers WHERE game_id = ? AND q_index = ? AND user_id = ?', [g.id, g.q_index, u.id])) throw new HttpError(409, 'You already answered.');
    const right = choice === q.correct;
    db.run('INSERT INTO quiz_answers (game_id, q_index, user_id, choice, correct, points, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [g.id, g.q_index, u.id, choice, right ? 1 : 0, quizPoints(right, ms() - Date.parse(g.q_started_at!), g.seconds), now()]);
    const after = settle(gameRow(g.id));
    if (after.state !== 'question') changed(g);
    else for (const t of staffOf(g.class_id)) ctx.publish(t, 'quiz', { gameId: g.id });
    return quizView(after, u);
  });
  /** The host moves the game on: start, close the question early, next question, finish. */
  route('POST', '/quizzes/:id/next', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const g = settle(hostGame(u, id!));
    const total = (JSON.parse(g.questions) as unknown[]).length;
    if (g.state === 'question') db.run("UPDATE quiz_games SET state = 'answer' WHERE id = ?", [g.id]);
    else if (g.state !== 'done') {
      if (g.q_index + 1 >= total) db.run("UPDATE quiz_games SET state = 'done', ended_at = ? WHERE id = ?", [now(), g.id]);
      else db.run("UPDATE quiz_games SET state = 'question', q_index = q_index + 1, q_started_at = ? WHERE id = ?", [now(), g.id]);
    }
    changed(g);
    return quizView(gameRow(g.id), u);
  });
  route('POST', '/quizzes/:id/end', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const g = hostGame(u, id!);
    db.run("UPDATE quiz_games SET state = 'done', ended_at = COALESCE(ended_at, ?) WHERE id = ?", [now(), g.id]);
    changed(g);
    return quizView(gameRow(g.id), u);
  });

  // ---------- focus mode ----------
  type Focus = { id: string; class_id: string; host_id: string; assignment_id: string | null; started_at: string; ends_at: string; ended_at: string | null };
  const OFFLINE_MS = 45_000;
  const focusIn = (classId: string) => db.get<Focus>('SELECT * FROM focus_sessions WHERE class_id = ? AND ended_at IS NULL AND ends_at > ? ORDER BY started_at DESC LIMIT 1', [classId, now()]) ?? null;
  const focusView = (f: Focus): FocusSession => ({
    id: f.id,
    classId: f.class_id,
    className: ctx.classFor(f.class_id).name,
    teacherName: ctx.nameOf(f.host_id),
    assignmentId: f.assignment_id,
    assignmentTitle: f.assignment_id ? ctx.assignmentRow(f.assignment_id).title : 'AI tutor',
    endsAt: f.ends_at,
    msLeft: Math.max(0, Date.parse(f.ends_at) - ms()),
  });
  const roster = (f: Focus): FocusRoster => ({
    ...focusView(f),
    students: ctx.studentsIn(f.class_id).map((s) => {
      const p = db.get<{ state: 'here' | 'away'; since: string; seen_at: string; times_left: number; away_ms: number }>('SELECT * FROM focus_presence WHERE session_id = ? AND user_id = ?', [f.id, s.id]);
      const state = !p || (p.state === 'here' && ms() - Date.parse(p.seen_at) > OFFLINE_MS) ? 'offline' : p.state;
      return { id: s.id, name: s.name, state, since: p?.since ?? null, timesLeft: p?.times_left ?? 0, awayMs: (p?.away_ms ?? 0) + (state === 'away' ? ms() - Date.parse(p!.since) : 0) };
    }),
  });
  route('GET', '/classes/:id/focus-mode', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const f = focusIn(k.id);
    return { session: f ? roster(f) : null };
  });
  route('POST', '/classes/:id/focus-mode', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const aid = str(c.body, 'assignmentId', { optional: true, max: 64 }) || null;
    if (aid) {
      const a = ctx.assignmentRow(aid);
      if (a.class_id !== k.id || a.status !== 'published') throw new HttpError(400, 'Pick an assignment that is posted to this class.');
    }
    const minutes = num(c.body, 'minutes', 30, 5, 180)!;
    db.run('UPDATE focus_sessions SET ended_at = ? WHERE class_id = ? AND ended_at IS NULL', [now(), k.id]);
    const f: Focus = { id: randomUUID(), class_id: k.id, host_id: u.id, assignment_id: aid, started_at: now(), ends_at: new Date(ms() + minutes * 60_000).toISOString(), ended_at: null };
    db.run('INSERT INTO focus_sessions (id, class_id, host_id, assignment_id, started_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)', [f.id, f.class_id, f.host_id, f.assignment_id, f.started_at, f.ends_at]);
    tellClass(k.id, 'focusmode', { classId: k.id });
    return { session: roster(f) };
  });
  route('DELETE', '/classes/:id/focus-mode', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    db.run('UPDATE focus_sessions SET ended_at = ? WHERE class_id = ? AND ended_at IS NULL', [now(), k.id]);
    tellClass(k.id, 'focusmode', { classId: k.id });
    return { session: null };
  });
  /** The student's page reports in every few seconds, and at once when they leave or come back. */
  route('POST', '/focus-mode/:id/presence', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const f = db.get<Focus>('SELECT * FROM focus_sessions WHERE id = ?', [id!]);
    if (!f || !ctx.isEnrolled(f.class_id, u.id)) throw new HttpError(404, 'Focus session not found.');
    if (f.ended_at || f.ends_at <= now()) return { over: true };
    const state = c.body.state === 'away' ? 'away' : 'here';
    const p = db.get<{ state: string; since: string }>('SELECT state, since FROM focus_presence WHERE session_id = ? AND user_id = ?', [f.id, u.id]);
    if (!p) db.run('INSERT INTO focus_presence (session_id, user_id, state, since, seen_at, times_left) VALUES (?, ?, ?, ?, ?, ?)', [f.id, u.id, state, now(), now(), state === 'away' ? 1 : 0]);
    else if (p.state === state) db.run('UPDATE focus_presence SET seen_at = ? WHERE session_id = ? AND user_id = ?', [now(), f.id, u.id]);
    else
      db.run('UPDATE focus_presence SET state = ?, since = ?, seen_at = ?, times_left = times_left + ?, away_ms = away_ms + ? WHERE session_id = ? AND user_id = ?', [
        state,
        now(),
        now(),
        state === 'away' ? 1 : 0,
        state === 'here' ? ms() - Date.parse(p.since) : 0,
        f.id,
        u.id,
      ]);
    if (p?.state !== state) for (const t of staffOf(f.class_id)) ctx.publish(t, 'focusmode', { classId: f.class_id, studentId: u.id });
    return { over: false };
  });

  // ---------- seating plan and groups ----------
  const seatingOf = (classId: string): SeatingPlan | null => {
    const p = parse<SeatingPlan | null>(db.get<{ seating: string }>('SELECT seating FROM classes WHERE id = ?', [classId])?.seating, null);
    if (!p) return null;
    const here = new Set(ctx.studentsIn(classId).map((s) => s.id));
    return { ...p, seats: Object.fromEntries(Object.entries(p.seats).filter(([, sid]) => here.has(sid))) };
  };
  const scoreOf = (classId: string, sid: string): number | null => {
    const st = ctx.statesFor(classId, sid).filter((x) => x.attempts);
    if (st.length) return st.reduce((t, x) => t + x.mastery, 0) / st.length;
    return ctx.statsOf(ctx.publishedIn(classId).map((a) => ctx.cellFor(a, sid)).filter((x) => x !== null)).average;
  };
  route('GET', '/classes/:id/room', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const away = new Set(db.all<{ student_id: string }>("SELECT student_id FROM attendance WHERE class_id = ? AND date = ? AND status IN ('absent', 'excused')", [k.id, ctx.todayOf(u.id)]).map((r) => r.student_id));
    return { students: ctx.studentsIn(k.id).map((s) => ({ id: s.id, name: s.name, group: s.grp, away: away.has(s.id) })), seating: seatingOf(k.id), routines: db.get<{ routines: string }>('SELECT routines FROM classes WHERE id = ?', [k.id])!.routines };
  });
  route('PUT', '/classes/:id/seating', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const rows = Math.round(num(c.body, 'rows', 5, 1, 12)!);
    const cols = Math.round(num(c.body, 'cols', 6, 1, 12)!);
    const seats: Record<string, string> = {};
    const used = new Set<string>();
    for (const [at, sid] of Object.entries((c.body.seats ?? {}) as Record<string, unknown>)) {
      const m = /^(\d+)-(\d+)$/.exec(at);
      if (!m || Number(m[1]) >= rows || Number(m[2]) >= cols || typeof sid !== 'string' || used.has(sid) || !ctx.isEnrolled(k.id, sid)) continue;
      used.add(sid);
      seats[at] = sid;
    }
    db.run('UPDATE classes SET seating = ? WHERE id = ?', [JSON.stringify({ rows, cols, seats }), k.id]);
    return seatingOf(k.id);
  });
  route('POST', '/classes/:id/make-groups', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const mode = c.body.mode === 'balanced' || c.body.mode === 'similar' ? c.body.mode : 'random';
    const skip = new Set(Array.isArray(c.body.skip) ? c.body.skip.map(String) : []);
    const pool = ctx.studentsIn(k.id).filter((s) => !skip.has(s.id)).map((s) => ({ id: s.id, name: s.name, score: mode === 'random' ? null : scoreOf(k.id, s.id) }));
    if (!pool.length) throw new HttpError(400, 'There is nobody to put in groups.');
    // Scores decide the groups but aren't sent: the page is often on a projector.
    return { groups: makeGroups(pool, num(c.body, 'size', 4, 2, 12)!, mode, Math.random).map((g) => g.map(({ id: sid, name }) => ({ id: sid, name }))) };
  });
  /** Keeps the groups as the class's work groups, so assignments can be posted to one of them. */
  route('PUT', '/classes/:id/work-groups', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const groups = Array.isArray(c.body.groups) ? (c.body.groups as unknown[]).slice(0, 40) : [];
    db.tx(() =>
      groups.forEach((g, i) => {
        for (const sid of Array.isArray(g) ? g.map(String) : []) db.run('UPDATE enrollments SET grp = ? WHERE class_id = ? AND student_id = ?', [`Group ${i + 1}`, k.id, sid]);
      }),
    );
    return { ok: true };
  });

  // ---------- substitute plan ----------
  route('PUT', '/classes/:id/routines', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    db.run('UPDATE classes SET routines = ? WHERE id = ?', [str(c.body, 'routines', { optional: true, max: 4000 }), k.id]);
    return { ok: true };
  });
  const planFor = (classId: string, date: string) => {
    const p = db.get<{ plan: string; updated_by: string | null; updated_at: string }>('SELECT plan, updated_by, updated_at FROM sub_plans WHERE class_id = ? AND date = ?', [classId, date]);
    return p ? { text: p.plan, by: ctx.nameOf(p.updated_by), at: p.updated_at } : null;
  };
  /** The class's own and co-teachers write the plan. A substitute only reads it. */
  const writesPlans = (u: UserRow, classId: string) => u.role === 'admin' || ctx.markingClassIds(u).includes(classId);
  const subsOn = (classId: string, date: string) =>
    db.all<{ id: string; name: string }>("SELECT u.id, u.name FROM class_teachers t JOIN users u ON u.id = t.user_id WHERE t.class_id = ? AND t.role = 'sub' AND (t.until_date IS NULL OR t.until_date >= ?)", [classId, date]);
  const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  /** A plan for one day. It wins over the lesson for the substitute and leaves the lesson as it was. */
  route('PUT', '/classes/:id/sub-plan/:date', (c, [id, date]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date!) || Number.isNaN(Date.parse(date!))) throw new HttpError(400, 'Pick a day.');
    if (date! < ctx.todayOf(u.id)) throw new HttpError(400, 'That day has passed. Pick today or a later day.');
    const plan = str(c.body, 'plan', { max: 8000 });
    const old = planFor(k.id, date!);
    if (old?.text !== plan) {
      db.run('INSERT INTO sub_plans (class_id, date, plan, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(class_id, date) DO UPDATE SET plan = excluded.plan, updated_by = excluded.updated_by, updated_at = excluded.updated_at', [k.id, date!, plan, u.id, now()]);
      for (const s of subsOn(k.id, date!)) if (s.id !== u.id) ctx.notify(s.id, { kind: 'class', title: `${old ? 'The plan changed' : 'New plan'} for ${k.name}`, body: dayName(date!), link: `sub-plan/${date}` });
    }
    return planFor(k.id, date!);
  });
  route('DELETE', '/classes/:id/sub-plan/:date', (c, [id, date]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    db.run('DELETE FROM sub_plans WHERE class_id = ? AND date = ?', [k.id, date!]);
    return { ok: true };
  });
  route('GET', '/me/sub-plan', (c) => {
    const u = ctx.requireStaff(c);
    const asked = c.url.searchParams.get('date') ?? '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : ctx.todayOf(u.id);
    const classes: SubPlanClass[] = [];
    for (const cid of ctx.staffClassIds(u)) {
      const k = ctx.classFor(cid);
      const l = db.get<{ id: string; title: string; plan: string }>('SELECT id, title, plan FROM lessons WHERE class_id = ? AND date = ?', [cid, date]);
      for (const { starts, ends, room } of ctx.days.meetingsOn(cid, date))
        classes.push({
          classId: cid,
          className: k.name,
          subject: k.subject,
          starts,
          ends,
          room,
          subPlan: planFor(cid, date),
          canEdit: writesPlans(u, cid),
          coveredBy: subsOn(cid, date).map((x) => x.name).join(' and '),
          lesson: l ? { title: l.title, plan: l.plan, files: db.all<{ id: string; name: string; url: string }>('SELECT id, name, url FROM lesson_files WHERE lesson_id = ?', [l.id]) } : null,
          routines: db.get<{ routines: string }>('SELECT routines FROM classes WHERE id = ?', [cid])!.routines,
          students: ctx.studentsIn(cid).map((s) => {
            const a = db.get<{ extra_time_pct: number; notes: string }>("SELECT extra_time_pct, notes FROM accommodations WHERE student_id = ? AND class_id IN (?, '') ORDER BY class_id DESC LIMIT 1", [s.id, cid]);
            return { id: s.id, name: s.name, group: s.grp, supports: a ? [a.extra_time_pct ? `${a.extra_time_pct}% extra time` : '', a.notes].filter(Boolean).join('. ') : '' };
          }),
          seating: seatingOf(cid),
          due: ctx.publishedIn(cid).filter((a) => a.due_at && localDate(a.due_at, ctx.localTz(u.id)) === date).map((a) => a.title),
        });
    }
    const owners = [...new Set(classes.map((x) => ctx.nameOf(ctx.classFor(x.classId).teacher_id)))];
    return { date, dayLabel: ctx.days.cycleOf(u.school_id).days && ctx.days.dayOf(u.school_id, date) ? `Day ${ctx.days.dayOf(u.school_id, date)}` : '', closed: ctx.days.closedOn(u.school_id, date)?.name ?? '', past: date < ctx.todayOf(u.id), teacherName: owners.join(' and ') || u.name, classes: classes.sort((a, b) => a.starts.localeCompare(b.starts)) };
  });

  // ---------- hall passes ----------
  type Pass = { id: string; school_id: string; class_id: string; student_id: string; reason: string; minutes: number; status: HallPass['status']; requested_at: string; decided_by: string | null; out_at: string | null; back_at: string | null };
  const passView = (p: Pass): HallPass => ({
    id: p.id,
    classId: p.class_id,
    className: ctx.classFor(p.class_id).name,
    studentId: p.student_id,
    studentName: ctx.nameOf(p.student_id),
    reason: p.reason,
    minutes: p.minutes,
    status: p.status,
    requestedAt: p.requested_at,
    outAt: p.out_at,
    backAt: p.back_at,
    overdue: !!p.out_at && Date.parse(p.back_at ?? now()) - Date.parse(p.out_at) > p.minutes * 60_000,
    approvedBy: ctx.nameOf(p.decided_by),
  });
  // A request nobody answered is dropped after an hour, and a pass nobody closed stops blocking the next day.
  const openPass = (sid: string) =>
    db.get<Pass>("SELECT * FROM hall_passes WHERE student_id = ? AND ((status = 'requested' AND requested_at > ?) OR (status = 'out' AND out_at > ?)) ORDER BY requested_at DESC LIMIT 1", [sid, new Date(ms() - 3600_000).toISOString(), new Date(ms() - 8 * 3600_000).toISOString()]) ?? null;
  const admins = (schoolId: string) => db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [schoolId]).map((r) => r.id);
  const passChanged = (p: Pass) => {
    for (const id of new Set([p.student_id, ...staffOf(p.class_id), ...admins(p.school_id)])) ctx.publish(id, 'pass', { passId: p.id });
  };
  const REASONS = ['Washroom', 'Water', 'Office', 'Guidance', 'Nurse', 'Library', 'Locker', 'Other'];
  route('POST', '/classes/:id/passes', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const k = ctx.memberClass(u, id!);
    if (openPass(u.id)) throw new HttpError(409, 'You already have a pass open.');
    const reason = str(c.body, 'reason', { max: 40 });
    if (!REASONS.includes(reason)) throw new HttpError(400, 'Pick where you are going.');
    const p: Pass = { id: randomUUID(), school_id: k.school_id, class_id: k.id, student_id: u.id, reason, minutes: num(c.body, 'minutes', 5, 1, 60)!, status: 'requested', requested_at: now(), decided_by: null, out_at: null, back_at: null };
    db.run('INSERT INTO hall_passes (id, school_id, class_id, student_id, reason, minutes, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [p.id, p.school_id, p.class_id, p.student_id, p.reason, p.minutes, p.status, p.requested_at]);
    passChanged(p);
    return passView(p);
  });
  route('PUT', '/passes/:id', (c, [id]) => {
    const u = ctx.requireUser(c);
    const p = db.get<Pass>('SELECT * FROM hall_passes WHERE id = ?', [id!]);
    if (!p) throw new HttpError(404, 'Pass not found.');
    const own = u.id === p.student_id;
    if (!own) ctx.teacherClass(ctx.requireStaff(c), p.class_id);
    const action = String(c.body.action);
    const from = { approve: 'requested', deny: 'requested', cancel: 'requested', back: 'out' }[action];
    if (!from) throw new HttpError(400, 'Unknown action.');
    if (own ? action === 'approve' || action === 'deny' : action === 'cancel') throw new HttpError(403, own ? 'Your teacher has to approve this.' : 'Only the student can cancel a request.');
    if (p.status !== from) throw new HttpError(409, 'This pass has already changed.');
    if (action === 'approve') db.run("UPDATE hall_passes SET status = 'out', out_at = ?, decided_by = ? WHERE id = ?", [now(), u.id, p.id]);
    else if (action === 'deny') db.run("UPDATE hall_passes SET status = 'denied', decided_by = ? WHERE id = ?", [u.id, p.id]);
    else if (action === 'cancel') db.run("UPDATE hall_passes SET status = 'cancelled' WHERE id = ?", [p.id]);
    else db.run("UPDATE hall_passes SET status = 'returned', back_at = ? WHERE id = ?", [now(), p.id]);
    if (action === 'deny') ctx.notify(p.student_id, { kind: 'class', title: 'Not right now', body: `${u.name} can’t let you leave just yet. Ask again in a few minutes.`, link: `class/${p.class_id}` });
    passChanged(p);
    return passView(db.get<Pass>('SELECT * FROM hall_passes WHERE id = ?', [p.id])!);
  });
  /** The office view: who is out right now, and today's passes. */
  route('GET', '/school/passes', (c) => {
    const u = ctx.requireAdmin(c);
    const tz = ctx.localTz(u.id);
    const today = ctx.todayOf(u.id);
    const rows = db.all<Pass>("SELECT * FROM hall_passes WHERE school_id = ? AND status IN ('requested', 'out', 'returned') AND requested_at > ? ORDER BY requested_at DESC", [u.school_id, new Date(ms() - 30 * 3600_000).toISOString()]).filter((p) => localDate(p.requested_at, tz) === today);
    return { out: rows.filter((p) => p.status === 'out').map(passView), today: rows.filter((p) => p.status !== 'requested').map(passView) };
  });

  /** Everything live for this person, for the bar at the top of every page. */
  route('GET', '/me/live', (c): LiveNow => {
    const u = ctx.requireUser(c);
    const mine = classIdsOf(u);
    if (u.role === 'student') {
      const quizzes = mine.flatMap((id) => db.all<{ id: string; title: string }>("SELECT id, title FROM quiz_games WHERE class_id = ? AND state != 'done' AND created_at > ?", [id, new Date(ms() - 3 * 3600_000).toISOString()]).map((g) => ({ ...g, className: ctx.classFor(id).name })));
      const f = mine.map(focusIn).find((x) => x && (!x.assignment_id || ctx.isAssigned(x.assignment_id, u.id)));
      const p = openPass(u.id);
      return { quizzes: ctx.featureOn(u.school_id, 'quizzes') ? quizzes : [], focus: f ? focusView(f) : null, passes: p && ctx.featureOn(u.school_id, 'passes') ? [passView(p)] : [] };
    }
    const cut = new Date(ms() - 3600_000).toISOString();
    const passes = mine.flatMap((id) => db.all<Pass>("SELECT * FROM hall_passes WHERE class_id = ? AND ((status = 'requested' AND requested_at > ?) OR (status = 'out' AND out_at > ?)) ORDER BY requested_at", [id, cut, new Date(ms() - 8 * 3600_000).toISOString()]));
    return { quizzes: [], focus: null, passes: ctx.featureOn(u.school_id, 'passes') ? passes.map(passView) : [] };
  });
}
