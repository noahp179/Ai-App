// Filling class lists: the office picks a course, who to place and how to mix them, sees the plan, then saves it.
import { useState } from 'react';
import type { FillMix, FillPlan } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Table, pct, students, useAction } from '../ui';

interface FillClass {
  id: string;
  name: string;
  subject: string;
  grade: number | null;
  teacherName: string;
  students: number;
}
interface FillStart {
  levels: { grade: number; students: number }[];
  noClass: number;
  everyone: number;
  classes: FillClass[];
}
const MIXES: { id: FillMix; label: string; help: string }[] = [
  { id: 'balanced', label: 'Mix evenly', help: 'Every class gets strong, middle and struggling students, so the averages come out close.' },
  { id: 'similar', label: 'Keep similar marks together', help: 'The strongest students share a class, and so do those who need the most help.' },
  { id: 'random', label: 'Mix at random', help: 'Marks are not looked at. Only class sizes stay even.' },
];
const courseOf = (k: FillClass) => `${k.grade ? `Grade ${k.grade} ` : ''}${k.subject || k.name}`;

export function FillClassesTab() {
  const { data, error, reload } = useLoad<FillStart>('/school/fill-classes');
  const [course, setCourse] = useState('');
  const [ids, setIds] = useState<string[] | null>(null);
  const [who, setWho] = useState('');
  const [mix, setMix] = useState<FillMix>('balanced');
  const [max, setMax] = useState(30);
  const [reshuffle, setReshuffle] = useState(false);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [saved, setSaved] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  if (!data.classes.length)
    return (
      <Empty>
        No classes yet. <a href="#/school/timetable">Add them on the timetable page</a>, then fill them here.
      </Empty>
    );
  // Sections of one course are filled together. Courses still waiting for students come first.
  const empty = (list: FillClass[]) => (list.every((k) => !k.students) ? 1 : 0);
  const courses = [...new Set(data.classes.map(courseOf))].map((name) => ({ name, classes: data.classes.filter((k) => courseOf(k) === name) })).sort((x, y) => empty(y.classes) - empty(x.classes) || x.name.localeCompare(y.name, undefined, { numeric: true }));
  const cur = courses.find((x) => x.name === course) ?? courses[0]!;
  const picked = ids ?? cur.classes.map((k) => k.id);
  const grade = cur.classes[0]!.grade;
  const people = who || (grade !== null && data.levels.some((l) => l.grade === grade) ? String(grade) : data.noClass ? 'none' : 'everyone');
  const make = () =>
    a.run(async () => {
      setSaved('');
      setPlan(await api<FillPlan>('POST', '/school/fill-classes', { classIds: picked, who: people, mix, max, reshuffle }));
    });
  const save = () =>
    a.run(async () => {
      const where = Object.fromEntries(plan!.sections.flatMap((s) => s.students.filter((p) => p.isNew).map((p) => [p.id, s.classId])));
      const r = await api<{ added: number; moved: number }>('POST', '/school/fill-classes', { classIds: picked, plan: where });
      setSaved(`Saved. ${[r.added && `${students(r.added)} added`, r.moved && `${students(r.moved)} moved`].filter(Boolean).join(', ')}.`);
      setPlan(null);
      reload();
    });
  if (plan) return <Plan plan={plan} mix={mix} busy={a.busy} error={a.error} onSave={save} onAgain={make} onBack={() => setPlan(null)} />;
  return (
    <div className="fill-classes">
      <p className="muted intro">Place students in classes automatically. You see who goes where before anything is saved.</p>
      {saved && (
        <p className="notice" role="status">
          {saved} <button className="link" onClick={() => go('school/timetable')}>See the timetable</button>
        </p>
      )}
      <section className="card">
        <div className="form-grid">
          <Field label="Course">
            <select value={cur.name} onChange={(e) => (setCourse(e.target.value), setIds(null), setWho(''))}>
              {courses.map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name} ({x.classes.length === 1 ? '1 class' : `${x.classes.length} classes`})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Students to place">
            <select value={people} onChange={(e) => setWho(e.target.value)}>
              {data.levels.map((l) => (
                <option key={l.grade} value={l.grade}>
                  Grade {l.grade} ({l.students})
                </option>
              ))}
              {data.noClass > 0 && <option value="none">Not in any class yet ({data.noClass})</option>}
              <option value="everyone">Everyone ({data.everyone})</option>
            </select>
          </Field>
          <Field label="Most students in a class">
            <input type="number" min={1} max={60} value={max} onChange={(e) => setMax(Math.max(1, Math.min(60, Math.round(Number(e.target.value)) || 1)))} />
          </Field>
        </div>
        {cur.classes.length > 1 && (
          <fieldset className="plain-set">
            <legend>Classes to fill</legend>
            <div className="fill-pick">
              {cur.classes.map((k) => (
                <label key={k.id} className="check">
                  <input type="checkbox" checked={picked.includes(k.id)} onChange={(e) => setIds(e.target.checked ? [...picked, k.id] : picked.filter((x) => x !== k.id))} />
                  <span>
                    {k.name}
                    <span className="muted small block">
                      {k.teacherName}, {students(k.students)} now
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="plain-set">
          <legend>How to group them</legend>
          <div className="mode-pick three">
            {MIXES.map((m) => (
              <label key={m.id} className={mix === m.id ? 'mode-opt tall active' : 'mode-opt tall'}>
                <input type="radio" name="mix" checked={mix === m.id} onChange={() => setMix(m.id)} />
                <span>
                  <strong>{m.label}</strong>
                  <span className="muted small block">{m.help}</span>
                </span>
              </label>
            ))}
          </div>
          {mix === 'similar' && <p className="muted small no-margin">Check your school board’s rules first. Ontario, for example, doesn’t split Grade 9 courses by level. Students are never told how they were placed.</p>}
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={reshuffle} onChange={(e) => setReshuffle(e.target.checked)} />
          <span>
            Also move students who are already in these classes
            <span className="muted small block">Anyone who has handed in work stays where they are.</span>
          </span>
        </label>
        <Err msg={a.error} />
        <button className="primary" disabled={a.busy || !picked.length} onClick={() => void make()}>
          {a.busy ? 'Working it out…' : 'Show me a plan'}
        </button>
      </section>
    </div>
  );
}

function Plan({ plan, mix, busy, error, onSave, onAgain, onBack }: { plan: FillPlan; mix: FillMix; busy: boolean; error: string | null; onSave: () => void; onAgain: () => void; onBack: () => void }) {
  const fresh = plan.sections.reduce((t, s) => t + s.students.filter((p) => p.isNew).length, 0);
  return (
    <div className="stack">
      <section className="card">
        <h3>{fresh ? `The plan places ${students(fresh)}. Nothing is saved yet.` : 'No places were found.'}</h3>
        <p className="muted small">
          Grouping: {MIXES.find((m) => m.id === mix)!.label.toLowerCase()}. Nobody is placed in a class that clashes with their timetable.
          {plan.tied > 0 && ` ${students(plan.tied)} can only go in one of these classes because of their other classes, so the grouping can’t move them.`}
          {plan.unmarked > 0 && ` ${students(plan.unmarked)} with no marks yet ${plan.unmarked === 1 ? 'is' : 'are'} spread evenly.`}
        </p>
        <Table className="compact">
          <thead>
            <tr>
              <th>Class</th>
              <th>Teacher</th>
              <th>Students</th>
              <th>New</th>
              <th>Average</th>
              <th>Lowest to highest</th>
            </tr>
          </thead>
          <tbody>
            {plan.sections.map((s) => (
              <tr key={s.classId}>
                <td>
                  <strong>{s.name}</strong>
                </td>
                <td>{s.teacherName}</td>
                <td className="main">{students(s.students.length)}</td>
                <td>{s.students.length - s.staying}</td>
                <td>{pct(s.average)}</td>
                <td>{s.low === null ? '–' : `${pct(s.low)} to ${pct(s.high)}`}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <Err msg={error} />
        <div className="row wrap top-gap">
          {fresh > 0 && (
            <button className="primary" disabled={busy} onClick={onSave}>
              Save these class lists
            </button>
          )}
          <button disabled={busy} onClick={onAgain}>
            Try another mix
          </button>
          <button className="link" disabled={busy} onClick={onBack}>
            Back
          </button>
        </div>
      </section>
      {plan.left.length > 0 && (
        <section className="card">
          <h3>Not placed ({plan.left.length})</h3>
          <ul className="list">
            {plan.left.map((p) => (
              <li key={p.id}>
                <strong>{p.name}</strong>
                <span className="muted small block">{p.why}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid cards plan-lists">
        {plan.sections.map((s) => (
          <details key={s.classId} className="card more">
            <summary>
              {s.name} <span className="muted small">{students(s.students.length)}</span>
            </summary>
            <ul className="name-list">
              {s.students.map((p) => (
                <li key={p.id}>
                  <span>
                    {p.name} {p.isNew && <Badge tone="info">New</Badge>}
                  </span>
                  <span className="muted">{p.average === null ? 'No marks' : pct(p.average)}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}
