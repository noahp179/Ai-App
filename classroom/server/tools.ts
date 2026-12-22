import type { ChatAttachment, Question } from '../shared';

// ---------- whiteboard and graph shared with the tutor ----------

const MAX_IMAGE = 900_000;

/** Validates what a student attaches to a tutor message. Throws a message for the student when it is not usable. */
export function cleanAttachment(v: unknown): ChatAttachment | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (o.kind !== 'whiteboard' && o.kind !== 'graph') throw new Error('Attach a whiteboard or a graph.');
  const out: ChatAttachment = { kind: o.kind };
  if (o.image !== undefined) {
    if (typeof o.image !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(o.image)) throw new Error('The picture could not be read.');
    if (o.image.length > MAX_IMAGE) throw new Error('The picture is too large. Clear part of the whiteboard and try again.');
    out.image = o.image;
  }
  if (o.kind === 'graph') {
    const exprs = Array.isArray(o.exprs) ? o.exprs.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 6) : [];
    if (!exprs.length) throw new Error('Add at least one equation to the graph first.');
    out.exprs = exprs;
  }
  if (o.kind === 'whiteboard') {
    if (!out.image) throw new Error('Draw something on the whiteboard first.');
    out.strokes = Math.max(0, Math.min(10_000, Math.round(Number(o.strokes) || 0)));
  }
  return out;
}

/** What the model reads about an attachment, on top of the image where the provider takes images. */
export function describeAttachment(a: ChatAttachment): string {
  if (a.kind === 'graph') return `[The student is showing you their graph of: ${a.exprs!.join('; ')}. Talk about what the graph shows using questions; do not state the solution to any assigned question.]`;
  return '[The student is showing you their whiteboard working (image attached). Ask about their steps; do not say whether it is right or finish it for them.]';
}

/**
 * The scripted tutor's reply to a whiteboard or a graph. It never says whether the working is right,
 * never reads off a solution, and turns the student back to their own reasoning.
 */
export function demoVisualReply(a: ChatAttachment, message: string): string {
  if (a.kind === 'graph') {
    const list = a.exprs!.map((e) => `**${e}**`).join(' and ');
    const lines = a.exprs!.length;
    const ask = /\b(cross|meet|intersect)/i.test(message)
      ? 'Zoom in where they meet. What are the x and y values there, and how would you check them in both equations?'
      : lines >= 2
        ? 'Look at where the lines meet, or whether they meet at all. What would that point mean for your equations?'
        : 'Where does your graph cross the x-axis and the y-axis? What do those points tell you about the equation?';
    return `I can see your graph of ${list}. ${ask}`;
  }
  const busy = (a.strokes ?? 0) > 40 ? 'You have a lot of working here.' : 'I can see your sketch.';
  return `${busy} I won't mark it while the work is open, but talk me through it: what did you do first, and why did that step make sense?`;
}

// ---------- Socratic oral check after turning in ----------

export interface OralPlanItem {
  n: number;
  questionId: string;
  prompt: string;
  followed?: boolean;
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);

/** Picks up to three answered questions and writes a neutral "talk me through it" prompt for each. */
export function planOral(questions: Question[], answers: Record<string, string>): OralPlanItem[] {
  const answered = questions
    .map((q, i) => ({ q, n: i + 1, a: (answers[q.id] ?? '').trim() }))
    .filter((x) => x.a && x.q.type !== 'mc')
    .sort((x, y) => y.q.points - x.q.points || x.n - y.n);
  const mcs = questions.map((q, i) => ({ q, n: i + 1, a: (answers[q.id] ?? '').trim() })).filter((x) => x.a && x.q.type === 'mc');
  const pick = [...answered, ...mcs].slice(0, 3).sort((x, y) => x.n - y.n);
  return pick.map(({ q, n, a }) => ({
    n,
    questionId: q.id,
    prompt:
      q.type === 'long'
        ? `In question ${n} you wrote about this: “${short(a, 90)}”. What is the main point you were making, in your own words?`
        : q.type === 'mc'
          ? `In question ${n} you chose “${short(a, 60)}”. Why did you pick that one over the others?`
          : `In question ${n} you answered “${short(a, 60)}”. Talk me through how you got there, step by step.`,
  }));
}

export const ORAL_FOLLOW_UP = 'Can you say a bit more? Why did you do that step, and how did you know it would work?';
export const ORAL_INTRO =
  "You've turned this in. Before your teacher grades it, I'll ask you to explain a few of your answers. I won't say whether they're right or wrong. Answer out loud with the microphone or type it.";
export const ORAL_DONE = "Thanks, that's everything. Your teacher will read what you said alongside your work.";

const METHOD = /\b(because|so|then|first|next|since|therefore|which means|that means|so that|divid\w*|multipl\w*|subtract\w*|add\w*|substitut\w*|eliminat\w*|factor\w*|expand\w*|isolat\w*|both sides|cancel\w*|plug\w*|graph\w*|slope|intercept|formula|equation|rearrang\w*|simplif\w*|check\w*)\b/gi;

/** Scores how well one spoken explanation shows understanding: 0 none, 1 some, 2 clear. Never compares to the answer key. */
export function scoreExplanation(text: string, q: Question | undefined): { score: number; reason: string } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const methods = new Set((text.match(METHOD) ?? []).map((w) => w.toLowerCase()));
  const keySrc = `${q?.explanation ?? ''} ${q?.prompt ?? ''}`.toLowerCase();
  const keys = new Set(keySrc.match(/[a-z]{5,}/g) ?? []);
  const used = new Set((text.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter((w) => keys.has(w)));
  if (/\b(i don'?t know|no idea|guess(ed)?|not sure|idk)\b/i.test(text) && words.length < 15) return { score: 0, reason: 'Said they did not know or guessed.' };
  if ((words.length >= 15 && methods.size >= 2) || (words.length >= 18 && methods.size >= 1)) return { score: 2, reason: `Explained the steps in their own words (${[...methods].slice(0, 3).join(', ')}).` };
  if (words.length >= 10 && (methods.size >= 1 || used.size >= 2)) return { score: 1, reason: 'Gave part of the method but skipped why the steps work.' };
  if (words.length >= 6) return { score: 1, reason: 'Short explanation with little about the method.' };
  return { score: 0, reason: 'Too short to show how they got the answer.' };
}

/** Overall rating from the per-question scores, and a note for the teacher. */
export function rateOral(scores: { n: number; score: number; reason: string }[], workPercent: number | null): { rating: 'strong' | 'partial' | 'weak'; note: string; mismatch: boolean } {
  const avg = scores.length ? scores.reduce((t, s) => t + s.score, 0) / scores.length : 0;
  const rating = avg >= 1.5 ? 'strong' : avg >= 0.8 ? 'partial' : 'weak';
  const clear = scores.filter((s) => s.score === 2).length;
  const base =
    rating === 'strong'
      ? `Explained ${clear} of ${scores.length} answers clearly in their own words.`
      : rating === 'partial'
        ? `Could explain some of it: ${clear} of ${scores.length} answers explained clearly.`
        : `Struggled to explain how they got their answers (${clear} of ${scores.length} clear).`;
  const mismatch = rating === 'weak' && workPercent !== null && workPercent >= 80;
  const note = mismatch ? `${base} Their written work scored ${Math.round(workPercent!)}%, so check in with them about how they did it.` : base;
  return { rating, note, mismatch };
}

export const ORAL_PROMPT = `You rate how well a secondary-school student explained their own answers out loud after turning in work.
Judge understanding of the method only, not whether the answer is correct. Reply with JSON only:
[{"n": <question number>, "score": 0 | 1 | 2, "reason": "<one short sentence>"}]
2 = explains the steps and why they work in their own words; 1 = partial; 0 = can't explain or guessed.`;
