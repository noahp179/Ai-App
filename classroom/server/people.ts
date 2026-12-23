// The office's view of everyone at the school: finding people, taking away staff access, and giving or erasing a family's data.
import type { SchoolPerson } from '../shared';
import type { AppCtx } from './context';
import { HttpError, type Ctx, type Row, type UserRow } from './core';

const PAGE = 50;
/** Sign-in records and one-time codes. They are ways in, not information about a person. */
const NOT_EXPORTED = new Set(['sessions', 'parent_codes', 'sso_states', 'message_holds', 'submissions', 'ai_sessions', 'enrollments']);

export function registerPeople(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const mine = (c: Ctx, id: string): { admin: UserRow; person: UserRow } => {
    const admin = ctx.requireAdmin(c);
    const person = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
    if (!person || person.school_id !== admin.school_id) throw new HttpError(404, 'That person was not found at your school.');
    if (person.id === admin.id) throw new HttpError(400, 'You can’t do this to your own account. Ask another school admin.');
    const district = (uid: string) => !!db.get('SELECT 1 FROM district_admins WHERE user_id = ?', [uid]);
    if (district(person.id) && !district(admin.id)) throw new HttpError(403, 'Only a district admin can change this account.');
    return { admin, person };
  };

  route('GET', '/school/people', (c): { total: number; people: SchoolPerson[] } => {
    const u = ctx.requireAdmin(c);
    const kind = c.url.searchParams.get('kind');
    const roles = kind === 'staff' ? "'teacher', 'admin'" : kind === 'parents' ? "'parent'" : "'student'";
    const q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 80).replace(/[\\%_]/g, '\\$&');
    const where = `school_id = ? AND role IN (${roles}) AND (name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')`;
    const args = [u.school_id, `%${q}%`, `%${q}%`];
    const titles = new Map(db.all<{ user_id: string }>('SELECT user_id FROM district_admins').map((d) => [d.user_id, 'District admin']));
    const counsellor = db.get<{ id: string | null }>('SELECT counsellor_id AS id FROM schools WHERE id = ?', [u.school_id])?.id;
    if (counsellor) titles.set(counsellor, 'Counsellor');
    return {
      total: Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE ${where}`, args)?.n ?? 0),
      people: db.all<UserRow>(`SELECT * FROM users WHERE ${where} ORDER BY password_hash = '', name LIMIT ${PAGE}`, args).map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        role: p.role,
        removed: !p.password_hash,
        me: p.id === u.id,
        ...(titles.has(p.id) ? { title: titles.get(p.id) } : {}),
        links:
          p.role === 'student'
            ? db.all<{ id: string; name: string }>('SELECT k.id, k.name FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? ORDER BY k.name', [p.id]).map((k) => ({ text: k.name, href: `class/${k.id}/student/${p.id}` }))
            : p.role === 'parent'
              ? db.all<{ name: string }>('SELECT s.name FROM parent_links l JOIN users s ON s.id = l.student_id WHERE l.parent_id = ? ORDER BY s.name', [p.id]).map((s) => ({ text: s.name, href: '' }))
              : db.all<{ id: string; name: string }>('SELECT id, name FROM classes WHERE teacher_id = ? ORDER BY name', [p.id]).map((k) => ({ text: k.name, href: `class/${k.id}` })),
      })),
    };
  });

  /** Takes away a member of staff's access and hands their classes on. Everything they wrote stays, because it is part of the school's record. */
  route('POST', '/users/:id/remove', (c, [id]) => {
    const { admin, person } = mine(c, id!);
    if (person.role !== 'teacher' && person.role !== 'admin') throw new HttpError(400, 'Only staff accounts can be removed this way.');
    const classes = db.all<{ id: string; name: string }>('SELECT id, name FROM classes WHERE teacher_id = ?', [person.id]);
    const next = typeof c.body.classesTo === 'string' ? db.get<UserRow>("SELECT * FROM users WHERE id = ? AND school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [c.body.classesTo, admin.school_id]) : null;
    if (classes.length && (!next || next.id === person.id)) throw new HttpError(400, `Pick who takes over ${classes.map((k) => k.name).join(', ')}.`);
    const booked = db.all<{ id: string; parent_id: string; starts_at: string }>('SELECT id, parent_id, starts_at FROM interview_slots WHERE teacher_id = ? AND starts_at > ? AND parent_id IS NOT NULL', [person.id, now()]);
    db.tx(() => {
      for (const k of classes) {
        db.run('UPDATE classes SET teacher_id = ? WHERE id = ?', [next!.id, k.id]);
        db.run('DELETE FROM class_teachers WHERE class_id = ? AND user_id = ?', [k.id, next!.id]);
      }
      db.run('DELETE FROM class_teachers WHERE user_id = ?', [person.id]);
      db.run('DELETE FROM interview_slots WHERE teacher_id = ? AND starts_at > ?', [person.id, now()]);
      db.run('DELETE FROM office_slots WHERE teacher_id = ? AND starts_at > ?', [person.id, now()]);
      db.run('UPDATE schools SET counsellor_id = NULL WHERE counsellor_id = ?', [person.id]);
      db.run('DELETE FROM district_admins WHERE user_id = ?', [person.id]);
      // An account with no password can't be signed in to, by password or by Google or Microsoft. A new password opens it again.
      db.run("UPDATE users SET password_hash = '' WHERE id = ?", [person.id]);
      db.run('DELETE FROM sessions WHERE user_id = ?', [person.id]);
    });
    for (const b of booked) ctx.notify(b.parent_id, { kind: 'interview', title: `Your interview with ${person.name} is cancelled`, body: 'They no longer work at the school. Book another time with your child’s new teacher.', link: 'interviews' });
    if (next && next.id !== admin.id && classes.length) ctx.notify(next.id, { kind: 'roster', title: `You now teach ${classes.map((k) => k.name).join(', ')}`, body: `${admin.name} moved ${classes.length === 1 ? 'it' : 'them'} to you from ${person.name}.`, link: classes.length === 1 ? `class/${classes[0]!.id}` : '' });
    return { ok: true };
  });

  const tables = () => db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  /** Every column that points at a person, read from the database itself so a new table can't be forgotten. */
  const personColumns = (table: string) => db.all<{ table: string; from: string }>(`PRAGMA foreign_key_list(${table})`).filter((f) => f.table === 'users').map((f) => f.from);

  route('GET', '/users/:id/export', (c, [id]) => {
    const { person } = mine(c, id!);
    if (person.role !== 'student') throw new HttpError(400, 'Only a student’s data can be downloaded here.');
    const json = (s: unknown) => {
      try {
        return JSON.parse(String(s)) as unknown;
      } catch {
        return s;
      }
    };
    const other: Record<string, Row[]> = {};
    for (const t of tables()) {
      if (NOT_EXPORTED.has(t)) continue;
      const cols = personColumns(t);
      if (!cols.length) continue;
      const rows = db.all<Row>(`SELECT * FROM ${t} WHERE ${cols.map((x) => `${x} = ?`).join(' OR ')}`, cols.map(() => person.id));
      if (rows.length) other[t] = rows.map(({ token: _token, ...r }) => r);
    }
    return {
      madeAt: now(),
      student: { name: person.name, email: person.email },
      classes: db.all<Row>('SELECT k.name, k.subject, t.name AS teacher, e.joined_at AS joinedAt FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ?', [person.id]),
      work: db
        .all<Row>(
          `SELECT a.title, k.name AS class, a.questions, s.answers, s.reflection, s.started_at AS startedAt, s.submitted_at AS submittedAt, g.final_percent AS finalPercent, g.work_score AS workScore, g.work_max AS workMax, g.work_detail AS marks, g.ai_score AS aiUseScore, g.teacher_comment AS teacherComment
           FROM submissions s JOIN assignments a ON a.id = s.assignment_id JOIN classes k ON k.id = a.class_id LEFT JOIN grades g ON g.submission_id = s.id WHERE s.student_id = ? ORDER BY s.started_at`,
          [person.id],
        )
        .map(({ questions, answers, marks, ...r }) => ({ ...r, answers: json(answers), marks: json(marks), questions: (json(questions) as { id: string; prompt: string }[]).map((q) => ({ id: q.id, question: q.prompt })) })),
      tutorChats: db.all<{ id: string; kind: string; class: string | null; at: string }>('SELECT s.id, s.kind, k.name AS class, s.last_active_at AS at FROM ai_sessions s LEFT JOIN classes k ON k.id = s.class_id WHERE s.student_id = ? ORDER BY s.last_active_at', [person.id]).map((s) => ({
        class: s.class,
        kind: s.kind,
        lastUsed: s.at,
        messages: db.all<Row>('SELECT role, content, created_at AS at FROM ai_messages WHERE session_id = ? ORDER BY created_at, rowid', [s.id]),
      })),
      other,
    };
  });

  /** Erases a student or a parent for good. Shared things they started, such as a study group, pass to someone still in them. */
  route('DELETE', '/users/:id', (c, [id]) => {
    const { admin, person } = mine(c, id!);
    if (person.role !== 'student' && person.role !== 'parent') throw new HttpError(400, 'Remove staff instead, so their classes and marks are kept.');
    db.tx(() => {
      db.run('UPDATE study_groups SET created_by = (SELECT student_id FROM study_group_members m WHERE m.group_id = study_groups.id AND m.student_id != ? LIMIT 1) WHERE created_by = ? AND EXISTS (SELECT 1 FROM study_group_members m WHERE m.group_id = study_groups.id AND m.student_id != ?)', [person.id, person.id, person.id]);
      db.run('UPDATE msg_threads SET created_by = (SELECT user_id FROM msg_members m WHERE m.thread_id = msg_threads.id AND m.user_id != ? LIMIT 1) WHERE created_by = ? AND EXISTS (SELECT 1 FROM msg_members m WHERE m.thread_id = msg_threads.id AND m.user_id != ?)', [person.id, person.id, person.id]);
      db.run("UPDATE interview_slots SET parent_id = NULL, student_id = NULL, note = '', booked_at = NULL WHERE student_id = ? OR parent_id = ?", [person.id, person.id]);
      db.run("UPDATE office_slots SET student_id = NULL, topic = '' WHERE student_id = ?", [person.id]);
      db.run("DELETE FROM assignments WHERE target_group = '__individual__' AND id IN (SELECT assignment_id FROM assignment_targets WHERE student_id = ?) AND NOT EXISTS (SELECT 1 FROM assignment_targets t WHERE t.assignment_id = assignments.id AND t.student_id != ?)", [person.id, person.id]);
      // Other people's alerts name the person, so those go too.
      db.run("DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE school_id = ?) AND (instr(title, ?) > 0 OR instr(body, ?) > 0 OR instr(link, ?) > 0)", [admin.school_id, person.name, person.name, person.id]);
      db.run('DELETE FROM users WHERE id = ?', [person.id]);
    });
    return { ok: true };
  });
}
