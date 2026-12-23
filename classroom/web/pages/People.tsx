// The office's list of everyone at the school. Only school admins can open it.
import { Fragment, useEffect, useState } from 'react';
import type { SchoolPerson } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Table, sure, useAction } from '../ui';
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
          <Table className={`people-table ${kind}`}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                {kind === 'staff' && <th>Role</th>}
                <th>{kind === 'staff' ? 'Teaches' : kind === 'parents' ? 'Children' : 'Classes'}</th>
                <th>
                  <span className="sr-only">Manage</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.people.slice(0, all ? undefined : 20).map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <td>
                      <strong>{p.name}</strong>
                    </td>
                    <td>{p.email}</td>
                    {kind === 'staff' && <td>{p.removed ? 'Access removed' : (p.title ?? (p.role === 'admin' ? 'School admin' : 'Teacher'))}</td>}
                    <td>
                      {p.links.length === 0
                        ? 'None'
                        : p.links.map((l, i) => (
                            <span key={l.href || i}>
                              {i > 0 && ', '}
                              {l.href ? <a href={`#/${l.href}`}>{l.text}</a> : l.text}
                            </span>
                          ))}
                    </td>
                    <td>
                      {p.me ? (
                        <span className="muted">You</span>
                      ) : (
                        <button className="small" aria-expanded={open === p.id} aria-label={`${open === p.id ? 'Close' : 'Manage'} ${p.name}`} onClick={() => setOpen(open === p.id ? null : p.id)}>
                          {open === p.id ? 'Close' : 'Manage'}
                        </button>
                      )}
                    </td>
                  </tr>
                  {open === p.id && (
                    <tr className="manage-row">
                      <td colSpan={kind === 'staff' ? 5 : 4}>
                        <Manage p={p} onDone={() => (setOpen(null), reload())} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </Table>
          {!all && data.people.length > 20 && (
            <button onClick={() => setAll(true)}>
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
