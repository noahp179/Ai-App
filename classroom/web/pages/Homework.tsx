// Homework for a student and for their parent, and a student's grades. Only work a teacher assigned appears.
import { useState, type ReactNode } from 'react';
import { Circle, CircleCheck, CircleDot, Send } from 'lucide-react';
import type { ChildSummary, MyProject, MyWork, MyWorkItem } from '../../shared';
import { fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Loading, pct, Tabs, tone } from '../ui';
import { Flag, isOverdue, lateDay, State, taskDay, TaskStatus } from '../status';
import { ReportCardLinks } from './Marks';

function useMyWork(path = '/me/work') {
  const w = useLoad<MyWork>(path);
  useEvents((ev) => (ev === 'assigned' || ev === 'graded' || ev === 'reopened' || ev === 'project') && w.reload());
  return w;
}

export const DAY = 864e5;
const dayOf = (t: number) => new Date(t).toLocaleDateString('en-CA');
/** "Today, 6:00 p.m.", "Tomorrow, 11:59 p.m.", or the day and time. */
export function dueText(iso: string | null): string {
  if (!iso) return 'No due date';
  const d = dayOf(Date.parse(iso));
  const near = d === dayOf(Date.now()) ? 'Today' : d === dayOf(Date.now() + DAY) ? 'Tomorrow' : '';
  return near ? `${near}, ${new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : fmtDate(iso);
}

/** Every item in exactly one group, by when it is due. */
export function sortWork(items: MyWorkItem[], now = Date.now()) {
  const open = items.filter((i) => i.state !== 'turned_in' && i.state !== 'graded');
  const due = (i: MyWorkItem) => (i.dueAt ? Date.parse(i.dueAt) : Infinity);
  const ahead = open.filter((i) => i.state !== 'missing');
  const isToday = (i: MyWorkItem) => !!i.dueAt && dayOf(due(i)) === dayOf(now);
  return {
    overdue: open.filter((i) => i.state === 'missing'),
    today: ahead.filter(isToday),
    week: ahead.filter((i) => !isToday(i) && due(i) <= now + 7 * DAY),
    later: ahead.filter((i) => !isToday(i) && due(i) > now + 7 * DAY),
    done: items.filter((i) => !open.includes(i)).sort((a, b) => (b.gradedAt ?? b.dueAt ?? '').localeCompare(a.gradedAt ?? a.dueAt ?? '')),
  };
}

function WorkStatus({ i }: { i: MyWorkItem }) {
  if (i.state === 'graded')
    return (
      <State tone="done" icon={CircleCheck}>
        Graded <Badge tone={tone(i.percent)}>{pct(i.percent)}</Badge>
      </State>
    );
  if (i.state === 'turned_in')
    return (
      <State tone="done" icon={Send}>
        Submitted
      </State>
    );
  return i.started ? (
    <State tone="doing" icon={CircleDot}>
      In progress
    </State>
  ) : (
    <State tone="todo" icon={Circle}>
      Not started
    </State>
  );
}

export const dayText = (iso: string) => fmtDate(iso).replace(/, [^,]*$/, '');

/** One piece of homework. A parent can read it but not open it. */
function WorkLine({ i, link }: { i: MyWorkItem; link: boolean }) {
  const done = i.state === 'turned_in' || i.state === 'graded';
  return (
    <Line href={link ? `#/assignment/${i.id}` : undefined}>
      <strong>{i.title}</strong>
      <span className="muted">
        {i.className}
        {i.kind === 'test' ? ' · Test' : ''}
      </span>
      {i.state === 'missing' ? <Flag>Overdue, {lateDay(i.dueAt!)}</Flag> : <span className={done ? 'muted' : undefined}>{done && i.dueAt ? `Due ${dayText(i.dueAt)}` : dueText(i.dueAt)}</span>}
      <WorkStatus i={i} />
    </Line>
  );
}

function Lines({ title, note, items, link = true, first }: { title: ReactNode; note?: string; items: MyWorkItem[]; link?: boolean; first?: number }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = first && !all ? items.slice(0, first) : items;
  return (
    <section>
      <h2 className="section-title">
        {title} <span className="muted">{items.length}</span>
        {note && <span className="muted small"> · {note}</span>}
      </h2>
      <ul className="lines">
        {shown.map((i) => (
          <WorkLine key={i.id} i={i} link={link} />
        ))}
      </ul>
      {shown.length < items.length && (
        <button className="link show-all" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      )}
    </section>
  );
}

/** A line that opens something, or just says it. */
const Line = ({ href, children }: { href?: string; children: ReactNode }) => (
  <li>
    {href ? (
      <a className="line" href={href}>
        {children}
      </a>
    ) : (
      <div className="line">{children}</div>
    )}
  </li>
);

/** The student's own tasks in each group project, so nobody has to go looking for them. */
function GroupTasks({ projects, link, max }: { projects: MyProject[]; link: boolean; max?: number }) {
  return (
    <ul className="lines">
      {projects.flatMap((p) => {
        const href = link ? `#/project/${p.groupId}` : undefined;
        if (!p.tasks.length)
          return (
            <Line key={p.groupId} href={href}>
              <strong>{p.title}</strong>
              <span className="muted">{p.className}</span>
              <span>{dueText(p.dueAt)}</span>
              <span className="muted">{p.open ? `${p.open} ${p.open === 1 ? 'task has' : 'tasks have'} nobody yet` : 'No tasks left'}</span>
            </Line>
          );
        return p.tasks.slice(0, max).map((t) => (
          <Line key={t.id} href={href}>
            <strong>{t.title}</strong>
            <span className="muted">{p.title}</span>
            {isOverdue(t) ? <Flag>Overdue, {lateDay(t.dueOn!)}</Flag> : <span>{t.dueOn ? taskDay(t.dueOn) : 'No due date'}</span>}
            <TaskStatus status={t.status} />
          </Line>
        ));
      })}
    </ul>
  );
}

function WorkList({ data, link, empty }: { data: MyWork; link: boolean; empty: ReactNode }) {
  const s = sortWork(data.items);
  return (
    <>
      {!s.overdue.length && !s.today.length && !s.week.length && !s.later.length && <Empty>{empty}</Empty>}
      <Lines title="Overdue" items={s.overdue} link={link} />
      <Lines title="Due today" items={s.today} link={link} />
      <Lines title="This week" note="next 7 days" items={s.week} link={link} />
      <Lines title="Later" items={s.later} link={link} />
      {data.projects.length > 0 && (
        <section>
          <h2 className="section-title">Group projects</h2>
          <GroupTasks projects={data.projects} link={link} />
        </section>
      )}
      <Lines title="Done" items={s.done} link={link} first={3} />
    </>
  );
}

interface ClassWork {
  id: string;
  title: string;
  kind: string;
  dueAt: string | null;
  state: 'not_started' | 'started' | 'submitted' | 'excused';
  /** Extra questions made from what this student missed. Nobody assigned them. */
  practice: boolean;
}

/** The same list for one class, with the practice and excused work that the full list leaves out. */
export function ClassHomework({ classId, children }: { classId: string; children: ReactNode }) {
  const { data, error } = useMyWork();
  const work = useLoad<ClassWork[]>(`/classes/${classId}/assignments`);
  if (!data) return <Loading error={error} />;
  const extra = (work.data ?? [])
    .filter((w) => w.practice && w.state !== 'submitted')
    .map((w): MyWorkItem => ({ ...w, classId, className: 'Practice', state: 'todo', started: w.state === 'started', percent: null, comment: '', gradedAt: null }));
  const excused = (work.data ?? []).filter((w) => w.state === 'excused');
  return (
    <>
      <WorkList data={{ ...data, items: data.items.filter((i) => i.classId === classId), projects: [] }} link empty="You’re all caught up in this class." />
      {excused.length > 0 && <p className="muted">You don’t have to do {excused.map((w) => w.title).join(', ')}. Your teacher excused you.</p>}
      {children}
      {extra.length > 0 && (
        <details className="card more">
          <summary>Extra practice, if you want it ({extra.length})</summary>
          <p className="muted small">New questions on things you missed. It doesn’t count toward your grade.</p>
          <ul className="lines">
            {extra.map((i) => (
              <WorkLine key={i.id} i={i} link />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** Everything a student's teachers have assigned, from every class, in one list. */
export function HomeworkPage() {
  const { data, error } = useMyWork();
  if (!data) return <Loading page error={error} />;
  return (
    <div className="page">
      <h1>Homework</h1>
      <WorkList data={data} link empty="You’re all caught up. Nothing is due right now." />
    </div>
  );
}

/** The student home page: what is due next, anything overdue, and the way to the full list. */
export function HomeworkCard() {
  const { data, error } = useMyWork();
  if (!data) return <Loading error={error} />;
  const s = sortWork(data.items);
  const next = [...s.today, ...s.week, ...s.later];
  const tasks = data.projects.filter((p) => p.tasks.length > 0);
  return (
    <section className="card home-homework">
      <div className="row between">
        <h2 className="no-margin">Due next</h2>
        <a className="tap" href="#/homework">
          All homework
        </a>
      </div>
      {s.overdue.length > 0 && (
        <a className="overdue-note" href="#/homework">
          <Flag>{s.overdue.length} overdue</Flag> See {s.overdue.length === 1 ? 'it' : 'them'}
        </a>
      )}
      {next.length === 0 ? (
        <p className="muted">{s.overdue.length ? 'Nothing else is due.' : 'You’re all caught up. Nothing is due right now.'}</p>
      ) : (
        <ul className="lines">
          {next.slice(0, 3).map((i) => (
            <WorkLine key={i.id} i={i} link />
          ))}
        </ul>
      )}
      {tasks.length > 0 && (
        <>
          <h3>Your group tasks</h3>
          <GroupTasks projects={tasks.slice(0, 2)} link max={2} />
        </>
      )}
    </section>
  );
}

/** A parent's view of each child's homework. They can look, not open or hand in. */
export function ParentHomeworkPage({ kids, error, childId }: { kids: ChildSummary[] | null; error: string | null; childId?: string }) {
  if (!kids) return <Loading page error={error} />;
  const kid = kids.find((k) => k.id === childId) ?? kids[0];
  const first = (name: string) => name.split(' ')[0]!;
  const label = (k: ChildSummary) => (kids.filter((x) => first(x.name) === first(k.name)).length > 1 ? k.name : first(k.name));
  return (
    <div className="page">
      <h1>Homework</h1>
      {!kid && <Empty>No children linked yet. Add your child from your home page.</Empty>}
      {kids.length > 1 && <Tabs tabs={kids.map((k) => ({ id: k.id, label: label(k) }))} active={kid!.id} onChange={(id) => go(`homework/${id}`)} />}
      {kid && <ChildHomework key={kid.id} kid={kid} name={first(kid.name)} />}
    </div>
  );
}

function ChildHomework({ kid, name }: { kid: ChildSummary; name: string }) {
  const { data, error } = useMyWork(`/parent/work/${kid.id}`);
  if (!data) return <Loading error={error} />;
  return <WorkList data={data} link={false} empty={`${name} is all caught up. Nothing is due right now.`} />;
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
