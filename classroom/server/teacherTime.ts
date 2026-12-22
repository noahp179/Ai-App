// Round 13, teacher time: class assistant, comment bank, quiet hours, copying a course, exports and late work rules.
import { randomUUID } from 'node:crypto';
import type { AssistantAction, AssistantMessage, BankComment, CourseCopyPreview, LatePolicy, Question, QuietHours } from '../shared';
import { callModel, classifyStudentMessage } from './ai';
import { countRevision, parseResubmit } from './revise';
import type { AppCtx, Cell } from './context';
import { code, HttpError, num, str, type AssignmentRow, type ClassRow, type UserRow } from './core';
import { daysLate, heldUntil, lateRuleText, latePenalty, parseLate, parseQuiet } from './late';
import { addDays, localDate, zonedToUtc } from './study';

/** One spreadsheet cell. A leading =, +, - or @ would run as a formula in Excel, so those get an apostrophe. */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

const EXPORTS = ['gradebook', 'attendance', 'ai-use', 'missing', 'students'] as const;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const list = (names: string[], max = 12) => (names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', '));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function registerTeacherTime(ctx: AppCtx) {
  const { db, route, now } = ctx;

  // ---------- late work rules ----------
  const policyOf = (classId: string): LatePolicy => parseLate(db.get<{ late_policy: string }>('SELECT late_policy FROM classes WHERE id = ?', [classId])?.late_policy);
  /** Takes the class's late penalty off a mark that was just saved. Keeps the mark before it, so it can be waived. */
  const applyLate = (submissionId: string) => {
    const r = db.get<{ final_percent: number; late_waived: number; submitted_at: string | null; due: string | null; class_id: string; kind: string; resubmit: string; before: number | null }>(
      `SELECT g.final_percent, g.late_waived, COALESCE(s.first_submitted_at, s.submitted_at) AS submitted_at, COALESCE(t.due_override, a.due_at) AS due, a.class_id, a.kind, a.resubmit,
         (SELECT v.percent FROM submission_versions v WHERE v.submission_id = s.id ORDER BY v.n DESC LIMIT 1) AS before
       FROM grades g JOIN submissions s ON s.id = g.submission_id JOIN assignments a ON a.id = s.assignment_id
       LEFT JOIN assignment_targets t ON t.assignment_id = a.id AND t.student_id = s.student_id WHERE g.submission_id = ?`,
      [submissionId],
    );
    if (!r) return;
    const days = r.kind === 'practice' ? 0 : daysLate(r.due, r.submitted_at);
    const penalty = latePenalty(policyOf(r.class_id), days);
    const off = r.late_waived ? 0 : penalty;
    const own = Math.max(0, Math.round((r.final_percent - off) * 10) / 10);
    db.run('UPDATE grades SET raw_percent = ?, late_days = ?, late_penalty = ?, own_percent = ?, final_percent = ? WHERE submission_id = ?', [
      r.final_percent,
      penalty ? days : 0,
      penalty,
      own,
      // A revised version counts the way the teacher chose.
      r.before === null ? own : countRevision(parseResubmit(r.resubmit), r.before, own),
      submissionId,
    ]);
  };
  route('GET', '/classes/:id/late-policy', (c, [id]) => {
    const k = ctx.memberClass(ctx.requireUser(c), id!);
    const p = policyOf(k.id);
    return { policy: p, text: lateRuleText(p) };
  });
  route('PUT', '/classes/:id/late-policy', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const p: LatePolicy = {
      on: c.body.on === true,
      graceDays: Math.round(num(c.body, 'graceDays', 1, 0, 14)!),
      perDay: num(c.body, 'perDay', 5, 0, 100)!,
      max: num(c.body, 'max', 20, 0, 100)!,
    };
    const before = policyOf(k.id);
    db.run('UPDATE classes SET late_policy = ? WHERE id = ?', [JSON.stringify(p), k.id]);
    if (p.on && JSON.stringify(before) !== JSON.stringify(p))
      for (const s of ctx.studentsIn(k.id)) ctx.notify(s.id, { kind: 'class', title: `Late work in ${k.name}`, body: lateRuleText(p), link: `class/${k.id}`, key: `late-policy:${k.id}` });
    return { policy: p, text: lateRuleText(p) };
  });
  /** What the student would lose by handing this in now. */
  route('GET', '/assignments/:id/late', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const a = ctx.assignmentRow(id!);
    if (!ctx.isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    const p = policyOf(a.class_id);
    const cell = ctx.cellFor(a, u.id);
    const days = a.kind === 'practice' ? 0 : daysLate(cell?.dueAt ?? null, cell?.submittedAt ?? now());
    return { text: a.kind === 'practice' || !cell?.dueAt ? '' : lateRuleText(p), days, penalty: latePenalty(p, days), submitted: !!cell?.submittedAt };
  });
  route('PUT', '/submissions/:id/late', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const s = db.get<{ id: string; assignment_id: string; student_id: string }>('SELECT id, assignment_id, student_id FROM submissions WHERE id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    const a = ctx.assignmentRow(s.assignment_id);
    ctx.teacherClass(u, a.class_id);
    const waived = c.body.waived === true;
    // Put the mark back to what it was before the penalty, then apply the choice.
    db.run('UPDATE grades SET late_waived = ?, final_percent = COALESCE(raw_percent, final_percent) WHERE submission_id = ?', [waived ? 1 : 0, s.id]);
    applyLate(s.id);
    if (waived) ctx.notify(s.student_id, { kind: 'graded', title: `Late penalty removed: ${a.title}`, body: `${u.name} removed the late penalty from your mark.`, link: `assignment/${a.id}`, key: `late-waived:${a.id}` });
    return { ok: true, grade: ctx.gradeOf(s.id) };
  });

  // ---------- quiet hours ----------
  const quietOf = (userId: string) => parseQuiet(db.get<{ quiet_hours: string }>('SELECT quiet_hours FROM users WHERE id = ?', [userId])?.quiet_hours);
  const isStaff = (role: string) => role === 'teacher' || role === 'admin';
  const quietUntil = (userId: string) => heldUntil(quietOf(userId), now(), ctx.localTz(userId));
  const soundsUrgent = (body: string) => classifyStudentMessage(body, { mode: 'open', maxMessages: 1, blockedTopics: [], materials: '', instructions: '', title: '' }, []).some((f) => f.kind === 'safety');
  /** True when the message waits for the teacher's morning. Safety messages, and ones marked urgent, never wait. */
  const holdMessage = (from: UserRow, toId: string, messageId: string, body: string, urgent: boolean): boolean => {
    if (isStaff(from.role) || urgent || soundsUrgent(body)) return false;
    const to = db.get<{ role: string }>('SELECT role FROM users WHERE id = ?', [toId]);
    if (!to || !isStaff(to.role)) return false;
    const until = quietUntil(toId);
    if (!until) return false;
    db.run('INSERT OR REPLACE INTO message_holds (message_id, user_id, until) VALUES (?, ?, ?)', [messageId, toId, until]);
    return true;
  };
  type Held = { message_id: string; user_id: string; thread_id: string; subject: string; author: string; body: string; created_at: string };
  const release = (where: string, params: string[]) => {
    const rows = db.all<Held>(
      `SELECT h.message_id, h.user_id, m.thread_id, t.subject, u.name AS author, m.body, m.created_at FROM message_holds h
       JOIN messages m ON m.id = h.message_id JOIN msg_threads t ON t.id = m.thread_id JOIN users u ON u.id = m.author_id WHERE ${where} ORDER BY m.created_at`,
      params,
    );
    for (const r of rows) {
      db.run('DELETE FROM message_holds WHERE message_id = ? AND user_id = ?', [r.message_id, r.user_id]);
      // Opening the conversation overnight must not leave a held message marked as read.
      const before = new Date(Date.parse(r.created_at) - 1).toISOString();
      db.run('UPDATE msg_members SET last_read_at = MIN(last_read_at, ?) WHERE thread_id = ? AND user_id = ? AND last_read_at IS NOT NULL', [before, r.thread_id, r.user_id]);
      ctx.notify(r.user_id, { kind: 'message', title: `Message from ${r.author}: ${r.subject}`, body: r.body.slice(0, 140), link: `messages/${r.thread_id}`, key: `held:${r.message_id}` });
      ctx.publish(r.user_id, 'message', { threadId: r.thread_id });
    }
    return rows.length;
  };
  const quietFor = (threadId: string, meId: string) => {
    const mine = db.get<{ n: number; until: string | null }>('SELECT COUNT(*) AS n, MIN(h.until) AS until FROM message_holds h JOIN messages m ON m.id = h.message_id WHERE m.thread_id = ? AND h.user_id = ?', [threadId, meId]);
    const me = db.get<{ role: string }>('SELECT role FROM users WHERE id = ?', [meId]);
    const quiet =
      me && !isStaff(me.role)
        ? db
            .all<{ id: string; name: string; role: string }>('SELECT u.id, u.name, u.role FROM msg_members m JOIN users u ON u.id = m.user_id WHERE m.thread_id = ? AND m.user_id != ?', [threadId, meId])
            .filter((m) => isStaff(m.role))
            .map((m) => ({ name: m.name, until: quietUntil(m.id) }))
            .filter((m): m is { name: string; until: string } => !!m.until)
        : [];
    return { ...(mine?.until ? { held: { count: Number(mine.n), until: mine.until } } : {}), ...(quiet.length ? { quiet } : {}) };
  };
  route('GET', '/me/quiet-hours', (c) => {
    const u = ctx.requireStaff(c);
    const waiting = db.get<{ n: number; until: string | null }>('SELECT COUNT(*) AS n, MIN(until) AS until FROM message_holds WHERE user_id = ?', [u.id]);
    return { ...quietOf(u.id), waiting: Number(waiting?.n ?? 0), until: waiting?.until ?? null, quietNow: !!quietUntil(u.id) };
  });
  route('PUT', '/me/quiet-hours', (c) => {
    const u = ctx.requireStaff(c);
    const time = (key: string) => {
      const v = str(c.body, key, { max: 5 });
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new HttpError(400, 'Pick a start and end time.');
      return v;
    };
    const q: QuietHours = { on: c.body.on === true, from: time('from'), to: time('to'), weekends: c.body.weekends !== false };
    db.run('UPDATE users SET quiet_hours = ? WHERE id = ?', [JSON.stringify(q), u.id]);
    if (!q.on) release('h.user_id = ?', [u.id]);
    return q;
  });
  route('POST', '/me/quiet-hours/show', (c) => ({ shown: release('h.user_id = ?', [ctx.requireStaff(c).id]) }));
  /** Before writing: who is in quiet hours, and when they will see it. */
  route('GET', '/messages/quiet/:id', (c, [id]) => {
    const u = ctx.requireUser(c);
    const to = db.get<{ id: string; name: string; role: string; school_id: string }>('SELECT id, name, role, school_id FROM users WHERE id = ?', [id!]);
    return { until: to && to.school_id === u.school_id && isStaff(to.role) && !isStaff(u.role) ? quietUntil(to.id) : null };
  });

  // ---------- comment bank ----------
  const comments = (userId: string) => db.all<BankComment>('SELECT id, body, shortcut, uses FROM comment_bank WHERE user_id = ? ORDER BY uses DESC, created_at', [userId]);
  const cleanShortcut = (raw: string) => raw.toLowerCase().replace(/^\//, '').replace(/[^a-z0-9-]/g, '').slice(0, 16);
  const myComment = (u: UserRow, id: string) => {
    const r = db.get<{ id: string }>('SELECT id FROM comment_bank WHERE id = ? AND user_id = ?', [id, u.id]);
    if (!r) throw new HttpError(404, 'Comment not found.');
    return r;
  };
  const freeShortcut = (u: UserRow, sc: string, except = '') => {
    if (sc && db.get('SELECT 1 FROM comment_bank WHERE user_id = ? AND shortcut = ? AND id != ?', [u.id, sc, except])) throw new HttpError(409, `You already use /${sc} for another comment.`);
    return sc;
  };
  route('GET', '/comment-bank', (c) => comments(ctx.requireStaff(c).id));
  route('POST', '/comment-bank', (c) => {
    const u = ctx.requireStaff(c);
    const body = str(c.body, 'body', { max: 1000 });
    if (db.get('SELECT 1 FROM comment_bank WHERE user_id = ? AND body = ?', [u.id, body])) throw new HttpError(409, 'That comment is already in your bank.');
    db.run('INSERT INTO comment_bank (id, user_id, body, shortcut, created_at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), u.id, body, freeShortcut(u, cleanShortcut(str(c.body, 'shortcut', { optional: true, max: 30 }))), now()]);
    return comments(u.id);
  });
  route('PUT', '/comment-bank/:id', (c, [id]) => {
    const u = ctx.requireStaff(c);
    myComment(u, id!);
    db.run('UPDATE comment_bank SET body = ?, shortcut = ? WHERE id = ?', [str(c.body, 'body', { max: 1000 }), freeShortcut(u, cleanShortcut(str(c.body, 'shortcut', { optional: true, max: 30 })), id!), id!]);
    return comments(u.id);
  });
  route('POST', '/comment-bank/:id/use', (c, [id]) => {
    myComment(ctx.requireStaff(c), id!);
    db.run('UPDATE comment_bank SET uses = uses + 1 WHERE id = ?', [id!]);
    return { ok: true };
  });
  route('DELETE', '/comment-bank/:id', (c, [id]) => {
    const u = ctx.requireStaff(c);
    myComment(u, id!);
    db.run('DELETE FROM comment_bank WHERE id = ?', [id!]);
    return comments(u.id);
  });

  // ---------- copy a course ----------
  /** Copies one row of a table, changing the given columns. Columns added later come along by themselves. */
  const copyRow = (table: 'assignments' | 'classes' | 'lessons' | 'lesson_files' | 'flashcards' | 'class_periods', id: string, change: Record<string, string | number | null>) => {
    const row = db.get<Record<string, string | number | null>>(`SELECT * FROM ${table} WHERE id = ?`, [id])!;
    const next = { ...row, ...change };
    const cols = Object.keys(next);
    db.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((x) => next[x] ?? null));
  };
  const copyPlan = (k: ClassRow, startOn: string, tz: string) => {
    const work = db.all<AssignmentRow>("SELECT * FROM assignments WHERE class_id = ? AND practice_for IS NULL AND target_group != '__individual__' AND COALESCE(exit_ticket, 0) = 0 ORDER BY COALESCE(due_at, published_at, created_at)", [k.id]);
    const lessons = db.all<{ id: string; date: string }>('SELECT id, date FROM lessons WHERE class_id = ? ORDER BY date', [k.id]);
    const first = [...work.map((a) => (a.published_at ?? a.publish_at ?? a.due_at) && localDate((a.published_at ?? a.publish_at ?? a.due_at)!, tz)), ...lessons.map((l) => l.date)].filter((x): x is string => !!x).sort()[0];
    // Whole weeks, so a Tuesday quiz stays on a Tuesday.
    const weeks = first ? Math.ceil((Date.parse(startOn) - Date.parse(first)) / (7 * 864e5)) : 0;
    /** Same wall-clock time on the shifted day, even across a daylight saving change. */
    const shift = (iso: string | null) => {
      if (!iso) return null;
      const time = new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
      return zonedToUtc(`${addDays(localDate(iso, tz), weeks * 7)}T${time}`, tz);
    };
    return { work, lessons, weeks, shift };
  };
  route('POST', '/classes/:id/copy', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const startOn = str(c.body, 'startOn', { max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startOn) || Number.isNaN(Date.parse(startOn))) throw new HttpError(400, 'Pick the first day of the new course.');
    const p = copyPlan(k, startOn, ctx.localTz(u.id));
    const cards = db.all<{ id: string }>('SELECT id FROM flashcards WHERE class_id = ?', [k.id]);
    const preview: CourseCopyPreview = {
      weeks: p.weeks,
      assignments: p.work.map((a) => ({ title: a.title, kind: a.kind, dueAt: p.shift(a.due_at) })),
      lessons: p.lessons.length,
      flashcards: cards.length,
      skippedDates: p.work.filter((a) => !a.due_at).length,
    };
    if (c.body.apply !== true) return preview;
    const nid = randomUUID();
    db.tx(() => {
      copyRow('classes', k.id, { id: nid, teacher_id: u.id, name: str(c.body, 'name', { max: 120 }), join_code: code(6), created_at: now(), sis_code: '', copied_from: k.id });
      for (const a of p.work)
        copyRow('assignments', a.id, {
          id: randomUUID(),
          class_id: nid,
          title: a.title,
          due_at: p.shift(a.due_at),
          status: a.status === 'template' ? 'template' : 'draft',
          published_at: null,
          publish_at: c.body.schedule === true && a.status === 'published' && a.published_at && p.shift(a.published_at)! > now() ? p.shift(a.published_at) : null,
          target_group: '',
          practice_of: null,
          created_at: now(),
        });
      for (const l of p.lessons) {
        const lid = randomUUID();
        copyRow('lessons', l.id, { id: lid, class_id: nid, date: addDays(l.date, p.weeks * 7), updated_at: now() });
        for (const f of db.all<{ id: string }>('SELECT id FROM lesson_files WHERE lesson_id = ?', [l.id])) copyRow('lesson_files', f.id, { id: randomUUID(), lesson_id: lid, created_at: now() });
      }
      for (const f of cards) copyRow('flashcards', f.id, { id: randomUUID(), class_id: nid, created_at: now() });
      for (const f of db.all<{ id: string }>('SELECT id FROM class_periods WHERE class_id = ?', [k.id])) copyRow('class_periods', f.id, { id: randomUUID(), class_id: nid });
    });
    return { id: nid, ...preview };
  });

  // ---------- exports ----------
  const exportRows = (k: ClassRow, kind: (typeof EXPORTS)[number], tz: string): unknown[][] => {
    const students = ctx.studentsIn(k.id);
    const work = ctx.publishedIn(k.id);
    const day = (iso: string | null) => (iso ? localDate(iso, tz) : '');
    if (kind === 'students') {
      const parents = (sid: string) => ctx.parentsOf(sid).map((p) => ctx.nameOf(p)).join('; ');
      return [['Student', 'Email', 'Group', 'Parents or guardians'], ...students.map((s) => [s.name, s.email, s.grp, parents(s.id)])];
    }
    if (kind === 'gradebook') {
      const mark = (cell: Cell | null) => (!cell ? '' : cell.state === 'submitted' ? (cell.needsReview ? 'To grade' : cell.percent) : cell.state === 'missing' ? 'Missing' : cell.state === 'excused' ? 'Excused' : '');
      return [
        ['Student', 'Email', 'Average %', 'Missing', 'Late', ...work.map((a) => `${a.title}${a.due_at ? ` (due ${day(a.due_at)})` : ''}`)],
        ...students.map((s) => {
          const cells = work.map((a) => ctx.cellFor(a, s.id));
          const st = ctx.statsOf(cells.filter((x): x is Cell => !!x));
          return [s.name, s.email, st.average ?? '', st.missing, st.late, ...cells.map(mark)];
        }),
      ];
    }
    if (kind === 'attendance') {
      const rows = db.all<{ student_id: string; date: string; status: string }>('SELECT student_id, date, status FROM attendance WHERE class_id = ? ORDER BY date', [k.id]);
      const dates = [...new Set(rows.map((r) => r.date))];
      const at = new Map(rows.map((r) => [`${r.student_id}:${r.date}`, r.status]));
      return [
        ['Student', 'Present', 'Late', 'Absent', 'Excused', ...dates],
        ...students.map((s) => {
          const mine = rows.filter((r) => r.student_id === s.id);
          const n = (x: string) => mine.filter((r) => r.status === x).length;
          return [s.name, n('present'), n('late'), n('absent'), n('excused'), ...dates.map((d) => at.get(`${s.id}:${d}`) ?? '')];
        }),
      ];
    }
    if (kind === 'missing') {
      const out: unknown[][] = [['Student', 'Email', 'Assignment', 'Type', 'Due', 'Days late']];
      for (const s of students)
        for (const a of work) {
          const cell = ctx.cellFor(a, s.id);
          if (cell?.state === 'missing') out.push([s.name, s.email, a.title, a.kind, day(cell.dueAt), daysLate(cell.dueAt, now())]);
        }
      return out;
    }
    const out: unknown[][] = [['Student', 'Assignment', 'AI setting', 'Messages to the tutor', 'Asked for answers', 'Off topic', 'Other flags', 'AI-use score']];
    for (const s of students)
      for (const a of work) {
        const cell = ctx.cellFor(a, s.id);
        if (!cell) continue;
        const flags = db
          .all<{ flags: string }>("SELECT m.flags FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id WHERE x.assignment_id = ? AND x.student_id = ? AND x.kind = 'work' AND m.role = 'student'", [a.id, s.id])
          .map((r) => (JSON.parse(r.flags) as { kind: string }[]).map((f) => f.kind));
        if (!flags.length && cell.aiScore === null) continue;
        const has = (kinds: string[]) => flags.filter((f) => f.some((x) => kinds.includes(x))).length;
        const cheat = ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question'];
        out.push([s.name, a.title, a.ai_mode, flags.length, has(cheat), has(['off_topic']), flags.filter((f) => f.some((x) => !cheat.includes(x) && x !== 'off_topic')).length, cell.aiScore === null ? '' : Math.round(cell.aiScore)]);
      }
    return out;
  };
  route('GET', '/classes/:id/export/:kind', (c, [id, kind]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const what = EXPORTS.find((x) => x === kind);
    if (!what) throw new HttpError(404, 'Nothing to export here.');
    const rows = exportRows(k, what, ctx.localTz(u.id));
    return { filename: `${k.name} ${what} ${ctx.todayOf(u.id)}.csv`.replace(/[^\w .-]+/g, '').replace(/ +/g, '-').toLowerCase(), csv: toCsv(rows), rows: rows.length - 1 };
  });

  // ---------- class assistant ----------
  const saveTurn = (userId: string, role: AssistantMessage['role'], content: string, actions: AssistantAction[] = []): AssistantMessage => {
    const m = { id: randomUUID(), role, content, actions, createdAt: now() };
    db.run('INSERT INTO assistant_messages (id, user_id, role, content, actions, created_at) VALUES (?, ?, ?, ?, ?, ?)', [m.id, userId, role, content, JSON.stringify(actions), m.createdAt]);
    return m;
  };
  const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const SMALL = new Set(['the', 'a', 'an', 'in', 'on', 'of', 'for', 'to', 'and', 'who', 'has', 'have', 'hasn', 'haven', 't', 'not', 'my', 'is', 'class', 'handed', 'turned', 'did', 'homework', 'assignment', 'test', 'quiz', 'missing', 'from', 'this', 'week', 'draft', 'review', 'what', 'how']);
  type Pick = { k: ClassRow; a: ReturnType<AppCtx['publishedIn']>[number] };
  /** The assignment a question is about: the best match on its title's own words, then the most recently due. */
  const findWork = (q: string, classes: ClassRow[]): Pick | null => {
    const asked = new Set(words(q).filter((w) => !SMALL.has(w)));
    let best: (Pick & { score: number }) | null = null;
    for (const k of classes)
      for (const a of ctx.publishedIn(k.id)) {
        const title = new Set(words(a.title));
        const score = [...asked].filter((w) => title.has(w)).length;
        if (score && (!best || score > best.score || (score === best.score && (a.due_at ?? '') > (best.a.due_at ?? '')))) best = { k, a, score };
      }
    return best;
  };
  type Answer = { text: string; actions?: AssistantAction[] };
  const matrix = (k: ClassRow) => ctx.studentsIn(k.id).map((s) => ({ s, cells: ctx.publishedIn(k.id).map((a) => ({ a, cell: ctx.cellFor(a, s.id) })).filter((x): x is { a: Pick['a']; cell: Cell } => !!x.cell) }));

  const whoIsMissing = (q: string, classes: ClassRow[]): Answer => {
    const hit = findWork(q, classes);
    if (hit) {
      const todo = ctx.studentsIn(hit.k.id).map((s) => ({ s, cell: ctx.cellFor(hit.a, s.id) })).filter((x) => x.cell && x.cell.state !== 'submitted' && x.cell.state !== 'excused');
      const total = ctx.studentsIn(hit.k.id).filter((s) => ctx.cellFor(hit.a, s.id)).length;
      if (!todo.length) return { text: `Everyone has handed in **${hit.a.title}** (${hit.k.name}).`, actions: [{ label: 'Open it', link: `assignment/${hit.a.id}` }] };
      const started = todo.filter((x) => x.cell!.state === 'started' || db.get('SELECT 1 FROM submissions WHERE assignment_id = ? AND student_id = ?', [hit.a.id, x.s.id]));
      const late = hit.a.due_at && hit.a.due_at < now();
      return {
        text: `**${todo.length} of ${total}** students haven't handed in **${hit.a.title}** (${hit.k.name})${late ? ', which is past due' : ''}:\n\n${todo.map((x) => `- ${x.s.name}${started.includes(x) ? ' (started)' : ''}`).join('\n')}`,
        actions: [{ label: `Remind ${todo.length === 1 ? todo[0]!.s.name.split(' ')[0] : `all ${todo.length}`}`, remind: { classId: hit.k.id, assignmentId: hit.a.id, studentIds: todo.map((x) => x.s.id) } }, { label: 'Open it', link: `assignment/${hit.a.id}` }],
      };
    }
    const rows = classes.flatMap((k) => matrix(k).map((r) => ({ k, s: r.s, late: r.cells.filter((x) => x.cell.state === 'missing') }))).filter((r) => r.late.length);
    if (!rows.length) return { text: 'Nobody has work past due right now.' };
    rows.sort((x, y) => y.late.length - x.late.length);
    return {
      text: `${plural(rows.length, 'student has', 'students have')} work past due:\n\n${rows
        .slice(0, 15)
        .map((r) => `- **${r.s.name}** (${r.k.name}): ${list(r.late.map((x) => x.a.title), 3)}`)
        .join('\n')}${rows.length > 15 ? `\n\nand ${rows.length - 15} more.` : ''}`,
      actions: classes.slice(0, 3).map((k) => ({ label: `${k.name} gradebook`, link: `class/${k.id}/grades` })),
    };
  };
  const whoIsStruggling = (classes: ClassRow[]): Answer => {
    const rows = classes
      .flatMap((k) => matrix(k).map((r) => ({ k, s: r.s, st: ctx.statsOf(r.cells.map((x) => x.cell)) })))
      .filter((r) => (r.st.average !== null && r.st.average < 60) || r.st.missing >= 2)
      .sort((x, y) => (x.st.average ?? 0) - (y.st.average ?? 0));
    if (!rows.length) return { text: 'Nobody is under 60% or has two or more missing assignments. Nice.' };
    return {
      text: `These students are under 60% or have two or more things missing:\n\n${rows
        .slice(0, 12)
        .map((r) => {
          const weak = ctx.statesFor(r.k.id, r.s.id).filter((x) => x.attempts && x.mastery < 60).sort((a, b) => a.mastery - b.mastery)[0];
          return `- **${r.s.name}** (${r.k.name}): ${r.st.average === null ? 'no marks yet' : `${Math.round(r.st.average)}%`}${r.st.missing ? `, ${r.st.missing} missing` : ''}${weak ? `. Weakest skill: ${weak.description.toLowerCase().replace(/\.$/, '')}` : ''}`;
        })
        .join('\n')}`,
      actions: rows.slice(0, 3).map((r) => ({ label: `Open ${r.s.name}`, link: `class/${r.k.id}/student/${r.s.id}` })),
    };
  };
  const toGrade = (classes: ClassRow[]): Answer => {
    const rows = classes.flatMap((k) => ctx.publishedIn(k.id).map((a) => ({ k, a, n: ctx.studentsIn(k.id).filter((s) => ctx.cellFor(a, s.id)?.needsReview).length }))).filter((r) => r.n);
    if (!rows.length) return { text: 'Nothing is waiting for you to grade.' };
    return {
      text: `${plural(rows.reduce((t, r) => t + r.n, 0), 'submission needs', 'submissions need')} you to grade written answers:\n\n${rows.map((r) => `- **${r.a.title}** (${r.k.name}): ${r.n}`).join('\n')}`,
      actions: rows.slice(0, 3).map((r) => ({ label: `Grade ${r.a.title}`, link: `assignment/${r.a.id}` })),
    };
  };
  const howIsClass = (q: string, classes: ClassRow[]): Answer => {
    const hit = findWork(q, classes);
    if (hit) {
      const cells = ctx.studentsIn(hit.k.id).map((s) => ({ s, cell: ctx.cellFor(hit.a, s.id) })).filter((x): x is { s: (typeof x)['s']; cell: Cell } => !!x.cell);
      const st = ctx.statsOf(cells.filter((x) => x.cell.state === 'submitted').map((x) => x.cell));
      const wrong = ctx.misconceptionsFor(ctx.assignmentRow(hit.a.id)).slice(0, 2);
      const low = cells.filter((x) => x.cell.percent !== null && !x.cell.needsReview && x.cell.percent < 60).map((x) => x.s.name);
      return {
        text: `**${hit.a.title}** (${hit.k.name}): ${st.submitted} of ${cells.length} handed in${st.average !== null ? `, average **${Math.round(st.average)}%**` : ''}.${low.length ? `\n\nUnder 60%: ${list(low)}.` : ''}${wrong.length ? `\n\nCommon mistakes:\n\n${wrong.map((w) => `- Question ${w.n}: ${w.idea}`).join('\n')}` : ''}`,
        actions: [{ label: 'Open results', link: `assignment/${hit.a.id}` }],
      };
    }
    return {
      text: classes
        .map((k) => {
          const st = ctx.statsOf(matrix(k).flatMap((r) => r.cells.map((x) => x.cell)));
          return `**${k.name}**: average ${st.average === null ? 'not available yet' : `**${Math.round(st.average)}%**`}, ${st.missing} missing, ${st.toReview} to grade.`;
        })
        .join('\n\n'),
      actions: classes.slice(0, 3).map((k) => ({ label: `Open ${k.name}`, link: `class/${k.id}/grades` })),
    };
  };
  const whatIsDue = (classes: ClassRow[], tz: string): Answer => {
    const until = new Date(Date.parse(now()) + 7 * 864e5).toISOString();
    const rows = classes.flatMap((k) => ctx.publishedIn(k.id).filter((a) => a.due_at && a.due_at >= now() && a.due_at <= until).map((a) => ({ k, a }))).sort((x, y) => x.a.due_at!.localeCompare(y.a.due_at!));
    if (!rows.length) return { text: 'Nothing is due in the next 7 days.', actions: [{ label: 'Open the calendar', link: 'calendar' }] };
    return {
      text: `Due in the next 7 days:\n\n${rows.map((r) => `- **${r.a.title}** (${r.k.name}): ${new Date(r.a.due_at!).toLocaleString('en-CA', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz })}`).join('\n')}`,
      actions: [{ label: 'Open the calendar', link: 'calendar' }],
    };
  };
  const whoIsAway = (u: UserRow, classes: ClassRow[]): Answer => {
    const today = ctx.todayOf(u.id);
    const parts = classes.map((k) => {
      const rows = db.all<{ name: string; status: string }>("SELECT u.name, a.status FROM attendance a JOIN users u ON u.id = a.student_id WHERE a.class_id = ? AND a.date = ? AND a.status != 'present' ORDER BY u.name", [k.id, today]);
      const taken = db.get('SELECT 1 FROM attendance WHERE class_id = ? AND date = ?', [k.id, today]);
      return `**${k.name}**: ${!taken ? 'attendance not taken yet today' : rows.length ? rows.map((r) => `${r.name} (${r.status})`).join(', ') : 'everyone is here'}.`;
    });
    return { text: parts.join('\n\n'), actions: classes.slice(0, 3).map((k) => ({ label: `${k.name} attendance`, link: `class/${k.id}/attendance` })) };
  };
  const tutorTrouble = (classes: ClassRow[]): Answer => {
    const since = new Date(Date.parse(now()) - 7 * 864e5).toISOString();
    const rows = classes.flatMap((k) =>
      db
        .all<{ student_id: string; name: string; flags: string }>("SELECT x.student_id, u.name, m.flags FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id JOIN users u ON u.id = x.student_id WHERE x.class_id = ? AND m.role = 'student' AND m.flags != '[]' AND m.created_at >= ?", [k.id, since])
        .filter((r) => (JSON.parse(r.flags) as { kind: string }[]).some((f) => ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question'].includes(f.kind)))
        .map((r) => ({ ...r, k })),
    );
    if (!rows.length) return { text: 'Nobody has asked the tutor for answers in the last 7 days.' };
    const by = new Map<string, { name: string; k: ClassRow; n: number; id: string }>();
    for (const r of rows) by.set(`${r.k.id}:${r.student_id}`, { name: r.name, k: r.k, id: r.student_id, n: (by.get(`${r.k.id}:${r.student_id}`)?.n ?? 0) + 1 });
    const top = [...by.values()].sort((a, b) => b.n - a.n);
    return {
      text: `${plural(top.length, 'student', 'students')} asked the tutor for answers in the last 7 days. It refused each time.\n\n${top.slice(0, 10).map((t) => `- **${t.name}** (${t.k.name}): ${plural(t.n, 'time')}`).join('\n')}`,
      actions: classes.slice(0, 3).map((k) => ({ label: `${k.name} live monitor`, link: `class/${k.id}/live` })),
    };
  };
  /** A practice set on what the class got wrong lately, saved as a draft so the teacher reads it before anyone sees it. */
  const draftReview = (q: string, u: UserRow, classes: ClassRow[]): Answer => {
    const k = classes[0]!;
    const since = new Date(Date.parse(now()) - 14 * 864e5).toISOString();
    const codes = new Map<string, number>();
    for (const a of ctx.publishedIn(k.id).filter((x) => x.due_at && x.due_at >= since && x.due_at <= now()))
      for (const m of ctx.misconceptionsFor(ctx.assignmentRow(a.id))) for (const s of m.skills) codes.set(s, (codes.get(s) ?? 0) + m.count);
    if (codes.size < 3)
      for (const s of ctx.studentsIn(k.id)) for (const st of ctx.statesFor(k.id, s.id)) if (st.attempts && st.mastery < 60) codes.set(st.code, (codes.get(st.code) ?? 0) + 1);
    const avoid = new Set<string>();
    const picked: { code: string; qs: Question[] }[] = [];
    for (const [cd] of [...codes].sort((a, b) => b[1] - a[1])) {
      if (picked.length === 3) break;
      const qs = ctx.questionsForSkill(cd, 2, `assistant:${k.id}:${cd}:${now()}`, avoid);
      if (qs.length) picked.push({ code: cd, qs });
    }
    if (!picked.length) return { text: `I couldn't find graded mistakes in **${k.name}** that I have questions for. Once some work is graded, or a curriculum is set on the Skills tab, I can draft a review.`, actions: [{ label: 'Open skills', link: `class/${k.id}/skills` }] };
    const tz = ctx.localTz(u.id);
    const wd = WEEKDAYS.findIndex((d) => q.includes(d));
    let due: string | null = null;
    if (wd >= 0) {
      let day = addDays(ctx.todayOf(u.id), 1);
      while (new Date(`${day}T12:00:00Z`).getUTCDay() !== wd) day = addDays(day, 1);
      due = zonedToUtc(`${day}T09:00`, tz);
    }
    const exps = ctx.expectationsFor(k.id);
    const topic = (cd: string) => exps.find((e) => e.code === cd)?.description.replace(/\.$/, '') ?? cd;
    const row = ctx.insertAssignment({
      id: randomUUID(),
      class_id: k.id,
      title: `Review: ${[...new Set(picked.map((p) => exps.find((e) => e.code === p.code)?.strand ?? p.code))].join(' and ')}`,
      kind: 'practice',
      instructions: `This review goes back over what the class found hard lately:\n${picked.map((p) => `- ${topic(p.code)}`).join('\n')}`,
      materials: '',
      questions: JSON.stringify(picked.flatMap((p) => p.qs)),
      ai_mode: 'hints',
      ai_max_messages: 20,
      ai_blocked_topics: '',
      ai_weight: 0,
      time_limit_min: null,
      due_at: due,
      status: 'draft',
      target_group: '',
    });
    return {
      text: `I drafted **${row.title}** for ${k.name}, with ${plural(picked.reduce((t, p) => t + p.qs.length, 0), 'question')} on what the class got wrong most:\n\n${picked.map((p) => `- ${topic(p.code)} (${codes.get(p.code)} wrong)`).join('\n')}\n\n${due ? `It's due ${ctx.dueText(due, u.id).replace(/^Due /, '')}. ` : ''}It's a draft, so students can't see it until you post it. The tutor gives hints on it, never answers.`,
      actions: [{ label: 'Read and post it', link: `assignment/${row.id}/edit` }],
    };
  };
  const HELP = 'Try asking:\n\n- Who hasn\'t handed in the lab?\n- Draft a review for Thursday from this week\'s mistakes\n- Who is struggling?\n- What do I need to grade?\n- What\'s due this week?\n- Who is away today?\n- Who asked the tutor for answers?';

  /** A short picture of the classes for the school's AI. Students are numbered, so their names never leave the school. */
  const snapshot = (classes: ClassRow[]) => {
    const names: string[] = [];
    const text = classes
      .map((k) => {
        const work = ctx.publishedIn(k.id).slice(-8);
        const rows = ctx.studentsIn(k.id).map((s) => {
          names.push(s.name);
          const cells = work.map((a) => ctx.cellFor(a, s.id));
          return `Student ${names.length}: ${cells.map((x) => (!x ? '-' : x.state === 'submitted' ? (x.needsReview ? 'to grade' : `${Math.round(x.percent ?? 0)}%`) : x.state)).join(' | ')}`;
        });
        return `Class ${k.name}\nAssignments: ${work.map((a) => `${a.title} (due ${a.due_at?.slice(0, 10) ?? 'none'})`).join(' | ')}\n${rows.join('\n')}`;
      })
      .join('\n\n')
      .slice(0, 14_000);
    const hide = (s: string) => names.reduce((t, n, i) => t.replaceAll(n, `Student ${i + 1}`), s);
    const show = (s: string) => s.replace(/\bStudent (\d+)\b/g, (m, n: string) => names[Number(n) - 1] ?? m);
    return { text, hide, show };
  };
  const answer = async (u: UserRow, message: string, all: ClassRow[]): Promise<Answer> => {
    const q = message.toLowerCase();
    const named = all.filter((k) => q.includes(k.name.toLowerCase()) || words(k.name).some((w) => w.length > 3 && words(q).includes(w)) || (k.subject && q.includes(k.subject.toLowerCase())));
    const hit = findWork(q, named.length ? named : all);
    const classes = named.length ? named : all;
    if (/\b(draft|make|write|create|build|prepare)\b/.test(q) && /\b(review|practice|worksheet|questions?|quiz|warm.?up)\b/.test(q)) return draftReview(q, u, named.length ? named : hit ? [hit.k] : all);
    if (/\b(hasn['’]?t|haven['’]?t|didn['’]?t|not|missing|late|outstanding|owes?|who still)\b/.test(q) && /\b(hand|turn|submit|miss|late|outstanding|owe|done|finish|work)/.test(q)) return whoIsMissing(q, classes);
    if (/(struggl|behind|at risk|failing|worr|need help|falling)/.test(q)) return whoIsStruggling(classes);
    if (/(to grade|to mark|need(s)? grading|grading|marking|waiting for me)/.test(q)) return toGrade(classes);
    if (/(away|absent|attendance|here today|skipp)/.test(q)) return whoIsAway(u, classes);
    if (/(cheat|asked? .*answers?|flagged|misus|asking the tutor)/.test(q)) return tutorTrouble(classes);
    if (/(due|coming up|this week|next week|deadline)/.test(q) && !hit) return whatIsDue(classes, ctx.localTz(u.id));
    if (/(how did|how is|how are|average|results?|doing|marks?|mistakes?|get wrong|got wrong)/.test(q)) return howIsClass(q, classes);
    const ai = ctx.schoolAi(u.school_id, 'assistant', null);
    if (ai.provider === 'demo') return { text: `I can look things up in your classes and draft work for you, but I didn't understand that one. ${HELP}` };
    const snap = snapshot(classes);
    const text = await callModel(ai, {
      system: `You help a secondary-school teacher with their own classes. Use only the data below; if it doesn't answer the question, say so. Refer to students exactly as "Student N". Be brief. You may draft messages, questions or plans for the teacher to edit. Never write anything that would give a student the answers to assigned work.\n\nToday is ${now().slice(0, 10)}.\n\n${snap.text}`,
      history: [{ role: 'user', content: snap.hide(message) }],
    });
    return { text: snap.show(text) };
  };
  route('GET', '/assistant', (c) => {
    const u = ctx.requireStaff(c);
    return db
      .all<{ id: string; role: AssistantMessage['role']; content: string; actions: string; created_at: string }>('SELECT * FROM (SELECT *, rowid AS r FROM assistant_messages WHERE user_id = ? ORDER BY r DESC LIMIT 60) ORDER BY r', [u.id])
      .map((m): AssistantMessage => ({ id: m.id, role: m.role, content: m.content, actions: JSON.parse(m.actions) as AssistantAction[], createdAt: m.created_at }));
  });
  route('POST', '/assistant', async (c) => {
    const u = ctx.requireStaff(c);
    const message = str(c.body, 'message', { max: 2000 });
    const classes = ctx.staffClassIds(u).map((id) => ctx.classFor(id)).sort((a, b) => a.name.localeCompare(b.name));
    const asked = saveTurn(u.id, 'teacher', message);
    let out: Answer;
    if (!classes.length) out = { text: 'You don\'t have any classes yet. Make one from Home and I can start helping.' };
    else
      try {
        out = await answer(u, message, classes);
      } catch (e) {
        if (e instanceof HttpError) throw e;
        ctx.log(`assistant failed: ${String(e)}`);
        out = { text: 'I couldn\'t reach your school\'s AI just now. Questions about missing work, marks, grading and due dates still work.' };
      }
    return [asked, saveTurn(u.id, 'assistant', out.text, out.actions ?? [])];
  });
  route('DELETE', '/assistant', (c) => {
    db.run('DELETE FROM assistant_messages WHERE user_id = ?', [ctx.requireStaff(c).id]);
    return { ok: true };
  });

  return {
    applyLate,
    holdMessage,
    quietFor,
    /** Delivers messages whose quiet hours are over. */
    tick: () => release('h.until <= ?', [now()]),
  };
}
