import { PeerReviewTeacherCard } from './Growth';
import { useEffect, useState } from 'react';
import { type Assignment, type GradeView } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Table, pct, tone, useAction } from '../ui';
import { InsightsCard } from './Learning';
import { GradingAssistant, ShareButton } from './TeacherTools';
import { MisconceptionsCard } from './Tutoring';
import { OralChecksCard } from './Tools';
import { useFocusCounts } from './Supports';

interface SubRow {
  studentId: string;
  studentName: string;
  submissionId: string | null;
  startedAt: string | null;
  submittedAt: string | null;
  grade: GradeView | null;
}

const status = (s: SubRow) => (s.submittedAt ? `Submitted ${fmtDate(s.submittedAt).replace(/, [^,]*$/, '')}` : s.startedAt ? 'In progress' : 'Not started');

export function AssignmentResultsPage({ assignmentId }: { assignmentId: string }) {
  const a = useLoad<Assignment>(`/assignments/${assignmentId}`);
  const subs = useLoad<SubRow[]>(`/assignments/${assignmentId}/submissions`);
  useEvents((ev) => ev === 'submitted' && subs.reload());
  const act = useAction();
  const [checks, setChecks] = useState(0);
  const focus = useFocusCounts(assignmentId, !!a.data?.lockdown);
  if (!a.data) return <Loading page error={a.error} />;
  const x = a.data;
  // Work still waiting for the teacher has no real grade yet, so it stays out of the averages.
  const done = (subs.data ?? []).filter((s) => s.grade && (!s.grade.needsReview || s.grade.status === 'reviewed'));
  const avg = done.length ? done.reduce((t, s) => t + s.grade!.finalPercent, 0) / done.length : null;
  const aiDone = done.filter((s) => s.grade!.aiScore !== null);
  const aiAvg = aiDone.length ? aiDone.reduce((t, s) => t + (s.grade!.aiScore ?? 0), 0) / aiDone.length : null;
  const rows = subs.data ?? [];
  const isWaiting = (s: SubRow) => !!s.grade?.needsReview && s.grade.status !== 'reviewed';
  const waiting = rows.filter(isWaiting);
  // Work to grade comes first, then graded work, then students who haven't turned it in.
  const order = [...waiting, ...rows.filter((s) => !isWaiting(s) && s.submittedAt), ...rows.filter((s) => !isWaiting(s) && !s.submittedAt)];
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{x.title}</h1>
          <div className="muted">
            {[
              x.dueAt && `Due ${fmtDate(x.dueAt)}`,
              x.status === 'published' && subs.data && `${rows.filter((s) => s.submittedAt).length} of ${rows.length} submitted`,
              avg !== null && `${pct(avg)} average`,
              aiAvg !== null && `AI-use score ${Math.round(aiAvg)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <div className="row">
          {x.status === 'draft' && (
            <button className="primary" onClick={() => act.run(async () => (await api('POST', `/assignments/${x.id}/publish`), a.reload(), subs.reload()))}>
              Post to class
            </button>
          )}
          {x.status === 'published' && waiting.length > 0 && (
            <button className="primary" onClick={() => go(`work/${x.id}/${waiting[0]!.studentId}`)}>
              Grade {waiting.length}
            </button>
          )}
          <button onClick={() => go(`assignment/${x.id}/print`)}>Print</button>
          <button onClick={() => go(`assignment/${x.id}/edit`)}>Edit</button>
          <ShareButton assignmentId={x.id} />
        </div>
      </div>
      <Err msg={act.error} />
      {x.status !== 'published' ? (
        <Empty>{x.status === 'template' ? 'This is a template. Auto-assign rules post copies of it.' : 'This is a draft. Post it to assign it.'}</Empty>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <th>Student</th>
                <th className="phone-hide">Status</th>
                <th className="phone-hide">Work</th>
                <th className="phone-hide">AI use</th>
                <th>Final</th>
                {x.lockdown && <th>Full screen</th>}
              </tr>
            </thead>
            <tbody>
              {order.map((s) => (
                <tr key={s.studentId}>
                  <td>
                    <a href={`#/work/${x.id}/${s.studentId}`}>{s.studentName}</a>
                    <span className="phone-only muted">{status(s)}</span>
                  </td>
                  <td className="phone-hide nowrap">{status(s)}</td>
                  <td className="phone-hide nowrap">{s.grade ? `${s.grade.workScore} / ${s.grade.workMax}` : '–'}</td>
                  <td className="phone-hide nowrap">{s.grade ? (s.grade.aiScore === null ? 'No AI' : Math.round(s.grade.aiScore)) : '–'}</td>
                  <td className="main">
                    {s.grade && (
                      <Badge tone={s.grade.needsReview ? 'warn' : tone(s.grade.finalPercent)}>{s.grade.needsReview ? 'To grade' : pct(s.grade.finalPercent)}</Badge>
                    )}
                  </td>
                  {x.lockdown && <td>{focus.get(s.studentId) ? <Badge tone={focus.get(s.studentId)! >= 3 ? 'bad' : 'warn'}>Left {focus.get(s.studentId)}×</Badge> : s.startedAt ? <span className="muted small">Stayed</span> : '–'}</td>}
                </tr>
              ))}
            </tbody>
          </Table>
          <GradingAssistant assignmentId={x.id} waiting={waiting.length} onDone={() => subs.reload()} />
          <details className="fold section-fold">
            <summary>
              Class insights and shared mistakes
              {checks > 0 && <Badge tone="warn">{checks} to check for copying</Badge>}
            </summary>
            <InsightsCard assignmentId={x.id} classId={x.classId} onChecks={setChecks} />
            <MisconceptionsCard classId={x.classId} assignmentId={x.id} />
          </details>
          {(x.oralCheck || x.questions.some((q) => q.type === 'long')) && (
            <details className="fold section-fold">
              <summary>{x.oralCheck ? 'Spoken checks and peer review' : 'Peer review'}</summary>
              {x.oralCheck && <OralChecksCard assignmentId={x.id} />}
              {x.questions.some((q) => q.type === 'long') && <PeerReviewTeacherCard assignmentId={x.id} started={!!x.peerReview} />}
            </details>
          )}
        </>
      )}
    </div>
  );
}

/** Old links to a submission go to the teacher's work page for that student. */
export function SubmissionPage({ submissionId }: { submissionId: string }) {
  const { data, error } = useLoad<{ studentId: string; assignment: { id: string } }>(`/submissions/${submissionId}`);
  useEffect(() => {
    if (data) go(`work/${data.assignment.id}/${data.studentId}`);
  }, [data]);
  return <Loading page error={error} />;
}
