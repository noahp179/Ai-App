// The public demo: one web address where every visitor gets a private copy of the demo school. Copies start
// from one freshly made school, nobody sees anybody else's, and each is thrown away after a day. That keeps
// the demo clean without a nightly wipe in the middle of someone's visit.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createClassroomServer } from './app';
import { badAddress, readUrl } from './files';
import type { DemoStore } from './demoStore';
import type { FreeAi } from './freeAi';
import { resultsPage } from './demoResults';
import { seedDemo } from './seed';

type App = ReturnType<typeof createClassroomServer>;
interface Copy {
  id: string;
  app: App | null;
  made: number;
  used: number;
  /** Requests being answered now. A copy with any is never closed. */
  busy: number;
  aiCalls: number;
}

export interface PublicDemoOptions {
  dir: string;
  staticDir?: string;
  ai: FreeAi;
  store: DemoStore;
  ownerCode: string;
  log?: (line: string) => void;
  now?: () => number;
  limits?: Partial<typeof LIMITS>;
}

export const LIMITS = {
  /** Copies held open in memory at once. The rest stay on disk and open again when their visitor comes back. */
  open: 25,
  /** Copies kept on disk at once. */
  kept: 120,
  /** How long a copy lasts, and how long before an idle one is closed. */
  lifeMs: 24 * 3600_000,
  idleMs: 15 * 60_000,
  /** Real AI replies for one visitor. After that they get the built-in tutor. */
  aiPerVisitor: 40,
  /** A copy that visitors have filled with uploads stops taking more. */
  bytes: 40_000_000,
};
const COOKIE = 'teachaid_demo';
const ID = /^[A-Za-z0-9_-]{22}$/;
const FILES = ['', '-wal', '-shm'];
const PAGES = /^[a-z][a-z-]{0,30}$/;

export function createPublicDemo(opts: PublicDemoOptions) {
  const limits = { ...LIMITS, ...opts.limits };
  const log = opts.log ?? (() => {});
  const clock = () => opts.now?.() ?? Date.now();
  const copies = new Map<string, Copy>();
  mkdirSync(opts.dir, { recursive: true });
  // Copies from before a restart have no visitor list to go with them.
  for (const f of readdirSync(opts.dir)) if (/^(copy|school)-/.test(f)) rmSync(path.join(opts.dir, f), { force: true });

  // ---------- the school every copy starts from ----------
  let template = '';
  let front: App | null = null;
  let templateDay = '';
  const today = () => new Date(clock()).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  const settings = { staticDir: opts.staticDir, log, sso: { demo: false } };
  async function makeTemplate() {
    const day = today();
    const work = path.join(opts.dir, `school-${day}-work.db`);
    const file = path.join(opts.dir, `school-${day}.db`);
    for (const s of FILES) rmSync(work + s, { force: true });
    rmSync(file, { force: true });
    const app = createClassroomServer({ dbPath: work, ...settings });
    // Nothing here is worth protecting from a power cut, and slow disks make this take minutes otherwise.
    app.db.exec('PRAGMA synchronous = OFF');
    await seedDemo(app.db);
    app.backfillPractice();
    app.tickSchedule();
    app.db.backupTo(file);
    await app.close();
    for (const s of FILES) rmSync(work + s, { force: true });
    const old = { front, template };
    front = createClassroomServer({ dbPath: `${file}-front`, ...settings, publicDemo: { ai: null } });
    template = file;
    templateDay = day;
    if (old.front) {
      await old.front.close();
      for (const f of [old.template, `${old.template}-front`]) for (const s of FILES) rmSync(f + s, { force: true });
    }
    // Also a daily sign of life, so the free results database isn’t put to sleep for being unused.
    opts.store.count('school-made');
    log(`demo school ready for ${day}`);
  }
  const ready = makeTemplate();

  // ---------- each visitor's copy ----------
  const fileOf = (id: string) => path.join(opts.dir, `copy-${id}.db`);
  const shut = async (c: Copy) => {
    const app = c.app;
    c.app = null;
    if (app) await app.close();
  };
  const remove = async (c: Copy) => {
    // The files go first, so the same visitor can have a new copy straight away while the old one closes.
    copies.delete(c.id);
    for (const s of FILES) rmSync(fileOf(c.id) + s, { force: true });
    await shut(c);
  };
  const oldest = (open: boolean) =>
    [...copies.values()].filter((c) => !c.busy && (!open || c.app)).sort((a, b) => a.used - b.used)[0];
  function openCopy(id: string): Copy | null {
    let c = copies.get(id);
    if (!c) {
      if (copies.size >= limits.kept) {
        const o = oldest(false);
        if (!o) return null;
        void remove(o);
      }
      copyFileSync(template, fileOf(id));
      c = { id, app: null, made: clock(), used: clock(), busy: 0, aiCalls: 0 };
      copies.set(id, c);
      opts.store.count('visit');
    }
    if (!c.app) {
      if ([...copies.values()].filter((x) => x.app).length >= limits.open) {
        const o = oldest(true);
        if (!o) return null;
        void shut(o);
      }
      const mine = c;
      c.used = clock();
      c.app = createClassroomServer({
        dbPath: fileOf(id),
        ...settings,
        publicDemo: {
          ai: {
            ready: () => mine.aiCalls < limits.aiPerVisitor && opts.ai.ready(),
            call: async (call, small) => {
              const text = await opts.ai.call(call, small);
              if (!small) mine.aiCalls++;
              opts.store.count(small ? 'ai:check' : 'ai:reply');
              return text;
            },
          },
        },
      });
    }
    return c;
  }
  const sweep = async () => {
    const t = clock();
    for (const c of [...copies.values()]) {
      if (c.busy) continue;
      if (t - c.made > limits.lifeMs) await remove(c);
      else if (c.app && t - c.used > limits.idleMs) await shut(c);
    }
    if (today() !== templateDay) await makeTemplate();
    await opts.store.flush();
  };
  const timer = setInterval(() => void sweep().catch((e: Error) => log(`demo sweep failed: ${e.message}`)), 60_000);
  timer.unref();

  // ---------- requests ----------
  const readJson = async (req: http.IncomingMessage, limit = 20_000): Promise<Record<string, unknown>> => {
    let text = '';
    for await (const ch of req) {
      text += String(ch);
      if (text.length > limit) return {};
    }
    try {
      const v = JSON.parse(text) as unknown;
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const isOwner = (code: string) => {
    const a = Buffer.from(code.trim().toLowerCase());
    const b = Buffer.from(opts.ownerCode.trim().toLowerCase());
    return b.length >= 12 && a.length === b.length && timingSafeEqual(a, b);
  };
  let wrong: number[] = [];

  const server = http.createServer(async (req, res) => {
    const url = readUrl(req.url);
    if (!url) return badAddress(res);
    const p = url.pathname;
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    try {
      if (p === '/healthz') return send(200, { ok: true });
      if (p === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /\n');
      await ready;
      const https = req.headers['x-forwarded-proto'] === 'https';
      const setId = (id: string) => res.setHeader('set-cookie', `${COOKIE}=${id}; Path=/; Max-Age=${limits.lifeMs / 1000}; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`);
      const had = req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`))?.[1] ?? '';

      if (p === '/demo-results') {
        const html = (status: number, body: string) => void res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" }).end(body);
        if (req.method !== 'POST') return html(200, resultsPage(null));
        wrong = wrong.filter((t) => clock() - t < 3600_000);
        if (wrong.length >= 20) return html(429, resultsPage(null, 'Too many wrong codes. Try again in an hour.'));
        let body = '';
        for await (const ch of req) if (body.length < 1000) body += String(ch);
        if (!isOwner(new URLSearchParams(body).get('code') ?? '')) {
          wrong.push(clock());
          return html(403, resultsPage(null, 'That code isn’t right.'));
        }
        return html(200, resultsPage(await opts.store.report()));
      }
      // A second device joins the same copy, so one person can be the teacher on a laptop and a student on a phone.
      const join = p.match(/^\/demo-join\/([^/]+)$/);
      if (join) {
        if (ID.test(join[1]!) && copies.has(join[1]!)) setId(join[1]!);
        return void res.writeHead(302, { location: '/' }).end();
      }
      if (p === '/api/demo/info' && req.method === 'GET') {
        const c = copies.get(had);
        return send(200, { on: true, ai: opts.ai.set && opts.ai.ready() && (c?.aiCalls ?? 0) < limits.aiPerVisitor, join: c ? `/demo-join/${c.id}` : null });
      }
      if (p === '/api/demo/seen' && req.method === 'POST') {
        const b = await readJson(req, 500);
        if (typeof b.page === 'string' && PAGES.test(b.page) && ['teacher', 'student', 'parent'].includes(String(b.role))) opts.store.count(`page:${String(b.role)}:${b.page}`);
        return send(200, { ok: true });
      }
      if (p === '/api/demo/feedback' && req.method === 'POST') {
        const b = await readJson(req);
        const s = (k: string, max: number) => (typeof b[k] === 'string' ? b[k].trim().slice(0, max) : '');
        const rating = [1, 2, 3].includes(b.rating as number) ? (b.rating as number) : null;
        if (!s('text', 3000) && !rating) return send(400, { error: 'Pick a face or write a few words first.' });
        opts.store.add({ role: s('role', 20), page: s('page', 80), rating, text: s('text', 3000), contact: s('contact', 200) });
        opts.store.count('feedback');
        void opts.store.flush();
        return send(200, { ok: true });
      }
      if (p === '/api/demo/reset' && req.method === 'POST') {
        const c = copies.get(had);
        if (c) await remove(c);
        opts.store.count('start-over');
        return send(200, { ok: true });
      }
      // The web pages and the sign-in options are the same for everyone, so looking at them makes no copy.
      if (!p.startsWith('/api/') || p === '/api/auth/providers' || p.startsWith('/api/calendar/')) return void front!.server.emit('request', req, res);

      const id = ID.test(had) ? had : randomBytes(16).toString('base64url');
      const live = p === '/api/events';
      // An open page asking for updates from a copy that is gone. The page's next request takes it to the sign-in page.
      if (live && !copies.has(id)) return send(401, { error: 'Please sign in.' });
      const c = openCopy(id);
      if (!c) return send(503, { error: 'The demo is full right now. Please try again in a few minutes.' });
      setId(id);
      if (req.method !== 'GET' && !live && Number(req.headers['content-length'] ?? 0) > 100_000 && existsSync(fileOf(id)) && statSync(fileOf(id)).size > limits.bytes)
        return send(413, { error: 'Your copy of the demo is full of files. Start over to clear it.' });
      if (!live) {
        c.used = clock();
        c.busy++;
        res.once('close', () => {
          c.busy--;
          c.used = clock();
        });
      }
      c.app!.server.emit('request', req, res);
    } catch (e) {
      log(`demo error ${req.method} ${p}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      if (!res.headersSent) send(500, { error: 'Something went wrong on the server.' });
      else res.end();
    }
  });

  return {
    server,
    ready,
    sweep,
    copies,
    close: async () => {
      clearInterval(timer);
      await ready;
      await opts.store.flush();
      for (const c of [...copies.values()]) await remove(c);
      await front?.close();
      await new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      });
    },
  };
}
