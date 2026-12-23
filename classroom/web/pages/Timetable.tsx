// The timetable: everyone's own week, and the administrator's page that builds it. Schools can run a normal week or a
// cycle of days, any number of periods, and classes that last all year or one part of it.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BellPeriod, SchoolTimetable, TimetableClass, TimetableDay, TimetableSlot, TimetableTerm } from '../../shared';
import { api, fmtDate, useLoad } from '../api';
import { Empty, Err, Field, Loading, sure, useAction, usePhone } from '../ui';

const clock = (t: string) => new Date(`2026-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** The time alone, for the grid, where the order of the rows already says morning or afternoon. */
const hours = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3, 5)}`;
const roomName = (r: string) => (/^\d+[A-Za-z]?$/.test(r) ? `Room ${r}` : r);
const overlaps = (a: { starts: string; ends: string }, b: { starts: string; ends: string }) => a.starts < b.ends && b.starts < a.ends;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Two classes only meet each other's times when they run in the same part of the year. */
const sameTerm = (a: string | null, b: string | null) => !a || !b || a === b;

interface GridProps {
  bells: BellPeriod[];
  days: TimetableDay[];
  slots: TimetableSlot[];
  today: number | null;
  /** What each class shows under its name, one thing on each line. */
  sub: (s: TimetableSlot) => string[];
  onPick?: (classId: string) => void;
}
function WeekGrid({ bells, days, slots, today, sub, onPick }: GridProps) {
  // Rows are the bell periods, plus any class that meets outside them.
  const rows = [...bells];
  for (const s of slots) if (!rows.some((b) => overlaps(b, s))) rows.push({ name: '', starts: s.starts, ends: s.ends, isBreak: false });
  rows.sort((a, b) => a.starts.localeCompare(b.starts));
  const phone = usePhone();
  const [picked, setDay] = useState<number | null>(null);
  const day = days.find((d) => d.day === (picked ?? today)) ?? days[0];
  const block = (s: TimetableSlot) => {
    const text = (
      <>
        <strong>{s.className}</strong>
        {sub(s).filter(Boolean).map((x) => (
          <span key={x} className="small">
            {x}
          </span>
        ))}
      </>
    );
    return onPick ? (
      <button key={s.classId + s.starts} className="week-class" onClick={() => onPick(s.classId)}>
        {text}
      </button>
    ) : (
      <div key={s.classId + s.starts} className="week-class">
        {text}
      </div>
    );
  };
  if (!day) return null;
  // A week does not fit across a phone, so it shows one day at a time.
  if (phone) {
    const list = slots.filter((s) => s.weekday === day.day).sort((a, b) => a.starts.localeCompare(b.starts));
    return (
      <div className="day-table">
        {days.length > 6 ? (
          <select aria-label="Day" value={day.day} onChange={(e) => setDay(Number(e.target.value))}>
            {days.map((d) => (
              <option key={d.day} value={d.day}>
                {d.label}
                {d.day === today ? ', today' : ''}
              </option>
            ))}
          </select>
        ) : (
          <div className="seg" role="group" aria-label="Day" style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}>
            {days.map((d) => (
              <button key={d.day} className={d === day ? 'active' : ''} aria-pressed={d === day} aria-label={d.label} onClick={() => setDay(d.day)}>
                {d.short}
              </button>
            ))}
          </div>
        )}
        {list.length === 0 && <Empty>No classes on {day.label}.</Empty>}
        {list.length > 0 && (
          <ul className="day-list">
            {list.map((s) => (
              <li key={s.classId + s.starts}>
                <span className="muted small">
                  {clock(s.starts)} to {clock(s.ends)}
                </span>
                {block(s)}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <div className="week-scroll" tabIndex={days.length > 6 ? 0 : undefined}>
      <div className="week-grid" style={{ gridTemplateColumns: `minmax(112px, 148px) repeat(${days.length}, minmax(${days.length > 6 ? 116 : 88}px, 1fr))` }}>
        <div />
        {days.map((d) => (
          <strong key={d.day} className={d.day === today ? 'week-day today' : 'week-day'}>
            {d.label}
            {d.day === today && <span className="small">Today</span>}
          </strong>
        ))}
        {rows.map((b) => {
          const here = (d: number) => slots.filter((s) => s.weekday === d && overlaps(s, b));
          const time = (
            <div key={b.starts} className="week-time">
              <strong>{b.name}</strong>
              <span className="muted small">
                {hours(b.starts)} to {hours(b.ends)}
              </span>
            </div>
          );
          if (b.isBreak && !days.some((d) => here(d.day).length)) return [time, <div key={`${b.starts}break`} className="week-break" />];
          return [
            time,
            ...days.map((d) => (
              <div key={`${b.starts}${d.day}`} className="week-cell">
                {here(d.day).map(block)}
              </div>
            )),
          ];
        })}
      </div>
    </div>
  );
}

function TermPick({ terms, value, onChange }: { terms: TimetableTerm[]; value: string; onChange: (id: string) => void }) {
  return (
    <select aria-label="Part of the year" className="auto-width" value={value} onChange={(e) => onChange(e.target.value)}>
      {terms.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  );
}
/** The part of the year it is now, or the next one. */
const termNow = (terms: TimetableTerm[]) => (terms.find((t) => t.endsOn >= localDay()) ?? terms[terms.length - 1])?.id ?? '';

export function TimetablePage({ staff }: { staff: boolean }) {
  const { data, error } = useLoad<{ bells: BellPeriod[]; slots: TimetableSlot[]; days: TimetableDay[]; terms: TimetableTerm[]; today: number | null; closed: string }>('/timetable');
  const [term, setTerm] = useState('');
  if (!data) return <Loading page error={error} />;
  const part = term || termNow(data.terms);
  const today = data.days.find((d) => d.day === data.today);
  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h1>My timetable</h1>
          {data.closed && <p className="muted no-margin">No school today: {data.closed}.</p>}
          {today && today.label.startsWith('Day ') && <p className="muted no-margin">Today is {today.label}.</p>}
        </div>
        {data.terms.length > 1 && <TermPick terms={data.terms} value={part} onChange={setTerm} />}
      </div>
      {data.slots.length === 0 ? (
        <Empty>No class times yet. The office or your teacher sets them.</Empty>
      ) : (
        <WeekGrid
          bells={data.bells}
          days={data.days}
          today={data.today}
          slots={data.slots.filter((s) => data.terms.length < 2 || sameTerm(s.termId, part))}
          sub={(s) => [staff ? '' : s.teacherName, roomName(s.room)]}
        />
      )}
    </div>
  );
}

// ---------- the administrator's timetable ----------
type FillResult = { slots: TimetableSlot[]; short: { name: string; missing: number }[]; classes: number };

export function SchoolTimetableTab() {
  const { data, error, reload } = useLoad<SchoolTimetable>('/school/timetable');
  const [by, setBy] = useState<'' | 'all' | 'grade' | 'teacher' | 'room'>('');
  const [who, setWho] = useState('');
  const [term, setTerm] = useState('');
  const [editing, setEditing] = useState('');
  const [filling, setFilling] = useState(false);
  const [plan, setPlan] = useState<(FillResult & { startOver: boolean }) | null>(null);
  if (!data) return <Loading error={error} />;
  const klass = new Map(data.classes.map((k) => [k.id, k]));
  // Every class at once is unreadable in a big school, so it opens on one grade.
  const grades = [...new Set(data.classes.flatMap((k) => (k.grade ? [String(k.grade)] : [])))].sort((a, b) => Number(a) - Number(b));
  const mode = by || (data.classes.length > 10 && grades.length > 1 ? 'grade' : 'all');
  const all = plan ? [...(plan.startOver ? [] : data.slots), ...plan.slots] : data.slots;
  const nameOf = (s: TimetableSlot) => (mode === 'teacher' ? s.teacherName : mode === 'room' ? s.room : String(klass.get(s.classId)?.grade ?? ''));
  const names = mode === 'grade' ? grades : [...new Set(all.map(nameOf).filter(Boolean))].sort();
  const pick = names.includes(who) ? who : (names[0] ?? '');
  const split = data.terms.length > 1 && data.classes.some((k) => k.termId);
  const part = term || termNow(data.terms);
  const shown = all.filter((s) => (mode === 'all' || nameOf(s) === pick) && (!split || sameTerm(s.termId, part)));
  const timed = new Set(data.slots.map((s) => s.classId));
  const untimed = data.classes.filter((k) => !timed.has(k.id));
  const done = () => (setEditing(''), reload());
  return (
    <div className="stack">
      {data.clashes.length > 0 && !plan && (
        <div className="alert bad" role="alert">
          <strong>{data.clashes.length === 1 ? 'One clash to fix' : `${data.clashes.length} clashes to fix`}</strong>
          <ul className="tight-list">
            {data.clashes.slice(0, 6).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {data.clashes.length > 6 && <span>And {data.clashes.length - 6} more.</span>}
        </div>
      )}
      <section className="card">
        <div className="row between wrap tt-bar">
          <div className="row wrap">
            <select aria-label="Show" className="auto-width" value={mode} onChange={(e) => (setBy(e.target.value as typeof by), setWho(''))}>
              <option value="all">Every class</option>
              {grades.length > 1 && <option value="grade">One grade</option>}
              <option value="teacher">One teacher</option>
              <option value="room">One room</option>
            </select>
            {mode !== 'all' && (
              <select aria-label="Which one" className="auto-width" value={pick} onChange={(e) => setWho(e.target.value)}>
                {names.map((n) => (
                  <option key={n} value={n}>
                    {mode === 'grade' ? `Grade ${n}` : n}
                  </option>
                ))}
              </select>
            )}
            {split && <TermPick terms={data.terms} value={part} onChange={setTerm} />}
          </div>
          {!plan && !filling && data.classes.length > 0 && data.bells.length > 0 && (
            <button className={untimed.length ? 'primary' : ''} onClick={() => (setEditing(''), setFilling(true))}>
              Fill the timetable for me
            </button>
          )}
        </div>
        {filling && <FillPanel data={data} onPlan={(p) => (setPlan(p), setFilling(false))} onClose={() => setFilling(false)} />}
        {plan && <PlanBar plan={plan} onDone={(saved) => (setPlan(null), saved && reload())} onAgain={() => (setPlan(null), setFilling(true))} />}
        {editing && !plan && <ClassTimes key={editing} data={data} classId={editing} onPick={setEditing} onDone={done} />}
        {untimed.length > 0 && !plan && !editing && !filling && (
          <div className="tt-untimed">
            <span className="muted small">{untimed.length === 1 ? 'One class has no times yet:' : `${untimed.length} classes have no times yet:`}</span>
            <div className="chips-row">
              {untimed.slice(0, 12).map((k) => (
                <button key={k.id} className="small-btn" onClick={() => setEditing(k.id)}>
                  {k.name}
                </button>
              ))}
              {untimed.length > 12 && <span className="muted small">and {untimed.length - 12} more</span>}
            </div>
          </div>
        )}
        {data.classes.length === 0 ? (
          <Empty>No classes yet. Add them below, or let teachers make their own.</Empty>
        ) : (
          <>
            {!plan && !editing && !filling && data.slots.length > 0 && <p className="muted small">Pick a class to change its times.</p>}
            <WeekGrid
              bells={data.bells}
              days={data.days}
              today={data.days.find((d) => d.label === data.todayIs)?.day ?? null}
              slots={shown}
              sub={(s) => [mode === 'teacher' ? '' : s.teacherName, mode === 'room' ? '' : roomName(s.room)]}
              onPick={plan ? undefined : (id) => (setFilling(false), setEditing(id))}
            />
          </>
        )}
      </section>
      <SetUp data={data} onSaved={reload} />
    </div>
  );
}

function FillPanel({ data, onPlan, onClose }: { data: SchoolTimetable; onPlan: (p: FillResult & { startOver: boolean }) => void; onClose: () => void }) {
  const [meets, setMeets] = useState(data.suggestedMeets);
  const [startOver, setStartOver] = useState(false);
  const a = useAction();
  const cycle = data.cycle.days > 0;
  const most = data.days.length;
  return (
    <div className="tt-panel" role="group" aria-label="Fill the timetable">
      <h3>Fill the timetable</h3>
      <p className="muted small">Nobody is put in two places at once: not a student, a teacher or a room. You see the plan before anything is saved.</p>
      <Field label={`Times each class meets ${cycle ? `in ${data.cycle.days} days` : 'every week'}`} hint={`${data.suggestedMeets} is the most that fits everyone.`}>
        <select className="auto-width" value={meets} onChange={(e) => setMeets(Number(e.target.value))}>
          {Array.from({ length: Math.max(most, meets) }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </Field>
      {data.slots.length > 0 && (
        <label className="check">
          <input type="checkbox" checked={startOver} onChange={(e) => setStartOver(e.target.checked)} /> Start over, instead of keeping the times already set
        </label>
      )}
      <Err msg={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => onPlan({ ...(await api<FillResult>('POST', '/school/timetable/fill', { meets, startOver })), startOver }))}>
          {a.busy ? 'Working it out…' : 'Show me a plan'}
        </button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function PlanBar({ plan, onDone, onAgain }: { plan: FillResult & { startOver: boolean }; onDone: (saved: boolean) => void; onAgain: () => void }) {
  const a = useAction();
  return (
    <div className="tt-panel" role="status">
      <h3>{plan.slots.length ? 'Here’s the plan. Nothing is saved yet.' : 'There’s nothing to add.'}</h3>
      <p className="muted small">
        {plan.slots.length > 0 && `${plan.classes === 1 ? 'One class gets' : `${plan.classes} classes get`} new times, with no clashes. `}
        {plan.short.length > 0 && `Not every time fits for ${plan.short.slice(0, 5).map((x) => x.name).join(', ')}${plan.short.length > 5 ? ` and ${plan.short.length - 5} more` : ''}. Try fewer times a week, or add a period.`}
        {!plan.slots.length && !plan.short.length && 'Every class already meets that often.'}
      </p>
      <Err msg={a.error} />
      <div className="row wrap">
        {plan.slots.length > 0 && (
          <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('POST', '/school/timetable/fill', { save: plan.slots, startOver: plan.startOver }), onDone(true)))}>
            Save this timetable
          </button>
        )}
        <button disabled={a.busy} onClick={onAgain}>
          Try again
        </button>
        <button className="link" disabled={a.busy} onClick={() => onDone(false)}>
          Discard
        </button>
      </div>
    </div>
  );
}

/** One class: tick the periods it meets, on each day. */
function ClassTimes({ data, classId, onPick, onDone }: { data: SchoolTimetable; classId: string; onPick: (id: string) => void; onDone: () => void }) {
  const k = data.classes.find((x) => x.id === classId)!;
  const mine = data.slots.filter((s) => s.classId === classId);
  const periods = data.bells.filter((b) => !b.isBreak);
  const [meets, setMeets] = useState(mine.map((s) => ({ day: s.weekday, starts: s.starts, ends: s.ends, room: s.room })));
  const [room, setRoom] = useState(mine[0]?.room ?? '');
  const [termId, setTermId] = useState(k.termId ?? '');
  const a = useAction();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Newer browsers hand back a promise here, which must not become the effect's clean-up.
    void box.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const busy = (day: number, b: BellPeriod) => data.slots.find((s) => s.classId !== classId && s.teacherId === k.teacherId && s.weekday === day && overlaps(s, b) && sameTerm(s.termId, termId || null));
  const at = (day: number, b: BellPeriod) => meets.find((m) => m.day === day && overlaps(m, b));
  const flip = (day: number, b: BellPeriod) => {
    const m = at(day, b);
    setMeets(m ? meets.filter((x) => x !== m) : [...meets, { day, starts: b.starts, ends: b.ends, room }]);
  };
  const other = meets.filter((m) => !periods.some((b) => overlaps(m, b)));
  if (!periods.length)
    return (
      <div className="tt-panel" ref={box}>
        <h3>First, set up the school day</h3>
        <p className="muted small">Classes meet in periods, and there are none yet. Add them below, under “The school day”.</p>
        <button onClick={onDone}>Close</button>
      </div>
    );
  return (
    <div className="tt-panel" ref={box} role="group" aria-label={`Times for ${k.name}`}>
      <h3>When does it meet?</h3>
      <div className="form-grid">
        <Field label="Class">
          <select value={classId} onChange={(e) => onPick(e.target.value)}>
            {data.classes.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}, {x.teacherName}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Room">
          <input list="rooms" value={room} onChange={(e) => (setRoom(e.target.value), setMeets(meets.map((m) => ({ ...m, room: e.target.value }))))} />
        </Field>
        {data.terms.length > 1 && (
          <Field label="Runs">
            <select value={termId} onChange={(e) => setTermId(e.target.value)}>
              <option value="">All year</option>
              {data.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <datalist id="rooms">
        {[...new Set(data.slots.map((s) => s.room).filter(Boolean))].map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      <div className="week-scroll">
        <table className="keep tick-grid">
          <thead>
            <tr>
              <th>Period</th>
              {data.days.map((d) => (
                <th key={d.day}>{d.short}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {periods.map((b) => (
              <tr key={b.starts}>
                <th scope="row">
                  {b.name}
                  <span className="muted small block normal">
                    {clock(b.starts).split(' ')[0]}
                    <span className="wide-only"> {clock(b.starts).split(' ').slice(1).join(' ')}</span>
                  </span>
                </th>
                {data.days.map((d) => {
                  const taken = busy(d.day, b);
                  return (
                    <td key={d.day}>
                      <label className="tick" title={taken ? `${k.teacherName} teaches ${taken.className} then` : undefined}>
                        <input type="checkbox" checked={!!at(d.day, b)} aria-label={`${d.label}, ${b.name}${taken ? `, ${k.teacherName} teaches ${taken.className} then` : ''}`} onChange={() => flip(d.day, b)} />
                        {taken && <span className="small muted">Busy</span>}
                      </label>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.slots.some((s) => s.teacherId === k.teacherId && s.classId !== classId) && <p className="muted small">Busy means {k.teacherName} teaches another class then.</p>}
      {other.map((m) => (
        <div key={`${m.day}${m.starts}`} className="row wrap">
          Also {data.days.find((d) => d.day === m.day)?.label ?? 'on a day that is gone'}, {clock(m.starts)} to {clock(m.ends)}
          <button className="link" onClick={() => setMeets(meets.filter((x) => x !== m))}>
            Remove
          </button>
        </div>
      ))}
      <Err msg={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('PUT', `/school/timetable/${classId}`, { meets, termId: termId || null }), onDone()))}>
          Save times
        </button>
        <button onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

// ---------- setting up the year ----------
function Fold({ title, now, children }: { title: string; now: string; children: ReactNode }) {
  return (
    <details className="setup-fold">
      <summary>
        <strong>{title}</strong>
        <span className="muted small">{now}</span>
      </summary>
      <div className="setup-body">{children}</div>
    </details>
  );
}

function SetUp({ data, onSaved }: { data: SchoolTimetable; onSaved: () => void }) {
  const periods = data.bells.filter((b) => !b.isBreak).length;
  const coming = data.closures.filter((x) => x.endsOn >= localDay());
  return (
    <section className="card">
      <h3>How your school runs</h3>
      <Fold title="The year" now={data.terms.length ? data.terms.map((t) => t.name).join(', ') : 'Not set yet'}>
        <YearSetup key={JSON.stringify(data.terms)} terms={data.terms} onSaved={onSaved} />
      </Fold>
      <Fold title="The week" now={data.cycle.days ? `${data.cycle.days}-day cycle${data.todayIs ? `, today is ${data.todayIs}` : ''}` : 'Monday to Friday'}>
        <CycleSetup key={JSON.stringify(data.cycle)} cycle={data.cycle} used={data.slots.length > 0} onSaved={onSaved} />
      </Fold>
      <Fold title="The school day" now={periods ? `${periods} period${periods === 1 ? '' : 's'}, ${clock(data.bells[0]!.starts)} to ${clock(data.bells[data.bells.length - 1]!.ends)}` : 'Not set yet'}>
        <BellSetup key={JSON.stringify(data.bells)} bells={data.bells} onSaved={onSaved} />
      </Fold>
      <Fold title="Days with no school" now={coming.length ? `Next: ${coming[0]!.name}, ${fmtDay(coming[0]!.startsOn)}` : 'None coming up'}>
        <ClosureSetup key={JSON.stringify(data.closures)} closures={data.closures} onSaved={onSaved} />
      </Fold>
      <Fold title="Add classes" now={`${data.classes.length} so far`}>
        <AddClasses teachers={data.teachers} terms={data.terms} classes={data.classes} onSaved={onSaved} />
      </Fold>
    </section>
  );
}
const fmtDay = (d: string) => fmtDate(`${d}T12:00:00`).split(',').slice(0, 2).join(',');

const SPLITS = [
  { n: 1, label: 'One full year', name: () => 'Full year' },
  { n: 2, label: 'Two semesters', name: (i: number) => `Semester ${i + 1}` },
  { n: 3, label: 'Three terms', name: (i: number) => `Term ${i + 1}` },
  { n: 4, label: 'Four quarters', name: (i: number) => `Quarter ${i + 1}` },
];
type TermDraft = { id?: string; name: string; startsOn: string; endsOn: string };

function YearSetup({ terms, onSaved }: { terms: TimetableTerm[]; onSaved: () => void }) {
  const [list, setList] = useState<TermDraft[]>(terms);
  const a = useAction();
  const year = new Date().getMonth() >= 6 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const first = list[0]?.startsOn || `${year}-09-08`;
  const last = list[list.length - 1]?.endsOn || `${year + 1}-06-25`;
  const splitInto = (n: number) => {
    const s = SPLITS.find((x) => x.n === n)!;
    const days = Math.round((Date.parse(last) - Date.parse(first)) / 864e5) + 1;
    // The parts that stay keep their id, so marks already saved for them stay too.
    setList(Array.from({ length: n }, (_, i) => ({ id: list[i]?.id, name: s.name(i), startsOn: addDays(first, Math.round((days * i) / n)), endsOn: i === n - 1 ? last : addDays(first, Math.round((days * (i + 1)) / n) - 1) })));
  };
  const save = () => a.run(async () => (await api('PUT', '/school/marks', { terms: list }), onSaved()));
  const gone = terms.filter((t) => !list.some((x) => x.id === t.id));
  return (
    <>
      <p className="muted small">Report cards follow these parts. A class can run all year or in just one of them.</p>
      <div className="chips-row">
        {SPLITS.map((s) => (
          <button key={s.n} aria-pressed={list.length === s.n && list.every((t, i) => t.name === s.name(i))} onClick={() => splitInto(s.n)}>
            {s.label}
          </button>
        ))}
      </div>
      {list.map((t, i) => (
        <div key={i} className="setup-row three">
          <input aria-label={`Name of part ${i + 1}`} value={t.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input type="date" aria-label={`First day of ${t.name || 'this part'}`} value={t.startsOn} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, startsOn: e.target.value } : x)))} />
          <input type="date" aria-label={`Last day of ${t.name || 'this part'}`} value={t.endsOn} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, endsOn: e.target.value } : x)))} />
          <button className="link danger" onClick={() => setList(list.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <Err msg={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={() => (gone.length ? sure(`This removes ${gone.map((t) => t.name).join(' and ')}. Final marks teachers typed in for ${gone.length === 1 ? 'it' : 'them'} are deleted, and classes that ran only then run all year.`, 'Save the year', save) : void save())}>
          Save the year
        </button>
        <button onClick={() => setList([...list, { name: '', startsOn: '', endsOn: '' }])}>Add a part</button>
      </div>
    </>
  );
}

function CycleSetup({ cycle, used, onSaved }: { cycle: SchoolTimetable['cycle']; used: boolean; onSaved: () => void }) {
  const [days, setDays] = useState(cycle.days);
  const [start, setStart] = useState(cycle.start || localDay());
  const a = useAction();
  const save = () => a.run(async () => (await api('PUT', '/school/calendar', { cycleDays: days, cycleStart: start }), onSaved()));
  return (
    <>
      <div className="col">
        <label className="check">
          <input type="radio" name="cycle" checked={!days} onChange={() => setDays(0)} /> The same every week, Monday to Friday
        </label>
        <label className="check">
          <input type="radio" name="cycle" checked={days > 0} onChange={() => setDays(cycle.days || 6)} /> A cycle of days, such as Day 1 to Day 6
        </label>
      </div>
      {days > 0 && (
        <>
          <div className="form-grid">
            <Field label="Days in the cycle">
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </Field>
            <Field label="A date that is Day 1">
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
          </div>
          <p className="muted small">Weekends and days with no school don’t use up a day. If Friday is Day 3, Monday is Day 4.</p>
        </>
      )}
      <Err msg={a.error} />
      <button className="primary" disabled={a.busy} onClick={() => (used && days !== cycle.days ? sure('Class times stay on the day numbers they have now: Monday becomes Day 1, and so on. Check them after you change this.', 'Save the week', save) : void save())}>
        Save the week
      </button>
    </>
  );
}

function BellSetup({ bells, onSaved }: { bells: BellPeriod[]; onSaved: () => void }) {
  const [list, setList] = useState(bells);
  const [g, setG] = useState({ first: bells[0]?.starts ?? '08:30', count: 5, length: 60, gap: 5, lunchAfter: 2, lunch: 45 });
  const [quick, setQuick] = useState(!bells.length);
  const a = useAction();
  const make = () => {
    const out: BellPeriod[] = [];
    let t = toMin(g.first);
    for (let i = 1; i <= g.count; i++) {
      out.push({ name: `Period ${i}`, starts: toTime(t), ends: toTime(t + g.length), isBreak: false });
      t += g.length;
      if (i === g.lunchAfter && g.lunch > 0) {
        out.push({ name: 'Lunch', starts: toTime(t), ends: toTime(t + g.lunch), isBreak: true });
        t += g.lunch;
      } else t += g.gap;
    }
    if (t >= 24 * 60) return;
    setList(out);
    setQuick(false);
  };
  const set = (i: number, patch: Partial<BellPeriod>) => setList(list.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const num = (key: 'count' | 'length' | 'gap' | 'lunchAfter' | 'lunch', label: string, min: number, max: number) => (
    <Field label={label}>
      <input type="number" min={min} max={max} value={g[key]} onChange={(e) => setG({ ...g, [key]: Math.max(min, Math.min(max, Math.round(Number(e.target.value)))) })} />
    </Field>
  );
  return (
    <>
      {quick ? (
        <div className="tt-panel">
          <div className="form-grid">
            <Field label="First bell">
              <input type="time" value={g.first} onChange={(e) => e.target.value && setG({ ...g, first: e.target.value })} />
            </Field>
            {num('count', 'Periods', 1, 14)}
            {num('length', 'Minutes in each', 10, 240)}
            {num('gap', 'Minutes between', 0, 30)}
            {num('lunchAfter', 'Lunch after period', 0, 14)}
            {num('lunch', 'Minutes for lunch', 0, 120)}
          </div>
          <div className="row">
            <button className="primary" onClick={make}>
              Make the periods
            </button>
            {list.length > 0 && <button onClick={() => setQuick(false)}>Cancel</button>}
          </div>
        </div>
      ) : (
        <p className="muted small">
          Classes move with their period when you change its time.{' '}
          <button className="link" onClick={() => setQuick(true)}>
            Make a new set of periods
          </button>
        </p>
      )}
      {!quick &&
        list.map((b, i) => (
          <div key={i} className="setup-row four">
            <input aria-label={`Name of period ${i + 1}`} value={b.name} onChange={(e) => set(i, { name: e.target.value })} />
            <input type="time" aria-label={`${b.name} starts`} value={b.starts} onChange={(e) => set(i, { starts: e.target.value })} />
            <input type="time" aria-label={`${b.name} ends`} value={b.ends} onChange={(e) => set(i, { ends: e.target.value })} />
            <label className="check">
              <input type="checkbox" checked={b.isBreak} onChange={(e) => set(i, { isBreak: e.target.checked })} /> Break
            </label>
            <button className="link danger" onClick={() => setList(list.filter((_, n) => n !== i))}>
              Remove
            </button>
          </div>
        ))}
      <Err msg={a.error} />
      {!quick && (
        <div className="row">
          <button className="primary" disabled={a.busy} onClick={() => void a.run(async () => (await api('PUT', '/school/bells', { bells: list }), onSaved()))}>
            Save the school day
          </button>
          <button
            onClick={() => {
              const end = toMin(list[list.length - 1]?.ends ?? '08:25') + 5;
              setList([...list, { name: `Period ${list.filter((b) => !b.isBreak).length + 1}`, starts: toTime(Math.min(end, 1380)), ends: toTime(Math.min(end + 60, 1439)), isBreak: false }]);
            }}
          >
            Add a period
          </button>
        </div>
      )}
    </>
  );
}

function ClosureSetup({ closures, onSaved }: { closures: SchoolTimetable['closures']; onSaved: () => void }) {
  const [list, setList] = useState(closures.map(({ name, startsOn, endsOn }) => ({ name, startsOn, endsOn })));
  const a = useAction();
  const set = (i: number, patch: Partial<(typeof list)[number]>) => setList(list.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  return (
    <>
      <p className="muted small">Holidays, breaks and staff days. They show on everyone’s calendar, and nobody is marked absent.</p>
      {list.map((x, i) => (
        <div key={i} className="setup-row three">
          <input aria-label={`Name of day off ${i + 1}`} placeholder="Winter break" value={x.name} onChange={(e) => set(i, { name: e.target.value })} />
          <input type="date" aria-label={`First day of ${x.name || 'this day off'}`} value={x.startsOn} onChange={(e) => set(i, { startsOn: e.target.value, endsOn: x.endsOn && x.endsOn >= e.target.value ? x.endsOn : e.target.value })} />
          <input type="date" aria-label={`Last day of ${x.name || 'this day off'}`} value={x.endsOn} onChange={(e) => set(i, { endsOn: e.target.value })} />
          <button className="link danger" onClick={() => setList(list.filter((_, n) => n !== i))}>
            Remove
          </button>
        </div>
      ))}
      <Err msg={a.error} />
      <div className="row">
        <button className={list.length ? 'primary' : ''} disabled={a.busy || (!list.length && !closures.length)} onClick={() => void a.run(async () => (await api('PUT', '/school/calendar', { closures: list }), onSaved()))}>
          Save days off
        </button>
        <button onClick={() => setList([...list, { name: '', startsOn: '', endsOn: '' }])}>Add a day off</button>
      </div>
    </>
  );
}

function AddClasses({ teachers, terms, classes, onSaved }: { teachers: SchoolTimetable['teachers']; terms: TimetableTerm[]; classes: TimetableClass[]; onSaved: () => void }) {
  const [f, setF] = useState({ names: '', subject: '', teacherId: teachers[0]?.id ?? '', termId: '' });
  const [made, setMade] = useState(0);
  const a = useAction();
  return (
    <>
      <Field label="Class names" hint="One on each line. Put the grade in the name, such as Grade 9 English.">
        <textarea rows={4} value={f.names} onChange={(e) => (setMade(0), setF({ ...f, names: e.target.value }))} />
      </Field>
      <div className="form-grid">
        <Field label="Teacher">
          <select value={f.teacherId} onChange={(e) => setF({ ...f, teacherId: e.target.value })}>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Subject">
          <input list="subjects" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
        </Field>
        {terms.length > 1 && (
          <Field label="Runs">
            <select value={f.termId} onChange={(e) => setF({ ...f, termId: e.target.value })}>
              <option value="">All year</option>
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <datalist id="subjects">
        {[...new Set(classes.map((k) => k.subject).filter(Boolean))].map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <Err msg={a.error} />
      <div className="row">
        <button
          className="primary"
          disabled={a.busy || !f.names.trim() || !f.teacherId}
          onClick={() =>
            void a.run(async () => {
              const r = await api<{ classes: unknown[] }>('POST', '/school/classes', { ...f, termId: f.termId || null });
              setF({ ...f, names: '' });
              setMade(r.classes.length);
              onSaved();
            })
          }
        >
          Add classes
        </button>
        {made > 0 && <span className="ok small">{made === 1 ? 'Class added.' : `${made} classes added.`}</span>}
      </div>
    </>
  );
}
