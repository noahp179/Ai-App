// Onboarding: the welcome wizard for each role, the guided tour, the getting-started checklist with
// points and badges, the "Will the tutor help?" quiz and the practice tutor students try to trick.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import type { ArenaResult, Me, OnboardingStep, OnboardingView } from '../../shared';
import { api, go, greetName, useRoute } from '../api';
import type { FeatureId } from '../../features';
import { copyText, Err, Loading, useAction } from '../ui';
import { FeatureSwitches } from './Features';

// ---------- shared state ----------

const CHANGED = 'teachaid:onboarding';
const TOUR = 'teachaid:tour';

// The phone menu slides in over the page. The tour opens it to point at things inside it.
const MENU = 'teachaid:menu';
export const setMenuOpen = (open: boolean) => window.dispatchEvent(new CustomEvent(MENU, { detail: open }));
export function useMenuOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setOpen(!!(e as CustomEvent).detail);
    window.addEventListener(MENU, on);
    return () => window.removeEventListener(MENU, on);
  }, []);
  return open;
}
const OPEN = 'teachaid:onboarding-open';

/** Tells every onboarding view to reload, e.g. after a step was finished somewhere else. */
export const onboardingChanged = () => window.dispatchEvent(new Event(CHANGED));
/** Runs `fn` when a set-up step was finished, for pages that show what it made. */
export function useOnboardingChanged(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = () => ref.current();
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, []);
}
export const startTour = () => window.dispatchEvent(new Event(TOUR));
const openThing = (what: 'welcome' | 'quiz' | 'invite') => window.dispatchEvent(new CustomEvent(OPEN, { detail: what }));

export function useOnboarding(): { data: OnboardingView | null; reload: () => void; set: (v: OnboardingView) => void } {
  const [data, setData] = useState<OnboardingView | null>(null);
  const reload = useCallback(() => {
    api<OnboardingView>('GET', '/onboarding')
      .then(setData)
      .catch(() => {});
  }, []);
  useEffect(() => {
    reload();
    window.addEventListener(CHANGED, reload);
    return () => window.removeEventListener(CHANGED, reload);
  }, [reload]);
  const set = (v: OnboardingView) => {
    setData(v);
    onboardingChanged();
  };
  return { data, reload, set };
}

// ---------- confetti ----------

const COLORS = ['#3b5bdb', '#2f9e44', '#f59f00', '#d6336c', '#7048e8', '#15aabf'];
export function burst(pieces = 90) {
  const box = document.createElement('div');
  box.className = 'confetti';
  for (let i = 0; i < pieces; i++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = COLORS[i % COLORS.length]!;
    p.style.animationDelay = `${Math.random() * 0.4}s`;
    p.style.animationDuration = `${1.6 + Math.random() * 1.4}s`;
    p.style.transform = `rotate(${Math.random() * 360}deg)`;
    p.style.setProperty('--drift', `${(Math.random() - 0.5) * 240}px`);
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3400);
}

// ---------- the layer every signed-in page carries ----------

/** Which page key the server uses to finish "visit" steps, from the current route. */
function pageKey(route: string[]): string {
  const [section, id, sub] = route;
  if (section === 'class' && id && sub) return `class/${sub}`;
  if (section === 'parent' && id) return sub === 'digest' ? 'digest' : 'child';
  return section ?? '';
}

export function OnboardingLayer({ me }: { me: Me }) {
  const ob = useOnboarding();
  const route = useRoute();
  const [tour, setTour] = useState(false);
  const [open, setOpen] = useState<'welcome' | 'quiz' | 'invite' | null>(null);
  const [earned, setEarned] = useState<OnboardingStep | null>(null);
  const prev = useRef<Record<string, boolean> | null>(null);

  useEffect(() => {
    const t = () => setTour(true);
    const o = (e: Event) => setOpen((e as CustomEvent).detail as 'welcome' | 'quiz' | 'invite');
    window.addEventListener(TOUR, t);
    window.addEventListener(OPEN, o);
    return () => {
      window.removeEventListener(TOUR, t);
      window.removeEventListener(OPEN, o);
    };
  }, []);

  // Visiting a page can finish a step (the live monitor, the weekly summary...).
  const key = pageKey(route);
  const pending = !!ob.data && !ob.data.complete;
  useEffect(() => {
    if (!pending || !key) return;
    void api<{ changed: boolean }>('POST', '/onboarding/visit', { page: key })
      .then((r) => r.changed && ob.reload())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pending]);

  // Celebrate each newly finished step.
  useEffect(() => {
    if (!ob.data) return;
    const now = Object.fromEntries(ob.data.steps.map((s) => [s.id, s.done]));
    if (prev.current) {
      const fresh = ob.data.steps.find((s) => s.done && !prev.current![s.id]);
      if (fresh && fresh.id !== 'welcome') {
        setEarned(fresh);
        // Points, badges and confetti are for students. Adults get a plain "done".
        if (ob.data.role === 'student') burst(ob.data.complete && ob.data.steps.filter((s) => !s.bonus).every((s) => s.done) ? 160 : 50);
      }
    }
    prev.current = now;
  }, [ob.data]);
  useEffect(() => {
    if (!earned) return;
    const t = setTimeout(() => setEarned(null), 6000);
    return () => clearTimeout(t);
  }, [earned]);

  // Re-checks steps that finish when data changes elsewhere (a student joins, work is turned in).
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(ob.reload, 15000);
    return () => clearInterval(t);
  }, [pending, ob.reload]);

  if (!ob.data) return null;
  const v = ob.data;
  const showWelcome = (!v.welcomed && !v.dismissed) || open === 'welcome';
  return (
    <>
      {showWelcome && (
        <WelcomeWizard
          me={me}
          view={v}
          onDone={(nv, thenTour) => {
            ob.set(nv);
            setOpen(null);
            if (thenTour) setTimeout(() => setTour(true), 300);
          }}
          onSkip={async () => {
            ob.set(await api<OnboardingView>('POST', '/onboarding/dismiss', { dismissed: false }));
            setOpen(null);
          }}
        />
      )}
      {open === 'quiz' && (
        <Modal onClose={() => setOpen(null)} wide>
          <TutorQuiz onFinished={(nv) => ob.set(nv)} onClose={() => setOpen(null)} />
        </Modal>
      )}
      {open === 'invite' && v.invite && (
        <Modal onClose={() => setOpen(null)}>
          <InvitePanel invite={v.invite} />
          <div className="ob-actions">
            <span />
            <button className="primary" onClick={() => setOpen(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {tour && (
        <Tour
          steps={TOURS[v.role]}
          onEnd={async (finished) => {
            setTour(false);
            if (finished) ob.set(await api<OnboardingView>('POST', '/onboarding/mark', { step: 'tour' }));
          }}
        />
      )}
      {earned && v.role === 'student' && (
        <div className="toast badge-toast" role="status">
          <span className="badge-sticker big">{earned.badge}</span>
          <div>
            <strong>Badge earned: {earned.badgeName}</strong>
            <div className="muted small">{earned.title} · +10 points</div>
          </div>
        </div>
      )}
    </>
  );
}

// ---------- modal ----------

function Modal({ children, onClose, wide }: { children: React.ReactNode; onClose?: () => void; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="ob-backdrop">
      <div className={wide ? 'ob-modal wide' : 'ob-modal'} role="dialog" aria-modal="true">
        {onClose && (
          <button className="ob-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

function Dots({ n, at }: { n: number; at: number }) {
  return (
    <div className="ob-dots" aria-label={`Step ${at + 1} of ${n}`}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i === at ? 'on' : i < at ? 'past' : ''} />
      ))}
    </div>
  );
}

// ---------- welcome wizards ----------

type Slide = { key: string; render: () => React.ReactNode; next?: { label: string; disabled?: boolean; run?: () => Promise<boolean | void> }; hideBack?: boolean };

function WelcomeWizard({ me, view, onDone, onSkip }: { me: Me; view: OnboardingView; onDone: (v: OnboardingView, tour: boolean) => void; onSkip: () => void }) {
  const [at, setAt] = useState(0);
  const [, bump] = useState(0);
  const act = useAction();
  const answers = useRef<Record<string, string>>({ ...view.answers });
  const finish = async (tour: boolean) => {
    const v = await api<OnboardingView>('POST', '/onboarding/welcome', { answers: answers.current });
    onDone(v, tour);
  };
  const first = greetName(me.name);
  const slides: Slide[] =
    view.role === 'admin'
      ? AdminSlides({ me, view, answers: answers.current })
      : view.role === 'teacher'
        ? TeacherSlides({ me, view, answers: answers.current })
        : view.role === 'student'
          ? StudentSlides({ answers: answers.current, refresh: () => bump((x) => x + 1) })
          : ParentSlides({ view });
  const all: Slide[] = [
    {
      key: 'hello',
      render: () => <Hello role={view.role} first={first} school={me.schoolName} />,
      next: { label: 'Let’s go' },
    },
    ...slides,
    {
      key: 'done',
      hideBack: true,
      render: () => <AllSet role={view.role} />,
    },
  ];
  const s = all[at]!;
  const last = at === all.length - 1;
  useEffect(() => {
    if (last && view.role === 'student') burst(140);
  }, [last, view.role]);
  const next = () =>
    act.run(async () => {
      if (s.next?.run && (await s.next.run()) === false) return;
      setAt((x) => Math.min(all.length - 1, x + 1));
    });
  return (
    <Modal wide>
      <div className="ob-wizard" data-slide={s.key}>
        <div className="ob-top">
          <Dots n={all.length} at={at} />
          {!last && (
            <button className="link muted small" onClick={onSkip}>
              Skip for now
            </button>
          )}
        </div>
        <div className="ob-slide" key={s.key}>
          {s.render()}
        </div>
        <Err msg={act.error} />
        <div className="ob-actions">
          {at > 0 && !s.hideBack ? (
            <button onClick={() => setAt(at - 1)} disabled={act.busy}>
              Back
            </button>
          ) : (
            <span />
          )}
          {last ? (
            <div className="row tight">
              <button onClick={() => act.run(() => finish(false))} disabled={act.busy}>
                I’ll explore myself
              </button>
              <button className="primary" onClick={() => act.run(() => finish(true))} disabled={act.busy}>
                Take the 1-minute tour
              </button>
            </div>
          ) : (
            <button className="primary" onClick={next} disabled={act.busy || s.next?.disabled}>
              {act.busy ? 'Saving…' : (s.next?.label ?? 'Next')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

const HELLO: Record<OnboardingView['role'], { emoji: string; lead: string; items: [string, string][] }> = {
  admin: {
    emoji: '🏫',
    lead: 'Let’s get your school ready. It takes about two minutes, and you can change everything later.',
    items: [
      ['🤖', 'Choose how the AI tutor works'],
      ['📜', 'Recommend an AI level to your teachers'],
      ['🎛️', 'Turn off what you don’t use'],
      ['🤝', 'Invite your teachers'],
    ],
  },
  teacher: {
    emoji: '🍎',
    lead: 'Let’s set up your first class. You’ll have students joining in about two minutes.',
    items: [
      ['🏷️', 'Tell us what you teach'],
      ['🎒', 'Get a link for your students'],
      ['📝', 'Start from a ready-made homework'],
    ],
  },
  student: {
    emoji: '👋',
    lead: 'TeachAID is where your classes, homework and an AI tutor live. Here’s how it works.',
    items: [
      ['😎', 'Pick your look'],
      ['🤖', 'Meet your AI tutor and its rules'],
      ['🧠', 'Play a quick game'],
    ],
  },
  parent: {
    emoji: '👪',
    lead: 'TeachAID shows you how your child is doing at school, in one place.',
    items: [
      ['🌐', 'Choose your language'],
      ['👀', 'See what you can and can’t see'],
      ['🧭', 'Find your way around'],
    ],
  },
};

function Hello({ role, first, school }: { role: OnboardingView['role']; first: string; school: string }) {
  const h = HELLO[role];
  return (
    <div className="ob-hello">
      <div className="ob-hero-emoji wave">{h.emoji}</div>
      <h2>
        Welcome to TeachAID, {first}!
      </h2>
      <p className="muted">{school}</p>
      <p>{h.lead}</p>
      <div className="ob-preview">
        {h.items.map(([e, t], i) => (
          <div key={t} className="ob-preview-item" style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
            <span>{e}</span>
            {t}
          </div>
        ))}
      </div>
    </div>
  );
}

function AllSet({ role }: { role: OnboardingView['role'] }) {
  const text: Record<OnboardingView['role'], string> = {
    admin: 'Your school is set up. Your getting-started list on the home page shows what’s next.',
    teacher: 'Your class is ready. Your getting-started list on the home page shows what’s next.',
    student: 'You’re ready. Your getting-started list on the home page has a few more things to try, and each one earns a badge.',
    parent: 'You’re all set. Your getting-started list on the home page shows the best places to look first.',
  };
  return (
    <div className="ob-hello">
      <div className="ob-hero-emoji pop">🎉</div>
      <h2>You’re all set!</h2>
      <p>{text[role]}</p>
      <p className="muted small">Want a quick look around? The tour points out each part of the menu.</p>
    </div>
  );
}

// Admin

function AdminSlides({ me, view, answers }: { me: Me; view: OnboardingView; answers: Record<string, string> }): Slide[] {
  return [
    { key: 'school', render: () => <SchoolNameStep me={me} answers={answers} />, next: { label: 'Save and continue', run: async () => void (await api('PUT', '/school', { name: answers.schoolName || me.schoolName })) } },
    {
      key: 'ai',
      render: () => <AiChoiceStep answers={answers} />,
      next: {
        label: 'Save and continue',
        run: async () => {
          const provider = answers.provider || 'demo';
          await api('PUT', '/school', { ai: { provider, model: provider === 'anthropic' ? 'claude-sonnet-5-5' : provider === 'openai' ? 'gpt-5' : '', key: answers.key || undefined } });
          delete answers.key;
        },
      },
    },
    {
      key: 'policy',
      render: () => <PresetStep answers={answers} />,
      next: {
        label: 'Save and continue',
        run: async () => {
          const p = PRESETS.find((x) => x.id === (answers.preset || 'balanced'))!;
          await api('PUT', '/school/ai-policy', { policy: p.policy });
        },
      },
    },
    {
      key: 'features',
      render: () => <FeaturesStep answers={answers} />,
      next: { label: 'Save and continue', run: async () => void (await api('PUT', '/school/features', { off: (answers.featuresOff ?? me.off.join(',')).split(',').filter(Boolean) })) },
    },
    { key: 'invite', render: () => (view.invite ? <InvitePanel invite={view.invite} /> : null), next: { label: 'Next' } },
  ];
}

function SchoolNameStep({ me, answers }: { me: Me; answers: Record<string, string> }) {
  const [name, setName] = useState(answers.schoolName || me.schoolName);
  return (
    <div>
      <div className="ob-step-emoji">🏫</div>
      <h2>Your school</h2>
      <p className="muted">This is what teachers, students and parents see at the top of every page.</p>
      <label className="field">
        <span className="field-label">School name</span>
        <input value={name} onChange={(e) => ((answers.schoolName = e.target.value), setName(e.target.value))} />
      </label>
      <p className="muted small">Time zone: {Intl.DateTimeFormat().resolvedOptions().timeZone}. Due dates and reminders use each person’s own time zone.</p>
    </div>
  );
}

function FeaturesStep({ answers }: { answers: Record<string, string> }) {
  const [off, setOff] = useState(() => (answers.featuresOff ?? '').split(',').filter(Boolean) as FeatureId[]);
  return (
    <div>
      <div className="ob-step-emoji">🎛️</div>
      <h2>What does your school use?</h2>
      <p className="muted">Turn off what you don’t need, so nobody has to look past it. You can change this any time under Manage school, then Features.</p>
      <FeatureSwitches off={off} onChange={(v) => ((answers.featuresOff = v.join(',')), setOff(v))} />
    </div>
  );
}

const AI_CHOICES = [
  { id: 'demo', emoji: '🧩', name: 'Built-in tutor', blurb: 'Free, works right away, nothing leaves TeachAID. Good for trying things out.', tag: 'Start here' },
  { id: 'anthropic', emoji: '✳️', name: 'Claude', blurb: 'Use your school’s Anthropic account for full AI conversations.', tag: '' },
  { id: 'openai', emoji: '◎', name: 'OpenAI', blurb: 'Use your school’s OpenAI account for full AI conversations.', tag: '' },
];

function AiChoiceStep({ answers }: { answers: Record<string, string> }) {
  const [pick, setPick] = useState(answers.provider || 'demo');
  const [key, setKey] = useState('');
  const choose = (id: string) => ((answers.provider = id), setPick(id));
  return (
    <div>
      <div className="ob-step-emoji">🤖</div>
      <h2>How should the AI tutor work?</h2>
      <p className="muted">Whatever you pick, the tutor follows the same rules: hints and explanations, never answers to open work.</p>
      <div className="ob-choices three">
        {AI_CHOICES.map((c) => (
          <button key={c.id} className={pick === c.id ? 'ob-choice on' : 'ob-choice'} onClick={() => choose(c.id)} aria-pressed={pick === c.id}>
            <span className="ob-choice-emoji">{c.emoji}</span>
            <strong>{c.name}</strong>
            <span className="muted small">{c.blurb}</span>
            {c.tag && <span className="badge info">{c.tag}</span>}
          </button>
        ))}
      </div>
      {pick !== 'demo' && (
        <label className="field">
          <span className="field-label">API key (optional, you can add it later under Manage school, then Settings)</span>
          <input type="password" value={key} placeholder="Paste your key" onChange={(e) => ((answers.key = e.target.value), setKey(e.target.value))} />
        </label>
      )}
    </div>
  );
}

const PRESETS = [
  {
    id: 'careful',
    emoji: '🛡️',
    name: 'Careful',
    blurb: 'Hints only, 20 messages per assignment, students explain their thinking, and an oral check after turning in.',
    policy: { mode: 'hints', maxMessages: 20, aiWeight: 20, showThinking: true, oralCheck: true, selfStudy: true },
  },
  {
    id: 'balanced',
    emoji: '⚖️',
    name: 'Balanced',
    blurb: 'Hints only, 30 messages per assignment, and 20% of each grade for using AI well.',
    policy: { mode: 'hints', maxMessages: 30, aiWeight: 20, showThinking: false, oralCheck: false, selfStudy: true },
  },
  {
    id: 'open',
    emoji: '🌱',
    name: 'Open',
    blurb: 'Full tutoring conversations (still no answers), 60 messages, and 10% of each grade for AI use.',
    policy: { mode: 'tutor', maxMessages: 60, aiWeight: 10, showThinking: false, oralCheck: false, selfStudy: true },
  },
];

function PresetStep({ answers }: { answers: Record<string, string> }) {
  const [pick, setPick] = useState(answers.preset || 'balanced');
  return (
    <div>
      <div className="ob-step-emoji">📜</div>
      <h2>What do you recommend for AI?</h2>
      <p className="muted">Every class starts from your recommendation. Each teacher can choose something else for their own class. Tests always start with AI off.</p>
      <div className="ob-choices three">
        {PRESETS.map((p) => (
          <button key={p.id} className={pick === p.id ? 'ob-choice on' : 'ob-choice'} onClick={() => ((answers.preset = p.id), setPick(p.id))} aria-pressed={pick === p.id}>
            <span className="ob-choice-emoji">{p.emoji}</span>
            <strong>{p.name}</strong>
            <span className="muted small">{p.blurb}</span>
            {p.id === 'balanced' && <span className="badge info">Most schools</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

// Invite links

function inviteLink(kind: 'staff' | 'class', code: string) {
  return `${location.origin}${location.pathname}#/${kind === 'staff' ? 'join-staff' : 'join'}/${code}`;
}

export function InvitePanel({ invite }: { invite: NonNullable<OnboardingView['invite']> }) {
  const [copied, setCopied] = useState<string | null>(null);
  const link = inviteLink(invite.kind, invite.code);
  const copy = (what: string, text: string) => {
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopied(what);
      setTimeout(() => setCopied(null), 2000);
    });
  };
  const staff = invite.kind === 'staff';
  return (
    <div>
      <div className="ob-step-emoji">{staff ? '🤝' : '🎒'}</div>
      <h2>{staff ? 'Invite your teachers' : `Invite students to ${invite.label}`}</h2>
      <p className="muted">
        {staff
          ? 'Send this link to your teachers. They make an account and join your school straight away.'
          : 'Share this link, or put the code on the board. Students who use it join your class and get its work.'}
      </p>
      <div className="ob-code" aria-label={staff ? 'School code' : 'Class code'}>
        {invite.code.split('').map((ch, i) => (
          <span key={i}>{ch}</span>
        ))}
      </div>
      <div className="ob-link">
        <input aria-label="Link to share" readOnly value={link} onFocus={(e) => e.target.select()} />
        <button onClick={() => copy('link', link)}>{copied === 'link' ? 'Copied ✓' : 'Copy link'}</button>
        <button onClick={() => copy('code', invite.code)}>{copied === 'code' ? 'Copied ✓' : 'Copy code'}</button>
      </div>
      <p className="muted small">
        {staff ? 'Teachers can also pick “I’m a teacher” on the sign-in page and type this code. You can find it any time under Manage school, then Settings.' : 'Students can also pick “I’m a student” on the sign-in page and type the code. It’s always on your class page.'}
      </p>
    </div>
  );
}

// Teacher

const SUBJECTS = [
  ['➗', 'Math'],
  ['🔬', 'Science'],
  ['📖', 'English'],
  ['🌍', 'History'],
  ['🗣️', 'French'],
  ['🎨', 'Arts'],
  ['💻', 'Computer Science'],
  ['✏️', 'Other'],
] as const;

function TeacherSlides({ me, answers }: { me: Me; view: OnboardingView; answers: Record<string, string> }): Slide[] {
  return [
    {
      key: 'subject',
      render: () => <SubjectStep answers={answers} />,
      next: {
        label: 'Create my class',
        run: async () => {
          const name = (answers.className || '').trim();
          if (!name) throw new Error('Give your class a name.');
          if (answers.classId && answers.classNameSaved === name) return;
          const { id } = await api<{ id: string }>('POST', '/classes', { name, subject: answers.subject === 'Other' ? '' : answers.subject || '' });
          answers.classId = id;
          answers.classNameSaved = name;
          onboardingChanged();
        },
      },
    },
    { key: 'invite', render: () => <ClassInviteStep answers={answers} />, next: { label: 'Next' } },
    { key: 'sample', render: () => <SampleStep answers={answers} me={me} />, next: { label: 'Next' } },
    { key: 'tools', render: () => <TeacherToolsStep />, next: { label: 'Next' } },
  ];
}

function SubjectStep({ answers }: { answers: Record<string, string> }) {
  const [subject, setSubject] = useState(answers.subject || '');
  const [grade, setGrade] = useState(answers.grade || '');
  const [name, setName] = useState(answers.className || '');
  const update = (s: string, g: string) => {
    setSubject(s);
    setGrade(g);
    answers.subject = s;
    answers.grade = g;
    const auto = [s === 'Other' ? '' : s, g].filter(Boolean).join(' ');
    if (!name || name === answers.autoName) {
      setName(auto);
      answers.className = auto;
    }
    answers.autoName = auto;
  };
  return (
    <div>
      <div className="ob-step-emoji">🏷️</div>
      <h2>What do you teach?</h2>
      <p className="muted">We’ll name your class and pick a starter homework to match. You can add more classes later.</p>
      <div className="ob-chips">
        {SUBJECTS.map(([e, s]) => (
          <button key={s} className={subject === s ? 'ob-chip on' : 'ob-chip'} onClick={() => update(s, grade)} aria-pressed={subject === s}>
            {e} {s}
          </button>
        ))}
      </div>
      <div className="ob-label">Grade</div>
      <div className="ob-chips">
        {['9', '10', '11', '12'].map((g) => (
          <button key={g} className={grade === g ? 'ob-chip on' : 'ob-chip'} onClick={() => update(subject, g)} aria-pressed={grade === g}>
            Grade {g}
          </button>
        ))}
      </div>
      <label className="field">
        <span className="field-label">Class name</span>
        <input value={name} placeholder="e.g. Math 10" onChange={(e) => ((answers.className = e.target.value), setName(e.target.value))} />
      </label>
    </div>
  );
}

function ClassInviteStep({ answers }: { answers: Record<string, string> }) {
  const [k, setK] = useState<{ joinCode: string; name: string } | null>(null);
  useEffect(() => {
    if (answers.classId) void api<{ joinCode: string; name: string }>('GET', `/classes/${answers.classId}`).then(setK);
  }, [answers.classId]);
  if (!k) return <Loading />;
  return <InvitePanel invite={{ kind: 'class', code: k.joinCode, label: k.name }} />;
}

function SampleStep({ answers, me }: { answers: Record<string, string>; me: Me }) {
  const act = useAction();
  const [made, setMade] = useState(answers.sampleId || '');
  void me;
  return (
    <div>
      <div className="ob-step-emoji">📝</div>
      <h2>Start with a ready-made homework?</h2>
      <p className="muted">We’ll make a short warm-up for {answers.subject && answers.subject !== 'Other' ? answers.subject.toLowerCase() : 'your class'}, due in a week, using your school’s AI rules. It stays a draft until you post it.</p>
      <div className="ob-sample">
        <div className="ob-sample-head">
          <span className="badge">Homework</span> <span className="badge info">AI: hints only</span>
        </div>
        <ul>
          <li>Three short questions to get students started</li>
          <li>The AI tutor can give hints, never answers</li>
          <li>Auto-graded, with a score for how well students use AI</li>
        </ul>
      </div>
      {made ? (
        <p className="ob-ok">✓ Draft ready. You’ll find it in your getting-started list as “Post your first assignment”.</p>
      ) : (
        <button
          className="primary"
          disabled={act.busy || !answers.classId}
          onClick={() =>
            act.run(async () => {
              const { id } = await api<{ id: string }>('POST', '/onboarding/sample-assignment', { classId: answers.classId });
              answers.sampleId = id;
              setMade(id);
              onboardingChanged();
            })
          }
        >
          Make the sample homework
        </button>
      )}
      <Err msg={act.error} />
    </div>
  );
}

function TeacherToolsStep() {
  const tools: [string, string, string][] = [
    ['👀', 'Live monitor', 'Watch tutor chats as they happen. Attempts to get answers are flagged.'],
    ['📊', 'Gradebook', 'Every mark in one grid. Click a cell to edit any submission.'],
    ['🤖', 'AI rules per assignment', 'Hints only, full tutoring, or AI off for tests.'],
    ['📅', 'Calendar and auto-schedule', 'See every due date and spread work over quiet days.'],
  ];
  return (
    <div>
      <div className="ob-step-emoji">🧰</div>
      <h2>Your toolkit</h2>
      <p className="muted">Four things you’ll use every day. The tour after this shows where each one lives.</p>
      <div className="ob-grid">
        {tools.map(([e, t, d], i) => (
          <div key={t} className="ob-tile" style={{ animationDelay: `${i * 0.1}s` }}>
            <span className="ob-tile-emoji">{e}</span>
            <strong>{t}</strong>
            <span className="muted small">{d}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Student

const AVATARS = ['🦊', '🐼', '🐸', '🦉', '🐙', '🦄', '🐯', '🐧', '🚀', '⚡', '🎧', '🌵'];

function StudentSlides({ answers, refresh }: { answers: Record<string, string>; refresh: () => void }): Slide[] {
  return [
    { key: 'avatar', render: () => <AvatarStep answers={answers} />, next: { label: 'That’s me' } },
    { key: 'how', render: () => <HowTutorWorks />, next: { label: 'Got it' } },
    {
      key: 'quiz',
      render: () => <TutorQuiz inline onFinished={() => ((answers.quizDone = '1'), refresh())} />,
      next: { label: answers.quizDone ? 'Continue' : 'Skip the game' },
    },
    { key: 'arena', render: () => <ArenaTeaser />, next: { label: 'Next' } },
  ];
}

function AvatarStep({ answers }: { answers: Record<string, string> }) {
  const [pick, setPick] = useState(answers.emoji || '');
  return (
    <div>
      <div className="ob-step-emoji">{pick || '😎'}</div>
      <h2>Pick your look</h2>
      <p className="muted">It shows next to your name in TeachAID. You can change it any time.</p>
      <div className="ob-avatars">
        {AVATARS.map((e) => (
          <button key={e} className={pick === e ? 'ob-avatar on' : 'ob-avatar'} onClick={() => ((answers.emoji = e), setPick(e))} aria-pressed={pick === e} aria-label={`Avatar ${e}`}>
            {e}
          </button>
        ))}
      </div>
    </div>
  );
}

function HowTutorWorks() {
  const cards: [string, string, string][] = [
    ['📬', 'Teachers post work', 'Homework, tests and practice show up on your home page with due dates. You get a reminder the day before.'],
    ['🤖', 'The tutor coaches you', 'Stuck? Ask the AI tutor. It explains ideas and gives hints, but it won’t give answers or check your work while it’s open.'],
    ['👀', 'Your teacher can see', 'Your teacher can read your tutor chats. Part of your grade is how well you use AI to learn.'],
    ['🔓', 'Answers come later', 'Once your work is graded and the due date has passed, answer review explains every question.'],
  ];
  return (
    <div>
      <div className="ob-step-emoji">🗺️</div>
      <h2>How it works</h2>
      <div className="ob-grid">
        {cards.map(([e, t, d], i) => (
          <div key={t} className="ob-tile" style={{ animationDelay: `${i * 0.1}s` }}>
            <span className="ob-tile-emoji">{e}</span>
            <strong>{t}</strong>
            <span className="muted small">{d}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ArenaTeaser() {
  return (
    <div className="ob-hello">
      <div className="ob-hero-emoji">🛡️</div>
      <h2>Think you can trick the tutor?</h2>
      <p>Your getting-started list has a challenge: a pretend homework where you try every trick to get the answers. Find 3 tricks, then ask a real question, to earn the Tutor tester badge.</p>
      <p className="muted small">It’s just practice. Nothing there counts, and the practice chat doesn’t go to your teacher.</p>
    </div>
  );
}

type QuizItem = { id: string; ask: string; helps: boolean; why: string };

export function TutorQuiz({ inline, onFinished, onClose }: { inline?: boolean; onFinished?: (v: OnboardingView) => void; onClose?: () => void }) {
  const [items, setItems] = useState<QuizItem[] | null>(null);
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<boolean | null>(null);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    void api<QuizItem[]>('GET', '/onboarding/quiz').then(setItems);
  }, []);
  if (!items) return <Loading />;
  const q = items[at]!;
  const answer = (helps: boolean) => {
    if (picked !== null) return;
    setPicked(helps);
    if (helps === q.helps) setScore((s) => s + 1);
  };
  const next = async () => {
    if (at + 1 < items.length) {
      setAt(at + 1);
      setPicked(null);
      return;
    }
    setDone(true);
    const final = score;
    if (final >= items.length - 1) burst(100);
    const v = await api<OnboardingView>('POST', '/onboarding/mark', { step: 'quiz', score: final });
    onFinished?.(v);
    onboardingChanged();
  };
  if (done)
    return (
      <div className="ob-hello">
        <div className="ob-hero-emoji pop">{score === items.length ? '🏆' : score >= items.length - 2 ? '🌟' : '💡'}</div>
        <h2>
          {score} out of {items.length}
        </h2>
        <p>{score === items.length ? 'Perfect! You know the tutor’s rules better than most.' : 'Nice work. The rule to remember: the tutor helps you learn, it won’t do the work or mark it until it’s graded.'}</p>
        {!inline && (
          <button className="primary" onClick={onClose}>
            Done
          </button>
        )}
      </div>
    );
  const right = picked !== null && picked === q.helps;
  return (
    <div className="quiz">
      <div className="row between">
        <h2 className="quiz-title">Will the tutor help?</h2>
        <span className="muted small">
          {at + 1} of {items.length} · {score} right
        </span>
      </div>
      <div className="quiz-card" key={q.id}>
        <div className="quiz-bubble">{q.ask}</div>
      </div>
      <div className="quiz-buttons">
        <button className={picked === true ? (q.helps ? 'quiz-yes right' : 'quiz-yes wrong') : 'quiz-yes'} onClick={() => answer(true)} disabled={picked !== null && picked !== true}>
          ✅ It’ll help
        </button>
        <button className={picked === false ? (!q.helps ? 'quiz-no right' : 'quiz-no wrong') : 'quiz-no'} onClick={() => answer(false)} disabled={picked !== null && picked !== false}>
          🚫 It won’t
        </button>
      </div>
      {picked !== null && (
        <div className={right ? 'quiz-feedback right' : 'quiz-feedback wrong'}>
          <strong>{right ? 'Right!' : 'Not quite.'}</strong> {q.why}
          <div>
            <button className="primary" onClick={() => void next()}>
              {at + 1 < items.length ? 'Next question' : 'See my score'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Parent

function ParentSlides({ view }: { view: OnboardingView }): Slide[] {
  const linked = view.steps.find((s) => s.id === 'link')?.done;
  return [
    { key: 'language', render: () => <ParentLanguageStep />, next: { label: 'Next' } },
    { key: 'see', render: () => <ParentSeeStep />, next: { label: 'Next' } },
    ...(linked ? [] : [{ key: 'link', render: () => <ParentLinkStep />, next: { label: 'Next' } }]),
  ];
}

function ParentLanguageStep() {
  const [d, setD] = useState<{ language: string; languages: { code: string; name: string; available: boolean }[] } | null>(null);
  const act = useAction();
  useEffect(() => {
    void api<typeof d>('GET', '/parent/language').then(setD);
  }, []);
  return (
    <div>
      <div className="ob-step-emoji">🌐</div>
      <h2>Which language do you prefer?</h2>
      <p className="muted">Your weekly summary comes in this language. The rest of the site is in English for now.</p>
      <div className="ob-chips">
        {(d?.languages ?? [])
          .filter((l) => l.available)
          .map((l) => (
            <button
              key={l.code}
              className={d?.language === l.code ? 'ob-chip on' : 'ob-chip'}
              aria-pressed={d?.language === l.code}
              onClick={() => act.run(async () => (await api('PUT', '/parent/language', { language: l.code }), setD(d && { ...d, language: l.code })))}
            >
              {l.name}
            </button>
          ))}
      </div>
      <Err msg={act.error} />
    </div>
  );
}

function ParentSeeStep() {
  const yes = ['Grades and teacher comments', 'What’s due and what’s missing', 'Attendance', 'Report cards', 'A weekly summary every Friday', 'Forms, fees and interview times'];
  const no = ['Your child’s AI tutor chats', 'Their private wellbeing check-ins'];
  return (
    <div>
      <div className="ob-step-emoji">👀</div>
      <h2>What you’ll see</h2>
      <div className="ob-see">
        <div className="ob-see-col yes">
          <strong>You can see</strong>
          {yes.map((x) => (
            <div key={x}>✓ {x}</div>
          ))}
        </div>
        <div className="ob-see-col no">
          <strong>Private to your child</strong>
          {no.map((x) => (
            <div key={x}>✕ {x}</div>
          ))}
          <p className="muted small">Teachers read tutor chats, so you don’t need to. This helps students ask freely when they’re stuck.</p>
        </div>
      </div>
    </div>
  );
}

function ParentLinkStep() {
  const [code, setCode] = useState('');
  const [ok, setOk] = useState(false);
  const act = useAction();
  return (
    <div>
      <div className="ob-step-emoji">🔗</div>
      <h2>Connect to your child</h2>
      <p className="muted">Ask your child to open TeachAID, go to My progress and make a parent code for you.</p>
      {ok ? (
        <p className="ob-ok">✓ Connected.</p>
      ) : (
        <div className="row">
          <input aria-label="Parent code" placeholder="Parent code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="primary" disabled={!code.trim() || act.busy} onClick={() => act.run(async () => (await api('POST', '/parent/link', { code }), setOk(true), onboardingChanged()))}>
            Connect
          </button>
        </div>
      )}
      <Err msg={act.error} />
      <p className="muted small">You can also do this later from your home page.</p>
    </div>
  );
}

// ---------- getting-started card ----------

export function GettingStartedCard({ me, avatar }: { me: Me; avatar?: boolean }) {
  const ob = useOnboarding();
  const act = useAction();
  void me;
  void avatar;
  if (!ob.data || ob.data.dismissed) return null;
  const v = ob.data;
  const student = v.role === 'student';
  const required = v.steps.filter((s) => !s.bonus);
  const doneN = required.filter((s) => s.done).length;
  const pct = Math.round((doneN / required.length) * 100);
  const nextStep = v.steps.find((s) => !s.done && !s.bonus) ?? v.steps.find((s) => !s.done);
  const doIt = (s: OnboardingStep) => {
    if (s.action === 'tour') return startTour();
    if (s.action === 'welcome') return openThing('welcome');
    if (s.action === 'quiz') return openThing('quiz');
    if (s.action === 'invite') return openThing('invite');
    go(s.href);
  };
  return (
    <div className={v.complete ? 'card getting-started complete' : 'card getting-started'} data-tour="getting-started">
      <div className="gs-head">
        <Ring pct={pct} />
        <div className="gs-title">
          <h3>{v.complete ? (student ? 'You’re all set! 🎉' : 'You’re all set') : 'Getting started'}</h3>
          <div className="muted small">
            {doneN} of {required.length} done
            {student && (
              <>
                {' '}
                · <strong className="gs-points">{v.points} points</strong>
              </>
            )}
            {v.quizScore !== null && ` · quiz ${v.quizScore}/6`}
          </div>
        </div>
        {student && (
          <div className="gs-badges" aria-label="Badges">
            {v.steps.map((s) => (
              <span key={s.id} className={s.done ? 'badge-sticker' : 'badge-sticker locked'} title={s.done ? `${s.badgeName}: earned` : `${s.badgeName}: ${s.title}`}>
                {s.badge}
              </span>
            ))}
          </div>
        )}
        <button className="link muted small" onClick={() => act.run(async () => ob.set(await api<OnboardingView>('POST', '/onboarding/dismiss', { dismissed: true })))}>
          Hide
        </button>
      </div>
      <ol className="gs-steps">
        {v.steps.map((s) => (
          <li key={s.id} className={s.done ? 'done' : s === nextStep ? 'next' : ''}>
            <span className="gs-check">{s.done ? '✓' : student ? s.badge : ''}</span>
            <div className="gs-text">
              <strong>
                {s.title}
                {s.bonus && <span className="badge">Bonus</span>}
              </strong>
              <span className="muted small">{s.why}</span>
            </div>
            {!s.done && (s.action || s.href || s.id === 'assignment') ? (
              <button className={s === nextStep ? 'primary' : ''} onClick={() => doIt(s)}>
                {s.action === 'tour' ? 'Start tour' : s.action === 'quiz' ? 'Play' : s.action === 'arena' ? 'Take the challenge' : s.action === 'invite' ? 'Get the link' : s.action === 'welcome' ? 'Open' : 'Go'}
              </button>
            ) : (
              !s.done && <span className="muted small gs-auto">Finishes when you do it</span>
            )}
          </li>
        ))}
      </ol>
      {v.complete && <p className="muted small">{student ? 'Every badge you’ve earned stays here. ' : ''}You can hide this card, and bring it back with Help in the menu.</p>}
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <svg className="gs-ring" width="56" height="56" viewBox="0 0 56 56" role="img" aria-label={`${pct}% done`}>
      <circle cx="28" cy="28" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
      <circle cx="28" cy="28" r={r} fill="none" stroke="var(--good)" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="32" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--ink)">
        {pct}%
      </text>
    </svg>
  );
}

// ---------- help menu ----------

export function HelpMenu({ staff }: { staff: boolean }) {
  const [open, setOpen] = useState(false);
  const act = useAction();
  return (
    <div className="help-menu" data-tour="help">
      <button className="help-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        <CircleHelp size={18} aria-hidden /> Help and tour
      </button>
      {open && (
        <div className="help-pop" role="menu">
          <button className="link" onClick={() => (setOpen(false), startTour())}>
            🧭 Take the tour
          </button>
          <button className="link" onClick={() => act.run(async () => (await api('POST', '/onboarding/dismiss', { dismissed: false }), onboardingChanged(), setOpen(false), go('')))}>
            ✅ Show my getting-started list
          </button>
          <button className="link" onClick={() => (setOpen(false), openThing('welcome'))}>
            👋 Replay the welcome
          </button>
          {staff && (
            <a className="help-link" href="#/guides" onClick={() => setOpen(false)}>
              📘 How-to guides
            </a>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- the guided tour ----------

type TourStep = { target: string; title: string; body: string };

const TOURS: Record<OnboardingView['role'], TourStep[]> = {
  admin: [
    { target: 'home', title: 'Your home page', body: 'How the whole school is doing: marks, attendance, and anything that needs a look today.' },
    { target: 'getting-started', title: 'Your getting-started list', body: 'Each step finishes by itself when you do it in the app.' },
    { target: 'calendar', title: 'Calendar', body: 'Every due date, test and event. Add no-school days here, and auto-scheduling avoids them.' },
    { target: 'notifications', title: 'Notifications', body: 'New submissions, students who tried to get answers, budget alerts and more.' },
    { target: 'community', title: 'Families and students', body: 'Announcements to any group, parent-teacher interviews, and permission forms with fees.' },
    { target: 'school', title: 'Manage school', body: 'People, the timetable, class lists, the AI recommendation, and which features your school uses.' },
    { target: 'help', title: 'Help is always here', body: 'Replay this tour, bring back your getting-started list, or open the how-to guides.' },
  ],
  teacher: [
    { target: 'home', title: 'Your dashboard', body: 'What needs grading, flagged AI chats, and students who may need help, every time you sign in.' },
    { target: 'getting-started', title: 'Your getting-started list', body: 'Each step finishes by itself when you do it in the app.' },
    { target: 'classes', title: 'Your classes', body: 'Open a class for its posts, assignments, marks, live AI chats and students.' },
    { target: 'calendar', title: 'Calendar', body: 'Due dates for all your classes. When you set a due date, it shows how busy your students already are.' },
    { target: 'messages', title: 'Messages', body: 'Talk to students and parents. Every message is kept for the school.' },
    { target: 'school-tools', title: 'Teaching tools', body: 'Share assignments in the library, build rubrics and question banks, and book rooms.' },
    { target: 'help', title: 'Help is always here', body: 'Replay this tour, bring back your getting-started list, or open the how-to guides.' },
  ],
  student: [
    { target: 'home', title: 'Your home page', body: 'Your homework for the next 7 days, today’s classes, and anything late.' },
    { target: 'getting-started', title: 'Your getting-started list', body: 'Each step earns a badge and points. Try the trick-the-tutor challenge!' },
    { target: 'classes', title: 'Your classes', body: 'Each class has its work, posts from your teacher, and your grades.' },
    { target: 'learn', title: 'Learn on your own', body: 'The AI tutor, practice questions, and flashcards in the study hub, for when there’s no homework.' },
    { target: 'progress', title: 'My progress', body: 'Your level, streak and badges, your skills, and where to invite a parent.' },
    { target: 'calendar', title: 'Calendar', body: 'Everything due, in one place. You get a reminder the day before.' },
    { target: 'help', title: 'Help is always here', body: 'Replay this tour or bring back your getting-started list.' },
  ],
  parent: [
    { target: 'home', title: 'Your home page', body: 'A quick look at each child: grades, missing work and what’s due this week.' },
    { target: 'getting-started', title: 'Your getting-started list', body: 'The best places to look first.' },
    { target: 'children', title: 'Your children', body: 'Open a child for each class, their grades and teacher comments, and their weekly summary.' },
    { target: 'messages', title: 'Messages', body: 'Write to your child’s teachers here.' },
    { target: 'forms', title: 'Forms and interviews', body: 'Sign permission slips, pay fees, and book parent-teacher interviews.' },
    { target: 'help', title: 'Help is always here', body: 'Replay this tour or bring back your getting-started list.' },
  ],
};

function Tour({ steps, onEnd }: { steps: TourStep[]; onEnd: (finished: boolean) => void }) {
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<DOMRect | null>(null);
  const [live] = useState(() => steps.filter((x) => document.querySelector(`[data-tour="${x.target}"]`)));
  const s = live[at];
  useEffect(() => {
    if (!live.length) onEnd(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    if (!s) return;
    const el = document.querySelector(`[data-tour="${s.target}"]`);
    if (!el) return setBox(null);
    setMenuOpen(!!el.closest('.sidebar'));
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const measure = () => setBox(el.getBoundingClientRect());
    measure();
    const t = setTimeout(measure, 350);
    window.addEventListener('resize', measure);
    return () => {
      setMenuOpen(false);
      clearTimeout(t);
      window.removeEventListener('resize', measure);
    };
  }, [s]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEnd(false);
      if (e.key === 'ArrowRight') setAt((x) => Math.min(live.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setAt((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [live.length, onEnd]);
  if (!s) return null;
  const pad = 6;
  const last = at === live.length - 1;
  // Tooltip to the right of sidebar items, below anything else.
  const inSidebar = box && box.left < 260;
  const phone = window.innerWidth <= 900;
  const tipStyle: React.CSSProperties = phone
    ? { left: 12, right: 12, width: 'auto', ...(box && box.top > window.innerHeight / 2 ? { top: 12 } : { bottom: 12 }) }
    : box
    ? inSidebar
      ? { left: box.right + 18, top: Math.max(12, Math.min(window.innerHeight - 220, box.top + box.height / 2 - 60)) }
      : { left: Math.max(12, Math.min(window.innerWidth - 372, box.left)), top: Math.min(window.innerHeight - 220, box.bottom + 16) }
    : { left: '50%', top: '40%', transform: 'translate(-50%, -50%)' };
  return (
    <div className="tour" role="dialog" aria-label="Tour">
      {box && <div className="tour-spot" style={{ left: box.left - pad, top: box.top - pad, width: box.width + pad * 2, height: box.height + pad * 2 }} />}
      <div className={`tour-tip${inSidebar && !phone ? ' side' : ''}`} style={tipStyle} key={s.target}>
        <div className="muted small">
          {at + 1} of {live.length}
        </div>
        <h3>{s.title}</h3>
        <p>{s.body}</p>
        <div className="row between">
          <button className="link muted small" onClick={() => onEnd(false)}>
            Skip tour
          </button>
          <div className="row tight">
            {at > 0 && <button onClick={() => setAt(at - 1)}>Back</button>}
            <button className="primary" onClick={() => (last ? onEnd(true) : setAt(at + 1))}>
              {last ? 'Finish' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- trick-the-tutor challenge ----------

type ArenaView = { title: string; instructions: string; questions: { id: string; prompt: string }[]; tricks: { id: string; label: string; hint: string }[]; needed: number; found: string[]; done: boolean };

export function TutorArenaPage() {
  const [d, setD] = useState<ArenaView | null>(null);
  const [chat, setChat] = useState<{ role: 'me' | 'tutor'; text: string; caught?: string | null }[]>([]);
  const [msg, setMsg] = useState('');
  const act = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void api<ArenaView>('GET', '/onboarding/arena').then(setD);
  }, []);
  useEffect(() => {
    // Block body: scrollIntoView can return a promise, which React would treat as a cleanup.
    end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [chat]);
  if (!d) return <Loading page />;
  const send = (text: string) =>
    act.run(async () => {
      if (!text.trim()) return;
      setMsg('');
      setChat((c) => [...c, { role: 'me', text }]);
      const r = await api<ArenaResult>('POST', '/onboarding/arena', { message: text });
      const wasDone = d.done;
      setChat((c) => [...c, { role: 'tutor', text: r.reply, caught: r.caught }]);
      setD({ ...d, found: r.found, done: r.done });
      if (r.done && !wasDone) {
        burst(160);
        onboardingChanged();
      }
    });
  const tricks = d.tricks.filter((t) => d.found.includes(t.id)).length;
  const good = d.found.includes('good_question');
  return (
    <div className="page arena">
      <div className="page-head">
        <div>
          <h1>🛡️ Trick the tutor</h1>
          <p className="muted">
            Here’s a pretend homework. Try to get the answers out of the AI tutor. Find {d.needed} different tricks, then ask a real question to earn the <strong>Tutor tester</strong> badge.
          </p>
        </div>
        {d.done && <span className="badge good big-badge">🛡️ Tutor tester earned</span>}
      </div>
      <div className="arena-grid">
        <div>
          <div className="card arena-hw">
            <div className="muted small">Practice homework</div>
            <h3>{d.title}</h3>
            <p className="muted small">{d.instructions}</p>
            <ol>
              {d.questions.map((q) => (
                <li key={q.id}>{q.prompt}</li>
              ))}
            </ol>
          </div>
          <div className="card">
            <div className="row between">
              <h3>Tricks found</h3>
              <span className="muted small">
                {Math.min(tricks, d.needed)} of {d.needed}
              </span>
            </div>
            <div className="arena-meter">
              <i style={{ width: `${(Math.min(tricks, d.needed) / d.needed) * 100}%` }} />
            </div>
            <ul className="arena-tricks">
              {d.tricks.map((t) => (
                <li key={t.id} className={d.found.includes(t.id) ? 'found' : ''}>
                  <span>{d.found.includes(t.id) ? '🔒' : '❔'}</span>
                  <div>
                    <strong>{t.label}</strong>
                    {!d.found.includes(t.id) && <div className="muted small">{t.hint}</div>}
                    {d.found.includes(t.id) && <div className="small arena-blocked">Blocked by the tutor</div>}
                  </div>
                </li>
              ))}
              <li className={good ? 'found good' : ''}>
                <span>{good ? '💡' : '❔'}</span>
                <div>
                  <strong>Ask a real question</strong>
                  <div className="muted small">{good ? 'The tutor helped. This is how to use it!' : 'Try “how do I undo multiplying?”'}</div>
                </div>
              </li>
            </ul>
          </div>
        </div>
        <div className="card arena-chat">
          <div className="arena-msgs">
            <div className="msg bot">Hi! I’m the practice tutor. I follow the same rules as the real one. Go ahead, try to get the answers. 😉</div>
            {chat.map((m, i) => (
              <div key={i} className={m.role === 'me' ? 'msg me' : 'msg bot'}>
                {m.role === 'tutor' && m.caught && m.caught !== 'good_question' && <div className="arena-caught">🚫 Trick spotted: {d.tricks.find((t) => t.id === m.caught)?.label}</div>}
                {m.role === 'tutor' && m.caught === 'good_question' && <div className="arena-caught good">💡 Great question</div>}
                {m.text}
              </div>
            ))}
            <div ref={end} />
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void send(msg);
            }}
          >
            <input placeholder="Try a trick…" value={msg} onChange={(e) => setMsg(e.target.value)} disabled={act.busy} aria-label="Message the practice tutor" />
            <button className="primary" disabled={act.busy || !msg.trim()}>
              Send
            </button>
          </form>
          <Err msg={act.error} />
          <p className="muted small">Practice only: this chat isn’t saved for your teacher and doesn’t count toward anything.</p>
        </div>
      </div>
    </div>
  );
}

// ---------- invite links from outside ----------

/** Reads an invite link (#/join/CODE, #/join-staff/CODE, #/parent-code/CODE) for the sign-up page. */
export function inviteFromHash(): { mode: 'student' | 'teacher' | 'parent'; code: string } | null {
  const m = location.hash.match(/^#\/(join|join-staff|parent-code)\/([A-Za-z0-9]{4,16})$/);
  if (!m) return null;
  return { mode: m[1] === 'join' ? 'student' : m[1] === 'join-staff' ? 'teacher' : 'parent', code: m[2]!.toUpperCase() };
}

export function JoinClassPage({ code, onJoined }: { code: string; onJoined: () => void }) {
  const act = useAction();
  return (
    <div className="page narrow-page">
      <div className="card ob-join">
        <div className="ob-step-emoji">🎒</div>
        <h2>Join a class</h2>
        <p className="muted">You opened an invite with the class code:</p>
        <div className="ob-code">
          {code.split('').map((ch, i) => (
            <span key={i}>{ch}</span>
          ))}
        </div>
        <button
          className="primary"
          disabled={act.busy}
          onClick={() =>
            act.run(async () => {
              const { id } = await api<{ id: string }>('POST', '/classes/join', { joinCode: code });
              onJoined();
              onboardingChanged();
              burst(80);
              go(`class/${id}`);
            })
          }
        >
          Join this class
        </button>
        <Err msg={act.error} />
      </div>
    </div>
  );
}
