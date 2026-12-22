import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeGroups, quizPoints, toQuiz } from '../../classroom/server/liveClass';
import type { FocusRoster, HallPass, LiveNow, Question, QuizView, SubPlanClass } from '../../classroom/shared';
import { QUESTIONS, startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => {
  k = await startKit();
});
afterEach(() => k.close());
const after = (ms: number) => (k.clock = new Date(k.clock.getTime() + ms));

describe('live quiz game', () => {
  const bank = async () => (await k.call<{ id: string }>('POST', '/question-banks', k.teacher, { title: 'Plants', questions: QUESTIONS })).id;
  it('turns bank questions into four choices or fewer, and leaves written ones out', () => {
    const qs = toQuiz([...QUESTIONS, { id: 'q9', type: 'long', prompt: 'Explain', answer: 'x', points: 1 } as Question], 'seed');
    expect(qs).toHaveLength(2);
    for (const q of qs) {
      expect(q.choices.length).toBeLessThanOrEqual(4);
      expect(new Set(q.choices).size).toBe(q.choices.length);
    }
    expect(qs.find((q) => q.prompt.includes('O2'))!.choices).toContain('6');
    expect([quizPoints(true, 0, 20), quizPoints(true, 20_000, 20), quizPoints(false, 0, 20)]).toEqual([1000, 500, 0]);
  });
  it('plays a whole game without ever showing the answer early', async () => {
    const { id } = await k.call<{ id: string }>('POST', `/classes/${k.classId}/quizzes`, k.teacher, { bankId: await bank(), count: 2, seconds: 20 });
    expect((await k.call<LiveNow>('GET', '/me/live', k.ava)).quizzes[0]!.id).toBe(id);
    await expect(k.call('POST', `/quizzes/${id}/answer`, k.ava, { index: 0, choice: 0 })).rejects.toThrow(/Time is up/);
    for (const s of [k.ava, k.liam]) await k.call('POST', `/quizzes/${id}/join`, s);
    await expect(k.call('POST', `/quizzes/${id}/next`, k.ava)).rejects.toThrow(/Only teachers/);
    const right = (q: QuizView) => q.question!.choices.findIndex((c) => c === 'Chloroplast' || c === '6');
    let host = await k.call<QuizView>('POST', `/quizzes/${id}/next`, k.teacher);
    let s = await k.call<QuizView>('GET', `/quizzes/${id}`, k.ava);
    expect(s).toMatchObject({ state: 'question', correct: null, explanation: '', counts: [] });
    expect(host.correct).toBeNull(); // the projector is in front of the class
    after(10_000);
    s = await k.call('POST', `/quizzes/${id}/answer`, k.ava, { index: 0, choice: right(s) });
    expect(s.me).toMatchObject({ right: null, gained: 0, score: 0 }); // still open for Liam, so nothing leaks
    await expect(k.call('POST', `/quizzes/${id}/answer`, k.ava, { index: 0, choice: 0 })).rejects.toThrow(/already answered/);
    s = await k.call('POST', `/quizzes/${id}/answer`, k.liam, { index: 0, choice: 1 - (right(s) ? 1 : 0) === right(s) ? 0 : right(s) ? 0 : 1 });
    expect(s.state).toBe('answer'); // everyone answered, so it closed by itself
    s = await k.call('GET', `/quizzes/${id}`, k.ava);
    expect(s.me).toMatchObject({ right: true, gained: 750, score: 750, rank: 1 });
    // Second question: time runs out.
    await k.call('POST', `/quizzes/${id}/next`, k.teacher);
    after(21_000);
    await expect(k.call('POST', `/quizzes/${id}/answer`, k.ava, { index: 1, choice: 0 })).rejects.toThrow(/Time is up/);
    host = await k.call('POST', `/quizzes/${id}/next`, k.teacher);
    expect(host.state).toBe('done');
    expect(host.players.map((p) => p.name)).toEqual(['Ava Chen', 'Liam Roy']);
    expect((await k.call<LiveNow>('GET', '/me/live', k.ava)).quizzes).toHaveLength(0);
  });
  it('refuses a bank that feeds a test students are still writing', async () => {
    const bankId = await bank();
    await k.assign({ title: 'Unit test', kind: 'test', questions: [], draws: [{ bankId, count: 1 }] });
    await expect(k.call('POST', `/classes/${k.classId}/quizzes`, k.teacher, { bankId })).rejects.toThrow(/isn't past due yet/);
    k.clock = new Date('2026-12-23T14:00:00Z');
    await k.call('POST', `/classes/${k.classId}/quizzes`, k.teacher, { bankId });
  });
});

describe('focus mode', () => {
  it('holds the class on one assignment and shows who left', async () => {
    const aid = await k.assign();
    const other = await k.signup('/signup/teacher', { teacherCode: k.teacherCode, name: 'Dr. New', email: 'n@x.test' });
    await expect(k.call('POST', `/classes/${k.classId}/focus-mode`, other, { minutes: 20 })).rejects.toThrow(/not your class/);
    await k.call('POST', `/classes/${k.classId}/focus-mode`, k.teacher, { assignmentId: aid, minutes: 20 });
    const f = (await k.call<LiveNow>('GET', '/me/live', k.ava)).focus!;
    expect(f).toMatchObject({ assignmentId: aid, msLeft: 20 * 60_000 });
    const send = (state: string, t = k.ava) => k.call('POST', `/focus-mode/${f.id}/presence`, t, { state });
    await send('here');
    after(10_000);
    await send('away');
    after(30_000);
    const look = async () => (await k.call<{ session: FocusRoster }>('GET', `/classes/${k.classId}/focus-mode`, k.teacher)).session;
    expect((await look()).students[0]).toMatchObject({ name: 'Ava Chen', state: 'away', timesLeft: 1, awayMs: 30_000 });
    expect((await look()).students[1]!.state).toBe('offline');
    await send('here');
    expect((await look()).students[0]).toMatchObject({ state: 'here', timesLeft: 1, awayMs: 30_000 });
    after(60_000); // the laptop closed: no check-ins
    expect((await look()).students[0]!.state).toBe('offline');
    after(20 * 60_000);
    expect(await send('here')).toEqual({ over: true });
    expect((await k.call<LiveNow>('GET', '/me/live', k.ava)).focus).toBeNull();
  });
});

describe('seats and groups', () => {
  it('makes even groups, mixed or similar', () => {
    const s = Array.from({ length: 10 }, (_, i) => ({ id: i, score: i * 10 }));
    const rnd = () => 0.5;
    const mixed = makeGroups(s, 5, 'balanced', rnd);
    const mean = (g: typeof s) => g.reduce((t, x) => t + x.score, 0) / g.length;
    expect(mixed.map((g) => g.length)).toEqual([5, 5]);
    expect(Math.abs(mean(mixed[0]!) - mean(mixed[1]!))).toBeLessThanOrEqual(10);
    const alike = makeGroups(s, 5, 'similar', rnd);
    expect(mean(alike[0]!) - mean(alike[1]!)).toBe(50);
    expect(makeGroups(s, 4, 'random', Math.random).flat()).toHaveLength(10);
  });
  it('saves a plan with each student once, and drops strangers', async () => {
    const plan = await k.call<{ seats: Record<string, string> }>('PUT', `/classes/${k.classId}/seating`, k.teacher, { rows: 2, cols: 2, seats: { '0-0': k.ids.ava, '0-1': k.ids.ava, '1-1': k.ids.liam, '1-0': k.ids.parent, '9-9': k.ids.liam } });
    expect(plan.seats).toEqual({ '0-0': k.ids.ava, '1-1': k.ids.liam });
    const { groups } = await k.call<{ groups: Record<string, unknown>[][] }>('POST', `/classes/${k.classId}/make-groups`, k.teacher, { size: 2, mode: 'balanced', skip: [k.ids.liam] });
    expect(groups).toEqual([[{ id: k.ids.ava, name: 'Ava Chen' }]]);
    await k.call('PUT', `/classes/${k.classId}/work-groups`, k.teacher, { groups: [[k.ids.ava], [k.ids.liam]] });
    expect((await k.call<{ students: { group: string }[] }>('GET', `/classes/${k.classId}`, k.teacher)).students.map((s) => s.group)).toEqual(['Group 1', 'Group 2']);
  });
});

describe('substitute plan', () => {
  it('puts the day on one page, for the teacher and for the substitute', async () => {
    await k.call('PUT', `/classes/${k.classId}/periods`, k.teacher, { periods: [{ weekday: 1, starts: '09:00', ends: '10:15', room: '204' }] });
    await k.call('PUT', `/classes/${k.classId}/routines`, k.teacher, { routines: 'Phones in the bin.' });
    await k.call('PUT', `/classes/${k.classId}/lessons/2026-12-21`, k.teacher, { title: 'Leaf disks', plan: 'Run the lab.' }).catch(() => k.call('PUT', `/classes/${k.classId}/lessons`, k.teacher, { date: '2026-12-21', title: 'Leaf disks', plan: 'Run the lab.' }));
    const sub = await k.signup('/signup/teacher', { teacherCode: k.teacherCode, name: 'Sub S', email: 'sub@x.test' });
    type Plan = { teacherName: string; classes: SubPlanClass[] };
    expect((await k.call<Plan>('GET', '/me/sub-plan?date=2026-12-21', sub)).classes).toHaveLength(0);
    await k.call('POST', `/classes/${k.classId}/teachers`, k.teacher, { email: 'sub@x.test', role: 'sub', date: '2026-12-21' });
    for (const t of [k.teacher, sub]) {
      const p = await k.call<Plan>('GET', '/me/sub-plan?date=2026-12-21', t);
      expect(p.teacherName).toBe('Mr. B');
      expect(p.classes[0]).toMatchObject({ room: '204', routines: 'Phones in the bin.', lesson: { title: 'Leaf disks' } });
      expect(p.classes[0]!.students).toHaveLength(2);
    }
    expect((await k.call<Plan>('GET', '/me/sub-plan?date=2026-12-22', k.teacher)).classes).toHaveLength(0);
  });
});

describe('hall passes', () => {
  it('goes from request to approval to back, and the office sees it', async () => {
    const p = await k.call<HallPass>('POST', `/classes/${k.classId}/passes`, k.ava, { reason: 'Washroom', minutes: 5 });
    await expect(k.call('POST', `/classes/${k.classId}/passes`, k.ava, { reason: 'Water' })).rejects.toThrow(/already have a pass/);
    await expect(k.call('PUT', `/passes/${p.id}`, k.ava, { action: 'approve' })).rejects.toThrow(/has to approve/);
    await expect(k.call('PUT', `/passes/${p.id}`, k.liam, { action: 'cancel' })).rejects.toThrow(/Only teachers/);
    expect((await k.call<LiveNow>('GET', '/me/live', k.teacher)).passes[0]).toMatchObject({ studentName: 'Ava Chen', status: 'requested' });
    await k.call('PUT', `/passes/${p.id}`, k.teacher, { action: 'approve' });
    after(6 * 60_000);
    const office = await k.call<{ out: HallPass[] }>('GET', '/school/passes', k.admin);
    expect(office.out[0]).toMatchObject({ studentName: 'Ava Chen', overdue: true, approvedBy: 'Mr. B' });
    await expect(k.call('GET', '/school/passes', k.teacher)).rejects.toThrow(/admin/);
    await expect(k.call('GET', '/school/passes', k.parent)).rejects.toThrow();
    expect((await k.call<HallPass>('PUT', `/passes/${p.id}`, k.ava, { action: 'back' })).status).toBe('returned');
    expect((await k.call<LiveNow>('GET', '/me/live', k.ava)).passes).toHaveLength(0);
  });
});
