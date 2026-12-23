import { VersionsCard } from './AiLearning';
import { CommentBank, LateMark } from './TeacherTime';
import { useEffect, useState } from 'react';
import { thinkingKey, type Assignment, type ChatMessage, type GradeView, type WorkPhoto, type WritingView } from '../../shared';
import { api, ago, fmtDate, go, useLoad } from '../api';
import { Restored, useKeptForm } from '../keep';
import { Badge, Err, Loading, Md, pct, useAction } from '../ui';
import { ChatLog } from './Chat';
import { PhotoWork } from './StudyTools';
import { RubricGrader } from './Marks';
import { DraftReplay } from './Tutoring';
import { OralCheckTeacherCard } from './Tools';
import { describeAcc, FocusCard, useClassAccommodations } from './Supports';

interface WorkView {
  student: { id: string; name: string; email: string; group: string };
  classId: string;
  assignment: Assignment;
  target: { dueAt: string | null; dueOverride: string | null; excused: boolean; reason: string; assignedAt: string };
  submission: { id: string; startedAt: string; submittedAt: string | null; answers: Record<string, string>; reflection: string; pasteCount: number } | null;
  grade: GradeView | null;
  chat: ChatMessage[];
  photos?: WorkPhoto[];
  reviewChat: ChatMessage[];
  sessionId: string | null;
  edits: { action: string; createdAt: string; teacherName: string }[];
  prev: string | null;
  next: string | null;
}

const toLocal = (iso: string | null) => (iso ? new Date(Date.parse(iso) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

/** Everything about one student's work on one assignment, with every teacher edit in one place. */
export function WorkPage({ assignmentId, studentId }: { assignmentId: string; studentId: string }) {
  const { data, error, reload } = useLoad<WorkView>(`/assignments/${assignmentId}/students/${studentId}/work`);
  const writing = useLoad<WritingView[]>(`/assignments/${assignmentId}/students/${studentId}/writing`, [data?.submission?.submittedAt]);
  const [earned, setEarned] = useState<Record<string, string>>({});
  const [rubric, setRubric] = useState<Record<string, Record<string, number>>>({});
  const [ai, setAi] = useState('');
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reflection, setReflection] = useState('');
  const [due, setDue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [saved, setSaved] = useState('');
  const [shown, setShown] = useState<WorkView | null>(null);
  const a = useAction();
  const save = useAction();
  const accs = useClassAccommodations(data?.classId ?? null);
  useEffect(() => {
    if (!data) return;
    setEarned(Object.fromEntries((data.grade?.workDetail ?? []).map((r) => [r.questionId, r.needsReview ? '' : String(r.earned)])));
    setRubric(Object.fromEntries((data.grade?.workDetail ?? []).filter((r) => r.rubric).map((r) => [r.questionId, r.rubric!])));
    setAi(data.grade?.aiScore === null || data.grade?.aiScore === undefined ? '' : String(Math.round(data.grade.aiScore)));
    setComment(data.grade?.teacherComment ?? '');
    setAnswers(data.submission?.answers ?? {});
    setReflection(data.submission?.reflection ?? '');
    setDue(toLocal(data.target.dueAt));
    setEditing(false);
    setConfirmClear(false);
    setShown(data);
  }, [data]);
  // A comment half written when the teacher moves on to the next student comes back with that student.
  const mine = useKeptForm(
    data ? `grade:${data.assignment.id}:${data.student.id}` : 'grade',
    data && shown === data ? { earned, rubric, ai, comment, answers, reflection } : null,
    (v) => (setEarned(v.earned), setRubric(v.rubric), setAi(v.ai), setComment(v.comment), setAnswers(v.answers), setReflection(v.reflection)),
    data,
  );
  const [chat, setChat] = useState(false);
  if (!data) return <Loading page error={error} />;
  const x = data.assignment;
  const sub = data.submission;
  const g = data.grade;
  const done = (msg: string) => {
    setSaved(msg);
    reload();
  };
  const saveGrade = () =>
    save.run(async () => {
      await api('PUT', `/submissions/${sub!.id}/grade`, { earned, rubric, aiScore: ai === '' ? null : Number(ai), teacherComment: comment });
      mine.done();
      done('Grade saved.');
    });
  const saveAnswers = () =>
    a.run(async () => {
      await api('PUT', `/assignments/${x.id}/students/${data.student.id}/submission`, { answers, reflection });
      mine.done();
      done(sub ? 'Answers saved and re-graded.' : 'Submission entered and graded.');
    });
  const late = sub?.submittedAt && data.target.dueAt && sub.submittedAt > data.target.dueAt;

  return (
    <div className={chat ? 'page work-layout' : 'page grade-page'}>
      <div className="work-main">
        <div className="row between nowrap">
          <a href={`#/assignment/${x.id}`}>← {x.title}</a>
          <div className="row nowrap">
            <button aria-label="Previous student" disabled={!data.prev} onClick={() => go(`work/${x.id}/${data.prev}`)}>
              ←<span className="wide-only"> Previous</span>
            </button>
            <button aria-label="Next student" disabled={!data.next} onClick={() => go(`work/${x.id}/${data.next}`)}>
              <span className="wide-only">Next </span>→
            </button>
          </div>
        </div>
        <h1>{data.student.name}</h1>
        {(data.student.group || data.target.reason !== 'class') && (
          <div className="muted">
            {[data.student.group && `Group ${data.student.group}`, data.target.reason !== 'class' && `auto-assigned (${data.target.reason})`].filter(Boolean).join(' · ')}
          </div>
        )}
        <div className="row wrap status-row">
          {data.target.excused ? (
            <Badge tone="info">Excused</Badge>
          ) : sub?.submittedAt ? (
            <Badge tone="good">Submitted {fmtDate(sub.submittedAt)}</Badge>
          ) : sub ? (
            <Badge tone="warn">Started {fmtDate(sub.startedAt)}, not submitted</Badge>
          ) : (
            <Badge>Not started</Badge>
          )}
          {late && <Badge tone="warn">Late</Badge>}
          {data.target.dueAt && <span className="muted small">Due {fmtDate(data.target.dueAt)}{data.target.dueOverride ? ' (extended)' : ''}</span>}
          {!!sub?.pasteCount && <span className="muted small">{sub.pasteCount} paste{sub.pasteCount === 1 ? '' : 's'} into answers</span>}
          {accs.get(data.student.id) && <Badge tone="info">Accommodations: {describeAcc(accs.get(data.student.id)!) || accs.get(data.student.id)!.notes}</Badge>}
        </div>
        <div className="row wrap grade-links">
          <a href={`#/class/${data.classId}/student/${data.student.id}`}>All of {data.student.name.split(' ')[0]}’s work</a>
          {(data.chat.length > 0 || data.reviewChat.length > 0) && (
            <button className="link" aria-expanded={chat} onClick={() => setChat(!chat)}>
              {chat ? 'Close the tutor chat' : 'See the tutor chat'}
            </button>
          )}
        </div>
        {saved && <div className="alert" role="status">{saved}</div>}
        <Restored on={mine.restored} undo={mine.undo} />
        {x.lockdown && sub && <FocusCard assignmentId={x.id} studentId={data.student.id} />}
        {x.oralCheck && sub?.submittedAt && <OralCheckTeacherCard assignmentId={x.id} studentId={data.student.id} />}
        <Err msg={a.error ?? error} />

        {g && !data.target.excused && (
          <div className="card grade-card">
            <div className="row between">
              <div>
                <div className="muted small">Final</div>
                <div className="big-num">{g.needsReview && g.status !== 'reviewed' ? '–' : pct(g.finalPercent)}</div>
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
              <div>{g.status === 'reviewed' ? <Badge tone="info">Reviewed</Badge> : g.needsReview ? <Badge tone="warn">Needs grading</Badge> : <Badge>Auto-graded</Badge>}</div>
            </div>
            <LateMark grade={g} onWaive={(waived) => a.run(async () => (await api('PUT', `/submissions/${sub!.id}/late`, { waived }), done(waived ? 'Late penalty waived.' : 'Late penalty applied.')))} />
          </div>
        )}

        {sub && <VersionsCard path={`/assignments/${assignmentId}/students/${studentId}/versions`} questions={data.assignment.questions} answers={sub.answers} />}
        <div className="row between">
          <h3 className="no-margin">Answers</h3>
          {!editing ? (
            <button onClick={() => setEditing(true)}>{sub ? 'Edit answers' : 'Enter answers for the student'}</button>
          ) : (
            <div className="row">
              <button className="primary" disabled={a.busy} onClick={saveAnswers}>
                Save answers and re-grade
              </button>
              <button onClick={() => (setEditing(false), setAnswers(sub?.answers ?? {}))}>Cancel</button>
            </div>
          )}
        </div>
        {editing && <p className="muted small">Use this to fix a typo the student reported, or to enter work handed in on paper. The change is recorded below and the student is notified.</p>}
        {x.questions.map((q, i) => {
          const r = g?.workDetail.find((y) => y.questionId === q.id);
          return (
            <div key={q.id} className={r?.needsReview ? 'card question review' : 'card question'}>
              <div className="row between">
                <strong>Question {i + 1}</strong>
                {g && !editing ? (
                  <span className="row">
                    <input className="small-input" aria-label={`Points for question ${i + 1}`} type="number" min={0} max={q.points} step={0.5} value={earned[q.id] ?? ''} onChange={(e) => setEarned({ ...earned, [q.id]: e.target.value })} /> / {q.points}
                  </span>
                ) : (
                  <span className="muted small">{q.points} {q.points === 1 ? 'point' : 'points'}</span>
                )}
              </div>
              <Md text={q.prompt} />
              {editing ? (
                q.type === 'mc' ? (
                  <select aria-label="Answer" value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}>
                    <option value="">No answer</option>
                    {(q.choices ?? []).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : q.type === 'long' ? (
                  <textarea aria-label="Answer" rows={4} value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
                ) : (
                  <input aria-label="Answer" value={answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
                )
              ) : (
                <div className="answer">{sub?.answers[q.id] || <span className="muted">No answer</span>}</div>
              )}
              {x.showThinking && q.type !== 'long' && !editing && (
                <div className="thinking-view">
                  <span className="field-label">Their working</span>
                  <div>{sub?.answers[thinkingKey(q.id)] || <span className="muted">No working shown</span>}</div>
                </div>
              )}
              {!editing && <PhotoWork assignmentId={x.id} questionId={q.id} photos={data.photos ?? []} editable={false} onChange={() => {}} />}
              {!editing && <WritingLine w={writing.data?.find((y) => y.questionId === q.id)} />}
              {!editing && q.type === 'long' && <DraftReplay assignmentId={x.id} studentId={data.student.id} questionId={q.id} />}
              {g && !editing && sub && q.rubricId && (
                <RubricGrader
                  submissionId={sub.id}
                  question={q}
                  picks={rubric[q.id] ?? {}}
                  onChange={(p) => {
                    setRubric({ ...rubric, [q.id]: p });
                    setEarned({ ...earned, [q.id]: '' });
                  }}
                />
              )}
              <div className="muted small">
                Answer key: {q.answer} {r && `· ${r.note}`}
              </div>
            </div>
          );
        })}
        {(editing || sub?.reflection) && (
          <div className="card">
            <strong>Student reflection</strong>
            {editing ? <textarea aria-label="Student reflection" rows={2} value={reflection} onChange={(e) => setReflection(e.target.value)} /> : <p>{sub?.reflection}</p>}
          </div>
        )}

        {g && !editing && (
          <div className="card">
            <h3>Grade</h3>
            {g.aiDetail.length > 0 && (
              <details className="fold">
                <summary>How AI use was marked</summary>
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
              </details>
            )}
            <div className="form-grid">
              <label>
                AI-use score (0 to 100, blank for none)
                <input type="number" min={0} max={100} value={ai} onChange={(e) => setAi(e.target.value)} />
              </label>
              <label className="span2">
                Comment for the student
                <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
              </label>
              <div className="span2">
                <CommentBank value={comment} onChange={setComment} />
              </div>
            </div>
            <Err msg={save.error} />
            <div className="row wrap">
              <button className={data.next ? '' : 'primary'} disabled={save.busy} onClick={saveGrade}>
                Save grade
              </button>
              {data.next && (
                <button
                  className="primary"
                  disabled={save.busy}
                  onClick={() =>
                    save.run(async () => {
                      await api('PUT', `/submissions/${sub!.id}/grade`, { earned, rubric, aiScore: ai === '' ? null : Number(ai), teacherComment: comment });
                      mine.done();
                      setSaved('');
                      go(`work/${x.id}/${data.next}`);
                    })
                  }
                >
                  Save and next student →
                </button>
              )}
              <button disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/submissions/${sub!.id}/regrade`), done('Re-graded automatically.')))}>
                Re-run auto-grade
              </button>
            </div>
          </div>
        )}

        <details className="card more">
          <summary>Extension, excuse or a new attempt</summary>
          <div className="row wrap">
            <label className="inline-field">
              Due for this student
              <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
            <button disabled={a.busy || !due} onClick={() => a.run(async () => (await api('PUT', `/assignments/${x.id}/students/${data.student.id}`, { dueOverride: new Date(due).toISOString() }), done('Due date changed.')))}>
              Give extension
            </button>
            {data.target.dueOverride && (
              <button className="link" onClick={() => a.run(async () => (await api('PUT', `/assignments/${x.id}/students/${data.student.id}`, { dueOverride: null }), done('Extension removed.')))}>
                Remove extension
              </button>
            )}
          </div>
          <div className="row wrap">
            <button onClick={() => a.run(async () => (await api('PUT', `/assignments/${x.id}/students/${data.student.id}`, { excused: !data.target.excused }), done(data.target.excused ? 'No longer excused.' : 'Excused. This assignment no longer counts for the student.')))}>
              {data.target.excused ? 'Remove excuse' : 'Excuse from this assignment'}
            </button>
            {sub?.submittedAt && (
              <button onClick={() => a.run(async () => (await api('POST', `/submissions/${sub.id}/reopen`), done('Reopened. The student can change their answers and turn it in again.')))}>
                Reopen so the student can resubmit
              </button>
            )}
            {sub &&
              (confirmClear ? (
                <>
                  <span className="small">Delete the answers and grade?</span>
                  <button className="danger" onClick={() => a.run(async () => (await api('DELETE', `/assignments/${x.id}/students/${data.student.id}/submission`), done('Attempt cleared. The student can start again.')))}>
                    Yes, clear it
                  </button>
                  <button onClick={() => setConfirmClear(false)}>Keep it</button>
                </>
              ) : (
                <button className="link danger" onClick={() => setConfirmClear(true)}>
                  Clear the attempt
                </button>
              ))}
          </div>
        </details>

        {data.edits.length > 0 && (
          <div className="card">
            <h3>Change history</h3>
            <ul className="list">
              {data.edits.map((e, i) => (
                <li key={i}>
                  {e.action} <span className="muted small">· {e.teacherName} · {ago(e.createdAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {chat && (
      <div className="work-side">
        {data.chat.length > 0 && <div className="card">
          <div className="row between">
            <strong>Tutor chat for this assignment</strong>
            {data.sessionId && <a className="small" href={`#/class/${data.classId}/live/${data.sessionId}`}>Open in live monitor</a>}
          </div>
          <ChatLog messages={data.chat} viewer="teacher" />
        </div>}
        {data.reviewChat.length > 0 && (
          <div className="card">
            <strong>Answer review chat</strong>
            <p className="muted small">After grading, the student asked the tutor to explain answers. This chat does not count toward the AI-use score.</p>
            <ChatLog messages={data.reviewChat} viewer="teacher" />
          </div>
        )}
      </div>
      )}
    </div>
  );
}


const SOURCE_TONE = { tutor: 'bad', classmate: 'bad', outside: 'warn', question: 'plain' } as const;

/** How the student wrote one answer: typed or pasted, from where, and how long they spent. */
function WritingLine({ w }: { w: WritingView | undefined }) {
  if (!w || (!w.typed && !w.pasted)) return null;
  return (
    <div className="writing">
      <span className="muted small">
        Typed {w.typed} characters{w.pasted ? ` · pasted ${w.pasted} (${w.pastedPct}% of the answer)` : ''}
        {w.minutes ? ` · ${w.minutes < 1 ? 'under a minute' : `${Math.round(w.minutes)} min`} writing` : ''}
      </span>
      {w.pastes.map((p, i) => (
        <div key={i} className="paste">
          <Badge tone={SOURCE_TONE[p.source]}>{p.detail}</Badge> <span className="muted small">“{p.snippet}{p.snippet.length >= 160 ? '…' : ''}”</span>
        </div>
      ))}
    </div>
  );
}
