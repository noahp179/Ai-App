// Personal copies of questions: different numbers per student, random draws from question banks,
// and fewer multiple-choice options for students with that accommodation.
import type { Question } from './shared';

export type Vars = NonNullable<Question['vars']>;

const NAME = /^[a-z][a-z0-9]{0,11}$/i;

/** Cleans a teacher's variable list. Returns undefined when there are none. */
export function cleanVars(v: unknown): Vars | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Vars = {};
  for (const [k, r] of Object.entries(v as Record<string, unknown>).slice(0, 8)) {
    if (!NAME.test(k) || !r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    let min = Number(x.min);
    let max = Number(x.max);
    const step = x.step === undefined || x.step === '' ? 1 : Number(x.step);
    if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step) || step <= 0) continue;
    if (min > max) [min, max] = [max, min];
    out[k] = { min, max, ...(step !== 1 ? { step } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** A small, safe arithmetic evaluator: numbers, + - * / ^, parentheses and sqrt(). */
export function evalFormula(expr: string): number {
  const src = expr.replace(/\s+/g, '');
  let i = 0;
  const peek = () => src[i];
  const num = (): number => {
    if (peek() === '(') {
      i++;
      const v = add();
      if (src[i++] !== ')') throw new Error('Missing )');
      return v;
    }
    if (src.startsWith('sqrt(', i)) {
      i += 5;
      const v = add();
      if (src[i++] !== ')') throw new Error('Missing )');
      return Math.sqrt(v);
    }
    if (peek() === '-') {
      i++;
      return -num();
    }
    const m = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (!m) throw new Error(`Unexpected "${src.slice(i, i + 6)}"`);
    i += m[0].length;
    return Number(m[0]);
  };
  const pow = (): number => {
    const b = num();
    if (peek() === '^') {
      i++;
      return b ** pow();
    }
    return b;
  };
  const mul = (): number => {
    let v = pow();
    while (peek() === '*' || peek() === '/') v = src[i++] === '*' ? v * pow() : v / pow();
    return v;
  };
  const add = (): number => {
    let v = mul();
    while (peek() === '+' || peek() === '-') v = src[i++] === '+' ? v + mul() : v - mul();
    return v;
  };
  const v = add();
  if (i !== src.length) throw new Error(`Unexpected "${src.slice(i, i + 6)}"`);
  return v;
}

const round = (n: number) => Math.round(n * 1000) / 1000;
const fill = (text: string, values: Record<string, number>) => text.replace(/\{([a-z][a-z0-9]{0,11})\}/gi, (m, k: string) => (k in values ? String(values[k]) : m));

/** Picks numbers for a question's variables and fills them in everywhere. A formula answer is worked out. */
export function instantiate(q: Question, rnd: () => number): Question {
  if (!q.vars) return q;
  const values: Record<string, number> = {};
  for (const [k, r] of Object.entries(q.vars)) {
    const step = r.step ?? 1;
    const n = Math.floor((r.max - r.min) / step) + 1;
    values[k] = round(r.min + Math.floor(rnd() * n) * step);
  }
  const answer = q.type === 'numeric' ? String(round(evalFormula(fill(q.answer, values)))) : fill(q.answer, values);
  const { vars: _vars, ...rest } = q;
  return {
    ...rest,
    prompt: fill(q.prompt, values),
    answer,
    ...(q.choices ? { choices: q.choices.map((c) => fill(c, values)) } : {}),
    ...(q.explanation ? { explanation: fill(q.explanation, values) } : {}),
  };
}

/** Checks a question with variables works out to a number at both ends of every range. */
/** What is wrong with a formula, in words a teacher can act on. */
export const plainProblem = (e: Error): string => (/Unexpected ""|end/i.test(e.message) ? 'it stops too early. Check for a missing number or bracket' : e.message.replace(/^Unexpected "(.*)"$/, 'it can’t use “$1” there'));
export function checkVars(q: Question): string | null {
  if (!q.vars) return null;
  if (q.type === 'numeric' && !q.answer.trim()) return 'needs an answer formula';
  const unknown = [...`${q.prompt} ${q.answer}`.matchAll(/\{([a-z][a-z0-9]{0,11})\}/gi)].map((m) => m[1]!).filter((k) => !(k in q.vars!));
  if (unknown.length) return `uses {${unknown[0]}} but has no range for it`;
  if (q.type !== 'numeric') return null;
  for (const pick of [() => 0, () => 0.9999]) {
    try {
      const v = Number(instantiate(q, pick).answer);
      if (!Number.isFinite(v)) return 'the answer formula does not give a number for every value';
    } catch (e) {
      return `has an answer formula that doesn’t work: ${plainProblem(e as Error)}`;
    }
  }
  return null;
}

/** Drops one wrong option from multiple choice questions with four or more options. */
export function fewerChoices(q: Question, rnd: () => number): Question {
  if (q.type !== 'mc' || !q.choices || q.choices.length < 4) return q;
  const wrong = q.choices.filter((c) => c !== q.answer);
  const drop = wrong[Math.floor(rnd() * wrong.length)];
  return { ...q, choices: q.choices.filter((c) => c !== drop) };
}

/** A seeded random number generator, so a student's copy can be rebuilt the same way. */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let x = h >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/** Picks `count` questions at random without repeats. */
export function draw<T>(list: T[], count: number, rnd: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, Math.max(0, count));
}
