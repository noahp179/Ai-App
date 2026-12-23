import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClassroomServer } from '../../classroom/server/app';
import { secretBox } from '../../classroom/server/secrets';
import type { ClassHomework, MyWork, SchoolPerson } from '../../classroom/shared';
import { startKit, type Kit } from './classroom-kit';

let kit: Kit;
beforeEach(async () => {
  kit = await startKit();
});
afterEach(() => kit.close());

const status = (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status);
const people = (token: string, query = '') => kit.call<{ total: number; people: SchoolPerson[] }>('GET', `/school/people?${query}`, token);
const newTeacher = () => kit.signup('/signup/teacher', { teacherCode: kit.teacherCode, name: 'Mx. Other', email: 'other@x.test' });

describe('teachers see their own students, administrators see the school', () => {
  it('keeps every student page closed to a teacher who does not teach them', async () => {
    const other = await newTeacher();
    const { id: mine } = await kit.call<{ id: string }>('POST', '/classes', other, { name: 'Art 9' });
    const work = await kit.assign();
    await kit.handIn(kit.ava, work);
    const pages = [
      `/classes/${kit.classId}/gradebook`,
      `/classes/${kit.classId}/live`,
      `/classes/${kit.classId}/students/${kit.ids.ava}`,
      `/classes/${kit.classId}/students/${kit.ids.ava}/attendance`,
      `/classes/${kit.classId}/students/${kit.ids.ava}/progress`,
      `/assignments/${work}/students/${kit.ids.ava}/work`,
      `/students/${kit.ids.ava}/portfolio`,
      `/students/${kit.ids.ava}/accommodations`,
    ];
    for (const p of pages) {
      expect(await status(kit.call('GET', p, other)), p).toBeGreaterThanOrEqual(403);
      // Their own teacher and the office can open the very same page.
      for (const t of [kit.teacher, kit.admin]) expect(await status(kit.call('GET', p, t)), p).toBe(200);
    }
    for (const p of [`/classes/${mine}/students/${kit.ids.ava}`, `/users/${kit.ids.ava}/export`, '/school/people', '/school/overview']) expect(await status(kit.call('GET', p, other)), p).toBeGreaterThanOrEqual(403);
    expect(JSON.stringify(await kit.call('GET', '/dashboard', other))).not.toContain('Ava Chen');
    expect(JSON.stringify(await kit.call('GET', '/messages/contacts', other).catch(() => ''))).not.toContain('Ava Chen');
  });
  it('lets an administrator find anyone, and nobody else', async () => {
    expect((await people(kit.admin)).people.map((p) => p.name)).toEqual(['Ava Chen', 'Liam Roy']);
    const found = await people(kit.admin, 'q=ava');
    expect(found.people[0]).toMatchObject({ name: 'Ava Chen', links: [{ text: 'Biology 10', href: `class/${kit.classId}/student/${kit.ids.ava}` }] });
    expect((await people(kit.admin, 'q=%25')).total).toBe(0);
    expect((await people(kit.admin, 'kind=parents')).people[0]!.links[0]!.text).toBe('Ava Chen');
    expect((await people(kit.admin, 'kind=staff')).people.map((p) => p.name)).toEqual(['Mr. B', 'Ms. T']);
    for (const t of [kit.teacher, kit.ava, kit.parent]) expect(await status(people(t))).toBe(403);
  });
  it('never crosses into another school', async () => {
    const elsewhere = await kit.signup('/schools', { schoolName: 'Other High', name: 'Dr. Z', email: 'z@y.test' });
    expect((await people(elsewhere)).total).toBe(0);
    expect(await status(kit.call('GET', `/users/${kit.ids.ava}/export`, elsewhere))).toBe(404);
    expect(await status(kit.call('DELETE', `/users/${kit.ids.ava}`, elsewhere))).toBe(404);
    expect(await status(kit.call('POST', `/users/${kit.ids.teacher}/remove`, elsewhere))).toBe(404);
  });
});

describe('account tools', () => {
  it('removes a teacher, hands on their classes and keeps the marks', async () => {
    const work = await kit.assign();
    await kit.handIn(kit.ava, work);
    await expect(kit.call('POST', `/users/${kit.ids.teacher}/remove`, kit.admin)).rejects.toThrow(/Biology 10/);
    await kit.call('POST', `/users/${kit.ids.teacher}/remove`, kit.admin, { classesTo: kit.ids.admin });
    expect(await status(kit.call('GET', '/me', kit.teacher))).toBe(401);
    expect(await status(kit.call('POST', '/login', null, { email: 'b@x.test', password: 'password1' }))).toBe(401);
    expect(await status(kit.call('GET', `/assignments/${work}/students/${kit.ids.ava}/work`, kit.admin))).toBe(200);
    expect((await kit.call<{ teacherName: string }>('GET', `/classes/${kit.classId}`, kit.ava)).teacherName).toBe('Ms. T');
    expect((await people(kit.admin, 'kind=staff')).people.find((p) => p.name === 'Mr. B')).toMatchObject({ removed: true });
    // A new password from the office opens the account again.
    const { password } = await kit.call<{ password: string }>('POST', `/users/${kit.ids.teacher}/reset-password`, kit.admin);
    expect(await status(kit.call('POST', '/login', null, { email: 'b@x.test', password }))).toBe(200);
  });
  it('will not let an administrator remove themselves, or a teacher remove anyone', async () => {
    expect(await status(kit.call('POST', `/users/${kit.ids.admin}/remove`, kit.admin))).toBe(400);
    expect(await status(kit.call('POST', `/users/${kit.ids.admin}/remove`, kit.teacher))).toBe(403);
    expect(await status(kit.call('DELETE', `/users/${kit.ids.ava}`, kit.teacher))).toBe(403);
    expect(await status(kit.call('DELETE', `/users/${kit.ids.teacher}`, kit.admin))).toBe(400);
  });
  it('gives a student’s record without passwords, then erases every trace of them', async () => {
    const work = await kit.assign();
    await kit.handIn(kit.ava, work);
    const out = JSON.stringify(await kit.call('GET', `/users/${kit.ids.ava}/export`, kit.admin));
    for (const has of ['ava@x.test', 'Leaf lab', 'Chloroplast', 'Biology 10']) expect(out).toContain(has);
    const db = kit.srv.db;
    const hash = db.get<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [kit.ids.ava])!.password_hash;
    expect(out).not.toContain(hash);
    expect(out).not.toContain('liam@x.test');
    await kit.call('DELETE', `/users/${kit.ids.ava}`, kit.admin);
    expect(await status(kit.call('GET', '/me', kit.ava))).toBe(401);
    const left: string[] = [];
    for (const { name } of db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'"))
      for (const row of db.all(`SELECT * FROM "${name}"`)) if (/Ava Chen|ava@x\.test/.test(JSON.stringify(row)) || JSON.stringify(row).includes(kit.ids.ava)) left.push(name);
    expect(left).toEqual([]);
    expect((await people(kit.admin)).people.map((p) => p.name)).toEqual(['Liam Roy']);
    expect(await status(kit.call('GET', '/parent/children', kit.parent))).toBe(200);
  });
});

describe('a student’s homework and grades', () => {
  it('lists only what a teacher assigned, soonest first, and moves it on once it is done', async () => {
    const at = (h: number) => new Date(kit.clock.getTime() + h * 36e5).toISOString();
    const late = await kit.assign({ title: 'Late one', dueAt: at(-20) });
    const soon = await kit.assign({ title: 'Due tomorrow', dueAt: at(26) });
    await kit.assign({ title: 'Friday test', kind: 'test', dueAt: at(96) });
    await kit.assign({ title: 'Draft', publish: false });
    const work = () => kit.call<MyWork>('GET', '/me/work', kit.ava);
    expect((await work()).items.map((i) => [i.title, i.state])).toEqual([
      ['Late one', 'missing'],
      ['Due tomorrow', 'todo'],
      ['Friday test', 'todo'],
    ]);
    // Late work counts as 0, the same as in the teacher's gradebook.
    expect((await work()).classes[0]).toMatchObject({ name: 'Biology 10', average: 0 });
    await kit.handIn(kit.ava, soon);
    expect((await work()).items.find((i) => i.id === soon)).toMatchObject({ state: 'graded', percent: 100 });
    await kit.handIn(kit.ava, late);
    expect((await work()).classes[0]!.average).toBeGreaterThan(50);
    for (const t of [kit.teacher, kit.parent]) expect(await status(kit.call('GET', '/me/work', t))).toBe(403);
  });
});

describe('homework for each role', () => {
  const at = (h: number) => new Date(kit.clock.getTime() + h * 36e5).toISOString();
  it('tells work not begun from work in progress', async () => {
    const id = await kit.assign({ dueAt: at(26) });
    const started = async () => (await kit.call<MyWork>('GET', '/me/work', kit.ava)).items.find((i) => i.id === id)!.started;
    expect(await started()).toBe(false);
    await kit.call('POST', `/assignments/${id}/start`, kit.ava);
    await kit.call('PUT', `/assignments/${id}/draft`, kit.ava, { answers: { q1: 'Chloroplast' } });
    expect(await started()).toBe(true);
  });
  it('shows a parent their own child’s list, the same as the child sees, and nobody else’s', async () => {
    await kit.assign({ title: 'Due tomorrow', dueAt: at(26) });
    const own = await kit.call<MyWork>('GET', `/parent/work/${kit.ids.ava}`, kit.parent);
    expect(own).toEqual(await kit.call<MyWork>('GET', '/me/work', kit.ava));
    expect(own.items.map((i) => i.title)).toEqual(['Due tomorrow']);
    expect(await status(kit.call('GET', `/parent/work/${kit.ids.liam}`, kit.parent))).toBeGreaterThanOrEqual(403);
    for (const t of [kit.ava, kit.liam, kit.teacher]) expect(await status(kit.call('GET', `/parent/work/${kit.ids.ava}`, t))).toBeGreaterThanOrEqual(403);
  });
  it('counts what came in and what needs grading, for a teacher’s own classes only', async () => {
    const essay = await kit.assign({ title: 'Essay', dueAt: at(26), questions: [{ id: 'q1', type: 'long', prompt: 'Explain.', points: 5 }] });
    await kit.assign({ title: 'Quick check', dueAt: at(50) });
    await kit.handIn(kit.liam, essay, { q1: 'Light becomes sugar.' });
    const page = await kit.call<ClassHomework[]>('GET', '/homework', kit.teacher);
    expect(page.map((k) => k.name)).toEqual(['Biology 10']);
    expect(page[0]!.items.find((i) => i.title === 'Essay')).toMatchObject({ given: 2, submitted: 1, toGrade: 1, gradeFirst: kit.ids.liam });
    expect(page[0]!.items.find((i) => i.title === 'Quick check')).toMatchObject({ given: 2, submitted: 0, toGrade: 0, gradeFirst: null });
    const other = await newTeacher();
    expect(await kit.call('GET', '/homework', other)).toEqual([]);
    for (const t of [kit.ava, kit.parent]) expect(await status(kit.call('GET', '/homework', t))).toBe(403);
  });
});

describe('school keys and new schools', () => {
  it('never stores a school’s AI key where a copied database would show it', async () => {
    await kit.call('PUT', '/school', kit.admin, { name: 'Test High', ai: { provider: 'openai', model: 'gpt-x', key: 'sk-very-secret' } });
    const saved = kit.srv.db.get<{ ai_key: string }>("SELECT ai_key FROM schools WHERE ai_key != ''")!.ai_key;
    expect(saved).not.toContain('sk-very-secret');
    expect((await kit.call<{ ai: { hasKey: boolean } }>('GET', '/school', kit.admin)).ai.hasKey).toBe(true);
  });
  it('locks and unlocks a key with a file only the server can read', () => {
    const at = path.join(mkdtempSync(path.join(os.tmpdir(), 'teachaid-key-')), 'x.db');
    const box = secretBox(at, '');
    expect(existsSync(`${at}.key`)).toBe(false);
    const locked = box.seal('sk-1');
    expect(statSync(`${at}.key`).mode & 0o777).toBe(0o600);
    expect(readFileSync(`${at}.key`, 'utf8')).not.toContain('sk-1');
    expect(secretBox(at, '').open(locked)).toBe('sk-1');
    expect(secretBox(at, 'another secret').open(locked)).toBe('');
    expect(box.open('sk-from-before')).toBe('sk-from-before');
  });
  it('asks for an invite code to create a school when the site has one', async () => {
    const srv = createClassroomServer({ dbPath: ':memory:', schoolCode: 'MAPLE-7' });
    await new Promise<void>((r) => (srv.server as http.Server).listen(0, '127.0.0.1', r));
    const make = (inviteCode?: string) =>
      fetch(`http://127.0.0.1:${(srv.server.address() as AddressInfo).port}/api/schools`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ schoolName: 'New High', name: 'A B', email: 'a@b.test', password: 'password1', inviteCode }) }).then((r) => r.status);
    expect(await make()).toBeGreaterThanOrEqual(400);
    expect(await make('WRONG')).toBe(403);
    expect(await make('maple-7')).toBe(200);
    await srv.close();
  });
});
