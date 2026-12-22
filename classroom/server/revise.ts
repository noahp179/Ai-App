// Revise and resubmit: students fix graded work, every version is kept, and the teacher picks how the new mark counts.
import type { AssignmentRow } from './core';
import { HttpError } from './core';
import type { ResubmitPolicy, StudentAssignment, WorkVersion } from '../shared';
import type { AppCtx } from './context';

const DAY = 86_400_000;
export const DEFAULT_RESUBMIT: ResubmitPolicy = { on: false, days: 7, tries: 1, count: 'best', cap: 80 };

export function parseResubmit(raw: string | null | undefined): ResubmitPolicy {
  if (!raw) return DEFAULT_RESUBMIT;
  try {
    return { ...DEFAULT_RESUBMIT, ...(JSON.parse(raw) as Partial<ResubmitPolicy>) };
  } catch {
    return DEFAULT_RESUBMIT;
  }
}
export function cleanResubmit(v: unknown): ResubmitPolicy {
  const p = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const n = (x: unknown, d: number, lo: number, hi: number) => (Number.isFinite(Number(x)) && x !== '' && x !== null && x !== undefined ? Math.max(lo, Math.min(hi, Math.round(Number(x)))) : d);
  return {
    on: p.on === true,
    days: n(p.days, 7, 1, 60),
    tries: n(p.tries, 1, 1, 10),
    count: p.count === 'latest' || p.count === 'average' || p.count === 'cap' ? p.count : 'best',
    cap: n(p.cap, 80, 1, 100),
  };
}
/** The mark that counts, from the mark before and what the new version earned by itself. */
export function countRevision(p: ResubmitPolicy, before: number, own: number): number {
  const r = (x: number) => Math.round(x * 10) / 10;
  if (p.count === 'latest') return r(own);
  if (p.count === 'average') return r((before + own) / 2);
  if (p.count === 'cap') return r(Math.max(before, Math.min(own, p.cap)));
  return r(Math.max(before, own));
}
export function resubmitText(p: ResubmitPolicy): string {
  return {
    latest: 'The new mark replaces the old one, even if it is lower.',
    best: 'Your better mark counts.',
    average: 'The average of the two marks counts.',
    cap: `The new mark counts, up to ${p.cap}%. It never goes down.`,
  }[p.count];
}
/** Last moment to hand in a revision, or null when revising isn't possible. */
export const reviseUntil = (p: ResubmitPolicy, dueAt: string | null): string | null => (p.on && dueAt ? new Date(Date.parse(dueAt) + p.days * DAY).toISOString() : null);

type SubRow = { id: string; assignment_id: string; student_id: string; answers: string; reflection: string; submitted_at: string | null; revising: number; first_submitted_at: string | null };

export function registerRevise(ctx: AppCtx) {
  const { db, route } = ctx;
  const subOf = (aid: string, sid: string) => db.get<SubRow>('SELECT id, assignment_id, student_id, answers, reflection, submitted_at, revising, first_submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [aid, sid]);
  const countOf = (subId: string) => Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM submission_versions WHERE submission_id = ?', [subId])?.n ?? 0);
  const dueOf = (a: AssignmentRow, sid: string) => db.get<{ d: string | null }>('SELECT due_override AS d FROM assignment_targets WHERE assignment_id = ? AND student_id = ?', [a.id, sid])?.d ?? a.due_at;

  const state = (a: AssignmentRow, studentId: string): StudentAssignment['revise'] => {
    const p = parseResubmit(a.resubmit);
    const s = subOf(a.id, studentId);
    if (!p.on && !s?.revising) return null;
    const until = reviseUntil(p, dueOf(a, studentId));
    const used = s ? countOf(s.id) : 0;
    const g = s ? ctx.gradeOf(s.id) : null;
    const reason = !until
      ? 'Your teacher needs to set a due date first.'
      : until <= ctx.now()
        ? 'The time to revise has passed.'
        : s?.revising
          ? ''
          : used >= p.tries
            ? 'You have used all your revisions.'
            : !s?.submitted_at
              ? 'Hand in your work first.'
              : !g || (g.needsReview && g.status !== 'reviewed')
                ? 'You can revise once this is graded.'
                : g.finalPercent >= 100
                  ? 'You already have full marks.'
                  : '';
    return { open: !reason && !s?.revising, until, left: Math.max(0, p.tries - used), rule: resubmitText(p), revising: !!s?.revising, reason };
  };

  /** Puts the last handed-in version back, for a student who changes their mind or runs out of time. */
  const restore = (s: SubRow) => {
    const v = db.get<{ n: number; answers: string; reflection: string; submitted_at: string }>('SELECT n, answers, reflection, submitted_at FROM submission_versions WHERE submission_id = ? ORDER BY n DESC LIMIT 1', [s.id]);
    if (!v) return;
    db.tx(() => {
      db.run('UPDATE submissions SET answers = ?, reflection = ?, submitted_at = ?, revising = 0 WHERE id = ?', [v.answers, v.reflection, v.submitted_at, s.id]);
      db.run('DELETE FROM submission_versions WHERE submission_id = ? AND n = ?', [s.id, v.n]);
    });
  };

  route('POST', '/assignments/:id/revise', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const a = ctx.assignmentRow(id!);
    if (!ctx.isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    const st = state(a, u.id);
    if (!st) throw new HttpError(409, 'This work can’t be revised.');
    if (!st.open) throw new HttpError(409, st.reason || 'You are already revising this.');
    const s = subOf(a.id, u.id)!;
    const g = ctx.gradeOf(s.id)!;
    db.tx(() => {
      db.run('INSERT INTO submission_versions (submission_id, n, answers, reflection, percent, detail, comment, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        s.id, countOf(s.id) + 1, s.answers, s.reflection, g.finalPercent, JSON.stringify(g.workDetail), g.teacherComment, s.submitted_at,
      ]);
      db.run('UPDATE submissions SET first_submitted_at = COALESCE(first_submitted_at, submitted_at), submitted_at = NULL, revising = 1 WHERE id = ?', [s.id]);
    });
    return { ok: true };
  });
  route('POST', '/assignments/:id/revise/cancel', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const s = subOf(id!, u.id);
    if (!s?.revising) throw new HttpError(409, 'You are not revising this.');
    restore(s);
    return { ok: true };
  });
  const versions = (subId: string): WorkVersion[] =>
    db
      .all<{ n: number; answers: string; percent: number; detail: string; comment: string; submitted_at: string }>('SELECT * FROM submission_versions WHERE submission_id = ? ORDER BY n', [subId])
      .map((v) => ({
        n: v.n,
        submittedAt: v.submitted_at,
        percent: v.percent,
        answers: JSON.parse(v.answers) as Record<string, string>,
        // Points only. The notes can hold the expected answer.
        earned: Object.fromEntries((JSON.parse(v.detail) as { questionId: string; earned: number }[]).map((r) => [r.questionId, r.earned])),
        comment: v.comment,
      }));
  route('GET', '/assignments/:id/versions', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const s = subOf(id!, u.id);
    return s ? versions(s.id) : [];
  });
  route('GET', '/assignments/:id/students/:sid/versions', (c, [id, sid]) => {
    ctx.teacherClass(ctx.requireStaff(c), ctx.assignmentRow(id!).class_id);
    const s = subOf(id!, sid!);
    return s ? versions(s.id) : [];
  });

  return {
    state,
    tick: () => {
      for (const s of db.all<SubRow>('SELECT * FROM submissions WHERE revising = 1')) {
        const a = ctx.assignmentRow(s.assignment_id);
        const until = reviseUntil(parseResubmit(a.resubmit), dueOf(a, s.student_id));
        if (until && until > ctx.now()) continue;
        restore(s);
        ctx.notify(s.student_id, { kind: 'late', title: `Time to revise ${a.title} is over`, body: 'Your revision was not handed in, so your earlier version and mark stand.', link: `assignment/${a.id}` });
      }
    },
  };
}
