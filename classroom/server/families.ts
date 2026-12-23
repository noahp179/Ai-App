// Round 17, for parents: news about their own children, alerts they set, absences, a family calendar, events,
// lunch and buses, and what each guardian is allowed to see.
import { randomUUID } from 'node:crypto';
import type { AbsenceReport, BusStatus, CalendarItem, FamilyLink, GuardianAccess, LunchBus, NewsItem, ParentAlert, SchoolEvent } from '../shared';
import type { AppCtx } from './context';
import { HttpError, num, str, type Ctx, type Row, type UserRow } from './core';
import { addDays, zonedToUtc } from './study';

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
export const REASONS: Record<string, string> = { sick: 'Sick', appointment: 'Appointment', family: 'Family reason', religious: 'Religious observance', other: 'Other' };
const dollars = (cents: number) => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
const niceDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
export const LOW_LUNCH = 500;

type EventRow = { id: string; school_id: string; author_id: string; title: string; body: string; starts_at: string; place: string; class_ids: string; grades: string; capacity: number | null };

export function registerFamilies(ctx: AppCtx) {
  const { db, route, now } = ctx;
  const first = (name: string) => name.split(' ')[0]!;
  const schoolOf = (id: string) => db.get<{ school_id: string }>('SELECT school_id FROM users WHERE id = ?', [id])!.school_id;
  const admins = (schoolId: string) => db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [schoolId]).map((r) => r.id);
  const ids = (s: string) => JSON.parse(s) as string[];
  const nums = (s: string) => JSON.parse(s) as number[];
  const classesOf = (sid: string) => db.all<{ id: string; name: string; teacher_id: string }>('SELECT k.id, k.name, k.teacher_id FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? ORDER BY k.name', [sid]);

  // ---------- two households ----------
  const accessOf = (parentId: string, sid: string) => db.get<{ access: GuardianAccess }>('SELECT access FROM parent_links WHERE parent_id = ? AND student_id = ?', [parentId, sid])?.access ?? 'none';
  /** The child, when the school lets this guardian sign and report for them. */
  const actingFor = (parentId: string, sid: string) => {
    const ch = ctx.childOf(parentId, sid);
    if (accessOf(parentId, sid) !== 'full') throw new HttpError(403, 'The school has set your account to view only for this student. Call the office if that is wrong.');
    return ch;
  };
  const fullGuardians = (sid: string) => ctx.parentsOf(sid).filter((p) => accessOf(p, sid) === 'full');
  route('GET', '/school/families', (c): FamilyLink[] => {
    const u = ctx.requireAdmin(c);
    const links = db.all<{ student_id: string; id: string; name: string; email: string; access: GuardianAccess; note: string }>('SELECT l.student_id, p.id, p.name, p.email, l.access, l.note FROM parent_links l JOIN users p ON p.id = l.parent_id JOIN users s ON s.id = l.student_id WHERE s.school_id = ? ORDER BY p.name', [u.school_id]);
    return db
      .all<{ id: string; name: string; guardian_lock: number }>("SELECT id, name, guardian_lock FROM users WHERE school_id = ? AND role = 'student' ORDER BY name", [u.school_id])
      .map((s) => ({ studentId: s.id, studentName: s.name, lock: !!s.guardian_lock, guardians: links.filter((l) => l.student_id === s.id).map((l) => ({ id: l.id, name: l.name, email: l.email, access: l.access, note: l.note })) }));
  });
  const ownStudent = (c: Ctx, sid: string) => {
    const u = ctx.requireAdmin(c);
    if (!db.get("SELECT 1 FROM users WHERE id = ? AND school_id = ? AND role = 'student'", [sid, u.school_id])) throw new HttpError(404, 'Student not found.');
    return u;
  };
  route('PUT', '/school/families/:sid', (c, [sid]) => {
    ownStudent(c, sid!);
    db.run('UPDATE users SET guardian_lock = ? WHERE id = ?', [c.body.lock === true ? 1 : 0, sid!]);
    return { ok: true };
  });
  route('PUT', '/school/families/:sid/:pid', (c, [sid, pid]) => {
    ownStudent(c, sid!);
    const access = c.body.access;
    if (access !== 'full' && access !== 'view' && access !== 'none') throw new HttpError(400, 'Pick what this guardian can do.');
    db.run('UPDATE parent_links SET access = ?, note = ? WHERE parent_id = ? AND student_id = ?', [access, str(c.body, 'note', { optional: true, max: 300 }), pid!, sid!]);
    return { ok: true };
  });

  // ---------- only my child's news ----------
  route('GET', '/parent/news', (c) => {
    const u = ctx.requireParent(c);
    const read = new Set(db.all<{ dedupe_key: string }>("SELECT dedupe_key FROM notifications WHERE user_id = ? AND kind = 'announcement' AND read_at IS NOT NULL AND dedupe_key IS NOT NULL", [u.id]).map((r) => r.dedupe_key));
    const kids = ctx.childrenOf(u.id);
    const seen = new Set<string>();
    const items = ctx
      .announcementsFor(u)
      .filter((a) => {
        // The same note sent to two classes is one note.
        const k = `${a.title}|${a.body}`;
        return !seen.has(k) && seen.add(k);
      })
      .map((a): NewsItem => {
        const targeted = ids(a.class_ids).length || nums(a.grades).length;
        return { id: a.id, title: a.title, body: a.body, author: ctx.nameOf(a.author_id), createdAt: a.created_at, pinned: !!a.pinned, read: read.has(`ann:${a.id}`), children: targeted ? kids.filter((k) => ctx.inTarget(k.id, ids(a.class_ids), nums(a.grades))) : [] };
      });
    const ownOnly = !!db.get<{ n: number }>('SELECT own_news_only AS n FROM users WHERE id = ?', [u.id])?.n;
    return { ownOnly, children: kids, items: ownOnly ? items.filter((i) => i.children.length || i.pinned) : items };
  });
  route('PUT', '/parent/news', (c) => {
    db.run('UPDATE users SET own_news_only = ? WHERE id = ?', [c.body.ownOnly === true ? 1 : 0, ctx.requireParent(c).id]);
    return { ok: true };
  });
  /** True when a parent asked to skip whole-school notes and this is one. Pinned notes always go through. */
  const skipsNews = (userId: string, a: { class_ids: string; grades: string; pinned: number }) =>
    !a.pinned && !ids(a.class_ids).length && !nums(a.grades).length && !!db.get<{ n: number }>('SELECT own_news_only AS n FROM users WHERE id = ?', [userId])?.n;

  // ---------- alerts I set ----------
  type AlertRow = { id: string; parent_id: string; student_id: string; kind: ParentAlert['kind']; value: number; fired: string };
  const checkAlert = (a: AlertRow) => {
    const name = first(ctx.nameOf(a.student_id));
    const hits: { key: string; title: string; body: string }[] = [];
    for (const k of classesOf(a.student_id)) {
      const cells = ctx.publishedIn(k.id).flatMap((w) => {
        const cell = ctx.cellFor(w, a.student_id);
        return cell ? [{ w, cell }] : [];
      });
      if (a.kind === 'average') {
        const avg = ctx.statsOf(cells.map((x) => x.cell)).average;
        if (avg !== null && avg < a.value) hits.push({ key: k.id, title: `${name}’s ${k.name} average is ${Math.round(avg)}%`, body: `You asked to know when an average drops below ${a.value}%.` });
      } else
        for (const { w, cell } of cells) {
          if (a.kind === 'mark' && cell.state === 'submitted' && cell.percent !== null && !cell.needsReview && cell.percent < a.value)
            hits.push({ key: w.id, title: `${name} got ${Math.round(cell.percent)}% on ${w.title}`, body: `${k.name}. You asked to know about marks below ${a.value}%.` });
          const days = cell.dueAt ? Math.floor((Date.parse(now()) - Date.parse(cell.dueAt)) / 864e5) : 0;
          if (a.kind === 'late' && cell.state === 'missing' && days >= a.value) hits.push({ key: w.id, title: `${w.title} is ${days} day${days === 1 ? '' : 's'} late`, body: `${name}, ${k.name}. It can still be handed in.` });
        }
    }
    const before = new Set(ids(a.fired));
    for (const h of hits) if (!before.has(h.key)) ctx.notify(a.parent_id, { kind: 'alert', title: h.title, body: h.body, link: `parent/${a.student_id}` });
    db.run('UPDATE parent_alerts SET fired = ?, checked_at = ? WHERE id = ?', [JSON.stringify(hits.map((h) => h.key)), now(), a.id]);
    return hits.length;
  };
  const alertsOf = (pid: string): ParentAlert[] =>
    db.all<{ id: string; student_id: string; name: string; kind: ParentAlert['kind']; value: number }>('SELECT a.id, a.student_id, u.name, a.kind, a.value FROM parent_alerts a JOIN users u ON u.id = a.student_id JOIN open_links l ON l.parent_id = a.parent_id AND l.student_id = a.student_id WHERE a.parent_id = ? ORDER BY u.name, a.created_at', [pid]).map((a) => ({ id: a.id, studentId: a.student_id, studentName: a.name, kind: a.kind, value: a.value }));
  route('GET', '/parent/alerts', (c) => alertsOf(ctx.requireParent(c).id));
  route('POST', '/parent/alerts', (c) => {
    const u = ctx.requireParent(c);
    const ch = ctx.childOf(u.id, str(c.body, 'studentId', { max: 64 }));
    const kind = c.body.kind;
    if (kind !== 'average' && kind !== 'mark' && kind !== 'late') throw new HttpError(400, 'Pick what to watch.');
    const value = Math.round(num(c.body, 'value', null, 1, kind === 'late' ? 30 : 100) ?? 0);
    if (!value) throw new HttpError(400, 'Pick a number.');
    if (alertsOf(u.id).length >= 20) throw new HttpError(409, 'That is a lot of alerts. Remove one first.');
    const id = randomUUID();
    db.run('INSERT INTO parent_alerts (id, parent_id, student_id, kind, value, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, u.id, ch.id, kind, value, now()]);
    // Anything already past the line is told right away.
    const already = checkAlert(db.get<AlertRow>('SELECT * FROM parent_alerts WHERE id = ?', [id])!);
    return { alerts: alertsOf(u.id), already };
  });
  route('DELETE', '/parent/alerts/:id', (c, [id]) => {
    const u = ctx.requireParent(c);
    db.run('DELETE FROM parent_alerts WHERE id = ? AND parent_id = ?', [id!, u.id]);
    return alertsOf(u.id);
  });

  // ---------- absences ----------
  type AbsRow = { id: string; school_id: string; student_id: string; parent_id: string; from_on: string; back_on: string; reason: string; note: string; created_at: string };
  const absView = (r: AbsRow, note: boolean, me: string): AbsenceReport => ({ id: r.id, studentId: r.student_id, studentName: ctx.nameOf(r.student_id), fromOn: r.from_on, backOn: r.back_on, reason: REASONS[r.reason] ?? 'Other', note: note ? r.note : '', mine: r.parent_id === me, createdAt: r.created_at });
  /** The report covering this student on this day, if a guardian made one. */
  const reportedOn = (sid: string, day: string) => db.get<AbsRow>('SELECT * FROM absence_reports WHERE student_id = ? AND cancelled_at IS NULL AND from_on <= ? AND back_on > ? ORDER BY created_at DESC LIMIT 1', [sid, day, day]);
  route('GET', '/parent/absences', (c) => {
    const u = ctx.requireParent(c);
    return ctx.childrenOf(u.id).flatMap((ch) =>
      db.all<AbsRow>('SELECT * FROM absence_reports WHERE student_id = ? AND cancelled_at IS NULL AND back_on > ? ORDER BY from_on', [ch.id, addDays(ctx.todayOf(u.id), -14)]).map((r) => absView(r, r.parent_id === u.id, u.id)),
    );
  });
  const tellSchool = (r: AbsRow, title: string, body: string) => {
    const to = new Set([...classesOf(r.student_id).map((k) => k.teacher_id), ...admins(r.school_id)]);
    const office = new Set(admins(r.school_id));
    for (const id of to) ctx.notify(id, { kind: 'absence', title, body: body + (office.has(id) && r.note ? ` “${r.note}”` : ''), link: office.has(id) ? 'school/attendance' : '', key: `absence-report:${r.id}` });
  };
  route('POST', '/parent/absences', (c) => {
    const u = ctx.requireParent(c);
    const ch = actingFor(u.id, str(c.body, 'studentId', { max: 64 }));
    const today = ctx.todayOf(u.id);
    const from = isDate(c.body.fromOn) ? c.body.fromOn : today;
    const back = isDate(c.body.backOn) ? c.body.backOn : addDays(from, 1);
    if (from < addDays(today, -7)) throw new HttpError(400, 'For an absence more than a week ago, call the office.');
    if (back <= from) throw new HttpError(400, 'The day they are back has to be after the first day away.');
    if (back > addDays(from, 60)) throw new HttpError(400, 'For a long absence, call the office.');
    const reason = String(c.body.reason ?? '');
    if (!REASONS[reason]) throw new HttpError(400, 'Pick a reason.');
    if (db.get('SELECT 1 FROM absence_reports WHERE student_id = ? AND cancelled_at IS NULL AND from_on < ? AND back_on > ?', [ch.id, back, from])) throw new HttpError(409, 'Those days were already reported. Cancel that report to change it.');
    const r: AbsRow = { id: randomUUID(), school_id: schoolOf(ch.id), student_id: ch.id, parent_id: u.id, from_on: from, back_on: back, reason, note: str(c.body, 'note', { optional: true, max: 500 }), created_at: now() };
    db.run('INSERT INTO absence_reports (id, school_id, student_id, parent_id, from_on, back_on, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [r.id, r.school_id, r.student_id, r.parent_id, r.from_on, r.back_on, r.reason, r.note, r.created_at]);
    // Marks already taken as absent for those days become excused.
    db.run("UPDATE attendance SET status = 'excused' WHERE student_id = ? AND status = 'absent' AND date >= ? AND date < ?", [ch.id, from, back]);
    tellSchool(r, `${ch.name} will be away${from === today ? ' today' : ` from ${niceDay(from)}`}`, `${REASONS[reason]}. Back ${niceDay(back)}.`);
    return absView(r, true, u.id);
  });
  route('DELETE', '/parent/absences/:id', (c, [id]) => {
    const u = ctx.requireParent(c);
    const r = db.get<AbsRow>('SELECT * FROM absence_reports WHERE id = ? AND parent_id = ? AND cancelled_at IS NULL', [id!, u.id]);
    if (!r) throw new HttpError(404, 'Report not found.');
    db.run('UPDATE absence_reports SET cancelled_at = ? WHERE id = ?', [now(), r.id]);
    tellSchool({ ...r, note: '' }, `Absence cancelled: ${ctx.nameOf(r.student_id)}`, `${niceDay(r.from_on)} is no longer reported.`);
    return { ok: true };
  });
  route('GET', '/school/absences', (c) => {
    const u = ctx.requireAdmin(c);
    const day = isDate(c.url.searchParams.get('date')) ? c.url.searchParams.get('date')! : ctx.todayOf(u.id);
    return db.all<AbsRow>('SELECT * FROM absence_reports WHERE school_id = ? AND cancelled_at IS NULL AND from_on <= ? AND back_on > ? ORDER BY created_at DESC', [u.school_id, day, day]).map((r) => absView(r, true, u.id));
  });

  // ---------- events and volunteering ----------
  const eventView = (e: EventRow, u: UserRow): SchoolEvent => {
    const canEdit = u.role === 'admin' || e.author_id === u.id;
    const replies = db.all<{ parent_id: string; name: string; people: number }>('SELECT r.parent_id, u.name, r.people FROM event_replies r JOIN users u ON u.id = r.parent_id WHERE r.event_id = ? ORDER BY u.name', [e.id]);
    return {
      id: e.id, title: e.title, body: e.body, startsAt: e.starts_at, place: e.place, author: ctx.nameOf(e.author_id), capacity: e.capacity, canEdit,
      coming: replies.reduce((t, r) => t + r.people, 0),
      people: replies.find((r) => r.parent_id === u.id)?.people ?? null,
      replies: canEdit ? replies.map((r) => ({ name: r.name, people: r.people })) : [],
      jobs: db.all<{ id: string; title: string; needed: number }>('SELECT id, title, needed FROM event_jobs WHERE event_id = ? ORDER BY ord', [e.id]).map((j) => {
        const who = db.all<{ id: string; name: string }>('SELECT u.id, u.name FROM event_helpers h JOIN users u ON u.id = h.parent_id WHERE h.job_id = ? ORDER BY u.name', [j.id]);
        // Parents see how many spots are filled, not who else is coming.
        return { ...j, filled: who.length, mine: who.some((w) => w.id === u.id), names: canEdit ? who.map((w) => w.name) : [] };
      }),
    };
  };
  const invited = (e: EventRow, parentId: string) => ctx.childrenOf(parentId).some((ch) => schoolOf(ch.id) === e.school_id && ctx.inTarget(ch.id, ids(e.class_ids), nums(e.grades)));
  const upcoming = (schoolId: string) => db.all<EventRow>('SELECT * FROM school_events WHERE school_id = ? AND starts_at > ? ORDER BY starts_at', [schoolId, new Date(Date.parse(now()) - 864e5).toISOString()]);
  const guests = (e: EventRow) => db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'parent'", [e.school_id]).map((p) => p.id).filter((p) => invited(e, p));
  route('GET', '/events-list', (c) => {
    const u = ctx.requireStaff(c);
    return upcoming(u.school_id).map((e) => eventView(e, u));
  });
  route('POST', '/events-list', (c) => {
    const u = ctx.requireStaff(c);
    const classIds = Array.isArray(c.body.classIds) ? (c.body.classIds as unknown[]).map(String).slice(0, 50) : [];
    const grades = Array.isArray(c.body.grades) ? (c.body.grades as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 13) : [];
    ctx.checkTargets(u, classIds);
    if (u.role !== 'admin' && grades.length) throw new HttpError(403, 'Only the office can invite a whole grade.');
    if (typeof c.body.startsAt !== 'string' || Number.isNaN(Date.parse(c.body.startsAt)) || Date.parse(c.body.startsAt) < Date.parse(now())) throw new HttpError(400, 'Pick a day and time that is still to come.');
    const cap = num(c.body, 'capacity', null, 1, 10_000);
    const e: EventRow = { id: randomUUID(), school_id: u.school_id, author_id: u.id, title: str(c.body, 'title', { max: 140 }), body: str(c.body, 'body', { optional: true, max: 5000 }), starts_at: new Date(c.body.startsAt).toISOString(), place: str(c.body, 'place', { optional: true, max: 100 }), class_ids: JSON.stringify(classIds), grades: JSON.stringify(grades), capacity: cap };
    const jobs = (Array.isArray(c.body.jobs) ? (c.body.jobs as Row[]) : []).slice(0, 20).map((j) => ({ title: str(j, 'title', { max: 100 }), needed: Math.round(num(j, 'needed', 1, 1, 200)!) }));
    db.tx(() => {
      db.run('INSERT INTO school_events (id, school_id, author_id, title, body, starts_at, place, class_ids, grades, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [e.id, e.school_id, e.author_id, e.title, e.body, e.starts_at, e.place, e.class_ids, e.grades, e.capacity, now()]);
      jobs.forEach((j, i) => db.run('INSERT INTO event_jobs (id, event_id, ord, title, needed) VALUES (?, ?, ?, ?, ?)', [randomUUID(), e.id, i, j.title, j.needed]));
    });
    for (const p of guests(e)) ctx.notify(p, { kind: 'invite', title: `You’re invited: ${e.title}`, body: `${ctx.dueText(e.starts_at, p).replace('Due ', '')}.${jobs.length ? ' Helpers needed too.' : ''}`, link: 'events', key: `invite:${e.id}` });
    return eventView(e, u);
  });
  const eventFor = (id: string) => {
    const e = db.get<EventRow>('SELECT * FROM school_events WHERE id = ?', [id]);
    if (!e) throw new HttpError(404, 'Event not found.');
    return e;
  };
  const staying = (e: EventRow) => new Set([...db.all<{ p: string }>('SELECT parent_id AS p FROM event_replies WHERE event_id = ? AND people > 0', [e.id]), ...db.all<{ p: string }>('SELECT h.parent_id AS p FROM event_helpers h JOIN event_jobs j ON j.id = h.job_id WHERE j.event_id = ?', [e.id])].map((r) => r.p));
  route('DELETE', '/events-list/:id', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const e = eventFor(id!);
    if (e.school_id !== u.school_id || (u.role !== 'admin' && e.author_id !== u.id)) throw new HttpError(403, 'Not your event.');
    const tell = staying(e);
    db.run('DELETE FROM school_events WHERE id = ?', [e.id]);
    for (const p of tell) ctx.notify(p, { kind: 'invite', title: `Cancelled: ${e.title}`, body: ctx.dueText(e.starts_at, p).replace('Due ', ''), link: 'events' });
    return { ok: true };
  });
  const mySchools = (pid: string) => [...new Set(ctx.childrenOf(pid).map((ch) => schoolOf(ch.id)))];
  const invites = (u: UserRow) => mySchools(u.id).flatMap(upcoming).filter((e) => invited(e, u.id));
  route('GET', '/parent/events', (c) => {
    const u = ctx.requireParent(c);
    return invites(u).map((e) => eventView(e, u));
  });
  const myInvite = (u: UserRow, id: string) => {
    const e = eventFor(id);
    if (!invited(e, u.id)) throw new HttpError(404, 'Event not found.');
    if (e.starts_at <= now()) throw new HttpError(409, 'This event has started.');
    return e;
  };
  route('PUT', '/parent/events/:id', (c, [id]) => {
    const u = ctx.requireParent(c);
    const e = myInvite(u, id!);
    const people = Math.round(num(c.body, 'people', 1, 0, 10)!);
    const others = eventView(e, u);
    if (e.capacity !== null && others.coming - (others.people ?? 0) + people > e.capacity && people > (others.people ?? 0)) throw new HttpError(409, `Only ${Math.max(0, e.capacity - others.coming + (others.people ?? 0))} places are left.`);
    db.run('INSERT INTO event_replies (event_id, parent_id, people) VALUES (?, ?, ?) ON CONFLICT(event_id, parent_id) DO UPDATE SET people = excluded.people', [e.id, u.id, people]);
    return eventView(e, u);
  });
  route('PUT', '/parent/events/:id/jobs/:jid', (c, [id, jid]) => {
    const u = ctx.requireParent(c);
    const e = myInvite(u, id!);
    const j = db.get<{ id: string; title: string; needed: number }>('SELECT * FROM event_jobs WHERE id = ? AND event_id = ?', [jid!, e.id]);
    if (!j) throw new HttpError(404, 'That job is gone.');
    if (c.body.help === true) {
      const n = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM event_helpers WHERE job_id = ? AND parent_id != ?', [j.id, u.id])?.n ?? 0);
      if (n >= j.needed) throw new HttpError(409, 'That job just filled up. Thank you!');
      db.run('INSERT OR IGNORE INTO event_helpers (job_id, parent_id) VALUES (?, ?)', [j.id, u.id]);
    } else {
      const gone = db.run('DELETE FROM event_helpers WHERE job_id = ? AND parent_id = ?', [j.id, u.id]).changes;
      if (gone) ctx.notify(e.author_id, { kind: 'invite', title: `${u.name} can’t help any more: ${j.title}`, body: e.title, link: 'events' });
    }
    return eventView(e, u);
  });

  // ---------- lunch and buses ----------
  const balance = (sid: string) => Number(db.get<{ n: number }>('SELECT COALESCE(SUM(cents), 0) AS n FROM lunch_entries WHERE student_id = ?', [sid])?.n ?? 0);
  const addLunch = (sid: string, cents: number, what: string) => {
    const before = balance(sid);
    db.run('INSERT INTO lunch_entries (id, student_id, cents, what, at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), sid, cents, what, now()]);
    const after = before + cents;
    if (after < LOW_LUNCH && before >= LOW_LUNCH) for (const p of ctx.parentsOf(sid)) ctx.notify(p, { kind: 'lunch', title: `${first(ctx.nameOf(sid))}’s lunch balance is ${dollars(after)}`, body: 'Top it up from Lunch and bus.', link: 'lunch-bus', key: `lunch:${sid}` });
  };
  const busToday = (busId: string, day: string): BusStatus => {
    const n = db.get<{ status: BusStatus['status']; minutes: number; note: string; at: string }>('SELECT status, minutes, note, at FROM bus_notices WHERE bus_id = ? AND day = ? ORDER BY at DESC, rowid DESC LIMIT 1', [busId, day]);
    return n ?? { status: 'ontime', minutes: 0, note: '', at: null };
  };
  const lunchBus = (ch: { id: string; name: string }, day: string): LunchBus => {
    const b = db.get<{ id: string; name: string; stop: string }>('SELECT b.id, b.name, r.stop FROM bus_riders r JOIN buses b ON b.id = r.bus_id WHERE r.student_id = ?', [ch.id]);
    return {
      studentId: ch.id,
      studentName: ch.name,
      balance: balance(ch.id),
      entries: db.all<{ what: string; cents: number; at: string }>('SELECT what, cents, at FROM lunch_entries WHERE student_id = ? ORDER BY at DESC, rowid DESC LIMIT 8', [ch.id]),
      bus: b ? { name: b.name, stop: b.stop, ...busToday(b.id, day) } : null,
    };
  };
  route('GET', '/parent/lunch-bus', (c) => {
    const u = ctx.requireParent(c);
    return ctx.childrenOf(u.id).map((ch) => lunchBus(ch, ctx.todayOf(u.id)));
  });
  type TopRow = { id: string; student_id: string; parent_id: string; cents: number; provider: string; ref: string; paid_at: string | null };
  const settle = (t: TopRow) =>
    db.tx(() => {
      if (db.get<{ p: string | null }>('SELECT paid_at AS p FROM lunch_topups WHERE id = ?', [t.id])?.p) return;
      db.run('UPDATE lunch_topups SET paid_at = ? WHERE id = ?', [now(), t.id]);
      addLunch(t.student_id, t.cents, 'Top-up');
    });
  route('POST', '/parent/lunch-bus/:sid/topup', async (c, [sid]) => {
    const u = ctx.requireParent(c);
    const ch = actingFor(u.id, sid!);
    const cents = Math.round((num(c.body, 'dollars', null, 5, 200) ?? 0) * 100);
    if (!cents) throw new HttpError(400, 'Top up between $5 and $200.');
    const id = randomUUID();
    const pay = await ctx.startPayment(schoolOf(ch.id), { id, cents, name: `Lunch top-up (${ch.name})`, back: `lunch-bus/${id}`, cancel: 'lunch-bus', origin: String(c.body.origin ?? '') });
    db.run('INSERT INTO lunch_topups (id, student_id, parent_id, cents, provider, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, ch.id, u.id, cents, pay.provider, pay.ref, now()]);
    return { id, provider: pay.provider, url: pay.url };
  });
  const topup = (c: Ctx, id: string) => {
    const t = db.get<TopRow>('SELECT * FROM lunch_topups WHERE id = ? AND parent_id = ?', [id, ctx.requireParent(c).id]);
    if (!t) throw new HttpError(404, 'Payment not found.');
    return t;
  };
  /** Back from the payment page: the balance changes only once the provider says it was paid. */
  route('GET', '/parent/lunch-bus/topups/:id', async (c, [id]) => {
    const t = topup(c, id!);
    if (!t.paid_at && t.provider !== 'demo' && (await ctx.paymentDone(schoolOf(t.student_id), t.ref))) settle(t);
    return { paid: !!db.get<{ p: string | null }>('SELECT paid_at AS p FROM lunch_topups WHERE id = ?', [t.id])?.p, cents: t.cents, provider: t.provider, studentName: ctx.nameOf(t.student_id) };
  });
  route('POST', '/parent/lunch-bus/topups/:id/demo-confirm', (c, [id]) => {
    const t = topup(c, id!);
    if (t.provider !== 'demo') throw new HttpError(400, 'This payment goes through the school’s payment provider.');
    settle(t);
    return { ok: true };
  });
  route('GET', '/school/lunch-bus', (c) => {
    const u = ctx.requireAdmin(c);
    const day = ctx.todayOf(u.id);
    return {
      students: db.all<{ id: string; name: string; bus: string | null; stop: string | null }>("SELECT u.id, u.name, r.bus_id AS bus, r.stop FROM users u LEFT JOIN bus_riders r ON r.student_id = u.id WHERE u.school_id = ? AND u.role = 'student' ORDER BY u.name", [u.school_id]).map((s) => ({ ...s, balance: balance(s.id) })),
      buses: db.all<{ id: string; name: string }>('SELECT id, name FROM buses WHERE school_id = ? ORDER BY name', [u.school_id]).map((b) => ({ ...b, ...busToday(b.id, day), riders: Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM bus_riders WHERE bus_id = ?', [b.id])?.n ?? 0) })),
    };
  });
  route('POST', '/school/lunch', (c) => {
    const u = ctx.requireAdmin(c);
    // One line per student: "Ava Chen, 4.50" or "ava@school.ca, 4.50". Copied from the till's daily report.
    const lines = str(c.body, 'lines', { max: 50_000 }).split('\n').map((l) => l.trim()).filter(Boolean);
    const what = str(c.body, 'what', { optional: true, max: 60 }) || 'Lunch';
    const people = db.all<{ id: string; name: string; email: string }>("SELECT id, name, email FROM users WHERE school_id = ? AND role = 'student'", [u.school_id]);
    const missed: string[] = [];
    let added = 0;
    for (const line of lines) {
      const m = line.match(/^(.+?)[,\t]\s*\$?(\d+(?:\.\d{1,2})?)\s*$/);
      const who = m ? people.filter((p) => [p.name.toLowerCase(), p.email.toLowerCase()].includes(m[1]!.trim().toLowerCase())) : [];
      // Two students with the same name: ask for the email instead of guessing.
      if (!m || who.length !== 1) {
        missed.push(line);
        continue;
      }
      addLunch(who[0]!.id, -Math.round(Number(m[2]) * 100), what);
      added++;
    }
    return { added, missed };
  });
  const busFor = (c: Ctx, id: string) => {
    const u = ctx.requireAdmin(c);
    const b = db.get<{ id: string; name: string }>('SELECT * FROM buses WHERE id = ? AND school_id = ?', [id, u.school_id]);
    if (!b) throw new HttpError(404, 'Bus not found.');
    return { u, b };
  };
  route('POST', '/school/buses', (c) => {
    const id = randomUUID();
    db.run('INSERT INTO buses (id, school_id, name) VALUES (?, ?, ?)', [id, ctx.requireAdmin(c).school_id, str(c.body, 'name', { max: 60 })]);
    return { id };
  });
  route('DELETE', '/school/buses/:id', (c, [id]) => {
    db.run('DELETE FROM buses WHERE id = ?', [busFor(c, id!).b.id]);
    return { ok: true };
  });
  route('PUT', '/school/bus-riders/:sid', (c, [sid]) => {
    ownStudent(c, sid!);
    if (!c.body.busId) db.run('DELETE FROM bus_riders WHERE student_id = ?', [sid!]);
    else db.run('INSERT INTO bus_riders (student_id, bus_id, stop) VALUES (?, ?, ?) ON CONFLICT(student_id) DO UPDATE SET bus_id = excluded.bus_id, stop = excluded.stop', [sid!, busFor(c, String(c.body.busId)).b.id, str(c.body, 'stop', { optional: true, max: 100 })]);
    return { ok: true };
  });
  route('POST', '/school/buses/:id/notice', (c, [id]) => {
    const { u, b } = busFor(c, id!);
    const status = c.body.status;
    if (status !== 'ontime' && status !== 'late' && status !== 'cancelled') throw new HttpError(400, 'Pick what happened.');
    const minutes = status === 'late' ? Math.round(num(c.body, 'minutes', 10, 1, 240)!) : 0;
    const note = str(c.body, 'note', { optional: true, max: 200 });
    db.run('INSERT INTO bus_notices (id, bus_id, day, status, minutes, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), b.id, ctx.todayOf(u.id), status, minutes, note, now()]);
    const title = status === 'late' ? `${b.name} is about ${minutes} minutes late` : status === 'cancelled' ? `${b.name} is cancelled today` : `${b.name} is back on time`;
    const tell = new Set<string>();
    for (const r of db.all<{ student_id: string }>('SELECT student_id FROM bus_riders WHERE bus_id = ?', [b.id])) for (const p of [r.student_id, ...ctx.parentsOf(r.student_id)]) tell.add(p);
    for (const p of tell) ctx.notify(p, { kind: 'bus', title, body: note, link: 'lunch-bus' });
    return { told: tell.size };
  });
  /** Students see their own bus and balance on Home. */
  route('GET', '/me/lunch-bus', (c) => {
    const u = ctx.requireStudent(c);
    return lunchBus(u, ctx.todayOf(u.id));
  });

  // ---------- family calendar ----------
  route('GET', '/parent/kids', (c) => ctx.childrenOf(ctx.requireParent(c).id));
  ctx.addCalendar((u, from, to): CalendarItem[] => {
    if (u.role !== 'parent') return [];
    const out: CalendarItem[] = [];
    const base = { classId: '', className: '', allDay: false, status: '' };
    for (const ch of ctx.childrenOf(u.id)) {
      const child = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [ch.id])!;
      for (const it of ctx.calendarOf(child, from, to)) {
        // Due dates, tests, events, projects, clubs. A student's own small steps and office hours stay theirs.
        if (it.type === 'step' || it.type === 'post' || it.id.startsWith('office:')) continue;
        out.push({ ...it, id: `${it.id}:${ch.id}`, classId: ch.id, className: [first(ch.name), it.className].filter(Boolean).join(', '), link: `parent/${ch.id}` });
      }
      for (const r of db.all<AbsRow>('SELECT * FROM absence_reports WHERE student_id = ? AND cancelled_at IS NULL AND from_on < ? AND back_on > ?', [ch.id, to.slice(0, 10), from.slice(0, 10)]))
        for (let d = r.from_on; d < r.back_on; d = addDays(d, 1)) out.push({ ...base, id: `away:${r.id}:${d}`, type: 'event', title: `${first(ch.name)} away`, classId: ch.id, className: REASONS[r.reason] ?? '', at: zonedToUtc(`${d}T12:00`, ctx.localTz(u.id)), allDay: true, kind: 'away', link: 'absences' });
    }
    for (const s of db.all<{ id: string; starts_at: string; location: string; teacher_id: string; student_id: string }>('SELECT id, starts_at, location, teacher_id, student_id FROM interview_slots WHERE parent_id = ? AND starts_at >= ? AND starts_at < ?', [u.id, from, to]))
      out.push({ ...base, id: `interview:${s.id}`, type: 'meeting', title: `Interview: ${ctx.nameOf(s.teacher_id)}`, classId: s.student_id, className: s.location, at: s.starts_at, kind: 'interview', link: 'interviews' });
    for (const e of mySchools(u.id).flatMap((sid) => db.all<EventRow>('SELECT * FROM school_events WHERE school_id = ? AND starts_at >= ? AND starts_at < ?', [sid, from, to])).filter((x) => invited(x, u.id))) {
      const v = eventView(e, u);
      if (v.people === 0 && !v.jobs.some((j) => j.mine)) continue;
      const jobs = v.jobs.filter((j) => j.mine).map((j) => j.title);
      out.push({ ...base, id: `invite:${e.id}`, type: 'event', title: e.title, className: [e.place, ...jobs.map((j) => `helping: ${j}`)].filter(Boolean).join(', '), at: e.starts_at, kind: 'invite', link: 'events', status: v.people === null && !jobs.length ? 'no reply yet' : '' });
    }
    return out;
  });

  return {
    actingFor,
    accessOf,
    fullGuardians,
    reportedOn,
    skipsNews,
    tick: () => {
      const stale = new Date(Date.parse(now()) - 15 * 60_000).toISOString();
      for (const a of db.all<AlertRow>('SELECT a.* FROM parent_alerts a JOIN open_links l ON l.parent_id = a.parent_id AND l.student_id = a.student_id WHERE a.checked_at IS NULL OR a.checked_at <= ?', [stale])) checkAlert(a);
      const soon = new Date(Date.parse(now()) + 864e5).toISOString();
      for (const e of db.all<EventRow>('SELECT * FROM school_events WHERE starts_at > ? AND starts_at <= ?', [now(), soon])) for (const p of staying(e)) ctx.notifyOnce(p, { kind: 'invite', title: `Coming up: ${e.title}`, body: `${ctx.dueText(e.starts_at, p).replace('Due ', '')}${e.place ? `, ${e.place}` : ''}`, link: 'events', key: `event-soon:${e.id}` });
    },
  };
}
