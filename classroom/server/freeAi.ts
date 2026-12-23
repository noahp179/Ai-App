// Real AI for the public demo at no cost. Free services limit how many requests each model takes a day, so
// this spreads calls over several models and moves on when one is used up. When every model is resting, the
// demo goes back to the built-in tutor, so a visitor never meets an error and nobody gets a bill.
import { openAiAdapter } from '../../src/core/ai/adapters/openai';
import { AiError } from '../../src/core/ai/types';
import type { ModelCall } from './ai';

export interface FreeModel {
  /** Shown in logs. */
  id: string;
  baseUrl: string;
  key: string;
  model: string;
  /** Extra request fields, such as how much the model may think before it answers. */
  extra?: Record<string, unknown>;
}

/** What the demo uses the real AI for. Marking and nightly checks use the built-in rules, to save requests for chats. */
export const FREE_FEATURES = new Set(['tutor', 'self-study', 'role-play', 'study group', 'answer review', 'assistant', 'co-pilot', 'worked examples', 'essay coach', 'oral check', 'flashcards', 'translation', 'reading levels', 'break it down']);

const GROQ = 'https://api.groq.com/openai/v1';
const HOUSE_STYLE = 'Write maths as plain text, such as x² + 3x or (a + b)/2. Never use LaTeX, tables or HTML. Unless JSON is asked for, keep it under 130 words.';

/** The free models this deployment has keys for, best first. Empty when there are none. */
export function freeModels(env: Record<string, string | undefined>): FreeModel[] {
  const out: FreeModel[] = [];
  const groq = env.GROQ_API_KEY?.trim();
  if (groq) {
    const low = { reasoning_effort: 'low', include_reasoning: false };
    out.push(
      { id: 'groq/gpt-oss-120b', baseUrl: GROQ, key: groq, model: 'openai/gpt-oss-120b', extra: low },
      { id: 'groq/qwen3.8-27b', baseUrl: GROQ, key: groq, model: 'qwen/qwen3.8-27b', extra: { reasoning_effort: 'none' } },
      { id: 'groq/gpt-oss-20b', baseUrl: GROQ, key: groq, model: 'openai/gpt-oss-20b', extra: low },
    );
  }
  // Any other service that speaks the same protocol can take over when those are used up.
  const base = env.DEMO_AI_BASE_URL?.trim();
  if (base && env.DEMO_AI_MODEL) out.push({ id: `backup/${env.DEMO_AI_MODEL}`, baseUrl: base, key: env.DEMO_AI_KEY?.trim() ?? '', model: env.DEMO_AI_MODEL });
  return out;
}

export class FreeAi {
  private readonly restUntil = new Map<string, number>();
  constructor(
    private readonly models: FreeModel[],
    private readonly opts: { fetch?: typeof fetch; now?: () => number; log?: (line: string) => void } = {},
  ) {}
  private at() {
    return this.opts.now?.() ?? Date.now();
  }
  private awake(): FreeModel[] {
    return this.models.filter((m) => (this.restUntil.get(m.id) ?? 0) <= this.at());
  }
  get set(): boolean {
    return this.models.length > 0;
  }
  ready(): boolean {
    return this.awake().length > 0;
  }
  /** `small` is for quick yes-or-no checks: those go to the last model first, to keep the best one for answers. */
  async call(call: ModelCall, small = false): Promise<string> {
    const list = small ? this.awake().reverse() : this.awake();
    for (const m of list) {
      try {
        const out = await openAiAdapter('openai_compatible').chat(
          { baseUrl: m.baseUrl, apiKey: m.key || null, options: { body: m.extra ?? {} }, fetch: this.opts.fetch ?? fetch, timeoutMs: 25_000 },
          { model: m.model, system: `${call.system}\n\n${HOUSE_STYLE}`, messages: call.history.map((h) => ({ role: h.role, content: h.content })), maxTokens: 2000, temperature: null, stream: false },
          () => {},
          new AbortController().signal,
        );
        const text = out.text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
        if (text) return text;
        this.opts.log?.(`free AI: ${m.id} sent an empty reply`);
      } catch (e) {
        const err = e instanceof AiError ? e : null;
        // Used up or broken: leave it alone for a while. One request that was too long says nothing about the next.
        const rest = err?.code === 'rate_limit' ? Math.min(Math.max(err.retryAfterSeconds ?? 60, 5), 6 * 3600) : err?.code === 'auth' || err?.code === 'model_not_found' ? 900 : err?.code === 'bad_request' || err?.code === 'context_length' ? 0 : 30;
        if (rest) this.restUntil.set(m.id, this.at() + rest * 1000);
        this.opts.log?.(`free AI: ${m.id} ${err?.code ?? 'failed'}${rest ? `, resting ${rest} s` : ''}`);
      }
    }
    throw new Error('No free AI model is available right now.');
  }
}
