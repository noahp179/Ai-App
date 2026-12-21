import { useState } from 'react';
import { useLoad } from '../api';
import type { Me } from '../../shared';
import { api } from '../api';
import { Err, Field, Tabs, useAction } from '../ui';
import { inviteFromHash } from './Onboarding';

type Mode = 'signin' | 'student' | 'parent' | 'teacher' | 'school';

export function AuthPage({ onAuthed, initialError }: { onAuthed: (token: string, me: Me) => void; initialError?: string | null }) {
  const sso = useLoad<{ google: boolean; microsoft: boolean }>('/auth/providers');
  const [invite] = useState(inviteFromHash);
  const [mode, setMode] = useState<Mode>(invite?.mode ?? 'signin');
  const [f, setF] = useState({
    email: '',
    password: '',
    name: '',
    joinCode: invite?.mode === 'student' ? invite.code : '',
    teacherCode: invite?.mode === 'teacher' ? invite.code : '',
    schoolName: '',
    over13: false,
    code: invite?.mode === 'parent' ? invite.code : '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      const path = { signin: '/login', student: '/signup/student', parent: '/signup/parent', teacher: '/signup/teacher', school: '/schools' }[mode];
      const out = await api<{ token: string; me: Me }>('POST', path, f);
      onAuthed(out.token, out.me);
    });
  };
  const demo = (email: string) => setF({ ...f, email, password: 'teachaid-demo' });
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
      <form className="card auth-card" onSubmit={submit}>
        {invite && mode === invite.mode && (
          <div className="invite-note">
            {invite.mode === 'student' ? '🎒 You’ve been invited to join a class.' : invite.mode === 'teacher' ? '🤝 You’ve been invited to join your school’s staff.' : '👪 Your child invited you to follow their progress.'} Make your account below.
          </div>
        )}
        <Tabs
          active={mode}
          onChange={(m) => setMode(m as Mode)}
          tabs={[
            { id: 'signin', label: 'Sign in' },
            { id: 'student', label: 'Join a class' },
            { id: 'parent', label: 'Parent' },
            { id: 'teacher', label: 'Teacher' },
            { id: 'school', label: 'New school' },
          ]}
        />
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
          <Field label="School code" hint="Your school admin finds it under Settings and AI.">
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
          <input type="password" required autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={f.password} onChange={set('password')} />
        </Field>
        {mode === 'student' && (
          <label className="check">
            <input type="checkbox" checked={f.over13} onChange={set('over13')} /> I am 13 or older
          </label>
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
          <p className="muted small">
            Demo (when started with --seed-demo):{' '}
            <button type="button" className="link" onClick={() => demo('teacher@demo.teachaid')}>
              teacher
            </button>{' '}
            ·{' '}
            <button type="button" className="link" onClick={() => demo('ava@demo.teachaid')}>
              student
            </button>{' '}
            ·{' '}
            <button type="button" className="link" onClick={() => demo('parent@demo.teachaid')}>
              parent
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
