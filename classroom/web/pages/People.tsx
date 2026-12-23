// The office's list of everyone at the school. Only school admins can open it.
import { useEffect, useState } from 'react';
import type { SchoolPerson } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, sure, useAction } from '../ui';
import { ResetPassword } from './Account';

const KINDS = [
  { id: 'students', label: 'Students' },
  { id: 'staff', label: 'Staff' },
  { id: 'parents', label: 'Parents' },
] as const;
type Kind = (typeof KINDS)[number]['id'];

/** The search box on the administrator's home page. It opens the people list with the search filled in. */
export function FindStudent() {
  const [q, setQ] = useState('');
  return (
    <form
      className="row find-person"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        go(`school/people/${encodeURIComponent(q.trim())}`);
      }}
    >
      <input type="search" aria-label="Find a student" placeholder="Find a student by name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      <button type="submit" className="primary">
        Find
      </button>
    </form>
  );
}

export function PeopleTab({ find }: { find?: string }) {
  const [kind, setKind] = useState<Kind>('students');
  const [q, setQ] = useState(() => {
    try {
      return decodeURIComponent(find ?? '');
    } catch {
      return '';
    }
  });
  const [asked, setAsked] = useState(q);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setAsked(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error, reload } = useLoad<{ total: number; people: SchoolPerson[] }>(`/school/people?kind=${kind}&q=${encodeURIComponent(asked)}`);
  return (
    <div>
      <div className="row wrap people-bar">
        <div className="seg" role="group" aria-label="Who to show">
          {KINDS.map((k) => (
            <button key={k.id} className={kind === k.id ? 'active' : ''} aria-pressed={kind === k.id} onClick={() => (setKind(k.id), setOpen(null), setAll(false))}>
              {k.label}
            </button>
          ))}
        </div>
        <input type="search" aria-label="Search by name or email" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!data ? (
        <Loading error={error} />
      ) : data.people.length === 0 ? (
        <Empty>{asked ? `Nobody here matches “${asked}”.` : kind === 'students' ? 'No students yet. They join with a class code from their teacher.' : kind === 'parents' ? 'No parents yet. A student invites them from My progress.' : 'No staff yet.'}</Empty>
      ) : (
        <>
          <p className="muted small" role="status">
            {data.total > data.people.length ? `Showing ${data.people.length} of ${data.total}. Search to find someone.` : `${data.total} ${data.total === 1 ? 'person' : 'people'}`}
          </p>
          <ul className="lines people-list">
            {data.people.slice(0, all ? undefined : 20).map((p) => (
              <li key={p.id}>
                <div className="person-line">
                  <div>
                    <strong>{p.name}</strong> {p.role === 'admin' && <Badge tone="info">School admin</Badge>} {p.removed && <Badge>Access removed</Badge>}
                    <div className="muted small">{p.email}</div>
                  </div>
                  <div>
                    {p.links.length > 0 && (
                      <div className="small people-links">
                        {p.links.map((l, i) => (l.href ? <a key={l.href} href={`#/${l.href}`}>{l.text}</a> : <span key={i}>{l.text}</span>))}
                      </div>
                    )}
                  </div>
                  {p.me ? (
                    <span className="muted small">You</span>
                  ) : (
                    <button aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                      {open === p.id ? 'Close' : 'Manage'}
                    </button>
                  )}
                </div>
                {open === p.id && <Manage p={p} onDone={() => (setOpen(null), reload())} />}
              </li>
            ))}
          </ul>
          {!all && data.people.length > 20 && (
            <button className="link" onClick={() => setAll(true)}>
              Show {data.people.length - 20} more
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Manage({ p, onDone }: { p: SchoolPerson; onDone: () => void }) {
  const a = useAction();
  const first = p.name.split(' ')[0]!;
  const download = () =>
    a.run(async () => {
      const data = await api<unknown>('GET', `/users/${p.id}/export`);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      link.download = `${p.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
    });
  const erase = () =>
    a.run(async () => {
      await api('DELETE', `/users/${p.id}`);
      onDone();
    });
  if (p.role === 'teacher' || p.role === 'admin')
    return (
      <div className="manage">
        <ResetPassword id={p.id} name={p.name} />
        {p.removed ? <span className="muted small">A new password lets {first} sign in again.</span> : <RemoveStaff p={p} onDone={onDone} />}
      </div>
    );
  return (
    <div className="manage">
      <ResetPassword id={p.id} name={p.name} />
      {p.role === 'student' && (
        <button className="link" disabled={a.busy} onClick={download}>
          Download their data
        </button>
      )}
      <button
        className="link danger"
        disabled={a.busy}
        onClick={() =>
          sure(
            p.role === 'student' ? `Delete ${p.name} and all their work, grades and tutor chats? This can’t be undone. Download their data first if the school must keep a record.` : `Delete ${p.name}’s parent account? This can’t be undone. Their child’s account stays.`,
            `Delete ${first}`,
            erase,
          )
        }
      >
        Delete account
      </button>
      <Err msg={a.error} />
    </div>
  );
}

function RemoveStaff({ p, onDone }: { p: SchoolPerson; onDone: () => void }) {
  const staff = useLoad<{ people: SchoolPerson[] }>(p.links.length ? '/school/people?kind=staff' : null);
  const [to, setTo] = useState('');
  const a = useAction();
  const classes = p.links.map((l) => l.text).join(', ');
  return (
    <>
      {p.links.length > 0 && (
        <Field label={`Who takes over ${classes}?`}>
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Pick a teacher</option>
            {(staff.data?.people ?? []).filter((x) => x.id !== p.id && !x.removed).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <button
        disabled={a.busy || (p.links.length > 0 && !to)}
        onClick={() =>
          sure(`Remove ${p.name}’s access? They are signed out now and can’t sign in again. Their classes, marks and posts stay.`, 'Remove access', () =>
            a.run(async () => {
              await api('POST', `/users/${p.id}/remove`, { classesTo: to || undefined });
              onDone();
            }),
          )
        }
      >
        Remove access
      </button>
      <Err msg={a.error} />
    </>
  );
}
