// Round 17: what parents see and do (news, alerts, absences, events, lunch and buses), and the staff side of each.
import { ResetPassword } from './Account';
import { useEffect, useState } from 'react';
import type { AbsenceReport, BusStatus, ClassSummary, FamilyLink, GuardianAccess, LunchBus, NewsItem, ParentAlert, SchoolEvent } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Md, RowMore, Table, Tabs, sure, useAction } from '../ui';

type Kid = { id: string; name: string };
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => ymd(new Date(Date.now() + n * 864e5));
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const first = (name: string) => name.split(' ')[0]!;
const money = (cents: number) => `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
/** The next school day, not counting weekends. */
const nextSchoolDay = (from: string) => {
  const d = new Date(`${from}T12:00:00`);
  do d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  return ymd(d);
};

function KidPicker({ kids, value, onChange }: { kids: Kid[]; value: string; onChange: (id: string) => void }) {
  if (kids.length < 2) return null;
  return (
    <div className="seg" role="group" aria-label="Child">
      {kids.map((k) => (
        <button key={k.id} type="button" className={value === k.id ? 'active' : ''} aria-pressed={value === k.id} onClick={() => onChange(k.id)}>
          {first(k.name)}
        </button>
      ))}
    </div>
  );
}

// ---------- news ----------
export function NewsPage() {
  const { data, error, reload } = useLoad<{ ownOnly: boolean; children: Kid[]; items: NewsItem[] }>('/parent/news');
  useEvents((ev) => ev === 'notification' && reload());
  const [who, setWho] = useState('all');
  const a = useAction();
  if (!data) return <Loading page error={error} />;
  const items = data.items.filter((i) => who === 'all' || (who === 'school' ? !i.children.length : i.children.some((k) => k.id === who)));
  return (
    <div className="page narrow-page">
      <h1>News</h1>
      <p className="muted">Only what is for your children’s school, grades and classes. The same note is never shown twice.</p>
      <Tabs active={who} onChange={setWho} tabs={[{ id: 'all', label: 'All' }, ...data.children.map((k) => ({ id: k.id, label: `About ${first(k.name)}` })), ...(data.ownOnly ? [] : [{ id: 'school', label: 'Whole school' }])]} />
      <label className="check">
        <input type="checkbox" checked={data.ownOnly} onChange={(e) => (setWho('all'), void a.run(async () => (await api('PUT', '/parent/news', { ownOnly: e.target.checked }), reload())))} /> Skip whole-school notes, unless the school pins them
      </label>
      <Err msg={a.error} />
      {items.length === 0 && <Empty>No news right now.</Empty>}
      {items.map((i) => (
        <article key={i.id} className={i.read ? 'card news' : 'card news unread'}>
          <div className="row between">
            <strong>{i.title}</strong>
            <span className="row tight">
              {i.pinned && <Badge tone="warn">Pinned</Badge>}
              <Badge tone={i.children.length ? 'info' : 'plain'}>{i.children.length ? i.children.map((k) => first(k.name)).join(', ') : 'Whole school'}</Badge>
            </span>
          </div>
          <div className="muted small">
            {i.author} · {fmtDate(i.createdAt)}
          </div>
          {i.body && <Md text={i.body} />}
          {!i.read && (
            <button className="link small" onClick={() => void a.run(async () => (await api('POST', `/announcements/${i.id}/read`), reload()))}>
              Mark as read
            </button>
          )}
        </article>
      ))}
    </div>
  );
}

// ---------- alerts ----------
const ALERT = {
  average: { label: 'A class average drops below', unit: '%', start: 70 },
  mark: { label: 'Any mark is below', unit: '%', start: 60 },
  late: { label: 'Work is late by', unit: 'days', start: 2 },
} as const;
const alertText = (a: ParentAlert) => (a.kind === 'late' ? `Work is ${a.value} day${a.value === 1 ? '' : 's'} late` : a.kind === 'mark' ? `A mark is below ${a.value}%` : `A class average drops below ${a.value}%`);

export function AlertsPage() {
  const { data, error, setData } = useLoad<ParentAlert[]>('/parent/alerts');
  const kids = useLoad<Kid[]>('/parent/kids');
  const [kid, setKid] = useState('');
  const [kind, setKind] = useState<ParentAlert['kind']>('average');
  const [value, setValue] = useState(70);
  const [note, setNote] = useState('');
  const a = useAction();
  const who = kid || kids.data?.[0]?.id || '';
  return (
    <div className="page narrow-page">
      <h1>Alerts</h1>
      <p className="muted">Pick what you want to hear about. You are told once each time, not every day.</p>
      <section className="card">
        <h3>Tell me when</h3>
        <KidPicker kids={kids.data ?? []} value={who} onChange={setKid} />
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              const r = await api<{ alerts: ParentAlert[]; already: number }>('POST', '/parent/alerts', { studentId: who, kind, value });
              setData(r.alerts);
              setNote(r.already ? `Alert is on. ${r.already} already ${r.already === 1 ? 'fits' : 'fit'}, so check your notifications.` : 'Alert is on. Nothing fits it right now.');
            });
          }}
        >
          <select
            aria-label="What to watch"
            className="auto-width"
            value={kind}
            onChange={(e) => {
              const k = e.target.value as ParentAlert['kind'];
              setKind(k);
              setValue(ALERT[k].start);
            }}
          >
            {(Object.keys(ALERT) as ParentAlert['kind'][]).map((k) => (
              <option key={k} value={k}>
                {ALERT[k].label}
              </option>
            ))}
          </select>
          <input aria-label="Number" type="number" className="num-input" min={1} max={kind === 'late' ? 30 : 100} value={value} onChange={(e) => setValue(Number(e.target.value))} />
          <span>{ALERT[kind].unit}</span>
          <button className="primary" disabled={a.busy || !who}>
            Add alert
          </button>
        </form>
        {note && <p className="ok small">{note}</p>}
        <Err msg={a.error ?? error} />
      </section>
      <section className="card">
        <h3>Your alerts</h3>
        {data?.length === 0 && <p className="muted">None yet.</p>}
        <ul className="office-list">
          {(data ?? []).map((x) => (
            <li key={x.id}>
              <span className="grow">
                <strong>{first(x.studentName)}</strong>: {alertText(x)}
              </span>
              <button className="link" onClick={() => void a.run(async () => setData(await api('DELETE', `/parent/alerts/${x.id}`)))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------- absences ----------
const REASONS = [
  { id: 'sick', label: 'Sick' },
  { id: 'appointment', label: 'Appointment' },
  { id: 'family', label: 'Family reason' },
  { id: 'religious', label: 'Religious observance' },
  { id: 'other', label: 'Other' },
];

export function AbsencesPage() {
  const { data, error, reload } = useLoad<AbsenceReport[]>('/parent/absences');
  const kids = useLoad<Kid[]>('/parent/kids');
  const [kid, setKid] = useState('');
  const [f, setF] = useState({ fromOn: inDays(0), backOn: nextSchoolDay(inDays(0)), note: '' });
  const [sent, setSent] = useState('');
  const a = useAction();
  const who = kids.data?.find((k) => k.id === kid) ?? kids.data?.[0];
  const send = (reason: string) =>
    void a.run(async () => {
      const r = await api<AbsenceReport>('POST', '/parent/absences', { studentId: who!.id, reason, ...f });
      setSent(`Done. ${first(r.studentName)}’s teachers and the office can see it now.`);
      setF({ ...f, note: '' });
      reload();
    });
  return (
    <div className="page narrow-page">
      <h1>Report an absence</h1>
      <section className="card">
        <KidPicker kids={kids.data ?? []} value={who?.id ?? ''} onChange={setKid} />
        <div className="form-grid">
          <label>
            First day away
            <input type="date" value={f.fromOn} onChange={(e) => e.target.value && setF({ ...f, fromOn: e.target.value, backOn: nextSchoolDay(e.target.value) })} />
          </label>
          <label>
            Back on
            <input type="date" min={f.fromOn} value={f.backOn} onChange={(e) => setF({ ...f, backOn: e.target.value })} />
          </label>
          <label>
            Note for the office (optional)
            <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </label>
        </div>
        <div className="field-label">Tap the reason, then Send</div>
        <div className="pill-row">
          {REASONS.map((r) => (
            <button key={r.id} className="big-choice" disabled={a.busy || !who} onClick={() => sure(`Tell the school ${first(who!.name)} is away ${new Date(`${f.fromOn}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} (${r.label.toLowerCase()})?`, 'Send', () => send(r.id))}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="muted small">Teachers see the dates and the reason. Only the office sees your note.</p>
        {sent && <p className="notice">{sent}</p>}
        <Err msg={a.error ?? error} />
      </section>
      {(data?.length ?? 0) > 0 && (
        <section className="card">
          <h3>Reported</h3>
          <ul className="office-list">
            {data!.map((r) => (
              <li key={r.id}>
                <div className="grow">
                  <strong>
                    {first(r.studentName)}, {day(r.fromOn)}
                  </strong>
                  <div className="muted small">
                    {r.reason} · back {day(r.backOn)}
                    {r.note && ` · “${r.note}”`}
                  </div>
                </div>
                {r.mine && r.backOn > inDays(0) && (
                  <button
                    className="link"
                    onClick={() =>
                      void a.run(async () => {
                        await api('DELETE', `/parent/absences/${r.id}`);
                        setSent('');
                        reload();
                      })
                    }
                  >
                    Cancel
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ReportedAbsences({ date }: { date: string }) {
  const { data, reload } = useLoad<AbsenceReport[]>(`/school/absences?date=${date}`);
  useEvents((ev) => ev === 'notification' && reload());
  if (!data?.length) return null;
  return (
    <section className="card">
      <h3>Reported by families: {data.length}</h3>
      <ul className="tight-list">
        {data.map((r) => (
          <li key={r.id}>
            <strong>{r.studentName}</strong>: {r.reason}, back {day(r.backOn)}
            {r.note && <span className="muted"> · “{r.note}”</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------- events ----------
export function ParentEventsPage() {
  const { data, error, reload } = useLoad<SchoolEvent[]>('/parent/events');
  const a = useAction();
  const act = (path: string, body: unknown) => void a.run(async () => (await api('PUT', path, body), reload()));
  return (
    <div className="page narrow-page">
      <h1>Events</h1>
      <Err msg={error ?? a.error} />
      {data?.length === 0 && <Empty>No events coming up.</Empty>}
      {data?.map((e) => (
        <section key={e.id} className="card">
          <div className="row between">
            <h3>{e.title}</h3>
            {e.people !== null && (e.people > 0 ? <Badge tone="good">You’re going</Badge> : <Badge>Not going</Badge>)}
          </div>
          <div className="muted small">
            {fmtDate(e.startsAt)}
            {e.place && ` · ${e.place}`}
            {e.capacity !== null && ` · ${Math.max(0, e.capacity - e.coming)} places left`}
          </div>
          {e.body && <Md text={e.body} />}
          <div className="row wrap rsvp">
            <label className="row tight">
              How many of you are coming?
              <select className="auto-width" value={e.people ?? ''} onChange={(x) => act(`/parent/events/${e.id}`, { people: Number(x.target.value) })}>
                {e.people === null && <option value="">Choose</option>}
                <option value={0}>We can’t come</option>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {e.jobs.length > 0 && (
            <>
              <div className="field-label">Can you help?</div>
              <ul className="office-list">
                {e.jobs.map((j) => (
                  <li key={j.id}>
                    <span className="grow">
                      {j.title} <span className="muted small">{j.filled} of {j.needed} filled</span>
                    </span>
                    {j.mine ? (
                      <>
                        <Badge tone="good">You’re helping</Badge>
                        <button className="link" onClick={() => act(`/parent/events/${e.id}/jobs/${j.id}`, { help: false })}>
                          I can’t any more
                        </button>
                      </>
                    ) : j.filled >= j.needed ? (
                      <Badge>Full</Badge>
                    ) : (
                      <button disabled={a.busy} aria-label={`I’ll help: ${j.title}`} onClick={() => act(`/parent/events/${e.id}/jobs/${j.id}`, { help: true })}>
                        I’ll help
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ))}
    </div>
  );
}

export function StaffEventsPage({ isAdmin }: { isAdmin: boolean }) {
  const { data, error, reload } = useLoad<SchoolEvent[]>('/events-list');
  const classes = useLoad<ClassSummary[]>('/classes');
  const blank = { title: '', body: '', date: inDays(14), time: '18:00', place: '', capacity: '', who: 'all', jobs: [] as { title: string; needed: number }[] };
  const [f, setF] = useState(blank);
  const [open, setOpen] = useState(false);
  const a = useAction();
  const create = () =>
    void a.run(async () => {
      const [kind, id] = f.who.split(':');
      await api('POST', '/events-list', {
        title: f.title, body: f.body, place: f.place, capacity: f.capacity ? Number(f.capacity) : null,
        startsAt: new Date(`${f.date}T${f.time}:00`).toISOString(),
        classIds: kind === 'class' ? [id] : [], grades: kind === 'grade' ? [Number(id)] : [],
        jobs: f.jobs.filter((j) => j.title.trim()),
      });
      setF(blank);
      setOpen(false);
      reload();
    });
  return (
    <div className="page narrow-page">
      <div className="page-head">
        <div>
          <h1>Events and volunteers</h1>
          <p className="muted">Families answer in the app, and helpers pick a job.</p>
        </div>
        {!open && (
          <button className="primary" onClick={() => setOpen(true)}>
            New event
          </button>
        )}
      </div>
      <Err msg={error} />
      {open && (
        <section className="card">
          <h3>New event</h3>
          <label className="field">
            <span className="field-label">Title</span>
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">Details</span>
            <textarea rows={3} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
          </label>
          <div className="form-grid">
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
              Who to invite
              <select value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })}>
                <option value="all">Every family</option>
                {isAdmin && [9, 10, 11, 12].map((g) => <option key={g} value={`grade:${g}`}>Grade {g} families</option>)}
                {(classes.data ?? []).map((k) => (
                  <option key={k.id} value={`class:${k.id}`}>
                    {k.name} families
                  </option>
                ))}
              </select>
            </label>
            <label>
              Most people (optional)
              <input type="number" min={1} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
            </label>
          </div>
          <div className="field-label">Jobs for helpers</div>
          {f.jobs.map((j, i) => (
            <div key={i} className="row job-row">
              <input aria-label={`Job ${i + 1}`} placeholder="e.g. Set up tables, 5 to 6 PM" value={j.title} onChange={(e) => setF({ ...f, jobs: f.jobs.map((x, n) => (n === i ? { ...x, title: e.target.value } : x)) })} />
              <input aria-label={`People for job ${i + 1}`} type="number" className="num-input" min={1} value={j.needed} onChange={(e) => setF({ ...f, jobs: f.jobs.map((x, n) => (n === i ? { ...x, needed: Number(e.target.value) } : x)) })} />
              <button className="link" onClick={() => setF({ ...f, jobs: f.jobs.filter((_, n) => n !== i) })}>
                Remove
              </button>
            </div>
          ))}
          <button onClick={() => setF({ ...f, jobs: [...f.jobs, { title: '', needed: 2 }] })}>Add a job</button>
          <div className="row top-gap">
            <button className="primary" disabled={a.busy || !f.title.trim()} onClick={create}>
              Send invitations
            </button>
            <button className="link" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          <Err msg={a.error} />
        </section>
      )}
      {data?.length === 0 && !open && <Empty>No events coming up.</Empty>}
      {data?.map((e) => (
        <section key={e.id} className="card">
          <div className="row between">
            <h3>{e.title}</h3>
            <Badge tone="info">
              {e.coming} coming{e.capacity !== null ? ` of ${e.capacity}` : ''}
            </Badge>
          </div>
          <div className="muted small">
            {fmtDate(e.startsAt)}
            {e.place && ` · ${e.place}`} · {e.author}
          </div>
          {e.jobs.length > 0 && (
            <ul className="tight-list">
              {e.jobs.map((j) => (
                <li key={j.id}>
                  {j.title}: {j.filled} of {j.needed}
                  {j.names.length > 0 && <span className="muted"> ({j.names.join(', ')})</span>}
                </li>
              ))}
            </ul>
          )}
          {e.canEdit && (
            <>
              {e.replies.length > 0 && (
                <details>
                  <summary>Replies</summary>
                  <ul className="tight-list">
                    {e.replies.map((r) => (
                      <li key={r.name}>
                        {r.name}: {r.people || 'can’t come'}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <button className="link small" onClick={() => sure(`Cancel “${e.title}”? Everyone who said yes is told.`, 'Cancel event', () => a.run(async () => (await api('DELETE', `/events-list/${e.id}`), reload())))}>
                Cancel this event
              </button>
            </>
          )}
        </section>
      ))}
    </div>
  );
}

// ---------- lunch and buses ----------
const busLine = (b: BusStatus) => (b.status === 'late' ? `About ${b.minutes} minutes late` : b.status === 'cancelled' ? 'Cancelled today' : 'On time');
const BUS_TONE = { ontime: 'good', late: 'warn', cancelled: 'bad' } as const;

export function LunchBusPage({ topupId }: { topupId?: string }) {
  const { data, error, reload } = useLoad<LunchBus[]>('/parent/lunch-bus');
  useEvents((ev) => ev === 'notification' && reload());
  const top = useLoad<{ paid: boolean; cents: number; provider: string; studentName: string }>(topupId ? `/parent/lunch-bus/topups/${topupId}` : null);
  const a = useAction();
  const paidNow = top.data?.paid;
  useEffect(() => {
    if (paidNow) reload();
  }, [paidNow, reload]);
  const topUp = (sid: string, dollars: number) =>
    void a.run(async () => {
      const r = await api<{ id: string; url: string }>('POST', `/parent/lunch-bus/${sid}/topup`, { dollars, origin: location.origin });
      if (r.url) location.href = r.url;
      else go(`lunch-bus/${r.id}`);
    });
  return (
    <div className="page narrow-page">
      <h1>Lunch and bus</h1>
      <Err msg={error ?? a.error ?? top.error} />
      {top.data && (
        <section className="card">
          {top.data.paid ? (
            <p className="ok">
              {money(top.data.cents)} was added to {first(top.data.studentName)}’s lunch balance.
            </p>
          ) : top.data.provider === 'demo' ? (
            <>
              <h3>
                Add {money(top.data.cents)} for {first(top.data.studentName)}
              </h3>
              <p className="muted small">This school is on demo payments, so no card is charged.</p>
              <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('POST', `/parent/lunch-bus/topups/${topupId}/demo-confirm`), top.reload()))}>
                Pay {money(top.data.cents)}
              </button>
            </>
          ) : (
            <p>
              The payment hasn’t gone through yet.{' '}
              <button className="link" onClick={top.reload}>
                Check again
              </button>
            </p>
          )}
        </section>
      )}
      {data?.map((k) => (
        <section key={k.studentId} className="card">
          <h2>{k.studentName}</h2>
          {k.bus ? (
            <div className={`bus-line ${k.bus.status}`}>
              <div className="grow">
                <strong>{k.bus.name}</strong>
                <div className="small">
                  {k.bus.stop && `Stop: ${k.bus.stop}`}
                  {k.bus.note && ` · ${k.bus.note}`}
                </div>
              </div>
              <Badge tone={BUS_TONE[k.bus.status]}>{busLine(k.bus)}</Badge>
            </div>
          ) : (
            <p className="muted small">No school bus on file.</p>
          )}
          <div className="row between lunch-head">
            <div>
              <div className="muted small">Lunch balance</div>
              <div className={k.balance < 500 ? 'big-number bad-text' : 'big-number'}>{money(k.balance)}</div>
            </div>
            <div className="row tight">
              {[20, 40, 60].map((d) => (
                <button key={d} disabled={a.busy} onClick={() => topUp(k.studentId, d)}>
                  Add ${d}
                </button>
              ))}
            </div>
          </div>
          {k.entries.length > 0 && (
            <details>
              <summary>Recent lunches and top-ups</summary>
              <Table keep className="table">
                <tbody>
                  {k.entries.map((e, i) => (
                    <tr key={i}>
                      <td>{fmtDate(e.at)}</td>
                      <td>{e.what}</td>
                      <td className="num">{e.cents > 0 ? `+${money(e.cents)}` : money(e.cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}

/** One line on a student's Home, only when their bus is not on time. */
export function MyBusNote() {
  const { data, reload } = useLoad<LunchBus>('/me/lunch-bus');
  useEvents((ev) => ev === 'notification' && reload());
  if (!data?.bus || data.bus.status === 'ontime') return null;
  return (
    <div className={`bus-line ${data.bus.status}`} role="status">
      <strong className="grow">{data.bus.name}</strong>
      <span>
        {busLine(data.bus)}
        {data.bus.note && `. ${data.bus.note}`}
      </span>
    </div>
  );
}

export function SchoolLunchBusTab() {
  const { data, error, reload } = useLoad<{ students: { id: string; name: string; bus: string | null; stop: string | null; balance: number }[]; buses: ({ id: string; name: string; riders: number } & BusStatus)[] }>('/school/lunch-bus');
  const [lines, setLines] = useState('');
  const [name, setName] = useState('');
  const [notice, setNotice] = useState({ id: '', status: 'late', minutes: 15, note: '' });
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const shown = data.students.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  const setBus = (s: { id: string; stop: string | null }, busId: string, stop: string) => void a.run(async () => (await api('PUT', `/school/bus-riders/${s.id}`, { busId, stop }), reload()));
  return (
    <div className="stack">
      <section className="card">
        <h3>Buses today</h3>
        <ul className="office-list">
          {data.buses.map((b) => (
            <li key={b.id}>
              <div className="grow">
                <strong>{b.name}</strong> <span className="muted small">{b.riders} riders</span>
                {b.note && <div className="muted small">{b.note}</div>}
              </div>
              <Badge tone={BUS_TONE[b.status]}>{busLine(b)}</Badge>
              <button className="small" onClick={() => setNotice({ ...notice, id: b.id })}>
                Update
              </button>
            </li>
          ))}
        </ul>
        {notice.id && (
          <form
            className="card inset"
            onSubmit={(e) => {
              e.preventDefault();
              void a.run(async () => {
                const r = await api<{ told: number }>('POST', `/school/buses/${notice.id}/notice`, notice);
                setMsg(`${r.told} riders and parents were told.`);
                setNotice({ id: '', status: 'late', minutes: 15, note: '' });
                reload();
              });
            }}
          >
            <strong>{data.buses.find((b) => b.id === notice.id)?.name}</strong>
            <div className="row wrap">
              <select aria-label="What happened" className="auto-width" value={notice.status} onChange={(e) => setNotice({ ...notice, status: e.target.value })}>
                <option value="late">Late</option>
                <option value="cancelled">Cancelled</option>
                <option value="ontime">Back on time</option>
              </select>
              {notice.status === 'late' && (
                <label className="row tight">
                  <input aria-label="Minutes late" type="number" className="num-input" min={1} value={notice.minutes} onChange={(e) => setNotice({ ...notice, minutes: Number(e.target.value) })} /> minutes
                </label>
              )}
              <input aria-label="Note" className="grow" placeholder="Note (optional), e.g. Snow on Keele Street" value={notice.note} onChange={(e) => setNotice({ ...notice, note: e.target.value })} />
              <button className="primary" disabled={a.busy}>
                Tell riders and parents
              </button>
            </div>
          </form>
        )}
        {msg && <p className="ok small">{msg}</p>}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              await api('POST', '/school/buses', { name });
              setName('');
              reload();
            });
          }}
        >
          <input aria-label="New bus" placeholder="Add a bus, e.g. Bus 14, Keele North" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={a.busy || !name.trim()}>Add</button>
        </form>
      </section>
      <section className="card">
        <h3>Record lunches</h3>
        <p className="muted small">Paste the till’s daily report, one student per line: name or email, then the amount.</p>
        <textarea aria-label="Lunches" rows={4} placeholder={'Ava Chen, 5.50\nliam@school.ca, 4.25'} value={lines} onChange={(e) => setLines(e.target.value)} />
        <button
          className="primary"
          disabled={a.busy || !lines.trim()}
          onClick={() =>
            void a.run(async () => {
              const r = await api<{ added: number; missed: string[] }>('POST', '/school/lunch', { lines });
              setLines(r.missed.join('\n'));
              setMsg('');
              reload();
              if (r.missed.length) throw new Error(`${r.added} recorded. ${r.missed.length} didn’t match one student, and ${r.missed.length === 1 ? 'is' : 'are'} still in the box. Try the email.`);
            })
          }
        >
          Record
        </button>
        <Err msg={a.error} />
      </section>
      <section className="card">
        <div className="row between">
          <h3>Students</h3>
          <input aria-label="Find a student" className="medium-input" placeholder="Find a student" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Table fold className="table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Lunch balance</th>
              <th>Bus</th>
              <th>Stop</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 40).map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td className="main">
                  <span className={s.balance < 500 ? 'bad-text' : ''}>{money(s.balance)}</span>
                  <RowMore of={s.name} />
                </td>
                <td>
                  <select aria-label={`Bus for ${s.name}`} className="auto-width" value={s.bus ?? ''} onChange={(e) => setBus(s, e.target.value, s.stop ?? '')}>
                    <option value="">None</option>
                    {data.buses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{s.bus && <input aria-label={`Stop for ${s.name}`} defaultValue={s.stop ?? ''} onBlur={(e) => e.target.value !== (s.stop ?? '') && setBus(s, s.bus!, e.target.value)} />}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        {shown.length > 40 && <p className="muted small">Showing 40 of {shown.length}. Search to find someone.</p>}
      </section>
    </div>
  );
}

// ---------- two households ----------
const ACCESS: { id: GuardianAccess; label: string }[] = [
  { id: 'full', label: 'See and sign' },
  { id: 'view', label: 'See only' },
  { id: 'none', label: 'No access' },
];

export function SchoolFamiliesTab() {
  const { data, error, reload } = useLoad<FamilyLink[]>('/school/families');
  const [q, setQ] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const waiting = data.filter((s) => s.lock && s.guardians.some((g) => g.access === 'none' && !g.note));
  const shown = data.filter((s) => (q ? `${s.studentName} ${s.guardians.map((g) => g.name).join(' ')}`.toLowerCase().includes(q.toLowerCase()) : s.guardians.length > 0));
  const save = (sid: string, pid: string, access: GuardianAccess, note: string) => void a.run(async () => (await api('PUT', `/school/families/${sid}/${pid}`, { access, note }), reload()));
  return (
    <section className="card">
      <div className="row between wrap">
        <h3>Families</h3>
        <input aria-label="Find a student or guardian" className="medium-input" placeholder="Find a student or guardian" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="muted small">Each guardian has their own account and never sees the other’s name, messages or notes. “See only” can’t sign forms or report absences. “No access” hides everything right away. Notes stay in the office.</p>
      {waiting.length > 0 && <p className="notice">Waiting for you: {waiting.map((s) => s.studentName).join(', ')}</p>}
      <Err msg={a.error} />
      {shown.slice(0, 40).map((s) => (
        <details key={s.studentId} className="family" open={!!q && shown.length <= 3}>
          <summary>
            <strong>{s.studentName}</strong>
            <span className="muted">
              {s.guardians.map((g) => (g.access === 'full' ? g.name : `${g.name} (${ACCESS.find((x) => x.id === g.access)!.label.toLowerCase()})`)).join(', ') || 'No guardians yet'}
            </span>
          </summary>
          <div>
            <label className="check small">
              <input type="checkbox" checked={s.lock} onChange={(e) => void a.run(async () => (await api('PUT', `/school/families/${s.studentId}`, { lock: e.target.checked }), reload()))} /> New guardians need the office’s OK
            </label>
          </div>
          {s.guardians.map((g) => (
            <div key={g.id} className="guardian">
              <span>
                {g.name}
                <span className="muted small"> {g.email}</span> <ResetPassword id={g.id} name={g.name} />
              </span>
              <select aria-label={`What ${g.name} can do`} value={g.access} onChange={(e) => save(s.studentId, g.id, e.target.value as GuardianAccess, g.note)}>
                {ACCESS.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
              <input aria-label={`Office note about ${g.name}`} placeholder="Office note, e.g. court order on file" defaultValue={g.note} onBlur={(e) => e.target.value !== g.note && save(s.studentId, g.id, g.access, e.target.value)} />
            </div>
          ))}
        </details>
      ))}
      {shown.length > 40 && <p className="muted small">Showing 40 of {shown.length}. Search to find someone.</p>}
    </section>
  );
}

