// Round 12 helpers: parent languages, the school AI policy, staff guides and class list sync.
// Everything here is pure so it can be tested without a database.
import type { AiMode, DigestView, StudentTool } from '../shared';
import { splitCsv } from './schools';

// ---------- home languages ----------

export interface Language {
  code: string;
  name: string;
  /** Translated without an AI key (fixed phrases only). Others need the school's AI. */
  builtIn: boolean;
  rtl?: boolean;
}
export const LANGUAGES: Language[] = [
  { code: 'en', name: 'English', builtIn: true },
  { code: 'fr', name: 'Français', builtIn: true },
  { code: 'es', name: 'Español', builtIn: true },
  { code: 'zh', name: '中文 (简体)', builtIn: true },
  { code: 'ar', name: 'العربية', builtIn: false, rtl: true },
  { code: 'pa', name: 'ਪੰਜਾਬੀ', builtIn: false },
  { code: 'ur', name: 'اردو', builtIn: false, rtl: true },
  { code: 'tl', name: 'Tagalog', builtIn: false },
  { code: 'pt', name: 'Português', builtIn: false },
  { code: 'uk', name: 'Українська', builtIn: false },
  { code: 'ta', name: 'தமிழ்', builtIn: false },
  { code: 'so', name: 'Soomaali', builtIn: false },
];
export const languageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code;

type Rule = [RegExp, (...m: string[]) => string];
type Table = { rules: Rule[]; worth: string; with: string; footer: string };

/** Phrase tables for the sentences the weekly summary is built from. Names, titles and teacher comments stay as written. */
const TABLES: Record<string, Table> = {
  fr: {
    worth: 'Bon à savoir',
    with: 'avec',
    footer: 'Vous recevez ce message parce que vous êtes lié à cet élève dans TeachAID. Vous pouvez désactiver ces courriels dans les paramètres.',
    rules: [
      [/^(.+)'s week at school: week of (.+)$/, (n, w) => `La semaine de ${n} à l'école : semaine du ${w}`],
      [/^(.+) turned in (\d+) pieces? of work this week, and has (\d+) missing\.$/, (n, a, b) => `${n} a remis ${a} travail(s) cette semaine, et ${b} travail(s) manque(nt).`],
      [/^(.+) turned in everything that was due this week \((\d+) pieces? of work\)\.$/, (n, a) => `${n} a remis tout ce qui était dû cette semaine (${a} travail(s)).`],
      [/^A quiet week for (.+): nothing was due\.$/, (n) => `Une semaine calme pour ${n} : rien n'était à remettre.`],
      [/^Average: (.+)\.$/, (a) => `Moyenne : ${a}.`],
      [/^Graded: (.+), (\d+)% \(AI use (\d+)\/100\)\.(.*)$/, (t, p, ai, rest) => `Corrigé : ${t}, ${p} % (usage de l'IA ${ai}/100).${rest.replace(' Teacher: ', ' Enseignant·e : ')}`],
      [/^Graded: (.+), (\d+)%\.(.*)$/, (t, p, rest) => `Corrigé : ${t}, ${p} %.${rest.replace(' Teacher: ', ' Enseignant·e : ')}`],
      [/^Missing: (.+)\.$/, (t) => `Manquant : ${t}.`],
      [/^Coming up: (.+), test on (.+)\.$/, (t, d) => `À venir : ${t}, examen le ${d}.`],
      [/^Coming up: (.+), due (.+)\.$/, (t, d) => `À venir : ${t}, à remettre le ${d}.`],
      [/^AI tutor: asked (\d+) questions? to understand the work, and tried to get answers (\d+) times? \(the tutor refused\)\.$/, (a, b) => `Tuteur IA : a posé ${a} question(s) pour comprendre le travail, et a essayé d'obtenir les réponses ${b} fois (le tuteur a refusé).`],
      [/^AI tutor: asked (\d+) questions? to understand the work\.$/, (a) => `Tuteur IA : a posé ${a} question(s) pour comprendre le travail.`],
      [/^(.+) has studied (\d+) school days in a row\.$/, (n, d) => `${n} a étudié ${d} jours d'école de suite.`],
      [/^New badge: (.+)\.$/, (b) => `Nouveau badge : ${b}.`],
      [/^A good conversation starter: ask (.+) about (.+)\.$/, (n, t) => `Pour lancer la conversation : demandez à ${n} de vous parler de ${t}.`],
      [/^A good conversation starter: ask (.+) what they learned from their latest graded work\.$/, (n) => `Pour lancer la conversation : demandez à ${n} ce qu'il ou elle a appris de son dernier travail corrigé.`],
    ],
  },
  es: {
    worth: 'Para tener en cuenta',
    with: 'con',
    footer: 'Recibe este mensaje porque está vinculado a este estudiante en TeachAID. Puede desactivar estos correos en Configuración.',
    rules: [
      [/^(.+)'s week at school: week of (.+)$/, (n, w) => `La semana escolar de ${n}: semana del ${w}`],
      [/^(.+) turned in (\d+) pieces? of work this week, and has (\d+) missing\.$/, (n, a, b) => `${n} entregó ${a} trabajo(s) esta semana y tiene ${b} pendiente(s).`],
      [/^(.+) turned in everything that was due this week \((\d+) pieces? of work\)\.$/, (n, a) => `${n} entregó todo lo que tocaba esta semana (${a} trabajo(s)).`],
      [/^A quiet week for (.+): nothing was due\.$/, (n) => `Una semana tranquila para ${n}: no había entregas.`],
      [/^Average: (.+)\.$/, (a) => `Promedio: ${a}.`],
      [/^Graded: (.+), (\d+)% \(AI use (\d+)\/100\)\.(.*)$/, (t, p, ai, rest) => `Calificado: ${t}, ${p} % (uso de IA ${ai}/100).${rest.replace(' Teacher: ', ' Docente: ')}`],
      [/^Graded: (.+), (\d+)%\.(.*)$/, (t, p, rest) => `Calificado: ${t}, ${p} %.${rest.replace(' Teacher: ', ' Docente: ')}`],
      [/^Missing: (.+)\.$/, (t) => `Pendiente: ${t}.`],
      [/^Coming up: (.+), test on (.+)\.$/, (t, d) => `Próximamente: ${t}, examen el ${d}.`],
      [/^Coming up: (.+), due (.+)\.$/, (t, d) => `Próximamente: ${t}, entrega el ${d}.`],
      [/^AI tutor: asked (\d+) questions? to understand the work, and tried to get answers (\d+) times? \(the tutor refused\)\.$/, (a, b) => `Tutor de IA: hizo ${a} pregunta(s) para entender el trabajo e intentó obtener respuestas ${b} vez/veces (el tutor se negó).`],
      [/^AI tutor: asked (\d+) questions? to understand the work\.$/, (a) => `Tutor de IA: hizo ${a} pregunta(s) para entender el trabajo.`],
      [/^(.+) has studied (\d+) school days in a row\.$/, (n, d) => `${n} ha estudiado ${d} días escolares seguidos.`],
      [/^New badge: (.+)\.$/, (b) => `Nueva insignia: ${b}.`],
      [/^A good conversation starter: ask (.+) about (.+)\.$/, (n, t) => `Para empezar a conversar: pregúntele a ${n} sobre ${t}.`],
      [/^A good conversation starter: ask (.+) what they learned from their latest graded work\.$/, (n) => `Para empezar a conversar: pregúntele a ${n} qué aprendió de su último trabajo calificado.`],
    ],
  },
  zh: {
    worth: '值得了解',
    with: '—',
    footer: '您收到此消息是因为您在 TeachAID 中与该学生关联。您可以在“设置”中关闭这些邮件。',
    rules: [
      [/^(.+)'s week at school: week of (.+)$/, (n, w) => `${n}本周在校情况：${w}这一周`],
      [/^(.+) turned in (\d+) pieces? of work this week, and has (\d+) missing\.$/, (n, a, b) => `${n}本周交了 ${a} 份作业，还有 ${b} 份未交。`],
      [/^(.+) turned in everything that was due this week \((\d+) pieces? of work\)\.$/, (n, a) => `${n}本周按时交齐了所有作业（共 ${a} 份）。`],
      [/^A quiet week for (.+): nothing was due\.$/, (n) => `${n}本周比较轻松：没有需要交的作业。`],
      [/^Average: (.+)\.$/, (a) => `平均成绩：${a}。`],
      [/^Graded: (.+), (\d+)% \(AI use (\d+)\/100\)\.(.*)$/, (t, p, ai, rest) => `已评分：${t}，${p}%（AI 使用 ${ai}/100）。${rest.replace(' Teacher: ', ' 老师评语：')}`],
      [/^Graded: (.+), (\d+)%\.(.*)$/, (t, p, rest) => `已评分：${t}，${p}%。${rest.replace(' Teacher: ', ' 老师评语：')}`],
      [/^Missing: (.+)\.$/, (t) => `未交：${t}。`],
      [/^Coming up: (.+), test on (.+)\.$/, (t, d) => `即将到来：${t}，考试日期 ${d}。`],
      [/^Coming up: (.+), due (.+)\.$/, (t, d) => `即将到来：${t}，截止日期 ${d}。`],
      [/^AI tutor: asked (\d+) questions? to understand the work, and tried to get answers (\d+) times? \(the tutor refused\)\.$/, (a, b) => `AI 辅导：为理解作业提了 ${a} 个问题，并有 ${b} 次试图直接要答案（辅导老师拒绝了）。`],
      [/^AI tutor: asked (\d+) questions? to understand the work\.$/, (a) => `AI 辅导：为理解作业提了 ${a} 个问题。`],
      [/^(.+) has studied (\d+) school days in a row\.$/, (n, d) => `${n}已连续学习 ${d} 个上学日。`],
      [/^New badge: (.+)\.$/, (b) => `新徽章：${b}。`],
      [/^A good conversation starter: ask (.+) about (.+)\.$/, (n, t) => `聊天话题：问问${n}关于“${t}”的情况。`],
      [/^A good conversation starter: ask (.+) what they learned from their latest graded work\.$/, (n) => `聊天话题：问问${n}从最近批改的作业中学到了什么。`],
    ],
  },
};

const translateLine = (t: Table, line: string) => {
  for (const [re, fn] of t.rules) {
    const m = re.exec(line);
    if (m) return fn(...m.slice(1));
  }
  return line;
};

/** Translates a weekly summary with the built-in phrase tables. Returns null when the language needs the school's AI. */
export function translateDigestBuiltIn(d: DigestView, lang: string): DigestView | null {
  if (lang === 'en') return d;
  const t = TABLES[lang];
  if (!t) return null;
  const sections = d.sections.map((s) => ({
    title: s.title === 'Worth knowing' ? t.worth : s.title.replace(/ with /, ` ${t.with} `),
    lines: s.lines.map((l) => translateLine(t, l)),
  }));
  const subject = translateLine(t, d.subject);
  const headline = translateLine(t, d.headline);
  const text = [subject, '', headline, '', ...sections.flatMap((s) => [s.title, ...s.lines.map((l) => `  • ${l}`), '']), t.footer].join('\n');
  return { ...d, subject, headline, sections, text };
}

export const TRANSLATE_PROMPT = (language: string) =>
  `Translate this school progress summary for a parent into ${language}. Keep names, class names, assignment titles, numbers and percentages exactly as they are. Translate teacher comments too. Reply with JSON only, the same shape: {"subject": "...", "headline": "...", "sections": [{"title": "...", "lines": ["..."]}]}.`;

// ---------- school AI policy ----------

export interface AiPolicyDefaults {
  /** Default AI mode for homework and practice. Tests always start with AI off. */
  mode: AiMode;
  maxMessages: number;
  /** Share of the grade that comes from using AI well. */
  aiWeight: number;
  blockedTopics: string[];
  tools: StudentTool[];
  showThinking: boolean;
  oralCheck: boolean;
  selfStudy: boolean;
  /** Free text the school adds, e.g. "Cite AI help in a footnote." */
  notes: string;
}
export const DEFAULT_POLICY: AiPolicyDefaults = {
  mode: 'hints',
  maxMessages: 30,
  aiWeight: 20,
  blockedTopics: [],
  tools: ['whiteboard', 'graph', 'equation'],
  showThinking: false,
  oralCheck: false,
  selfStudy: true,
  notes: '',
};

export function cleanPolicy(raw: unknown): AiPolicyDefaults {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const modes: AiMode[] = ['off', 'hints', 'tutor', 'open'];
  const tools: StudentTool[] = ['whiteboard', 'graph', 'equation'];
  const n = (v: unknown, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : d);
  return {
    mode: modes.includes(r.mode as AiMode) ? (r.mode as AiMode) : DEFAULT_POLICY.mode,
    maxMessages: n(r.maxMessages, DEFAULT_POLICY.maxMessages, 1, 500),
    aiWeight: n(r.aiWeight, DEFAULT_POLICY.aiWeight, 0, 100),
    blockedTopics: (Array.isArray(r.blockedTopics) ? r.blockedTopics : String(r.blockedTopics ?? '').split(','))
      .map((x) => String(x).trim())
      .filter(Boolean)
      .slice(0, 30)
      .map((x) => x.slice(0, 60)),
    tools: Array.isArray(r.tools) ? (r.tools as unknown[]).map(String).filter((x): x is StudentTool => tools.includes(x as StudentTool)) : DEFAULT_POLICY.tools,
    showThinking: r.showThinking === true,
    oralCheck: r.oralCheck === true,
    selfStudy: r.selfStudy !== false,
    notes: String(r.notes ?? '').slice(0, 2000),
  };
}

const MODE_TEXT: Record<AiMode, string> = {
  off: 'Students do the work without the AI tutor unless a teacher turns it on for an assignment.',
  hints: 'The AI tutor gives hints and asks questions. It never gives answers or checks whether an answer is right.',
  tutor: 'The AI tutor explains ideas and works through examples that are different from the assigned questions. It never gives answers to assigned work.',
  open: 'The AI tutor can help freely with research and drafting, and every chat is saved for the teacher.',
};
const TOOL_NAMES: Record<StudentTool, string> = { whiteboard: 'a whiteboard', graph: 'a graphing calculator', equation: 'an equation editor' };

/** The school's AI policy written out for students and parents. */
export function policyText(p: AiPolicyDefaults, schoolName: string): string {
  const lines = [
    `# How ${schoolName} uses AI`,
    '',
    'TeachAID has a built-in AI tutor. It is there to help students learn, not to do the work for them.',
    '',
    '## On homework and practice',
    `- ${MODE_TEXT[p.mode]}`,
    `- Each assignment allows up to ${p.maxMessages} messages to the tutor.`,
    p.aiWeight
      ? `- ${p.aiWeight}% of each assignment's grade is for using AI well: asking real questions, trying first, and not asking for answers.`
      : '- How students use AI does not count toward their grade.',
    p.blockedTopics.length ? `- The tutor will not discuss: ${p.blockedTopics.join(', ')}.` : '',
    p.tools.length ? `- Students can use ${p.tools.map((t) => TOOL_NAMES[t]).join(', ')} and show it to the tutor. The tutor never marks it.` : '',
    p.showThinking ? '- Students show their thinking for each answer, not just the final answer.' : '',
    p.oralCheck ? '- After turning work in, students may be asked to explain a few answers out loud.' : '',
    '',
    '## On tests',
    '- The AI tutor is off unless the teacher turns it on.',
    '- Answers and explanations open only after the due date has passed for everyone, and the work is graded.',
    '',
    '## Always',
    '- Teachers can read every tutor chat, live. Parents see a weekly summary, not the chats.',
    '- Students who try to get answers are told no, and the teacher sees it.',
    p.selfStudy ? '- Students can use the AI tutor to study any time. It refuses to help with work that is still open.' : '- The AI tutor is turned off outside assignments.',
    p.notes.trim() ? '' : '',
    p.notes.trim() ? '## From the school' : '',
    p.notes.trim() ? p.notes.trim() : '',
  ];
  return lines.filter((l, i, a) => l !== '' || (a[i - 1] ?? '') !== '').join('\n').trim();
}

// ---------- staff guides ----------

export interface Guide {
  id: string;
  title: string;
  minutes: number;
  for: 'teachers' | 'admins' | 'everyone';
  body: string;
}
export const GUIDES: Guide[] = [
  {
    id: 'first-class',
    title: 'Set up your first class',
    minutes: 3,
    for: 'teachers',
    body: `1. On **Home**, type a class name and subject and choose **Create**.
2. Open the class and go to **Students**. Paste your class list (name and email, one per line) and choose **Preview**, then **Import**. Copy the temporary passwords before you leave the page.
3. Or share the **join code** shown on the class card. Students sign up with it.
4. Under **Term marks**, check the mark categories (for example Knowledge, Thinking, Communication, Application) and their weights.`,
  },
  {
    id: 'first-assignment',
    title: 'Post an assignment with the right AI rules',
    minutes: 4,
    for: 'teachers',
    body: `1. In a class, open **Assignments** and choose **New assignment**.
2. Add questions. For written answers, add a model answer or attach a rubric so grading can help you.
3. Pick the **AI tutor** level. *Hints only* is a good start: the tutor asks questions and never gives answers.
4. Set the due date. To post later, set **Post at**. Choose **Post to class**.
5. The tutor follows your school's AI policy unless you change it here.`,
  },
  {
    id: 'live-monitor',
    title: 'Watch tutor chats live',
    minutes: 2,
    for: 'teachers',
    body: `- **Live monitor** in each class shows every open tutor chat. Red flags mean a student asked for answers or tried to trick the tutor.
- Open a chat to read it and send the student a note. You can pause the tutor for one student.
- The tutor's style (encouraging, strict, coach) and your extra rules are set at the top of the same tab.`,
  },
  {
    id: 'grading',
    title: 'Grade faster with suggestions',
    minutes: 3,
    for: 'teachers',
    body: `1. Open an assignment. If written answers are waiting, the **Grading assistant** card suggests points and feedback for each.
2. Change any suggestion, then **Release all**. Nothing reaches students until you release it.
3. In the **Gradebook**, tick students to extend, excuse or remind several at once.
4. Answers and explanations open for students only after the due date has passed for everyone.`,
  },
  {
    id: 'accommodations',
    title: 'Set accommodations once',
    minutes: 2,
    for: 'teachers',
    body: `- Open a student from **Students** and choose **Accommodations**. Extra time, extra days, fewer choices or more tutor messages then apply to every assignment on their own.
- Substitutes see accommodations on the **Today** tab, without seeing grades.`,
  },
  {
    id: 'parents',
    title: 'Connect with parents',
    minutes: 3,
    for: 'teachers',
    body: `- Students make a one-time **parent code** under *My progress*. Parents sign up with it and see grades, comments and due dates, never tutor chats.
- Parents get a weekly summary on Fridays, in the language they choose.
- Open **Interviews** to offer parent-teacher interview times. Parents book them; you get a notification for each booking.
- Use **Forms** for permission slips and fees. You can see who has signed, said no or paid.`,
  },
  {
    id: 'admin-setup',
    title: 'School setup checklist for admins',
    minutes: 5,
    for: 'admins',
    body: `1. **School, then Settings**: add the school's AI key (Claude or OpenAI) and set a monthly budget and a daily message limit per student.
2. **AI policy**: choose the default tutor level, message limit and AI-use weight. The written policy is shared with students and parents.
3. **Sign-in**: turn on Google or Microsoft sign-in and limit it to your school's email domain.
4. **School, then Settings, then Class lists**: connect your student information system's export so classes stay up to date every night.
5. **Check-ins**: choose the counsellor who reads student check-ins, or leave them off.`,
  },
  {
    id: 'announcements',
    title: 'Send announcements',
    minutes: 1,
    for: 'admins',
    body: `- Open **Announcements**. Choose who it is for: everyone, students, parents or staff, and narrow it to grades or classes.
- Pinned announcements stay at the top of everyone's home page until they expire.
- Teachers can send announcements to their own classes.`,
  },
];

// ---------- class list sync ----------

export interface SisRow {
  line: number;
  classCode: string;
  className: string;
  teacherEmail: string;
  studentEmail: string;
  studentName: string;
  error: string | null;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Reads a student information system export: one row per student per class.
 * Headers can be named in the usual ways (OneRoster-style or a plain export): class code, class name, teacher email, student email, student name or first/last.
 */
export function parseSisFeed(text: string): SisRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const head = splitCsv(lines[0]!).map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const idx = {
    code: col('classcode', 'coursecode', 'sectioncode', 'classsourcedid', 'section', 'class'),
    cname: col('classname', 'coursename', 'title', 'classtitle'),
    teacher: col('teacheremail', 'teacher', 'instructoremail'),
    email: col('studentemail', 'email', 'useremail'),
    name: col('studentname', 'name', 'fullname'),
    first: col('firstname', 'givenname', 'first'),
    last: col('lastname', 'familyname', 'surname', 'last'),
  };
  return lines.slice(1).map((l, i) => {
    const c = splitCsv(l);
    const get = (n: number) => (n >= 0 ? (c[n] ?? '').trim() : '');
    const name = get(idx.name) || [get(idx.first), get(idx.last)].filter(Boolean).join(' ');
    const row: SisRow = {
      line: i + 2,
      classCode: get(idx.code).toUpperCase(),
      className: get(idx.cname),
      teacherEmail: get(idx.teacher).toLowerCase(),
      studentEmail: get(idx.email).toLowerCase(),
      studentName: name.slice(0, 80),
      error: null,
    };
    if (!row.classCode) row.error = 'No class code';
    else if (!EMAIL.test(row.studentEmail)) row.error = 'Student email is missing or not valid';
    else if (!row.studentName) row.error = 'No student name';
    return row;
  });
}

export interface SyncChange {
  kind: 'create_student' | 'enroll' | 'unenroll' | 'unknown_class' | 'error';
  classCode: string;
  className: string;
  studentEmail: string;
  studentName: string;
  detail: string;
}

/**
 * Compares the feed with the school's classes. Only classes that appear in the feed are changed:
 * students in the feed are added, and students missing from the feed are taken out of that class (their work is kept).
 */
export function planSync(
  rows: SisRow[],
  classes: { id: string; code: string; name: string; students: { id: string; email: string; name: string }[] }[],
  existingStudents: Map<string, { id: string; schoolOk: boolean; role: string }>,
): SyncChange[] {
  const out: SyncChange[] = [];
  const byCode = new Map(classes.map((k) => [k.code.toUpperCase(), k]));
  const feedByClass = new Map<string, SisRow[]>();
  for (const r of rows) {
    if (r.error) {
      out.push({ kind: 'error', classCode: r.classCode, className: r.className, studentEmail: r.studentEmail, studentName: r.studentName, detail: `Line ${r.line}: ${r.error}` });
      continue;
    }
    if (!feedByClass.has(r.classCode)) feedByClass.set(r.classCode, []);
    feedByClass.get(r.classCode)!.push(r);
  }
  const created = new Set<string>();
  for (const [code, list] of feedByClass) {
    const k = byCode.get(code);
    if (!k) {
      out.push({ kind: 'unknown_class', classCode: code, className: list[0]!.className, studentEmail: '', studentName: '', detail: `${list.length} students. Set this code on a class to sync it.` });
      continue;
    }
    const inClass = new Set(k.students.map((s) => s.email.toLowerCase()));
    const inFeed = new Set(list.map((r) => r.studentEmail));
    for (const r of list) {
      if (inClass.has(r.studentEmail)) continue;
      const ex = existingStudents.get(r.studentEmail);
      if (ex && (!ex.schoolOk || ex.role !== 'student')) {
        out.push({ kind: 'error', classCode: code, className: k.name, studentEmail: r.studentEmail, studentName: r.studentName, detail: ex.schoolOk ? 'This email belongs to a staff or parent account' : 'Has an account at another school' });
        continue;
      }
      if (!ex && !created.has(r.studentEmail)) {
        created.add(r.studentEmail);
        out.push({ kind: 'create_student', classCode: code, className: k.name, studentEmail: r.studentEmail, studentName: r.studentName, detail: 'New account' });
      }
      out.push({ kind: 'enroll', classCode: code, className: k.name, studentEmail: r.studentEmail, studentName: r.studentName, detail: 'Added to class' });
    }
    for (const s of k.students) if (!inFeed.has(s.email.toLowerCase())) out.push({ kind: 'unenroll', classCode: code, className: k.name, studentEmail: s.email, studentName: s.name, detail: 'No longer in this class in the school system. Their work is kept.' });
  }
  return out;
}

// ---------- interviews ----------

/** Wall-clock slot starts (HH:MM) from a start time to an end time. */
export function slotTimes(from: string, to: string, minutes: number, gap = 0): string[] {
  const m = (s: string) => {
    const [h, mm] = s.split(':').map(Number);
    return (h ?? 0) * 60 + (mm ?? 0);
  };
  const out: string[] = [];
  for (let t = m(from); t + minutes <= m(to) && out.length < 60; t += minutes + gap) out.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  return out;
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
