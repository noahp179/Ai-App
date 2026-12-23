// The rest of the demo school: the classes, teachers and students the administrator looks after beyond the three
// classes a visitor can teach. Kept light, because every visitor gets their own copy.
import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/core/db/database';

const H = 3600_000;
const D = 24 * H;
const FIRST = 'Aaliyah Adam Aisha Alex Amara Amir Anika Arjun Beatrice Ben Camila Carter Chiara Chloe Daniel Dev Elena Elias Emma Ethan Fatima Felix Freya Gabriel Grace Hana Hassan Hugo Imani Isla Ivan Jaden Jasmine Jonah Julia Kai Keira Khalid Lara Leo Lily Lucas Malik Mei Mia Nadia Nathan Noor Olivia Omar Paige Quinn Rafael Rhea Samir Sara Simone Tariq Thea Theo Uma Victor Wren Xavier Yara Yusuf Zara Zoe'.split(' ');
const LAST = 'Abbott Ahmed Baptiste Barnes Bhatt Bouchard Campbell Castillo Chan Costa Diallo Dubois Edwards Fernandes Fraser Garcia Grant Gupta Hall Hussain Ivanov Jackson Joseph Kaur Khan Kowalski Lam Laurier MacDonald Martins Mbeki Morris Nair Nguyen Novak Olsen Osei Park Patel Pereira Popescu Rahman Reid Romano Santos Schmidt Sharma Silva Singh Tanaka Thomas Tran Tremblay Usman Vega Walsh Watson Williams Wong Yilmaz Zhang'.split(' ');

interface Cohort {
  name: string;
  grade: number;
  size: number;
  /** In the order of the day: the first is in period 1. Grade 9 has the last period free, for the two new geography classes. */
  classes: [name: string, subject: string][];
}
const COHORTS: Cohort[] = [
  { name: '9A', grade: 9, size: 26, classes: [['English 9A', 'English'], ['Math 9A', 'Mathematics'], ['Science 9A', 'Science']] },
  { name: '9B', grade: 9, size: 25, classes: [['English 9B', 'English'], ['Math 9B', 'Mathematics'], ['Science 9B', 'Science']] },
  { name: '10C', grade: 10, size: 27, classes: [['French 10', 'French'], ['English 10', 'English'], ['History 10', 'History'], ['Math 10C', 'Mathematics']] },
  { name: '11C', grade: 11, size: 23, classes: [['Functions 11', 'Mathematics'], ['Physics 11', 'Science'], ['Visual Arts 11', 'The arts'], ['English 11', 'English']] },
  { name: '12A', grade: 12, size: 24, classes: [['Biology 12', 'Science'], ['World History 12', 'History'], ['English 12', 'English'], ['Calculus 12', 'Mathematics']] },
];
const STAFF: [name: string, email: string, subject: string, room: string][] = [
  ['Mrs. Laurent', 'laurent', 'English', '118'],
  ['Mr. Bennett', 'bennett', 'English', '120'],
  ['Ms. Petrova', 'petrova', 'Mathematics', '114'],
  ['Mr. Adeyemi', 'adeyemi', 'Mathematics', '116'],
  ['Dr. Lindqvist', 'lindqvist', 'Science', 'Lab 1'],
  ['Ms. Haddad', 'haddad', 'Science', 'Lab 3'],
  ['Mr. Castellano', 'castellano', 'History', '206'],
  ['Mme. Gagnon', 'gagnon', 'French', '208'],
  ['Ms. Kimura', 'kimura', 'The arts', 'Art room'],
];
const PERIODS = [['08:45', '10:00'], ['10:15', '11:30'], ['12:30', '13:45'], ['14:00', '15:15']] as const;
/** What each subject’s work is called, and how its marks sit: where they start and how they move over the term. */
const SUBJECTS: Record<string, { level: number; drift: number; work: [title: string, prompt: string][] }> = {
  English: { level: 77, drift: 3, work: [['Reading response', 'Which choice by a character changed the story most? Use a quote.'], ['Paragraph workshop', 'Rewrite your paragraph so the first sentence makes the point.'], ['Short essay draft', 'What is the author’s message? Support it with two examples.']] },
  Mathematics: { level: 74, drift: -9, work: [['Problem set', 'Show every step, and check your answer in the original equation.'], ['Unit check-in', 'Explain in words how you knew which method to use.'], ['Word problems', 'Write the equation first, then solve it.']] },
  Science: { level: 78, drift: 2, work: [['Lab questions', 'What did your results show, and what could have gone wrong?'], ['Chapter questions', 'Explain the process in your own words.'], ['Data table', 'What pattern do you see in the numbers?']] },
  History: { level: 75, drift: 1, work: [['Source questions', 'Who made this source, and what did they want people to think?'], ['Timeline task', 'Pick the two events that mattered most. Say why.'], ['Cause and effect', 'What were the main causes? Which mattered most?']] },
  French: { level: 71, drift: 4, work: [['Vocabulaire', 'Écris cinq phrases avec les mots de la liste.'], ['Lecture', 'Résume le texte en trois phrases.'], ['Dialogue', 'Écris un court dialogue au restaurant.']] },
  'The arts': { level: 84, drift: 0, work: [['Sketchbook pages', 'What were you trying to show, and what would you change?'], ['Artist study', 'Describe how the artist uses light.'], ['Studio reflection', 'What did you learn from this piece?']] },
};

export function seedSchool(db: Db, opts: { school: string; hash: string; now: number; rnd: () => number; dueAt: (ms: number, test: boolean) => number }) {
  const { school, hash, now, rnd, dueAt } = opts;
  const iso = (ms: number) => new Date(ms).toISOString();
  const start = now - 74 * D;
  const ymd = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  const weekday = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const code = () => randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  const bell = (spread: number) => (rnd() + rnd() + rnd() - 1.5) * spread;
  const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

  db.tx(() => {
    const staff = STAFF.map(([name, email, subject, room]) => {
      const id = randomUUID();
      db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at, timezone) VALUES (?, ?, ?, ?, 'teacher', ?, ?, 'America/Toronto')", [id, school, `${email}@demo.teachaid`, name, hash, iso(start)]);
      return { id, subject, room, busy: new Set<number>() };
    });
    const addClass = (name: string, subject: string, grade: number, teacherId: string) => {
      const id = randomUUID();
      db.run('INSERT INTO classes (id, school_id, teacher_id, name, subject, join_code, created_at, grade) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, school, teacherId, name, subject, code(), iso(start), grade]);
      return id;
    };
    const names = new Set<string>();
    const newName = () => {
      for (;;) {
        const n = `${FIRST[Math.floor(rnd() * FIRST.length)]!} ${LAST[Math.floor(rnd() * LAST.length)]!}`;
        if (!names.has(n)) return names.add(n), n;
      }
    };
    COHORTS.forEach((co, ci) => {
      const kids = Array.from({ length: co.size }, () => {
        const id = randomUUID();
        const name = newName();
        db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'student', ?, ?)", [id, school, `${name.toLowerCase().replace(' ', '.')}@demo.teachaid`, name, hash, iso(start)]);
        // Most students are steady. A few hand little in and miss days.
        const care = rnd() < 0.07 ? 0.6 + rnd() * 0.15 : 0.96 + rnd() * 0.04;
        return { id, skill: bell(18), care };
      });
      co.classes.forEach(([name, subject], period) => {
        const t = staff.filter((x) => x.subject === subject && !x.busy.has(period)).sort((a, b) => a.busy.size - b.busy.size)[0]!;
        t.busy.add(period);
        const cid = addClass(name, subject, co.grade, t.id);
        for (const k of kids) db.run('INSERT INTO enrollments (class_id, student_id, joined_at) VALUES (?, ?, ?)', [cid, k.id, iso(start)]);
        for (let w = 1; w <= 5; w++) db.run('INSERT INTO class_periods (id, class_id, weekday, starts, ends, room) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), cid, w, PERIODS[period]![0], PERIODS[period]![1], t.room]);

        const s = SUBJECTS[subject]!;
        for (let n = 0; n < 6; n++) {
          const back = 70 - n * 12 - ((ci * 4 + period) % 6) * 2;
          const due = dueAt(now - back * D, false);
          const posted = due - 6 * D;
          const [title, prompt] = s.work[n % s.work.length]!;
          const aid = randomUUID();
          const drift = s.drift * (n / 5);
          db.run("INSERT INTO assignments (id, class_id, title, kind, questions, ai_mode, due_at, status, published_at, created_at) VALUES (?, ?, ?, 'homework', ?, 'hints', ?, 'published', ?, ?)", [aid, cid, `${title} ${Math.floor(n / s.work.length) + 1}`, JSON.stringify([{ id: 'q1', type: 'long', prompt, points: 10, answer: '' }]), iso(due), iso(posted), iso(posted)]);
          for (const k of kids) {
            db.run("INSERT INTO assignment_targets (assignment_id, student_id, reason, assigned_at) VALUES (?, ?, 'class', ?)", [aid, k.id, iso(posted)]);
            if (due > now || rnd() > k.care + 0.03) continue;
            const at = due + (rnd() < 0.07 ? 20 * H * rnd() : -rnd() * 2 * D);
            const sub = randomUUID();
            db.run('INSERT INTO submissions (id, assignment_id, student_id, answers, started_at, submitted_at) VALUES (?, ?, ?, ?, ?, ?)', [sub, aid, k.id, '{"q1":"My answer is in my notebook, and I handed the page in during class."}', iso(at - H), iso(at)]);
            const p = Math.round(clamp(s.level + drift + k.skill + bell(14), 28, 100));
            db.run("INSERT INTO grades (submission_id, work_score, work_max, work_detail, ai_score, ai_detail, final_percent, status, updated_at) VALUES (?, ?, 10, ?, NULL, '[]', ?, 'reviewed', ?)", [sub, p / 10, JSON.stringify([{ questionId: 'q1', earned: p / 10, max: 10, note: '', needsReview: false }]), p, iso(Math.min(now, at + D))]);
          }
        }
        // Attendance dips on Mondays and Fridays, and a little more as the holidays come closer.
        // Two teachers still have to take it today.
        for (let back = 56; back >= (name === 'Science 9B' || name === 'French 10' ? 1 : 0); back--) {
          const day = ymd(now - back * D);
          const wd = weekday(day);
          if (wd > 5) continue;
          const away = 0.025 + (wd === 1 || wd === 5 ? 0.02 : 0) + (56 - back) * 0.0004;
          for (const k of kids) {
            const r = rnd();
            const miss = away + (1 - k.care) * 0.35;
            db.run('INSERT INTO attendance (class_id, student_id, date, status, note, marked_by, marked_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [cid, k.id, day, r < miss ? 'absent' : r < miss + 0.03 ? 'late' : 'present', '', t.id, iso(Math.min(now, now - back * D))]);
          }
        }
      });
    });
    // Next term’s geography: two sections with a teacher, still waiting for students and times.
    for (const [name, also] of [['Geography 9A', 'History'], ['Geography 9B', 'French']] as const) addClass(name, 'Geography', 9, staff.find((t) => t.subject === also)!.id);
    // Two days off that are always still to come, whenever the demo is opened.
    let pd = ymd(now + 23 * D);
    while (weekday(pd) !== 5) pd = ymd(Date.parse(`${pd}T12:00:00Z`) + D);
    db.run("INSERT INTO no_school (id, school_id, name, starts_on, ends_on) VALUES (?, ?, 'Staff learning day', ?, ?)", [randomUUID(), school, pd, pd]);
  });
}
