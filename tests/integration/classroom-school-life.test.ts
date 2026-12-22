import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TRAINING } from '../../classroom/training';
import type { Bookable, CalendarItem, EmergencyBoard, EmergencyNow, SurveyResults, SurveyView, TimetableSlot, TrainingLesson } from '../../classroom/shared';
import { startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => {
  k = await startKit();
});
afterEach(() => k.close());

describe('emergency alerts', () => {
  const start = (body = {}) => k.call('POST', '/school/emergency', k.admin, { kind: 'lockdown', inside: 'Lock your door.', families: 'Please stay away from the school.', ...body });
  const now = async (t: string) => (await k.call<{ now: EmergencyNow | null }>('GET', '/emergency', t)).now;

  it('shows staff and students one text and families another, until the all clear', async () => {
    expect(await now(k.ava)).toBeNull();
    await start();
    expect(await now(k.ava)).toMatchObject({ title: 'Lockdown', text: 'Lock your door.', staff: false });
    expect(await now(k.parent)).toMatchObject({ text: 'Please stay away from the school.', staff: false });
    expect((await k.notes(k.parent)).filter((n) => n.kind === 'emergency').map((n) => n.body)).toEqual(['Please stay away from the school.']);
    await k.call('POST', '/school/emergency/update', k.admin, { inside: 'Police are here.', families: '' });
    const student = await now(k.ava);
    expect(student!.text).toBe('Police are here.');
    expect(student!.updates[0]!.text).toBe('Lock your door.');
    expect((await now(k.parent))!.text).toBe('Please stay away from the school.');
    await k.call('POST', '/school/emergency/end', k.admin, {});
    expect(await now(k.ava)).toBeNull();
    expect((await k.notes(k.parent)).some((n) => n.title.startsWith('All clear'))).toBe(true);
  });

  it('keeps staff-only alerts and updates from families', async () => {
    await start({ families: '', drill: true });
    expect(await now(k.parent)).toBeNull();
    expect((await now(k.liam))!.title).toBe('DRILL: Lockdown');
    await k.call('POST', '/school/emergency/end', k.admin, {});
    expect((await k.notes(k.parent)).some((n) => n.kind === 'emergency')).toBe(false);
  });

  it('gets past quiet hours', async () => {
    k.clock = new Date('2026-12-22T04:00:00Z'); // 11 PM in Toronto
    await start();
    expect((await k.notes(k.ava)).some((n) => n.kind === 'emergency')).toBe(true);
  });

  it('collects staff check-ins and tells the office who needs help', async () => {
    await start();
    await expect(k.call('POST', '/emergency/check-in', k.ava, { status: 'safe' })).rejects.toMatchObject({ status: 403 });
    await k.call('POST', '/emergency/check-in', k.teacher, { status: 'help', note: 'Room 204' });
    const row = async () => (await k.call<{ live: EmergencyBoard }>('GET', '/school/emergency', k.admin)).live.staff.find((s) => s.id === k.ids.teacher);
    expect(await row()).toMatchObject({ status: 'help', note: 'Room 204' });
    expect((await k.notes(k.admin)).some((n) => n.title === 'Mr. B needs help')).toBe(true);
    await k.call('POST', '/emergency/check-in', k.teacher, { status: 'safe' });
    expect(await row()).toMatchObject({ status: 'safe' });
  });

  it('is for the office only, one at a time', async () => {
    await expect(k.call('POST', '/school/emergency', k.teacher, { kind: 'lockdown', inside: 'x' })).rejects.toMatchObject({ status: 403 });
    await start();
    await expect(start()).rejects.toMatchObject({ status: 409 });
  });
});

describe('surveys', () => {
  const make = (audience: string[]) =>
    k.call<{ id: string }>('POST', '/school/surveys', k.admin, { title: 'How is school?', audience, closesOn: '2026-12-30', questions: [{ type: 'scale', prompt: 'I belong here.' }, { type: 'choice', prompt: 'AI next term?', choices: ['Less', 'More'] }, { type: 'text', prompt: 'Change one thing.' }] });
  const answers = { q1: 4, q2: 1, q3: 'Longer lunch' };

  it('asks only the right people, once each, and wants every tick-box answered', async () => {
    const { id } = await make(['students']);
    expect(await k.call<SurveyView[]>('GET', '/surveys', k.parent)).toHaveLength(0);
    await expect(k.call('POST', `/surveys/${id}/answer`, k.parent, { answers })).rejects.toMatchObject({ status: 404 });
    await expect(k.call('POST', `/surveys/${id}/answer`, k.ava, { answers: { q1: 4 } })).rejects.toMatchObject({ status: 400 });
    await k.call('POST', `/surveys/${id}/answer`, k.ava, { answers });
    await expect(k.call('POST', `/surveys/${id}/answer`, k.ava, { answers })).rejects.toMatchObject({ status: 409 });
  });

  it('hides results until five people answer, and shares charts without the comments', async () => {
    const { id } = await make(['students']);
    const office = async () => (await k.call<SurveyResults[]>('GET', '/school/surveys', k.admin))[0]!.groups[0]!;
    await k.call('PUT', `/school/surveys/${id}`, k.admin, { shared: true });
    const more = await Promise.all([1, 2, 3].map((n) => k.signup('/signup/student', { joinCode: k.joinCode, name: `Kid ${n}`, email: `kid${n}@x.test`, over13: true })));
    const students = [k.ava, k.liam, ...more];
    for (const [i, t] of students.entries()) {
      expect((await office()).questions).toBeNull();
      expect(await office()).toMatchObject({ asked: 5, answered: i });
      await k.call('POST', `/surveys/${id}/answer`, t, { answers });
    }
    const g = await office();
    expect(g.questions![0]!.counts).toEqual([0, 0, 0, 5, 0]);
    expect(g.questions![1]!.counts).toEqual([0, 5]);
    expect(g.questions![2]!.texts).toHaveLength(5);
    expect(JSON.stringify(g)).not.toContain('Ava');
    const seen = (await k.call<{ results: SurveyResults }[]>('GET', '/surveys', k.ava))[0]!.results.groups[0]!;
    expect(seen.questions![0]!.counts[3]).toBe(5);
    expect(seen.questions![2]!.texts).toEqual([]);
  });

  it('closes when the office says so', async () => {
    const { id } = await make(['parents']);
    await k.call('PUT', `/school/surveys/${id}`, k.admin, { close: true });
    await expect(k.call('POST', `/surveys/${id}/answer`, k.parent, { answers })).rejects.toMatchObject({ status: 409 });
  });
});

describe('staff training', () => {
  const lesson = TRAINING[0]!;
  type Mine = { lessons: TrainingLesson[]; record: { title: string; minutes: number }[] };

  it('gives credit only when the check is right, and never sends the answers', async () => {
    const before = await k.call<Mine>('GET', '/training', k.teacher);
    expect(Object.keys(before.lessons[0]!.checks[0]!).sort()).toEqual(['choices', 'q']);
    const right = lesson.checks.map((q) => q.answer);
    const wrong = right.map((x, i) => (i === 0 ? (x + 1) % lesson.checks[0]!.choices.length : x));
    const miss = await k.call<{ passed: boolean; why: string[] }>('POST', `/training/${lesson.id}`, k.teacher, { answers: wrong });
    expect(miss.passed).toBe(false);
    expect(miss.why[0]).toBe('');
    expect((await k.call<Mine>('GET', '/training', k.teacher)).record).toEqual([]);
    await k.call('POST', `/training/${lesson.id}`, k.teacher, { answers: right });
    expect((await k.call<Mine>('GET', '/training', k.teacher)).record).toMatchObject([{ title: lesson.title, minutes: lesson.minutes }]);
    await expect(k.call('GET', '/training', k.ava)).rejects.toMatchObject({ status: 403 });
  });

  it('lets the office require lessons and add its own, and keeps credit after one is removed', async () => {
    await k.call('PUT', `/school/training/${lesson.id}`, k.admin, { required: true, dueOn: '2027-01-15' });
    expect((await k.notes(k.teacher)).some((n) => n.kind === 'training')).toBe(true);
    const { id } = await k.call<{ id: string }>('POST', '/school/training', k.admin, { title: 'Fire drill', body: 'Walk.', minutes: 5 });
    await k.call('POST', `/training/${id}`, k.teacher, { answers: [] });
    await k.call('DELETE', `/school/training/${id}`, k.admin);
    const mine = await k.call<Mine>('GET', '/training', k.teacher);
    expect(mine.lessons.find((l) => l.id === lesson.id)).toMatchObject({ required: true, dueOn: '2027-01-15' });
    expect(mine.record.map((r) => r.title)).toEqual(['Fire drill']);
  });
});

describe('timetable and booking', () => {
  type Day = { items: Bookable[] };
  const MON = '2026-12-28';
  beforeEach(() => k.call('PUT', '/school/bells', k.admin, { bells: [{ name: 'P1', starts: '08:45', ends: '10:00' }, { name: 'P2', starts: '10:15', ends: '11:30' }] }));
  const item = async (t = k.teacher) => (await k.call<Day>('GET', `/bookings?date=${MON}`, t)).items[0]!;

  it('puts classes in periods and finds clashes', async () => {
    const other = await k.call<{ id: string }>('POST', '/classes', k.teacher, { name: 'Chemistry 11', subject: 'Science' });
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { period: 0, days: [1, 2, 3, 4, 5], room: '204' });
    const { clashes } = await k.call<{ clashes: string[] }>('PUT', `/school/timetable/${other.id}`, k.admin, { period: 0, days: [1], room: 'Room 204' });
    expect(clashes).toHaveLength(2);
    expect(clashes.join()).toContain('Monday');
    expect((await k.call<{ clashes: string[] }>('PUT', `/school/timetable/${other.id}`, k.admin, { period: 1, days: [1], room: '204' })).clashes).toEqual([]);
    expect((await k.call<{ slots: TimetableSlot[] }>('GET', '/timetable', k.ava)).slots.map((s) => s.className)).toEqual(Array(5).fill('Biology 10'));
    await expect(k.call('PUT', '/school/bells', k.admin, { bells: [{ name: 'A', starts: '09:00', ends: '10:00' }, { name: 'B', starts: '09:30', ends: '11:00' }] })).rejects.toMatchObject({ status: 400 });
  });

  it('shares equipment by count, books weekly all or nothing, and puts it on the calendar', async () => {
    const { id } = await k.call<{ id: string }>('POST', '/school/bookables', k.admin, { kind: 'equipment', name: 'Laptops', quantity: 30 });
    const book = (t: string, body: object) => k.call('POST', '/bookings', t, { itemId: id, period: 0, date: MON, ...body });
    await k.call('POST', '/bookings', k.admin, { itemId: id, period: 0, date: '2027-01-04', quantity: 20 });
    await expect(book(k.teacher, { quantity: 20, weeks: 2 })).rejects.toMatchObject({ status: 409 });
    expect((await item()).slots[0]).toMatchObject({ free: 30, mine: null });
    await book(k.teacher, { quantity: 20 });
    expect((await item(k.admin)).slots[0]).toMatchObject({ free: 10, why: 'Mr. B (20)' });
    expect((await item()).slots[1]!.free).toBe(30);
    const cal = await k.call<CalendarItem[]>('GET', '/calendar?from=2026-12-28T00:00:00Z&to=2026-12-29T00:00:00Z', k.teacher);
    expect(JSON.stringify(cal)).toContain('Booked: Laptops');
    await k.call('DELETE', `/bookings/${(await item()).slots[0]!.mine!.id}`, k.admin);
    expect((await k.notes(k.teacher)).some((n) => n.kind === 'booking')).toBe(true);
    await expect(k.call('GET', '/bookings', k.ava)).rejects.toMatchObject({ status: 403 });
  });

  it('blocks a room while a class meets there', async () => {
    await k.call('POST', '/school/bookables', k.admin, { kind: 'room', name: 'Lab 2' });
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { period: 0, days: [1], room: 'lab 2' });
    const it0 = await item();
    expect(it0.slots[0]).toMatchObject({ free: 0, why: 'Biology 10' });
    await expect(k.call('POST', '/bookings', k.admin, { itemId: it0.id, period: 0, date: MON })).rejects.toMatchObject({ status: 409 });
  });
});
