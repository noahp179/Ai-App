import { useState } from 'react';
import type { Me } from '../../shared';
import { api } from '../api';
import { Err, Field, Tabs, useAction } from '../ui';

type Mode = 'signin' | 'student' | 'teacher' | 'school';

export function AuthPage({ onAuthed }: { onAuthed: (token: string, me: Me) => void }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [f, setF] = useState({ email: '', password: '', name: '', joinCode: '', teacherCode: '', schoolName: '', over13: false });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      const path = { signin: '/login', student: '/signup/student', teacher: '/signup/teacher', school: '/schools' }[mode];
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
        <Tabs
          active={mode}
          onChange={(m) => setMode(m as Mode)}
          tabs={[
            { id: 'signin', label: 'Sign in' },
            { id: 'student', label: 'Join a class' },
            { id: 'teacher', label: 'Teacher sign-up' },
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
        <Err msg={a.error} />
        <button className="primary wide" disabled={a.busy}>
          {mode === 'signin' ? 'Sign in' : mode === 'school' ? 'Create school' : 'Create account'}
        </button>
        {mode === 'signin' && (
          <p className="muted small">
            Demo (when started with --seed-demo):{' '}
            <button type="button" className="link" onClick={() => demo('teacher@demo.teachaid')}>
              teacher
            </button>{' '}
            ·{' '}
            <button type="button" className="link" onClick={() => demo('ava@demo.teachaid')}>
              student
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
