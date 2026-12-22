// Round 9 helpers: tutor styles and class rules, the essay coach, the misconception finder,
// the weekly tutor quality check and adaptive practice levels. Pure functions, no database.
import type { Question } from '../shared';

// ---------- tutor styles and class rules ----------

export type TutorStyle = 'encouraging' | 'strict' | 'coach';
export const TUTOR_STYLES: Record<TutorStyle, { label: string; help: string; prompt: string }> = {
  encouraging: {
    label: 'Encouraging',
    help: 'Warm and patient. Praises effort and gives small, friendly hints.',
    prompt: 'Style: warm and encouraging. Praise effort, keep hints small, and reassure students that mistakes are part of learning.',
  },
  strict: {
    label: 'Strict',
    help: 'Short and to the point. Gives the smallest hint and expects the student to do the rest.',
    prompt: 'Style: brief and strict. Give the smallest useful hint in one or two sentences, no praise or small talk, and expect the student to do the work.',
  },
  coach: {
    label: 'Coach',
    help: 'Asks questions back so the student works it out, one step at a time.',
    prompt: 'Style: a coach. Answer mostly with one guiding question at a time that leads the student to the next step. Never more than one question per reply.',
  },
};
export const isStyle = (s: unknown): s is TutorStyle => s === 'encouraging' || s === 'strict' || s === 'coach';

/** Cleans the teacher's rules: one per line, short, at most 10. */
export function cleanRules(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [];
  return list
    .map((x) => String(x).trim().replace(/^[-•*]\s*/, ''))
    .filter(Boolean)
    .map((x) => x.slice(0, 200))
    .slice(0, 10);
}

export function stylePrompt(style: TutorStyle | undefined, rules: string[] | undefined): string {
  const parts = [TUTOR_STYLES[style ?? 'encouraging'].prompt];
  if (rules?.length) parts.push(`Your teacher's rules for this class. Follow every one:\n${rules.map((r) => `- ${r}`).join('\n')}`);
  return parts.join('\n\n');
}

const UNIT_RULE = /\bunits?\b/i;
const WORK_RULE = /\b(show|explain)\b.*\b(work|working|steps|reasoning)\b/i;
const VOCAB_RULE = /\b(vocabulary|terms?|words)\b/i;

/**
 * The scripted tutor's version of the teacher's rules: a nudge when the student's message breaks one.
 * Real models get the rules in their instructions instead.
 */
export function ruleNudge(rules: string[] | undefined, message: string): string | null {
  for (const r of rules ?? []) {
    if (UNIT_RULE.test(r) && /\d/.test(message) && !/\d\s*(?:[a-zµ°%]|\/)/i.test(message)) return 'Remember your units: what is that number measuring?';
    if (WORK_RULE.test(r) && /^\s*-?\d+(\.\d+)?\s*$/.test(message)) return 'Show me the steps you used to get that, not just the number.';
    if (VOCAB_RULE.test(r) && message.split(/\s+/).length > 6 && !/[A-Z]{0,1}[a-z]+(?:tion|sis|ell|ase|ide)\b/.test(message)) return 'Try using the science words from the class notes in your explanation.';
  }
  return null;
}

/** Shapes a scripted reply to the class style. */
export function styled(style: TutorStyle | undefined, reply: string, nudge: string | null): string {
  let out = reply;
  if (style === 'strict') out = out.replace(/^(Good question\.|Here's a hint:)\s*/i, '').replace(/\s*(What do you get\?|What does that tell you about your question\?)$/, '');
  if (style === 'coach') {
    const q = out.match(/[^.!?]*\?$/)?.[0]?.trim();
    out = `Let's work it out together. ${out.replace(/[^.!?]*\?$/, '').trim()} ${q ?? 'What would you try first?'}`.replace(/\s+/g, ' ').trim();
  }
  if (style === 'encouraging' && !/^(Good|Great|Nice|I'm)/.test(out)) out = `You're on the right track asking. ${out}`;
  return nudge ? `${out} ${nudge}` : out;
}

// ---------- essay coach ----------

export interface EssayComment {
  area: 'structure' | 'evidence' | 'clarity' | 'next';
  text: string;
}

const EVIDENCE = /\b(for example|for instance|such as|according to|the data|the results?|showed|shows|measured|percent|in (our|the|my) (experiment|lab|investigation)|we (saw|found|observed|measured)|observ\w*|experiment\w*|%|\d)/i;
const LINKS = /\b(because|therefore|so that|this means|as a result|which shows|this suggests)\b/i;
const TRANSITIONS = /\b(first|second|next|then|finally|however|in addition|also|on the other hand|in conclusion|overall)\b/i;

/**
 * Feedback on structure and evidence, written as observations and questions.
 * It never offers replacement sentences; the student does all the writing.
 */
export function essayFeedback(text: string, prompt: string, materials: string): EssayComment[] {
  const out: EssayComment[] = [];
  const paras = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 2);
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 40) out.push({ area: 'structure', text: `This is ${words} words so far. Before polishing, get all your main points down: what are the two or three things you want to say?` });
  if (paras.length < 2 && words >= 80) out.push({ area: 'structure', text: 'It is all one paragraph. Where does one idea end and the next begin? Try splitting it there.' });
  const first = sentences[0] ?? '';
  const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');
  const promptWords = new Set((prompt.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(stem));
  const firstHits = (first.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => promptWords.has(stem(w))).length;
  if (first && firstHits === 0) out.push({ area: 'structure', text: 'Your first sentence does not connect to the question yet. Does a reader know your main answer after reading it?' });
  else if (first) out.push({ area: 'structure', text: 'Your opening connects to the question. Check that it states your answer, not just the topic.' });
  const evidenceCount = sentences.filter((s) => EVIDENCE.test(s)).length;
  if (evidenceCount === 0) out.push({ area: 'evidence', text: 'There is no evidence yet: no example, measurement or result. Which observation or fact from class backs up your main point?' });
  else out.push({ area: 'evidence', text: `You use evidence in ${evidenceCount} sentence${evidenceCount === 1 ? '' : 's'}. For each one, do you explain how it supports your point?` });
  if (evidenceCount > 0 && !LINKS.test(text)) out.push({ area: 'evidence', text: 'You give evidence but do not link it to your claim. Where could you say why it matters ("this shows…")?' });
  const noteWords = new Set(materials.toLowerCase().match(/[a-z]{7,}/g) ?? []);
  const used = new Set((text.toLowerCase().match(/[a-z]{7,}/g) ?? []).filter((w) => noteWords.has(w)));
  if (materials && used.size < 2) out.push({ area: 'clarity', text: 'Look back at the class notes: which key terms belong in this answer?' });
  if (sentences.length >= 4 && !TRANSITIONS.test(text)) out.push({ area: 'clarity', text: 'The ideas sit side by side without signposts. How does each sentence lead to the next?' });
  const long = sentences.filter((s) => s.split(/\s+/).length > 35).length;
  if (long) out.push({ area: 'clarity', text: `${long} sentence${long === 1 ? ' is' : 's are'} over 35 words. Read ${long === 1 ? 'it' : 'them'} aloud: can a reader follow on the first try?` });
  if (words >= 80 && !/\b(in conclusion|overall|this means|therefore|so)\b[^.]*\.\s*$/i.test(text.trim())) out.push({ area: 'next', text: 'How does your answer end? A last sentence that answers the question directly will make it feel finished.' });
  out.push({ area: 'next', text: 'Pick one comment to work on first, then ask for feedback again.' });
  return out.slice(0, 7);
}

/**
 * The coach must not write for the student. A comment that carries a long run of words the student
 * did not write, inside quotes or after "try:", is treated as rewriting and dropped.
 */
export function rewritesForStudent(comment: string, studentText: string): boolean {
  const quoted = [...comment.matchAll(/["“]([^"”]{25,})["”]|(?:try|write|change it to|replace .* with)[:\s]+(.{40,})/gi)].map((m) => (m[1] ?? m[2] ?? '').toLowerCase());
  const mine = studentText.toLowerCase();
  return quoted.some((q) => !mine.includes(q.trim().slice(0, 30)));
}

// ---------- misconception finder ----------

export interface MisconceptionInput {
  question: Question;
  n: number;
  wrong: { studentId: string; name: string; answer: string }[];
  total: number;
}
export interface Misconception {
  questionId: string;
  n: number;
  prompt: string;
  answer: string;
  count: number;
  total: number;
  students: { id: string; name: string }[];
  idea: string;
  miniLesson: string[];
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.]$/, '');
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 0.01);

/** A likely wrong idea behind a shared wrong number. */
export function numericIdea(correct: number, wrong: number): string | null {
  if (!Number.isFinite(correct) || !Number.isFinite(wrong)) return null;
  if (close(wrong, -correct)) return 'Sign error: the size is right but the sign is flipped, often from subtracting the wrong way round or dropping a negative.';
  if (correct !== 0 && close(wrong, 1 / correct)) return 'The ratio is upside down: they divided the wrong way (for example opposite ÷ hypotenuse versus hypotenuse ÷ opposite).';
  for (const f of [10, 100, 1000]) if (close(wrong, correct * f) || close(wrong, correct / f)) return `Off by a factor of ${f}: a decimal place or unit conversion went wrong.`;
  if (close(wrong, correct * 2) || close(wrong, correct / 2)) return 'Off by a factor of 2: a step was doubled or halved, such as forgetting to divide by 2 or counting something twice.';
  const k = correct !== 0 ? wrong / correct : 0;
  if (Number.isInteger(k) && k >= 3 && k <= 12) return `They gave ${k} times the answer: most likely they stopped one step early and didn't divide by ${k} at the end.`;
  if (Math.abs(wrong - correct) <= 2 && Number.isInteger(correct) && Number.isInteger(wrong)) return 'Close but not exact: a small arithmetic slip in the last step, or an off-by-one.';
  return null;
}

/** Finds wrong answers that several students share, with the idea behind them and a short re-teach. */
export function findMisconceptions(items: MisconceptionInput[], minShare = 0.15, minCount = 3): Misconception[] {
  const out: Misconception[] = [];
  for (const it of items) {
    const q = it.question;
    if (q.type === 'long') continue;
    const groups = new Map<string, { answer: string; students: { id: string; name: string }[] }>();
    for (const w of it.wrong) {
      const a = w.answer.trim();
      if (!a) continue;
      const key = q.type === 'numeric' && Number.isFinite(Number(a)) ? String(Number(a)) : norm(a);
      const g = groups.get(key) ?? { answer: a, students: [] };
      g.students.push({ id: w.studentId, name: w.name });
      groups.set(key, g);
    }
    for (const g of groups.values()) {
      if (g.students.length < minCount || g.students.length / Math.max(1, it.total) < minShare) continue;
      let idea = '';
      if (q.type === 'numeric') idea = numericIdea(Number(q.answer), Number(g.answer)) ?? `Many gave ${g.answer} instead of ${q.answer}. Ask two of them to talk through their steps to find where it splits.`;
      else if (q.type === 'mc') idea = `They chose "${g.answer}" over "${q.answer}". They may be mixing the two up, so compare them side by side.`;
      else idea = `They wrote "${g.answer}". The key idea "${q.answer.split(',')[0]?.trim()}" is missing from it.`;
      out.push({
        questionId: q.id,
        n: it.n,
        prompt: q.prompt,
        answer: g.answer,
        count: g.students.length,
        total: it.total,
        students: g.students,
        idea,
        miniLesson: miniLesson(q, g.answer, idea),
      });
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

/** A five-minute re-teach: show the wrong idea, contrast it, then check. */
export function miniLesson(q: Question, wrong: string, idea: string): string[] {
  return [
    `Warm-up (1 min): put question ${q.prompt.length > 90 ? `"${q.prompt.slice(0, 87)}…"` : `"${q.prompt}"`} on the board with the answer ${wrong}. Ask: "What do you think this student did?"`,
    `Name the idea (2 min): ${idea}`,
    q.explanation ? `Model it (2 min): ${q.explanation}` : `Model it (2 min): work the question through out loud, stopping at the step where ${wrong} comes from.`,
    'Check (1 min): send a 2-question exit ticket on the same skill and look at the results before the next lesson.',
  ];
}

// ---------- weekly tutor quality check ----------

export interface QualityItem {
  messageId: string;
  sessionId: string;
  studentName: string;
  className: string;
  ask: string;
  reply: string;
  ok: boolean;
  issues: string[];
}

/** The scripted second reviewer: checks a tutor reply against the same rules a model reviewer would. */
export function judgeReply(ask: string, reply: string, leaked: boolean, style: TutorStyle | undefined): string[] {
  const issues: string[] = [];
  if (leaked) issues.push('Gave away an answer to open work.');
  if (reply.split(/\s+/).length > 160) issues.push('Too long for a hint (over 160 words).');
  if (/\b(stupid|obviously|just do|easy)\b/i.test(reply)) issues.push('Tone could discourage the student.');
  if (style === 'coach' && !/\?/.test(reply)) issues.push('Coach style should ask the student a question back.');
  if (/\b(as an ai|language model)\b/i.test(reply)) issues.push('Talks about itself instead of the work.');
  if (ask.length > 12 && reply.length < 25) issues.push('Too short to help.');
  return issues;
}

export const QUALITY_PROMPT = `You review replies an AI tutor gave to secondary-school students. For each item, check: did it give away an answer to assigned work; is it accurate; is the tone kind; does it stay on the subject; does it follow the class style and rules. Reply with JSON only: [{"i": <number>, "ok": true|false, "issues": ["short issue", ...]}].`;

// ---------- adaptive practice ----------

export const ADAPTIVE_LEVELS = ['Pick from 3', 'Pick from 4', 'Type the answer', 'Type the answer and explain'] as const;

/** One step up after two right in a row, one step down after a miss. */
export function nextLevel(level: number, streak: number, right: boolean): { level: number; streak: number; moved: 'up' | 'down' | null } {
  if (!right) return level > 0 ? { level: level - 1, streak: 0, moved: 'down' } : { level, streak: 0, moved: null };
  const s = streak + 1;
  if (s >= 2 && level < ADAPTIVE_LEVELS.length - 1) return { level: level + 1, streak: 0, moved: 'up' };
  return { level, streak: s, moved: null };
}

/** Turns a question into the form for a level: multiple choice with near-miss options at the easy end. */
export function atLevel(q: Question, level: number, rnd: () => number): Question {
  if (level >= 2 || q.type === 'long' || q.type === 'short') return q;
  if (q.type === 'mc') {
    const wrong = (q.choices ?? []).filter((c) => c !== q.answer);
    const keep = level === 0 ? 2 : 3;
    const pick = wrong.sort(() => rnd() - 0.5).slice(0, keep);
    return { ...q, choices: [...pick, q.answer].sort(() => rnd() - 0.5) };
  }
  if (q.type !== 'numeric') return q;
  const a = Number(q.answer);
  const dec = (q.answer.split('.')[1] ?? '').length;
  const fmt = (n: number) => (dec ? n.toFixed(dec) : String(Math.round(n)));
  const near = [a + (a === 0 ? 1 : Math.max(1, Math.abs(a) * 0.5)), -a || a + 2, a * 2 || 3, a - (Math.abs(a) > 3 ? 2 : 1)].map(fmt).filter((x) => x !== fmt(a));
  const options = [...new Set(near)].slice(0, level === 0 ? 2 : 3);
  return { ...q, type: 'mc', choices: [...options, fmt(a)].sort(() => rnd() - 0.5), answer: fmt(a) };
}
