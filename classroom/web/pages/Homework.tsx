// What a student has been given, and what they got. Only work a teacher assigned appears here.
import type { MyWork, MyWorkItem } from '../../shared';
import { fmtDate, useEvents, useLoad } from '../api';
import { Badge, Empty, Loading, pct, tone } from '../ui';
import { ReportCardLinks } from './Marks';

function useMyWork() {
  const w = useLoad<MyWork>('/me/work');
  useEvents((ev) => (ev === 'assigned' || ev === 'graded' || ev === 'reopened') && w.reload());
  return w;
}

const DAY = 864e5;
const open = (i: MyWorkItem) => i.state === 'todo' || i.state === 'started' || i.state === 'missing';

function Row({ i }: { i: MyWorkItem }) {
  const soon = i.dueAt && i.state !== 'missing' && Date.parse(i.dueAt) - Date.now() < DAY;
  return (
    <a className="card work-item" href={`#/assignment/${i.id}`}>
      <div>
        <strong>{i.title}</strong>
        <div className="muted small">
          {i.className}
          {i.kind === 'test' ? ' · Test' : ''}
          {i.dueAt ? ` · ${i.state === 'missing' ? 'Was due' : 'Due'} ${fmtDate(i.dueAt)}` : ''}
        </div>
      </div>
      {i.state === 'missing' ? (
        <Badge tone="bad">Late</Badge>
      ) : i.state === 'started' ? (
        <Badge tone="info">Started</Badge>
      ) : i.state === 'turned_in' ? (
        <Badge>Turned in</Badge>
      ) : (
        soon && <Badge tone="warn">Due soon</Badge>
      )}
    </a>
  );
}

function Rows({ title, items }: { title: string; items: MyWorkItem[] }) {
  if (!items.length) return null;
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      {items.map((i) => (
        <Row key={i.id} i={i} />
      ))}
    </section>
  );
}

const split = (work: MyWork) => {
  const week = Date.now() + 7 * DAY;
  const todo = work.items.filter(open);
  return {
    late: todo.filter((i) => i.state === 'missing'),
    week: todo.filter((i) => i.state !== 'missing' && i.dueAt && Date.parse(i.dueAt) <= week),
    later: todo.filter((i) => i.state !== 'missing' && (!i.dueAt || Date.parse(i.dueAt) > week)),
    waiting: work.items.filter((i) => i.state === 'turned_in'),
  };
};

/** Everything a teacher has assigned that isn't turned in yet, soonest first. */
export function HomeworkPage() {
  const { data, error } = useMyWork();
  if (!data) return <Loading page error={error} />;
  const s = split(data);
  return (
    <div className="page narrow-page">
      <h1>Homework</h1>
      {!s.late.length && !s.week.length && !s.later.length && <Empty>No homework right now. When a teacher assigns something, it shows up here.</Empty>}
      <Rows title="Late" items={s.late} />
      <Rows title="Due in the next 7 days" items={s.week} />
      <Rows title="Later" items={s.later} />
      <Rows title="Waiting for a grade" items={s.waiting} />
    </div>
  );
}

/** The student home page: what's late and what's due this week, and nothing else. */
export function HomeworkCard() {
  const { data, error } = useMyWork();
  if (!data) return <Loading error={error} />;
  const s = split(data);
  const now = [...s.late, ...s.week];
  return (
    <section className="home-homework">
      <h2 className="section-title">Homework</h2>
      {!now.length && <Empty>{s.later.length ? 'Nothing is due in the next 7 days.' : 'No homework right now.'}</Empty>}
      {now.slice(0, 6).map((i) => (
        <Row key={i.id} i={i} />
      ))}
      {(now.length > 6 || s.later.length > 0) && <a href="#/homework">See all homework ({now.length + s.later.length})</a>}
    </section>
  );
}

/** A student's marks, class by class, with what the teacher said. */
export function GradesPage({ meId }: { meId: string }) {
  const { data, error } = useMyWork();
  if (!data) return <Loading page error={error} />;
  return (
    <div className="page narrow-page">
      <h1>Grades</h1>
      <ReportCardLinks studentId={meId} />
      {!data.classes.length && <Empty>Your grades show up here once you join a class.</Empty>}
      {data.classes.map((k) => {
        const mine = data.items.filter((i) => i.classId === k.id);
        const graded = mine.filter((i) => i.state === 'graded').sort((a, b) => (b.gradedAt ?? '').localeCompare(a.gradedAt ?? ''));
        const waiting = mine.filter((i) => i.state === 'turned_in').length;
        const late = mine.filter((i) => i.state === 'missing').length;
        return (
          <section key={k.id} className="card">
            <div className="row between">
              <div>
                <h2 className="no-margin">{k.name}</h2>
                <div className="muted small">{k.teacherName}</div>
              </div>
              {k.average !== null && <div className="mid-num">{pct(k.average)}</div>}
            </div>
            {late > 0 && (
              <p className="small">
                {late === 1 ? '1 piece of late work counts' : `${late} pieces of late work count`} as 0 until you turn {late === 1 ? 'it' : 'them'} in. <a href="#/homework">See late work</a>
              </p>
            )}
            {graded.length === 0 ? (
              <p className="muted">No grades yet.</p>
            ) : (
              <ul className="plain grade-list">
                {graded.map((i) => (
                  <li key={i.id}>
                    <a href={`#/assignment/${i.id}`}>
                      <span>
                        <strong>{i.title}</strong>
                        {i.comment && <span className="muted small">{i.comment}</span>}
                      </span>
                      <Badge tone={tone(i.percent)}>{pct(i.percent)}</Badge>
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {waiting > 0 && <p className="muted small">{waiting} waiting for a grade</p>}
          </section>
        );
      })}
    </div>
  );
}
