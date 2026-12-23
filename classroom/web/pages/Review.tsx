import { PeerReviewTeacherCard } from './Growth';
import { useEffect } from 'react';
import { AI_MODE_LABELS, type Assignment, type GradeView } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, pct, tone, useAction } from '../ui';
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

export function AssignmentResultsPage({ assignmentId }: { assignmentId: string }) {
  const a = useLoad<Assignment>(`/assignments/${assignmentId}`);
  const subs = useLoad<SubRow[]>(`/assignments/${assignmentId}/submissions`);
  useEvents((ev) => ev === 'submitted' && subs.reload());
  const act = useAction();
  const focus = useFocusCounts(assignmentId, !!a.data?.lockdown);
  if (!a.data) return <Loading page error={a.error} />;
  const x = a.data;
  // Work still waiting for the teacher has no real grade yet, so it stays out of the averages.
  const done = (subs.data ?? []).filter((s) => s.grade && (!s.grade.needsReview || s.grade.status === 'reviewed'));
  const avg = done.length ? done.reduce((t, s) => t + s.grade!.finalPercent, 0) / done.length : null;
  const aiDone = done.filter((s) => s.grade!.aiScore !== null);
  const aiAvg = aiDone.length ? aiDone.reduce((t, s) => t + (s.grade!.aiScore ?? 0), 0) / aiDone.length : null;
  return (
    <div className="page">
      <div className="row between">
        <div>
          <h1>{x.title}</h1>
          <div className="muted">
            <span className="cap">{x.kind}</span> · AI: {AI_MODE_LABELS[x.aiMode]} · AI use counts {x.aiWeight}% {x.dueAt ? `· due ${fmtDate(x.dueAt)}` : ''}
          </div>
        </div>
        <div className="row">
          <ShareButton assignmentId={x.id} />
          <button onClick={() => go(`assignment/${x.id}/print`)}>Print</button>
          <button onClick={() => go(`assignment/${x.id}/edit`)}>Edit</button>
          {x.status === 'draft' && (
            <button className="primary" onClick={() => act.run(async () => (await api('POST', `/assignments/${x.id}/publish`), a.reload(), subs.reload()))}>
              Post to class
            </button>
          )}
        </div>
      </div>
      <Err msg={act.error} />
      {x.status !== 'published' ? (
        <Empty>{x.status === 'template' ? 'This is a template. Auto-assign rules post copies of it.' : 'This is a draft. Post it to assign it.'}</Empty>
      ) : (
        <>
          <div className="stats">
            <div className="card stat">
              <div className="muted small">Turned in</div>
              <div className="mid-num">
                {(subs.data ?? []).filter((s) => s.submittedAt).length} / {(subs.data ?? []).length}
              </div>
            </div>
            <div className="card stat">
              <div className="muted small">Class average</div>
              <div className="mid-num">{pct(avg)}</div>
            </div>
            <div className="card stat">
              <div className="muted small">Average AI-use score</div>
              <div className="mid-num">{aiAvg === null ? '–' : Math.round(aiAvg)}</div>
            </div>
          </div>
          <GradingAssistant assignmentId={x.id} waiting={(subs.data ?? []).filter((s) => s.grade?.needsReview && s.grade.status !== 'reviewed').length} onDone={() => subs.reload()} />
          <InsightsCard assignmentId={x.id} classId={x.classId} />
          <MisconceptionsCard classId={x.classId} assignmentId={x.id} />
          {x.oralCheck && <OralChecksCard assignmentId={x.id} />}
          {x.questions.some((q) => q.type === 'long') && <PeerReviewTeacherCard assignmentId={x.id} started={!!x.peerReview} />}
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Status</th>
                <th>Work</th>
                <th>AI use</th>
                <th>Final</th>
                {x.lockdown && <th>Full screen</th>}
              </tr>
            </thead>
            <tbody>
              {(subs.data ?? []).map((s) => (
                <tr key={s.studentId}>
                  <td>
                    <a href={`#/work/${x.id}/${s.studentId}`}>{s.studentName}</a>
                  </td>
                  <td>{s.submittedAt ? `Turned in ${fmtDate(s.submittedAt)}` : s.startedAt ? 'Working' : 'Not started'}</td>
                  <td>{s.grade ? `${s.grade.workScore} / ${s.grade.workMax}` : '–'}</td>
                  <td>{s.grade ? (s.grade.aiScore === null ? 'No AI' : Math.round(s.grade.aiScore)) : '–'}</td>
                  <td>
                    {s.grade && (
                      <Badge tone={s.grade.needsReview ? 'warn' : tone(s.grade.finalPercent)}>{s.grade.needsReview ? 'Needs review' : pct(s.grade.finalPercent)}</Badge>
                    )}{' '}
                    {s.grade?.status === 'reviewed' && <Badge tone="info">Reviewed</Badge>}
                  </td>
                  {x.lockdown && <td>{focus.get(s.studentId) ? <Badge tone={focus.get(s.studentId)! >= 3 ? 'bad' : 'warn'}>Left {focus.get(s.studentId)}×</Badge> : s.startedAt ? <span className="muted small">Stayed</span> : '–'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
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
