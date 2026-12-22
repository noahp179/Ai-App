// Round 16: group projects, office hours, clubs and teams.
import { useState } from 'react';
import type { ClubDetail, ClubView, OfficeSlot, ProjectGroupView, ProjectSummary } from '../../shared';
import { ago, api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Md, Tabs, useAction, sure } from '../ui';
import { AddFile } from './AiLearning';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => {
  const d = new Date(Date.now() + n * 864e5);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return ymd(d);
};
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const longDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

// ---------- group projects ----------
export function ProjectsTab({ classId, staff }: { classId: string; staff: boolean }) {
  const { data, error, reload } = useLoad<ProjectSummary[]>(`/classes/${classId}/projects`);
  useEvents((ev) => ev === 'project' && reload());
  const a = useAction();
  return (
    <div>
      {staff && <NewProject classId={classId} onDone={reload} />}
      <Err msg={error ?? a.error} />
      {data?.length === 0 && <Empty>{staff ? 'No group projects yet.' : 'No group projects yet. When your teacher starts one, your group’s space shows up here.'}</Empty>}
      {data?.map((p) => (
        <section key={p.id} className="card">
          <div className="row between">
            <h3>{p.title}</h3>
            <span className="muted small">{p.dueAt ? `due ${fmtDate(p.dueAt)}` : ''}</span>
          </div>
          <div className="grid cards project-cards">
            {p.groups.map((g) => (
              <a key={g.id} className="card project-card" href={`#/project/${g.id}`}>
                <strong>{g.name}</strong>
                <span className="muted small">{g.members.map((m) => m.name).join(', ') || 'Nobody yet'}</span>
                <span className="meter good">
                  <span style={{ width: `${g.total ? (g.done / g.total) * 100 : 0}%` }} />
                </span>
                <span className="small">{g.total ? `${g.done} of ${g.total} tasks done` : 'No tasks yet'}</span>
              </a>
            ))}
          </div>
          {staff && (
            <button className="link small" onClick={() => sure(`Delete “${p.title}” and every group’s work in it?`, 'Delete project', () => a.run(async () => (await api('DELETE', `/projects/${p.id}`), reload())))}>
              Delete project
            </button>
          )}
        </section>
      ))}
    </div>
  );
}

function NewProject({ classId, onDone }: { classId: string; onDone: () => void }) {
  const [f, setF] = useState({ title: '', brief: '', due: inDays(14), use: 'new', size: 4 });
  const [open, setOpen] = useState(false);
  const a = useAction();
  if (!open)
    return (
      <button className="primary" onClick={() => setOpen(true)}>
        New group project
      </button>
    );
  return (
    <section className="card">
      <h3>New group project</h3>
      <label className="field">
        <span className="field-label">Title</span>
        <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">What each group has to do</span>
        <textarea rows={3} value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} />
      </label>
      <div className="form-grid">
        <label>
          Due
          <input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />
        </label>
        <label>
          Groups
          <select value={f.use} onChange={(e) => setF({ ...f, use: e.target.value })}>
            <option value="new">Make mixed groups for me</option>
            <option value="class">Use the class groups</option>
          </select>
        </label>
        {f.use === 'new' && (
          <label>
            Students in each
            <input type="number" min={2} max={12} value={f.size} onChange={(e) => setF({ ...f, size: Number(e.target.value) })} />
          </label>
        )}
      </div>
      <div className="row">
        <button
          className="primary"
          disabled={a.busy || !f.title.trim()}
          onClick={() =>
            void a.run(async () => {
              await api('POST', `/classes/${classId}/projects`, { title: f.title, brief: f.brief, use: f.use, size: f.size, dueAt: f.due ? new Date(`${f.due}T23:59:00`).toISOString() : null });
              setOpen(false);
              setF({ ...f, title: '', brief: '' });
              onDone();
            })
          }
        >
          Create
        </button>
        <button className="link" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <Err msg={a.error} />
    </section>
  );
}

const COLS = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'Doing' },
  { id: 'done', label: 'Done' },
] as const;

export function ProjectPage({ groupId, meId, staff }: { groupId: string; meId: string; staff: boolean }) {
  const { data, error, reload, setData } = useLoad<ProjectGroupView>(`/project-groups/${groupId}`);
  useEvents((ev) => ev === 'project' && reload());
  const [task, setTask] = useState('');
  const [owner, setOwner] = useState(staff ? '' : meId);
  const [due, setDue] = useState('');
  const [msg, setMsg] = useState('');
  const a = useAction();
  if (!data) return <Loading page error={error} />;
  const act = (method: string, path: string, body?: unknown) => a.run(async () => setData(await api<ProjectGroupView>(method, path, body)));
  return (
    <div className="page wide-page">
      <a className="small" href={`#/class/${data.classId}/projects`}>
        ← All group projects
      </a>
      <h1>
        {data.project.title}: {data.name}
      </h1>
      <p className="muted">
        {data.members.map((m) => m.name).join(', ')}
        {data.project.dueAt ? ` · due ${fmtDate(data.project.dueAt)}` : ''}
      </p>
      {data.project.brief && <Md text={data.project.brief} />}
      <Err msg={a.error} />
      <div className="board">
        {COLS.map((c, i) => (
          <section key={c.id} className="board-col" aria-label={c.label}>
            <h3>
              {c.label} <span className="muted">{data.tasks.filter((t) => t.status === c.id).length}</span>
            </h3>
            {data.tasks
              .filter((t) => t.status === c.id)
              .map((t) => (
                <div key={t.id} className="board-card">
                  <strong>{t.title}</strong>
                  <div className="row between">
                    <select aria-label={`Who does ${t.title}`} className="auto-width small" value={t.ownerId ?? ''} onChange={(e) => void act('PUT', `/project-tasks/${t.id}`, { ownerId: e.target.value })}>
                      <option value="">Anyone</option>
                      {data.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    {t.dueOn && <span className={t.status !== 'done' && t.dueOn < ymd(new Date()) ? 'small bad-text' : 'muted small'}>{shortDay(t.dueOn)}</span>}
                  </div>
                  <div className="row tight board-move">
                    {i > 0 && (
                      <button className="small" aria-label={`Move ${t.title} to ${COLS[i - 1]!.label}`} onClick={() => void act('PUT', `/project-tasks/${t.id}`, { status: COLS[i - 1]!.id })}>
                        ← {COLS[i - 1]!.label}
                      </button>
                    )}
                    {i < 2 && (
                      <button className="small" aria-label={`Move ${t.title} to ${COLS[i + 1]!.label}`} onClick={() => void act('PUT', `/project-tasks/${t.id}`, { status: COLS[i + 1]!.id })}>
                        {COLS[i + 1]!.label} →
                      </button>
                    )}
                    <button className="link small" aria-label={`Remove ${t.title}`} onClick={() => sure('Remove this task from the project?', 'Remove task', () => act('DELETE', `/project-tasks/${t.id}`))}>
                      Remove
                    </button>
                  </div>
                </div>
              ))}
          </section>
        ))}
      </div>
      <form
        className="card task-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act('POST', `/project-groups/${groupId}/tasks`, { title: task, ownerId: owner, dueOn: due }).then(() => setTask(''));
        }}
      >
        <input aria-label="New task" placeholder="Add a task" value={task} onChange={(e) => setTask(e.target.value)} />
        <select aria-label="Who does it" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">Anyone</option>
          {data.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <input aria-label="Task due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        <button className="primary" disabled={a.busy || !task.trim()}>
          Add
        </button>
      </form>
      <div className="even-grid">
        <section className="card">
          <h3>Group chat</h3>
          <p className="muted small">Your teacher can read this chat.</p>
          <div className="chat-log project-chat">
            {data.messages.length === 0 && <p className="muted">No messages yet.</p>}
            {data.messages.map((m) => (
              <div key={m.id} className={`msg ${m.authorId === meId ? 'student' : 'peer'}`}>
                <div className="muted small">
                  {m.author} · {ago(m.at)}
                </div>
                {m.body}
              </div>
            ))}
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void act('POST', `/project-groups/${groupId}/messages`, { body: msg }).then(() => setMsg(''));
            }}
          >
            <input aria-label="Message" value={msg} onChange={(e) => setMsg(e.target.value)} />
            <button className="primary" disabled={a.busy || !msg.trim()}>
              Send
            </button>
          </form>
        </section>
        <section className="card">
          <h3>Shared files</h3>
          <ul className="tight-list">
            {data.files.map((f) => (
              <li key={f.id}>
                <a href={f.url} target="_blank" rel="noreferrer" download={f.url.startsWith('data:') ? f.name : undefined}>
                  {f.name}
                </a>{' '}
                <span className="muted small">
                  {f.addedBy}, {ago(f.at)}
                </span>{' '}
                <button className="link small" aria-label={`Remove ${f.name}`} onClick={() => sure('Remove this file from the project?', 'Remove file', () => act('DELETE', `/project-files/${f.id}`))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <AddFile maxMb={10} busy={a.busy} anyLink onFile={(name, url) => void act('POST', `/project-groups/${groupId}/files`, { name, url })} onLink={(url, name) => void act('POST', `/project-groups/${groupId}/files`, { name: name || url.replace(/^https?:\/\//, '').slice(0, 60), url })} onError={a.setError} />
        </section>
      </div>
      <section className="card">
        <h3>Who did what</h3>
        <p className="muted small">Kept automatically. Nobody can edit it, and your teacher sees the same record.</p>
        <table className="table stack">
          <thead>
            <tr>
              <th>Student</th>
              <th>Tasks finished</th>
              <th>Files added</th>
              <th>Messages</th>
              <th>Last active</th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.id}>
                <td>
                  <strong>{m.name}</strong>
                </td>
                <td data-label="Tasks finished">{m.done}</td>
                <td data-label="Files added">{m.files}</td>
                <td data-label="Messages">{m.messages}</td>
                <td data-label="Last active">{m.lastAt ? ago(m.lastAt) : <Badge tone="warn">Not yet</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary>Everything, newest first</summary>
          <ul className="tight-list">
            {data.log.map((l, i) => (
              <li key={i}>
                {l.who} {l.text} <span className="muted small">{ago(l.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}

// ---------- office hours ----------
export function OfficeHoursPage({ staff }: { staff: boolean }) {
  const { data, error, reload } = useLoad<OfficeSlot[]>('/office-hours');
  useEvents((ev) => ev === 'notification' && reload());
  const [pick, setPick] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const a = useAction();
  const mine = (data ?? []).filter((s) => (staff ? !s.open : s.mine));
  const open = (data ?? []).filter((s) => s.open);
  const cancel = (s: OfficeSlot) => void a.run(async () => (await api('POST', `/office-hours/${s.id}/cancel`), reload()));
  const groups = new Map<string, OfficeSlot[]>();
  for (const s of open) {
    const key = staff ? longDay(s.startsAt) : `${s.teacherName}, ${longDay(s.startsAt)}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const picked = open.find((s) => s.id === pick);
  return (
    <div className="page narrow-page">
      <h1>Office hours</h1>
      <p className="muted">{staff ? 'Open short times for students to come and see you.' : 'Book a few minutes with one of your teachers.'}</p>
      <Err msg={error ?? a.error} />
      {staff && <OpenTimes onDone={reload} />}
      {mine.length > 0 && (
        <section className="card">
          <h3>{staff ? 'Booked' : 'Your times'}</h3>
          <ul className="office-list">
            {mine.map((s) => (
              <li key={s.id}>
                <div className="grow">
                  <strong>
                    {longDay(s.startsAt)}, {clock(s.startsAt)}
                  </strong>
                  <div className="muted small">
                    {staff ? s.studentName : s.teacherName}
                    {s.place && ` · ${s.place}`} · {s.topic}
                  </div>
                </div>
                <button className="link" onClick={() => cancel(s)}>
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card">
        <h3>Open times</h3>
        {data && open.length === 0 && <Empty>{staff ? 'No open times. Add some above.' : 'None of your teachers have open times right now.'}</Empty>}
        {[...groups].map(([label, list]) => (
          <div key={label} className="office-day">
            <div className="field-label">
              {label}
              {list[0]!.place && <span className="muted"> · {list[0]!.place}</span>}
            </div>
            <div className="pill-row">
              {list.map((s) =>
                staff ? (
                  <button key={s.id} className="small" title="Close this time" aria-label={`Close ${clock(s.startsAt)}`} onClick={() => cancel(s)}>
                    {clock(s.startsAt)} ✕
                  </button>
                ) : (
                  <button key={s.id} className={pick === s.id ? 'primary' : ''} onClick={() => setPick(s.id)}>
                    {clock(s.startsAt)}
                  </button>
                ),
              )}
            </div>
          </div>
        ))}
        {picked && !staff && (
          <form
            className="card inset"
            onSubmit={(e) => {
              e.preventDefault();
              void a.run(async () => {
                await api('POST', `/office-hours/${picked.id}/book`, { topic });
                setPick(null);
                setTopic('');
                reload();
              });
            }}
          >
            <label className="field">
              <span className="field-label">
                What do you want help with? ({picked.minutes} minutes with {picked.teacherName})
              </span>
              <input value={topic} autoFocus onChange={(e) => setTopic(e.target.value)} />
            </label>
            <button className="primary" disabled={a.busy || !topic.trim()}>
              Book {clock(picked.startsAt)}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}

function OpenTimes({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ date: inDays(1), from: '15:00', to: '16:00', minutes: 10, weeks: 1, place: '' });
  const a = useAction();
  return (
    <section className="card">
      <h3>Open some times</h3>
      <div className="form-grid">
        <label>
          Day
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </label>
        <label>
          From
          <input type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label>
          To
          <input type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </label>
        <label>
          Each visit
          <select value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })}>
            {[5, 10, 15, 20, 30].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </label>
        <label>
          Repeat
          <select value={f.weeks} onChange={(e) => setF({ ...f, weeks: Number(e.target.value) })}>
            <option value={1}>Just this day</option>
            <option value={4}>Weekly for 4 weeks</option>
            <option value={10}>Weekly for 10 weeks</option>
          </select>
        </label>
        <label>
          Where
          <input placeholder="Room 204" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
        </label>
      </div>
      <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('POST', '/office-hours', f), onDone()))}>
        Open times
      </button>
      <Err msg={a.error} />
    </section>
  );
}

// ---------- clubs and teams ----------
export function ClubsPage({ staff }: { staff: boolean }) {
  const { data, error } = useLoad<ClubView[]>('/clubs');
  const [kind, setKind] = useState('all');
  const list = (data ?? []).filter((k) => (kind === 'all' ? true : kind === 'mine' ? k.mine || (staff && k.canEdit) : k.kind === kind));
  return (
    <div className="page">
      <h1>Clubs and teams</h1>
      <Err msg={error} />
      <Tabs active={kind} onChange={setKind} tabs={[{ id: 'all', label: 'All' }, { id: 'club', label: 'Clubs' }, { id: 'team', label: 'Teams' }, { id: 'mine', label: staff ? 'I run' : 'I’m in' }]} />
      {data && list.length === 0 && <Empty>Nothing here yet.</Empty>}
      <div className="grid cards">
        {list.map((k) => (
          <a key={k.id} className="card club-card" href={`#/clubs/${k.id}`}>
            <div className="row between">
              <strong>{k.name}</strong>
              {k.mine === 'in' ? <Badge tone="good">Joined</Badge> : k.mine === 'asked' ? <Badge tone="warn">Asked</Badge> : <Badge>{k.kind === 'team' ? 'Team' : 'Club'}</Badge>}
            </div>
            <span className="small">{k.about}</span>
            <span className="muted small">
              {k.leadName} · {k.members} member{k.members === 1 ? '' : 's'}
            </span>
            {k.next && (
              <span className="small">
                Next: {k.next.title}, {fmtDate(k.next.startsAt)}
              </span>
            )}
          </a>
        ))}
      </div>
      {staff && <NewClub />}
    </div>
  );
}

function NewClub() {
  const [f, setF] = useState({ kind: 'club', name: '', about: '', askFirst: false });
  const a = useAction();
  return (
    <section className="card">
      <h3>Start a club or team</h3>
      <div className="form-grid">
        <label>
          Type
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, askFirst: e.target.value === 'team' })}>
            <option value="club">Club</option>
            <option value="team">Team</option>
          </select>
        </label>
        <label>
          Name
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </label>
        <label>
          What it’s about
          <input value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.askFirst} onChange={(e) => setF({ ...f, askFirst: e.target.checked })} /> I approve each student who asks to join
      </label>
      <button className="primary block-btn" disabled={a.busy || !f.name.trim()} onClick={() => void a.run(async () => go(`clubs/${(await api<{ id: string }>('POST', '/clubs', f)).id}`))}>
        Create
      </button>
      <Err msg={a.error} />
    </section>
  );
}

export function ClubPage({ id, staff }: { id: string; staff: boolean }) {
  const { data: k, error, setData } = useLoad<ClubDetail>(`/clubs/${id}`);
  const [post, setPost] = useState('');
  const [f, setF] = useState({ title: '', date: inDays(2), time: '15:30', place: '', weeks: 1 });
  const a = useAction();
  if (!k) return <Loading page error={error} />;
  const act = (method: string, path: string, body?: unknown) => a.run(async () => setData(await api<ClubDetail>(method, `/clubs/${id}${path}`, body)));
  const asked = k.roster.filter((m) => m.status === 'asked');
  return (
    <div className="page narrow-page">
      <a className="small" href="#/clubs">
        ← Clubs and teams
      </a>
      <div className="row between wrap">
        <div>
          <h1>{k.name}</h1>
          <p className="muted">
            Run by {k.leadName} · {k.members} member{k.members === 1 ? '' : 's'}
          </p>
        </div>
        {!staff &&
          (k.mine ? (
            <button disabled={a.busy} onClick={() => void act('POST', '/leave')}>
              {k.mine === 'in' ? 'Leave' : 'Cancel my request'}
            </button>
          ) : (
            <button className="primary" disabled={a.busy} onClick={() => void act('POST', '/join')}>
              {k.askFirst ? 'Ask to join' : 'Join'}
            </button>
          ))}
      </div>
      {k.about && <p>{k.about}</p>}
      {k.mine === 'asked' && <p className="notice">{k.leadName} has your request.</p>}
      <Err msg={a.error} />
      {k.canEdit && asked.length > 0 && (
        <section className="card">
          <h3>Asking to join</h3>
          <ul className="office-list">
            {asked.map((m) => (
              <li key={m.id}>
                <span className="grow">{m.name}</span>
                <button className="primary small" onClick={() => void act('PUT', `/members/${m.id}`, { accept: true })}>
                  Accept
                </button>
                <button className="small" onClick={() => void act('PUT', `/members/${m.id}`, { accept: false })}>
                  Not now
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="card">
        <h3>{k.kind === 'team' ? 'Practices and games' : 'Meetings'}</h3>
        {k.events.length === 0 && <p className="muted">Nothing planned yet.</p>}
        <ul className="office-list">
          {k.events.slice(0, 8).map((e) => (
            <li key={e.id}>
              <div className="grow">
                <strong>{e.title}</strong>
                <div className="muted small">
                  {fmtDate(e.startsAt)}
                  {e.place && ` · ${e.place}`}
                </div>
              </div>
              {k.canEdit && (
                <button className="link" aria-label={`Cancel ${e.title}`} onClick={() => sure('Cancel this meeting? Members are told.', 'Cancel meeting', () => act('DELETE', `/events/${e.id}`))}>
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
        {k.events.length > 8 && <p className="muted small">And {k.events.length - 8} more on the calendar.</p>}
        {k.canEdit && (
          <>
            <div className="form-grid">
              <label>
                What
                <input placeholder={k.kind === 'team' ? 'Practice' : 'Weekly meeting'} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
              </label>
              <label>
                Day
                <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
              </label>
              <label>
                Time
                <input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
              </label>
              <label>
                Where
                <input value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
              </label>
              <label>
                Repeat
                <select value={f.weeks} onChange={(e) => setF({ ...f, weeks: Number(e.target.value) })}>
                  <option value={1}>Once</option>
                  <option value={6}>Weekly for 6 weeks</option>
                  <option value={12}>Weekly for 12 weeks</option>
                </select>
              </label>
            </div>
            <button disabled={a.busy || !f.title.trim()} onClick={() => void act('POST', '/events', f).then(() => setF({ ...f, title: '' }))}>
              Add to the calendar
            </button>
          </>
        )}
      </section>
      {(k.canEdit || k.mine === 'in') && (
        <section className="card">
          <h3>News</h3>
          {k.canEdit && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                void act('POST', '/posts', { body: post }).then(() => setPost(''));
              }}
            >
              <input aria-label="News for members" placeholder="Tell the members something" value={post} onChange={(e) => setPost(e.target.value)} />
              <button className="primary" disabled={a.busy || !post.trim()}>
                Post
              </button>
            </form>
          )}
          {k.posts.length === 0 && <p className="muted">No news yet.</p>}
          {k.posts.map((p) => (
            <div key={p.id} className="club-post">
              <div className="muted small">
                {p.author} · {ago(p.at)}
              </div>
              {p.body}
            </div>
          ))}
        </section>
      )}
      {k.roster.some((m) => m.status === 'in') && (
        <section className="card">
          <h3>Members</h3>
          <p>{k.roster.filter((m) => m.status === 'in').map((m) => m.name).join(', ')}</p>
        </section>
      )}
    </div>
  );
}
