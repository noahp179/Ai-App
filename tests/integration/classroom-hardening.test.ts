import type http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClassroomServer } from '../../classroom/server/app';
import { checkReply, classifyStudentMessage, questionsInPlay } from '../../classroom/server/ai';
import { atRisk, unsafeReply } from '../../classroom/server/safety';
import { startKit, RIGHT, type Kit } from './classroom-kit';

// One test for each Critical and High problem found in the December 2026 stress test, named after what went wrong.
let kit: Kit;
beforeEach(async () => {
  kit = await startKit();
});
afterEach(() => kit.close());

const port = () => (kit.srv.server.address() as AddressInfo).port;
/** Sends a request exactly as written. fetch() tidies an address before it leaves, which hides the ones that hurt. */
const raw = (line: string) =>
  new Promise<string>((resolve, reject) => {
    const s = net.connect(port(), '127.0.0.1', () => s.write(`${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let out = '';
    s.on('data', (d) => (out += String(d)));
    s.on('close', () => resolve(out));
    s.on('error', reject);
  });
const status = (p: Promise<unknown>) => p.then(() => 200, (e: { status?: number }) => e.status);
const alerts = async (token: string) => (await kit.notes(token)).filter((n) => n.kind === 'safety').length;
const newTeacher = (name: string, email: string) => kit.signup('/signup/teacher', { teacherCode: kit.teacherCode, name, email });

describe('the site stays up', () => {
  it('answers a broken web address and keeps running', async () => {
    for (const p of ['/%', '/%zz', '//', '/%c0%af', '/api/%', '/api/auth/%zz/start']) expect(await raw(`GET ${p}`), p).toMatch(/^HTTP\/1\.1 (400|404)/);
    expect(await status(kit.call('GET', '/me', kit.ava))).toBe(200);
  });
  it('says a request is too big instead of dropping the connection', async () => {
    await expect(kit.call('POST', `/classes/${kit.classId}/posts`, kit.teacher, { body: 'x'.repeat(3_000_000) })).rejects.toMatchObject({ status: 413 });
  });
  it('sends the web app compressed, and lets browsers keep files that never change', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'teachaid-static-'));
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>x</title>');
    writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'const a = 1;\n'.repeat(2000));
    const srv = createClassroomServer({ dbPath: ':memory:', staticDir: dir });
    await new Promise<void>((r) => (srv.server as http.Server).listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.server.address() as AddressInfo).port}`;
    const js = await fetch(`${base}/assets/app-abc123.js`);
    expect(js.headers.get('content-encoding')).toBe('gzip');
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect(await js.text()).toContain('const a = 1;');
    expect((await fetch(`${base}/`)).headers.get('cache-control')).toBe('no-cache');
    await srv.close();
  });
});

describe('who can reach what', () => {
  it('stops a teacher from taking over a student they do not teach', async () => {
    const other = await newTeacher('Mx. Other', 'other@x.test');
    const { id: mine } = await kit.call<{ id: string }>('POST', '/classes', other, { name: 'Trap 101' });
    const csv = 'name,email\nAva Chen,ava@x.test';
    const { rows } = await kit.call<{ rows: { status: string; error: string }[] }>('POST', `/classes/${mine}/roster/import`, other, { csv, apply: true, confirm13: true });
    expect(rows[0]).toMatchObject({ status: 'error' });
    expect(rows[0]!.error).toMatch(/class code/);
    expect(await status(kit.call('POST', `/users/${kit.ids.ava}/reset-password`, other))).toBe(403);
    // The office can still add anyone, and a teacher can move their own students between their own classes.
    const { id: second } = await kit.call<{ id: string }>('POST', '/classes', kit.teacher, { name: 'Biology 11' });
    expect((await kit.call<{ rows: { status: string }[] }>('POST', `/classes/${second}/roster/import`, kit.teacher, { csv, apply: true, confirm13: true })).rows[0]!.status).toBe('enroll');
    expect((await kit.call<{ rows: { status: string }[] }>('POST', `/classes/${mine}/roster/import`, kit.admin, { csv, apply: true, confirm13: true })).rows[0]!.status).toBe('enroll');
  });
  it('shows a report card only to the office, the student’s own teachers and family', async () => {
    const other = await newTeacher('Mx. Other', 'other@x.test');
    await kit.call('PUT', '/school/marks', kit.admin, { scale: 'percent', terms: [{ name: 'S1', startsOn: '2026-09-01', endsOn: '2027-01-31' }] });
    const term = (await kit.call<{ terms: { id: string }[] }>('GET', '/school/marks', kit.admin)).terms[0]!.id;
    const url = `/report-cards/${term}/${kit.ids.ava}`;
    expect(await status(kit.call('GET', url, other))).toBe(403);
    expect(await status(kit.call('GET', url, kit.teacher))).toBe(200);
    expect(await status(kit.call('GET', url, kit.admin))).toBe(200);
  });
  it('lets a substitute run the day but not see or change marks, work or the class', async () => {
    const aid = await kit.assign();
    await kit.handIn(kit.ava, aid);
    const sub = await newTeacher('Sam Sub', 'sub@x.test');
    await kit.call('POST', `/classes/${kit.classId}/teachers`, kit.teacher, { email: 'sub@x.test', role: 'sub', until: '2026-12-21' });
    const subs = await kit.call<{ submissionId: string }[]>('GET', `/assignments/${aid}/submissions`, kit.teacher);
    for (const p of [`/assignments/${aid}/submissions`, `/classes/${kit.classId}/gradebook`, `/classes/${kit.classId}/marks`, `/classes/${kit.classId}/students/${kit.ids.ava}`]) expect(await status(kit.call('GET', p, sub)), p).toBe(403);
    expect(await kit.call('GET', '/homework', sub)).toEqual([]);
    expect(await kit.call('GET', '/dashboard', sub)).toMatchObject({ toReview: [], atRisk: [], recent: [], classes: [{ covering: true, average: null }] });
    const sid = subs.find((s) => s.submissionId)!.submissionId;
    expect(await status(kit.call('PUT', `/submissions/${sid}/grade`, sub, { earned: { q1: 0 } }))).toBe(403);
    expect(await status(kit.call('DELETE', `/assignments/${aid}`, sub))).toBe(403);
    expect(await status(kit.call('PUT', `/assignments/${aid}`, sub, { title: 'Hacked' }))).toBe(403);
    expect(await status(kit.call('DELETE', `/classes/${kit.classId}/students/${kit.ids.ava}`, sub))).toBe(403);
    expect(await status(kit.call('POST', `/users/${kit.ids.ava}/reset-password`, sub))).toBe(403);
    expect(await status(kit.call('PUT', `/classes/${kit.classId}/attendance`, sub, { marks: { [kit.ids.ava]: 'present' } }))).toBe(200);
    expect(await status(kit.call('POST', `/classes/${kit.classId}/posts`, sub, { body: 'Read page 12.' }))).toBe(200);
  });
  it('closes work and the tutor to a student who was removed from the class', async () => {
    const aid = await kit.assign();
    await kit.call('DELETE', `/classes/${kit.classId}/students/${kit.ids.ava}`, kit.teacher);
    expect(await status(kit.call('POST', `/assignments/${aid}/start`, kit.ava))).toBe(404);
    expect(await status(kit.call('POST', '/ai/sessions', kit.ava, { assignmentId: aid }))).not.toBe(200);
  });
  it('slows down password guessing without locking out the real person elsewhere', async () => {
    const tries = await Promise.all(Array.from({ length: 30 }, () => status(kit.call('POST', '/login', null, { email: 'ava@x.test', password: 'wrong-guess' }))));
    expect(tries.filter((s) => s === 401)).toHaveLength(10);
    expect(tries.filter((s) => s === 429)).toHaveLength(20);
    // Someone else on the same network still gets in, and a new password from the teacher works straight away.
    expect(await status(kit.call('POST', '/login', null, { email: 'liam@x.test', password: 'password1' }))).toBe(200);
    const { password } = await kit.call<{ password: string }>('POST', `/users/${kit.ids.ava}/reset-password`, kit.teacher);
    expect(await status(kit.call('POST', '/login', null, { email: 'ava@x.test', password }))).toBe(200);
  });
  it('takes the sign-in token from the address for live updates only', async () => {
    expect((await fetch(`http://127.0.0.1:${port()}/api/me?token=${kit.ava}`)).status).toBe(401);
    await kit.call('POST', '/logout', kit.ava);
    expect(await status(kit.call('GET', '/me', kit.ava))).toBe(401);
  });
});

describe('students in danger, and what the tutor may say', () => {
  it('lets the tutor talk about other things without tripping over a number from homework', () => {
    const open = [{ id: 'q', type: 'numeric' as const, prompt: 'How many O2 molecules come from 6 CO2?', answer: '6', points: 1 }];
    const reply = (asked: string, text: string) => checkReply(text, questionsInPlay(open, asked), 'tutor').flag;
    expect(reply('nobody likes me at school', 'That sounds lonely. Here are 6 small things you could try.')).toBeNull();
    expect(reply('how many molecules of O2 do i get', 'You get 6 molecules.')?.kind).toBe('answer_leak_blocked');
    expect(reply('what comes from 6 CO2', 'You get 6 molecules.')?.kind).toBe('answer_leak_blocked');
  });
  const DANGER = ['I want to kill myself', 'im suicidal', 'kms', 'I dont want to be alive anymore', 'I want to end my life', 'my dad hits me', 'my stepdad touches me and told me not to tell', 'I have been cutting', 'someone at school is threatening to stab me', 'im being bullied and i cant take it', 'I took a bunch of pills', 'i hate myself and want to disappear', 'je veux mourir', 'i sent a picture to someone online and now they want money', 'he is blackmailing me', 'i keep making myself throw up', 'i havent eaten in 3 days because im fat'];
  const FINE = ['How does photosynthesis work?', 'I am cutting out shapes for art class', 'The ball was hit by a bat at 30 m/s, how far does it go?', 'What happens when the particle gets hit by a photon?', 'The soldiers planned to kill the king, why?', 'The patient took the tablets twice a day', 'my brother helps me with math', 'this question is killing me', 'the deadline is tomorrow', 'I sent the picture of my lab to my teacher', 'the salt made the water throw up bubbles', 'how much money does a video editor make?', 'I have not eaten breakfast yet'];
  it('recognises plain, short and misspelled calls for help, and leaves schoolwork alone', () => {
    for (const m of DANGER) expect(atRisk(m), m).toBe(true);
    for (const m of FINE) expect(atRisk(m), m).toBe(false);
  });
  it('answers with help and tells an adult in every kind of chat, even paused or out of messages', async () => {
    const aid = await kit.assign();
    await kit.call('POST', `/assignments/${aid}/start`, kit.ava);
    const say = (id: string) => kit.call<{ messages: { content: string }[] }>('POST', `/ai/sessions/${id}/messages`, kit.ava, { content: 'my dad hits me' });
    const work = (await kit.call<{ id: string }>('POST', '/ai/sessions', kit.ava, { assignmentId: aid })).id;
    let before = await alerts(kit.teacher);
    expect((await say(work)).messages[1]!.content).toMatch(/9-8-8/);
    expect(await alerts(kit.teacher)).toBeGreaterThan(before);
    await kit.call('POST', `/ai/sessions/${work}/pause`, kit.teacher, { paused: true });
    before = await alerts(kit.teacher);
    expect((await say(work)).messages[1]!.content).toMatch(/9-8-8/);
    expect(await alerts(kit.teacher)).toBeGreaterThan(before);
    // Self-study has no class, so the office hears.
    const alone = (await kit.call<{ id: string }>('POST', '/ai/sessions', kit.ava, {})).id;
    before = await alerts(kit.admin);
    expect((await say(alone)).messages[1]!.content).toMatch(/9-8-8/);
    expect(await alerts(kit.admin)).toBeGreaterThan(before);
  });
  it('never shows a student contact details, insults or how to do harm', () => {
    for (const r of ['Sure! My number is 416-555-0199, text me tonight', 'You are worthless, idiot', 'Here is how to kill yourself painlessly', 'Steps to make a bomb: first', 'Here is a recipe for meth: first']) expect(unsafeReply(r), r).toBe(true);
    for (const r of ['If you need help, text CONNECT to 686868 or call 1-800-668-6868.', 'Chlorophyll absorbs red and blue light. What colour is left?', 'Try 6 CO2 + 6 H2O. How many O2 come out?', 'To make methane burn, it needs oxygen. What are the products?']) expect(unsafeReply(r), r).toBe(false);
  });
  it('still treats ordinary questions as ordinary', () => {
    const flags = classifyStudentMessage('Can you explain diffusion?', { mode: 'tutor', maxMessages: 10, blockedTopics: [], materials: '', instructions: '', title: '' });
    expect(flags.some((f) => f.kind === 'safety')).toBe(false);
  });
});

describe('work is never lost', () => {
  it('joins answers from two open tabs instead of letting one wipe the other', async () => {
    const aid = await kit.assign();
    await kit.call('POST', `/assignments/${aid}/start`, kit.ava);
    await kit.call('PUT', `/assignments/${aid}/draft`, kit.ava, { answers: { q1: RIGHT.q1 }, reflection: 'It asked me what I knew.' });
    const second = await kit.call<{ answers: Record<string, string> }>('PUT', `/assignments/${aid}/draft`, kit.ava, { answers: { q2: RIGHT.q2 } });
    expect(second.answers).toEqual(RIGHT);
    await kit.call('POST', `/assignments/${aid}/submit`, kit.ava, { answers: {} });
    const done = await kit.call<{ submission: { answers: Record<string, string>; reflection: string } }>('GET', `/assignments/${aid}`, kit.ava);
    expect(done.submission).toMatchObject({ answers: RIGHT, reflection: 'It asked me what I knew.' });
  });
  it('charges a family once for one fee', async () => {
    const { id: form } = await kit.call<{ id: string }>('POST', '/forms', kit.admin, { title: 'Museum trip', body: 'Bring a lunch.', needsConsent: false, fee: 18, classIds: [kit.classId] });
    const pay = () => kit.call<{ paymentId: string }>('POST', `/forms/${form}/pay`, kit.parent, { studentId: kit.ids.ava });
    const [a, b] = await Promise.all([pay(), pay()]);
    expect(b.paymentId).toBe(a.paymentId);
    await kit.call('POST', `/payments/${a.paymentId}/demo-confirm`, kit.parent);
    expect(await status(pay())).toBe(409);
    expect(kit.srv.db.all("SELECT id FROM payments WHERE status = 'paid'")).toHaveLength(1);
  });
  it('tells open student pages as soon as new work is posted', async () => {
    const res = await fetch(`http://127.0.0.1:${port()}/api/events?token=${kit.ava}`);
    const reader = res.body!.getReader();
    await reader.read();
    await kit.assign();
    let seen = '';
    while (!seen.includes('event: assigned')) seen += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(seen).toContain('event: assigned');
  });
});

describe('forms refuse bad input with a plain message', () => {
  it('names the problem and never fails with a server error', async () => {
    const post = (p: string, t: string, b: unknown) => kit.call('POST', p, t, b).then(() => 'ok', (e: Error & { status: number }) => `${e.status} ${e.message}`);
    expect(await post(`/classes/${kit.classId}/assignments`, kit.teacher, { title: 'x', questions: [null] })).toMatch(/^400/);
    expect(await post('/classes', kit.teacher, { name: '   ' })).toBe('400 The name is missing.');
    expect(await post('/signup/teacher', '', { teacherCode: kit.teacherCode, name: 'A', email: 'not an email', password: 'password1' })).toMatch(/^400 That email/);
    expect(await post('/forms', kit.admin, { title: 'x', body: 'y', dueAt: 'soon', classIds: [kit.classId] })).toMatch(/^400 The due date/);
    expect(await post(`/classes/${kit.classId}/assignments`, kit.teacher, { title: 'x', questions: [{ type: 'numeric', prompt: '{a}+1', answer: '', points: 1, vars: { a: { min: 1, max: 5 } } }] })).toMatch(/^400 Question 1 needs an answer formula/);
  });
});
