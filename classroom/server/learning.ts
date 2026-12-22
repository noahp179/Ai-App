// Learning features built on curriculum expectations: sample expectation sets, question generators
// with fresh numbers (for practice from mistakes and the assignment co-pilot), the learning map,
// and class insights. Everything here works without an AI key; with one, the server asks the model
// for drafts in other subjects.
import type { Question } from '../shared';

export interface Expectation {
  code: string;
  strand: string;
  description: string;
}
export interface Course {
  code: string;
  name: string;
  note: string;
  expectations: Expectation[];
}

/**
 * Sample expectations in the style of the Ontario curriculum, written for the demo. Schools import the
 * official expectations for their courses from the Ministry's Curriculum and Resources site.
 */
export const SAMPLE_COURSES: Course[] = [
  {
    code: 'MATH10-SAMPLE',
    name: 'Grade 10 Math (sample, Ontario-style)',
    note: 'Sample expectations for the demo. Import the official list for real courses.',
    expectations: [
      { code: 'A1.1', strand: 'Linear systems', description: 'Solve systems of two linear equations in two variables by substitution and by elimination.' },
      { code: 'A1.2', strand: 'Linear systems', description: 'Solve problems that can be modelled with a system of two linear equations.' },
      { code: 'A2.1', strand: 'Analytic geometry', description: 'Determine the slope of a line through two given points.' },
      { code: 'A2.2', strand: 'Analytic geometry', description: 'Identify the slope and y-intercept of a line from its equation in the form y = mx + b.' },
      { code: 'A2.3', strand: 'Analytic geometry', description: 'Solve first-degree equations in one variable.' },
      { code: 'B1.1', strand: 'Quadratic relations', description: 'Factor trinomials of the form x^2 + bx + c.' },
      { code: 'B1.2', strand: 'Quadratic relations', description: 'Solve quadratic equations by factoring.' },
      { code: 'B1.3', strand: 'Quadratic relations', description: 'Use the discriminant to determine the number of real roots of a quadratic equation.' },
      { code: 'B1.4', strand: 'Quadratic relations', description: 'Solve problems arising from a realistic situation represented by a quadratic relation.' },
      { code: 'C1.1', strand: 'Trigonometry', description: 'Determine the measures of sides in right triangles using the primary trigonometric ratios.' },
    ],
  },
  {
    code: 'SCI10-SAMPLE',
    name: 'Grade 10 Science (sample, Ontario-style)',
    note: 'Sample expectations for the demo. Import the official list for real courses.',
    expectations: [
      { code: 'B1.1', strand: 'Cells and systems', description: 'Describe the structure and function of plant and animal cell organelles.' },
      { code: 'B1.2', strand: 'Cells and systems', description: 'Use a microscope correctly and calculate total magnification.' },
      { code: 'B2.1', strand: 'Plants', description: 'Explain photosynthesis, including its raw materials, products and where it happens.' },
      { code: 'B2.2', strand: 'Plants', description: 'Investigate factors that affect the rate of photosynthesis and explain the results.' },
      { code: 'B2.3', strand: 'Plants', description: 'Describe how leaves are adapted for gas exchange and capturing light.' },
      { code: 'C1.1', strand: 'Chemistry', description: 'Describe the structure of the atom and relate it to the periodic table.' },
      { code: 'C1.2', strand: 'Chemistry', description: 'Balance chemical equations and explain the law of conservation of mass.' },
      { code: 'C1.3', strand: 'Chemistry', description: 'Use the mole concept to relate mass, molar mass and amount of substance.' },
    ],
  },
];

/** Parses pasted expectations: one per line, "CODE description", with optional "## Strand" headings. */
export function parseExpectations(text: string): Expectation[] {
  const out: Expectation[] = [];
  let strand = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.match(/^#+\s*(.+)$/) ?? line.match(/^strand\s*[:-]\s*(.+)$/i);
    if (head) {
      strand = head[1]!.trim();
      continue;
    }
    const m = line.match(/^([A-Z]{1,3}\d{1,2}(?:\.\d{1,2})?)[\s.:\-–]+(.{4,})$/);
    if (m) out.push({ code: m[1]!, strand, description: m[2]!.trim() });
  }
  return out;
}

// ---------- question generators ----------

type Rand = () => number;
export function seededRandom(seed: string): Rand {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: Rand, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const nz = (r: Rand, lo: number, hi: number) => {
  let v = 0;
  while (v === 0) v = int(r, lo, hi);
  return v;
};
const signed = (n: number) => (n < 0 ? `− ${Math.abs(n)}` : `+ ${n}`);
const term = (coef: number, v: string) => (coef === 1 ? v : coef === -1 ? `−${v}` : `${coef}${v}`);
/** "+ 3x", "− x": a middle term with its sign. */
const mid = (coef: number, v: string) => `${coef < 0 ? '−' : '+'} ${Math.abs(coef) === 1 ? '' : Math.abs(coef)}${v}`;

type Gen = (r: Rand, id: string) => Question;

/** Generators for skills where fresh numbers make a genuinely new question. Keyed by sample expectation code. */
const MATH_GENERATORS: Record<string, Gen> = {
  'A1.1': (r, id) => {
    const x = int(r, 1, 9);
    const y = int(r, 1, 9);
    const a = int(r, 2, 4);
    const s = x + y;
    const d = a * x - y;
    return {
      id,
      type: 'numeric',
      prompt: `Solve the system x + y = ${s} and ${a}x − y = ${d}. What is x?`,
      answer: String(x),
      points: 2,
      skills: ['A1.1'],
      explanation: `Add the equations so y cancels: ${a + 1}x = ${s + d}, so x = ${x}. Then y = ${s} − ${x} = ${y}.`,
    };
  },
  'A1.2': (r, id) => {
    const pa = int(r, 9, 15);
    const ps = int(r, 4, pa - 2);
    const a = int(r, 3, 12);
    const st = int(r, 3, 12);
    const n = a + st;
    const total = pa * a + ps * st;
    return {
      id,
      type: 'numeric',
      prompt: `Adult tickets cost $${pa} and student tickets cost $${ps}. A group bought ${n} tickets for $${total}. How many adult tickets did they buy?`,
      answer: String(a),
      points: 2,
      skills: ['A1.2', 'A1.1'],
      explanation: `Let a be adult and s student tickets. a + s = ${n} and ${pa}a + ${ps}s = ${total}. Substitute s = ${n} − a: ${pa - ps}a + ${ps * n} = ${total}, so a = ${a}.`,
    };
  },
  'A2.1': (r, id) => {
    const x1 = int(r, -4, 3);
    const y1 = int(r, -5, 5);
    const m = nz(r, -4, 4);
    const dx = int(r, 1, 4);
    const x2 = x1 + dx;
    const y2 = y1 + m * dx;
    return {
      id,
      type: 'numeric',
      prompt: `What is the slope of the line through (${x1}, ${y1}) and (${x2}, ${y2})?`,
      answer: String(m),
      points: 2,
      skills: ['A2.1'],
      explanation: `Slope = (change in y) ÷ (change in x) = (${y2} − ${y1}) ÷ (${x2} − ${x1}) = ${m * dx} ÷ ${dx} = ${m}.`,
    };
  },
  'A2.2': (r, id) => {
    const b = nz(r, -6, 6);
    const m = nz(r, -5, 5);
    const right = `y = ${term(m, 'x')} ${signed(b)}`;
    const wrong = [`y = ${term(b, 'x')} ${signed(m)}`, `y = ${term(m, 'x')} ${signed(-b)}`, `y = ${term(m === -1 ? 2 : m + 1, 'x')} ${signed(b)}`];
    const choices = [...new Set([right, ...wrong])].sort(() => r() - 0.5);
    return {
      id,
      type: 'mc',
      prompt: `Which equation has a slope of ${m} and a y-intercept of ${b}?`,
      choices,
      answer: right,
      points: 2,
      skills: ['A2.2'],
      explanation: `In y = mx + b, m is the slope and b is the y-intercept, so the line is ${right}.`,
    };
  },
  'A2.3': (r, id) => {
    const a = int(r, 2, 7);
    const x = int(r, -6, 9);
    const b = nz(r, -12, 12);
    const c = a * x + b;
    return {
      id,
      type: 'numeric',
      prompt: `Solve for x: ${a}x ${signed(b)} = ${c}`,
      answer: String(x),
      points: 2,
      skills: ['A2.3'],
      explanation: `${b > 0 ? 'Subtract' : 'Add'} ${Math.abs(b)} on both sides: ${a}x = ${c - b}. Divide by ${a}: x = ${x}.`,
    };
  },
  'B1.1': (r, id) => {
    const p = nz(r, -7, 7);
    let q = nz(r, -7, 7);
    if (q === p) q = q === 7 ? 5 : q + 1;
    if (q === 0) q = 2;
    if (p + q === 0) q = q === 7 ? 6 : q + 1;
    const b = p + q;
    const c = p * q;
    const f = (n: number) => `(x ${signed(n)})`;
    const right = `${f(p)}${f(q)}`;
    const wrong = [`${f(-p)}${f(-q)}`, `${f(p)}${f(-q)}`, `${f(-p)}${f(q)}`].filter((w) => w !== right);
    return {
      id,
      type: 'mc',
      prompt: `Factor fully: x^2 ${mid(b, 'x')} ${signed(c)}`,
      choices: [...new Set([right, ...wrong])].sort(() => r() - 0.5),
      answer: right,
      points: 2,
      skills: ['B1.1'],
      explanation: `Find two numbers that multiply to ${c} and add to ${b}: ${p} and ${q}. So it factors as ${right}.`,
    };
  },
  'B1.2': (r, id) => {
    const p = int(r, 2, 9);
    let q = nz(r, -9, -1);
    if (q === -p) q = q === -1 ? -2 : q + 1;
    const b = -(p + q);
    const c = p * q;
    return {
      id,
      type: 'numeric',
      prompt: `Solve x^2 ${mid(b, 'x')} ${signed(c)} = 0. What is the positive solution?`,
      answer: String(p),
      points: 2,
      skills: ['B1.2', 'B1.1'],
      explanation: `Factor: (x − ${p})(x ${signed(-q)}) = 0, so x = ${p} or x = ${q}. The positive solution is ${p}.`,
    };
  },
  'B1.3': (r, id) => {
    const a = int(r, 1, 4);
    const b = nz(r, -8, 8);
    const c = nz(r, -9, 9);
    const d = b * b - 4 * a * c;
    return {
      id,
      type: 'numeric',
      prompt: `What is the value of the discriminant of ${a === 1 ? '' : a}x^2 ${mid(b, 'x')} ${signed(c)} = 0?`,
      answer: String(d),
      points: 2,
      skills: ['B1.3'],
      explanation: `b^2 − 4ac = (${b})^2 − 4(${a})(${c}) = ${b * b} ${signed(-4 * a * c)} = ${d}. ${d > 0 ? 'Positive, so two real roots.' : d === 0 ? 'Zero, so one real root.' : 'Negative, so no real roots.'}`,
    };
  },
  'B1.4': (r, id) => {
    const v = int(r, 2, 8) * 5;
    const t = v / 5;
    return {
      id,
      type: 'numeric',
      prompt: `A ball's height in metres is h = −5t^2 + ${v}t. After how many seconds does it land?`,
      answer: String(t),
      points: 2,
      skills: ['B1.4', 'B1.2'],
      explanation: `It lands when h = 0: −5t(t − ${t}) = 0, so t = 0 or t = ${t}. It lands after ${t} seconds.`,
    };
  },
  'C1.1': (r, id) => {
    const triples = [
      [3, 4, 5],
      [5, 12, 13],
      [8, 15, 17],
      [7, 24, 25],
    ] as const;
    const [o, a, h] = triples[int(r, 0, triples.length - 1)]!;
    const k = int(r, 1, 3);
    return {
      id,
      type: 'numeric',
      prompt: `In a right triangle, the side opposite angle θ is ${o * k} cm and the hypotenuse is ${h * k} cm. What is sin θ, as a decimal to 3 places?`,
      answer: (o / h).toFixed(3),
      points: 2,
      skills: ['C1.1'],
      explanation: `sin θ = opposite ÷ hypotenuse = ${o * k} ÷ ${h * k} = ${(o / h).toFixed(3)}. (The adjacent side would be ${a * k} cm.)`,
    };
  },
};

export function hasGenerator(code: string): boolean {
  return !!MATH_GENERATORS[code];
}
export function generateQuestion(code: string, seed: string, id: string): Question | null {
  const g = MATH_GENERATORS[code];
  return g ? g(seededRandom(seed), id) : null;
}

// ---------- learning map ----------

export interface Attempt {
  assignmentId: string;
  assignmentTitle: string;
  at: string;
  question: Question;
  earned: number;
  max: number;
  answer: string;
}
export interface SkillState {
  code: string;
  description: string;
  strand: string;
  /** Weighted mastery, 0 to 100; recent work counts more. */
  mastery: number;
  attempts: number;
  /** Change between the older and the newer half of attempts, in points. */
  trend: number;
  lastAt: string;
  /** Wrong answers the student gave, most recent first. */
  slips: string[];
  /** How many times they asked the tutor about questions on this skill. */
  tutorQuestions: number;
}

export function skillStates(attempts: Attempt[], expectations: Expectation[], tutorByQuestion: Map<string, number>): SkillState[] {
  const byCode = new Map<string, Attempt[]>();
  for (const a of attempts) for (const code of a.question.skills ?? []) byCode.set(code, [...(byCode.get(code) ?? []), a]);
  const out: SkillState[] = [];
  for (const [code, list] of byCode) {
    const sorted = [...list].sort((x, y) => x.at.localeCompare(y.at));
    let w = 0;
    let sum = 0;
    sorted.forEach((a, i) => {
      const weight = 1 + i * 0.5;
      w += weight;
      sum += weight * (a.max ? a.earned / a.max : 0);
    });
    const half = Math.floor(sorted.length / 2);
    const avg = (xs: Attempt[]) => (xs.length ? (xs.reduce((s, a) => s + (a.max ? a.earned / a.max : 0), 0) / xs.length) * 100 : 0);
    const exp = expectations.find((e) => e.code === code);
    out.push({
      code,
      description: exp?.description ?? code,
      strand: exp?.strand ?? '',
      mastery: Math.round((sum / w) * 100),
      attempts: sorted.length,
      trend: sorted.length >= 2 ? Math.round(avg(sorted.slice(half)) - avg(sorted.slice(0, half))) : 0,
      lastAt: sorted[sorted.length - 1]!.at,
      slips: sorted
        .filter((a) => a.earned < a.max && a.answer.trim() && a.question.type !== 'long')
        .reverse()
        .slice(0, 3)
        .map((a) => `${a.answer.trim()} (expected ${a.question.answer.split(',')[0]})`),
      tutorQuestions: sorted.reduce((s, a) => s + (tutorByQuestion.get(`${a.assignmentId}:${a.question.id}`) ?? 0), 0),
    });
  }
  return out.sort((a, b) => a.mastery - b.mastery);
}

/** A skill in words. Only the first letter drops to lower case, so names and symbols keep theirs. */
const plain = (s: SkillState) => {
  const d = s.description.replace(/\.$/, '');
  return /^[A-Z][a-z]/.test(d) ? d[0]!.toLowerCase() + d.slice(1) : d;
};

/** A plain-words summary of a student's map for the teacher and the student. */
export function summarize(states: SkillState[], firstName: string): string[] {
  if (!states.length) return [`Nothing to show yet for ${firstName}. Skills appear here once work is graded.`];
  const weak = states.filter((s) => s.mastery < 60);
  const strong = [...states].sort((a, b) => b.mastery - a.mastery).filter((s) => s.mastery >= 80);
  const rising = states.filter((s) => s.trend >= 15);
  const lines: string[] = [];
  if (strong.length) lines.push(`Strong: ${strong.slice(0, 3).map((s) => plain(s)).join('; ')}.`);
  if (weak.length) lines.push(`Needs work: ${weak.slice(0, 3).map((s) => plain(s)).join('; ')}.`);
  if (rising.length) lines.push(`Improving: ${rising.slice(0, 3).map(plain).join('; ')}.`);
  const asked = states.filter((s) => s.tutorQuestions > 0 && s.mastery < 70);
  if (asked.length) lines.push(`Asked the tutor about ${asked.slice(0, 3).map(plain).join('; ')}, which are still below 70%. A quick check-in could help.`);
  if (!weak.length) lines.push(`No weak spots right now.`);
  return lines;
}

// ---------- class insights ----------

export interface QuestionInsight {
  n: number;
  questionId: string;
  prompt: string;
  skills: string[];
  correctPct: number;
  commonWrong: { answer: string; count: number }[];
  tutorAsks: number;
  explanation: string;
}

export function questionInsights(questions: Question[], subs: { answers: Record<string, string>; detail: { questionId: string; earned: number; max: number }[] }[], tutorByQuestion: Map<string, number>): QuestionInsight[] {
  return questions.map((q, i) => {
    let frac = 0;
    let seen = 0;
    const wrong = new Map<string, number>();
    for (const s of subs) {
      const d = s.detail.find((x) => x.questionId === q.id);
      if (!d) continue;
      seen++;
      frac += d.max ? d.earned / d.max : 0;
      if (d.earned >= d.max) continue;
      else if (q.type !== 'long') {
        const a = (s.answers[q.id] ?? '').trim();
        if (a) wrong.set(a, (wrong.get(a) ?? 0) + 1);
      }
    }
    return {
      n: i + 1,
      questionId: q.id,
      prompt: q.prompt,
      skills: q.skills ?? [],
      // Average score on the question, so partly right written answers count for what they earned.
      correctPct: seen ? Math.round((frac / seen) * 100) : 0,
      commonWrong: [...wrong.entries()]
        .map(([answer, count]) => ({ answer, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
      tutorAsks: tutorByQuestion.get(q.id) ?? 0,
      explanation: q.explanation ?? '',
    };
  });
}

/** Which question numbers a chat message is about ("question 2", "number 3", "#1", "q4"). */
export function questionRefs(text: string, count: number): number[] {
  const out = new Set<number>();
  for (const m of text.toLowerCase().matchAll(/(?:question|number|no\.?|problem|#|\bq)\s*(\d{1,2})/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= count) out.add(n);
  }
  return [...out];
}

/** A few ready-made science questions per sample expectation, for the demo co-pilot and practice without an AI key. */
const SCIENCE_BANK: Record<string, Omit<Question, 'id'>[]> = {
  'B1.1': [
    { type: 'mc', prompt: 'Which organelle releases energy from glucose for the cell?', choices: ['Nucleus', 'Mitochondrion', 'Ribosome', 'Cell wall'], answer: 'Mitochondrion', points: 1, explanation: 'Mitochondria carry out cellular respiration, releasing energy from glucose.' },
    { type: 'mc', prompt: 'Which structure is found in plant cells but not in animal cells?', choices: ['Cell membrane', 'Chloroplast', 'Mitochondrion', 'Nucleus'], answer: 'Chloroplast', points: 1, explanation: 'Plant cells have a cell wall (support), chloroplasts (photosynthesis) and a large central vacuole (stores water and keeps the cell firm).' },
  ],
  'B1.2': [
    { type: 'numeric', prompt: 'A microscope has a 10× eyepiece and a 40× objective lens. What is the total magnification?', answer: '400', points: 1, explanation: 'Total magnification = eyepiece × objective = 10 × 40 = 400×.' },
    { type: 'numeric', prompt: 'A 15× eyepiece is used with a 4× objective. What is the total magnification?', answer: '60', points: 1, explanation: 'Total magnification = 15 × 4 = 60×.' },
  ],
  'B2.1': [
    { type: 'mc', prompt: 'Which gas do plants take in for photosynthesis?', choices: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'], answer: 'Carbon dioxide', points: 1, explanation: 'Photosynthesis uses carbon dioxide and water to make glucose, releasing oxygen.' },
    { type: 'short', prompt: 'Where in the plant cell does photosynthesis take place, and what pigment captures the light?', answer: 'chloroplast, chlorophyll', points: 2, explanation: 'Photosynthesis happens in the chloroplasts, where the green pigment chlorophyll absorbs light.' },
  ],
  'B2.2': [
    { type: 'short', prompt: 'A plant is moved closer to a lamp and makes more oxygen bubbles per minute. Explain why.', answer: 'light', points: 2, explanation: 'Light provides the energy for photosynthesis, so more light raises the rate until another factor (CO₂ or temperature) limits it.' },
    { type: 'mc', prompt: 'Which change would most likely slow photosynthesis?', choices: ['More light', 'More carbon dioxide', 'Very cold temperature', 'More water'], answer: 'Very cold temperature', points: 1, explanation: 'The enzymes that run photosynthesis work slowly when it is very cold.' },
  ],
  'B2.3': [
    { type: 'short', prompt: 'What are stomata, and why are they important for photosynthesis?', answer: 'pore, carbon dioxide', points: 2, explanation: 'Stomata are small pores, mostly on the underside of leaves, that let CO₂ in and O₂ and water vapour out.' },
  ],
  'C1.2': [
    { type: 'mc', prompt: 'Which is the balanced form of H₂ + O₂ → H₂O?', choices: ['H₂ + O₂ → H₂O', '2H₂ + O₂ → 2H₂O', 'H₂ + 2O₂ → 2H₂O', '2H₂ + 2O₂ → 2H₂O'], answer: '2H₂ + O₂ → 2H₂O', points: 2, explanation: '2H₂ + O₂ → 2H₂O has 4 H and 2 O atoms on each side.' },
  ],
  'C1.3': [
    { type: 'numeric', prompt: 'How many moles are in 36 g of water (molar mass 18 g/mol)?', answer: '2', points: 2, explanation: 'Moles = mass ÷ molar mass = 36 ÷ 18 = 2 mol.' },
  ],
};

/** Ready-made questions for a skill (no fresh numbers), used where no generator exists. */
export function bankQuestions(code: string): Omit<Question, 'id'>[] {
  return (SCIENCE_BANK[code] ?? []).map((q) => ({ ...q, skills: [code] }));
}
