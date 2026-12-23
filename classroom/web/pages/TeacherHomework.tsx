// A teacher's homework page: every class, how much has come in, and what needs grading.
import type { ClassHomework } from '../../shared';
import { useEvents, useLoad } from '../api';
import { Empty, Err, Loading } from '../ui';
import { NewAssignment } from './Dashboard';
import { DAY, dayText, dueText } from './Homework';

type ClassItem = ClassHomework['items'][number];

/** A teacher's homework, class by class: what was handed in and what needs grading. */
export function TeacherHomeworkPage() {
  const { data, error, reload } = useLoad<ClassHomework[]>('/homework');
  useEvents((ev) => (ev === 'submitted' || ev === 'graded') && reload());
  if (!data) return <Loading page error={error} />;
  return (
    <div className="page roomy">
      <div className="page-head">
        <h1>Homework</h1>
        <NewAssignment classes={data} primary />
      </div>
      <Err msg={error} />
      {!data.length && <Empty>You don’t have any classes yet. Create one from your home page.</Empty>}
      {data.map((k) => (
        <ClassHomeworkList key={k.id} k={k} />
      ))}
    </div>
  );
}

function ClassHomeworkList({ k }: { k: ClassHomework }) {
  const now = Date.now();
  // Work to grade comes first, then what is still coming in. Finished work folds away.
  const grade = k.items.filter((i) => i.toGrade > 0);
  const coming = k.items.filter((i) => !i.toGrade && (!i.dueAt || Date.parse(i.dueAt) > now - DAY)).sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'));
  const past = k.items.filter((i) => !grade.includes(i) && !coming.includes(i)).reverse();
  return (
    <section>
      <h2 className="section-title">
        <a href={`#/class/${k.id}/assignments`}>{k.name}</a>
      </h2>
      {k.items.length === 0 && <p className="muted">No homework posted yet.</p>}
      {k.items.length > 0 && !grade.length && !coming.length && <p className="muted">Nothing to grade and nothing coming up.</p>}
      {grade.length + coming.length > 0 && (
        <ul className="lines class-lines">
          {[...grade, ...coming].map((i) => (
            <ClassLine key={i.id} i={i} />
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <details className="fold">
          <summary>Past homework ({past.length})</summary>
          <ul className="lines class-lines">
            {past.map((i) => (
              <ClassLine key={i.id} i={i} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ClassLine({ i }: { i: ClassItem }) {
  const over = !!i.dueAt && Date.parse(i.dueAt) < Date.now();
  return (
    <li className="line">
      <a href={`#/assignment/${i.id}`}>
        <strong>{i.title}</strong>
        {i.kind === 'test' && <span className="muted"> · Test</span>}
      </a>
      <span className={over ? 'muted' : undefined}>{over ? `Was due ${dayText(i.dueAt!)}` : dueText(i.dueAt)}</span>
      <span>
        {i.submitted} of {i.given} submitted
      </span>
      {i.gradeFirst && (
        <a className="button small" href={`#/work/${i.id}/${i.gradeFirst}`} aria-label={`Grade ${i.toGrade}: ${i.title}`}>
          Grade {i.toGrade}
        </a>
      )}
    </li>
  );
}
