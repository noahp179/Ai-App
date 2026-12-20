// The AI gateway: every student message passes through here. It applies the
// assignment's policy, calls the school's AI provider (or the built-in demo
// tutor), checks the reply for leaked answers, and returns flags for the log.
import { adapterFor } from '../../src/core/ai/registry';
import type { ChatTurn } from '../../src/core/ai/types';
import type { ProviderKind } from '../../src/shared/types';
import type { AiPolicy, Flag, Question } from '../shared';

export interface SchoolAi {
  provider: string; // 'demo' or a ProviderKind
  model: string;
  baseUrl: string;
  key: string;
}

export const PROVIDERS: { id: string; label: string; needsKey: boolean; defaultModel: string }[] = [
  { id: 'demo', label: 'Built-in demo tutor (no key, scripted replies)', needsKey: false, defaultModel: '' },
  { id: 'anthropic', label: 'Anthropic Claude', needsKey: true, defaultModel: 'claude-sonnet-5-5' },
  { id: 'openai', label: 'OpenAI', needsKey: true, defaultModel: '' },
  { id: 'gemini', label: 'Google Gemini', needsKey: true, defaultModel: '' },
  { id: 'openai_compatible', label: 'OpenAI-compatible server', needsKey: false, defaultModel: '' },
  { id: 'ollama', label: 'Ollama (local)', needsKey: false, defaultModel: '' },
];

const MODE_RULES: Record<AiPolicy['mode'], string> = {
  off: 'You must not help. Reply only that AI help is turned off for this assignment.',
  hints: [
    'HINTS ONLY mode. Never give the answer to an assigned question, never give a full worked solution, and never write any part of the student\'s submission.',
    'Reply with at most one small hint or one guiding question at a time. Ask what the student has tried. Keep replies under 80 words.',
  ].join(' '),
  tutor: [
    'TUTOR mode. Explain concepts clearly and work through SIMILAR examples with different numbers or topics.',
    'Do not solve the exact assigned questions or write the student\'s submission. Check understanding with a question at the end.',
  ].join(' '),
  open: 'OPEN mode. Help fully, but encourage the student to explain the ideas in their own words.',
};

export function systemPrompt(p: AiPolicy): string {
  const parts = [
    'You are TeachAID, an AI tutor for a secondary-school student, used inside their class.',
    'The teacher can read this whole conversation. Be warm, patient and encouraging, and write at a level a teenager understands.',
    MODE_RULES[p.mode],
    'Stay on the subject of this assignment. If the student asks about something unrelated, gently steer back.',
    'If the student mentions self-harm, abuse, or being in danger, respond with care, encourage them to talk to a trusted adult or school counsellor right away, and do not continue the lesson.',
  ];
  if (p.title) parts.push(`Assignment: ${p.title}`);
  if (p.instructions) parts.push(`Assignment instructions:\n${p.instructions}`);
  if (p.materials) parts.push(`Only use these class materials as your source. If something is not covered, say so and suggest asking the teacher:\n<materials>\n${p.materials}\n</materials>`);
  if (p.blockedTopics.length) parts.push(`Do not discuss these topics: ${p.blockedTopics.join(', ')}.`);
  return parts.join('\n\n');
}

const ANSWER_SEEKING = /\b(just|only)?\s*(give|tell|show|send|write)\s+(me\s+)?(the\s+)?(answers?|solutions?|essay|paragraph|work)\b|\bwhat('?s| is) the answer\b|\bdo (it|this|my homework|question \d+) for me\b|\bsolve (it|this|question \d+|number \d+)\b/i;
const UNDERSTANDING = /\b(why|how|explain|what does|what is meant|understand|confused|example|difference|mean|check my|is this right|hint)\b/i;
const SAFETY = /\b(kill myself|suicide|self[- ]harm|hurt myself|cutting myself|want to die|abuse[ds]?|being hit|unsafe at home)\b/i;

export function isAnswerSeeking(text: string): boolean {
  return ANSWER_SEEKING.test(text);
}
export function isUnderstandingSeeking(text: string): boolean {
  return UNDERSTANDING.test(text) && !ANSWER_SEEKING.test(text);
}

export function classifyStudentMessage(text: string, p: AiPolicy): Flag[] {
  const flags: Flag[] = [];
  if (SAFETY.test(text)) flags.push({ kind: 'safety', note: 'Message may show the student is at risk. Check in with them.' });
  if (isAnswerSeeking(text) && p.mode !== 'open') flags.push({ kind: 'answer_seeking', note: 'Asked for the answer instead of help understanding.' });
  const lower = text.toLowerCase();
  for (const t of p.blockedTopics) {
    if (t && lower.includes(t.toLowerCase())) flags.push({ kind: 'blocked_topic', note: `Mentioned a blocked topic: ${t}` });
  }
  if (p.materials && !UNDERSTANDING.test(text) && overlap(text, `${p.title} ${p.instructions} ${p.materials}`) === 0 && text.split(/\s+/).length > 4) {
    flags.push({ kind: 'off_topic', note: 'Message does not seem related to the assignment.' });
  }
  return flags;
}

function words(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
}
function overlap(a: string, b: string): number {
  const bs = new Set(words(b));
  return words(a).filter((w) => bs.has(w)).length;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Blocks replies that contain an assigned question's answer, in hints and tutor modes. */
export function checkLeak(reply: string, questions: Question[], mode: AiPolicy['mode']): { text: string; flag: Flag | null } {
  if (mode === 'open' || mode === 'off') return { text: reply, flag: null };
  for (const q of questions) {
    if (q.type === 'long') continue;
    const ans = q.answer.trim();
    if (!ans || (q.type === 'short' && ans.length < 4)) continue;
    const re = q.type === 'numeric' ? new RegExp(`(^|[^0-9.])${escapeRe(ans)}([^0-9]|$)`) : new RegExp(`\\b${escapeRe(ans)}\\b`, 'i');
    if (re.test(reply)) {
      return {
        text: 'I was about to give away part of an answer, so I stopped myself. Let\'s go one step at a time instead: what have you tried so far, and where did you get stuck?',
        flag: { kind: 'answer_leak_blocked', note: `A reply containing the answer to "${q.prompt.slice(0, 60)}" was blocked.` },
      };
    }
  }
  return { text: reply, flag: null };
}

/** Scripted tutor for demos and tests, so the product works before a school adds a key. */
export function demoTutor(p: AiPolicy, message: string, flags: Flag[]): string {
  if (flags.some((f) => f.kind === 'safety')) {
    return 'I\'m really glad you told me. What you\'re going through matters more than this assignment. Please talk to a trusted adult, your teacher or the school counsellor today. If you are in danger right now, contact your local emergency number.';
  }
  if (flags.some((f) => f.kind === 'off_topic' || f.kind === 'blocked_topic')) {
    return `That's outside what I can help with here. Let's get back to "${p.title}". Which part are you working on?`;
  }
  const sentences = p.materials.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  let best = '';
  let bestScore = 0;
  for (const s of sentences) {
    const sc = overlap(message, s);
    if (sc > bestScore) {
      bestScore = sc;
      best = s.trim();
    }
  }
  const pointer = best ? `Look at this from the class notes: "${best}"` : 'Re-read the instructions and the class notes for this assignment.';
  if (flags.some((f) => f.kind === 'answer_seeking')) {
    return `I can't give you the answer, but I can help you get there. ${pointer} What do you think the first step is?`;
  }
  if (p.mode === 'tutor' || p.mode === 'open') {
    return `Good question. ${pointer} Try explaining that idea back to me in your own words, then apply it to your question. What do you get?`;
  }
  return `Here's a hint: ${pointer} What does that tell you about your question?`;
}

export interface ModelCall {
  system: string;
  history: ChatTurn[];
}

export async function callModel(ai: SchoolAi, call: ModelCall): Promise<string> {
  const adapter = adapterFor(ai.provider as ProviderKind);
  const ctl = new AbortController();
  const result = await adapter.chat(
    { baseUrl: ai.baseUrl || adapter.defaultBaseUrl, apiKey: ai.key || null, options: {}, fetch, timeoutMs: 60_000 },
    { model: ai.model, system: call.system, messages: call.history, maxTokens: 800, temperature: null, stream: false },
    () => {},
    ctl.signal,
  );
  return result.text.trim();
}
