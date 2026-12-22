import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClassroomServer } from '../../classroom/server/app';
import { readNumber } from '../../classroom/server/grading';

let srv: ReturnType<typeof createClassroomServer>;
let base = '';
let clock: Date;

async function call<T = unknown>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data as T;
}

beforeEach(async () => {
  clock = new Date('2026-12-21T09:00:00Z'); // a Monday
  srv = createClassroomServer({ dbPath: ':memory:', now: () => clock });
  await new Promise<void>((r) => (srv.server as http.Server).listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`;
});
afterEach(() => srv.close());

type Signed = { token: string; me: { id: string } };
async function setup() {
  const admin = await call<Signed>('POST', '/schools', null, { schoolName: 'Test High', name: 'Ms. T', email: 't@x.test', password: 'password1' });
  const { teacherCode } = await call<{ teacherCode: string }>('GET', '/school', admin.token);
  const { id: classId } = await call<{ id: string }>('POST', '/classes', admin.token, { name: 'Bio', subject: 'Science' });
  const { joinCode } = await call<{ joinCode: string }>('GET', `/classes/${classId}`, admin.token);
  const student = await call<Signed>('POST', '/signup/student', null, { joinCode, name: 'Ava', email: 'ava@x.test', password: 'password1', over13: true });
  const other = await call<Signed>('POST', '/signup/teacher', null, { teacherCode, name: 'Mr. B', email: 'b@x.test', password: 'password1' });
  return { admin, classId, student, other };
}
const login = (email: string, password: string) => call<Signed>('POST', '/login', null, { email, password });

describe('passwords', () => {
  it('lets people change their own, and signs out their other devices', async () => {
    const { student } = await setup();
    const phone = await login('ava@x.test', 'password1');
    await expect(call('PUT', '/me/password', student.token, { current: 'wrong-one', password: 'new-password' })).rejects.toThrow(/current password is wrong/);
    await expect(call('PUT', '/me/password', student.token, { current: 'password1', password: 'short' })).rejects.toThrow(/at least 8/);
    const { token } = await call<{ token: string }>('PUT', '/me/password', student.token, { current: 'password1', password: 'new-password' });
    await call('GET', '/me', token);
    await expect(call('GET', '/me', phone.token)).rejects.toThrow();
    await expect(login('ava@x.test', 'password1')).rejects.toThrow();
    await login('ava@x.test', 'new-password');
  });

  it('lets a parent change theirs too', async () => {
    const { student } = await setup();
    const { code } = await call<{ code: string }>('POST', '/me/parent-code', student.token);
    const parent = await call<Signed>('POST', '/signup/parent', null, { code, name: 'Dana', email: 'dana@x.test', password: 'password1' });
    await call('PUT', '/me/password', parent.token, { current: 'password1', password: 'new-password' });
    await login('dana@x.test', 'new-password');
  });

  it('lets staff reset one for the people they look after, and no one else', async () => {
    const { admin, student, other } = await setup();
    const reset = (token: string, id: string) => call<{ password: string; email: string }>('POST', `/users/${id}/reset-password`, token);
    await expect(reset(other.token, student.me.id)).rejects.toThrow(/students in your classes/);
    await expect(reset(other.token, admin.me.id)).rejects.toThrow(/students in your classes/);
    await expect(reset(student.token, student.me.id)).rejects.toThrow();
    await expect(reset(admin.token, admin.me.id)).rejects.toThrow(/My account/);
    const made = await reset(admin.token, student.me.id);
    await expect(call('GET', '/me', student.token)).rejects.toThrow();
    await login(made.email, made.password);
    await login('b@x.test', (await reset(admin.token, other.me.id)).password);
    // Another school's admin can't reach anyone here.
    const far = await call<Signed>('POST', '/schools', null, { schoolName: 'Far High', name: 'Ms. F', email: 'f@x.test', password: 'password1' });
    await expect(reset(far.token, student.me.id)).rejects.toThrow(/not found/);
  });
});

describe('number answers', () => {
  it('reads numbers the way people write them', () => {
    const cases: [string, number][] = [['7', 7], [' 7 cm', 7], ['x = 7', 7], ['x=-7', -7], ['−7', -7], ['$1,200.50', 1200.5], ['3/4', 0.75], ['50%', 50], ['.5', 0.5], ['1e3', 1000], ['12 m²', 12], ['1.5 kg.', 1.5]];
    for (const [text, n] of cases) expect(readNumber(text), text).toBeCloseTo(n);
    for (const text of ['', 'seven', '3 or 4', '7 and 8', '1/0', '2x + 1']) expect(readNumber(text), text).toBeNaN();
  });

  it('marks them right, and won’t save a question with a blank number answer', async () => {
    const { admin, student, classId } = await setup();
    const q = { id: 'q1', type: 'numeric', prompt: 'How long is it?', answer: '7', points: 2 };
    await expect(call('POST', `/classes/${classId}/assignments`, admin.token, { title: 'HW', questions: [{ ...q, answer: '' }] })).rejects.toThrow(/Question 1: the answer must be a number/);
    const { id } = await call<{ id: string }>('POST', `/classes/${classId}/assignments`, admin.token, { title: 'HW', aiMode: 'off', questions: [q], publish: true });
    await call('POST', `/assignments/${id}/start`, student.token);
    await call('POST', `/assignments/${id}/submit`, student.token, { answers: { q1: '7 cm' } });
    const { grade } = await call<{ grade: { workScore: number } }>('GET', `/assignments/${id}`, student.token);
    expect(grade.workScore).toBe(2);
  });
});

describe('weekly posts', () => {
  it('go out at the time on the teacher’s own clock', async () => {
    const { admin, student, classId } = await setup();
    await call('POST', '/me/timezone', admin.token, { timezone: 'America/Toronto' });
    const { id: templateId } = await call<{ id: string }>('POST', `/classes/${classId}/assignments`, admin.token, { title: 'Reading check', kind: 'practice', template: true });
    await call('POST', `/classes/${classId}/rules`, admin.token, { kind: 'weekly', templateId, weekday: 1, time: '20:00', dueDays: 4 });
    const posted = async () => (await call<unknown[]>('GET', `/classes/${classId}/assignments`, student.token)).length;
    clock = new Date('2026-12-21T20:30:00Z'); // 3:30 p.m. in Toronto
    srv.tickRules();
    expect(await posted()).toBe(0);
    clock = new Date('2026-12-22T01:30:00Z'); // 8:30 p.m. on Monday in Toronto, already Tuesday in UTC
    srv.tickRules();
    srv.tickRules();
    expect(await posted()).toBe(1);
  });
});

describe('error messages', () => {
  it('name the field the way the page does', async () => {
    const { admin, classId } = await setup();
    await expect(call('POST', `/classes/${classId}/assignments`, admin.token, { title: 'HW', aiMaxMessages: 0 })).rejects.toThrow('Messages per student must be between 1 and 500.');
    await expect(call('POST', '/classes', admin.token, { name: '' })).rejects.toThrow('The name is missing.');
  });
});
