import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LITERACY } from '../../classroom/literacy';
import { leadFor, spreadSteps } from '../../classroom/server/studentTools';
import type { CalendarItem, ClubDetail, FeedbackRequest, MyWork, OfficeSlot, ProjectGroupView, ProjectSummary, ReminderPrefs, VolunteerEntry, WorkStep } from '../../classroom/shared';
import { startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => {
  k = await startKit();
});
afterEach(async () => {
  await k.close();
});
const at = (iso: string) => {
  k.clock = new Date(iso);
  k.srv.tickSchedule();
  k.srv.tickModules();
};
const calendar = (t: string) => k.call<CalendarItem[]>('GET', '/calendar?from=2026-12-20T00:00:00Z&to=2027-03-01T00:00:00Z', t);

describe('choose your reminders', () => {
  const set = (p: Partial<ReminderPrefs>) => k.call('PUT', '/me/reminders', k.ava, { leads: [24], how: {}, quiet: { on: false }, ...p });
  it('picks the shortest lead that covers the time left', () => {
    expect([leadFor([24, 3], 30), leadFor([24, 3], 20), leadFor([24, 3], 2), leadFor([], 2)]).toEqual([null, 24, 3, null]);
  });
  it('reminds at each chosen time, once', async () => {
    await set({ leads: [48, 3] });
    await k.assign({ dueAt: '2026-12-24T20:00:00Z' });
    const due = async () => (await k.notes(k.ava)).filter((n) => n.kind === 'due_soon').map((n) => n.title);
    at('2026-12-22T14:00:00Z');
    expect(await due()).toEqual([]);
    at('2026-12-22T21:00:00Z');
    at('2026-12-23T21:00:00Z');
    expect(await due()).toEqual(['Due in 2 days: Leaf lab']);
    at('2026-12-24T18:00:00Z');
    expect((await due()).sort()).toEqual(['Due in 2 days: Leaf lab', 'Due in 2 hours: Leaf lab']);
  });
  it('drops what is turned off, and keeps quiet hours silent', async () => {
    await set({ how: { work: 'off' } as ReminderPrefs['how'] });
    await k.assign();
    expect((await k.notes(k.ava)).filter((n) => n.kind === 'assigned')).toHaveLength(0);
    await set({ quiet: { on: true, from: '08:00', to: '10:00', weekends: false } });
    await k.assign({ title: 'Quiet one' });
    const quiet = (await k.notes(k.ava)) as unknown as { title: string; silent: boolean }[];
    expect(quiet.find((n) => n.title.includes('Quiet one'))!.silent).toBe(true);
    k.clock = new Date('2026-12-21T17:00:00Z');
    await k.assign({ title: 'Loud one' });
    const loud = (await k.notes(k.ava)) as unknown as { title: string; silent: boolean }[];
    expect(loud.find((n) => n.title.includes('Loud one'))!.silent).toBe(false);
  });
});

describe('break it down', () => {
  it('spreads steps before the due date', () => {
    const s = spreadSteps(['a', 'b', 'c'], '2026-12-21', '2026-12-31');
    expect(s.map((x) => x.dueOn)).toEqual(['2026-12-24', '2026-12-27', '2026-12-30']);
    expect(spreadSteps(['a', 'b'], '2026-12-21', '2026-12-21').every((x) => x.dueOn === '2026-12-21')).toBe(true);
  });
  it('suggests, saves, shows on the calendar and reminds that morning', async () => {
    const aid = await k.assign({ title: 'Research report', dueAt: '2026-12-31T20:00:00Z' });
    const plan = await k.call<{ title: string; dueOn: string }[]>('POST', `/assignments/${aid}/steps/suggest`, k.ava);
    expect(plan[0]!.title).toMatch(/question/);
    const saved = await k.call<WorkStep[]>('PUT', `/assignments/${aid}/steps`, k.ava, { steps: plan });
    expect(saved).toHaveLength(5);
    expect((await calendar(k.ava)).filter((i) => i.type === 'step')).toHaveLength(5);
    expect((await calendar(k.liam)).filter((i) => i.type === 'step')).toHaveLength(0);
    at(`${plan[0]!.dueOn}T14:00:00Z`);
    expect((await k.notes(k.ava)).filter((n) => n.kind === 'step')).toHaveLength(1);
    await expect(k.call('PUT', `/assignments/${aid}/steps`, k.ava, { steps: [{ title: 'late', dueOn: '2027-01-05' }] })).rejects.toThrow(/by the due date/);
  });
});

describe('lesson feedback', () => {
  it('stays hidden until three answer, and never says who', async () => {
    const mia = await k.signup('/signup/student', { joinCode: k.joinCode, name: 'Mia Wong', email: 'mia@x.test', over13: true });
    const { id } = await k.call<{ id: string }>('POST', `/classes/${k.classId}/feedback`, k.teacher, { title: 'Osmosis' });
    const answer = (t: string, rating: number) => k.call('POST', `/feedback/${id}/answer`, t, { rating, helped: 'the video' });
    const see = async (t: string) => (await k.call<FeedbackRequest[]>('GET', `/classes/${k.classId}/feedback`, t))[0]!;
    await answer(k.ava, 4);
    await answer(k.liam, 2);
    await expect(answer(k.ava, 1)).rejects.toThrow(/already/);
    expect(await see(k.teacher)).toMatchObject({ answered: 2, results: null });
    await answer(mia, 4);
    const r = await see(k.teacher);
    expect(r.results!.counts).toEqual([0, 1, 0, 2]);
    expect(JSON.stringify(r)).not.toMatch(/Ava|Liam|Mia/);
    expect(await see(k.ava)).toMatchObject({ mine: true, answered: 0, results: null });
  });
});

describe('volunteer hours', () => {
  const log = (body: object = {}) => k.call<VolunteerEntry>('POST', '/me/volunteer', k.ava, { place: 'Food bank', activity: 'Sorting', doneOn: '2026-12-19', hours: 4, supervisor: 'Marc', email: 'marc@org.test', ...body });
  it('counts once the supervisor confirms', async () => {
    const v = await log();
    await expect(k.call('POST', `/confirm-hours/${v.token}`, k.ava, { confirm: true, name: 'Marc' })).rejects.toThrow(/supervisor/);
    await k.call('POST', `/confirm-hours/${v.token}`, null, { confirm: true, name: 'Marc Bell' });
    await expect(k.call('POST', `/confirm-hours/${v.token}`, null, { confirm: false, name: 'x' })).rejects.toThrow(/already/);
    const mine = await k.call<{ confirmed: number; entries: VolunteerEntry[] }>('GET', '/me/volunteer', k.ava);
    expect(mine).toMatchObject({ confirmed: 4, goal: 40 });
    expect(mine.entries[0]!.token).toBeNull();
    await k.call('DELETE', `/me/volunteer/${v.id}`, k.ava);
    const school = await k.call<{ students: { name: string; confirmed: number; entries: VolunteerEntry[] }[] }>('GET', '/school/volunteer', k.admin);
    expect(school.students.find((s) => s.name === 'Ava Chen')!.confirmed).toBe(4);
  });
  it('checks entries and keeps the list private', async () => {
    await expect(log({ doneOn: '2026-12-30' })).rejects.toThrow(/future/);
    await expect(log({ email: 'ava@x.test' })).rejects.toThrow(/own supervisor/);
    await expect(k.call('GET', '/school/volunteer', k.teacher)).rejects.toThrow(/office/);
    const v = await log();
    const school = await k.call<{ students: { entries: VolunteerEntry[] }[] }>('GET', '/school/volunteer', k.admin);
    expect(JSON.stringify(school)).not.toContain(v.token);
  });
});

describe('AI literacy course', () => {
  it('certifies after all five and adds to the portfolio once', async () => {
    await expect(k.call('POST', '/me/literacy-certificate', k.ava)).rejects.toThrow(/all five/);
    const wrong = await k.call<{ passed: boolean }>('POST', `/me/literacy/${LITERACY[0]!.id}`, k.ava, { answers: [9, 9] });
    expect(wrong.passed).toBe(false);
    for (const l of LITERACY) await k.call('POST', `/me/literacy/${l.id}`, k.ava, { answers: l.checks.map((c) => c.answer) });
    await k.call('POST', '/me/literacy-certificate', k.ava);
    await k.call('POST', '/me/literacy-certificate', k.ava);
    const me = await k.call<{ certifiedOn: string; inPortfolio: boolean }>('GET', '/me/literacy', k.ava);
    expect(me.inPortfolio && me.certifiedOn).toBeTruthy();
    const p = await k.call<object>('GET', '/me/portfolio', k.ava);
    expect(JSON.stringify(p).match(/AI literacy certificate/g)).toHaveLength(1);
  });
});

describe('group projects', () => {
  it('gives each group a private space and keeps an honest record', async () => {
    await k.call('POST', `/classes/${k.classId}/projects`, k.teacher, { title: 'Field guide', dueAt: '2027-01-10T20:00:00Z', size: 2 });
    const g = (await k.call<ProjectSummary[]>('GET', `/classes/${k.classId}/projects`, k.ava))[0]!.groups[0]!;
    expect(g.members).toHaveLength(2);
    let v = await k.call<ProjectGroupView>('POST', `/project-groups/${g.id}/tasks`, k.ava, { title: 'Take photos', ownerId: k.ids.liam });
    const task = v.tasks[0]!.id;
    for (const status of ['done', 'todo', 'done']) v = await k.call('PUT', `/project-tasks/${task}`, k.liam, { status });
    expect(v.members.map((m) => [m.name, m.done])).toEqual([['Ava Chen', 0], ['Liam Roy', 1]]);
    expect(v.tasks[0]).toMatchObject({ status: 'done', ownerId: k.ids.liam, doneBy: 'Liam Roy', doneById: k.ids.liam });
    expect(v.tasks[0]!.doneAt).toBeTruthy();
    v = await k.call('DELETE', `/project-tasks/${task}`, k.ava);
    expect(v.members.find((m) => m.name === 'Liam Roy')!.done).toBe(1);
    await k.call('POST', `/project-groups/${g.id}/files`, k.ava, { name: 'Notes', url: 'https://docs.google.com/x' });
    await expect(k.call('POST', `/project-groups/${g.id}/files`, k.ava, { name: 'Bad', url: 'javascript:alert(1)' })).rejects.toThrow(/link or a file/);
    v = await k.call('POST', `/project-groups/${g.id}/messages`, k.ava, { body: 'Hi team' });
    expect(v.messages[0]!.body).toBe('Hi team');
    const mia = await k.signup('/signup/student', { joinCode: k.joinCode, name: 'Mia Wong', email: 'mia@x.test', over13: true });
    await expect(k.call('GET', `/project-groups/${g.id}`, mia)).rejects.toThrow(/another group/);
    await expect(k.call('GET', `/project-groups/${g.id}`, k.parent)).rejects.toThrow();
    expect((await calendar(k.ava)).some((i) => i.title === 'Field guide due')).toBe(true);
    await k.call('GET', `/project-groups/${g.id}`, k.teacher);
  });
  it('credits whoever finished a task, counts overdue ones, and puts each person’s tasks with their homework', async () => {
    await k.call('POST', `/classes/${k.classId}/projects`, k.teacher, { title: 'Field guide', dueAt: '2027-01-10T20:00:00Z', size: 2 });
    const group = async () => (await k.call<ProjectSummary[]>('GET', `/classes/${k.classId}/projects`, k.ava))[0]!.groups[0]!;
    const { id } = await group();
    const add = async (title: string, ownerId: string, dueOn = '') => (await k.call<ProjectGroupView>('POST', `/project-groups/${id}/tasks`, k.ava, { title, ownerId, dueOn })).tasks.find((t) => t.title === title)!.id;
    const map = await add('Draw the map', k.ids.ava, '2026-12-19');
    await add('Title page', '', '2026-12-30');
    expect((await group()).overdue).toBe(1);
    const mine = async (t: string) => (await k.call<MyWork>('GET', '/me/work', t)).projects;
    expect(await mine(k.ava)).toMatchObject([{ groupId: id, title: 'Field guide', tasks: [{ title: 'Draw the map', status: 'todo', dueOn: '2026-12-19' }], open: 1 }]);
    expect((await mine(k.liam)).flatMap((p) => p.tasks)).toEqual([]);
    // Liam finishes Ava's task: the credit is his, and it is no longer overdue.
    const v = await k.call<ProjectGroupView>('PUT', `/project-tasks/${map}`, k.liam, { status: 'done' });
    expect(v.tasks.find((t) => t.id === map)).toMatchObject({ ownerId: k.ids.ava, doneBy: 'Liam Roy' });
    expect((await group()).overdue).toBe(0);
    expect((await k.call<ProjectGroupView>('PUT', `/project-tasks/${map}`, k.ava, { status: 'todo' })).tasks.find((t) => t.id === map)!.doneById).toBeNull();
  });
});

describe('office hours', () => {
  it('books one time per teacher, privately', async () => {
    await k.call('POST', '/office-hours', k.teacher, { date: '2026-12-22', from: '15:00', to: '15:30', minutes: 10, place: 'Room 204' });
    const list = await k.call<OfficeSlot[]>('GET', '/office-hours', k.ava);
    expect(list.map((s) => s.startsAt)).toEqual(['2026-12-22T20:00:00.000Z', '2026-12-22T20:10:00.000Z', '2026-12-22T20:20:00.000Z']);
    await k.call('POST', `/office-hours/${list[0]!.id}/book`, k.ava, { topic: 'My graph' });
    await expect(k.call('POST', `/office-hours/${list[1]!.id}/book`, k.ava, { topic: 'More' })).rejects.toThrow(/already have/);
    await expect(k.call('POST', `/office-hours/${list[0]!.id}/book`, k.liam, { topic: 'Mine' })).rejects.toThrow(/just took/);
    expect(await k.call<OfficeSlot[]>('GET', '/office-hours', k.liam)).toHaveLength(2);
    expect((await k.call<OfficeSlot[]>('GET', '/office-hours', k.teacher))[0]).toMatchObject({ studentName: 'Ava Chen', topic: 'My graph' });
    expect((await calendar(k.ava)).some((i) => i.title === 'Office hours: Mr. B')).toBe(true);
    await k.call('POST', `/office-hours/${list[0]!.id}/cancel`, k.ava);
    expect(await k.call<OfficeSlot[]>('GET', '/office-hours', k.liam)).toHaveLength(3);
  });
});

describe('clubs and teams', () => {
  it('joins, asks first, and puts meetings on members’ calendars', async () => {
    const make = async (body: object) => (await k.call<{ id: string }>('POST', '/clubs', k.teacher, body)).id;
    const robots = await make({ kind: 'club', name: 'Robotics' });
    const team = await make({ kind: 'team', name: 'Running', askFirst: true });
    await k.call('POST', `/clubs/${robots}/join`, k.ava);
    await k.call('POST', `/clubs/${robots}/events`, k.teacher, { title: 'Build night', date: '2027-01-06', time: '15:30', weeks: 3 });
    expect((await calendar(k.ava)).filter((i) => i.title === 'Robotics: Build night')).toHaveLength(3);
    expect((await calendar(k.liam)).filter((i) => i.title.startsWith('Robotics'))).toHaveLength(0);
    await k.call('POST', `/clubs/${robots}/posts`, k.teacher, { body: 'Motors are here' });
    expect((await k.call<ClubDetail>('GET', `/clubs/${robots}`, k.liam)).posts).toHaveLength(0);
    expect((await k.call<ClubDetail>('POST', `/clubs/${team}/join`, k.liam)).mine).toBe('asked');
    expect((await k.call<ClubDetail>('PUT', `/clubs/${team}/members/${k.ids.liam}`, k.teacher, { accept: true })).members).toBe(1);
    await expect(k.call('POST', `/clubs/${robots}/posts`, k.ava, { body: 'x' })).rejects.toThrow(/lead/);
  });
});
