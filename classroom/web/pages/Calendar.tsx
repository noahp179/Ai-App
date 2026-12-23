import { useMemo, useState, type ReactNode } from 'react';
import type { Assignment, CalendarItem, ClassSummary, Me } from '../../shared';
import { api, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, PhoneFold, Table, Tabs, copyText, useAction, usePhone } from '../ui';

const COLORS = ['#3b5bdb', '#2f9e44', '#c2255c', '#e8590c', '#7048e8', '#0c8599', '#5c940d'];
const TZ = () => new Date().getTimezoneOffset();
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayLabel = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, opts);

const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'plain'> = { graded: 'good', submitted: 'good', missing: 'bad', started: 'info', assigned: 'plain', excused: 'plain', scheduled: 'info' };
const STATUS_LABEL: Record<string, string> = { graded: 'Graded', submitted: 'Submitted', missing: 'Overdue', started: 'In progress', assigned: 'Not started', excused: 'Excused', scheduled: 'Scheduled' };

function label(it: CalendarItem): string {
  if (it.type === 'step') return `Step: ${it.title}`;
  if (it.type === 'post') return `Posts: ${it.title}`;
  if (it.type === 'event') return it.kind === 'test' ? `Test: ${it.title}` : it.kind === 'no_school' ? `No school: ${it.title}` : it.title;
  return it.title;
}

export function CalendarPage({ me }: { me: Me }) {
  const parent = me.role === 'parent';
  const staff = me.role !== 'student' && !parent;
  // A parent's calendar is coloured and filtered by child, everyone else's by class.
  const classes = useLoad<ClassSummary[]>(parent ? '/parent/kids' : '/classes');
  const [view, setView] = useState<'month' | 'agenda'>(() => (window.innerWidth < 760 ? 'agenda' : 'month'));
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [only, setOnly] = useState('');
  const phone = usePhone();
  const [day, setDay] = useState(() => ymd(new Date()));
  const [shown, setShown] = useState(phone ? 6 : 99);
  const gridStart = useMemo(() => {
    const d = new Date(cursor);
    d.setDate(1 - d.getDay());
    return d;
  }, [cursor]);
  const gridEnd = useMemo(() => new Date(gridStart.getTime() + 42 * 864e5), [gridStart]);
  const today = new Date();
  const agendaFrom = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const agendaTo = new Date(agendaFrom.getTime() + 28 * 864e5);
  const [from, to] = view === 'month' ? [gridStart, gridEnd] : [agendaFrom, agendaTo];
  const cal = useLoad<CalendarItem[]>(`/calendar?from=${from.toISOString()}&to=${to.toISOString()}`);
  useEvents((ev) => (ev === 'assigned' || ev === 'graded' || ev === 'notification') && cal.reload());
  const color = (classId: string) => !classId ? '#5f6b85' : COLORS[Math.max(0, (classes.data ?? []).findIndex((k) => k.id === classId)) % COLORS.length];
  // A school-wide no-school day is entered once per class: show it once.
  const seen = new Set<string>();
  const items = (cal.data ?? []).filter((it) => {
    if (only && it.classId !== only) return false;
    if (it.kind !== 'no_school') return true;
    const k = `${it.title}|${it.at.slice(0, 10)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const byDay = new Map<string, CalendarItem[]>();
  for (const it of items) {
    const d = ymd(new Date(it.allDay ? `${it.at.slice(0, 10)}T12:00:00` : it.at));
    byDay.set(d, [...(byDay.get(d) ?? []), it]);
  }
  const shift = (n: number) => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1));
  const todayKey = ymd(today);
  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
  const agenda = (list: CalendarItem[]) => (
    <div className="agenda-items">
      {list.map((it) => (
        <a key={it.id} className="agenda-item" href={`#/${it.link}`}>
          <span className="swatch" style={{ background: color(it.classId) }} />
          <span className="agenda-title">
            <strong>{label(it)}</strong>
            <span className="muted small">
              {it.className}
              {it.allDay ? '' : `${it.className ? ' · ' : ''}${it.type === 'due' ? 'due ' : ''}${time(it.at)}`}
            </span>
          </span>
          {it.type === 'due' && it.status && <Badge tone={STATUS_TONE[it.status] ?? 'plain'}>{STATUS_LABEL[it.status] ?? it.status}</Badge>}
          {it.type === 'post' && <Badge tone="info">Posts automatically</Badge>}
        </a>
      ))}
    </div>
  );

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h1>{parent ? 'Family calendar' : 'Calendar'}</h1>
          <p className="muted">{parent ? 'Every child’s due dates, tests, events and interviews in one place.' : staff ? 'Due dates, scheduled posts and class events across your classes.' : 'Everything due across your classes, plus tests and events.'}</p>
        </div>
        <div className="row tight">
          <select className="auto" aria-label="Which class to show" value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="">{parent ? 'Everyone' : 'All classes'}</option>
            {(classes.data ?? []).map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="legend">
        {(classes.data ?? []).map((k) => (
          <span key={k.id} className="legend-item">
            <span className="swatch" style={{ background: color(k.id) }} />
            {k.name}
          </span>
        ))}
      </div>
      <Tabs
        tabs={[
          { id: 'month', label: 'Month' },
          { id: 'agenda', label: 'Next 4 weeks' },
        ]}
        active={view}
        onChange={(v) => setView(v as 'month' | 'agenda')}
      />
      <Err msg={cal.error} />
      {view === 'month' ? (
        <div className="card cal-card">
          <div className="row between cal-nav">
            <h3>{cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
            <div className="row tight">
              <button className="small" onClick={() => shift(-1)} aria-label="Previous month">
                ‹
              </button>
              <button className="small" onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}>
                Today
              </button>
              <button className="small" onClick={() => shift(1)} aria-label="Next month">
                ›
              </button>
            </div>
          </div>
          <div className="cal-grid">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="cal-dow">
                {d}
              </div>
            ))}
            {Array.from({ length: 42 }, (_, i) => {
              const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
              const key = ymd(d);
              const list = byDay.get(key) ?? [];
              const out = d.getMonth() !== cursor.getMonth();
              // On a phone the day itself is the button, and what is due that day is listed under the month.
              if (phone)
                return (
                  <button key={key} className={`cal-day${out ? ' out' : ''}${key === todayKey ? ' today' : ''}`} aria-pressed={key === day} aria-label={`${dayLabel(key, { weekday: 'long', month: 'long', day: 'numeric' })}, ${list.length === 1 ? '1 thing' : `${list.length} things`}`} onClick={() => setDay(key)}>
                    <span className="cal-date">{d.getDate()}</span>
                    <span className="cal-dots">
                      {list.slice(0, 3).map((it) => (
                        <span key={it.id} className="swatch" style={{ background: color(it.classId) }} />
                      ))}
                    </span>
                  </button>
                );
              return (
                <div key={key} className={`cal-day${out ? ' out' : ''}${key === todayKey ? ' today' : ''}${d.getDay() === 0 || d.getDay() === 6 ? ' weekend' : ''}`}>
                  <div className="cal-date">{d.getDate()}</div>
                  {list.slice(0, 4).map((it) => (
                    <a
                      key={it.id}
                      href={`#/${it.link}`}
                      className={`chip ${it.type}${it.kind === 'no_school' ? ' no-school' : ''}${it.status === 'missing' ? ' missing' : ''}${it.status === 'graded' || it.status === 'submitted' || it.status === 'done' ? ' done' : ''}`}
                      style={{ ['--c' as string]: color(it.classId) }}
                      title={`${it.className ? `${it.className} · ` : ''}${label(it)}${it.allDay ? '' : ` · ${time(it.at)}`}${it.status ? ` · ${STATUS_LABEL[it.status] ?? it.status}` : ''}`}
                    >
                      {label(it)}
                    </a>
                  ))}
                  {list.length > 4 && <div className="muted small">+{list.length - 4} more</div>}
                </div>
              );
            })}
          </div>
          {phone && (
            <section className="cal-picked" aria-live="polite">
              <h3>{dayLabel(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
              {byDay.get(day)?.length ? agenda(byDay.get(day)!) : <p className="muted">Nothing on this day.</p>}
            </section>
          )}
        </div>
      ) : (
        <div className="card">
          {items.length === 0 && <Empty>Nothing due in the next four weeks.</Empty>}
          {days.slice(0, shown).map(([day, list]) => (
              <div key={day} className="agenda-day">
                <div className="agenda-date">
                  <strong>{day === todayKey ? 'Today' : dayLabel(day, { weekday: 'long' })}</strong>
                  <span className="muted small">{dayLabel(day, { month: 'short', day: 'numeric' })}</span>
                </div>
                {agenda(list)}
              </div>
            ))}
          {shown < days.length && (
            <button className="link" onClick={() => setShown(days.length)}>
              Show the rest of the four weeks
            </button>
          )}
        </div>
      )}
      <div className="cal-tools">
        {staff && classes.data && classes.data.length > 0 && <AddEventCard classes={classes.data} onDone={cal.reload} />}
        <SyncCard />
        {staff && classes.data && classes.data.length > 0 && <PlannerCard classes={classes.data} onDone={cal.reload} />}
      </div>
    </div>
  );
}

/** A tool under the calendar: a card on a computer, closed until asked for on a phone. */
function Tool({ title, children }: { title: string; children: ReactNode }) {
  return (
    <PhoneFold title={title}>
      <div className="card">
        <h3>{title}</h3>
        {children}
      </div>
    </PhoneFold>
  );
}

function AddEventCard({ classes, onDone }: { classes: ClassSummary[]; onDone: () => void }) {
  const [f, setF] = useState(() => {
    // Default to a school day about a week out.
    const d = new Date(Date.now() + 7 * 864e5);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return { classId: classes[0]!.id, title: '', kind: 'test', date: ymd(d) };
  });
  const a = useAction();
  const add = () =>
    a.run(async () => {
      await api('POST', `/classes/${f.classId}/events`, { title: f.title, kind: f.kind, startsAt: new Date(`${f.date}T12:00:00`).toISOString(), allDay: true });
      setF({ ...f, title: '' });
      onDone();
    });
  return (
    <Tool title="Add to the class calendar">
      <p className="muted small">Students are notified, and the auto-scheduler avoids tests and no-school days.</p>
      <div className="form-grid">
        <label>
          Class
          <select value={f.classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
            {classes.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="test">Test or quiz</option>
            <option value="event">Event</option>
            <option value="no_school">No school</option>
          </select>
        </label>
        <label>
          Date
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </label>
      </div>
      <div className="row">
        <input aria-label="Title" placeholder="Title, e.g. Unit 3 test" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <button disabled={a.busy || !f.title.trim()} onClick={add}>
          Add
        </button>
      </div>
      <Err msg={a.error} />
    </Tool>
  );
}

type PlanRow = { id: string; title: string; kind: string; dueAt: string; publishAt: string; load: number; others: string[] };

/** Picks due and posting dates for a set of drafts, spreading them over the least busy school days. */
function PlannerCard({ classes, onDone }: { classes: ClassSummary[]; onDone: () => void }) {
  const [classId, setClassId] = useState(classes[0]!.id);
  const drafts = useLoad<Assignment[]>(`/classes/${classId}/assignments`, [classId]);
  const list = (drafts.data ?? []).filter((x) => x.status === 'draft');
  const [picked, setPicked] = useState<string[]>([]);
  const [from, setFrom] = useState(ymd(new Date(Date.now() + 864e5)));
  const [weeks, setWeeks] = useState(2);
  const [lead, setLead] = useState(3);
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [done, setDone] = useState(false);
  const a = useAction();
  const body = (apply: boolean) => ({ assignmentIds: picked, from, days: weeks * 7, postDaysBefore: lead, dueTime: '23:59', postTime: '07:00', tz: TZ(), apply });
  const preview = () =>
    a.run(async () => {
      setDone(false);
      setPlan((await api<{ plan: PlanRow[] }>('POST', `/classes/${classId}/auto-schedule`, body(false))).plan);
    });
  const apply = () =>
    a.run(async () => {
      await api('POST', `/classes/${classId}/auto-schedule`, body(true));
      setDone(true);
      setPicked([]);
      drafts.reload();
      onDone();
    });
  const toggle = (id: string) => (setPlan(null), setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]));
  return (
    <Tool title="Auto-schedule drafts">
      <p className="muted small">Pick drafts and a window. TeachAID spreads them over school days, avoiding weekends, no-school days, tests and days when your students already have the most due in their other classes. Each one posts automatically a few school days before it is due.</p>
      <div className="form-grid">
        <label>
          Class
          <select value={classId} onChange={(e) => (setClassId(e.target.value), setPicked([]), setPlan(null))}>
            {classes.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Starting
          <input type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPlan(null))} />
        </label>
        <label>
          Over (weeks)
          <input type="number" min={1} max={12} value={weeks} onChange={(e) => (setWeeks(Number(e.target.value) || 1), setPlan(null))} />
        </label>
        <label>
          Post (school days before due)
          <input type="number" min={0} max={14} value={lead} onChange={(e) => (setLead(Number(e.target.value)), setPlan(null))} />
        </label>
      </div>
      {list.length === 0 ? (
        <p className="muted small">No drafts in this class. Save an assignment as a draft first.</p>
      ) : (
        <div className="pick-list">
          {list.map((x) => (
            <label key={x.id} className="check">
              <input type="checkbox" checked={picked.includes(x.id)} onChange={() => toggle(x.id)} /> {x.title}
              <span className="muted small cap">{x.kind}</span>
            </label>
          ))}
        </div>
      )}
      {plan && (
        <Table className="plan">
          <thead>
            <tr>
              <th>Assignment</th>
              <th>Posts</th>
              <th>Due</th>
              <th>Also due that day</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((p) => (
              <tr key={p.id}>
                <td>{p.title}</td>
                <td>{Date.parse(p.publishAt) <= Date.now() + 120_000 ? 'Right away' : new Date(p.publishAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                <td>{new Date(p.dueAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                <td className="muted small">{p.others.length ? p.others.join(', ') : 'Nothing else'}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <div className="row">
        <button disabled={a.busy || !picked.length} onClick={preview}>
          Preview plan
        </button>
        <button disabled={a.busy || !plan} onClick={apply}>
          Schedule {picked.length || ''} {picked.length === 1 ? 'assignment' : 'assignments'}
        </button>
        {done && <span className="ok small">Scheduled. They will post on their own.</span>}
      </div>
      <Err msg={a.error ?? drafts.error} />
    </Tool>
  );
}

/** Lets anyone subscribe to their TeachAID calendar from Google, Outlook or Apple Calendar. */
function SyncCard() {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const a = useAction();
  const get = (reset = false) =>
    a.run(async () => {
      const { path } = await api<{ path: string }>('POST', '/calendar/feed', { reset });
      setUrl(`${location.origin}${path}`);
      setCopied(false);
    });
  const webcal = url?.replace(/^https?:/, 'webcal:') ?? '';
  return (
    <Tool title="Sync with your calendar">
      <p className="muted small">Subscribe once and due dates, tests and events appear in Google Calendar, Outlook or your phone, and stay up to date.</p>
      {!url ? (
        <button disabled={a.busy} onClick={() => get()}>
          Get my calendar link
        </button>
      ) : (
        <>
          <div className="row">
            <input aria-label="Calendar link" readOnly value={url} onFocus={(e) => e.target.select()} />
            <button onClick={() => void copyText(url).then(setCopied)}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <div className="row wrap sync-links">
            <a className="button" href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`} target="_blank" rel="noreferrer">
              Add to Google Calendar
            </a>
            <a className="button" href={`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=TeachAID`} target="_blank" rel="noreferrer">
              Add to Outlook
            </a>
            <a className="button" href={webcal}>
              Apple Calendar or phone
            </a>
          </div>
          <p className="muted small">
            Keep this link private: anyone with it can see your calendar.{' '}
            <button className="link small" onClick={() => get(true)}>
              Make a new link
            </button>
          </p>
        </>
      )}
      <Err msg={a.error} />
    </Tool>
  );
}

/** A two-week strip under the due date field: how much the class's students already have due each day. */
export function WorkloadStrip({ classId, kind, exclude, value, onPick }: { classId: string; kind: string; exclude?: string; value: string; onPick: (date: string) => void }) {
  const from = ymd(new Date());
  const data = useLoad<{ days: { date: string; due: number; tests: number; blocked: boolean; reason: string; titles: string[] }[]; suggested: string | null }>(
    `/classes/${classId}/workload?from=${from}&days=14&tz=${TZ()}&kind=${kind}${exclude ? `&exclude=${exclude}` : ''}`,
    [classId, kind, exclude],
  );
  if (!data.data) return null;
  const picked = value.slice(0, 10);
  const max = Math.max(2, ...data.data.days.map((d) => d.due));
  return (
    <div className="workload">
      <div className="row between">
        <span className="field-label">Student workload, next two weeks</span>
        {data.data.suggested && (
          <button className="small" onClick={() => onPick(data.data!.suggested!)}>
            Use least busy day ({dayLabel(data.data.suggested)})
          </button>
        )}
      </div>
      <div className="strip">
        {data.data.days.map((d) => (
          <button
            key={d.date}
            type="button"
            disabled={d.blocked}
            className={`strip-day${d.blocked ? ' blocked' : ''}${d.date === picked ? ' picked' : ''}${d.date === data.data!.suggested ? ' suggested' : ''}`}
            title={d.blocked ? d.reason : d.titles.length ? `Already due: ${d.titles.join(', ')}` : 'Nothing due yet'}
            onClick={() => onPick(d.date)}
          >
            <span className="strip-dow">{dayLabel(d.date, { weekday: 'narrow' })}</span>
            <span className="strip-num">{new Date(`${d.date}T12:00:00`).getDate()}</span>
            <span className="strip-bar">
              <span style={{ height: `${d.blocked ? 0 : Math.max(4, (d.due / max) * 100)}%`, background: d.tests ? 'var(--bad)' : d.due >= 2 ? 'var(--warn)' : 'var(--good)' }} />
            </span>
          </button>
        ))}
      </div>
      <span className="hint">Bars show how much your students already have due in all their classes. Red means a test. Greyed days are weekends or no-school days.</span>
    </div>
  );
}
