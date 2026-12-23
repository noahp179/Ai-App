// The administrator's home page: how the whole school is doing. Students are counted here, never named.
import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { SchoolHealth } from '../../shared';
import { useLoad } from '../api';
import { Empty, Err, Loading, students } from '../ui';

type Metric = 'average' | 'attendance' | 'onTime';
const METRICS: { id: Metric; label: string; chart: string; none: string }[] = [
  { id: 'average', label: 'Average mark', chart: 'Average mark, week by week', none: 'No marks yet' },
  { id: 'attendance', label: 'Attendance', chart: 'Attendance, week by week', none: 'Not taken yet' },
  { id: 'onTime', label: 'Work on time', chart: 'Homework handed in on time, week by week', none: 'Nothing due yet' },
];
const whole = (n: number | null) => (n === null ? '–' : `${Math.round(n)}%`);
const weekLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Up or down in the last 4 weeks. The arrow and the word say it, not only the colour. */
function Change({ by, long }: { by: number | null; long?: boolean }) {
  if (by === null) return long ? <span className="small muted">Too early to compare</span> : <span className="change" />;
  const n = Math.round(by);
  if (!n) return <span className="change small muted">{long ? 'Steady over 4 weeks' : 'Steady'}</span>;
  return (
    <span className={`change small ${n > 0 ? 'up' : 'down'}`}>
      {n > 0 ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />}
      <span>
        {n > 0 ? 'Up' : 'Down'} {Math.abs(n)}
        {long && (Math.abs(n) === 1 ? ' point' : ' points')}
        {long && <span className="wide-only"> in 4 weeks</span>}
      </span>
    </span>
  );
}

export function SchoolHome() {
  const [grade, setGrade] = useState<number | null>(null);
  const [metric, setMetric] = useState<Metric>('average');
  const { data: fresh, error } = useLoad<SchoolHealth>(`/school/health${grade ? `?grade=${grade}` : ''}`, [grade]);
  // The last numbers stay up while the next ones load, so the page never blinks.
  const kept = useRef<SchoolHealth | null>(null);
  if (fresh) kept.current = fresh;
  const data = kept.current;
  if (!data) return <Loading error={error} />;
  if (!data.totals.classes && grade === null) return <Empty>Your school’s numbers show here once teachers have classes. Start by adding classes on the timetable page, or invite your teachers.</Empty>;
  const m = METRICS.find((x) => x.id === metric)!;
  return (
    <div className="health">
      <Err msg={error} />
      <div className="row between wrap health-bar">
        <p className="muted no-margin">
          {data.grade ? `Grade ${data.grade}` : 'The whole school'}, {data.term ? `${data.term} so far` : `since ${weekLabel(data.since)}`}
        </p>
        {data.levels.length > 1 && (
          <select aria-label="Show" className="auto-width" value={grade ?? ''} onChange={(e) => setGrade(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Whole school</option>
            {data.levels.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="health-tiles">
        {METRICS.map((x) => (
          <button key={x.id} className={x.id === metric ? 'card health-tile active' : 'card health-tile'} aria-pressed={x.id === metric} onClick={() => setMetric(x.id)}>
            <span className="small muted">{x.label}</span>
            <strong className="health-num">{data[x.id].now === null ? '–' : whole(data[x.id].now)}</strong>
            {data[x.id].now === null ? <span className="small muted">{x.none}</span> : <Change by={data[x.id].change} long />}
          </button>
        ))}
        <a className="card health-tile" href="#/school/people">
          <span className="small muted">Students</span>
          <strong className="health-num">{data.totals.students.toLocaleString()}</strong>
          <span className="small muted">
            {data.totals.classes} {data.totals.classes === 1 ? 'class' : 'classes'}, {data.totals.teachers} {data.totals.teachers === 1 ? 'teacher' : 'teachers'}
          </span>
        </a>
      </div>
      <div className="health-main">
        <section className="card health-trend">
          <h2>{m.chart}</h2>
          <Trend key={metric} points={data.weeks.map((w) => ({ week: w.week, value: w[metric] }))} label={m.label} />
        </section>
        <section className="card health-attention">
          <h2>Needs attention</h2>
          {data.attention.length === 0 ? (
            <p className="row all-good">
              <CircleCheck size={20} aria-hidden /> Everything looks normal today.
            </p>
          ) : (
            <ul>
              {data.attention.map((x) => (
                <li key={x.id}>
                  <a href={`#/${x.href}`}>
                    {x.urgent ? <CircleAlert size={20} className="bad-icon" aria-label="Today" /> : <Info size={20} className="info-icon" aria-hidden />}
                    <span>
                      <strong>{x.text}</strong>
                      <span className="small muted block">{x.detail}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="health-pair">
        <section className="card">
          <h2>Average by subject</h2>
          <Bars rows={data.subjects.map((s) => ({ key: s.subject, label: s.subject, value: s.average, change: s.change, note: s.classes === 1 ? '1 class' : `${s.classes} classes` }))} />
        </section>
        <div className="health-side">
          {data.byLevel.length > 1 && (
            <section className="card">
              <h2>Average by grade</h2>
              <Bars onPick={(k) => setGrade(Number(k))} rows={data.byLevel.map((g) => ({ key: String(g.grade), label: `Grade ${g.grade}`, value: g.average, change: g.change, note: students(g.students) }))} />
            </section>
          )}
          <section className="card">
            <h2>How students are doing</h2>
            <Spread rows={data.spread} />
          </section>
        </div>
      </div>
    </div>
  );
}

// ---------- charts ----------
/** One line over the weeks. Point at it, or use the arrow keys, to read a week. */
function Trend({ points, label }: { points: { week: string; value: number | null }[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [{ w, h }, setSize] = useState({ w: 0, h: 224 });
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // It grows to match the card beside it, so the two end on the same line.
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: Math.min(360, Math.max(224, el.clientHeight)) }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const known = points.flatMap((p, i) => (p.value === null ? [] : [{ i, v: p.value }]));
  if (known.length < 2) return <Empty>The line starts after two weeks of numbers.</Empty>;
  const pad = { left: 44, right: 44, top: 20, bottom: 28 };
  const low = Math.max(0, Math.floor((Math.min(...known.map((k) => k.v)) - 4) / 10) * 10);
  const high = Math.min(100, Math.ceil((Math.max(...known.map((k) => k.v)) + 2) / 10) * 10);
  const step = high - low > 40 ? 20 : 10;
  const ticks = Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, i) => low + i * step);
  const x = (i: number) => pad.left + ((w - pad.left - pad.right) * i) / Math.max(1, points.length - 1);
  const y = (v: number) => pad.top + ((h - pad.top - pad.bottom) * (high - v)) / Math.max(1, high - low);
  // A week with no school leaves a gap instead of a made-up value.
  let line = '';
  points.forEach((p, i) => {
    if (p.value !== null) line += `${i > 0 && points[i - 1]!.value !== null ? 'L' : 'M'}${x(i)},${y(p.value)}`;
  });
  const last = known[known.length - 1]!;
  const every = Math.max(1, Math.ceil((points.length * 60) / Math.max(1, w - 88)));
  const near = (e: PointerEvent) => {
    const px = e.clientX - box.current!.getBoundingClientRect().left;
    setAt(known.reduce((a, b) => (Math.abs(x(b.i) - px) < Math.abs(x(a.i) - px) ? b : a)).i);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const k = known.findIndex((q) => q.i === (at ?? last.i));
    setAt(known[Math.max(0, Math.min(known.length - 1, k + (e.key === 'ArrowRight' ? 1 : -1)))]!.i);
  };
  const show = at !== null ? points[at]! : null;
  return (
    <>
      <div ref={box} className="health-line" tabIndex={0} role="group" aria-label={`${label}, week by week. Use the arrow keys to read each week.`} onPointerMove={near} onPointerDown={near} onPointerLeave={() => setAt(null)} onKeyDown={keys} onFocus={(e) => e.currentTarget.matches(':focus-visible') && setAt(last.i)} onBlur={() => setAt(null)}>
        {w > 0 && (
          <svg width={w} height={h} aria-hidden="true">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={pad.left} x2={w - pad.right} y1={y(t)} y2={y(t)} className="grid-line" />
                <text x={pad.left - 8} y={y(t) + 4} textAnchor="end">
                  {t}%
                </text>
              </g>
            ))}
            {points.map((p, i) => ((points.length - 1 - i) % every === 0 ? (
              <text key={p.week} x={x(i)} y={h - 8} textAnchor="middle">
                {weekLabel(p.week)}
              </text>
            ) : null))}
            {at !== null && <line x1={x(at)} x2={x(at)} y1={pad.top} y2={h - pad.bottom} className="cross-line" />}
            <path d={line} className="health-line-path" />
            {known.filter((k) => (k.i === 0 || points[k.i - 1]!.value === null) && (k.i === points.length - 1 || points[k.i + 1]!.value === null)).map((k) => (
              <circle key={k.i} cx={x(k.i)} cy={y(k.v)} r={3} className="health-line-dot" />
            ))}
            <circle cx={x((show && at) ?? last.i)} cy={y(show?.value ?? last.v)} r={5} className="health-line-dot" />
            {!show && (
              <text x={x(last.i) + 10} y={y(last.v) + 5} className="health-line-end">
                {whole(last.v)}
              </text>
            )}
          </svg>
        )}
        {show && (
          <div className="health-line-tip" style={{ left: Math.max(64, Math.min(w - 64, x(at!))), top: Math.max(0, y(show.value!) - 60) }}>
            <strong>{whole(show.value)}</strong>
            <span className="small">Week of {weekLabel(show.week)}</span>
          </div>
        )}
        <span className="sr-only" aria-live="polite">
          {show ? `Week of ${weekLabel(show.week)}: ${whole(show.value)}` : ''}
        </span>
      </div>
      <details className="fold health-line-table">
        <summary>Show the numbers</summary>
        <table className="keep compact">
          <thead>
            <tr>
              <th>Week of</th>
              <th>{label}</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.week}>
                <td>{weekLabel(p.week)}</td>
                <td>{p.value === null ? 'No school' : whole(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

function Bars({ rows, onPick }: { rows: { key: string; label: string; value: number | null; change: number | null; note: string }[]; onPick?: (key: string) => void }) {
  if (!rows.some((r) => r.value !== null)) return <Empty>No marks yet.</Empty>;
  return (
    <ul className="hbars">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="hbar-name">
            {onPick ? (
              <button className="link" onClick={() => onPick(r.key)}>
                {r.label}
              </button>
            ) : (
              r.label
            )}
            <span className="small muted block">{r.note}</span>
          </span>
          <span className="hbar-track" aria-hidden="true">
            {r.value !== null && <span className="hbar" style={{ width: `${r.value}%` }} />}
          </span>
          <strong className="hbar-value">{r.value === null ? '–' : whole(r.value)}</strong>
          <Change by={r.change} />
        </li>
      ))}
    </ul>
  );
}

/** How many students fall in each band, by their average across classes. */
function Spread({ rows }: { rows: SchoolHealth['spread'] }) {
  const most = Math.max(...rows.map((r) => r.students));
  const all = rows.reduce((t, r) => t + r.students, 0);
  if (!all) return <Empty>No marks yet.</Empty>;
  return (
    <>
      <ul className="spread">
        {rows.map((r) => (
          <li key={r.label}>
            <span className="spread-n">
              <strong>{r.students}</strong>
              <span className="sr-only">{r.students === 1 ? ' student' : ' students'}</span>
            </span>
            <span className="spread-track" aria-hidden="true">
              <span className="spread-bar" style={{ height: r.students ? `max(2px, ${(100 * r.students) / most}%)` : 0 }} />
            </span>
            <span className="small muted">{r.label}</span>
          </li>
        ))}
      </ul>
      <p className="small muted no-margin">Number of students by average mark across their classes.</p>
    </>
  );
}
