import { useEffect, useRef, useState } from 'react';
import type { CurriculumView, TodayPeriod } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Md, useAction } from '../ui';
import { SkillTags } from './Learning';

const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const fmtLong = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const fmtShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const time = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const weekday = (d: string) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** Today's periods for a teacher or student, with the lesson, work due and (for teachers) who is away. */
export function TodayCard({ staff }: { staff: boolean }) {
  const { data } = useLoad<{ date: string; periods: TodayPeriod[] }>('/me/today');
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return null;
  return (
    <div className="card today-card">
      <div className="row between">
        <h3 className="no-margin">Today · {fmtLong(data.date)}</h3>
        {staff && <span className="muted small">{data.periods.length ? `${data.periods.length} periods` : ''}</span>}
      </div>
      {data.periods.length === 0 ? (
        <p className="muted small">No classes on the timetable today.</p>
      ) : (
        <div className="periods">
          {data.periods.map((p) => (
            <div key={`${p.classId}${p.starts}`} className="period">
              <div className="period-time">
                <strong>{time(p.starts)}</strong>
                <span className="muted small">{time(p.ends)}</span>
              </div>
              <div className="period-body">
                <div className="row between wrap">
                  <div>
                    <a href={`#/class/${p.classId}`}>
                      <strong>{p.className}</strong>
                    </a>
                    {p.room && <span className="muted small"> · Room {p.room}</span>}
                    {p.role === 'sub' && <Badge tone="info">You're covering</Badge>}
                    {p.role === 'co' && <Badge>Co-teaching</Badge>}
                  </div>
                  {staff && (
                    <div className="row">
                      {p.attendanceTaken ? (
                        <Badge tone={p.absent.length ? 'warn' : 'good'}>{p.absent.length ? `${p.absent.length} absent` : 'All here'}</Badge>
                      ) : (
                        <button className="small primary" onClick={() => go(`class/${p.classId}/attendance`)}>
                          Take attendance
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {p.lesson ? (
                  <div className="small">
                    Lesson: <strong>{p.lesson.title}</strong>{' '}
                    {staff && p.lesson.plan && (
                      <button className="link small" onClick={() => setOpen(open === p.classId ? null : p.classId)}>
                        {open === p.classId ? 'Hide plan' : 'Show plan'}
                      </button>
                    )}
                  </div>
                ) : (
                  staff && (
                    <div className="small muted">
                      No lesson planned. <a href={`#/class/${p.classId}/lessons`}>Plan one</a>
                    </div>
                  )
                )}
                {open === p.classId && p.lesson && (
                  <div className="lesson-plan">
                    <Md text={p.lesson.plan} />
                    <FileList files={p.lesson.files} />
                  </div>
                )}
                {p.due.length > 0 && (
                  <div className="small">
                    Due today:{' '}
                    {p.due.map((d, i) => (
                      <span key={d.id}>
                        {i > 0 && ', '}
                        <a href={`#/assignment/${d.id}`}>{d.title}</a>
                      </span>
                    ))}
                  </div>
                )}
                {staff && p.absent.length > 0 && <div className="small muted">Away: {p.absent.join(', ')}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FileList({ files, onRemove }: { files: { id: string; name: string; url: string }[]; onRemove?: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <ul className="plain files">
      {files.map((f) => (
        <li key={f.id}>
          <a href={f.url} target="_blank" rel="noreferrer" download={f.url.startsWith('data:') ? f.name : undefined}>
            {f.name}
          </a>
          {onRemove && (
            <button className="link danger small" onClick={() => onRemove(f.id)}>
              Remove
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

type Status = 'present' | 'late' | 'absent' | 'excused';
const NEXT: Record<Status, Status> = { present: 'absent', absent: 'late', late: 'excused', excused: 'present' };
const LABEL: Record<Status, string> = { present: 'Present', absent: 'Absent', late: 'Late', excused: 'Excused' };

/** Attendance in two taps: everyone starts present; tap a name to mark them away, then save. */
export function AttendanceTab({ classId }: { classId: string }) {
  const [date, setDate] = useState<string | null>(null);
  const { data, error, reload } = useLoad<{ date: string; period: { starts: string; ends: string; room: string } | null; taken: boolean; students: { id: string; name: string; status: Status | null; note: string }[] }>(
    `/classes/${classId}/attendance${date ? `?date=${date}` : ''}`,
  );
  const [marks, setMarks] = useState<Record<string, Status>>({});
  const [saved, setSaved] = useState('');
  const a = useAction();
  useEffect(() => {
    if (data) setMarks(Object.fromEntries(data.students.map((s) => [s.id, s.status ?? 'present'])));
  }, [data]);
  useEffect(() => setSaved(''), [date]);
  if (!data) return <Err msg={error} />;
  const count = (s: Status) => Object.values(marks).filter((x) => x === s).length;
  return (
    <div>
      <div className="row between wrap toolbar">
        <div className="row">
          <button onClick={() => setDate(addDays(data.date, -1))}>←</button>
          <input type="date" value={data.date} onChange={(e) => setDate(e.target.value)} />
          <button onClick={() => setDate(addDays(data.date, 1))}>→</button>
          <span className="muted small">
            {fmtLong(data.date)}
            {data.period ? ` · ${time(data.period.starts)} to ${time(data.period.ends)}${data.period.room ? `, room ${data.period.room}` : ''}` : ''}
          </span>
        </div>
        <div className="row">
          {data.taken ? <Badge tone="good">Taken</Badge> : <Badge tone="warn">Not taken yet</Badge>}
          <span className="small">
            {count('present')} present · {count('absent')} absent · {count('late')} late · {count('excused')} excused
          </span>
        </div>
      </div>
      <p className="muted small">Everyone starts as present. Tap a student to change them: absent, late, excused, then back to present. Parents of absent students are told when you save, and so is the office.</p>
      <div className="attendance-grid">
        {data.students.map((s) => {
          const st = marks[s.id] ?? 'present';
          return (
            <button key={s.id} className={`att ${st}`} onClick={() => (setMarks({ ...marks, [s.id]: NEXT[st] }), setSaved(''))}>
              <span className="att-name">{s.name}</span>
              <span className="att-status">{LABEL[st]}</span>
            </button>
          );
        })}
      </div>
      {data.students.length === 0 && <Empty>No students in this class yet.</Empty>}
      <Err msg={a.error} />
      <div className="row sticky-actions">
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              const out = await api<{ absent: number }>('PUT', `/classes/${classId}/attendance`, { date: data.date, marks: Object.fromEntries(Object.entries(marks).map(([k, v]) => [k, { status: v }])) });
              setSaved(out.absent ? `Saved. ${out.absent} absent; their parents and the office were told.` : 'Saved. Everyone is here.');
              reload();
            })
          }
        >
          Save attendance
        </button>
        <button onClick={() => setMarks(Object.fromEntries(data.students.map((s) => [s.id, 'present' as Status])))}>Everyone present</button>
        {saved && <span className="ok small">{saved}</span>}
      </div>
    </div>
  );
}

type Lesson = { id: string; date: string; title: string; plan: string; codes: string[]; files: { id: string; name: string; url: string }[] };

/** Day-by-day lesson plans for the class days on the timetable, with files and curriculum links. */
export function LessonsTab({ classId }: { classId: string }) {
  const [from, setFrom] = useState<string | null>(null);
  const { data, error, reload } = useLoad<{ from: string; to: string; days: number[]; lessons: Lesson[] }>(`/classes/${classId}/lessons${from ? `?from=${from}` : ''}`);
  const cur = useLoad<{ curriculum: CurriculumView | null }>(`/classes/${classId}/curriculum`);
  const [edit, setEdit] = useState<(Omit<Lesson, 'id' | 'files'> & { id?: string; files: Lesson['files'] }) | null>(null);
  const [showTimes, setShowTimes] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const a = useAction();
  if (!data) return <Err msg={error} />;
  const classDays = data.days.length ? [...new Set(data.days)] : [1, 2, 3, 4, 5];
  const dates: string[] = [];
  for (let d = data.from; d <= data.to; d = addDays(d, 1)) if (classDays.includes(weekday(d))) dates.push(d);
  const byDate = new Map(data.lessons.map((l) => [l.date, l]));
  const today = new Date().toLocaleDateString('en-CA');
  const save = () =>
    a.run(async () => {
      const l = await api<Lesson>('PUT', `/classes/${classId}/lessons/${edit!.date}`, { title: edit!.title, plan: edit!.plan, codes: edit!.codes });
      setEdit({ ...edit!, id: l.id, files: l.files });
      reload();
    });
  return (
    <div>
      <div className="row between wrap toolbar">
        <div className="row">
          <button onClick={() => setFrom(addDays(data.from, -14))}>← Earlier</button>
          <span className="muted small">
            {fmtShort(data.from)} to {fmtShort(data.to)}
          </span>
          <button onClick={() => setFrom(addDays(data.from, 14))}>Later →</button>
        </div>
        <button onClick={() => setShowTimes((v) => !v)}>{showTimes ? 'Close class times' : 'Class times'}</button>
      </div>
      {showTimes && <PeriodsEditor classId={classId} onSaved={() => (setShowTimes(false), reload())} />}
      <div className="lessons-layout">
        <div className="lesson-days">
          {dates.map((d) => {
            const l = byDate.get(d);
            return (
              <button
                key={d}
                className={`lesson-day ${edit?.date === d ? 'active' : ''} ${d === today ? 'today' : ''} ${d < today ? 'past' : ''}`}
                onClick={() => setEdit(l ? { ...l } : { date: d, title: '', plan: '', codes: [], files: [] })}
              >
                <span className="lesson-date">{fmtShort(d)}</span>
                <span className={l ? 'lesson-title' : 'lesson-title muted'}>{l ? l.title : 'Add a lesson'}</span>
                {l && l.files.length > 0 && <span className="muted small">{l.files.length} file{l.files.length > 1 ? 's' : ''}</span>}
              </button>
            );
          })}
        </div>
        <div className="card lesson-edit">
          {!edit ? (
            <p className="muted">Pick a day to plan its lesson. Substitutes see the plan for their day.</p>
          ) : (
            <>
              <h3>{fmtLong(edit.date)}</h3>
              <Field label="Lesson title">
                <input value={edit.title} placeholder="e.g. Factoring trinomials" onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
              </Field>
              <Field label="Plan" hint="What happens, in order. A substitute should be able to follow it.">
                <textarea rows={8} value={edit.plan} placeholder={'1. Warm-up (10 min)\n2. Lesson (20 min)\n3. Practice (25 min)\n4. Exit ticket (5 min)'} onChange={(e) => setEdit({ ...edit, plan: e.target.value })} />
              </Field>
              {cur.data?.curriculum && <SkillTags exps={cur.data.curriculum.expectations} value={edit.codes} onChange={(codes) => setEdit({ ...edit, codes })} />}
              <div className="row">
                <button className="primary" disabled={a.busy || !edit.title.trim()} onClick={save}>
                  Save lesson
                </button>
                {edit.id && (
                  <button
                    className="link danger"
                    onClick={() =>
                      a.run(async () => {
                        await api('DELETE', `/classes/${classId}/lessons/${edit.date}`);
                        setEdit(null);
                        reload();
                      })
                    }
                  >
                    Delete
                  </button>
                )}
              </div>
              {edit.id && (
                <>
                  <h4>Files</h4>
                  <FileList
                    files={edit.files}
                    onRemove={(id) =>
                      void a.run(async () => {
                        await api('DELETE', `/lesson-files/${id}`);
                        setEdit({ ...edit, files: edit.files.filter((f) => f.id !== id) });
                        reload();
                      })
                    }
                  />
                  <div className="row">
                    <button onClick={() => file.current?.click()}>Attach a file</button>
                    <button
                      onClick={() => {
                        const url = prompt('Link to a page, video or document');
                        if (url)
                          void a.run(async () => {
                            const { id } = await api<{ id: string }>('POST', `/lessons/${edit.id}/files`, { name: url.replace(/^https?:\/\//, '').slice(0, 60), url });
                            setEdit({ ...edit, files: [...edit.files, { id, name: url.replace(/^https?:\/\//, '').slice(0, 60), url }] });
                            reload();
                          });
                      }}
                    >
                      Add a link
                    </button>
                    <input
                      ref={file}
                      type="file"
                      hidden
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        if (f.size > 2_000_000) return a.setError('Files can be up to 2 MB here. Add a link for bigger files.');
                        const url = await new Promise<string>((res) => {
                          const r = new FileReader();
                          r.onload = () => res(String(r.result));
                          r.readAsDataURL(f);
                        });
                        void a.run(async () => {
                          const { id } = await api<{ id: string }>('POST', `/lessons/${edit.id}/files`, { name: f.name, url });
                          setEdit({ ...edit, files: [...edit.files, { id, name: f.name, url }] });
                          reload();
                        });
                      }}
                    />
                  </div>
                </>
              )}
              <Err msg={a.error} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function PeriodsEditor({ classId, onSaved }: { classId: string; onSaved: () => void }) {
  const { data } = useLoad<{ weekday: number; starts: string; ends: string; room: string }[]>(`/classes/${classId}/periods`);
  const [rows, setRows] = useState<{ weekday: number; starts: string; ends: string; room: string }[]>([]);
  const a = useAction();
  useEffect(() => {
    if (data) setRows(data.length ? data : [1, 2, 3, 4, 5].map((weekday) => ({ weekday, starts: '09:00', ends: '10:15', room: '' })));
  }, [data]);
  return (
    <div className="card">
      <h3>Class times</h3>
      <p className="muted small">When this class meets. These fill in the timetable, the Today view and the lesson planner.</p>
      {rows.map((r, i) => (
        <div key={i} className="row period-row">
          <select value={r.weekday} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)))}>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {DAY[d]}
              </option>
            ))}
          </select>
          <input type="time" value={r.starts} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, starts: e.target.value } : x)))} />
          <input type="time" value={r.ends} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, ends: e.target.value } : x)))} />
          <input placeholder="Room" value={r.room} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, room: e.target.value } : x)))} />
          <button className="link danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button className="link" onClick={() => setRows([...rows, { weekday: 1, starts: '09:00', ends: '10:15', room: rows[0]?.room ?? '' }])}>
        Add a time
      </button>
      <Err msg={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={() => a.run(async () => (await api('PUT', `/classes/${classId}/periods`, { periods: rows }), onSaved()))}>
          Save class times
        </button>
      </div>
    </div>
  );
}

/** Owner, co-teachers and substitutes of a class. */
export function TeachersCard({ classId, canManage }: { classId: string; canManage: boolean }) {
  const { data, reload } = useLoad<{ id: string; name: string; email: string; role: string; until: string | null }[]>(`/classes/${classId}/teachers`);
  const [f, setF] = useState({ email: '', role: 'co', date: new Date().toLocaleDateString('en-CA') });
  const a = useAction();
  return (
    <div className="card">
      <h3>Teachers</h3>
      <ul className="plain">
        {(data ?? []).map((t) => (
          <li key={t.id} className="row between">
            <span>
              {t.name} <span className="muted small">· {t.email}</span>{' '}
              {t.role === 'owner' ? <Badge>Owner</Badge> : t.role === 'co' ? <Badge tone="info">Co-teacher</Badge> : <Badge tone="warn">Substitute on {fmtShort(t.until!)}</Badge>}
            </span>
            {canManage && t.role !== 'owner' && (
              <button className="link danger small" onClick={() => a.run(async () => (await api('DELETE', `/classes/${classId}/teachers/${t.id}`), reload()))}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <div className="row wrap">
          <input placeholder="Teacher's email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="co">Co-teacher</option>
            <option value="sub">Substitute for one day</option>
          </select>
          {f.role === 'sub' && <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />}
          <button className="primary" disabled={!f.email.trim() || a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/teachers`, f), setF({ ...f, email: '' }), reload()))}>
            Add
          </button>
        </div>
      )}
      <Err msg={a.error} />
      <p className="muted small">Co-teachers can do everything in the class. A substitute sees the class only on their day, with that day's lesson plan, the class list and attendance.</p>
    </div>
  );
}

/** What a substitute sees for the day: the plan, files, class list and attendance. */
export function SubTodayTab({ classId }: { classId: string }) {
  const { data } = useLoad<{ date: string; periods: TodayPeriod[] }>('/me/today');
  const p = data?.periods.find((x) => x.classId === classId);
  return (
    <div>
      <div className="notice">You're covering this class today. Everything you need is below; it disappears from your account tomorrow.</div>
      {!data ? null : !p ? (
        <Empty>This class doesn't meet today.</Empty>
      ) : (
        <div className="card">
          <h3>
            {time(p.starts)} to {time(p.ends)}
            {p.room ? ` · Room ${p.room}` : ''}
          </h3>
          {p.lesson ? (
            <>
              <h4>{p.lesson.title}</h4>
              <Md text={p.lesson.plan} />
              <FileList files={p.lesson.files} />
            </>
          ) : (
            <p className="muted">The teacher hasn't left a lesson plan for today.</p>
          )}
          <div className="row">
            <button onClick={() => go('sub-plan')}>Full plan, seats and notes</button>
            <button className="primary" onClick={() => go(`class/${classId}/attendance`)}>
              Take attendance
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Admin's office view: today's attendance across every class. */
export function SchoolAttendanceTab() {
  const [date, setDate] = useState<string | null>(null);
  const { data, error } = useLoad<{ date: string; classes: { id: string; name: string; teacherName: string; taken: boolean; absent: { id: string; name: string; note: string }[]; late: string[] }[] }>(
    `/school/attendance${date ? `?date=${date}` : ''}`,
  );
  if (!data) return <Err msg={error} />;
  const absent = data.classes.reduce((t, k) => t + k.absent.length, 0);
  return (
    <div>
      <div className="row toolbar">
        <input type="date" value={data.date} onChange={(e) => setDate(e.target.value)} />
        <span className="muted small">
          {fmtLong(data.date)} · {absent} absences · {data.classes.filter((k) => !k.taken).length} classes not taken yet
        </span>
      </div>
      <table className="compact">
        <thead>
          <tr>
            <th>Class</th>
            <th>Teacher</th>
            <th>Taken</th>
            <th>Absent</th>
            <th>Late</th>
          </tr>
        </thead>
        <tbody>
          {data.classes.map((k) => (
            <tr key={k.id}>
              <td>
                <strong>{k.name}</strong>
              </td>
              <td>{k.teacherName}</td>
              <td>{k.taken ? <Badge tone="good">Yes</Badge> : <Badge tone="warn">Not yet</Badge>}</td>
              <td>{k.absent.length ? k.absent.map((s) => s.name).join(', ') : <span className="muted">None</span>}</td>
              <td>{k.late.length ? k.late.join(', ') : <span className="muted">None</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
