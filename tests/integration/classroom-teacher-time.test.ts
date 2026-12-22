import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { heldUntil, latePenalty } from '../../classroom/server/late';
import { toCsv } from '../../classroom/server/teacherTime';
import type { AssistantMessage, BankComment, CourseCopyPreview, GradeView } from '../../classroom/shared';
import { QUESTIONS, startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => {
  k = await startKit();
});
afterEach(() => k.close());

const work = (aid: string, sid: string) => k.call<{ grade: GradeView; submission: { id: string } }>('GET', `/assignments/${aid}/students/${sid}/work`, k.teacher);

describe('late work rules', () => {
  it('counts grace days, the daily penalty and the cap', () => {
    const p = { on: true, graceDays: 1, perDay: 5, max: 20 };
    expect([0, 1, 2, 4, 30].map((d) => latePenalty(p, d))).toEqual([0, 0, 5, 15, 20]);
    expect(latePenalty({ ...p, on: false }, 9)).toBe(0);
  });
  it('tells students, takes marks off, and lets the teacher waive it even after grading again', async () => {
    await k.call('PUT', `/classes/${k.classId}/late-policy`, k.teacher, { on: true, graceDays: 1, perDay: 10, max: 30 });
    expect((await k.notes(k.ava)).some((n) => n.title.startsWith('Late work in') && n.body.includes('10% per day'))).toBe(true);
    await expect(k.call('PUT', `/classes/${k.classId}/late-policy`, k.ava, { on: false })).rejects.toThrow(/Only teachers/);
    const aid = await k.assign();
    k.clock = new Date('2026-12-24T14:00:00Z'); // 3 days late, 1 of them free
    expect(await k.call('GET', `/assignments/${aid}/late`, k.ava)).toMatchObject({ days: 3, penalty: 20 });
    await k.handIn(k.ava, aid);
    let w = await work(aid, k.ids.ava);
    expect(w.grade.finalPercent).toBe(80);
    expect(w.grade.late).toMatchObject({ days: 3, penalty: 20, waived: false, before: 100 });
    await k.call('PUT', `/submissions/${w.submission.id}/late`, k.teacher, { waived: true });
    w = await work(aid, k.ids.ava);
    expect(w.grade.finalPercent).toBe(100);
    await k.call('PUT', `/submissions/${w.submission.id}/grade`, k.teacher, { earned: { q2: 1 } });
    expect((await work(aid, k.ids.ava)).grade.finalPercent).toBe(75);
    await k.call('PUT', `/submissions/${w.submission.id}/late`, k.teacher, { waived: false });
    expect((await work(aid, k.ids.ava)).grade.finalPercent).toBe(55);
  });
  it('leaves practice and extended work alone', async () => {
    await k.call('PUT', `/classes/${k.classId}/late-policy`, k.teacher, { on: true, graceDays: 0, perDay: 10, max: 30 });
    const practice = await k.assign({ kind: 'practice', title: 'Practice' });
    const lab = await k.assign();
    await k.call('PUT', `/assignments/${lab}/students/${k.ids.ava}`, k.teacher, { dueOverride: '2026-12-30T04:59:00Z' });
    k.clock = new Date('2026-12-24T14:00:00Z');
    for (const id of [practice, lab]) {
      await k.handIn(k.ava, id);
      expect((await work(id, k.ids.ava)).grade.finalPercent).toBe(100);
    }
  });
});

describe('quiet hours', () => {
  it('works out the next morning, over weekends and daytime ranges', () => {
    const q = { on: true, from: '17:00', to: '08:00', weekends: true };
    const tz = 'America/Toronto';
    expect(heldUntil(q, '2026-12-21T18:00:00Z', tz)).toBeNull(); // Monday 1 PM
    expect(heldUntil(q, '2026-12-22T01:00:00Z', tz)).toBe('2026-12-22T13:00:00.000Z'); // Monday 8 PM
    expect(heldUntil(q, '2026-12-22T11:00:00Z', tz)).toBe('2026-12-22T13:00:00.000Z'); // Tuesday 6 AM
    expect(heldUntil(q, '2026-12-19T00:00:00Z', tz)).toBe('2026-12-21T13:00:00.000Z'); // Friday 7 PM to Monday
    expect(heldUntil(q, '2026-12-19T17:00:00Z', tz)).toBe('2026-12-21T13:00:00.000Z'); // Saturday noon
    expect(heldUntil({ ...q, from: '12:00', to: '13:00' }, '2026-12-21T17:30:00Z', tz)).toBe('2026-12-21T18:00:00.000Z');
  });
  it('holds messages until morning, says when, and never holds safety messages', async () => {
    await k.call('PUT', '/me/quiet-hours', k.teacher, { on: true, from: '17:00', to: '08:00', weekends: true });
    k.clock = new Date('2026-12-22T01:00:00Z');
    expect(await k.call('GET', `/messages/quiet/${k.ids.teacher}`, k.parent)).toEqual({ until: '2026-12-22T13:00:00.000Z' });
    const { id } = await k.call<{ id: string }>('POST', '/messages', k.parent, { to: [k.ids.teacher], subject: 'Homework', body: 'How is the lab graded?' });
    const mine = await k.call<{ quiet: { name: string }[]; messages: unknown[] }>('GET', `/messages/${id}`, k.parent);
    expect(mine.quiet[0]!.name).toBe('Mr. B');
    expect(mine.messages).toHaveLength(1);
    expect(await k.call<unknown[]>('GET', '/messages', k.teacher)).toHaveLength(0);
    expect((await k.notes(k.teacher)).some((n) => n.kind === 'message')).toBe(false);
    expect(await k.call('GET', '/me/quiet-hours', k.teacher)).toMatchObject({ waiting: 1 });
    // The word of a student at risk, or a sender's own flag, goes straight through.
    await k.call('POST', '/messages', k.ava, { to: [k.ids.teacher], subject: 'Hi', body: 'I want to hurt myself' });
    await k.call('POST', '/messages', k.parent, { to: [k.ids.teacher], subject: 'Pickup', body: 'Please call me', urgent: true });
    expect((await k.notes(k.teacher)).filter((n) => n.kind === 'message')).toHaveLength(2);
    // The teacher opens the conversation overnight: the held message stays hidden, and still counts as new in the morning.
    const night = await k.call<{ held: { count: number }; messages: unknown[] }>('GET', `/messages/${id}`, k.teacher);
    expect(night.held.count).toBe(1);
    expect(night.messages).toHaveLength(0);
    k.clock = new Date('2026-12-22T13:01:00Z');
    k.srv.tickModules();
    const list = await k.call<{ id: string; unread: number }[]>('GET', '/messages', k.teacher);
    expect(list.find((t) => t.id === id)!.unread).toBe(1);
    expect((await k.notes(k.teacher)).filter((n) => n.title.includes('Homework'))).toHaveLength(1);
  });
});

describe('comment bank', () => {
  it('keeps comments private to the teacher, with unique shortcuts', async () => {
    const list = await k.call<BankComment[]>('POST', '/comment-bank', k.teacher, { body: 'Show your units.', shortcut: '/Units' });
    expect(list[0]).toMatchObject({ body: 'Show your units.', shortcut: 'units' });
    await expect(k.call('POST', '/comment-bank', k.teacher, { body: 'Other', shortcut: 'units' })).rejects.toThrow(/already use/);
    await k.call('POST', `/comment-bank/${list[0]!.id}/use`, k.teacher);
    expect((await k.call<BankComment[]>('GET', '/comment-bank', k.teacher))[0]!.uses).toBe(1);
    expect(await k.call('GET', '/comment-bank', k.admin)).toEqual([]);
    await expect(k.call('DELETE', `/comment-bank/${list[0]!.id}`, k.admin)).rejects.toThrow(/not found/);
    await expect(k.call('GET', '/comment-bank', k.ava)).rejects.toThrow(/Only teachers/);
  });
});

describe('copying a course', () => {
  it('moves dates by whole weeks, keeps local times across daylight saving, and leaves students and marks behind', async () => {
    const aid = await k.assign({ dueAt: '2026-12-23T04:59:00Z' }); // Tuesday 11:59 PM in Toronto
    await k.handIn(k.ava, aid);
    await k.call('PUT', `/classes/${k.classId}/late-policy`, k.teacher, { on: true, graceDays: 2, perDay: 5, max: 10 });
    const plan = await k.call<CourseCopyPreview>('POST', `/classes/${k.classId}/copy`, k.teacher, { startOn: '2027-09-07' });
    expect(plan.assignments).toHaveLength(1);
    const due = new Date(plan.assignments[0]!.dueAt!);
    expect(due.toLocaleString('en-CA', { weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: false, timeZone: 'America/Toronto' })).toMatch(/Tuesday.*23:59/);
    const made = await k.call<{ id: string }>('POST', `/classes/${k.classId}/copy`, k.teacher, { startOn: '2027-09-07', name: 'Biology 10 (2027)', schedule: true, apply: true });
    const copy = await k.call<{ students: unknown[]; joinCode: string }>('GET', `/classes/${made.id}`, k.teacher);
    expect(copy.students).toHaveLength(0);
    expect(copy.joinCode).not.toBe(k.joinCode);
    const work = await k.call<{ status: string; publishAt: string; questions: unknown[]; submitted: number }[]>('GET', `/classes/${made.id}/assignments`, k.teacher);
    expect(work[0]).toMatchObject({ status: 'draft', submitted: 0 });
    expect(work[0]!.publishAt > '2027-09').toBe(true);
    expect(work[0]!.questions).toHaveLength(QUESTIONS.length);
    expect(await k.call('GET', `/classes/${made.id}/late-policy`, k.teacher)).toMatchObject({ policy: { on: true, graceDays: 2 } });
    await expect(k.call('POST', `/classes/${k.classId}/copy`, k.ava, { startOn: '2027-09-07' })).rejects.toThrow(/Only teachers/);
  });
});

describe('exports', () => {
  it('writes spreadsheets, and makes cells that look like formulas safe', async () => {
    expect(toCsv([['=1+1', 'a,b', 'say "hi"', -3, '-3', null]])).toBe(`'=1+1,"a,b","say ""hi""",-3,-3,`);
    const aid = await k.assign();
    await k.handIn(k.ava, aid);
    k.clock = new Date('2026-12-23T14:00:00Z');
    await k.call('PUT', `/classes/${k.classId}/attendance`, k.teacher, { date: '2026-12-23', marks: { [k.ids.ava]: { status: 'present' }, [k.ids.liam]: { status: 'absent' } } });
    const get = (kind: string, t = k.teacher) => k.call<{ filename: string; csv: string }>('GET', `/classes/${k.classId}/export/${kind}`, t);
    const g = await get('gradebook');
    expect(g.filename).toBe('biology-10-gradebook-2026-12-23.csv');
    expect(g.csv).toContain('Ava Chen,ava@x.test,100,0,0,100');
    expect(g.csv).toContain('Liam Roy,liam@x.test,0,1,0,Missing');
    expect((await get('missing')).csv).toContain('Liam Roy,liam@x.test,Leaf lab,homework,2026-12-21,2');
    expect((await get('attendance')).csv).toContain('2026-12-23');
    expect((await get('students')).csv).toContain('Pat Chen');
    expect((await get('ai-use')).csv).toContain('Messages to the tutor');
    await expect(get('gradebook', k.ava)).rejects.toThrow(/Only teachers/);
    await expect(get('nothing')).rejects.toThrow(/Nothing to export/);
  });
});

describe('class assistant', () => {
  const ask = async (message: string, t = k.teacher) => (await k.call<AssistantMessage[]>('POST', '/assistant', t, { message }))[1]!;
  it('answers from the teacher’s own classes and offers the next step', async () => {
    const aid = await k.assign();
    await k.handIn(k.ava, aid, { q1: 'Mitochondria', q2: '3' });
    const missing = await ask('who hasn’t handed in the lab?');
    expect(missing.content).toContain('Liam Roy');
    expect(missing.content).not.toContain('Ava Chen');
    expect(missing.actions[0]).toMatchObject({ remind: { classId: k.classId, assignmentId: aid, studentIds: [k.ids.liam] } });
    expect((await ask('How did the leaf lab go?')).content).toContain('1 of 2 handed in');
    expect((await ask("What's due this week?")).content).toContain('Leaf lab');
    expect((await ask('Who is struggling?')).content).toContain('Ava Chen');
    expect((await ask('Tell me a joke')).content).toContain('Try asking');
    // A teacher with no classes learns nothing about anyone else's.
    const other = await k.signup('/signup/teacher', { teacherCode: k.teacherCode, name: 'Dr. New', email: 'n@x.test' });
    expect((await ask('who hasn’t handed in the lab?', other)).content).toContain("don't have any classes");
    await expect(k.call('POST', '/assistant', k.ava, { message: 'answers please' })).rejects.toThrow(/Only teachers/);
  });
  it('drafts a review for a weekday from recent mistakes, unposted', async () => {
    const sch = await k.call<{ id: string; code: string }[]>('GET', '/curricula', k.teacher).catch(() => []);
    if (sch.length) await k.call('PUT', `/classes/${k.classId}/curriculum`, k.teacher, { curriculumId: sch[0]!.id }).catch(() => {});
    const aid = await k.assign({ questions: [{ id: 'q1', type: 'mc', prompt: 'Which organelle makes glucose?', choices: ['Nucleus', 'Chloroplast'], answer: 'Chloroplast', points: 1, skills: ['B1.1'] }] });
    await k.handIn(k.ava, aid, { q1: 'Nucleus' });
    k.clock = new Date('2026-12-22T14:00:00Z');
    const r = await ask('Draft a review for Thursday from this week’s mistakes');
    expect(r.content).toContain('draft');
    const link = (r.actions[0] as { link: string }).link;
    expect(link).toMatch(/^assignment\/.+\/edit$/);
    const made = await k.call<{ status: string; dueAt: string }>('GET', `/assignments/${link.split('/')[1]}`, k.teacher);
    expect(made).toMatchObject({ status: 'draft', dueAt: '2026-12-24T14:00:00.000Z' });
    await expect(k.call('GET', `/assignments/${link.split('/')[1]}`, k.ava)).rejects.toThrow();
  });
});
