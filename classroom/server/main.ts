#!/usr/bin/env node
// TeachAID classroom server: the API and the built web app on one port.
//
//   npm run classroom -- [--port 8080] [--host 0.0.0.0] [--db ./classroom.db] [--seed-demo]
//   node dist/classroom/main.js --public-demo      a copy of the demo school for every visitor (docs/DEMO-HOSTING.md)
import os from 'node:os';
import path from 'node:path';
import { createClassroomServer } from './app';
import { code } from './core';
import { DemoStore } from './demoStore';
import { FreeAi, freeModels } from './freeAi';
import { createPublicDemo } from './publicDemo';
import { seedDemo } from './seed';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const port = Number(arg('port', process.env.PORT ?? '8080'));
const host = arg('host', process.env.HOST ?? '127.0.0.1');
const dbPath = path.resolve(arg('db', process.env.TEACHAID_DB ?? 'classroom.db'));
const staticDir = path.resolve(__dirname, '../classroom-web');
const env = process.env;
const ssoApp = (id: string | undefined, secret: string | undefined) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
const sso = {
  publicUrl: env.TEACHAID_PUBLIC_URL,
  google: ssoApp(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
  microsoft: ssoApp(env.MICROSOFT_CLIENT_ID, env.MICROSOFT_CLIENT_SECRET),
  // The demo shows a pretend provider page so sign-in can be tried without app keys.
  demo: process.argv.includes('--seed-demo'),
};
const log = (l: string) => console.log(`${new Date().toISOString()} ${l}`);

function publicDemo() {
  const ai = new FreeAi(freeModels(env), { log });
  const ownerCode = env.DEMO_OWNER_CODE ?? '';
  const saved = env.DEMO_STORE_URL && env.DEMO_STORE_KEY && ownerCode ? { url: env.DEMO_STORE_URL, key: env.DEMO_STORE_KEY, code: ownerCode } : null;
  const demo = createPublicDemo({ dir: path.resolve(env.DEMO_DIR ?? path.join(os.tmpdir(), 'teachaid-demo')), staticDir, ai, store: new DemoStore(saved, { log }), ownerCode, log });
  demo.server.listen(port, host, () => log(`TeachAID public demo on http://${host}:${port}. Real AI: ${ai.set ? 'on' : 'off (no key)'}. Results: ${saved ? 'saved' : 'this process only'}.`));
  demo.ready.catch((e: Error) => {
    log(`could not make the demo school: ${e.stack ?? e.message}`);
    process.exit(1);
  });
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void demo.close().then(() => process.exit(0)));
}

/** Anyone who finds a real site must not be able to open a school on it, so there is always a code. */
function schoolCode(): string | undefined {
  if (process.argv.includes('--seed-demo')) return undefined;
  const given = env.TEACHAID_SCHOOL_CODE?.trim();
  if (given) return given;
  const made = code(10);
  log(`To create a school, use this invite code: ${made}. It changes at every restart. Set TEACHAID_SCHOOL_CODE to choose your own.`);
  return made;
}

function oneSchool() {
  const { server, db, close, tickSchedule, backfillPractice } = createClassroomServer({ dbPath, staticDir, sso, log, schoolCode: schoolCode() });
  async function start() {
    if (process.argv.includes('--seed-demo')) {
      const r = await seedDemo(db);
      if (r) console.log(`Personal practice made for ${backfillPractice()} students.`);
      if (r) console.log(`Demo school created. Teacher: ${r.teacher} / ${r.password}. Students include ${r.students.join(', ')} / ${r.password}.`);
      else console.log('Demo school already exists.');
    }
    // Catch up on scheduled posts and reminders straight away rather than after the first minute.
    tickSchedule();
    server.listen(port, host, () => console.log(`TeachAID on http://${host}:${port} (database ${dbPath})`));
  }
  void start();
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void close().then(() => process.exit(0)));
}

if (process.argv.includes('--public-demo')) publicDemo();
else oneSchool();
