import type { GradeScale, MarkCategory, Question, QuestionResult, Rubric } from '../shared';

/** Lowest percent for each band, highest first. */
const LETTER_BANDS: [number, string][] = [
  [90, 'A+'],
  [85, 'A'],
  [80, 'A-'],
  [77, 'B+'],
  [73, 'B'],
  [70, 'B-'],
  [67, 'C+'],
  [63, 'C'],
  [60, 'C-'],
  [57, 'D+'],
  [53, 'D'],
  [50, 'D-'],
  [0, 'F'],
];
/** Achievement levels as Ontario reports them (level 4 = 80–100%, level 1 = 50–59%, R = below 50%). */
const LEVEL_BANDS: [number, string][] = [
  [95, '4+'],
  [87, '4'],
  [80, '4-'],
  [77, '3+'],
  [73, '3'],
  [70, '3-'],
  [67, '2+'],
  [63, '2'],
  [60, '2-'],
  [57, '1+'],
  [53, '1'],
  [50, '1-'],
  [0, 'R'],
];

export const SCALE_LABELS: Record<GradeScale, string> = {
  percent: 'Percentages',
  letter: 'Letter grades (A+ to F)',
  levels: 'Achievement levels (4+ to R)',
};

export const DEFAULT_CATEGORIES: MarkCategory[] = [
  { id: 'K', name: 'Knowledge and understanding', weight: 25 },
  { id: 'T', name: 'Thinking and investigation', weight: 25 },
  { id: 'C', name: 'Communication', weight: 25 },
  { id: 'A', name: 'Application', weight: 25 },
];

export function isScale(v: unknown): v is GradeScale {
  return v === 'percent' || v === 'letter' || v === 'levels';
}

/** A percent shown in the school's scale, e.g. "78%", "B+" or "3+ (78%)". */
export function formatMark(percent: number | null | undefined, scale: GradeScale, withPercent = false): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return '–';
  const p = Math.round(percent);
  if (scale === 'percent') return `${p}%`;
  const bands = scale === 'letter' ? LETTER_BANDS : LEVEL_BANDS;
  const band = bands.find(([min]) => p >= min)![1];
  return withPercent ? `${band} (${p}%)` : band;
}

export function parseCategories(raw: string | null | undefined): MarkCategory[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as MarkCategory[];
    return Array.isArray(v) ? v.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && Number(c.weight) >= 0) : [];
  } catch {
    return [];
  }
}

export function cleanCategories(v: unknown): MarkCategory[] {
  if (!Array.isArray(v)) return [];
  const out: MarkCategory[] = [];
  for (const raw of v.slice(0, 8)) {
    const c = raw as Partial<MarkCategory>;
    const name = String(c.name ?? '').trim().slice(0, 60);
    if (!name) continue;
    const id = String(c.id ?? '').trim().slice(0, 8) || name.slice(0, 1).toUpperCase();
    if (out.some((x) => x.id === id)) continue;
    const weight = Math.max(0, Math.min(100, Math.round(Number(c.weight) || 0)));
    out.push({ id, name, weight });
  }
  return out;
}

export interface TermItem {
  finalPercent: number;
  aiScore: number | null;
  detail: QuestionResult[];
  questions: Question[];
}

export interface TermMark {
  percent: number | null;
  byCategory: { id: string; name: string; weight: number; percent: number | null }[];
  aiAverage: number | null;
  count: number;
}

/**
 * A term mark from graded work. With categories, each category's mark is points earned over points possible on the
 * questions tagged with it, and the term mark is the weighted mean of the categories that have marks. Questions with no
 * category count in an "Other" group weighted like the average category. Without categories, it is the mean of the
 * assignment marks (which include the AI-use part).
 */
export function termMark(items: TermItem[], categories: MarkCategory[]): TermMark {
  const ai = items.map((i) => i.aiScore).filter((x): x is number => x !== null);
  const aiAverage = ai.length ? ai.reduce((s, x) => s + x, 0) / ai.length : null;
  if (!items.length) return { percent: null, byCategory: categories.map((c) => ({ ...c, percent: null })), aiAverage, count: 0 };
  if (!categories.length) {
    return { percent: items.reduce((s, i) => s + i.finalPercent, 0) / items.length, byCategory: [], aiAverage, count: items.length };
  }
  const sums = new Map<string, { earned: number; max: number }>();
  for (const it of items) {
    for (const r of it.detail) {
      const q = it.questions.find((x) => x.id === r.questionId);
      const cat = q?.category && categories.some((c) => c.id === q.category) ? q.category : 'other';
      const s = sums.get(cat) ?? { earned: 0, max: 0 };
      s.earned += r.earned;
      s.max += r.max;
      sums.set(cat, s);
    }
  }
  const avgWeight = categories.reduce((s, c) => s + c.weight, 0) / categories.length;
  const rows = categories.map((c) => {
    const s = sums.get(c.id);
    return { ...c, percent: s && s.max ? (s.earned / s.max) * 100 : null };
  });
  const other = sums.get('other');
  const all = [...rows, ...(other && other.max ? [{ id: 'other', name: 'Other', weight: avgWeight, percent: (other.earned / other.max) * 100 }] : [])];
  const counted = all.filter((r) => r.percent !== null && r.weight > 0);
  const totalW = counted.reduce((s, r) => s + r.weight, 0);
  const percent = totalW ? counted.reduce((s, r) => s + r.weight * r.percent!, 0) / totalW : null;
  return { percent, byCategory: all, aiAverage, count: items.length };
}

export function cleanRubric(v: unknown): Pick<Rubric, 'title' | 'criteria'> {
  const r = (v ?? {}) as Partial<Rubric>;
  const title = String(r.title ?? '').trim().slice(0, 120);
  const criteria = (Array.isArray(r.criteria) ? r.criteria : [])
    .slice(0, 10)
    .map((c, i) => ({
      id: String(c?.id ?? '').slice(0, 20) || `c${i + 1}`,
      name: String(c?.name ?? '').trim().slice(0, 80),
      levels: [0, 1, 2, 3].map((k) => String(c?.levels?.[k] ?? '').trim().slice(0, 300)),
    }))
    .filter((c) => c.name);
  return { title, criteria };
}

/** Points for a question graded with a rubric: the levels picked (1–4) over the most possible, scaled to the question's points. */
export function rubricPoints(rubric: Pick<Rubric, 'criteria'>, picks: Record<string, number>, points: number): number {
  if (!rubric.criteria.length) return 0;
  const got = rubric.criteria.reduce((s, c) => s + Math.max(0, Math.min(4, Math.round(Number(picks[c.id]) || 0))), 0);
  return Math.round((got / (4 * rubric.criteria.length)) * points * 2) / 2;
}
