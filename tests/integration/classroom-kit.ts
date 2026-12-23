import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createClassroomServer } from '../../classroom/server/app';
import type { Question } from '../../classroom/shared';

export const QUESTIONS: Question[] = [
  { id: 'q1', type: 'mc', prompt: 'Where does photosynthesis happen?', choices: ['Mitochondria', 'Chloroplast'], answer: 'Chloroplast', points: 2, skills: ['B2.1'] },
  { id: 'q2', type: 'numeric', prompt: 'How many O2 molecules from 6 CO2?', answer: '6', points: 2, skills: ['B2.1'] },
];
export const RIGHT = { q1: 'Chloroplast', q2: '6' };

/** A running classroom server with a movable clock, one school, one class, two students and a parent of the first. */
export async function startKit(at = '2026-12-21T14:00:00Z', staticDir?: string) {
  const kit = { clock: new Date(at) };
  const srv = createClassroomServer({ dbPath: ':memory:', staticDir, now: () => kit.clock, sso: { demo: true }, log: (l) => l.startsWith('error') && console.error(l) });
  await new Promise<void>((r) => (srv.server as http.Server).listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`;
  const call = async <T = Record<string, unknown>>(method: string, path: string, token: string | null, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw Object.assign(new Error(data.error ?? res.statusText), { status: res.status });
    return data as T;
  };
  const pw = 'password1';
  const signup = async (path: string, body: Record<string, unknown>) => (await call<{ token: string }>('POST', path, null, { password: pw, ...body })).token;
  const admin = await signup('/schools', { schoolName: 'Test High', name: 'Ms. T', email: 't@x.test' });
  const { teacherCode } = await call<{ teacherCode: string }>('GET', '/school', admin);
  const teacher = await signup('/signup/teacher', { teacherCode, name: 'Mr. B', email: 'b@x.test' });
  const { id: classId } = await call<{ id: string }>('POST', '/classes', teacher, { name: 'Biology 10', subject: 'Science' });
  const { joinCode } = await call<{ joinCode: string }>('GET', `/classes/${classId}`, teacher);
  const ava = await signup('/signup/student', { joinCode, name: 'Ava Chen', email: 'ava@x.test', over13: true });
  const liam = await signup('/signup/student', { joinCode, name: 'Liam Roy', email: 'liam@x.test', over13: true });
  const { code } = await call<{ code: string }>('POST', '/me/parent-code', ava);
  const parent = await signup('/signup/parent', { code, name: 'Pat Chen', email: 'pat@x.test' });
  for (const t of [admin, teacher, ava, liam, parent]) await call('POST', '/me/timezone', t, { timezone: 'America/Toronto' });
  const idOf = async (t: string) => (await call<{ id: string }>('GET', '/me', t)).id;
  const ids = { admin: await idOf(admin), teacher: await idOf(teacher), ava: await idOf(ava), liam: await idOf(liam), parent: await idOf(parent) };
  const assign = async (body: Record<string, unknown> = {}) =>
    (await call<{ id: string }>('POST', `/classes/${classId}/assignments`, teacher, { title: 'Leaf lab', kind: 'homework', questions: QUESTIONS, aiMode: 'hints', aiWeight: 0, dueAt: '2026-12-22T04:59:00Z', publish: true, ...body })).id;
  const handIn = async (token: string, aid: string, answers: Record<string, string> = RIGHT) => {
    await call('POST', `/assignments/${aid}/start`, token);
    await call('POST', `/assignments/${aid}/submit`, token, { answers });
  };
  const notes = async (token: string) => (await call<{ items: { kind: string; title: string; body: string }[] }>('GET', '/notifications', token)).items;
  return Object.assign(kit, { srv, base, call, signup, admin, teacher, ava, liam, parent, ids, classId, joinCode, teacherCode, assign, handIn, notes, close: () => srv.close() });
}
export type Kit = Awaited<ReturnType<typeof startKit>>;
