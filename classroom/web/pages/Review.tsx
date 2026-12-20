import { useEffect, useState } from 'react';
import { AI_MODE_LABELS, type Assignment, type ChatMessage, type GradeView } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Md, pct, tone, useAction } from '../ui';
import { ChatLog } from './Chat';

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
  if (!a.data) return <div className="page"><Err msg={a.error} /></div>;
  const x = a.data;
  const done = (subs.data ?? []).filter((s) => s.grade);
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
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Status</th>
                <th>Work</th>
                <th>AI use</th>
                <th>Final</th>
              </tr>
            </thead>
            <tbody>
              {(subs.data ?? []).map((s) => (
                <tr key={s.studentId}>
                  <td>{s.submissionId && s.submittedAt ? <a href={`#/submission/${s.submissionId}`}>{s.studentName}</a> : s.studentName}</td>
                  <td>{s.submittedAt ? `Turned in ${fmtDate(s.submittedAt)}` : s.startedAt ? 'Working' : 'Not started'}</td>
                  <td>{s.grade ? `${s.grade.workScore} / ${s.grade.workMax}` : '–'}</td>
                  <td>{s.grade ? (s.grade.aiScore === null ? 'No AI' : Math.round(s.grade.aiScore)) : '–'}</td>
                  <td>
                    {s.grade && (
                      <Badge tone={s.grade.needsReview ? 'warn' : tone(s.grade.finalPercent)}>{s.grade.needsReview ? 'Needs review' : pct(s.grade.finalPercent)}</Badge>
                    )}{' '}
                    {s.grade?.status === 'reviewed' && <Badge tone="info">Reviewed</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

interface SubDetail {
  id: string;
  studentName: string;
  startedAt: string;
  submittedAt: string | null;
  answers: Record<string, string>;
  reflection: string;
  pasteCount: number;
  assignment: Assignment;
  grade: GradeView | null;
  chat: ChatMessage[];
}

export function SubmissionPage({ submissionId }: { submissionId: string }) {
  const { data, error, reload } = useLoad<SubDetail>(`/submissions/${submissionId}`);
  const [earned, setEarned] = useState<Record<string, string>>({});
  const [ai, setAi] = useState('');
  const [comment, setComment] = useState('');
  const a = useAction();
  useEffect(() => {
    if (!data?.grade) return;
    setEarned(Object.fromEntries(data.grade.workDetail.map((r) => [r.questionId, String(r.earned)])));
    setAi(data.grade.aiScore === null ? '' : String(Math.round(data.grade.aiScore)));
    setComment(data.grade.teacherComment);
  }, [data]);
  if (!data) return <div className="page"><Err msg={error} /></div>;
  const g = data.grade;
  const save = () =>
    a.run(async () => {
      await api('PUT', `/submissions/${submissionId}/grade`, { earned, aiScore: ai === '' ? null : Number(ai), teacherComment: comment });
      reload();
    });
  return (
    <div className="page work-layout">
      <div className="work-main">
        <a href={`#/assignment/${data.assignment.id}`} className="muted small">
          ← {data.assignment.title}
        </a>
        <h1>{data.studentName}</h1>
        <div className="muted">
          Started {fmtDate(data.startedAt)} · turned in {fmtDate(data.submittedAt)} · {data.pasteCount} pastes into answers
        </div>
        {g && (
          <div className="card grade-card">
            <div className="row between">
              <div>
                <div className="muted small">Final</div>
                <div className="big-num">{pct(g.finalPercent)}</div>
              </div>
              <div>
                <div className="muted small">Work</div>
                <div className="mid-num">
                  {g.workScore} / {g.workMax}
                </div>
              </div>
              <div>
                <div className="muted small">AI use</div>
                <div className="mid-num">{g.aiScore === null ? 'No AI' : Math.round(g.aiScore)}</div>
              </div>
              <div>{g.status === 'reviewed' ? <Badge tone="info">Reviewed by you</Badge> : g.needsReview ? <Badge tone="warn">Needs review</Badge> : <Badge>Auto-graded</Badge>}</div>
            </div>
          </div>
        )}
        {data.assignment.questions.map((q, i) => {
          const r = g?.workDetail.find((x) => x.questionId === q.id);
          return (
            <div key={q.id} className={r?.needsReview ? 'card question review' : 'card question'}>
              <div className="row between">
                <strong>Question {i + 1}</strong>
                <span className="row">
                  <input className="small-input" type="number" min={0} max={q.points} step={0.5} value={earned[q.id] ?? ''} onChange={(e) => setEarned({ ...earned, [q.id]: e.target.value })} /> / {q.points}
                </span>
              </div>
              <Md text={q.prompt} />
              <div className="answer">{data.answers[q.id] || <span className="muted">No answer</span>}</div>
              <div className="muted small">
                Answer key: {q.answer} {r && `· ${r.note}`}
              </div>
            </div>
          );
        })}
        {data.reflection && (
          <div className="card">
            <strong>Student reflection</strong>
            <p>{data.reflection}</p>
          </div>
        )}
        <div className="card">
          <strong>Your review</strong>
          {g && g.aiDetail.length > 0 && (
            <div className="criteria">
              {g.aiDetail.map((c) => (
                <div key={c.key} className="criterion">
                  <div className="row between">
                    <span>
                      {c.label} <span className="muted small">(weight {c.weight})</span>
                    </span>
                    <span className="muted small">{Math.round(c.score * 100)}%</span>
                  </div>
                  <div className="bar">
                    <span style={{ width: `${c.score * 100}%` }} />
                  </div>
                  <div className="muted small">{c.note}</div>
                </div>
              ))}
            </div>
          )}
          <label className="field">
            <span className="field-label">AI-use score (0 to 100, blank for none)</span>
            <input className="small-input" type="number" min={0} max={100} value={ai} onChange={(e) => setAi(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Comment for the student</span>
            <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          <div className="row">
            <button className="primary" disabled={a.busy} onClick={save}>
              Save grade
            </button>
            <button disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/submissions/${submissionId}/regrade`), reload()))}>
              Re-run auto-grade
            </button>
            <button disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/submissions/${submissionId}/reopen`), go(`assignment/${data.assignment.id}`)))}>
              Reopen for the student
            </button>
          </div>
          <Err msg={a.error} />
        </div>
      </div>
      <div className="work-side">
        <div className="card">
          <strong>AI chat for this assignment</strong>
          <ChatLog messages={data.chat} viewer="teacher" />
        </div>
      </div>
    </div>
  );
}
