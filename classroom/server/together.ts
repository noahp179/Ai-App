// Round 16, working together: group projects, office hours, clubs and teams.
import { randomUUID } from 'node:crypto';
import type { CalendarItem, ClubDetail, ClubView, OfficeSlot, ProjectGroupView, ProjectSummary } from '../shared';
import { atRisk } from './safety';
import type { AppCtx } from './context';
import { HttpError, num, str, type Ctx, type UserRow } from './core';
import { makeGroups } from './liveClass';
import { addDays, zonedToUtc } from './study';

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const isIso = (s: unknown): s is string => typeof s === 'string' && !Number.isNaN(Date.parse(s));

export function registerTogether(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const when = (iso: string, userId: string) => ctx.dueText(iso, userId).replace('Due ', '');

  // ---------- group projects ----------
  type GroupRow = { id: string; project_id: string; name: string; class_id: string; title: string; brief: string; due_at: string | null };
  const membersOf = (gid: string) => db.all<{ id: string; name: string }>('SELECT u.id, u.name FROM project_members m JOIN users u ON u.id = m.student_id WHERE m.group_id = ? ORDER BY u.name', [gid]);
  /** The group, for its members and the class's teachers. */
  const groupFor = (c: Ctx, id: string) => {
    const u = ctx.requireUser(c);
    const g = db.get<GroupRow>('SELECT g.id, g.project_id, g.name, p.class_id, p.title, p.brief, p.due_at FROM project_groups g JOIN projects p ON p.id = g.project_id WHERE g.id = ?', [id]);
    if (!g) throw new HttpError(404, 'Group not found.');
    if (u.role === 'student') {
      if (!db.get('SELECT 1 FROM project_members WHERE group_id = ? AND student_id = ?', [g.id, u.id])) throw new HttpError(403, 'This is another group’s space.');
    } else ctx.teacherClass(u, g.class_id);
    return { u, g };
  };
  const log = (gid: string, userId: string, kind: string, text: string) => db.run('INSERT INTO project_log (id, group_id, user_id, kind, text, at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), gid, userId, kind, text.slice(0, 200), now()]);
  const ping = (g: GroupRow) => {
    for (const m of membersOf(g.id)) ctx.publish(m.id, 'project', { groupId: g.id });
    ctx.publish(ctx.classFor(g.class_id).teacher_id, 'project', { groupId: g.id });
  };
  const finished = (title: string) => `finished “${title}”`;
  const view = (g: GroupRow): ProjectGroupView => {
    const logs = db.all<{ user_id: string | null; kind: string; text: string; at: string }>('SELECT user_id, kind, text, at FROM project_log WHERE group_id = ? ORDER BY at DESC, rowid DESC', [g.id]);
    const messages = db.all<{ id: string; author_id: string; body: string; created_at: string }>('SELECT * FROM project_messages WHERE group_id = ? ORDER BY created_at, rowid', [g.id]);
    const tasks = db.all<{ id: string; title: string; owner_id: string | null; status: 'todo' | 'doing' | 'done'; due_on: string | null }>("SELECT * FROM project_tasks WHERE group_id = ? ORDER BY COALESCE(due_on, '9999'), created_at", [g.id]);
    return {
      id: g.id,
      name: g.name,
      classId: g.class_id,
      project: { id: g.project_id, title: g.title, brief: g.brief, dueAt: g.due_at },
      tasks: tasks.map((t) => {
        const end = t.status === 'done' ? logs.find((l) => l.kind === 'done' && l.text === finished(t.title)) : undefined;
        return { id: t.id, title: t.title, ownerId: t.owner_id, status: t.status, dueOn: t.due_on, doneById: end?.user_id ?? null, doneBy: ctx.nameOf(end?.user_id ?? null), doneAt: end?.at ?? null };
      }),
      files: db.all<{ id: string; name: string; url: string; added_by: string | null; created_at: string }>('SELECT * FROM project_files WHERE group_id = ? ORDER BY created_at', [g.id]).map((f) => ({ id: f.id, name: f.name, url: f.url, addedBy: ctx.nameOf(f.added_by), at: f.created_at })),
      messages: messages.map((m) => ({ id: m.id, authorId: m.author_id, author: ctx.nameOf(m.author_id), body: m.body, at: m.created_at })),
      log: logs.slice(0, 60).map((l) => ({ who: ctx.nameOf(l.user_id), text: l.text, at: l.at })),
      members: membersOf(g.id).map((m) => ({
        ...m,
        // Credit goes to whoever finished it, from the record, so moving a card around doesn't add up.
        done: new Set(logs.filter((l) => l.kind === 'done' && l.user_id === m.id).map((l) => l.text)).size,
        files: logs.filter((l) => l.kind === 'file' && l.user_id === m.id).length,
        messages: messages.filter((x) => x.author_id === m.id).length,
        lastAt: [logs.find((l) => l.user_id === m.id)?.at, messages.filter((x) => x.author_id === m.id).at(-1)?.created_at].filter((x): x is string => !!x).sort().at(-1) ?? null,
      })),
    };
  };
  route('GET', '/classes/:id/projects', (c, [id]) => {
    const u = ctx.requireUser(c);
    const k = ctx.memberClass(u, id!);
    return db.all<{ id: string; title: string; brief: string; due_at: string | null }>('SELECT * FROM projects WHERE class_id = ? ORDER BY created_at DESC', [k.id]).map((p): ProjectSummary => ({
      id: p.id,
      title: p.title,
      brief: p.brief,
      dueAt: p.due_at,
      groups: db
        .all<{ id: string; name: string }>('SELECT id, name FROM project_groups WHERE project_id = ? ORDER BY name', [p.id])
        .map((g) => {
          const t = db.get<{ n: number; d: number | null; o: number | null }>("SELECT COUNT(*) AS n, SUM(status = 'done') AS d, SUM(status != 'done' AND due_on < ?) AS o FROM project_tasks WHERE group_id = ?", [ctx.todayOf(u.id), g.id])!;
          return { ...g, members: membersOf(g.id), done: Number(t.d ?? 0), total: Number(t.n), overdue: Number(t.o ?? 0) };
        })
        .filter((g) => u.role !== 'student' || g.members.some((m) => m.id === u.id)),
    }));
  });
  route('POST', '/classes/:id/projects', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const roster = ctx.studentsIn(k.id);
    if (!roster.length) throw new HttpError(400, 'Add students to the class first.');
    const title = str(c.body, 'title', { max: 120 });
    const dueAt = isIso(c.body.dueAt) ? new Date(c.body.dueAt).toISOString() : null;
    const byName = new Map<string, string[]>();
    if (c.body.use === 'class') for (const s of roster) byName.set(s.grp || 'No group', [...(byName.get(s.grp || 'No group') ?? []), s.id]);
    else {
      const scored = roster.map((s) => {
        const done = ctx.publishedIn(k.id).flatMap((a) => ctx.cellFor(a, s.id)?.percent ?? []);
        return { id: s.id, score: done.length ? done.reduce((a, b) => a + b, 0) / done.length : 50 };
      });
      makeGroups(scored, num(c.body, 'size', 4, 2, 12)!, 'balanced', Math.random).forEach((g, i) => byName.set(`Group ${i + 1}`, g.map((s) => s.id)));
    }
    const pid = randomUUID();
    db.tx(() => {
      db.run('INSERT INTO projects (id, class_id, title, brief, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?)', [pid, k.id, title, str(c.body, 'brief', { optional: true, max: 5000 }), dueAt, now()]);
      for (const [name, ids] of byName) {
        const gid = randomUUID();
        db.run('INSERT INTO project_groups (id, project_id, name) VALUES (?, ?, ?)', [gid, pid, name]);
        for (const sid of ids) {
          db.run('INSERT INTO project_members (group_id, student_id) VALUES (?, ?)', [gid, sid]);
          ctx.notify(sid, { kind: 'project', title: `New group project: ${title}`, body: `You are in ${name} with ${ids.filter((x) => x !== sid).map((x) => ctx.nameOf(x)).join(', ') || 'nobody yet'}.`, link: `project/${gid}` });
        }
      }
    });
    return { id: pid };
  });
  route('DELETE', '/projects/:id', (c, [id]) => {
    const p = db.get<{ class_id: string }>('SELECT class_id FROM projects WHERE id = ?', [id!]);
    if (!p) throw new HttpError(404, 'Project not found.');
    ctx.teacherClass(ctx.requireStaff(c), p.class_id);
    db.run('DELETE FROM projects WHERE id = ?', [id!]);
    return { ok: true };
  });
  route('GET', '/project-groups/:id', (c, [id]) => view(groupFor(c, id!).g));
  route('PUT', '/project-groups/:id/move', (c, [id]) => {
    const { u, g } = groupFor(c, id!);
    if (u.role === 'student') throw new HttpError(403, 'Ask your teacher to change groups.');
    const sid = str(c.body, 'studentId', { max: 64 });
    if (!ctx.isEnrolled(g.class_id, sid)) throw new HttpError(404, 'Student not found.');
    db.run('DELETE FROM project_members WHERE student_id = ? AND group_id IN (SELECT id FROM project_groups WHERE project_id = ?)', [sid, g.project_id]);
    db.run('INSERT INTO project_members (group_id, student_id) VALUES (?, ?)', [g.id, sid]);
    log(g.id, u.id, 'member', `moved ${ctx.nameOf(sid)} here`);
    return { ok: true };
  });
  const ownerIn = (g: GroupRow, v: unknown) => (typeof v === 'string' && membersOf(g.id).some((m) => m.id === v) ? v : null);
  route('POST', '/project-groups/:id/tasks', (c, [id]) => {
    const { u, g } = groupFor(c, id!);
    const title = str(c.body, 'title', { max: 160 });
    const owner = ownerIn(g, c.body.ownerId);
    db.run('INSERT INTO project_tasks (id, group_id, title, owner_id, due_on, created_at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), g.id, title, owner, isDate(c.body.dueOn) ? c.body.dueOn : null, now()]);
    log(g.id, u.id, 'task', `added “${title}”${owner && owner !== u.id ? ` for ${ctx.nameOf(owner)}` : ''}`);
    if (owner && owner !== u.id) ctx.notify(owner, { kind: 'project', title: `New task for you: ${title}`, body: g.title, link: `project/${g.id}` });
    ping(g);
    return view(g);
  });
  const taskFor = (c: Ctx, id: string) => {
    const t = db.get<{ id: string; group_id: string; title: string; owner_id: string | null; status: string; due_on: string | null }>('SELECT * FROM project_tasks WHERE id = ?', [id]);
    if (!t) throw new HttpError(404, 'Task not found.');
    return { t, ...groupFor(c, t.group_id) };
  };
  route('PUT', '/project-tasks/:id', (c, [id]) => {
    const { u, g, t } = taskFor(c, id!);
    const status = c.body.status === 'todo' || c.body.status === 'doing' || c.body.status === 'done' ? c.body.status : t.status;
    const owner = c.body.ownerId === undefined ? t.owner_id : ownerIn(g, c.body.ownerId);
    db.run('UPDATE project_tasks SET status = ?, owner_id = ?, due_on = ? WHERE id = ?', [status, owner, c.body.dueOn === undefined ? t.due_on : isDate(c.body.dueOn) ? c.body.dueOn : null, t.id]);
    if (status !== t.status) log(g.id, u.id, status === 'done' ? 'done' : 'move', status === 'done' ? finished(t.title) : status === 'doing' ? `started “${t.title}”` : `moved “${t.title}” back to to do`);
    if (owner !== t.owner_id) log(g.id, u.id, 'owner', owner ? `gave “${t.title}” to ${ctx.nameOf(owner)}` : `took everyone off “${t.title}”`);
    ping(g);
    return view(g);
  });
  route('DELETE', '/project-tasks/:id', (c, [id]) => {
    const { u, g, t } = taskFor(c, id!);
    db.run('DELETE FROM project_tasks WHERE id = ?', [t.id]);
    log(g.id, u.id, 'remove', `removed the task “${t.title}”`);
    ping(g);
    return view(g);
  });
  route('POST', '/project-groups/:id/files', (c, [id]) => {
    const { u, g } = groupFor(c, id!);
    const url = str(c.body, 'url', { max: 15_000_000 });
    if (!/^https?:\/\//.test(url) && !/^data:[\w/+.-]+;base64,/.test(url)) throw new HttpError(400, 'Add a link or a file.');
    const name = str(c.body, 'name', { max: 120 });
    db.run('INSERT INTO project_files (id, group_id, name, url, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), g.id, name, url, u.id, now()]);
    log(g.id, u.id, 'file', `added the file “${name}”`);
    ping(g);
    return view(g);
  });
  route('DELETE', '/project-files/:id', (c, [id]) => {
    const f = db.get<{ group_id: string; name: string }>('SELECT group_id, name FROM project_files WHERE id = ?', [id!]);
    if (!f) throw new HttpError(404, 'File not found.');
    const { u, g } = groupFor(c, f.group_id);
    db.run('DELETE FROM project_files WHERE id = ?', [id!]);
    log(g.id, u.id, 'remove', `removed the file “${f.name}”`);
    ping(g);
    return view(g);
  });
  route('POST', '/project-groups/:id/messages', (c, [id]) => {
    const { u, g } = groupFor(c, id!);
    const body = str(c.body, 'body', { max: 2000 });
    db.run('INSERT INTO project_messages (id, group_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), g.id, u.id, body, now()]);
    if (u.role === 'student' && atRisk(body)) ctx.raiseSafety(u, { classId: g.class_id, body: 'A message in a project chat may show this student is at risk. Check in with them today.', link: `project/${g.id}` });
    ping(g);
    return view(g);
  });

  // ---------- office hours ----------
  type SlotRow = { id: string; teacher_id: string; starts_at: string; minutes: number; place: string; student_id: string | null; topic: string };
  const slotView = (s: SlotRow, u: UserRow): OfficeSlot => ({
    id: s.id, teacherId: s.teacher_id, teacherName: ctx.nameOf(s.teacher_id), startsAt: s.starts_at, minutes: s.minutes, place: s.place,
    topic: s.teacher_id === u.id || s.student_id === u.id ? s.topic : '',
    studentName: s.teacher_id === u.id ? ctx.nameOf(s.student_id) : '',
    mine: s.student_id === u.id,
    open: !s.student_id,
  });
  const myTeachers = (sid: string) =>
    db.all<{ id: string }>(
      `SELECT k.teacher_id AS id FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ?
       UNION SELECT ct.user_id FROM enrollments e JOIN class_teachers ct ON ct.class_id = e.class_id WHERE e.student_id = ? AND ct.role != 'sub'`,
      [sid, sid],
    ).map((r) => r.id);
  route('GET', '/office-hours', (c) => {
    const u = ctx.requireUser(c);
    if (u.role !== 'student') return db.all<SlotRow>('SELECT * FROM office_slots WHERE teacher_id = ? AND starts_at >= ? ORDER BY starts_at', [u.id, now()]).map((s) => slotView(s, u));
    const ids = myTeachers(u.id);
    if (!ids.length) return [];
    return db
      .all<SlotRow>(`SELECT * FROM office_slots WHERE teacher_id IN (${ids.map(() => '?').join(',')}) AND starts_at > ? AND (student_id IS NULL OR student_id = ?) ORDER BY starts_at LIMIT 200`, [...ids, now(), u.id])
      .map((s) => slotView(s, u));
  });
  route('POST', '/office-hours', (c) => {
    const u = ctx.requireStaff(c);
    const { date, from, to } = c.body;
    if (!isDate(date) || !isTime(from) || !isTime(to) || from >= to) throw new HttpError(400, 'Pick a day, a start and an end.');
    const minutes = Math.round(num(c.body, 'minutes', 10, 5, 120)!);
    const weeks = Math.round(num(c.body, 'weeks', 1, 1, 20)!);
    const place = str(c.body, 'place', { optional: true, max: 80 });
    const tz = ctx.localTz(u.id);
    let made = 0;
    for (let w = 0; w < weeks; w++) {
      const day = addDays(date, w * 7);
      const end = Date.parse(zonedToUtc(`${day}T${to}`, tz));
      for (let t = Date.parse(zonedToUtc(`${day}T${from}`, tz)); t + minutes * 60_000 <= end; t += minutes * 60_000) {
        const at = new Date(t).toISOString();
        if (at <= now()) continue;
        if (db.get('SELECT 1 FROM office_slots WHERE teacher_id = ? AND starts_at = ?', [u.id, at])) continue;
        db.run('INSERT INTO office_slots (id, teacher_id, starts_at, minutes, place) VALUES (?, ?, ?, ?, ?)', [randomUUID(), u.id, at, minutes, place]);
        made++;
      }
    }
    if (!made) throw new HttpError(400, 'Those times are in the past or already open.');
    return { made };
  });
  const slotRow = (id: string) => {
    const s = db.get<SlotRow>('SELECT * FROM office_slots WHERE id = ?', [id]);
    if (!s) throw new HttpError(404, 'That time is gone.');
    return s;
  };
  route('POST', '/office-hours/:id/book', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const s = slotRow(id!);
    if (!myTeachers(u.id).includes(s.teacher_id)) throw new HttpError(403, 'This isn’t one of your teachers.');
    if (s.starts_at <= now()) throw new HttpError(409, 'That time has passed.');
    if (db.get('SELECT 1 FROM office_slots WHERE teacher_id = ? AND student_id = ? AND starts_at > ?', [s.teacher_id, u.id, now()])) throw new HttpError(409, 'You already have a time with this teacher. Cancel it to pick another.');
    const topic = str(c.body, 'topic', { max: 200 });
    db.run('UPDATE office_slots SET student_id = ?, topic = ? WHERE id = ? AND student_id IS NULL', [u.id, topic, s.id]);
    if (slotRow(s.id).student_id !== u.id) throw new HttpError(409, 'Someone just took that time. Pick another.');
    ctx.notify(s.teacher_id, { kind: 'office', title: `${u.name} booked office hours`, body: `${when(s.starts_at, s.teacher_id)}${topic ? ` · ${topic}` : ''}`, link: 'office-hours' });
    return slotView(slotRow(s.id), u);
  });
  route('POST', '/office-hours/:id/cancel', (c, [id]) => {
    const u = ctx.requireUser(c);
    const s = slotRow(id!);
    if (s.teacher_id !== u.id && s.student_id !== u.id) throw new HttpError(403, 'Not your booking.');
    const other = s.teacher_id === u.id ? s.student_id : s.teacher_id;
    // The teacher takes the time away. A student gives it back.
    if (s.teacher_id === u.id) db.run('DELETE FROM office_slots WHERE id = ?', [s.id]);
    else db.run("UPDATE office_slots SET student_id = NULL, topic = '' WHERE id = ?", [s.id]);
    if (other) ctx.notify(other, { kind: 'office', title: `Office hours cancelled: ${u.name}`, body: when(s.starts_at, other), link: 'office-hours' });
    return { ok: true };
  });

  // ---------- clubs and teams ----------
  type ClubRow = { id: string; school_id: string; kind: 'club' | 'team'; name: string; about: string; lead_id: string; ask_first: number };
  const canEdit = (k: ClubRow, u: UserRow) => u.role === 'admin' || k.lead_id === u.id;
  const clubFor = (c: Ctx, id: string, edit = false) => {
    const u = ctx.requireUser(c);
    const k = db.get<ClubRow>('SELECT * FROM clubs WHERE id = ?', [id]);
    if (!k || k.school_id !== u.school_id) throw new HttpError(404, 'Club not found.');
    if (edit && !canEdit(k, u)) throw new HttpError(403, 'Only the staff lead can change this.');
    return { u, k };
  };
  const statusIn = (k: ClubRow, uid: string) => db.get<{ s: 'in' | 'asked' }>('SELECT status AS s FROM club_members WHERE club_id = ? AND student_id = ?', [k.id, uid])?.s ?? null;
  const clubView = (k: ClubRow, u: UserRow): ClubView => ({
    id: k.id, kind: k.kind, name: k.name, about: k.about, leadId: k.lead_id, leadName: ctx.nameOf(k.lead_id), askFirst: !!k.ask_first,
    members: Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM club_members WHERE club_id = ? AND status = 'in'", [k.id])?.n ?? 0),
    mine: statusIn(k, u.id),
    canEdit: canEdit(k, u),
    next: db.get<{ title: string; startsAt: string; place: string }>('SELECT title, starts_at AS startsAt, place FROM club_events WHERE club_id = ? AND starts_at > ? ORDER BY starts_at LIMIT 1', [k.id, now()]) ?? null,
  });
  const clubDetail = (k: ClubRow, u: UserRow): ClubDetail => {
    const inside = canEdit(k, u) || statusIn(k, u.id) === 'in';
    return {
      ...clubView(k, u),
      events: db.all<ClubDetail['events'][number]>('SELECT id, title, starts_at AS startsAt, place FROM club_events WHERE club_id = ? AND starts_at > ? ORDER BY starts_at LIMIT 40', [k.id, now()]),
      posts: inside ? db.all<{ id: string; author_id: string; body: string; created_at: string }>('SELECT * FROM club_posts WHERE club_id = ? ORDER BY created_at DESC LIMIT 40', [k.id]).map((p) => ({ id: p.id, author: ctx.nameOf(p.author_id), body: p.body, at: p.created_at })) : [],
      roster: inside
        ? db.all<ClubDetail['roster'][number]>('SELECT u.id, u.name, m.status FROM club_members m JOIN users u ON u.id = m.student_id WHERE m.club_id = ? ORDER BY m.status, u.name', [k.id]).filter((m) => canEdit(k, u) || m.status === 'in')
        : [],
    };
  };
  const insiders = (k: ClubRow) => db.all<{ id: string }>("SELECT student_id AS id FROM club_members WHERE club_id = ? AND status = 'in'", [k.id]).map((r) => r.id);
  route('GET', '/clubs', (c) => {
    const u = ctx.requireUser(c);
    return db.all<ClubRow>('SELECT * FROM clubs WHERE school_id = ? ORDER BY name', [u.school_id]).map((k) => clubView(k, u));
  });
  route('POST', '/clubs', (c) => {
    const u = ctx.requireStaff(c);
    const id = randomUUID();
    db.run('INSERT INTO clubs (id, school_id, kind, name, about, lead_id, ask_first, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, u.school_id, c.body.kind === 'team' ? 'team' : 'club', str(c.body, 'name', { max: 80 }), str(c.body, 'about', { optional: true, max: 1000 }), u.id, c.body.askFirst === true ? 1 : 0, now()]);
    return { id };
  });
  route('GET', '/clubs/:id', (c, [id]) => {
    const { u, k } = clubFor(c, id!);
    return clubDetail(k, u);
  });
  route('DELETE', '/clubs/:id', (c, [id]) => {
    db.run('DELETE FROM clubs WHERE id = ?', [clubFor(c, id!, true).k.id]);
    return { ok: true };
  });
  route('POST', '/clubs/:id/join', (c, [id]) => {
    ctx.requireStudent(c);
    const { u, k } = clubFor(c, id!);
    db.run('INSERT OR IGNORE INTO club_members (club_id, student_id, status, joined_at) VALUES (?, ?, ?, ?)', [k.id, u.id, k.ask_first ? 'asked' : 'in', now()]);
    ctx.notify(k.lead_id, { kind: 'club', title: `${u.name} ${k.ask_first ? 'asks to join' : 'joined'} ${k.name}`, link: `clubs/${k.id}` });
    return clubDetail(k, u);
  });
  route('POST', '/clubs/:id/leave', (c, [id]) => {
    const { u, k } = clubFor(c, id!);
    db.run('DELETE FROM club_members WHERE club_id = ? AND student_id = ?', [k.id, u.id]);
    return clubDetail(k, u);
  });
  route('PUT', '/clubs/:id/members/:sid', (c, [id, sid]) => {
    const { u, k } = clubFor(c, id!, true);
    if (c.body.accept === true) {
      db.run("UPDATE club_members SET status = 'in' WHERE club_id = ? AND student_id = ?", [k.id, sid!]);
      ctx.notify(sid!, { kind: 'club', title: `You’re in: ${k.name}`, body: 'Meetings are on your calendar now.', link: `clubs/${k.id}` });
    } else db.run('DELETE FROM club_members WHERE club_id = ? AND student_id = ?', [k.id, sid!]);
    return clubDetail(k, u);
  });
  route('POST', '/clubs/:id/events', (c, [id]) => {
    const { u, k } = clubFor(c, id!, true);
    const { date, time } = c.body;
    if (!isDate(date) || !isTime(time)) throw new HttpError(400, 'Pick a day and a time.');
    const title = str(c.body, 'title', { max: 100 });
    const place = str(c.body, 'place', { optional: true, max: 80 });
    const weeks = Math.round(num(c.body, 'weeks', 1, 1, 40)!);
    const tz = ctx.localTz(u.id);
    for (let w = 0; w < weeks; w++) db.run('INSERT INTO club_events (id, club_id, title, starts_at, place) VALUES (?, ?, ?, ?, ?)', [randomUUID(), k.id, title, zonedToUtc(`${addDays(date, w * 7)}T${time}`, tz), place]);
    const first = zonedToUtc(`${date}T${time}`, tz);
    for (const sid of insiders(k)) ctx.notify(sid, { kind: 'club', title: `${k.name}: ${title}`, body: `${when(first, sid)}${weeks > 1 ? `, then every week for ${weeks} weeks` : ''}.${place ? ` ${place}.` : ''}`, link: `clubs/${k.id}` });
    return clubDetail(k, u);
  });
  route('DELETE', '/clubs/:id/events/:eid', (c, [id, eid]) => {
    const { u, k } = clubFor(c, id!, true);
    const e = db.get<{ title: string; starts_at: string }>('SELECT title, starts_at FROM club_events WHERE id = ? AND club_id = ?', [eid!, k.id]);
    if (e) {
      db.run('DELETE FROM club_events WHERE id = ?', [eid!]);
      for (const sid of insiders(k)) ctx.notify(sid, { kind: 'club', title: `Cancelled: ${k.name}, ${e.title}`, body: when(e.starts_at, sid), link: `clubs/${k.id}` });
    }
    return clubDetail(k, u);
  });
  route('POST', '/clubs/:id/posts', (c, [id]) => {
    const { u, k } = clubFor(c, id!, true);
    const body = str(c.body, 'body', { max: 3000 });
    db.run('INSERT INTO club_posts (id, club_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), k.id, u.id, body, now()]);
    for (const sid of insiders(k)) ctx.notify(sid, { kind: 'club', title: `News from ${k.name}`, body: body.slice(0, 160), link: `clubs/${k.id}` });
    return clubDetail(k, u);
  });

  // ---------- calendar ----------
  const item = (x: Partial<CalendarItem> & Pick<CalendarItem, 'id' | 'type' | 'title' | 'at' | 'link'>): CalendarItem => ({ classId: '', className: '', allDay: false, kind: x.type, status: '', ...x });
  ctx.addCalendar((u, from, to) => [
    ...db
      .all<SlotRow>('SELECT * FROM office_slots WHERE (teacher_id = ? OR student_id = ?) AND student_id IS NOT NULL AND starts_at >= ? AND starts_at < ?', [u.id, u.id, from, to])
      .map((s) => item({ id: `office:${s.id}`, type: 'meeting', title: `Office hours: ${ctx.nameOf(s.teacher_id === u.id ? s.student_id : s.teacher_id)}`, at: s.starts_at, link: 'office-hours', className: s.place, status: s.topic })),
    ...db
      .all<{ id: string; club_id: string; title: string; starts_at: string; place: string; name: string }>(
        `SELECT e.*, k.name FROM club_events e JOIN clubs k ON k.id = e.club_id WHERE e.starts_at >= ? AND e.starts_at < ?
         AND (k.lead_id = ? OR EXISTS (SELECT 1 FROM club_members m WHERE m.club_id = k.id AND m.student_id = ? AND m.status = 'in'))`,
        [from, to, u.id, u.id],
      )
      .map((e) => item({ id: `club:${e.id}`, type: 'meeting', title: `${e.name}: ${e.title}`, at: e.starts_at, link: `clubs/${e.club_id}`, className: e.place })),
    ...(u.role === 'student'
      ? db
          .all<{ gid: string; title: string; due_at: string; class_id: string; cname: string }>(
            'SELECT g.id AS gid, p.title, p.due_at, p.class_id, k.name AS cname FROM projects p JOIN project_groups g ON g.project_id = p.id JOIN project_members m ON m.group_id = g.id JOIN classes k ON k.id = p.class_id WHERE m.student_id = ? AND p.due_at >= ? AND p.due_at < ?',
            [u.id, from, to],
          )
          .map((p) => item({ id: `project:${p.gid}`, type: 'event', title: `${p.title} due`, at: p.due_at, link: `project/${p.gid}`, classId: p.class_id, className: p.cname, kind: 'project' }))
      : []),
  ]);
}
