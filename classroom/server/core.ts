// Shared building blocks for the classroom API: errors, database row types and input checks.
import { randomBytes, randomUUID } from 'node:crypto';
import type { Assignment, Me, Question } from '../shared';
import { checkVars, cleanVars } from '../variants';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Row = Record<string, unknown>;
export type UserRow = { id: string; school_id: string; email: string; name: string; role: Me['role']; password_hash: string };
export type AssignmentRow = {
  id: string;
  class_id: string;
  title: string;
  kind: Assignment['kind'];
  instructions: string;
  materials: string;
  questions: string;
  ai_mode: Assignment['aiMode'];
  ai_max_messages: number;
  ai_blocked_topics: string;
  ai_weight: number;
  time_limit_min: number | null;
  due_at: string | null;
  status: Assignment['status'];
  target_group: string;
  published_at: string | null;
  publish_at: string | null;
  created_at: string;
  practice_of?: string | null;
  practice_for?: string | null;
  show_thinking?: number;
  lockdown?: number;
  draws?: string;
  oral_check?: number;
  peer_review?: number;
  tools?: string;
  reading?: string;
  resubmit?: string;
};
export type ClassRow = { id: string; school_id: string; teacher_id: string; name: string; subject: string; join_code: string; mark_categories?: string; grade?: number | null; sis_code?: string };
export interface Ctx {
  method: string;
  url: URL;
  body: Row;
  user: UserRow | null;
  /** The caller's sign-in token and network address, for signing out and for slowing down password guessing. */
  token: string | null;
  ip: string;
}
export type Handler = (c: Ctx, params: string[]) => unknown | Promise<unknown>;

export const code = (n: number) => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(n);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
};

/** What a field is called on screen, so an error never shows the name used in the code. */
const LABELS: Record<string, string> = {
  joinCode: 'The class code',
  teacherCode: 'The school code',
  code: 'The code',
  schoolName: 'The school name',
  dueAt: 'The due date',
  timeLimitMin: 'The time limit',
  aiMaxMessages: 'Messages per student',
  aiWeight: 'How much AI use counts',
  dueDays: 'The number of days',
  csv: 'The list',
  body: 'The message',
  current: 'Your current password',
  password: 'The password',
  prompt: 'The question',
  dataUrl: 'The file',
  name: 'The name',
  title: 'The title',
};
const label = (key: string) => LABELS[key] ?? `The ${key.replace(/([A-Z])/g, ' $1').toLowerCase()}`;

export function str(body: Row, key: string, opts: { max?: number; optional?: boolean; min?: number } = {}): string {
  const v = body[key];
  if (v === undefined || v === null || v === '') {
    if (opts.optional) return '';
    throw new HttpError(400, `${label(key)} is missing.`);
  }
  if (typeof v !== 'string') throw new HttpError(400, `${label(key)} must be text.`);
  const t = v.trim();
  if (!t && !opts.optional) throw new HttpError(400, `${label(key)} is missing.`);
  if (opts.min && t.length < opts.min) throw new HttpError(400, `${label(key)} must be at least ${opts.min} characters.`);
  if (t.length > (opts.max ?? 200)) throw new HttpError(400, `${label(key)} is too long. Keep it under ${(opts.max ?? 200).toLocaleString('en-CA')} characters.`);
  return t;
}
/** An email address someone signs in with. */
export function emailOf(body: Row): string {
  const e = str(body, 'email').toLowerCase();
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]+$/.test(e)) throw new HttpError(400, 'That email doesn’t look right. Check it for typos.');
  return e;
}
export function num(body: Row, key: string, fallback: number | null, min: number, max: number): number | null {
  const v = body[key];
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label(key)} must be between ${min} and ${max}.`);
  return n;
}

export function parseQuestions(v: unknown): Question[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 100) throw new HttpError(400, 'An assignment can have up to 100 questions.');
  return v.map((raw, i) => {
    const q = (raw && typeof raw === 'object' ? raw : {}) as Row;
    const type = q.type;
    if (type !== 'mc' && type !== 'numeric' && type !== 'short' && type !== 'long') throw new HttpError(400, `Question ${i + 1} has an unknown type.`);
    const prompt = str(q, 'prompt', { max: 4000 });
    const answer = typeof q.answer === 'string' ? q.answer.trim().slice(0, 4000) : String(q.answer ?? '');
    const choices = type === 'mc' ? (Array.isArray(q.choices) ? q.choices.map((c) => String(c).trim()).filter(Boolean).slice(0, 10) : []) : undefined;
    if (type === 'mc' && (!choices || choices.length < 2)) throw new HttpError(400, `Question ${i + 1} needs at least two choices.`);
    if (type === 'mc' && choices && !choices.includes(answer)) throw new HttpError(400, `Question ${i + 1}: pick which choice is the right answer.`);
    const vars = type === 'numeric' || type === 'mc' || type === 'short' ? cleanVars(q.vars) : undefined;
    if (type === 'numeric' && !vars && (!answer || !Number.isFinite(Number(answer)))) throw new HttpError(400, `Question ${i + 1}: the answer must be a number.`);
    if (vars) {
      const problem = checkVars({ id: 'x', type, prompt, answer, points: 1, vars } as Question);
      if (problem) throw new HttpError(400, `Question ${i + 1} ${problem}.`);
    }
    const points = Number(q.points ?? 1);
    return {
      id: typeof q.id === 'string' && q.id ? q.id.slice(0, 40) : randomUUID().slice(0, 8),
      type,
      prompt,
      answer,
      points: Number.isFinite(points) && points > 0 ? Math.min(points, 100) : 1,
      ...(choices ? { choices } : {}),
      ...(typeof q.explanation === 'string' && q.explanation.trim() ? { explanation: q.explanation.trim().slice(0, 4000) } : {}),
      ...(Array.isArray(q.skills) && q.skills.length ? { skills: q.skills.map((x) => String(x).trim().slice(0, 20)).filter(Boolean).slice(0, 6) } : {}),
      ...(typeof q.category === 'string' && q.category.trim() ? { category: q.category.trim().slice(0, 8) } : {}),
      ...(typeof q.rubricId === 'string' && q.rubricId && (type === 'short' || type === 'long') ? { rubricId: q.rubricId.slice(0, 40) } : {}),
      ...(vars ? { vars } : {}),
    };
  });
}
