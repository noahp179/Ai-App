import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FEATURES } from '../../classroom/features';
import { fillSections, type FillSection, type FillStudent } from '../../classroom/server/schoolControl';
import { fillTimetable, type FillClass } from '../../classroom/server/timetable';
import type { CalendarItem, ClassAiLevel, FillPlan, Me, SchoolHealth, SchoolTimetable, SubPlanClass, TimetableSlot, TodayPeriod } from '../../classroom/shared';
import { startKit, type Kit } from './classroom-kit';

let k: Kit;
beforeEach(async () => void (k = await startKit()));
afterEach(() => k.close());

// Repeats the same way every time.
const rng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe('features the school turns on and off', () => {
  it('blocks a part on the server for everyone, keeps what is in it, and brings it back', async () => {
    const pass = await k.call<{ id: string }>('POST', `/classes/${k.classId}/passes`, k.ava, { reason: 'Water', minutes: 5 });
    await k.call('PUT', '/school/features', k.admin, { off: ['passes', 'clubs', 'nonsense'] });
    for (const t of [k.admin, k.teacher, k.ava, k.parent]) expect((await k.call<Me>('GET', '/me', t)).off).toEqual(['passes', 'clubs']);
    await expect(k.call('POST', `/classes/${k.classId}/passes`, k.liam, { reason: 'Water', minutes: 5 })).rejects.toMatchObject({ status: 403, message: 'Hall passes are turned off at your school.' });
    await expect(k.call('PUT', `/passes/${pass.id}`, k.teacher, { action: 'approve' })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('GET', '/school/passes', k.admin)).rejects.toMatchObject({ status: 403 });
    await expect(k.call('GET', '/clubs', k.ava)).rejects.toMatchObject({ status: 403 });
    expect((await k.call<{ passes: unknown[] }>('GET', '/me/live', k.teacher)).passes).toEqual([]);
    expect(await k.call('GET', '/surveys', k.ava)).toEqual([]);
    await k.call('PUT', '/school/features', k.admin, { off: [] });
    expect((await k.call<{ passes: { id: string }[] }>('GET', '/me/live', k.teacher)).passes.map((p) => p.id)).toEqual([pass.id]);
  });

  it('is the administrator’s choice alone', async () => {
    for (const t of [k.teacher, k.ava, k.parent]) {
      await expect(k.call('PUT', '/school/features', t, { off: ['clubs'] })).rejects.toMatchObject({ status: 403 });
      await expect(k.call('GET', '/school/features', t)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('never takes away messages, attendance or emergency alerts', () => {
    for (const path of ['messages', 'classes/x/attendance', 'emergency', 'school/emergency', 'notifications', 'classes/x/make-groups', 'classes/x/assignments', 'project-groups/x', 'onboarding/quiz']) expect(FEATURES.find((f) => f.paths.test(path))).toBeUndefined();
  });

  it('turns points off everywhere', async () => {
    const enabled = async () => (await k.call<{ enabled: boolean }>('GET', '/me/progress', k.ava)).enabled;
    expect(await enabled()).toBe(true);
    await k.call('PUT', '/school/features', k.admin, { off: ['points'] });
    expect(await enabled()).toBe(false);
  });
});

describe('the AI level of a class', () => {
  const level = (t: string) => k.call<ClassAiLevel>('GET', `/classes/${k.classId}/ai-level`, t);

  it('follows the school until the teacher picks, and only the teacher can pick', async () => {
    expect(await level(k.teacher)).toMatchObject({ level: 'hints', own: false, recommended: 'hints', canChange: true });
    await k.call('PUT', '/school/ai-policy', k.admin, { policy: { mode: 'tutor' } });
    expect(await level(k.teacher)).toMatchObject({ level: 'tutor', own: false });
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'off' });
    await k.call('PUT', '/school/ai-policy', k.admin, { policy: { mode: 'open' } });
    expect(await level(k.admin)).toMatchObject({ level: 'off', own: true, recommended: 'open', canChange: false });
    await expect(k.call('PUT', `/classes/${k.classId}/ai-level`, k.admin, { level: 'open' })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('PUT', `/classes/${k.classId}/ai-level`, k.ava, { level: 'open' })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'max' })).rejects.toMatchObject({ status: 400 });
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: null });
    expect(await level(k.teacher)).toMatchObject({ level: 'open', own: false });
  });

  it('decides studying in that class, whatever the school recommends', async () => {
    const study = () => k.call<{ id: string; mode: string }>('POST', '/ai/sessions', k.ava, { classId: k.classId });
    const s = await study();
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'off' });
    await expect(study()).rejects.toMatchObject({ status: 403 });
    await expect(k.call('POST', `/ai/sessions/${s.id}/messages`, k.ava, { content: 'What is a cell?' })).rejects.toMatchObject({ status: 403 });
    await k.call('PUT', '/school/ai-policy', k.admin, { policy: { mode: 'off', selfStudy: false } });
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'hints' });
    expect((await study()).mode).toBe('hints');
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: null });
    await expect(study()).rejects.toMatchObject({ status: 403 });
  });

  it('changes homework that is still open only when asked, and never a test', async () => {
    const hw = await k.assign();
    const test = await k.assign({ title: 'Quiz', kind: 'test', aiMode: 'off' });
    const mode = async (id: string) => (await k.call<{ aiMode: string }>('GET', `/assignments/${id}`, k.teacher)).aiMode;
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'tutor' });
    expect(await mode(hw)).toBe('hints');
    await k.call('PUT', `/classes/${k.classId}/ai-level`, k.teacher, { level: 'tutor', openWork: true });
    expect([await mode(hw), await mode(test)]).toEqual(['tutor', 'off']);
  });
});

describe('a plan for the substitute on one day', () => {
  const TUE = '2026-12-22';
  type Plan = { classes: SubPlanClass[] };
  const plan = async (t: string, date = TUE) => (await k.call<Plan>('GET', `/me/sub-plan?date=${date}`, t)).classes[0]!;
  let sub: string;
  beforeEach(async () => {
    await k.call('PUT', `/classes/${k.classId}/periods`, k.teacher, { periods: [{ weekday: 2, starts: '09:00', ends: '10:15', room: '204' }] });
    await k.call('PUT', `/classes/${k.classId}/lessons/${TUE}`, k.teacher, { title: 'Cells', plan: 'Lecture' });
    sub = await k.signup('/signup/teacher', { teacherCode: k.teacherCode, name: 'Sam Sub', email: 'sam@x.test' });
    await k.call('POST', '/me/timezone', sub, { timezone: 'America/Toronto' });
    await k.call('POST', `/classes/${k.classId}/teachers`, k.teacher, { email: 'sam@x.test', role: 'sub', date: TUE });
  });

  it('is written by the teacher, read by the substitute, and leaves the lesson alone', async () => {
    await k.call('PUT', `/classes/${k.classId}/sub-plan/${TUE}`, k.teacher, { plan: 'Show the film instead.' });
    expect(await plan(sub)).toMatchObject({ canEdit: false, coveredBy: 'Sam Sub', subPlan: { text: 'Show the film instead.', by: 'Mr. B' }, lesson: { title: 'Cells', plan: 'Lecture' } });
    expect(await plan(k.teacher)).toMatchObject({ canEdit: true });
    expect((await k.notes(sub)).filter((n) => n.title === 'New plan for Biology 10')).toHaveLength(1);
    await k.call('PUT', `/classes/${k.classId}/sub-plan/${TUE}`, k.teacher, { plan: 'Library period.' });
    expect((await k.notes(sub)).some((n) => n.title === 'The plan changed for Biology 10')).toBe(true);
    k.clock = new Date('2026-12-22T14:30:00Z');
    expect((await k.call<{ periods: TodayPeriod[] }>('GET', '/me/today', sub)).periods[0]!.subPlan).toBe('Library period.');
    expect((await k.call<{ periods: TodayPeriod[] }>('GET', '/me/today', k.ava)).periods[0]!.subPlan).toBe('');
    await k.call('DELETE', `/classes/${k.classId}/sub-plan/${TUE}`, k.teacher);
    expect((await plan(sub)).subPlan).toBeNull();
  });

  it('can’t be changed by a substitute, a student or another teacher, or for a day that has passed', async () => {
    const other = await k.signup('/signup/teacher', { teacherCode: k.teacherCode, name: 'Ms. O', email: 'o@x.test' });
    for (const t of [sub, other, k.ava, k.parent]) {
      await expect(k.call('PUT', `/classes/${k.classId}/sub-plan/${TUE}`, t, { plan: 'x' })).rejects.toMatchObject({ status: 403 });
      await expect(k.call('DELETE', `/classes/${k.classId}/sub-plan/${TUE}`, t)).rejects.toMatchObject({ status: 403 });
    }
    await expect(k.call('PUT', `/classes/${k.classId}/sub-plan/2026-12-15`, k.teacher, { plan: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(k.call('PUT', `/classes/${k.classId}/sub-plan/soon`, k.teacher, { plan: 'x' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('timetables that are not a plain week', () => {
  const view = () => k.call<SchoolTimetable>('GET', '/school/timetable', k.admin);
  beforeEach(() => k.call('PUT', '/school/bells', k.admin, { bells: [{ name: 'P1', starts: '09:00', ends: '10:00' }, { name: 'Lunch', starts: '10:00', ends: '10:30', isBreak: true }, { name: 'P2', starts: '10:30', ends: '11:30' }] }));

  it('runs a day cycle that skips weekends and days off', async () => {
    // Monday, December 21 is Day 1 of a six-day cycle, and the 23rd is a day off.
    await k.call('PUT', '/school/calendar', k.admin, { cycleDays: 6, cycleStart: '2026-12-21', closures: [{ name: 'Snow day', startsOn: '2026-12-23' }] });
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { meets: [{ day: 3, starts: '09:00', ends: '10:00', room: 'A' }, { day: 6, starts: '10:30', ends: '11:30', room: 'A' }] });
    const on = async (date: string) => (await k.call<{ periods: TodayPeriod[] }>('GET', `/me/today?date=${date}`, k.ava)).periods.map((p) => p.starts);
    // Day 1 Mon, Day 2 Tue, off Wed, Day 3 Thu, Day 4 Fri, Day 5 Mon, Day 6 Tue, Day 1 Wed.
    expect([await on('2026-12-23'), await on('2026-12-24'), await on('2026-12-29'), await on('2026-12-30')]).toEqual([[], ['09:00'], ['10:30'], []]);
    // It counts backwards too: the Friday before Day 1 was Day 6.
    expect(await on('2026-12-18')).toEqual(['10:30']);
    const v = await view();
    expect(v.days.map((d) => d.label)).toEqual(['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6']);
    expect(v.todayIs).toBe('Day 1');
    const cal = await k.call<CalendarItem[]>('GET', '/calendar?from=2026-12-20T00:00:00Z&to=2026-12-27T00:00:00Z', k.ava);
    expect(cal.filter((x) => x.kind === 'no_school').map((x) => x.title)).toEqual(['Snow day']);
    // Going back to a week says which classes lost a day instead of dropping them.
    await k.call('PUT', '/school/calendar', k.admin, { cycleDays: 4, cycleStart: '2026-12-21' });
    expect((await view()).clashes.join()).toContain('Biology 10');
  });

  it('lets a class run for part of the year, and lets another take its place after', async () => {
    await k.call('PUT', '/school/marks', k.admin, { terms: [{ name: 'Fall', startsOn: '2026-09-01', endsOn: '2026-12-31' }, { name: 'Winter', startsOn: '2027-01-01', endsOn: '2027-06-30' }] });
    const [fall, winter] = (await view()).terms;
    const { classes } = await k.call<{ classes: { id: string }[] }>('POST', '/school/classes', k.admin, { names: 'Math 10\nMath 10\n', subject: 'Math', teacherId: k.ids.teacher, termId: winter!.id });
    expect(classes).toHaveLength(1);
    const meets = [{ day: 1, starts: '09:00', ends: '10:00', room: '204' }];
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { meets, termId: fall!.id });
    expect((await k.call<{ clashes: string[] }>('PUT', `/school/timetable/${classes[0]!.id}`, k.admin, { meets })).clashes).toEqual([]);
    expect((await k.call<{ clashes: string[] }>('PUT', `/school/timetable/${classes[0]!.id}`, k.admin, { termId: null })).clashes).toHaveLength(2);
    expect((await k.call<{ periods: TodayPeriod[] }>('GET', '/me/today?date=2027-01-11', k.ava)).periods).toEqual([]);
    expect((await k.call<{ periods: TodayPeriod[] }>('GET', '/me/today?date=2026-12-21', k.ava)).periods).toHaveLength(1);
  });

  it('moves classes along when a period changes time', async () => {
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { period: 0, days: [1] });
    await k.call('PUT', '/school/bells', k.admin, { bells: [{ name: 'P1', starts: '08:30', ends: '09:30' }, { name: 'P2', starts: '09:35', ends: '10:35' }] });
    expect((await view()).slots.map((s) => [s.starts, s.ends])).toEqual([['08:30', '09:30']]);
  });

  it('fills the week without a clash, shows it first, and saves only when told', async () => {
    await k.call('POST', '/school/classes', k.admin, { names: 'Art 10\nMusic 10\nDrama 10', subject: 'Arts', teacherId: k.ids.teacher });
    for (const c of (await view()).classes) if (c.id !== k.classId) await k.call('POST', `/classes/${c.id}/roster/import`, k.teacher, { csv: 'Ava Chen, ava@x.test\nLiam Roy, liam@x.test', apply: true, confirm13: true });
    const v = await view();
    expect(v.suggestedMeets).toBe(2); // ten places in the week, four classes with the same people
    const { slots, short } = await k.call<{ slots: TimetableSlot[]; short: unknown[] }>('POST', '/school/timetable/fill', k.admin, { meets: 2 });
    expect([slots.length, short]).toEqual([8, []]);
    expect(new Set(slots.map((s) => `${s.weekday} ${s.starts}`)).size).toBe(8);
    expect(slots.some((s) => s.starts === '10:00')).toBe(false); // nothing at lunch
    expect((await view()).slots).toEqual([]);
    await k.call('POST', '/school/timetable/fill', k.admin, { save: slots });
    const after = await view();
    expect([after.slots.length, after.clashes]).toEqual([8, []]);
    await expect(k.call('POST', '/school/timetable/fill', k.teacher, { meets: 2 })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('PUT', '/school/calendar', k.teacher, { cycleDays: 6 })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('POST', '/school/classes', k.teacher, { names: 'X', teacherId: k.ids.teacher })).rejects.toMatchObject({ status: 403 });
  });

  it('fits eleven full-year courses into a week for a whole school', () => {
    // 6 groups of 28 students, 11 courses each, 8 periods a day: the school N described.
    const classes: FillClass[] = [];
    for (let g = 0; g < 6; g++) for (let c = 0; c < 11; c++) classes.push({ id: `${g}-${c}`, name: `${g}-${c}`, teacherId: `t${c}-${Math.floor(g / 3)}`, mask: -1, room: '', students: Array.from({ length: 28 }, (_, s) => `g${g}s${s}`) });
    const out = fillTimetable({ classes, days: [1, 2, 3, 4, 5], periods: 8, meets: 3, kept: [], had: new Map(), rnd: rng(7) });
    expect(out.short).toEqual([]);
    expect(out.placed).toHaveLength(66 * 3);
    const seen = new Set<string>();
    for (const p of out.placed) {
      const c = classes.find((x) => x.id === p.classId)!;
      for (const who of [c.teacherId, c.students[0]!]) {
        const key = `${who}|${p.day}|${p.period}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  it('gives a class with nobody in it yet a time when students in its grade are free', () => {
    const half = (from: number) => Array.from({ length: 26 }, (_, i) => `s${from + i}`);
    const made = (id: string, students: string[], teacherId = id): FillClass => ({ id, name: id, teacherId, mask: -1, room: '', students, grade: 9 });
    const days = [1, 2, 3, 4, 5];
    const at = (classId: string, period: number) => days.map((day) => ({ classId, day, period }));
    const classes = [made('eA', half(0)), made('mA', half(0)), made('sA', half(0)), made('eB', half(26)), made('mB', half(26)), made('sB', half(26)), made('gA', [], 'geo'), made('gB', [], 'geo')];
    const kept = [...at('eA', 0), ...at('mA', 1), ...at('sA', 2), ...at('mB', 1), ...at('sB', 2), ...at('eB', 3)];
    const out = fillTimetable({ classes, days, periods: 4, meets: 5, kept, had: new Map(classes.slice(0, 6).map((c) => [c.id, 5])), rnd: rng(3) });
    expect(out.short).toEqual([]);
    const when = (id: string) => [...new Set(out.placed.filter((p) => p.classId === id).map((p) => p.period))];
    expect([when('gA'), when('gB')].sort()).toEqual([[0], [3]]);
  });
});

describe('filling classes', () => {
  const students = (n: number, blocked: Set<string> = new Set()): FillStudent[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, score: 95 - i, blocked }));
  const sections = (n: number, room = 30): FillSection[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, room, staying: [] }));
  const byClass = (placed: Map<string, string>, all: FillStudent[]) => {
    const out: Record<string, number[]> = {};
    for (const [sid, cid] of placed) (out[cid] ??= []).push(all.find((s) => s.id === sid)!.score!);
    return out;
  };
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  it('never drops the lowest student into the strongest class, whatever the numbers', () => {
    // 51 with marks and one without used to leave the last student over, who then joined the first class.
    const odd: FillStudent[] = [...Array.from({ length: 51 }, (_, i) => ({ id: `m${i}`, score: 95 - i, blocked: new Set<string>() })), { id: 'new', score: null, blocked: new Set<string>() }];
    const { placed } = fillSections(odd, sections(2, 30), 'similar', rng(8));
    const inFirst = odd.filter((s) => s.score !== null && placed.get(s.id) === placed.get('m0')).map((s) => s.score!);
    const inSecond = odd.filter((s) => s.score !== null && placed.get(s.id) !== placed.get('m0')).map((s) => s.score!);
    expect(Math.min(...inFirst)).toBeGreaterThan(Math.max(...inSecond));
    expect(Math.abs(inFirst.length - inSecond.length)).toBeLessThanOrEqual(1);
    expect(placed.size).toBe(52);
  });
  it('keeps similar levels together, strongest first', () => {
    const all = students(40);
    const out = byClass(fillSections(all, sections(2), 'similar', rng(3)).placed, all);
    expect([out.c0!.length, out.c1!.length]).toEqual([20, 20]);
    expect(Math.min(...out.c0!)).toBeGreaterThan(Math.max(...out.c1!));
  });
  it('mixes levels so the classes match', () => {
    const all = students(41);
    const out = byClass(fillSections(all, sections(3), 'balanced', rng(3)).placed, all);
    expect(Object.values(out).map((x) => x.length).sort()).toEqual([13, 14, 14]);
    const means = Object.values(out).map(mean);
    expect(Math.max(...means) - Math.min(...means)).toBeLessThan(2);
  });
  it('spreads students with no marks, and never goes past the limit or into a clash', () => {
    const all = [...students(10), ...Array.from({ length: 10 }, (_, i): FillStudent => ({ id: `new${i}`, score: null, blocked: i === 0 ? new Set(['c0', 'c1']) : new Set() }))];
    for (const mix of ['similar', 'balanced', 'random'] as const) {
      const { placed, left } = fillSections(all, sections(2, 9), mix, rng(5));
      const sizes = ['c0', 'c1'].map((c) => [...placed.values()].filter((x) => x === c).length);
      expect(sizes).toEqual([9, 9]);
      expect(left.size).toBe(2);
      expect(placed.has('new0')).toBe(false);
    }
  });

  it('shows a plan, then puts students in class with their homework, and leaves working students where they are', async () => {
    const { classes } = await k.call<{ classes: { id: string }[] }>('POST', '/school/classes', k.admin, { names: 'Biology 10 (2)', subject: 'Science', teacherId: k.ids.teacher });
    const second = classes[0]!.id;
    const hw = await k.assign();
    await k.handIn(k.ava, hw);
    const ask = (body: object) => k.call<FillPlan>('POST', '/school/fill-classes', k.admin, { classIds: [k.classId, second], who: 'everyone', mix: 'balanced', max: 30, ...body });
    await expect(ask({})).rejects.toMatchObject({ status: 400 }); // everyone already has a place
    const plan = await ask({ reshuffle: true, max: 1 });
    expect(plan.sections.map((s) => s.students.map((x) => x.name))).toEqual([['Ava Chen'], ['Liam Roy']]);
    expect((await k.call<{ id: string }[]>('GET', '/classes', k.liam)).map((x) => x.id)).toEqual([k.classId]);
    const moves = Object.fromEntries(plan.sections.flatMap((s) => s.students.map((x) => [x.id, s.classId])));
    expect(await k.call('POST', '/school/fill-classes', k.admin, { classIds: [k.classId, second], plan: moves })).toEqual({ added: 0, moved: 1 });
    expect((await k.call<{ id: string }[]>('GET', '/classes', k.liam)).map((x) => x.id)).toEqual([second]);
    await expect(k.call('POST', '/school/fill-classes', k.admin, { classIds: [k.classId, second], plan: { [k.ids.ava]: second } })).rejects.toMatchObject({ status: 409 });
    await expect(k.call('POST', '/school/fill-classes', k.teacher, { classIds: [second] })).rejects.toMatchObject({ status: 403 });
    await expect(k.call('GET', '/school/fill-classes', k.teacher)).rejects.toMatchObject({ status: 403 });
  });
});

describe('how the school is doing', () => {
  it('adds up marks, attendance and work on time, and never names a student', async () => {
    const hw = await k.assign({ dueAt: '2026-12-21T20:00:00Z' });
    await k.handIn(k.ava, hw);
    await k.call('PUT', `/classes/${k.classId}/attendance`, k.teacher, { date: '2026-12-21', marks: { [k.ids.ava]: { status: 'late' }, [k.ids.liam]: { status: 'absent' } } });
    k.clock = new Date('2026-12-21T21:00:00Z');
    const h = await k.call<SchoolHealth>('GET', '/school/health', k.admin);
    // Ava got everything right. Liam never handed it in, which counts as zero, as it does on the class page.
    expect(h).toMatchObject({ average: { now: 50 }, attendance: { now: 50 }, onTime: { now: 50 }, totals: { students: 2, classes: 1, teachers: 1 }, levels: [10] });
    expect(h.subjects).toMatchObject([{ subject: 'Science', average: 50, students: 2 }]);
    expect(h.byLevel).toMatchObject([{ grade: 10, average: 50 }]);
    expect(h.spread.map((b) => b.students)).toEqual([1, 0, 0, 0, 1]);
    expect(h.attention.map((a) => a.id)).toEqual(['support']);
    expect(JSON.stringify(h)).not.toMatch(/Ava|Liam/);
    expect((await k.call<SchoolHealth>('GET', '/school/health?grade=10', k.admin)).grade).toBe(10);
    for (const t of [k.teacher, k.ava, k.parent]) await expect(k.call('GET', '/school/health', t)).rejects.toMatchObject({ status: 403 });
  });

  it('says when a class is over and nobody took attendance', async () => {
    await k.call('PUT', '/school/bells', k.admin, { bells: [{ name: 'P1', starts: '08:00', ends: '08:30' }] });
    await k.call('PUT', `/school/timetable/${k.classId}`, k.admin, { period: 0, days: [1] });
    const ids = async () => (await k.call<SchoolHealth>('GET', '/school/health', k.admin)).attention.map((a) => a.id);
    expect(await ids()).toEqual(['attendance']);
    await k.call('PUT', '/school/calendar', k.admin, { closures: [{ name: 'PA day', startsOn: '2026-12-21' }] });
    expect(await ids()).toEqual([]);
  });
});
