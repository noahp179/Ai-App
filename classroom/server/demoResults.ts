// The owner's page: what visitors to the public demo said and used. Plain HTML, behind the owner's code.
import type { DemoReport } from './demoStore';

const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const FACES: Record<number, string> = { 1: '😕 Confusing', 2: '🙂 Okay', 3: '😍 Love it' };
const label = (s: string) => (s === 'home' ? 'Home' : s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, ' '));

export function resultsPage(r: (DemoReport & { saved: boolean }) | null, error = ''): string {
  let body: string;
  if (!r) {
    body = `<form method="post" class="card"><h1>Demo results</h1><p>What visitors said and which features they used. Only the owner can open this.</p>${error ? `<p class="bad">${esc(error)}</p>` : ''}<label>Owner code<input name="code" type="password" autocomplete="current-password" required autofocus></label><button>Open</button></form>`;
  } else {
    const total = (name: string) => r.counts.filter((c) => c.name === name).reduce((a, c) => a + c.n, 0);
    const pages = new Map<string, { role: string; page: string; n: number }>();
    for (const c of r.counts) {
      const m = c.name.match(/^page:([a-z]+):(.+)$/);
      if (!m) continue;
      const p = pages.get(c.name) ?? { role: m[1]!, page: m[2]!, n: 0 };
      p.n += c.n;
      pages.set(c.name, p);
    }
    const top = [...pages.values()].sort((a, b) => b.n - a.n);
    const days = new Map<string, number>();
    for (const c of r.counts) if (c.name === 'visit') days.set(c.day, (days.get(c.day) ?? 0) + c.n);
    const stat = (n: number, what: string) => `<div class="stat"><b>${n}</b><span>${what}</span></div>`;
    const feedback = [...r.feedback].sort((a, b) => b.at.localeCompare(a.at));
    const when = (iso: string) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' });
    body = `<h1>Demo results</h1>${r.saved ? '' : '<p class="bad">No results database is connected, so this shows only what happened since the last restart.</p>'}
<div class="stats">${stat(total('visit'), 'demo schools opened')}${stat(total('ai:reply'), 'real AI replies')}${stat(feedback.length, 'pieces of feedback')}</div>
<section class="card"><h2>Feedback</h2>${
      feedback.length
        ? feedback.map((f) => `<article><p class="meta">${[f.rating ? FACES[f.rating] : '', f.role && label(f.role), f.page && `on ${label(f.page)}`, when(f.at)].filter(Boolean).map((x) => esc(String(x))).join(' · ')}</p>${f.text ? `<p class="said">${esc(f.text)}</p>` : ''}${f.contact ? `<p class="meta">Reply to: ${esc(f.contact)}</p>` : ''}</article>`).join('')
        : '<p>Nothing yet.</p>'
    }</section>
<section class="card"><h2>Most opened pages</h2>${top.length ? `<table><tr><th>Page</th><th>As</th><th>Times opened</th></tr>${top.slice(0, 40).map((p) => `<tr><td>${esc(label(p.page))}</td><td>${esc(label(p.role))}</td><td>${p.n}</td></tr>`).join('')}</table>` : '<p>Nothing yet.</p>'}</section>
<section class="card"><h2>Demo schools opened each day</h2>${days.size ? `<table><tr><th>Day</th><th>Opened</th></tr>${[...days].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 60).map(([d, n]) => `<tr><td>${esc(d)}</td><td>${n}</td></tr>`).join('')}</table>` : '<p>Nothing yet.</p>'}</section>`;
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>TeachAID demo results</title><style>
body{font:16px/1.5 system-ui,sans-serif;color:#1d2433;background:#f6f7fb;margin:0;padding:24px 16px}main{max-width:760px;margin:auto}h1{font-size:26px;margin:0 0 12px}h2{font-size:18px;margin:0 0 8px}
.card{background:#fff;border:1px solid #e3e7ef;border-radius:12px;padding:20px;margin:16px 0;display:block}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.stat{background:#fff;border:1px solid #e3e7ef;border-radius:12px;padding:14px}.stat b{display:block;font-size:26px}.stat span,.meta{color:#667085;font-size:14px}
article{border-top:1px solid #e3e7ef;padding:12px 0}article p{margin:0}.said{white-space:pre-wrap;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:8px 4px;border-top:1px solid #e3e7ef}th{border:0;color:#667085;font-size:14px;font-weight:500}
label{display:grid;gap:4px}input{font:inherit;padding:10px;border:1px solid #cfd6e4;border-radius:8px}button{font:inherit;font-weight:600;margin-top:12px;padding:10px 20px;border:0;border-radius:8px;background:#3b5bdb;color:#fff}.bad{color:#c2255c}</style><main>${body}</main></html>`;
}
