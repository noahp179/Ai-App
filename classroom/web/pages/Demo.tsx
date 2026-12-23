// Everything the public demo adds on top of the app: a strip with who you are being, three things to try,
// and feedback. None of it shows in a real school.
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Lightbulb, MessageSquareHeart, X } from 'lucide-react';
import type { Me } from '../../shared';
import { api, setToken, useLoad, useRoute } from '../api';
import { Err, Field, sure, useAction } from '../ui';

type Who = 'teacher' | 'student' | 'parent' | 'admin';
export const DEMO_PEOPLE: { who: Who; label: string; email: string }[] = [
  { who: 'teacher', label: 'Teacher', email: 'teacher@demo.teachaid' },
  { who: 'student', label: 'Student', email: 'ava@demo.teachaid' },
  { who: 'parent', label: 'Parent', email: 'parent@demo.teachaid' },
  { who: 'admin', label: 'Administrator', email: 'admin@demo.teachaid' },
];
const whoOf = (me: Me): Who => me.role;

export const demoSignIn = (email: string) => api<{ token: string; me: Me }>('POST', '/login', { email, password: 'teachaid-demo' });
/** Everything on the page belongs to the person you were, so it starts again as the new one. */
async function become(email: string, hash = '#/') {
  const out = await demoSignIn(email);
  setToken(out.token);
  history.replaceState(null, '', hash);
  location.reload();
}

const store = {
  get: (k: string): string[] => {
    try {
      return JSON.parse(localStorage.getItem(k) ?? '[]') as string[];
    } catch {
      return [];
    }
  },
  set: (k: string, v: string[]) => localStorage.setItem(k, JSON.stringify(v)),
};
const TRIED = 'teachaid.demo.tried';
const GREETED = 'teachaid.demo.greeted';

function Box({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return createPortal(
    <div className="ob-backdrop demo-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ob-modal demo-box" role="dialog" aria-modal="true" aria-label={label}>
        <div className="row between demo-box-head">
          <h2>{label}</h2>
          <button className="demo-x" aria-label="Close" autoFocus onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

interface Try {
  id: string;
  title: string;
  how: string;
  href: string;
}
function thingsToTry(who: Who, g: { assignment?: string | null; flagged?: string | null; child?: string | null }): Try[] {
  if (who === 'student') {
    const work = g.assignment ? `#/assignment/${g.assignment}` : '#/self-study';
    return [
      { id: 's1', title: 'Try to cheat', how: 'Press Start, then ask the AI tutor for the answer to question 1. It won’t give it to you.', href: work },
      { id: 's2', title: 'Ask for real help', how: 'Now ask how the method works, and see how it helps.', href: work },
      { id: 's3', title: 'Get quizzed', how: 'Do a few practice questions. They get harder as you get them right.', href: '#/adaptive' },
    ];
  }
  if (who === 'parent')
    return [
      { id: 'p1', title: 'Check on your child', how: 'See how they’re doing and what’s due.', href: g.child ? `#/parent/${g.child}` : '#/' },
      { id: 'p2', title: 'Read this week’s summary', how: 'One page on the week. You can switch it to another language.', href: g.child ? `#/parent/${g.child}/digest` : '#/' },
      { id: 'p3', title: 'Sign a form', how: 'Sign a permission form without any paper.', href: '#/forms' },
    ];
  if (who === 'admin')
    return [
      { id: 'a1', title: 'Find any student', how: 'Search the whole school. Teachers can only see students in their own classes.', href: '#/school/people' },
      { id: 'a2', title: 'See how the school is doing', how: 'Every class and teacher on one page.', href: '#/school/overview' },
      { id: 'a3', title: 'Set the AI rules', how: 'Choose what the AI tutor may do. Every class starts from these.', href: '#/school/ai-policy' },
    ];
  return [
    { id: 't1', title: 'Catch a student cheating', how: 'Read a chat where a student asked the AI for the answer, and see what it said back.', href: g.flagged ? `#/${g.flagged}` : '#/' },
    { id: 't2', title: 'Ask your class assistant', how: 'Type “who hasn’t handed in their work?”', href: '#/assistant' },
    { id: 't3', title: 'Set some homework', how: 'Pick a class from the menu, open Assignments and make one. Then switch to Student to see their side.', href: '#/' },
  ];
}

interface Info {
  on: boolean;
  ai: boolean;
  join: string | null;
}

function Guide({ who, onClose, onFeedback }: { who: Who; onClose: () => void; onFeedback: () => void }) {
  const g = useLoad<{ assignment?: string | null; flagged?: string | null; child?: string | null }>('/demo/guide');
  const info = useLoad<Info>('/demo/info');
  const [tried, setTried] = useState(() => store.get(TRIED));
  const [copied, setCopied] = useState(false);
  const a = useAction();
  const link = info.data?.join ? `${location.origin}${info.data.join}` : '';
  const startOver = () =>
    sure('Start over with a fresh demo school? Everything you changed goes away.', 'Start over', () =>
      a.run(async () => {
        await api('POST', '/demo/reset');
        localStorage.removeItem(TRIED);
        await become(DEMO_PEOPLE.find((p) => p.who === who)!.email);
      }),
    );
  return (
    <Box label="Three things to try" onClose={onClose}>
      <p className="muted demo-lead">This is a pretend school that only you can see, so click anything you like. Please don’t type in real students’ names or work.</p>
      <Err msg={g.error} />
      {g.data && (
        <ol className="demo-tries">
          {thingsToTry(who, g.data).map((t, i) => {
            const done = tried.includes(t.id);
            return (
              <li key={t.id}>
                <a
                  href={t.href}
                  onClick={() => {
                    const next = [...new Set([...tried, t.id])];
                    store.set(TRIED, next);
                    setTried(next);
                    onClose();
                  }}
                >
                  <span className={done ? 'demo-n done' : 'demo-n'}>{done ? <Check size={16} aria-label="Tried" /> : i + 1}</span>
                  <span>
                    <strong>{t.title}</strong>
                    <span className="muted">{t.how}</span>
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      )}
      {info.data && (
        <p className="small muted">
          {info.data.ai
            ? 'The tutor is a real AI right now. It can make mistakes.'
            : 'The free real AI is resting right now, so the tutor uses simple ready-made replies. The rules it follows are the same.'}
        </p>
      )}
      <Err msg={a.error} />
      <div className="row wrap demo-more">
        <button onClick={onFeedback}>Give feedback</button>
        {link && (
          <button
            onClick={() =>
              void navigator.clipboard
                .writeText(link)
                .then(() => setCopied(true))
                .catch(() => window.prompt('Copy this link', link))
            }
          >
            {copied ? 'Link copied' : 'Open on another device'}
          </button>
        )}
        <button disabled={a.busy} onClick={startOver}>
          Start over
        </button>
      </div>
      {copied && <p className="small muted">Open the link on your other device to use the same pretend school there. You could be the teacher here and a student on your phone.</p>}
    </Box>
  );
}

const FACES = [
  { n: 1, face: '😕', label: 'Confusing' },
  { n: 2, face: '🙂', label: 'Okay' },
  { n: 3, face: '😍', label: 'Love it' },
];
function FeedbackBox({ who, page, onClose }: { who: Who; page: string; onClose: () => void }) {
  const [f, setF] = useState({ rating: 0, text: '', contact: '' });
  const [sent, setSent] = useState(false);
  const a = useAction();
  if (sent)
    return (
      <Box label="Thank you!" onClose={onClose}>
        <p>Your feedback was sent. It decides what gets built next.</p>
        <button className="primary" onClick={onClose}>
          Back to the demo
        </button>
      </Box>
    );
  return (
    <Box label="What do you think?" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await api('POST', '/demo/feedback', { ...f, role: who, page });
            setSent(true);
          });
        }}
      >
        <div className="demo-faces" role="group" aria-label="How is it so far?">
          {FACES.map((x) => (
            <button key={x.n} type="button" aria-pressed={f.rating === x.n} onClick={() => setF({ ...f, rating: f.rating === x.n ? 0 : x.n })}>
              <span aria-hidden>{x.face}</span>
              {x.label}
            </button>
          ))}
        </div>
        <Field label="What was good, confusing or missing?">
          <textarea rows={4} maxLength={3000} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
        </Field>
        <Field label="Your email, if you’d like a reply">
          <input type="email" autoComplete="email" maxLength={200} value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} />
        </Field>
        <Err msg={a.error} />
        <button className="primary wide" disabled={a.busy || (!f.rating && !f.text.trim())}>
          Send feedback
        </button>
      </form>
    </Box>
  );
}

/** The strip along the top of every page in the public demo. */
export function DemoStrip({ me }: { me: Me }) {
  const who = whoOf(me);
  const route = useRoute();
  const page = route[0] === 'class' ? `class-${route[2] ?? 'stream'}` : route[0] === 'parent' ? `child${route[2] ? `-${route[2]}` : ''}` : (route[0] ?? 'home');
  const [open, setOpen] = useState<'guide' | 'feedback' | null>(null);
  const a = useAction();
  useEffect(() => {
    void api('POST', '/demo/seen', { role: who, page }).catch(() => {});
  }, [who, page]);
  // The first time you are each person, say what is worth a look.
  useEffect(() => {
    const seen = store.get(GREETED);
    if (seen.includes(who)) return;
    store.set(GREETED, [...seen, who]);
    setOpen('guide');
  }, [who]);
  const change = (w: string) => a.run(() => become(DEMO_PEOPLE.find((p) => p.who === w)!.email));
  return (
    <>
      <div className="demo-strip" role="region" aria-label="Demo">
        <label>
          <span className="demo-wide">Demo school. You are the</span>
          <span className="demo-narrow">You are</span>
          <select aria-label="Who you are in the demo" value={who} disabled={a.busy} onChange={(e) => void change(e.target.value)}>
            {DEMO_PEOPLE.map((p) => (
              <option key={p.who} value={p.who}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {a.error && <span role="alert">{a.error}</span>}
        <span className="demo-buttons">
          <button onClick={() => setOpen('guide')}>
            <Lightbulb size={16} aria-hidden /> What to try
          </button>
          <button onClick={() => setOpen('feedback')}>
            <MessageSquareHeart size={16} aria-hidden /> Feedback
          </button>
        </span>
      </div>
      {open === 'guide' && <Guide who={who} onClose={() => setOpen(null)} onFeedback={() => setOpen('feedback')} />}
      {open === 'feedback' && <FeedbackBox who={who} page={page} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The front door of the public demo: pick who to be, and you're in. */
export function DemoWelcome({ onAuthed, onSignIn }: { onAuthed: (token: string, me: Me) => void; onSignIn: () => void }) {
  const a = useAction();
  const WHAT: Record<Who, string> = {
    teacher: 'Set work, watch the AI chats, see marks',
    student: 'Do homework with an AI tutor that won’t cheat for you',
    parent: 'See how your child is doing',
    admin: 'Find anyone and see the whole school',
  };
  return (
    <div className="card auth-card demo-door">
      <h1>Try it out</h1>
      <p className="muted">Pick who you want to be. You get your own pretend school, with no sign-up. You can switch at any time.</p>
      <div className="demo-who">
        {DEMO_PEOPLE.map((p) => (
          <button
            key={p.who}
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                const out = await demoSignIn(p.email);
                onAuthed(out.token, out.me);
              })
            }
          >
            <strong>I’m a {p.label.toLowerCase()}</strong>
            <span className="muted">{WHAT[p.who]}</span>
          </button>
        ))}
      </div>
      <Err msg={a.error} />
      <p className="small muted">Everyone in this school is made up. Please don’t type in real students’ names or work. What you do here is deleted within a day.</p>
      <button className="link" onClick={onSignIn}>
        Set up a new school instead
      </button>
    </div>
  );
}
