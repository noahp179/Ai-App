// Integrity checks and writing activity: where pasted text came from, answers that match a classmate's,
// work finished far faster than the class, and show-your-thinking working that doesn't lead to the answer.
// These are signals for the teacher to look at, never automatic penalties.
import type { Question } from '../shared';
import { trigramSimilarity } from './grading';

export interface PasteEvent {
  chars: number;
  text: string;
  at: string;
}
export interface QuestionActivity {
  typed: number;
  pastes: PasteEvent[];
  ms: number;
}
export type Activity = Record<string, QuestionActivity>;

/** Cleans the activity the browser sends: bounded sizes, numbers only where numbers belong. */
export function cleanActivity(raw: unknown): Activity {
  const out: Activity = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [qid, v] of Object.entries(raw as Record<string, unknown>).slice(0, 120)) {
    if (!v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    const n = (x: unknown, max: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(max, Math.round(x))) : 0);
    const pastes = Array.isArray(r.pastes)
      ? r.pastes.slice(0, 30).map((p) => {
          const e = (p ?? {}) as Record<string, unknown>;
          return { chars: n(e.chars, 1_000_000), text: String(e.text ?? '').slice(0, 400), at: typeof e.at === 'string' ? e.at.slice(0, 30) : '' };
        })
      : [];
    out[qid.slice(0, 60)] = { typed: n(r.typed, 1_000_000), pastes, ms: n(r.ms, 86_400_000) };
  }
  return out;
}

export type PasteSource = 'tutor' | 'classmate' | 'question' | 'outside';
export interface PasteFinding {
  chars: number;
  source: PasteSource;
  detail: string;
  snippet: string;
}
export interface QuestionWriting {
  questionId: string;
  n: number;
  typed: number;
  pasted: number;
  /** Share of the final answer that arrived by pasting, 0 to 100. */
  pastedPct: number;
  minutes: number;
  pastes: PasteFinding[];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
function looksLike(snippet: string, source: string): boolean {
  const a = norm(snippet);
  const b = norm(source);
  if (a.length < 12 || !b) return false;
  if (b.includes(a.slice(0, Math.min(a.length, 120)))) return true;
  return trigramSimilarity(a, b) >= 0.5;
}

/** Explains where each paste came from, for one student's submission. */
export function writingReport(
  questions: Question[],
  answers: Record<string, string>,
  activity: Activity,
  tutorReplies: string[],
  classmates: { name: string; answers: Record<string, string>; submittedAt: string | null }[],
): QuestionWriting[] {
  return questions.map((q, i) => {
    const act = activity[q.id] ?? { typed: 0, pastes: [], ms: 0 };
    const answer = answers[q.id] ?? '';
    const pasted = act.pastes.reduce((t, p) => t + p.chars, 0);
    const pastes: PasteFinding[] = act.pastes
      .filter((p) => p.chars >= 8)
      .map((p) => {
        const tutor = tutorReplies.find((r) => looksLike(p.text, r));
        if (tutor) return { chars: p.chars, source: 'tutor', detail: 'Matches a reply from the AI tutor.', snippet: p.text.slice(0, 160) };
        // Only a classmate who had already turned the answer in can be where it came from.
        const mate = classmates.find((c) => (!p.at || !c.submittedAt || c.submittedAt <= p.at) && looksLike(p.text, c.answers[q.id] ?? ''));
        if (mate) return { chars: p.chars, source: 'classmate', detail: `Matches ${mate.name}'s answer.`, snippet: p.text.slice(0, 160) };
        if (looksLike(p.text, q.prompt)) return { chars: p.chars, source: 'question', detail: 'Copied from the question itself.', snippet: p.text.slice(0, 160) };
        return { chars: p.chars, source: 'outside', detail: 'Pasted from outside TeachAID.', snippet: p.text.slice(0, 160) };
      });
    const len = Math.max(answer.length, 1);
    return {
      questionId: q.id,
      n: i + 1,
      typed: act.typed,
      pasted,
      pastedPct: answer.length ? Math.min(100, Math.round((Math.min(pasted, len) / len) * 100)) : 0,
      minutes: Math.round((act.ms / 60000) * 10) / 10,
      pastes,
    };
  });
}

export interface IntegrityItem {
  studentId: string;
  name: string;
  kind: 'paste_outside' | 'paste_tutor' | 'paste_classmate' | 'similar_answer' | 'too_fast' | 'working_mismatch' | 'tutor_attempts';
  severity: 'high' | 'medium';
  detail: string;
}

/**
 * Written answers that match a classmate's and were mostly not typed by the student. Good answers to the
 * same question often look alike, so a match alone is not reported: the writing activity has to back it up.
 */
export function similarAnswers(questions: Question[], subs: { studentId: string; name: string; answers: Record<string, string>; activity: Activity }[]): IntegrityItem[] {
  const out: IntegrityItem[] = [];
  questions.forEach((q, i) => {
    if (q.type !== 'long' && q.type !== 'short') return;
    for (const me of subs) {
      const mine = me.answers[q.id] ?? '';
      const act = me.activity[q.id];
      if (mine.split(/\s+/).length < 10 || !act || act.typed >= mine.length * 0.5) continue;
      const matches = subs
        .filter((o) => o.studentId !== me.studentId)
        .map((o) => ({ o, sim: trigramSimilarity(mine, o.answers[q.id] ?? '') }))
        .filter((m) => m.sim >= 0.6)
        .sort((a, b) => b.sim - a.sim);
      if (!matches.length) continue;
      const names = matches.slice(0, 3).map((m) => m.o.name);
      const more = matches.length > 3 ? ` and ${matches.length - 3} more` : '';
      out.push({
        studentId: me.studentId,
        name: me.name,
        kind: 'similar_answer',
        severity: 'high',
        detail: `Question ${i + 1} is ${Math.round(matches[0]!.sim * 100)}% the same as ${names.join(', ')}${more}, and they typed only ${act.typed} of its ${mine.length} characters.`,
      });
    }
  });
  return out;
}

/** Submissions with a high score finished in under a quarter of the class's median time. */
export function tooFast(subs: { studentId: string; name: string; minutes: number; percent: number | null }[]): IntegrityItem[] {
  const times = subs.map((s) => s.minutes).filter((m) => m > 0).sort((a, b) => a - b);
  if (times.length < 4) return [];
  const median = times[Math.floor(times.length / 2)]!;
  return subs
    .filter((s) => s.minutes > 0 && s.minutes < median / 4 && (s.percent ?? 0) >= 80)
    .map((s) => ({ studentId: s.studentId, name: s.name, kind: 'too_fast' as const, severity: 'medium' as const, detail: `Finished in ${Math.max(1, Math.round(s.minutes))} min with ${Math.round(s.percent!)}%. The class median was ${Math.round(median)} min.` }));
}

// ---------- show your thinking ----------

export const THINKING_SHARE = 0.25;
export const thinkingKey = (questionId: string) => `${questionId}::thinking`;

/** Scores a student's working for one question without AI: is there real working, and does it lead to their answer? */
export function scoreThinking(q: Question, answer: string, thinking: string): { score: number; note: string; mismatch: boolean } {
  const t = thinking.trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  if (!t || words < 3) return { score: 0, note: 'No working shown.', mismatch: false };
  let score = words >= 8 ? 1 : 0.5;
  let note = words >= 8 ? 'Clear working.' : 'Working is very short.';
  let mismatch = false;
  if (q.type === 'numeric' && answer.trim()) {
    const nums = (t.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    const ans = Number(answer.replace(/,/g, ''));
    if (!nums.length) {
      score = Math.min(score, 0.5);
      note = 'Show the steps and numbers, not just a sentence.';
    } else if (Number.isFinite(ans) && !nums.some((n) => Math.abs(n - ans) < 1e-6)) {
      mismatch = true;
      score = Math.min(score, 0.5);
      note = 'The working does not reach the answer given.';
    } else if (!/[=+\-×x*/÷]/.test(t) && words < 12) {
      score = Math.min(score, 0.5);
      note = 'Show the steps, not just the result.';
    }
  }
  return { score, note, mismatch };
}
