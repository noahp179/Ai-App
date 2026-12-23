import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DemoStore } from '../../classroom/server/demoStore';
import { FreeAi, freeModels } from '../../classroom/server/freeAi';
import { createPublicDemo } from '../../classroom/server/publicDemo';

const CODE = 'maple-otter-violet-canoe';
const dir = mkdtempSync(path.join(os.tmpdir(), 'teachaid-demo-test-'));
let clock = Date.now();
/** What the pretend AI service does next. */
let service: (model: string) => { status: number; body: unknown; headers?: Record<string, string> };
const say = (content: string) => ({ status: 200, body: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
let asked: { model: string; body: Record<string, unknown> }[] = [];
const fakeFetch = (async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body)) as Record<string, unknown>;
  asked.push({ model: String(body.model), body });
  const r = service(String(body.model));
  return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
}) as unknown as typeof fetch;

const ai = new FreeAi(freeModels({ GROQ_API_KEY: 'k' }), { fetch: fakeFetch, now: () => clock });
const store = new DemoStore(null);
const demo = createPublicDemo({ dir, ai, store, ownerCode: CODE, now: () => clock, limits: { open: 2, kept: 3, aiPerVisitor: 3 } });
let base = '';

class Visitor {
  cookie = '';
  token = '';
  async raw(method: string, p: string, body?: unknown) {
    const res = await fetch(base + p, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    return res;
  }
  async call<T = Record<string, unknown>>(method: string, p: string, body?: unknown): Promise<T> {
    const res = await this.raw(method, `/api${p}`, body);
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
    return data as T;
  }
  async as(who: string) {
    this.token = (await this.call<{ token: string }>('POST', '/login', { email: `${who}@demo.teachaid`, password: 'teachaid-demo' })).token;
    return this;
  }
}
const askTutor = async (v: Visitor, content: string) => {
  const { assignment } = await v.call<{ assignment: string }>('GET', '/demo/guide');
  await v.call('POST', `/assignments/${assignment}/start`).catch(() => {});
  const s = await v.call<{ id: string }>('POST', '/ai/sessions', { assignmentId: assignment });
  const r = await v.call<{ messages: { role: string; content: string }[] }>('POST', `/ai/sessions/${s.id}/messages`, { content });
  return r.messages.at(-1)!.content;
};

beforeAll(async () => {
  await demo.ready;
  await new Promise<void>((r) => demo.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(demo.server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => {
  await demo.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('public demo', () => {
  it('makes no copy for someone who only looks at the front page', async () => {
    const v = new Visitor();
    expect(await v.call('GET', '/auth/providers')).toMatchObject({ publicDemo: true, demo: true, google: false });
    expect((await v.raw('GET', '/healthz')).status).toBe(200);
    expect((await v.raw('GET', '/api/events?token=x')).status).toBe(401);
    expect(demo.copies.size).toBe(0);
  });

  it('keeps what one visitor does away from everyone else, and starts over cleanly', async () => {
    const [a, b] = [await new Visitor().as('teacher'), await new Visitor().as('teacher')];
    await a.call('POST', '/classes', { name: 'Secret class', subject: '' });
    const names = async (v: Visitor) => (await v.call<{ name: string }[]>('GET', '/classes')).map((k) => k.name);
    expect(await names(a)).toContain('Secret class');
    expect(await names(b)).not.toContain('Secret class');
    await expect(Object.assign(new Visitor(), { cookie: b.cookie, token: a.token }).call('GET', '/me')).rejects.toMatchObject({ status: 401 });

    const link = (await a.call<{ join: string }>('GET', '/demo/info')).join;
    const phone = new Visitor();
    expect((await phone.raw('GET', link)).status).toBe(302);
    expect(await names(await phone.as('teacher'))).toContain('Secret class');

    await a.call('POST', '/demo/reset');
    expect(await names(await a.as('teacher'))).not.toContain('Secret class');
  });

  it('closes the quietest copy when too many are open, and brings it back with its changes', async () => {
    const a = await new Visitor().as('teacher');
    await a.call('POST', '/classes', { name: 'Still here', subject: '' });
    for (let i = 0; i < 2; i++) {
      clock += 1000;
      await new Visitor().as('ava');
    }
    expect([...demo.copies.values()].filter((c) => c.app).length).toBeLessThanOrEqual(2);
    expect((await a.call<{ name: string }[]>('GET', '/classes')).map((k) => k.name)).toContain('Still here');
    expect(demo.copies.size).toBeLessThanOrEqual(3);
  });

  it('deletes copies after a day', async () => {
    const a = await new Visitor().as('teacher');
    clock += 25 * 3600_000;
    await demo.sweep();
    expect(demo.copies.size).toBe(0);
    expect(readdirSync(dir).filter((f) => f.startsWith('copy-'))).toEqual([]);
    await expect(a.call('GET', '/me')).rejects.toMatchObject({ status: 401 });
  }, 60_000);

  it('answers with the real AI, moves on when a model is used up, and falls back to the built-in tutor', async () => {
    const v = await new Visitor().as('ava');
    asked = [];
    service = (m) => (m.includes('120b') ? { status: 429, body: { error: { message: 'Rate limit reached' } }, headers: { 'retry-after': '3600' } } : m.includes('20b') ? say('{"verdict":"ok"}') : say('Think about what each part of the method is for.'));
    expect(await askTutor(v, 'How does this method work?')).toBe('Think about what each part of the method is for.');
    expect(asked.map((x) => x.model)).toEqual(['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
    expect(asked[1]!.body.reasoning_effort).toBe('low');

    // The used-up model isn't asked again until its time is up.
    asked = [];
    await askTutor(v, 'Why does the method work?');
    expect(asked.map((x) => x.model)).not.toContain('openai/gpt-oss-120b');

    // Asking for the answer never reaches the AI at all.
    asked = [];
    expect(await askTutor(v, 'What is the answer to question 1?')).toMatch(/can't answer that/);
    expect(asked).toEqual([]);

    service = () => ({ status: 500, body: {} });
    const reply = await askTutor(v, 'How do I start this one?');
    expect(reply).not.toMatch(/not available/);
    expect(reply.length).toBeGreaterThan(20);
    expect((await v.call<{ ai: boolean }>('GET', '/demo/info')).ai).toBe(false);
  });

  it('gives each visitor a fair share of the real AI', async () => {
    clock += 7 * 3600_000;
    service = () => say('A real reply.');
    const v = await new Visitor().as('ava');
    const replies: string[] = [];
    for (let i = 0; i < 5; i++) replies.push(await askTutor(v, `How does step ${'abcde'[i]} of the method work?`));
    expect(replies.filter((r) => r === 'A real reply.')).toHaveLength(3);
    expect((await (await new Visitor().as('ava')).call<{ ai: boolean }>('GET', '/demo/info')).ai).toBe(true);
  });

  it('won’t store keys or fetch addresses a visitor picks', async () => {
    const v = await new Visitor().as('admin');
    await v.call('PUT', '/school', { name: 'Demo High School', ai: { provider: 'openai_compatible', baseUrl: 'http://169.254.169.254', model: 'x', key: 'k' } });
    expect((await v.call<{ ai: { provider: string; hasKey: boolean } }>('GET', '/school')).ai).toMatchObject({ provider: 'demo', hasKey: false });
    await expect(v.call('PUT', '/school/sync', { kind: 'url', url: 'https://example.com/a.csv' })).rejects.toMatchObject({ status: 403 });
    await expect(v.call('PUT', '/school/payments', { provider: 'stripe', key: 'sk_x' })).rejects.toMatchObject({ status: 403 });
  });

  it('lets a visitor switch from the parent to anyone else', async () => {
    const v = await new Visitor().as('parent');
    for (const who of ['ava', 'teacher', 'admin'] as const) {
      await v.as('parent');
      await expect(v.as(who)).resolves.toBeTruthy();
    }
  });

  it('points each person at something real to try', async () => {
    const v = new Visitor();
    expect((await (await v.as('teacher')).call<{ flagged: string }>('GET', '/demo/guide')).flagged).toMatch(/^class\/.+\/live\/.+/);
    expect((await (await v.as('parent')).call<{ child: string }>('GET', '/demo/guide')).child).toBeTruthy();
  });

  it('shows feedback and counts to the owner only', async () => {
    const v = new Visitor();
    await v.call('POST', '/demo/seen', { role: 'teacher', page: 'assistant' });
    await v.call('POST', '/demo/seen', { role: 'teacher', page: '<script>' });
    await expect(v.call('POST', '/demo/feedback', {})).rejects.toMatchObject({ status: 400 });
    await v.call('POST', '/demo/feedback', { rating: 3, text: 'Great <b>tool</b>', role: 'teacher', page: 'assistant', contact: '' });
    const open = async (code: string) => (await fetch(`${base}/demo-results`, { method: 'POST', body: new URLSearchParams({ code }) })).text();
    expect(await open('nope')).not.toContain('Great');
    const page = await open(CODE);
    expect(page).toContain('Great &#60;b&#62;tool');
    expect(page).toContain('Assistant');
    expect(page).not.toContain('<script>');
  });
});

describe('demo results store', () => {
  it('keeps what it couldn’t save and sends it next time', async () => {
    let up = false;
    const got: Record<string, unknown>[] = [];
    const s = new DemoStore({ url: 'https://db.test/', key: 'pk', code: CODE }, {
      fetch: (async (_u: string, i: RequestInit) => {
        if (!up) return new Response('', { status: 503 });
        got.push(JSON.parse(String(i.body)) as Record<string, unknown>);
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch,
    });
    s.count('visit');
    s.add({ role: 'teacher', page: 'home', rating: 2, text: 'ok', contact: '' });
    await s.flush();
    s.count('visit');
    up = true;
    await s.flush();
    await s.flush();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ p_code: CODE, p_counts: [{ name: 'visit', n: 2 }], p_feedback: [{ text: 'ok' }] });
  });
});
