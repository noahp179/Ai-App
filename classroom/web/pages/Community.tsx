import { useEffect, useState } from 'react';
import type { AiMode, ClassAiLevel, ClassSummary, Me, StudentTool } from '../../shared';
import { AI_MODE_LABELS, STUDENT_TOOLS } from '../../shared';
import { api, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, RowMore, Table, Tabs, pct, sure, tone, useAction } from '../ui';

// ---------- shared shapes ----------

interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: string;
  grades: number[];
  classes: { id: string; name: string }[];
  pinned: boolean;
  expiresOn: string | null;
  createdAt: string;
  author: string;
  reach?: number;
}
interface Slot {
  id: string;
  startsAt: string;
  minutes: number;
  location: string;
  booked: boolean;
  parentName: string;
  studentId: string | null;
  studentName: string;
  note: string;
  teacherName?: string;
}
interface FormSummary {
  id: string;
  title: string;
  body: string;
  needsConsent: boolean;
  feeCents: number;
  dueAt: string | null;
  closed: boolean;
  author: string;
  classes: { id: string; name: string }[];
  grades: number[];
  createdAt: string;
  counts: { students: number; yes: number; no: number; waiting: number; paid: number; collectedCents: number };
}
interface ParentForm {
  formId: string;
  studentId: string;
  studentName: string;
  title: string;
  body: string;
  needsConsent: boolean;
  feeCents: number;
  dueAt: string | null;
  closed: boolean;
  author: string;
  answer: 'yes' | 'no' | null;
  signedName: string;
  canSign: boolean;
  respondedAt: string | null;
  paid: boolean;
  done: boolean;
}
interface Policy {
  mode: AiMode;
  maxMessages: number;
  aiWeight: number;
  blockedTopics: string[];
  tools: StudentTool[];
  showThinking: boolean;
  oralCheck: boolean;
  selfStudy: boolean;
  notes: string;
}

const TOOL_LABELS: Record<StudentTool, string> = { whiteboard: 'Whiteboard', graph: 'Graphing calculator', equation: 'Equation editor' };
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const AUDIENCE_LABELS: Record<string, string> = { all: 'Everyone', students: 'Students', parents: 'Parents', staff: 'Staff' };

/** Classes the user can send to: their own, or every class for the office. */
function useTargetClasses(isAdmin: boolean) {
  const mine = useLoad<ClassSummary[]>(isAdmin ? null : '/classes');
  const all = useLoad<{ classes: { id: string; name: string; teacher: string }[] }>(isAdmin ? '/school/sync' : null);
  return isAdmin ? (all.data?.classes ?? []).map((k) => ({ id: k.id, name: `${k.name} (${k.teacher})` })) : (mine.data ?? []).map((k) => ({ id: k.id, name: k.name }));
}

function TargetPicker({ isAdmin, classIds, setClassIds, grades, setGrades }: { isAdmin: boolean; classIds: string[]; setClassIds: (v: string[]) => void; grades: number[]; setGrades: (v: number[]) => void }) {
  const classes = useTargetClasses(isAdmin);
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <div className="targets">
      {isAdmin && (
        <div>
          <div className="field-label">Grades {grades.length === 0 && classIds.length === 0 && <span className="muted small">(none picked: the whole school)</span>}</div>
          <div className="chip-row">
            {[9, 10, 11, 12].map((g) => (
              <button key={g} type="button" className={grades.includes(g) ? 'pick active' : 'pick'} onClick={() => setGrades(toggle(grades, g))}>
                Grade {g}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="field-label">{isAdmin ? 'Or classes' : 'Classes'}</div>
        <div className="chip-row">
          {classes.map((k) => (
            <button key={k.id} type="button" className={classIds.includes(k.id) ? 'pick active' : 'pick'} onClick={() => setClassIds(toggle(classIds, k.id))}>
              {k.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- announcements ----------

/** News this person hasn't hidden yet. Their own posts are left out, because they already know. */
export function useNews(myName?: string) {
  const list = useLoad<Announcement[]>('/announcements');
  const [hidden, setHidden] = useState<string[]>(() => JSON.parse(localStorage.getItem('teachaid.hiddenAnn') ?? '[]') as string[]);
  const hide = (id: string) => {
    void api('POST', `/announcements/${id}/read`).catch(() => {});
    const next = [...hidden, id];
    setHidden(next);
    localStorage.setItem('teachaid.hiddenAnn', JSON.stringify(next.slice(-100)));
  };
  return { news: (list.data ?? []).filter((a) => !hidden.includes(a.id) && a.author !== myName), hide };
}

/** News at the top of a home page, one line each. */
export function AnnouncementsBar() {
  const { news, hide } = useNews();
  return news.slice(0, 3).map((a) => <NewsLine key={a.id} a={a} onHide={() => hide(a.id)} />);
}

export function NewsLine({ a, onHide }: { a: Announcement; onHide: () => void }) {
  return (
    <div className={a.pinned ? 'news-line pinned' : 'news-line'}>
      <div>
        <strong>{a.title}</strong>
        {a.body && <div className="small pre">{a.body}</div>}
      </div>
      <button className="link" aria-label={`Hide ${a.title}`} onClick={onHide}>
        Hide
      </button>
    </div>
  );
}

export function AnnouncementsPage({ me }: { me: Me }) {
  const isAdmin = me.role === 'admin';
  const list = useLoad<Announcement[]>('/announcements/manage');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState('all');
  const [classIds, setClassIds] = useState<string[]>([]);
  const [grades, setGrades] = useState<number[]>([]);
  const [pinned, setPinned] = useState(false);
  const [expiresOn, setExpiresOn] = useState('');
  const [msg, setMsg] = useState('');
  const act = useAction();
  const send = () =>
    act.run(async () => {
      const r = await api<{ reach: number }>('POST', '/announcements', { title, body, audience, classIds, grades, pinned, expiresOn: expiresOn || null });
      setMsg(`Sent to ${r.reach} ${r.reach === 1 ? 'person' : 'people'}.`);
      setTitle('');
      setBody('');
      setPinned(false);
      list.reload();
    });
  return (
    <div className="page">
      <h1>Announcements</h1>
      <p className="muted">{isAdmin ? 'Send news to the whole school, to some grades, or to some classes.' : 'Send news to your classes. Students, parents, or both.'}</p>
      <div className="card">
        <Field label="Title">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Picture day is Thursday" />
        </Field>
        <Field label="Message">
          <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <div className="field-label">Who it's for</div>
        <div className="chip-row">
          {(isAdmin ? ['all', 'students', 'parents', 'staff'] : ['all', 'students', 'parents']).map((x) => (
            <button key={x} type="button" className={audience === x ? 'pick active' : 'pick'} onClick={() => setAudience(x)}>
              {x === 'all' ? (isAdmin ? 'Everyone' : 'Students and parents') : AUDIENCE_LABELS[x]}
            </button>
          ))}
        </div>
        {audience !== 'staff' && <TargetPicker isAdmin={isAdmin} classIds={classIds} setClassIds={setClassIds} grades={grades} setGrades={setGrades} />}
        <div className="row top-gap">
          <label className="check">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to the top of home pages
          </label>
          <label className="row">
            Show until <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          </label>
        </div>
        <div className="row top-gap">
          <button className="primary" disabled={!title.trim() || act.busy} onClick={send}>
            Send announcement
          </button>
          {msg && <span className="muted small">{msg}</span>}
        </div>
        <Err msg={act.error} />
      </div>
      <h2 className="section-title">Sent</h2>
      {(list.data ?? []).length === 0 && <Empty>No announcements yet.</Empty>}
      {(list.data ?? []).map((a) => (
        <div key={a.id} className="card">
          <div className="row between">
            <div>
              <strong>{a.title}</strong> {a.pinned && <Badge tone="info">Pinned</Badge>}
              <div className="muted small">
                {AUDIENCE_LABELS[a.audience] ?? a.audience}
                {a.grades.length ? ` · grade ${a.grades.join(', ')}` : ''}
                {a.classes.length ? ` · ${a.classes.map((k) => k.name).join(', ')}` : ''} · {a.author} · {fmtDate(a.createdAt)} · reached {a.reach}
                {a.expiresOn ? ` · until ${fmtDate(`${a.expiresOn}T12:00:00`).replace(/, [^,]*$/, '')}` : ''}
              </div>
            </div>
            <button className="link" onClick={() => sure('Remove this announcement for everyone who got it?', 'Remove it', () => act.run(async () => (await api('DELETE', `/announcements/${a.id}`), list.reload())))}>
              Remove
            </button>
          </div>
          {a.body && <p className="no-margin top-gap">{a.body}</p>}
        </div>
      ))}
    </div>
  );
}

// ---------- interviews ----------

export function InterviewsTeacherPage() {
  const slots = useLoad<Slot[]>('/interviews/mine');
  const act = useAction();
  const [date, setDate] = useState(() => new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10));
  const [from, setFrom] = useState('16:00');
  const [to, setTo] = useState('18:00');
  const [minutes, setMinutes] = useState(10);
  const [gap, setGap] = useState(0);
  const [location, setLocation] = useState('');
  const days = new Map<string, Slot[]>();
  for (const s of slots.data ?? []) {
    const d = dayOf(s.startsAt);
    days.set(d, [...(days.get(d) ?? []), s]);
  }
  const booked = (slots.data ?? []).filter((s) => s.booked).length;
  return (
    <div className="page">
      <h1>Parent-teacher interviews</h1>
      <p className="muted">Offer times and parents of your students book them. You get a notification for every booking or cancellation.</p>
      <div className="card">
        <h3 className="no-margin">Add times</h3>
        <div className="form-grid top-gap">
          <label>
            Day <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            From <input type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            To <input type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label>
            Length
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[5, 10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
          <label>
            Break between
            <select value={gap} onChange={(e) => setGap(Number(e.target.value))}>
              {[0, 5, 10].map((m) => (
                <option key={m} value={m}>
                  {m ? `${m} minutes` : 'No break'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room or video link
            <input placeholder="Room 204" value={location} onChange={(e) => setLocation(e.target.value)} />
          </label>
        </div>
        <div className="row">
          <button className="primary" disabled={act.busy} onClick={() => act.run(async () => (await api('POST', '/interviews/slots', { date, from, to, minutes, gap, location }), slots.reload()))}>
            Add times
          </button>
        </div>
        <Err msg={act.error} />
      </div>
      {slots.data && slots.data.length > 0 && (
        <p className="muted">
          {booked} of {slots.data.length} times booked.
        </p>
      )}
      {slots.data && slots.data.length === 0 && <Empty>No interview times yet.</Empty>}
      {[...days.entries()].map(([d, list]) => (
        <div key={d} className="card">
          <h3 className="no-margin">{d}</h3>
          <Table className="compact top-gap">
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.booked ? '' : 'dim-row'}>
                  <td className="nowrap">
                    <strong>{timeOf(s.startsAt)}</strong> <span className="muted small">{s.minutes} min</span>
                  </td>
                  <td>{s.booked ? `${s.parentName}, parent of ${s.studentName}` : <span className="muted">Open</span>}</td>
                  <td className="small">{s.note}</td>
                  <td className="muted small">{s.location}</td>
                  <td className="main">
                    <button className="link" onClick={() => { const remove = () => act.run(async () => (await api('DELETE', `/interviews/slots/${s.id}`), slots.reload())); if (s.booked) sure(`Cancel ${s.parentName}’s interview at ${timeOf(s.startsAt)}? They will be told.`, 'Cancel interview', remove); else void remove(); }}>
                      {s.booked ? 'Cancel' : 'Remove'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ))}
    </div>
  );
}

export function InterviewsParentPage() {
  const d = useLoad<{
    teachers: { teacherId: string; teacherName: string; classes: { childId: string; childName: string; className: string }[]; open: Slot[] }[];
    bookings: Slot[];
  }>('/parent/interviews');
  const act = useAction();
  const [pick, setPick] = useState<{ teacherId: string; slotId: string } | null>(null);
  const [note, setNote] = useState('');
  if (!d.data) return <Loading page error={d.error} />;
  return (
    <div className="page">
      <h1>Parent-teacher interviews</h1>
      <p className="muted">Book a time with your children's teachers. You can cancel and pick another time.</p>
      {d.data.bookings.length > 0 && (
        <div className="card">
          <h3 className="no-margin">Your bookings</h3>
          {d.data.bookings.map((b) => (
            <div key={b.id} className="row between booking">
              <div>
                <strong>{dayOf(b.startsAt)}, {timeOf(b.startsAt)}</strong> with {b.teacherName}
                <div className="muted small">
                  About {b.studentName} · {b.minutes} minutes{b.location ? ` · ${b.location}` : ''}
                </div>
              </div>
              <button onClick={() => sure(`Cancel your ${timeOf(b.startsAt)} interview with ${b.teacherName}? Someone else can then take the time.`, 'Cancel interview', () => act.run(async () => (await api('POST', `/interviews/slots/${b.id}/cancel`), d.reload())))}>Cancel</button>
            </div>
          ))}
        </div>
      )}
      {d.data.teachers.map((t) => {
        const children = [...new Map(t.classes.map((x) => [x.childId, x.childName])).entries()];
        const has = d.data!.bookings.some((b) => b.teacherName === t.teacherName);
        const byDay = new Map<string, Slot[]>();
        for (const s of t.open) byDay.set(dayOf(s.startsAt), [...(byDay.get(dayOf(s.startsAt)) ?? []), s]);
        return (
          <div key={t.teacherId} className="card">
            <div className="row between">
              <div>
                <h3 className="no-margin">{t.teacherName}</h3>
                <div className="muted small">{t.classes.map((x) => `${x.className} (${x.childName.split(' ')[0]})`).join(' · ')}</div>
              </div>
              {has && <Badge tone="good">Booked</Badge>}
            </div>
            {t.open.length === 0 ? (
              <p className="muted">No open times right now.</p>
            ) : (
              [...byDay.entries()].map(([day, list]) => (
                <div key={day} className="slot-day">
                  <div className="muted small">{day}</div>
                  <div className="chip-row">
                    {list.map((s) => (
                      <button key={s.id} className={pick?.slotId === s.id ? 'pick active' : 'pick'} disabled={has} onClick={() => setPick({ teacherId: t.teacherId, slotId: s.id })}>
                        {timeOf(s.startsAt)}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
            {pick?.teacherId === t.teacherId && (
              <div className="book-box">
                <Field label="Anything you'd like to talk about? (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <div className="row">
                  {children.map(([cid, cname]) => (
                    <button
                      key={cid}
                      className="primary"
                      disabled={act.busy}
                      onClick={() =>
                        act.run(async () => {
                          await api('POST', `/interviews/slots/${pick.slotId}/book`, { studentId: cid, note });
                          setPick(null);
                          setNote('');
                          d.reload();
                        })
                      }
                    >
                      Book for {cname.split(' ')[0]}
                    </button>
                  ))}
                  <button className="link" onClick={() => setPick(null)}>
                    Never mind
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <Err msg={act.error} />
    </div>
  );
}

// ---------- forms and fees ----------

export function FormsPage({ me, formId }: { me: Me; formId?: string }) {
  if (formId) return <FormDetail formId={formId} />;
  return <FormsList me={me} />;
}

function FormsList({ me }: { me: Me }) {
  const isAdmin = me.role === 'admin';
  const forms = useLoad<FormSummary[]>('/forms');
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [needsConsent, setNeedsConsent] = useState(true);
  const [fee, setFee] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [classIds, setClassIds] = useState<string[]>([]);
  const [grades, setGrades] = useState<number[]>([]);
  return (
    <div className="page">
      <div className="row between">
        <div>
          <h1>Forms and fees</h1>
          <p className="muted no-margin">Permission slips, trip fees and anything a parent needs to sign or pay.</p>
        </div>
        {!open && (
          <button className="primary" onClick={() => setOpen(true)}>
            New form
          </button>
        )}
      </div>
      {open && (
        <div className="card">
          <Field label="Title">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ontario Science Centre trip" />
          </Field>
          <Field label="Details for parents">
            <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Date, times, what to bring, how students get there…" />
          </Field>
          <div className="row wrap">
            <label className="check">
              <input type="checkbox" checked={needsConsent} onChange={(e) => setNeedsConsent(e.target.checked)} /> Needs a parent's signature
            </label>
            <label className="row">
              Fee $ <input type="number" min={0} step={0.5} style={{ width: 100 }} value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0" />
            </label>
            <label className="row">
              Due <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
            </label>
          </div>
          <TargetPicker isAdmin={isAdmin} classIds={classIds} setClassIds={setClassIds} grades={grades} setGrades={setGrades} />
          <div className="row top-gap">
            <button
              className="primary"
              disabled={!title.trim() || act.busy}
              onClick={() =>
                act.run(async () => {
                  const f = await api<FormSummary>('POST', '/forms', { title, body, needsConsent, fee: Number(fee || 0), dueAt: dueAt ? new Date(dueAt).toISOString() : null, classIds, grades });
                  go(`forms/${f.id}`);
                })
              }
            >
              Send to parents
            </button>
            <button className="link" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
          <Err msg={act.error} />
        </div>
      )}
      {(forms.data ?? []).length === 0 && !open && <Empty>No forms yet.</Empty>}
      {(forms.data ?? []).map((f) => (
        <a key={f.id} className="card form-row" href={`#/forms/${f.id}`}>
          <div>
            <strong>{f.title}</strong> {f.closed && <Badge>Closed</Badge>}
            <div className="muted small">
              {f.classes.length ? f.classes.map((k) => k.name).join(', ') : f.grades.length ? `Grade ${f.grades.join(', ')}` : 'Whole school'}
              {f.dueAt ? ` · due ${fmtDate(f.dueAt)}` : ''}
              {f.feeCents ? ` · ${money(f.feeCents)}` : ''} · {f.author}
            </div>
          </div>
          <div className="form-counts">
            {f.needsConsent && (
              <span>
                <strong>{f.counts.yes}</strong> yes · <strong>{f.counts.no}</strong> no
              </span>
            )}
            {f.feeCents > 0 && (
              <span>
                <strong>{f.counts.paid}</strong> paid · {money(f.counts.collectedCents)}
              </span>
            )}
            <Badge tone={f.counts.waiting ? 'warn' : 'good'}>{f.counts.waiting ? `${f.counts.waiting} waiting` : 'All in'}</Badge>
          </div>
        </a>
      ))}
    </div>
  );
}

function FormDetail({ formId }: { formId: string }) {
  const f = useLoad<FormSummary & { students: { studentId: string; name: string; classes: string; parents: number; answer: 'yes' | 'no' | null; signedName: string; respondedAt: string | null; paid: boolean; done: boolean }[] }>(`/forms/${formId}`);
  const act = useAction();
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState('all');
  if (!f.data) return <Loading page error={f.error} />;
  const x = f.data;
  const rows = x.students.filter((s) => filter === 'all' || (filter === 'waiting' ? !s.done : s.done));
  return (
    <div className="page">
      <div className="muted small">
        <a href="#/forms">Forms and fees</a>
      </div>
      <div className="row between">
        <h1>{x.title}</h1>
        <div className="row">
          <button
            disabled={!x.counts.waiting || act.busy}
            onClick={() =>
              act.run(async () => {
                const r = await api<{ reminded: number }>('POST', `/forms/${formId}/remind`);
                setMsg(`Reminded ${r.reminded} parent${r.reminded === 1 ? '' : 's'}.`);
              })
            }
          >
            Remind parents who haven't answered
          </button>
          <button onClick={() => (x.closed ? act.run(async () => (await api('PUT', `/forms/${formId}/close`, { closed: false }), f.reload())) : sure('Close this form? Families can’t answer or pay until you reopen it.', 'Close form', () => act.run(async () => (await api('PUT', `/forms/${formId}/close`, { closed: true }), f.reload()))))}>{x.closed ? 'Reopen' : 'Close form'}</button>
        </div>
      </div>
      {msg && <p className="muted small">{msg}</p>}
      <div className="stats four">
        <div className="card stat">
          <div className="muted small">Students</div>
          <div className="mid-num">{x.counts.students}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Signed yes · no</div>
          <div className="mid-num">
            {x.counts.yes} · {x.counts.no}
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">{x.feeCents ? `Paid (${money(x.feeCents)} each)` : 'Fee'}</div>
          <div className="mid-num">{x.feeCents ? `${x.counts.paid} · ${money(x.counts.collectedCents)}` : 'None'}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Still waiting</div>
          <div className="mid-num">{x.counts.waiting}</div>
        </div>
      </div>
      {x.body && (
        <div className="card">
          <Md text={x.body} />
        </div>
      )}
      <Tabs
        active={filter}
        onChange={setFilter}
        tabs={[
          { id: 'all', label: `All (${x.students.length})` },
          { id: 'waiting', label: `Waiting (${x.counts.waiting})` },
          { id: 'done', label: `Done (${x.students.length - x.counts.waiting})` },
        ]}
      />
      <Table fold>
        <thead>
          <tr>
            <th>Student</th>
            <th>Class</th>
            {x.needsConsent && <th>Answer</th>}
            {x.needsConsent && <th>Signed by</th>}
            {x.feeCents > 0 && <th>Fee</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.studentId}>
              <td>
                {s.name}
                {!s.parents && <div className="muted small">No parent linked</div>}
              </td>
              <td className="small">{s.classes}</td>
              {x.needsConsent && <td className="main">{s.answer === 'yes' ? <Badge tone="good">Yes</Badge> : s.answer === 'no' ? <Badge tone="bad">No</Badge> : <span className="muted">Waiting</span>} <RowMore of={s.name} /></td>}
              {x.needsConsent && (
                <td className="small">
                  {s.signedName}
                  {s.respondedAt && <div className="muted">{fmtDate(s.respondedAt)}</div>}
                </td>
              )}
              {x.feeCents > 0 && <td className={x.needsConsent ? undefined : 'main'}>{s.paid ? <Badge tone="good">Paid</Badge> : s.answer === 'no' ? <span className="muted">Not going</span> : <span className="muted">Not paid</span>}</td>}
            </tr>
          ))}
        </tbody>
      </Table>
      <Err msg={act.error} />
    </div>
  );
}

export function ParentFormsPage() {
  const forms = useLoad<ParentForm[]>('/parent/forms');
  if (!forms.data) return <Loading page error={forms.error} />;
  const todo = forms.data.filter((f) => !f.done && !f.closed);
  const done = forms.data.filter((f) => f.done || f.closed);
  return (
    <div className="page">
      <h1>Forms and fees</h1>
      <p className="muted">Permission slips and fees from your children's school.</p>
      {todo.length === 0 && <Empty>Nothing to sign or pay right now.</Empty>}
      {todo.map((f) => (
        <ParentFormCard key={`${f.formId}:${f.studentId}`} f={f} onDone={forms.reload} />
      ))}
      {done.length > 0 && (
        <>
          <h2 className="section-title">Done</h2>
          {done.map((f) => (
            <div key={`${f.formId}:${f.studentId}`} className="card form-done">
              <div className="row between">
                <div>
                  <strong>{f.title}</strong> <span className="muted small">· {f.studentName}</span>
                  <div className="muted small">
                    {f.answer ? `${f.answer === 'yes' ? 'Yes' : 'No'}, signed by ${f.signedName}` : ''}
                    {f.paid ? ` · ${money(f.feeCents)} paid` : ''}
                  </div>
                </div>
                <Badge tone="good">Done</Badge>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function ParentFormCard({ f, onDone }: { f: ParentForm; onDone: () => void }) {
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(f.answer);
  const [name, setName] = useState('');
  const act = useAction();
  const signed = !!f.answer;
  const pay = () =>
    act.run(async () => {
      const r = await api<{ url: string }>('POST', `/forms/${f.formId}/pay`, { studentId: f.studentId, origin: location.origin });
      if (r.url.startsWith('#')) location.hash = r.url;
      else location.href = r.url;
    });
  return (
    <div className="card">
      <div className="row between">
        <div>
          <h3 className="no-margin">{f.title}</h3>
          <div className="muted small">
            For {f.studentName} · from {f.author}
            {f.dueAt ? ` · due ${fmtDate(f.dueAt)}` : ''}
          </div>
        </div>
        {f.feeCents > 0 && <Badge tone="info">{money(f.feeCents)}</Badge>}
      </div>
      {f.body && <Md text={f.body} />}
      {f.needsConsent && !signed && !f.canSign && <p className="muted small">The school has set your account to view only for {f.studentName.split(' ')[0]}, so another guardian signs this.</p>}
      {f.needsConsent && !signed && f.canSign && (
        <div className="sign-box">
          <div className="row">
            <button className={answer === 'yes' ? 'pick active' : 'pick'} onClick={() => setAnswer('yes')}>
              Yes, {f.studentName.split(' ')[0]} may take part
            </button>
            <button className={answer === 'no' ? 'pick active' : 'pick'} onClick={() => setAnswer('no')}>
              No
            </button>
          </div>
          {answer && (
            <div className="row top-gap">
              <input aria-label="Type your full name to sign" placeholder="Type your full name to sign" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="primary" disabled={act.busy || name.trim().length < 3} onClick={() => act.run(async () => (await api('POST', `/forms/${f.formId}/respond`, { studentId: f.studentId, answer, signedName: name }), onDone()))}>
                Sign
              </button>
            </div>
          )}
        </div>
      )}
      {signed && (
        <p className="muted small">
          Signed “{f.answer === 'yes' ? 'yes' : 'no'}” by {f.signedName}.
        </p>
      )}
      {f.feeCents > 0 && !f.paid && (!f.needsConsent || f.answer === 'yes') && (
        <button className="primary" disabled={act.busy} onClick={pay}>
          Pay {money(f.feeCents)}
        </button>
      )}
      <Err msg={act.error} />
    </div>
  );
}

export function PayPage({ paymentId }: { paymentId: string }) {
  const p = useLoad<{ id: string; amountCents: number; status: string; provider: string; formTitle: string; studentName: string; schoolName: string; paidAt: string | null }>(`/payments/${paymentId}`);
  const act = useAction();
  if (!p.data) return <Loading page error={p.error} />;
  const x = p.data;
  return (
    <div className="page narrow-page">
      <div className="card pay-card">
        <div className="muted small">{x.schoolName}</div>
        <h2 className="no-margin">{x.formTitle}</h2>
        <div className="muted">For {x.studentName}</div>
        <div className="pay-amount">{money(x.amountCents)}</div>
        {x.status === 'paid' ? (
          <>
            <div className="notice good">Paid {x.paidAt ? fmtDate(x.paidAt) : ''}. A receipt is in your notifications.</div>
            <button className="top-gap" onClick={() => go('forms')}>
              Back to forms
            </button>
          </>
        ) : x.provider === 'demo' ? (
          <>
            <div className="notice">Demo payments: no card is needed and no money moves. A school connects its payment provider under Manage school, then Settings.</div>
            <div className="row top-gap">
              <button className="primary" disabled={act.busy} onClick={() => act.run(async () => (await api('POST', `/payments/${paymentId}/demo-confirm`), p.reload()))}>
                Complete demo payment
              </button>
              <button className="link" onClick={() => go('forms')}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <div className="notice">Waiting for the payment provider to confirm. Refresh in a moment.</div>
        )}
        <Err msg={act.error} />
      </div>
    </div>
  );
}

export function PaymentSettings() {
  const d = useLoad<{ provider: string; hasKey: boolean }>('/school/payments');
  const [provider, setProvider] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const act = useAction();
  if (!d.data) return <Loading error={d.error} />;
  const cur = provider ?? d.data.provider;
  return (
    <div className="card">
      <h3 className="no-margin">Fee payments</h3>
      <p className="muted small">Parents pay trip and activity fees from the Forms page. Stripe sends them to its own secure checkout page, so TeachAID never sees card details.</p>
      <div className="row wrap">
        <select aria-label="Payment provider" value={cur} onChange={(e) => setProvider(e.target.value)}>
          <option value="demo">Demo payments (no money moves)</option>
          <option value="stripe">Stripe</option>
        </select>
        {cur === 'stripe' && <input aria-label="Stripe secret key" type="password" placeholder={d.data.hasKey ? 'Secret key saved. Paste a new one to replace it.' : 'Stripe secret key (sk_live_… or sk_test_…)'} value={key} onChange={(e) => setKey(e.target.value)} style={{ minWidth: 340 }} />}
        <button className="primary" disabled={act.busy} onClick={() => act.run(async () => (await api('PUT', '/school/payments', { provider: cur, key }), setKey(''), setProvider(null), d.reload()))}>
          Save payments
        </button>
      </div>
      <Err msg={act.error} />
    </div>
  );
}

// ---------- home language ----------

export function LanguagePicker({ onChange }: { onChange: () => void }) {
  const d = useLoad<{ language: string; languages: { code: string; name: string; available: boolean }[]; hasAi: boolean }>('/parent/language');
  const act = useAction();
  if (!d.data) return null;
  return (
    <label className="row lang-pick">
      <span className="muted small">Language</span>
      <select
        value={d.data.language}
        onChange={(e) => act.run(async () => (await api('PUT', '/parent/language', { language: e.target.value }), d.reload(), onChange()))}
      >
        {d.data.languages.map((l) => (
          <option key={l.code} value={l.code} disabled={!l.available}>
            {l.name}
            {l.available ? '' : ' (needs the school’s AI)'}
          </option>
        ))}
      </select>
    </label>
  );
}

// ---------- AI policy ----------

export function AiPolicyPage() {
  const d = useLoad<{ text: string; classes: PolicyClass[] }>('/school/ai-policy');
  return (
    <div className="page narrow-page">
      {d.data && d.data.classes.length > 0 && (
        <div className="card">
          <h3>AI in {d.data.classes.length === 1 ? 'your class' : 'each class'}</h3>
          <ul className="list">
            {d.data.classes.map((k) => (
              <li key={k.id} className="row between">
                <span>
                  <strong>{k.name}</strong>
                  <span className="muted small block">{k.teacherName}</span>
                </span>
                <Badge>{AI_MODE_LABELS[k.level]}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.data ? (
        <div className="card policy-doc">
          <Md text={d.data.text} />
        </div>
      ) : (
        <Err msg={d.error} />
      )}
    </div>
  );
}

type PolicyClass = { id: string; name: string; teacherName: string } & Pick<ClassAiLevel, 'level' | 'own' | 'recommended'>;
/** Which classes follow the school, and which teachers chose their own level. */
function PolicyClasses({ classes }: { classes: PolicyClass[] }) {
  const own = classes.filter((k) => k.own);
  if (!classes.length) return null;
  return (
    <div className="card">
      <h3>What classes use</h3>
      <p className="muted small">
        {own.length === 0 ? `All ${classes.length} classes follow the school.` : `${classes.length - own.length} of ${classes.length} classes follow the school. These teachers chose their own:`}
      </p>
      {own.length > 0 && (
        <ul className="list">
          {own.map((k) => (
            <li key={k.id} className="row between">
              <span>
                <strong>{k.name}</strong>
                <span className="muted small block">{k.teacherName}</span>
              </span>
              <Badge>{AI_MODE_LABELS[k.level]}</Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AiPolicyBuilder() {
  const d = useLoad<{ policy: Policy; text: string; classes: PolicyClass[] }>('/school/ai-policy');
  const [p, setP] = useState<Policy | null>(null);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(false);
  const act = useAction();
  useEffect(() => {
    if (d.data) {
      setP(d.data.policy);
      setText(d.data.text);
    }
  }, [d.data]);
  if (!p) return <Loading error={d.error} />;
  const set = (patch: Partial<Policy>) => (setP({ ...p, ...patch }), setSaved(false));
  return (
    <div className="policy-builder">
      <div className="card">
        <h3 className="no-margin">What the school recommends</h3>
        <p className="muted small">Classes start from this until their teacher chooses. Students and parents can read it under “AI rules”.</p>
        <div className="field-label">Recommended AI level for homework</div>
        <div className="mode-pick">
          {(['off', 'hints', 'tutor', 'open'] as AiMode[]).map((m) => (
            <label key={m} className={p.mode === m ? 'mode-opt active' : 'mode-opt'}>
              <input type="radio" checked={p.mode === m} onChange={() => set({ mode: m })} /> {AI_MODE_LABELS[m]}
            </label>
          ))}
        </div>
        <div className="form-grid top-gap">
          <Field label="Tutor messages per assignment">
            <input type="number" min={1} max={500} value={p.maxMessages} onChange={(e) => set({ maxMessages: Number(e.target.value) })} />
          </Field>
          <Field label="Share of grade for using AI well (%)">
            <input type="number" min={0} max={100} value={p.aiWeight} onChange={(e) => set({ aiWeight: Number(e.target.value) })} />
          </Field>
        </div>
        <Field label="Topics the tutor won't discuss" hint="Separate with commas.">
          <input value={p.blockedTopics.join(', ')} onChange={(e) => set({ blockedTopics: e.target.value.split(',').map((x) => x.trimStart()) })} />
        </Field>
        <div className="field-label">Tools students can use</div>
        <div className="row wrap">
          {STUDENT_TOOLS.map((t) => (
            <label key={t} className="check">
              <input type="checkbox" checked={p.tools.includes(t)} onChange={(e) => set({ tools: e.target.checked ? [...p.tools, t] : p.tools.filter((x) => x !== t) })} /> {TOOL_LABELS[t]}
            </label>
          ))}
        </div>
        <div className="col top-gap">
          <label className="check">
            <input type="checkbox" checked={p.showThinking} onChange={(e) => set({ showThinking: e.target.checked })} /> Students show their thinking for each answer
          </label>
          <label className="check">
            <input type="checkbox" checked={p.oralCheck} onChange={(e) => set({ oralCheck: e.target.checked })} /> Oral check after turning work in
          </label>
          <label className="check">
            <input type="checkbox" checked={p.selfStudy} onChange={(e) => set({ selfStudy: e.target.checked })} /> Students can use the AI tutor outside assignments
          </label>
        </div>
        <Field label="Anything else from the school" hint="For example: how students should credit AI help.">
          <textarea rows={2} value={p.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <div className="row">
          <button
            className="primary"
            disabled={act.busy}
            onClick={() =>
              act.run(async () => {
                const r = await api<{ policy: Policy; text: string }>('PUT', '/school/ai-policy', { policy: p });
                setP(r.policy);
                setText(r.text);
                setSaved(true);
              })
            }
          >
            Save recommendation
          </button>
          {saved && <span className="muted small">Saved. Classes that follow the school now use this.</span>}
        </div>
        <Err msg={act.error} />
      </div>
      <div className="stack">
        <PolicyClasses classes={d.data?.classes ?? []} />
        <div className="card policy-doc">
          <div className="muted small">What students and parents see</div>
          <Md text={text} />
        </div>
      </div>
    </div>
  );
}

// ---------- staff guides ----------

export function GuidesPage({ guideId }: { guideId?: string }) {
  const g = useLoad<{ id: string; title: string; minutes: number; for: string; body: string }[]>('/guides');
  const [q, setQ] = useState('');
  if (!g.data) return <Loading page error={g.error} />;
  const open = g.data.find((x) => x.id === guideId);
  if (open)
    return (
      <div className="page narrow-page">
        <div className="muted small">
          <a href="#/guides">How-to guides</a>
        </div>
        <h1>{open.title}</h1>
        <div className="muted small">{open.minutes} minute read</div>
        <div className="card guide-body">
          <Md text={open.body} />
        </div>
      </div>
    );
  const shown = g.data.filter((x) => !q.trim() || `${x.title} ${x.body}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <h1>How-to guides</h1>
      <p className="muted">Short how-tos. Each one takes a few minutes.</p>
      <input aria-label="Search guides" className="search" placeholder="Search guides" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="grid cards top-gap">
        {shown.map((x) => (
          <a key={x.id} className="card guide-card" href={`#/guides/${x.id}`}>
            <strong>{x.title}</strong>
            <div className="muted small">
              {x.minutes} min · {x.for === 'admins' ? 'For admins' : 'For teachers'}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

// ---------- district ----------

interface DistrictSchool {
  id: string;
  name: string;
  students: number;
  teachers: number;
  classes: number;
  activePct: number;
  average: number | null;
  aiScore: number | null;
  messages7d: number;
  flaggedPct: number;
  missing14d: number;
  spendCents: number;
  days: number[];
  policy: AiMode;
}

function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const w = 140;
  const h = 32;
  const bw = w / values.length;
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Student tutor messages, last 14 days">
      {values.map((v, i) => (
        <rect key={i} x={i * bw + 1} width={bw - 2} y={h - (h * v) / max} height={(h * v) / max} rx={1.5} />
      ))}
    </svg>
  );
}

export function DistrictPage() {
  const d = useLoad<{ district: { name: string }; schools: DistrictSchool[] }>('/district');
  if (!d.data) return <Loading page error={d.error} />;
  const s = d.data.schools;
  const sum = (f: (x: DistrictSchool) => number) => s.reduce((t, x) => t + f(x), 0);
  const students = sum((x) => x.students);
  const weighted = (f: (x: DistrictSchool) => number | null) => {
    const ok = s.filter((x) => f(x) !== null && x.students);
    const n = ok.reduce((t, x) => t + x.students, 0);
    return n ? ok.reduce((t, x) => t + (f(x) ?? 0) * x.students, 0) / n : null;
  };
  return (
    <div className="page">
      <h1>{d.data.district.name}</h1>
      <p className="muted">Every school in the district at a glance. Numbers are for the last 7 days unless marked.</p>
      <div className="stats four">
        <div className="card stat">
          <div className="muted small">Schools · students</div>
          <div className="mid-num">
            {s.length} · {students.toLocaleString()}
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">Students active this week</div>
          <div className="mid-num">{pct(weighted((x) => x.activePct))}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Average grade (60 days)</div>
          <div className="mid-num">{pct(weighted((x) => x.average))}</div>
        </div>
        <div className="card stat">
          <div className="muted small">AI spend this month</div>
          <div className="mid-num">{money(sum((x) => x.spendCents))}</div>
        </div>
      </div>
      <Table>
        <thead>
          <tr>
            <th>School</th>
            <th>Students</th>
            <th>Active</th>
            <th>Average</th>
            <th>AI-use score</th>
            <th>Tutor messages, 14 days</th>
            <th>Answer-seeking</th>
            <th>Missing work (14 days)</th>
            <th>Default AI</th>
            <th>AI spend</th>
          </tr>
        </thead>
        <tbody>
          {s.map((x) => (
            <tr key={x.id}>
              <td>
                <strong>{x.name}</strong>
                <div className="muted small">
                  {x.teachers} staff · {x.classes} classes
                </div>
              </td>
              <td>{x.students}</td>
              <td>{pct(x.activePct)}</td>
              <td className="main">
                <Badge tone={tone(x.average)}>{pct(x.average)}</Badge>
              </td>
              <td>{x.aiScore === null ? '–' : Math.round(x.aiScore)}</td>
              <td>
                <div className="spark-cell">
                  <Spark values={x.days} />
                  <span className="muted small">{x.messages7d} this week</span>
                </div>
              </td>
              <td>
                <Badge tone={x.flaggedPct >= 15 ? 'bad' : x.flaggedPct >= 8 ? 'warn' : 'good'}>{pct(x.flaggedPct)}</Badge>
              </td>
              <td>{x.missing14d}</td>
              <td className="small">{AI_MODE_LABELS[x.policy]}</td>
              <td>{money(x.spendCents)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="muted small">“Answer-seeking” is the share of student tutor messages that asked for answers or tried to trick the tutor. The tutor refused all of them.</p>
    </div>
  );
}

// ---------- class list sync ----------

interface SyncChange {
  kind: string;
  classCode: string;
  className: string;
  studentEmail: string;
  studentName: string;
  detail: string;
}

export function SyncTab() {
  const d = useLoad<{
    kind: string;
    url: string;
    csv: string;
    auto: boolean;
    lastRunAt: string | null;
    classes: { id: string; name: string; sisCode: string; teacher: string; students: number }[];
    runs: { id: string; at: string; trigger: string; applied: boolean; summary: Record<string, number> }[];
  }>('/school/sync');
  const [kind, setKind] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [auto, setAuto] = useState<boolean | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ summary: Record<string, number>; changes: SyncChange[]; applied: boolean } | null>(null);
  const act = useAction();
  if (!d.data) return <Loading error={d.error} />;
  const cfg = { kind: kind ?? d.data.kind, url: url ?? d.data.url, csv: csv ?? d.data.csv, auto: auto ?? d.data.auto };
  const save = () => api('PUT', '/school/sync', cfg);
  const run = (apply: boolean) =>
    act.run(async () => {
      await save();
      const r = await api<{ summary: Record<string, number>; changes: SyncChange[] }>('POST', '/school/sync/run', { apply });
      setResult({ ...r, applied: apply });
      d.reload();
    });
  const KIND_LABEL: Record<string, string> = { create_student: 'New student', enroll: 'Add', unenroll: 'Remove', unknown_class: 'Unknown class', error: 'Problem' };
  const KIND_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'plain'> = { create_student: 'info', enroll: 'good', unenroll: 'warn', unknown_class: 'plain', error: 'bad' };
  return (
    <>
      <div className="card">
        <h3 className="no-margin">Class list sync</h3>
        <p className="muted small">
          Keep classes matched to your student information system. Export one row per student per class with a class code, the student's email and name (OneRoster and most school systems can do this). Only classes with a matching code below are changed. Students who leave a class keep their work.
        </p>
        <div className="chip-row">
          <button className={cfg.kind === 'url' ? 'pick active' : 'pick'} onClick={() => setKind('url')}>
            Nightly from a link
          </button>
          <button className={cfg.kind === 'paste' ? 'pick active' : 'pick'} onClick={() => setKind('paste')}>
            Paste an export
          </button>
        </div>
        {cfg.kind === 'url' ? (
          <Field label="Export link (https)" hint="TeachAID downloads it every night at 5 AM.">
            <input value={cfg.url} onChange={(e) => setUrl(e.target.value)} placeholder="https://sis.example.org/exports/enrolments.csv" />
          </Field>
        ) : (
          <Field label="Export (CSV)">
            <textarea rows={6} className="mono" value={cfg.csv} onChange={(e) => setCsv(e.target.value)} placeholder={'class_code,class_name,student_email,first_name,last_name\nSBI2D-01,Biology 10,ava@school.ca,Ava,Chen'} />
          </Field>
        )}
        <label className="check">
          <input type="checkbox" checked={cfg.auto} onChange={(e) => setAuto(e.target.checked)} /> Apply changes automatically every night
        </label>
        <div className="row top-gap">
          <button disabled={act.busy} onClick={() => run(false)}>
            Preview changes
          </button>
          <button className="primary" disabled={act.busy} onClick={() => run(true)}>
            Sync now
          </button>
          {d.data.lastRunAt && <span className="muted small">Last synced {fmtDate(d.data.lastRunAt)}</span>}
        </div>
        <Err msg={act.error} />
      </div>
      {result && (
        <div className="card">
          <div className="row between">
            <h3 className="no-margin">{result.applied ? 'Synced' : 'Preview: nothing changed yet'}</h3>
            <div className="row">
              <Badge tone="info">{result.summary.created} new students</Badge>
              <Badge tone="good">{result.summary.added} added</Badge>
              <Badge tone="warn">{result.summary.removed} removed</Badge>
              {!!result.summary.unknown && <Badge>{result.summary.unknown} unknown classes</Badge>}
              {!!result.summary.errors && <Badge tone="bad">{result.summary.errors} problems</Badge>}
            </div>
          </div>
          <Table className="compact top-gap">
            <tbody>
              {result.changes.slice(0, 200).map((ch, i) => (
                <tr key={i}>
                  <td>
                    <Badge tone={KIND_TONE[ch.kind]}>{KIND_LABEL[ch.kind] ?? ch.kind}</Badge>
                  </td>
                  <td>{ch.className || ch.classCode}</td>
                  <td>{ch.studentName}</td>
                  <td className="muted small">{ch.studentEmail}</td>
                  <td className="small">{ch.detail}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      <div className="card">
        <h3 className="no-margin">Class codes</h3>
        <p className="muted small">Set each class's code from the school system, for example SBI2D-01. Classes without a code are never changed by the sync.</p>
        <Table className="compact">
          <tbody>
            {d.data.classes.map((k) => (
              <tr key={k.id}>
                <td>
                  <strong>{k.name}</strong>
                  <div className="muted small">
                    {k.teacher} · {k.students} student{k.students === 1 ? '' : 's'}
                  </div>
                </td>
                <td>
                  <div className="row">
                    <input aria-label={`Course code for ${k.name}`} className="mono" style={{ width: 160 }} value={codes[k.id] ?? k.sisCode} onChange={(e) => setCodes({ ...codes, [k.id]: e.target.value.toUpperCase() })} placeholder="Code" />
                    {(codes[k.id] ?? k.sisCode) !== k.sisCode && (
                      <button onClick={() => act.run(async () => (await api('PUT', `/classes/${k.id}/sis-code`, { code: codes[k.id] }), d.reload()))}>Save</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      {d.data.runs.length > 0 && (
        <div className="card">
          <h3 className="no-margin">History</h3>
          <Table className="compact top-gap">
            <tbody>
              {d.data.runs.map((r) => (
                <tr key={r.id}>
                  <td className="small">{fmtDate(r.at)}</td>
                  <td className="small">{r.trigger}</td>
                  <td>{r.applied ? <Badge tone="good">Applied</Badge> : <Badge>Preview</Badge>}</td>
                  <td className="small">
                    {r.summary.created} new · {r.summary.added} added · {r.summary.removed} removed
                    {r.summary.errors ? ` · ${r.summary.errors} problems` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
