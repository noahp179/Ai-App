// One group's project: what is left, who has it, and who did what.
import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ProjectGroupView } from '../../shared';
import { ago, api, fmtDate, useEvents, useLoad } from '../api';
import { Badge, Err, Loading, Md, Table, sure, useAction, usePhone } from '../ui';
import { day, Flag, isOverdue, lateDay, TASK_STATUS, taskDay, TaskStatus, Untaken } from '../status';
import { AddFile } from './AiLearning';

type Task = ProjectGroupView['tasks'][number];
type Member = ProjectGroupView['members'][number];

/** Recent things in hours, older ones by day. */
const active = (iso: string) => (Date.now() - Date.parse(iso) < 864e5 ? ago(iso) : day(new Date(iso)));
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** What a teacher would otherwise have to work out from the list. Every line comes from the record. */
function standsOut(data: ProjectGroupView): string[] {
  const out: string[] = [];
  const done = data.tasks.filter((t) => t.doneById);
  const top = data.members.map((m) => ({ m, n: done.filter((t) => t.doneById === m.id).length })).sort((a, b) => b.n - a.n)[0];
  if (top && data.members.length > 1 && done.length > 1 && top.n > done.length / 2) out.push(top.n === done.length ? `${top.m.name} finished all ${done.length} of the tasks done so far.` : `${top.m.name} finished ${top.n} of the ${done.length} tasks done so far.`);
  const quiet = data.members.filter((m) => !m.lastAt);
  if (quiet.length) out.push(quiet.length === data.members.length ? 'Nobody has done anything here yet.' : `Nothing yet from ${names(quiet.map((m) => m.name))}.`);
  const late = data.members.map((m) => ({ m, n: data.tasks.filter((t) => t.ownerId === m.id && isOverdue(t)).length })).filter((x) => x.n);
  if (late.length) out.push(`Overdue: ${names(late.map((x) => `${x.m.name} (${x.n})`))}.`);
  return out.length ? out : ['Everyone has taken part, and nothing is overdue.'];
}

export function ProjectPage({ groupId, meId, staff }: { groupId: string; meId: string; staff: boolean }) {
  const { data, error, reload, setData } = useLoad<ProjectGroupView>(`/project-groups/${groupId}`);
  useEvents((ev) => ev === 'project' && reload());
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState('');
  const a = useAction();
  const chat = useRef<HTMLDivElement>(null);
  const said = data?.messages.length;
  // Open on the newest message, and follow new ones.
  useEffect(() => void chat.current?.scrollTo({ top: chat.current.scrollHeight }), [said]);
  if (!data) return <Loading page error={error} />;
  const act = (method: string, path: string, body?: unknown) => a.run(async () => (setData(await api<ProjectGroupView>(method, path, body)), true));
  const done = data.tasks.filter((t) => t.status === 'done').length;
  const late = data.tasks.filter(isOverdue).length;
  const has = (t: Task) => data.members.some((m) => m.id === t.ownerId);
  const loose = data.tasks.filter((t) => !has(t));
  const open = loose.filter((t) => t.status !== 'done').length;
  const people = [...data.members].sort((x, y) => Number(y.id === meId) - Number(x.id === meId));
  const [mine, others] = [people.filter((m) => m.id === meId), people.filter((m) => m.id !== meId)];
  const row = { data, meId, staff, busy: a.busy, act };
  return (
    <div className="page">
      <a className="back" href={`#/class/${data.classId}/projects`}>
        ← Group projects
      </a>
      <h1>{data.project.title}</h1>
      <p className="muted">
        {data.name}
        {data.project.dueAt ? ` · Due ${fmtDate(data.project.dueAt)}` : ''}
      </p>
      {data.project.brief && (
        <div className="readable">
          <Md text={data.project.brief} />
        </div>
      )}
      <Err msg={a.error} />
      {data.tasks.length > 0 && (
        <section className="card project-sum" aria-label="Progress">
          <div className="project-bar">
            <strong>
              {done} of {count(data.tasks.length, 'task')} done
            </strong>
            <span className="meter good">
              <span style={{ width: `${(done / data.tasks.length) * 100}%` }} />
            </span>
            {late > 0 && <Flag>{late} overdue</Flag>}
            {open > 0 && <Untaken>{open} not taken yet</Untaken>}
          </div>
          {staff && (
            <ul className="project-facts">
              {standsOut(data).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section>
        <div className="row between who-head">
          <h2 className="section-title">Who did what</h2>
          {!adding && (
            <button className="primary" onClick={() => setAdding(true)}>
              Add a task
            </button>
          )}
        </div>
        {adding && <AddTask {...row} onClose={() => setAdding(false)} />}
        <People {...row} groups={[...mine.map((m) => ({ m, tasks: data.tasks.filter((t) => t.ownerId === m.id) })), ...(loose.length ? [{ m: null, tasks: loose }] : []), ...others.map((m) => ({ m, tasks: data.tasks.filter((t) => t.ownerId === m.id) }))]} />
        <p className="muted small readable">This comes from what each person did here. It can’t show time spent or work done outside TeachAID.</p>
        {data.log.length > 0 && (
          <details className="fold">
            <summary>Full history</summary>
            <ul className="tight-list">
              {data.log.map((l, i) => (
                <li key={i}>
                  {l.who} {l.text} <span className="muted small">{ago(l.at)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <div className="even-grid project-more">
        <section className="card">
          <h3>Shared files</h3>
          {data.files.length === 0 && <p className="muted">No files yet.</p>}
          <ul className="list">
            {data.files.map((f) => (
              <li key={f.id} className="row between">
                <span className="wrap-any">
                  <a className="tap" href={f.url} target="_blank" rel="noreferrer" download={f.url.startsWith('data:') ? f.name : undefined}>
                    {f.name}
                  </a>
                  <span className="muted small block">
                    {f.addedBy}, {active(f.at)}
                  </span>
                </span>
                <button className="link small" aria-label={`Remove ${f.name}`} onClick={() => sure('Remove this file from the project?', 'Remove file', () => act('DELETE', `/project-files/${f.id}`))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <AddFile maxMb={10} busy={a.busy} anyLink onFile={(name, url) => void act('POST', `/project-groups/${groupId}/files`, { name, url })} onLink={(url, name) => void act('POST', `/project-groups/${groupId}/files`, { name: name || url.replace(/^https?:\/\//, '').slice(0, 60), url })} onError={a.setError} />
        </section>
        <section className="card">
          <h3>Group chat</h3>
          <p className="muted small">{staff ? 'Students know you can read this.' : 'Your teacher can read this chat.'}</p>
          {data.messages.length === 0 ? (
            <p className="muted">No messages yet.</p>
          ) : (
            <div className="chat-log project-chat" ref={chat}>
              {data.messages.map((m) => (
                <div key={m.id} className={`msg ${m.authorId === meId ? 'student' : 'peer'}`}>
                  <div className="muted small">
                    {m.author} · {ago(m.at)}
                  </div>
                  {m.body}
                </div>
              ))}
            </div>
          )}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              // The words stay in the box if sending fails.
              void act('POST', `/project-groups/${groupId}/messages`, { body: msg }).then((ok) => ok && setMsg(''));
            }}
          >
            <input aria-label="Message" placeholder="Write a message" value={msg} onChange={(e) => setMsg(e.target.value)} />
            <button disabled={a.busy || !msg.trim()}>Send</button>
          </form>
        </section>
      </div>
    </div>
  );
}

interface Shared {
  data: ProjectGroupView;
  meId: string;
  staff: boolean;
  busy: boolean;
  act: (method: string, path: string, body?: unknown) => Promise<boolean | undefined>;
}

function Who({ value, onChange, data }: { value: string; onChange: (id: string) => void; data: ProjectGroupView }) {
  return (
    <label>
      Who does it
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Nobody yet</option>
        {data.members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function AddTask({ data, meId, staff, busy, act, onClose }: Shared & { onClose: () => void }) {
  const [f, setF] = useState({ title: '', ownerId: staff ? '' : meId, dueOn: '' });
  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        if (f.title.trim() && !busy) void act('POST', `/project-groups/${data.id}/tasks`, f).then((ok) => ok && onClose());
      }}
    >
      <div className="task-fields">
        <label>
          Task
          <input autoFocus maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </label>
        <Who data={data} value={f.ownerId} onChange={(ownerId) => setF({ ...f, ownerId })} />
        <label>
          Due (optional)
          <input type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} />
        </label>
      </div>
      <div className="row">
        <button className="primary" disabled={busy || !f.title.trim()}>
          Add task
        </button>
        <button type="button" className="link" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Everyone's tasks, one person at a time: a table on a computer, a card for each person on a phone. */
function People({ groups, ...p }: Shared & { groups: { m: Member | null; tasks: Task[] }[] }) {
  const phone = usePhone();
  const [editing, setEditing] = useState<string | null>(null);
  const edit = (t: Task) => (editing === t.id ? <EditTask {...p} t={t} onClose={() => setEditing(null)} /> : null);
  const toggle = (t: Task) => setEditing(editing === t.id ? null : t.id);
  if (phone)
    return (
      <div className="people-cards">
        {groups.map(({ m, tasks }) => (
          // Your own work and anything nobody has taken start open. The rest is one tap away.
          <details key={m?.id ?? 'nobody'} className={`card person${m ? '' : ' loose'}`} open={!m || m.id === p.meId}>
            <summary>
              <Person m={m} tasks={tasks} {...p} />
              <ChevronDown size={20} aria-hidden />
            </summary>
            {m && tasks.length === 0 && <p className="muted">No tasks yet.</p>}
            <ul className="plain">
              {tasks.map((t) => (
                <li key={t.id}>
                  <strong className="wrap-any">{t.title}</strong>
                  <div className="task-line">
                    <TaskStatus status={t.status} />
                    <Due t={t} data={p.data} />
                  </div>
                  <div className="row">
                    <Next t={t} {...p} />
                    <button className="link" aria-expanded={editing === t.id} aria-label={`Change ${t.title}`} onClick={() => toggle(t)}>
                      Change
                    </button>
                  </div>
                  {edit(t)}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    );
  return (
    <Table keep className="table who">
      <thead>
        <tr>
          <th>Task</th>
          <th>Status</th>
          <th>Due</th>
          <th>
            <span className="sr-only">Change it</span>
          </th>
        </tr>
      </thead>
      {groups.map(({ m, tasks }) => (
        <tbody key={m?.id ?? 'nobody'} className={m ? undefined : 'loose'}>
          <tr className="person">
            <th scope="rowgroup" colSpan={4}>
              <Person m={m} tasks={tasks} {...p} />
            </th>
          </tr>
          {m && tasks.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">
                No tasks yet.
              </td>
            </tr>
          )}
          {tasks.map((t) => (
            <Fragment key={t.id}>
              <tr>
                <td className="wrap-any">{t.title}</td>
                <td>
                  <TaskStatus status={t.status} />
                </td>
                <td>
                  <Due t={t} data={p.data} />
                </td>
                <td>
                  <div className="row tight last">
                    <Next t={t} {...p} />
                    <button className="link small" aria-expanded={editing === t.id} aria-label={`Change ${t.title}`} onClick={() => toggle(t)}>
                      Change
                    </button>
                  </div>
                </td>
              </tr>
              {editing === t.id && (
                <tr>
                  <td colSpan={4}>{edit(t)}</td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      ))}
    </Table>
  );
}

/** Whose tasks these are, and what the record says about them. */
function Person({ m, tasks, meId, data }: Shared & { m: Member | null; tasks: Task[] }) {
  if (!m)
    return (
      <span className="person-text">
        <Untaken>Nobody has {tasks.length === 1 ? 'this' : 'these'} yet</Untaken>
      </span>
    );
  const done = tasks.filter((t) => t.status === 'done').length;
  const late = tasks.filter(isOverdue).length;
  const helped = data.tasks.filter((t) => t.doneById === m.id && t.ownerId !== m.id).length;
  const extra = [m.files && count(m.files, 'file'), m.messages && count(m.messages, 'message')].filter(Boolean).join(', ');
  return (
    <span className="person-text">
      <span className="person-name">
        {m.name}
        {m.id === meId && <Badge tone="info">You</Badge>}
      </span>
      <span className="person-facts">
        {tasks.length > 0 && (
          <span>
            {done} of {tasks.length} done
          </span>
        )}
        {late > 0 && <Flag>{late} overdue</Flag>}
        {helped > 0 && <span>finished {count(helped, 'task')} for others</span>}
        {extra && <span>{extra}</span>}
        <span className={m.lastAt ? 'muted' : undefined}>{m.lastAt ? `Last active ${active(m.lastAt)}` : 'Nothing done here yet'}</span>
      </span>
    </span>
  );
}

function Due({ t, data }: { t: Task; data: ProjectGroupView }) {
  if (t.status === 'done') {
    const other = t.doneById && t.doneById !== t.ownerId ? ` by ${data.members.find((m) => m.id === t.doneById)?.name ?? t.doneBy}` : '';
    return <span className="muted">{t.doneAt ? `Finished ${day(new Date(t.doneAt))}${other}` : ''}</span>;
  }
  if (!t.dueOn) return <span className="muted">No date</span>;
  return isOverdue(t) ? <Flag>Overdue, {lateDay(t.dueOn)}</Flag> : <span>{taskDay(t.dueOn)}</span>;
}

/** The one step most likely to come next, for the student's own tasks and for tasks nobody has. */
function Next({ t, data, meId, staff, busy, act }: Shared & { t: Task }) {
  if (staff || t.status === 'done') return null;
  const go = (label: string, body: object) => (
    <button className="small" disabled={busy} aria-label={`${label}: ${t.title}`} onClick={() => void act('PUT', `/project-tasks/${t.id}`, body)}>
      {label}
    </button>
  );
  if (t.ownerId === meId) return t.status === 'todo' ? go('Start', { status: 'doing' }) : go('Mark done', { status: 'done' });
  return data.members.some((m) => m.id === t.ownerId) ? null : go('I’ll do it', { ownerId: meId });
}

function EditTask({ t, data, busy, act, onClose }: Shared & { t: Task; onClose: () => void }) {
  const [f, setF] = useState({ ownerId: data.members.some((m) => m.id === t.ownerId) ? t.ownerId! : '', status: t.status, dueOn: t.dueOn ?? '' });
  return (
    <form
      className="task-edit"
      aria-label={`Change ${t.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        void act('PUT', `/project-tasks/${t.id}`, f).then((ok) => ok && onClose());
      }}
    >
      <div className="task-fields">
        <Who data={data} value={f.ownerId} onChange={(ownerId) => setF({ ...f, ownerId })} />
        <label>
          Status
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Task['status'] })}>
            {Object.entries(TASK_STATUS).map(([id, s]) => (
              <option key={id} value={id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Due
          <input type="date" value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} />
        </label>
      </div>
      <div className="row between">
        <span className="row">
          <button disabled={busy}>Save</button>
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
        </span>
        <button type="button" className="link danger" onClick={() => sure(`Remove “${t.title}” from the project?`, 'Remove task', () => act('DELETE', `/project-tasks/${t.id}`))}>
          Remove task
        </button>
      </div>
    </form>
  );
}
