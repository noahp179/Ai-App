// Round 16: reminders, big projects in small steps, lesson feedback, volunteer hours and the AI literacy course.
import { useState } from 'react';
import { LITERACY } from '../../literacy';
import type { FeedbackRequest, ReminderGroup, ReminderHow, ReminderPrefs, VolunteerEntry, WorkStep } from '../../shared';
import { api, fmtDate, useLoad, noStop } from '../api';
import { Badge, copyText, Err, Loading, Md, Tabs, useAction, sure } from '../ui';

const pad = (n: number) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

// ---------- reminders ----------
const GROUPS: { id: ReminderGroup; label: string; hint: string }[] = [
  { id: 'work', label: 'Assignments and due dates', hint: 'New work, due soon, late, today’s step, group projects' },
  { id: 'marks', label: 'Marks and badges', hint: 'When work is graded or a report card is ready' },
  { id: 'class', label: 'Class news', hint: 'Posts, announcements, events, office hours' },
  { id: 'messages', label: 'Messages', hint: 'From your teachers' },
  { id: 'study', label: 'Studying', hint: 'Study plan, flashcards, study groups, challenges' },
  { id: 'clubs', label: 'Clubs and teams', hint: 'Meetings, practices and club news' },
];
const leadText = (h: number) => (h >= 24 ? `${h / 24} day${h === 24 ? '' : 's'} before` : `${h} hour${h === 1 ? '' : 's'} before`);

const PARENT_GROUPS: typeof GROUPS = [
  { id: 'messages', label: 'Messages', hint: 'From teachers and the office' },
  { id: 'class', label: 'School news', hint: 'Announcements, forms, events, lunch balance' },
  { id: 'marks', label: 'Report cards and weekly summary', hint: 'When one is ready' },
  { id: 'work', label: 'Alerts I set', hint: 'The ones on your Alerts page' },
];

export function RemindersCard({ parent }: { parent?: boolean }) {
  const { data, error, reload } = useLoad<{ prefs: ReminderPrefs; leads: number[] }>('/me/reminders');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const p = data.prefs;
  const save = (next: Partial<ReminderPrefs>) =>
    void a.run(async () => {
      await api('PUT', '/me/reminders', { ...p, ...next });
      reload();
    });
  return (
    <section className="card reminders">
      <h3>Choose your reminders</h3>
      {!parent && <div className="field-label">Remind me about due dates</div>}
      {!parent && (
        <div className="pill-row">
          {data.leads.map((l) => (
            <label key={l} className={p.leads.includes(l) ? 'pill on' : 'pill'}>
              <input type="checkbox" checked={p.leads.includes(l)} onChange={() => save({ leads: p.leads.includes(l) ? p.leads.filter((x) => x !== l) : [...p.leads, l] })} />
              {leadText(l)}
            </label>
          ))}
        </div>
      )}
      <div className="reminder-rows">
        {(parent ? PARENT_GROUPS : GROUPS).map((g) => (
          <label key={g.id}>
            <span>
              <strong>{g.label}</strong>
              <span className="muted small">{g.hint}</span>
            </span>
            <select className="auto-width" value={p.how[g.id]} onChange={(e) => save({ how: { ...p.how, [g.id]: e.target.value as ReminderHow } })}>
              <option value="popup">Pop up</option>
              <option value="list">Only in my list</option>
              <option value="off">Off</option>
            </select>
          </label>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={p.quiet.on} onChange={(e) => save({ quiet: { ...p.quiet, on: e.target.checked } })} /> Quiet hours: nothing pops up, it waits in your list
      </label>
      {p.quiet.on && (
        <div className="row tight wrap quiet-row">
          From <input aria-label="Quiet from" type="time" className="auto-width" value={p.quiet.from} onChange={(e) => e.target.value && save({ quiet: { ...p.quiet, from: e.target.value } })} />
          to <input aria-label="Quiet until" type="time" className="auto-width" value={p.quiet.to} onChange={(e) => e.target.value && save({ quiet: { ...p.quiet, to: e.target.value } })} />
          <label className="check">
            <input type="checkbox" checked={p.quiet.weekends} onChange={(e) => save({ quiet: { ...p.quiet, weekends: e.target.checked } })} /> All weekend too
          </label>
        </div>
      )}
      <p className="muted small">{parent ? 'Each message comes once, and reading it anywhere marks it read everywhere. Absences, bus changes and emergencies always come through.' : 'Safety messages always come through.'}</p>
      <Err msg={a.error} />
    </section>
  );
}

// ---------- break it down ----------
export function StepsCard({ assignmentId, dueAt }: { assignmentId: string; dueAt: string | null }) {
  const { data, setData } = useLoad<WorkStep[]>(`/assignments/${assignmentId}/steps`);
  const [draft, setDraft] = useState<{ title: string; dueOn: string; done?: boolean }[] | null>(null);
  const a = useAction();
  if (!data) return null;
  const save = (steps: { title: string; dueOn: string; done?: boolean }[]) =>
    a.run(async () => {
      setData(await api<WorkStep[]>('PUT', `/assignments/${assignmentId}/steps`, { steps }));
      setDraft(null);
    });
  if (draft)
    return (
      <section className="card">
        <h3>Break it down</h3>
        <p className="muted small">Change anything you like. Each step goes on your calendar.</p>
        {draft.map((s, i) => (
          <div key={i} className="step-edit">
            <input aria-label={`Step ${i + 1}`} value={s.title} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
            <input aria-label={`Day for step ${i + 1}`} type="date" value={s.dueOn} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, dueOn: e.target.value } : x)))} />
            <button className="link" aria-label={`Remove step ${i + 1}`} onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        <div className="row wrap">
          <button className="primary" disabled={a.busy} onClick={() => void save(draft.filter((s) => s.title.trim()))}>
            Save my plan
          </button>
          <button onClick={() => setDraft([...draft, { title: '', dueOn: draft.at(-1)?.dueOn ?? today() }])}>Add a step</button>
          <button className="link" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>
        <Err msg={a.error} />
      </section>
    );
  if (!data.length)
    return (
      <section className="card row between wrap">
        <div>
          <strong>Big project?</strong>
          <div className="muted small">Split it into small steps, each with its own day{dueAt ? `, before ${noStop(fmtDate(dueAt))}` : ''}.</div>
          <Err msg={a.error} />
        </div>
        <button disabled={a.busy} onClick={() => void a.run(async () => setDraft(await api('POST', `/assignments/${assignmentId}/steps/suggest`)))}>
          {a.busy ? 'Planning…' : 'Break it down'}
        </button>
      </section>
    );
  const done = data.filter((s) => s.done).length;
  return (
    <section className="card">
      <div className="row between">
        <h3>
          Your steps: {done} of {data.length} done
        </h3>
        <button className="link" onClick={() => setDraft(data)}>
          Edit
        </button>
      </div>
      <ul className="steps">
        {data.map((s) => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <label className="check">
              <input type="checkbox" checked={s.done} disabled={a.busy} onChange={() => void save(data.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))} /> {s.title}
            </label>
            <span className={!s.done && s.dueOn < today() ? 'small bad-text' : 'muted small'}>{s.dueOn === today() ? 'Today' : day(s.dueOn)}</span>
          </li>
        ))}
      </ul>
      <Err msg={a.error} />
    </section>
  );
}

// ---------- lesson feedback ----------
const FACES = ['Lost me', 'A bit shaky', 'Mostly got it', 'Got it'];

export function FeedbackAsk({ classId }: { classId: string }) {
  const { data, reload } = useLoad<FeedbackRequest[]>(`/classes/${classId}/feedback`);
  const [rating, setRating] = useState(0);
  const [helped, setHelped] = useState('');
  const [unclear, setUnclear] = useState('');
  const [thanks, setThanks] = useState(false);
  const a = useAction();
  const r = data?.find((x) => !x.closed && !x.mine);
  if (!r) return thanks ? <p className="notice">Thank you. Your teacher sees the answers together, never who wrote them.</p> : null;
  return (
    <section className="card">
      <h3>How did it go? {r.title}</h3>
      <p className="muted small">Your name is not saved with your answer.</p>
      <div className="seg" role="group" aria-label="How it went">
        {FACES.map((f, i) => (
          <button key={f} className={rating === i + 1 ? 'active' : ''} aria-pressed={rating === i + 1} onClick={() => setRating(i + 1)}>
            {f}
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          <label className="field">
            <span className="field-label">What helped? (optional)</span>
            <input value={helped} maxLength={500} onChange={(e) => setHelped(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">What is still unclear? (optional)</span>
            <input value={unclear} maxLength={500} onChange={(e) => setUnclear(e.target.value)} />
          </label>
          <button
            className="primary"
            disabled={a.busy}
            onClick={() =>
              void a.run(async () => {
                await api('POST', `/feedback/${r.id}/answer`, { rating, helped, unclear });
                setRating(0);
                setHelped('');
                setUnclear('');
                setThanks(true);
                reload();
              })
            }
          >
            Send
          </button>
        </>
      )}
      <Err msg={a.error} />
    </section>
  );
}

export function FeedbackCard({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<FeedbackRequest[]>(`/classes/${classId}/feedback`);
  const [title, setTitle] = useState('');
  const a = useAction();
  return (
    <section className="card">
      <h3>Ask how it went</h3>
      <p className="muted small">A one-minute check after a lesson or unit. Answers are anonymous, and show once three students have answered.</p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await api('POST', `/classes/${classId}/feedback`, { title });
            setTitle('');
            reload();
          });
        }}
      >
        <input aria-label="Lesson or unit" placeholder="Lesson or unit, e.g. Osmosis lab" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="primary" disabled={a.busy || !title.trim()}>
          Ask the class
        </button>
      </form>
      <Err msg={a.error ?? error} />
      {(data ?? []).map((r) => (
        <div key={r.id} className="feedback-row">
          <div className="row between">
            <strong>{r.title}</strong>
            <span className="muted small">
              {r.answered} answered{r.closed ? ' · closed' : ''}{' '}
              {!r.closed && (
                <button className="link" onClick={() => sure('Stop collecting answers? Students can’t answer after that.', 'Stop collecting', () => a.run(async () => (await api('PUT', `/feedback/${r.id}`, { closed: true }), reload())))}>
                  Close
                </button>
              )}
            </span>
          </div>
          {r.results ? (
            <>
              {FACES.map((f, i) => (
                <div key={f} className="fb-bar">
                  <span>{f}</span>
                  <span className="meter">
                    <span style={{ width: `${(r.results!.counts[i]! / r.answered) * 100}%` }} />
                  </span>
                  <span>{r.results!.counts[i]}</span>
                </div>
              ))}
              <div className="even-grid">
                {(
                  [
                    ['What helped', r.results.helped],
                    ['Still unclear', r.results.unclear],
                  ] as const
                ).map(
                  ([h, list]) =>
                    list.length > 0 && (
                      <div key={h}>
                        <div className="field-label">{h}</div>
                        <ul className="tight-list">
                          {list.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </div>
                    ),
                )}
              </div>
            </>
          ) : (
            <p className="muted small">Results show after three answers, so nobody can be picked out.</p>
          )}
        </div>
      ))}
    </section>
  );
}

// ---------- volunteer hours ----------
const STATUS: Record<VolunteerEntry['status'], { label: string; tone: 'good' | 'warn' | 'bad' }> = { confirmed: { label: 'Confirmed', tone: 'good' }, waiting: { label: 'Waiting', tone: 'warn' }, declined: { label: 'Not confirmed', tone: 'bad' } };

export function VolunteerPage({ name }: { name: string }) {
  const { data, error, reload } = useLoad<{ goal: number; confirmed: number; waiting: number; entries: VolunteerEntry[] }>('/me/volunteer');
  const blank = { place: '', activity: '', doneOn: today(), hours: '', supervisor: '', email: '' };
  const [f, setF] = useState(blank);
  const [copied, setCopied] = useState('');
  const a = useAction();
  const link = (v: VolunteerEntry) => `${location.origin}${location.pathname}#/confirm-hours/${v.token}`;
  const mail = (v: VolunteerEntry) =>
    `mailto:${encodeURIComponent(v.email)}?subject=${encodeURIComponent(`Please confirm ${v.hours} volunteer hours for ${name}`)}&body=${encodeURIComponent(`Hello ${v.supervisor},\n\nPlease confirm that I volunteered ${v.hours} hours at ${v.place} on ${day(v.doneOn)}. It takes a few seconds and you don't need an account:\n\n${link(v)}\n\nThank you,\n${name}`)}`;
  const field = (key: keyof typeof blank, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>
      {label}
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} required {...props} />
    </label>
  );
  return (
    <div className="page narrow-page">
      <h1>Volunteer hours</h1>
      <Err msg={error} />
      {data && (
        <section className="card">
          <div className="row between">
            <strong>
              {data.confirmed} of {data.goal} hours confirmed
            </strong>
            {data.waiting > 0 && <span className="muted small">{data.waiting} more waiting for a supervisor</span>}
          </div>
          <div className="meter good">
            <span style={{ width: `${Math.min(100, data.goal ? (data.confirmed / data.goal) * 100 : 100)}%` }} />
          </div>
        </section>
      )}
      <form
        className="card volunteer-form"
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await api('POST', '/me/volunteer', { ...f, hours: Number(f.hours) });
            setF(blank);
            reload();
          });
        }}
      >
        <h3>Log hours</h3>
        <div className="form-grid">
          {field('place', 'Where', { placeholder: 'Eastside Food Bank' })}
          {field('doneOn', 'Day', { type: 'date', max: today() })}
          {field('hours', 'Hours', { type: 'number', min: 0.25, max: 24, step: 0.25 })}
        </div>
        {field('activity', 'What you did', { placeholder: 'Sorted donations and packed hampers' })}
        <div className="form-grid">
          {field('supervisor', 'Supervisor’s name')}
          {field('email', 'Supervisor’s email', { type: 'email' })}
        </div>
        <button className="primary" disabled={a.busy}>
          Add hours
        </button>
        <Err msg={a.error} />
      </form>
      {data?.entries.map((v) => (
        <div key={v.id} className="card">
          <div className="row between">
            <strong>
              {v.hours} hours at {v.place}
            </strong>
            <Badge tone={STATUS[v.status].tone}>{STATUS[v.status].label}</Badge>
          </div>
          <div className="muted small">
            {day(v.doneOn)} · {v.activity}
          </div>
          {v.status !== 'waiting' && (
            <div className="small">
              {v.status === 'confirmed' ? 'Confirmed' : 'Answered'} by {v.answeredBy}
              {v.note && `: “${v.note}”`}
            </div>
          )}
          {v.status === 'waiting' && (
            <div className="row wrap volunteer-send">
              <a className="button primary" href={mail(v)}>
                Email {v.supervisor}
              </a>
              <button onClick={() => void copyText(link(v)).then((ok) => ok && setCopied(v.id))}>{copied === v.id ? 'Copied' : 'Copy the link'}</button>
              <button className="link" onClick={() => sure('Remove these hours? You would have to log them again.', 'Remove hours', () => a.run(async () => (await api('DELETE', `/me/volunteer/${v.id}`), reload())))}>
                Remove
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** What the supervisor sees. No account, so it stands on its own. */
export function ConfirmHoursPage({ token }: { token: string }) {
  const { data, error } = useLoad<{ student: string; place: string; activity: string; doneOn: string; hours: number; supervisor: string; status: string }>(`/confirm-hours/${token}`);
  const [name, setName] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const a = useAction();
  const send = (confirm: boolean) => void a.run(async () => setDone((await api<{ status: string }>('POST', `/confirm-hours/${token}`, { confirm, name: name ?? data!.supervisor, note })).status));
  const status = done ?? data?.status;
  return (
    <div className="page narrow-page confirm-hours">
      <div className="brand">
        <span className="logo">T</span> TeachAID
      </div>
      <Err msg={error} />
      {data && (
        <div className="card">
          <h1>
            Did {data.student} volunteer {data.hours} hours?
          </h1>
          <dl className="facts">
            <dt>Where</dt>
            <dd>{data.place}</dd>
            <dt>When</dt>
            <dd>{day(data.doneOn)}</dd>
            <dt>Doing</dt>
            <dd>{data.activity}</dd>
          </dl>
          {status === 'waiting' ? (
            <>
              <label className="field">
                <span className="field-label">Your name</span>
                <input value={name ?? data.supervisor} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field">
                <span className="field-label">A note for the student and school (optional)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <div className="row">
                <button className="primary" disabled={a.busy} onClick={() => send(true)}>
                  Yes, confirm
                </button>
                <button disabled={a.busy} onClick={() => send(false)}>
                  No, this isn’t right
                </button>
              </div>
              <Err msg={a.error} />
            </>
          ) : (
            <p className="notice">{status === 'confirmed' ? 'Confirmed. Thank you, you can close this page.' : 'Marked as not right. The student and the school can see that. You can close this page.'}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function SchoolVolunteerTab({ isAdmin }: { isAdmin: boolean }) {
  const { data, error, reload } = useLoad<{ goal: number; students: { id: string; name: string; confirmed: number; waiting: number; entries: VolunteerEntry[] }[] }>('/school/volunteer');
  const [open, setOpen] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const met = data.students.filter((s) => s.confirmed >= data.goal).length;
  return (
    <section className="card">
      <div className="row between wrap">
        <h3>
          Volunteer hours: {met} of {data.students.length} students have reached {data.goal}
        </h3>
        {isAdmin && (
          <label className="row tight">
            Goal
            <input type="number" className="auto-width" min={0} max={500} defaultValue={data.goal} onBlur={(e) => void a.run(async () => (await api('PUT', '/school/volunteer', { goal: Number(e.target.value) }), reload()))} />
          </label>
        )}
      </div>
      <p className="muted small">Supervisors confirm through a link the student sends them, with no sign-in. Their email is shown so you can check any entry you are unsure about.</p>
      <Err msg={a.error} />
      <table className="table">
        <thead>
          <tr>
            <th>Student</th>
            <th>Confirmed</th>
            <th>Waiting</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.students.map((s) => [
            <tr key={s.id}>
              <td>{s.name}</td>
              <td>
                {s.confirmed} {s.confirmed >= data.goal && <Badge tone="good">Done</Badge>}
              </td>
              <td>{s.waiting || '–'}</td>
              <td>
                {s.entries.length > 0 && (
                  <button className="link" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? '' : s.id)}>
                    {open === s.id ? 'Hide' : 'See entries'}
                  </button>
                )}
              </td>
            </tr>,
            open === s.id && (
              <tr key={`${s.id}-x`}>
                <td colSpan={4}>
                  <ul className="tight-list">
                    {s.entries.map((v) => (
                      <li key={v.id}>
                        {day(v.doneOn)}: {v.hours} h, {v.place}. {v.supervisor}, {v.email}. {STATUS[v.status].label}
                        {v.answeredBy && ` by ${v.answeredBy}`}
                      </li>
                    ))}
                  </ul>
                </td>
              </tr>
            ),
          ])}
        </tbody>
      </table>
    </section>
  );
}

// ---------- AI literacy ----------
export function AiCoursePage() {
  const { data, error, reload } = useLoad<{ passed: string[]; certifiedOn: string | null; inPortfolio: boolean; name: string }>('/me/literacy');
  const [active, setActive] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<{ right: boolean[]; passed: boolean } | null>(null);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const id = active ?? LITERACY.find((l) => !data.passed.includes(l.id))?.id ?? LITERACY[0]!.id;
  const i = LITERACY.findIndex((l) => l.id === id);
  const l = LITERACY[i]!;
  const next = LITERACY[i + 1];
  const open = (x: string) => {
    setActive(x);
    setAnswers({});
    setResult(null);
    window.scrollTo(0, 0);
  };
  return (
    <div className="page narrow-page">
      <h1>Using AI well</h1>
      <p className="muted">Five short lessons. Finish them all for a certificate.</p>
      {data.certifiedOn && (
        <section className="card certificate">
          <div className="muted small">Certificate of completion</div>
          <h2>{data.name}</h2>
          <p>finished all five lessons on using AI well, {new Date(data.certifiedOn).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</p>
          {data.inPortfolio ? (
            <Badge tone="good">In your portfolio</Badge>
          ) : (
            <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('POST', '/me/literacy-certificate'), reload()))}>
              Add to my portfolio
            </button>
          )}
        </section>
      )}
      <Tabs active={id} onChange={open} tabs={LITERACY.map((x, n) => ({ id: x.id, label: `${data.passed.includes(x.id) ? '✓ ' : `${n + 1}. `}${x.title}` }))} />
      <section className="card">
        <h2>{l.title}</h2>
        <div className="muted small">About {l.minutes} minutes</div>
        <Md text={l.body} />
        <h3>Quick check</h3>
        {l.checks.map((q, n) => (
          <fieldset key={q.q} className="lit-check">
            <legend>{q.q}</legend>
            {q.choices.map((ch, x) => (
              <label key={ch} className="check">
                <input
                  type="radio"
                  name={`${l.id}-${n}`}
                  checked={answers[n] === x}
                  onChange={() => {
                    setAnswers({ ...answers, [n]: x });
                    setResult(null);
                  }}
                />{' '}
                {ch}
              </label>
            ))}
            {result && <p className={result.right[n] ? 'small ok' : 'small bad-text'}>{result.right[n] ? `Right. ${q.why}` : 'Not quite. Look back at the lesson and try again.'}</p>}
          </fieldset>
        ))}
        {result?.passed ? (
          next && (
            <button className="primary" onClick={() => open(next.id)}>
              Next: {next.title}
            </button>
          )
        ) : (
          <button
            className="primary"
            disabled={a.busy || Object.keys(answers).length < l.checks.length}
            onClick={() =>
              void a.run(async () => {
                setActive(l.id);
                setResult(await api('POST', `/me/literacy/${l.id}`, { answers: l.checks.map((_, n) => answers[n]) }));
                reload();
              })
            }
          >
            Check
          </button>
        )}
        <Err msg={a.error} />
      </section>
    </div>
  );
}
