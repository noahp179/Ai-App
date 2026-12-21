// Round 11: study tools that help students grow on their own. Pure helpers; the routes live in app.ts.

// ---------- flashcards from the teacher's notes ----------

export interface Card {
  front: string;
  back: string;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/\*\*/g, '').trim();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Makes flashcards from class notes without a model: definitions ("X is Y", "X means Y", "X: Y"),
 * cause and effect ("If X, then Y") and formulas ("The X is A = B"). Each card keeps the teacher's own words on the back.
 */
export function cardsFromNotes(notes: string, max = 20): Card[] {
  const out: Card[] = [];
  const seen = new Set<string>();
  const add = (front: string, back: string) => {
    const f = clean(front);
    const b = clean(back);
    const key = f.toLowerCase();
    if (f.length < 8 || b.length < 3 || f.length > 160 || b.length > 280 || seen.has(key)) return;
    seen.add(key);
    out.push({ front: f, back: b });
  };
  const sentences = notes
    .split(/(?<=[.!?])\s+|\n+/)
    .map(clean)
    .filter((s) => s.length > 12);
  for (const s of sentences) {
    if (out.length >= max) break;
    let m: RegExpExecArray | null;
    if ((m = /^(the\s+|a\s+|an\s+)?([a-z][\w\s'-]{2,40}?)\s+(is|are|means|is called|is defined as)\s+(.+?)\.?$/i.exec(s)) && !/^(it|this|that|they|there|which|what|he|she|we|you)\b/i.test(m[2]!)) {
      const article = (m[1] ?? '').trim().toLowerCase();
      const raw = m[2]!.trim();
      const term = /^[A-Z]{2,}/.test(raw) ? raw : raw.charAt(0).toLowerCase() + raw.slice(1);
      const verb = m[3]!.toLowerCase() === 'are' ? 'are' : 'is';
      const formula = /=/.test(m[4]!) && /[=^]/.test(m[4]!);
      add(formula ? `What is the formula for ${article === 'the' ? 'the ' : ''}${term}?` : `What ${verb} ${article === 'the' ? 'the ' : ''}${term}?`, cap(s));
      continue;
    }
    if ((m = /^if\s+(.+?),\s*(?:then\s+)?(.+?)\.?$/i.exec(s))) {
      add(`What happens if ${m[1]!.replace(/^it\s/i, 'it ')}?`, cap(m[2]!) + '.');
      continue;
    }
    if ((m = /^([A-Z][\w\s-]{2,40}):\s+(.+)$/.exec(s))) {
      add(`What is ${m[1]!.trim()}?`, m[2]!);
      continue;
    }
    if ((m = /^to\s+(.{6,60}?),\s+(.+?)\.?$/i.exec(s))) add(`How do you ${m[1]!}?`, cap(m[2]!) + '.');
  }
  return out;
}

export const FLASHCARD_PROMPT = `Make study flashcards from a teacher's class notes for secondary-school students.
Use only facts in the notes. Each card: a short question on the front and the answer from the notes on the back.
Reply with JSON only: [{"front": "...", "back": "..."}], at most 20 cards.`;

// ---------- peer review: kind, specific, helpful ----------

const UNKIND = /\b(stupid|dumb|idiot|lazy|terrible|awful|garbage|trash|sucks?|worst|pathetic|useless|lame|cringe|wtf|shut up|loser)\b/i;
const VAGUE = /^(good( job| work)?|nice( job| work)?|great( job)?|looks good|well done|ok(ay)?|cool|i like it|not bad|fine|amazing|perfect|bad)[.! ]*$/i;
const SPECIFIC = /\b(paragraph|sentence|example|evidence|step|question|part|first|second|third|last|intro|conclusion|claim|because|when you|where you|your (point|answer|explanation|example|steps?|working|graph|diagram))\b/i;
const SUGGEST = /\b(could|might|try|consider|maybe|what if|next time|add|explain|include|show|instead|would be clearer|would help)\b/i;

export interface PeerCheck {
  ok: boolean;
  issues: string[];
  tips: string[];
}
/** Checks a peer comment before it is sent: kind, specific, and with one thing to try. It never rewrites the comment. */
export function checkPeerComment(comment: string): PeerCheck {
  const text = comment.trim();
  const issues: string[] = [];
  const tips: string[] = [];
  const words = text.split(/\s+/).filter(Boolean).length;
  if (UNKIND.test(text)) issues.push('Some words could hurt. Describe the work, not the person, and keep it kind.');
  if (/[A-Z]{6,}/.test(text) || /!!+/.test(text)) issues.push('All caps or lots of exclamation marks can read as shouting.');
  if (!text || VAGUE.test(text) || words < 12) issues.push('Too short or general to help. Name one specific part of their answer.');
  else if (!SPECIFIC.test(text)) tips.push('Point to a specific part: which step, sentence or example do you mean?');
  if (words >= 6 && !SUGGEST.test(text)) tips.push('Add one thing they could try next time, like "you could add an example of…".');
  if (!/\b(good|clear|strong|liked|like|great|well|nice|helpful|interesting|smart|neat)\b/i.test(text) && words >= 12) tips.push('Start with something that works well in their answer.');
  return { ok: issues.length === 0, issues, tips };
}

/** Pairs each author with reviewers: every student reviews `per` classmates and is reviewed `per` times, never themselves. */
export function pairReviewers(authors: string[], per: number, rnd: () => number): { reviewer: string; author: string }[] {
  const list = [...authors].sort(() => rnd() - 0.5);
  const n = list.length;
  if (n < 2) return [];
  const k = Math.min(per, n - 1);
  const out: { reviewer: string; author: string }[] = [];
  for (let i = 0; i < n; i++) for (let j = 1; j <= k; j++) out.push({ reviewer: list[i]!, author: list[(i + j) % n]! });
  return out;
}

// ---------- skills to careers ----------

export interface Career {
  title: string;
  how: string;
}
const CAREER_MAP: { match: RegExp; careers: Career[] }[] = [
  {
    match: /linear system|system of/i,
    careers: [
      { title: 'Logistics planner', how: 'balances two limits at once, like trucks and fuel, to find the plan that works for both' },
      { title: 'Business analyst', how: 'finds the break-even point where costs and income lines meet' },
    ],
  },
  {
    match: /slope|rate of change|first-degree|linear/i,
    careers: [
      { title: 'Civil engineer', how: 'uses slope to design ramps, roads and drainage that meet safety codes' },
      { title: 'Electrician', how: 'works with straight-line relationships like voltage and current' },
    ],
  },
  {
    match: /quadratic|factoring|factorise|factorize|trinomial|parabola|projectile|discriminant/i,
    careers: [
      { title: 'Game developer', how: 'models jumps and thrown objects with quadratic paths' },
      { title: 'Sports analyst', how: 'models the arc of a ball to study shots and throws' },
      { title: 'Architect', how: 'designs arches and curved roofs' },
    ],
  },
  {
    match: /trigonometr|right triangle|sine|cosine/i,
    careers: [
      { title: 'Surveyor', how: 'measures land and heights without climbing them' },
      { title: 'Pilot', how: 'works out headings and glide paths' },
    ],
  },
  {
    match: /photosynth|plant|leaf|leaves/i,
    careers: [
      { title: 'Agronomist', how: 'helps farms grow more food with less water and fertilizer' },
      { title: 'Climate scientist', how: 'studies how forests and oceans take up carbon dioxide' },
    ],
  },
  {
    match: /cell|organelle|microscope/i,
    careers: [
      { title: 'Medical lab technologist', how: 'looks at cells to help doctors find illness' },
      { title: 'Nurse', how: 'understands how cells and the body respond to treatment' },
    ],
  },
  {
    match: /atom|periodic|chemical|equation|conservation of mass|balanc/i,
    careers: [
      { title: 'Pharmacist', how: 'measures and balances chemicals in medicines' },
      { title: 'Environmental technician', how: 'tests water and soil for chemicals' },
    ],
  },
  {
    match: /essay|evidence|argument|writing|explain/i,
    careers: [
      { title: 'Lawyer', how: 'builds a case from evidence and explains it clearly' },
      { title: 'Journalist', how: 'backs up every claim with sources' },
    ],
  },
];
/** Careers that use the skills a student is strongest in. */
export function careersFor(skills: { code: string; description: string; strand: string; mastery: number }[]): { code: string; description: string; mastery: number; careers: Career[] }[] {
  const out: { code: string; description: string; mastery: number; careers: Career[] }[] = [];
  const used = new Set<string>();
  for (const s of [...skills].sort((a, b) => b.mastery - a.mastery)) {
    if (out.length >= 4) break;
    const hit = CAREER_MAP.find((m) => m.match.test(`${s.description} ${s.strand}`));
    if (!hit) continue;
    const careers = hit.careers.filter((c) => !used.has(c.title));
    if (!careers.length) continue;
    careers.forEach((c) => used.add(c.title));
    out.push({ code: s.code, description: s.description, mastery: s.mastery, careers });
  }
  return out;
}

// ---------- mood check-in ----------

const CONCERN = /\b(kill myself|suicid\w*|end it all|self[- ]?harm|cut(ting)? myself|hurt myself|don'?t want to (live|be here)|want to die|no reason to live)\b/i;
export const MOODS = ['Really bad', 'Not great', 'Okay', 'Good', 'Great'];
/** Whether a check-in should reach the counsellor straight away. */
export function moodNeedsCare(mood: number, note: string): 'urgent' | 'low' | null {
  if (CONCERN.test(note)) return 'urgent';
  if (mood <= 2) return 'low';
  return null;
}

// ---------- exam prep ----------

export interface PrepDay {
  date: string;
  items: { code: string; description: string; mastery: number | null; action: 'flashcards' | 'adaptive' | 'practice-test' | 'rest' }[];
}
/** Spreads weak skills over the days before a test: review and practice first, a full practice test the day before. */
export function examPlan(days: string[], weak: { code: string; description: string; mastery: number | null }[]): PrepDay[] {
  if (!days.length) return [];
  const plan: PrepDay[] = days.map((date) => ({ date, items: [] }));
  const last = plan.length - 1;
  const study = plan.slice(0, Math.max(1, last));
  weak.slice(0, Math.max(2, study.length * 2)).forEach((s, i) => {
    const day = study[i % study.length]!;
    day.items.push({ ...s, action: i < study.length ? 'adaptive' : 'flashcards' });
  });
  if (last > 0) plan[last]!.items.push({ code: '', description: 'A full practice test with fresh questions on your weakest skills', mastery: null, action: 'practice-test' });
  else plan[0]!.items.push({ code: '', description: 'A full practice test with fresh questions on your weakest skills', mastery: null, action: 'practice-test' });
  return plan;
}
