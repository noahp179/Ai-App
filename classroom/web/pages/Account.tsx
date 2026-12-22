import { useState } from 'react';
import type { Me } from '../../shared';
import { api, setToken } from '../api';
import { signOut } from '../Nav';
import { Err, Field, PasswordInput, sure, tell, useAction } from '../ui';

export function AccountPage({ me, role }: { me: Me; role: string }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const a = useAction();
  return (
    <div className="page narrow-page">
      <h1>My account</h1>
      <div className="card">
        <dl className="facts">
          <dt>Name</dt>
          <dd>{me.name}</dd>
          <dt>Email</dt>
          <dd>{me.email}</dd>
          <dt>Account</dt>
          <dd>{[role, me.schoolName].filter(Boolean).join(' at ')}</dd>
        </dl>
        <button onClick={() => void signOut()}>Sign out</button>
      </div>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          setDone(false);
          void a.run(async () => {
            setToken((await api<{ token: string }>('PUT', '/me/password', { current, password })).token);
            setCurrent('');
            setPassword('');
            setDone(true);
          });
        }}
      >
        <h3>Change your password</h3>
        <Field label="Current password">
          <PasswordInput required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 8 characters.">
          <PasswordInput required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Err msg={a.error} />
        {done && (
          <p className="ok" role="status">
            Password changed. Any other device you were signed in on has been signed out.
          </p>
        )}
        <button className="primary" disabled={a.busy}>
          Change password
        </button>
      </form>
    </div>
  );
}

/** For staff: makes a new temporary password for someone who forgot theirs. */
export function ResetPassword({ id, name }: { id: string; name: string }) {
  const a = useAction();
  const reset = () =>
    a.run(async () => {
      const r = await api<{ name: string; email: string; password: string }>('POST', `/users/${id}/reset-password`);
      tell(
        `New password for ${r.name}`,
        <>
          <p className="new-password">
            <code className="code">{r.password}</code>
          </p>
          <p className="muted small">Write it down now, because it isn’t shown again. They sign in with {r.email} and can change it under My account.</p>
        </>,
      );
    });
  return (
    <>
      <button className="link" disabled={a.busy} onClick={() => sure(`Make a new password for ${name}? Their old one stops working.`, 'Make new password', reset)}>
        Reset password
      </button>
      <Err msg={a.error} />
    </>
  );
}
