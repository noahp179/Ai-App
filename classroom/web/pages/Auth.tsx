import { useState } from 'react';
import type { Me } from '../../shared';
import { api, pageToReturnTo, useLoad } from '../api';
import { Err, Field, PasswordInput, useAction } from '../ui';
import { DEMO_PEOPLE, demoSignIn, DemoWelcome } from './Demo';
import { inviteFromHash } from './Onboarding';

type Mode = 'signin' | 'student' | 'parent' | 'teacher' | 'school';

const TITLES: Record<Mode, string> = {
  signin: 'Sign in',
  student: 'Make a student account',
  parent: 'Make a parent account',
  teacher: 'Make a teacher account',
  school: 'Set up a new school',
};
const NEW_HERE: { mode: Mode; who: string; need: string }[] = [
  { mode: 'student', who: 'I’m a student', need: 'You need the class code from your teacher' },
  { mode: 'parent', who: 'I’m a parent', need: 'You need the parent code from your child' },
  { mode: 'teacher', who: 'I’m a teacher', need: 'You need the school code from your office' },
  { mode: 'school', who: 'I’m setting up a school', need: 'You’ll be its admin' },
];

export function AuthPage({ onAuthed, initialError }: { onAuthed: (token: string, me: Me) => void; initialError?: string | null }) {
  const sso = useLoad<{ google: boolean; microsoft: boolean; demo: boolean; publicDemo?: boolean; schoolCode?: boolean }>('/auth/providers');
  const [invite] = useState(inviteFromHash);
  const [mode, setMode] = useState<Mode>(invite?.mode ?? 'signin');
  const [f, setF] = useState({
    email: '',
    password: '',
    name: '',
    joinCode: invite?.mode === 'student' ? invite.code : '',
    teacherCode: invite?.mode === 'teacher' ? invite.code : '',
    schoolName: '',
    inviteCode: '',
    over13: false,
    code: invite?.mode === 'parent' ? invite.code : '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const a = useAction();
  const [forgot, setForgot] = useState(false);
  const [pastDoor, setPastDoor] = useState(false);
  const door = !!sso.data?.publicDemo && !pastDoor && !invite;
  const pick = (m: Mode) => {
    setMode(m);
    a.setError(null);
    window.scrollTo(0, 0);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      const path = { signin: '/login', student: '/signup/student', parent: '/signup/parent', teacher: '/signup/teacher', school: '/schools' }[mode];
      const out = await api<{ token: string; me: Me }>('POST', path, f);
      onAuthed(out.token, out.me);
    });
  };
  const demo = (email: string) =>
    a.run(async () => {
      const out = await demoSignIn(email);
      onAuthed(out.token, out.me);
    });
  // The first screen depends on whether this is the public demo, so wait rather than flash the wrong one.
  if (!sso.data && !sso.error) return null;
  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="brand big">
          <span className="logo">T</span> TeachAID
        </div>
        <p className="lead">The classroom where AI helps students learn, not do the work for them.</p>
        <ul className="ticks">
          <li>Posts, homework, tests and auto-assign in one place</li>
          <li>An AI tutor that follows the rules you set per assignment</li>
          <li>Watch every assignment chat live</li>
          <li>Auto-grading, including how well each student used AI</li>
        </ul>
      </div>
      {door ? (
        <DemoWelcome onAuthed={onAuthed} onSignIn={() => (setPastDoor(true), pick('school'))} />
      ) : (
      <form className="card auth-card" onSubmit={submit}>
        {invite && mode === invite.mode && (
          <div className="invite-note">
            {invite.mode === 'student' ? '🎒 You’ve been invited to join a class.' : invite.mode === 'teacher' ? '🤝 You’ve been invited to join your school’s staff.' : '👪 Your child invited you to follow their progress.'} Make your account below.
          </div>
        )}
        <h1>{TITLES[mode]}</h1>
        {mode === 'school' && sso.data?.schoolCode && (
          <Field label="Invite code" hint="The person who gave you TeachAID has this.">
            <input required value={f.inviteCode} onChange={(e) => setF({ ...f, inviteCode: e.target.value.toUpperCase() })} />
          </Field>
        )}
        {mode === 'school' && (
          <Field label="School name">
            <input required value={f.schoolName} onChange={set('schoolName')} />
          </Field>
        )}
        {mode === 'student' && (
          <Field label="Class code" hint="Your teacher gives you this.">
            <input required value={f.joinCode} onChange={(e) => setF({ ...f, joinCode: e.target.value.toUpperCase() })} />
          </Field>
        )}
        {mode === 'parent' && (
          <Field label="Parent code" hint="Your child makes this under My progress, then Invite a parent.">
            <input required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
          </Field>
        )}
        {mode === 'teacher' && (
          <Field label="School code" hint="Your school admin finds it under Manage school, then Settings.">
            <input required value={f.teacherCode} onChange={(e) => setF({ ...f, teacherCode: e.target.value.toUpperCase() })} />
          </Field>
        )}
        {mode !== 'signin' && (
          <Field label="Your name">
            <input required value={f.name} onChange={set('name')} />
          </Field>
        )}
        <Field label="Email">
          <input type="email" required autoComplete="email" value={f.email} onChange={set('email')} />
        </Field>
        <Field label="Password" hint={mode === 'signin' ? undefined : 'At least 8 characters.'}>
          <PasswordInput required minLength={mode === 'signin' ? undefined : 8} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={f.password} onChange={set('password')} />
        </Field>
        {mode === 'student' && (
          <label className="check">
            <input type="checkbox" checked={f.over13} onChange={set('over13')} /> I am 13 or older
          </label>
        )}
        {mode === 'signin' && !a.error && !initialError && pageToReturnTo() && (
          <div className="notice" role="status">
            You were signed out. Sign in and you’ll be back where you were, with your work.
          </div>
        )}
        <Err msg={a.error ?? (mode === 'signin' ? initialError : null)} />
        <button className="primary wide" disabled={a.busy}>
          {mode === 'signin' ? 'Sign in' : mode === 'school' ? 'Create school' : 'Create account'}
        </button>
        {mode === 'signin' && (sso.data?.google || sso.data?.microsoft) && (
          <div className="sso">
            <div className="or muted small">or use your school account</div>
            {sso.data.google && (
              <a className="button wide sso-btn" href="/api/auth/google/start">
                <span className="sso-logo g">G</span> Sign in with Google
              </a>
            )}
            {sso.data.microsoft && (
              <a className="button wide sso-btn" href="/api/auth/microsoft/start">
                <span className="sso-logo ms">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>{' '}
                Sign in with Microsoft
              </a>
            )}
          </div>
        )}
        {mode === 'signin' && (
          <>
            <button type="button" className="link forgot" aria-expanded={forgot} onClick={() => setForgot(!forgot)}>
              Forgot your password?
            </button>
            {forgot && <p className="muted small">Students, ask your teacher. Everyone else, ask the school office. They can give you a new one right away.</p>}
            {sso.data?.demo && (
              <div className="demo-in">
                <span className="muted small">Try the demo school as a</span>
                {DEMO_PEOPLE.map((d) => (
                  <button key={d.email} type="button" className="small" disabled={a.busy} onClick={() => void demo(d.email)}>
                    {d.label}
                  </button>
                ))}
              </div>
            )}
            <div className="new-here">
              <h2>New here?</h2>
              {NEW_HERE.map((n) => (
                <button key={n.mode} type="button" onClick={() => pick(n.mode)}>
                  <strong>{n.who}</strong>
                  <span className="muted small">{n.need}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {mode !== 'signin' && (
          <p className="auth-back">
            Already have an account?{' '}
            <button type="button" className="link" onClick={() => pick('signin')}>
              Sign in
            </button>
          </p>
        )}
      </form>
      )}
    </div>
  );
}
