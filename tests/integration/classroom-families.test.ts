import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbsenceReport, CalendarItem, FamilyLink, LunchBus, NewsItem, ParentAlert, SchoolEvent } from '../../classroom/shared';
import { startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => {
  k = await startKit();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await k.close();
});
const at = (iso: string) => {
  k.clock = new Date(iso);
  k.srv.tickSchedule();
  k.srv.tickModules();
};
const guardian = async (token: string, name: string, email: string) => {
  const { code } = await k.call<{ code: string }>('POST', '/me/parent-code', token);
  const t = await k.signup('/signup/parent', { code, name, email });
  await k.call('POST', '/me/timezone', t, { timezone: 'America/Toronto' });
  return t;
};
const allow = async (name: string, access: string, note = '') => {
  const fam = (await k.call<FamilyLink[]>('GET', '/school/families', k.admin)).flatMap((s) => s.guardians.map((g) => ({ s, g }))).find((x) => x.g.name === name)!;
  await k.call('PUT', `/school/families/${fam.s.studentId}/${fam.g.id}`, k.admin, { access, note });
};

describe('no duplicates', () => {
  it('sends the same note once, and reading it anywhere reads it everywhere', async () => {
    const { id: math } = await k.call<{ id: string }>('POST', '/classes', k.teacher, { name: 'Math 10' });
    const { joinCode } = await k.call<{ joinCode: string }>('GET', `/classes/${math}`, k.teacher);
    await k.call('POST', '/classes/join', k.ava, { joinCode });
    for (const classIds of [[k.classId], [math]]) await k.call('POST', '/announcements', k.teacher, { title: 'Bring a calculator', body: 'Tuesday', audience: 'all', classIds });
    expect((await k.notes(k.parent)).filter((n) => n.title === 'Bring a calculator')).toHaveLength(1);
    const news = await k.call<{ items: NewsItem[] }>('GET', '/parent/news', k.parent);
    expect(news.items).toHaveLength(1);
    await k.call('POST', '/messages', k.teacher, { to: [k.ids.parent], subject: 'Hello', body: 'Hi' });
    const unread = async () => (await k.call<{ items: { kind: string; read: boolean }[] }>('GET', '/notifications', k.parent)).items.filter((n) => !n.read && n.kind === 'message').length;
    expect(await unread()).toBe(1);
    const [t] = await k.call<{ id: string }[]>('GET', '/messages', k.parent);
    await k.call('GET', `/messages/${t!.id}`, k.parent);
    expect(await unread()).toBe(0);
  });
});

describe('only my child’s news', () => {
  it('says whose news it is and can skip whole-school notes', async () => {
    const post = (body: object) => k.call('POST', '/announcements', k.admin, { audience: 'all', ...body });
    await post({ title: 'Bio trip', classIds: [k.classId] });
    await post({ title: 'Gym closed' });
    const { id: other } = await k.call<{ id: string }>('POST', '/classes', k.admin, { name: 'Art 9' });
    await post({ title: 'Art show', classIds: [other] });
    const news = () => k.call<{ items: NewsItem[] }>('GET', '/parent/news', k.parent);
    expect((await news()).items.map((i) => [i.title, i.children.length]).sort()).toEqual([['Bio trip', 1], ['Gym closed', 0]]);
    await k.call('PUT', '/parent/news', k.parent, { ownOnly: true });
    expect((await news()).items.map((i) => i.title)).toEqual(['Bio trip']);
    await post({ title: 'Bake sale' });
    await post({ title: 'Snow day', pinned: true });
    const titles = (await k.notes(k.parent)).map((n) => n.title);
    expect(titles).toContain('Snow day');
    expect(titles).not.toContain('Bake sale');
  });
});

describe('alerts I set', () => {
  it('tells once per problem, and again after it recovers', async () => {
    const add = (kind: string, value: number) => k.call<{ alerts: ParentAlert[]; already: number }>('POST', '/parent/alerts', k.parent, { studentId: k.ids.ava, kind, value });
    expect((await add('late', 2)).already).toBe(0);
    await add('average', 70);
    const a1 = await k.assign();
    await k.handIn(k.ava, a1, { q1: 'Mitochondria', q2: '6' });
    await k.assign({ title: 'Essay', dueAt: '2026-12-22T20:00:00Z' });
    const alerts = async () => (await k.notes(k.parent)).filter((n) => n.kind === 'alert').map((n) => n.title);
    at('2026-12-23T21:00:00Z');
    expect((await alerts()).filter((t) => /average/.test(t))).toHaveLength(1);
    expect((await alerts()).filter((t) => /Essay/.test(t))).toHaveLength(0);
    at('2026-12-24T21:00:00Z');
    at('2026-12-25T21:00:00Z');
    expect((await alerts()).filter((t) => /Essay is 2 days late/.test(t))).toHaveLength(1);
    expect((await alerts()).filter((t) => /average/.test(t))).toHaveLength(1);
    await expect(k.call('POST', '/parent/alerts', k.parent, { studentId: k.ids.liam, kind: 'late', value: 2 })).rejects.toThrow(/not linked/);
  });
});

describe('report an absence', () => {
  it('reaches teachers and the office, and the parent isn’t told back', async () => {
    const r = await k.call<AbsenceReport>('POST', '/parent/absences', k.parent, { studentId: k.ids.ava, reason: 'sick', note: 'Fever since last night', fromOn: '2026-12-21', backOn: '2026-12-23' });
    expect(r.note).toMatch(/Fever/);
    const t = (await k.notes(k.teacher)).find((n) => n.kind === 'absence')!;
    expect(t.title).toMatch(/Ava Chen will be away today/);
    expect(t.body).not.toMatch(/Fever/);
    expect((await k.notes(k.admin)).find((n) => n.kind === 'absence')!.body).toMatch(/Fever/);
    const sheet = await k.call<{ students: { name: string; reported: string | null }[] }>('GET', `/classes/${k.classId}/attendance?date=2026-12-22`, k.teacher);
    expect(sheet.students.map((s) => [s.name, s.reported])).toEqual([['Ava Chen', 'Sick'], ['Liam Roy', null]]);
    await k.call('PUT', `/classes/${k.classId}/attendance`, k.teacher, { date: '2026-12-21', marks: { [k.ids.ava]: { status: 'absent' } } });
    expect((await k.notes(k.parent)).filter((n) => n.kind === 'absence')).toHaveLength(0);
    expect(await k.call<AbsenceReport[]>('GET', '/school/absences', k.admin)).toHaveLength(1);
    await expect(k.call('POST', '/parent/absences', k.parent, { studentId: k.ids.ava, reason: 'sick', fromOn: '2026-12-22', backOn: '2026-12-24' })).rejects.toThrow(/already reported/);
    await k.call('DELETE', `/parent/absences/${r.id}`, k.parent);
    expect(await k.call<AbsenceReport[]>('GET', '/school/absences', k.admin)).toHaveLength(0);
  });
});

describe('two households', () => {
  it('shows each guardian what the school allows, and nothing about the other', async () => {
    const dad = await guardian(k.ava, 'Lee Chen', 'lee@x.test');
    await k.call('POST', '/forms', k.teacher, { title: 'Trip', classIds: [k.classId] });
    const [f] = await k.call<{ formId: string }[]>('GET', '/parent/forms', k.parent);
    await k.call('POST', `/forms/${f!.formId}/respond`, k.parent, { studentId: k.ids.ava, answer: 'yes', signedName: 'Pat Chen' });
    expect(JSON.stringify(await k.call('GET', '/parent/forms', dad))).not.toMatch(/Pat/);
    await allow('Lee Chen', 'view');
    await k.call('GET', '/parent/children', dad);
    await expect(k.call('POST', '/parent/absences', dad, { studentId: k.ids.ava, reason: 'sick' })).rejects.toThrow(/view only/);
    await expect(k.call('POST', `/forms/${f!.formId}/respond`, dad, { studentId: k.ids.ava, answer: 'no', signedName: 'Lee Chen' })).rejects.toThrow(/view only/);
    await allow('Lee Chen', 'none', 'Court order');
    expect(await k.call<unknown[]>('GET', '/parent/children', dad)).toEqual([]);
    const before = (await k.notes(dad)).length;
    await k.call('POST', '/announcements', k.teacher, { title: 'New', audience: 'parents', classIds: [k.classId] });
    expect(await k.notes(dad)).toHaveLength(before);
    expect((await k.call<{ id: string }[]>('GET', '/messages/contacts', k.teacher)).length).toBe(4);
    expect(await k.call<CalendarItem[]>('GET', '/calendar', dad)).toEqual([]);
    // A fresh code from the student doesn't get around the office.
    const { code } = await k.call<{ code: string }>('POST', '/me/parent-code', k.ava);
    expect(await k.call('POST', '/parent/link', dad, { code })).toMatchObject({ waiting: true });
    expect(await k.call<unknown[]>('GET', '/parent/children', dad)).toEqual([]);
  });
  it('holds new guardians for the office when the student is locked', async () => {
    await k.call('PUT', `/school/families/${k.ids.liam}`, k.admin, { lock: true });
    const p = await guardian(k.liam, 'Sky Roy', 'sky@x.test');
    expect(await k.call<unknown[]>('GET', '/parent/children', p)).toEqual([]);
    expect((await k.notes(k.admin)).some((n) => /Sky Roy asked to follow Liam/.test(n.title))).toBe(true);
    await allow('Sky Roy', 'full');
    expect(await k.call<unknown[]>('GET', '/parent/children', p)).toHaveLength(1);
  });
});

describe('events and volunteers', () => {
  it('invites the right families, keeps capacity and fills jobs', async () => {
    const other = await guardian(k.liam, 'Sky Roy', 'sky@x.test');
    const e = await k.call<SchoolEvent>('POST', '/events-list', k.teacher, { title: 'Science night', startsAt: '2027-01-14T23:00:00Z', place: 'Gym', classIds: [k.classId], capacity: 3, jobs: [{ title: 'Set up', needed: 1 }] });
    expect((await k.notes(k.parent)).some((n) => n.title === 'You’re invited: Science night')).toBe(true);
    await k.call('PUT', `/parent/events/${e.id}`, k.parent, { people: 2 });
    await expect(k.call('PUT', `/parent/events/${e.id}`, other, { people: 2 })).rejects.toThrow(/Only 1/);
    const job = e.jobs[0]!.id;
    await k.call('PUT', `/parent/events/${e.id}/jobs/${job}`, k.parent, { help: true });
    await expect(k.call('PUT', `/parent/events/${e.id}/jobs/${job}`, other, { help: true })).rejects.toThrow(/filled up/);
    const [seen] = await k.call<SchoolEvent[]>('GET', '/parent/events', other);
    expect(JSON.stringify(seen)).not.toMatch(/Pat/);
    expect((await k.call<SchoolEvent[]>('GET', '/events-list', k.teacher))[0]!.jobs[0]!.names).toEqual(['Pat Chen']);
    at('2027-01-14T01:00:00Z');
    expect((await k.notes(k.parent)).filter((n) => /Coming up: Science night/.test(n.title))).toHaveLength(1);
    expect((await k.notes(other)).filter((n) => /Coming up/.test(n.title))).toHaveLength(0);
  });
});

describe('family calendar', () => {
  it('puts every child on one calendar with a phone link', async () => {
    const { code } = await k.call<{ code: string }>('POST', '/me/parent-code', k.liam);
    await k.call('POST', '/parent/link', k.parent, { code });
    const aid = await k.assign();
    await k.call('PUT', `/assignments/${aid}/steps`, k.ava, { steps: [{ title: 'Private step', dueOn: '2026-12-21' }] });
    const cal = await k.call<CalendarItem[]>('GET', '/calendar', k.parent);
    expect(cal.map((i) => [i.title, i.className]).sort()).toEqual([['Leaf lab', 'Ava, Biology 10'], ['Leaf lab', 'Liam, Biology 10']]);
    expect((await k.call<{ path: string }>('POST', '/calendar/feed', k.parent, {})).path).toMatch(/ics/);
    await expect(k.call('GET', '/classes', k.parent)).rejects.toThrow();
  });
});

describe('lunch and buses', () => {
  it('tracks the balance, warns once when low, and tops up only when paid', async () => {
    const mine = async () => (await k.call<LunchBus[]>('GET', '/parent/lunch-bus', k.parent))[0]!;
    const pay = await k.call<{ id: string; url: string }>('POST', `/parent/lunch-bus/${k.ids.ava}/topup`, k.parent, { dollars: 10 });
    expect((await mine()).balance).toBe(0);
    for (let i = 0; i < 2; i++) await k.call('POST', `/parent/lunch-bus/topups/${pay.id}/demo-confirm`, k.parent);
    expect((await mine()).balance).toBe(1000);
    const out = await k.call<{ added: number; missed: string[] }>('POST', '/school/lunch', k.admin, { lines: 'Ava Chen, 5.50\nliam@x.test, $4\nNobody, 3' });
    expect(out).toEqual({ added: 2, missed: ['Nobody, 3'] });
    expect((await mine()).balance).toBe(450);
    await k.call('POST', '/school/lunch', k.admin, { lines: 'Ava Chen, 1' });
    expect((await k.notes(k.parent)).filter((n) => n.kind === 'lunch')).toHaveLength(1);
  });
  it('waits for the payment provider when the school uses one', async () => {
    await k.call('PUT', '/school/payments', k.admin, { provider: 'stripe', key: 'sk_test' });
    const real = fetch;
    let paid = false;
    vi.stubGlobal('fetch', (u: string, o?: RequestInit) =>
      String(u).startsWith('https://api.stripe.com') ? Promise.resolve(new Response(JSON.stringify(o?.method === 'POST' ? { id: 'cs_1', url: 'https://checkout.example/1' } : { payment_status: paid ? 'paid' : 'unpaid' }))) : real(u, o),
    );
    const p = await k.call<{ id: string; url: string }>('POST', `/parent/lunch-bus/${k.ids.ava}/topup`, k.parent, { dollars: 20 });
    expect(p.url).toBe('https://checkout.example/1');
    await expect(k.call('POST', `/parent/lunch-bus/topups/${p.id}/demo-confirm`, k.parent)).rejects.toThrow(/provider/);
    expect(await k.call('GET', `/parent/lunch-bus/topups/${p.id}`, k.parent)).toMatchObject({ paid: false });
    paid = true;
    expect(await k.call('GET', `/parent/lunch-bus/topups/${p.id}`, k.parent)).toMatchObject({ paid: true });
  });
  it('tells riders and their parents about a late bus, even in quiet hours', async () => {
    const { id } = await k.call<{ id: string }>('POST', '/school/buses', k.admin, { name: 'Bus 14' });
    await k.call('PUT', `/school/bus-riders/${k.ids.ava}`, k.admin, { busId: id, stop: 'Keele' });
    await k.call('PUT', '/me/reminders', k.parent, { how: { class: 'off', work: 'off' }, quiet: { on: true, from: '00:00', to: '23:59' } });
    expect(await k.call('POST', `/school/buses/${id}/notice`, k.admin, { status: 'late', minutes: 20, note: 'Snow' })).toEqual({ told: 2 });
    const n = (await k.notes(k.parent)).find((x) => x.kind === 'bus') as unknown as { title: string; silent: boolean };
    expect(n).toMatchObject({ title: 'Bus 14 is about 20 minutes late', silent: false });
    expect((await k.call<LunchBus[]>('GET', '/parent/lunch-bus', k.parent))[0]!.bus).toMatchObject({ status: 'late', minutes: 20 });
    expect((await k.notes(k.liam)).some((x) => x.kind === 'bus')).toBe(false);
  });
});
