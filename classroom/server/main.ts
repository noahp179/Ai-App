#!/usr/bin/env node
// TeachAID classroom server: the API and the built web app on one port.
//
//   npm run classroom -- [--port 8080] [--host 0.0.0.0] [--db ./classroom.db] [--seed-demo]
import path from 'node:path';
import { createClassroomServer } from './app';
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
const { server, db, close, tickSchedule, backfillPractice } = createClassroomServer({ dbPath, staticDir, sso, log: (l) => console.log(`${new Date().toISOString()} ${l}`) });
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
