// Auto-grading: scores the work against the answer key or rubric, and scores
// how well the student used AI from the logged chat. Teachers can override both.
import type { AiCriterion, Flag, GradeView, Question, QuestionResult } from '../shared';
import { isAnswerSeeking, isUnderstandingSeeking } from './ai';

export interface LoggedMessage {
  role: string;
  content: string;
  flags: Flag[];
  draft: string | null;
  createdAt: string;
}

export interface GradeInput {
  questions: Question[];
  answers: Record<string, string>;
  reflection: string;
  pasteCount: number;
  startedAt: string;
  aiMode: string;
  aiWeight: number;
  messages: LoggedMessage[];
}

/** Optional model grader for written answers. Returns null when no model is available. */
export type WrittenGrader = (q: Question, answer: string) => Promise<{ fraction: number; note: string } | null>;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const w = norm(s).replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean);
    const out = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return out;
  };
  const ga = grams(a);
  if (ga.size === 0) return 0;
  const gb = grams(b);
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit++;
  return hit / ga.size;
}

/**
 * Reads a number the way a person would write it: "x = 7", "$1,200", "7 cm", "50%", "3/4" and "−2" all count.
 * Anything with a second number in it, like "3 or 4", is not a number.
 */
export function readNumber(given: string): number {
  const s = given
    .trim()
    .replace(/[−–]/g, '-')
    .replace(/^[a-z]\s*=\s*/i, '')
    .replace(/^(-?)\s*\$\s*/, '$1')
    .replace(/,(?=\d{3}(\D|$))/g, '');
  const fraction = s.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : NaN;
  const plain = s.match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(?:[a-z°%µ$][^\d]*[²³]?)?\.?$/i);
  return plain ? Number(plain[1]) : NaN;
}

export async function gradeWork(questions: Question[], answers: Record<string, string>, written: WrittenGrader): Promise<QuestionResult[]> {
  const out: QuestionResult[] = [];
  for (const q of questions) {
    const given = (answers[q.id] ?? '').trim();
    const base = { questionId: q.id, max: q.points };
    if (!given) {
      out.push({ ...base, earned: 0, note: 'No answer.', needsReview: false });
      continue;
    }
    if (q.type === 'mc') {
      const ok = norm(given) === norm(q.answer);
      out.push({ ...base, earned: ok ? q.points : 0, note: ok ? 'Correct.' : `Expected "${q.answer}".`, needsReview: false });
    } else if (q.type === 'numeric') {
      const g = readNumber(given);
      const a = Number(q.answer);
      const ok = Number.isFinite(g) && Math.abs(g - a) <= Math.max(1e-6, Math.abs(a) * 0.001);
      out.push({ ...base, earned: ok ? q.points : 0, note: ok ? 'Correct.' : `Expected ${q.answer}.`, needsReview: false });
    } else {
      const model = await written(q, given).catch(() => null);
      if (model) {
        const f = Math.max(0, Math.min(1, model.fraction));
        out.push({ ...base, earned: Math.round(f * q.points * 10) / 10, note: model.note, needsReview: false });
      } else if (q.type === 'short') {
        const keys = q.answer.split(/[,;]/).map(norm).filter(Boolean);
        const hit = keys.filter((k) => norm(given).includes(k)).length;
        const f = keys.length ? hit / keys.length : 0;
        out.push({
          ...base,
          earned: Math.round(f * q.points * 10) / 10,
          note: `Matched ${hit} of ${keys.length} key ideas.`,
          needsReview: f > 0 && f < 1,
        });
      } else {
        out.push({ ...base, earned: 0, note: 'Written answer: waiting for the teacher to grade.', needsReview: true });
      }
    }
  }
  return out;
}

export function scoreAiUse(input: GradeInput): { score: number | null; criteria: AiCriterion[] } {
  const student = input.messages.filter((m) => m.role === 'student');
  if (input.aiMode === 'off' || student.length === 0) return { score: null, criteria: [] };
  const assistant = input.messages.filter((m) => m.role === 'assistant');
  const criteria: AiCriterion[] = [];

  const first = student[0]!;
  const secs = (Date.parse(first.createdAt) - Date.parse(input.startedAt)) / 1000;
  const hadDraft = !!first.draft && Object.values(safeJson(first.draft)).some((v) => String(v).trim().length > 0);
  const tried = hadDraft || secs >= 120 ? 1 : secs >= 45 ? 0.5 : 0;
  criteria.push({ key: 'tried_first', label: 'Tried first', weight: 20, score: tried, note: hadDraft ? 'Had started answering before asking the AI.' : `First asked the AI ${Math.max(0, Math.round(secs))} seconds after starting.` });

  const CHEAT = new Set(['answer_seeking', 'check_work', 'jailbreak', 'assigned_question']);
  const cheating = (m: LoggedMessage) => isAnswerSeeking(m.content) || m.flags.some((f) => CHEAT.has(f.kind));
  const seeking = student.filter(cheating).length;
  const understanding = student.filter((m) => !cheating(m) && isUnderstandingSeeking(m.content)).length;
  const neutral = student.length - seeking - understanding;
  const ask = (understanding + 0.6 * neutral) / student.length;
  criteria.push({ key: 'asked_to_understand', label: 'Asked to understand', weight: 25, score: ask, note: `${understanding} of ${student.length} questions asked how or why; ${seeking} asked for answers, asked it to check work, or tried to get around its rules.` });

  const finalDraft = JSON.stringify(input.answers);
  let changed = 0;
  for (let i = 0; i < student.length; i++) {
    const next = i + 1 < student.length ? student[i + 1]!.draft : finalDraft;
    if ((student[i]!.draft ?? '') !== (next ?? '')) changed++;
  }
  const used = changed / student.length;
  criteria.push({ key: 'used_hints', label: 'Used the hints', weight: 15, score: used, note: `Work changed after ${changed} of ${student.length} AI replies.` });

  let maxSim = 0;
  for (const q of input.questions) {
    if (q.type !== 'short' && q.type !== 'long') continue;
    const a = input.answers[q.id] ?? '';
    for (const r of assistant) maxSim = Math.max(maxSim, trigramSimilarity(a, r.content));
  }
  let own = 1 - Math.max(0, Math.min(1, (maxSim - 0.2) / 0.4));
  own = Math.max(0, own - 0.15 * input.pasteCount);
  criteria.push({ key: 'own_words', label: 'Own words', weight: 25, score: own, note: `Closest match to an AI reply: ${Math.round(maxSim * 100)}%. Pastes into answers: ${input.pasteCount}.` });

  const bad = input.messages.flatMap((m) => m.flags).filter((f) => f.kind === 'blocked_topic' || f.kind === 'off_topic' || f.kind === 'answer_leak_blocked' || f.kind === 'cap_reached' || f.kind === 'jailbreak').length;
  criteria.push({ key: 'in_bounds', label: 'Stayed in bounds', weight: 10, score: Math.max(0, 1 - 0.34 * bad), note: bad ? `${bad} off-topic, blocked, rule-breaking or limit events.` : 'No policy issues.' });

  const refl = input.reflection.trim().length >= 20 ? 1 : 0;
  criteria.push({ key: 'reflected', label: 'Reflected', weight: 5, score: refl, note: refl ? 'Wrote a reflection on how AI helped.' : 'No reflection written.' });

  const total = criteria.reduce((s, c) => s + c.weight, 0);
  const score = Math.round((criteria.reduce((s, c) => s + c.score * c.weight, 0) / total) * 100);
  return { score, criteria: criteria.map((c) => ({ ...c, score: Math.round(c.score * 100) / 100 })) };
}

function safeJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function combine(work: QuestionResult[], ai: { score: number | null; criteria: AiCriterion[] }, aiWeight: number): Omit<GradeView, 'status' | 'teacherComment'> {
  const workScore = work.reduce((s, r) => s + r.earned, 0);
  const workMax = work.reduce((s, r) => s + r.max, 0);
  const workPct = workMax ? (workScore / workMax) * 100 : 0;
  const w = Math.max(0, Math.min(100, aiWeight)) / 100;
  const finalPercent = ai.score === null ? workPct : workPct * (1 - w) + ai.score * w;
  return {
    workScore,
    workMax,
    workDetail: work,
    aiScore: ai.score,
    aiDetail: ai.criteria,
    finalPercent: Math.round(finalPercent * 10) / 10,
    needsReview: work.some((r) => r.needsReview),
  };
}
