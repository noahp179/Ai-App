import { ChallengesCard } from './Growth';
import { LearnTab, ReadingNotes, ReviseCard, VersionsCard } from './AiLearning';
import { AskForPass } from './LiveClass';
import { LateMark, LateNote } from './TeacherTime';
import { useEffect, useRef, useState } from 'react';
import { AI_MODE_LABELS, thinkingKey, type GradeView, type StudentAssignment, type WorkPhoto } from '../../shared';
import { api, type ApiError, fmtDate, go, useEvents, useLoad } from '../api';
import { forget, keep, kept } from '../keep';
import { Badge, Empty, Err, Loading, Md, Tabs, pct, sure, tone, useAction } from '../ui';
import { TutorPanel } from './Chat';
import { StudentMap } from './Learning';
import { Stream } from './Stream';
import { insertAt, MathKeys, PhotoWork } from './StudyTools';
import { EssayCoach } from './Tutoring';
import { MathPreview, OralCheckCard, StudentToolsCard } from './Tools';
import { GroupsTab } from './Study';
import { FeedbackAsk, StepsCard } from './StudentTools';
import { ProjectsTab } from './Together';

interface WorkItem {
  id: string;
  title: string;
  kind: string;
  dueAt: string | null;
  aiMode: keyof typeof AI_MODE_LABELS;
  state: 'not_started' | 'started' | 'submitted' | 'excused';
  /** Extra questions made from what this student missed. Nobody assigned them. */
  practice: boolean;
  finalPercent: number | null;
}

export function StudentClassPage({ classId, tab }: { classId: string; tab: string }) {
  const k = useLoad<{ name: string; subject: string; teacherName: string }>(`/classes/${classId}`);
  const work = useLoad<WorkItem[]>(`/classes/${classId}/assignments`);
  useEvents((ev) => (ev === 'assigned' || ev === 'graded' || ev === 'reopened') && work.reload());
  // Soonest due first, with undated work after it. Finished work keeps the server's order, newest first.
  const when = (w: WorkItem) => (w.dueAt ? Date.parse(w.dueAt) : Infinity);
  const todo = (work.data ?? []).filter((w) => !w.practice && w.state !== 'submitted' && w.state !== 'excused').sort((x, y) => (when(x) === when(y) ? 0 : when(x) - when(y)));
  const extra = (work.data ?? []).filter((w) => w.practice && w.state !== 'submitted');
  const done = (work.data ?? []).filter((w) => w.state === 'submitted' || w.state === 'excused');
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{k.data?.name ?? 'Class'}</h1>
          <div className="muted">{[k.data?.subject, k.data?.teacherName].filter(Boolean).join(' · ')}</div>
          <Err msg={k.error} />
        </div>
        <AskForPass classId={classId} />
      </div>
      <Tabs
        active={tab}
        onChange={(t) => go(`class/${classId}/${t}`)}
        tabs={[
          { id: 'work', label: 'Homework' },
          { id: 'learn', label: 'Learn' },
          { id: 'skills', label: 'My skills' },
          { id: 'projects', label: 'Group projects' },
          { id: 'groups', label: 'Study groups' },
          { id: 'stream', label: 'Posts' },
        ]}
      />
      {tab === 'stream' ? (
        <Stream classId={classId} canPost={false} />
      ) : tab === 'learn' ? (
        <LearnTab key={classId} classId={classId} />
      ) : tab === 'skills' ? (
        <StudentMap classId={classId} />
      ) : tab === 'projects' ? (
        <ProjectsTab classId={classId} staff={false} />
      ) : tab === 'groups' ? (
        <GroupsTab classId={classId} staff={false} />
      ) : (
        <div>
          {!work.data && <Loading error={work.error} />}
          {work.data && work.data.length === 0 && <Empty>No work assigned yet. New work shows up here and in your notifications.</Empty>}
          {todo.length > 0 && <h2 className="section-title">To do</h2>}
          {todo.map((w) => (
            <WorkRow key={w.id} w={w} />
          ))}
          {work.data && work.data.length > 0 && todo.length === 0 && <Empty>You’re all caught up in this class.</Empty>}
          <FeedbackAsk classId={classId} />
          <ChallengesCard classId={classId} staff={false} />
          {extra.length > 0 && (
            <details className="card more">
              <summary>Extra practice, if you want it ({extra.length})</summary>
              <p className="muted small">New questions on things you missed. It doesn’t count toward your grade.</p>
              {extra.map((w) => (
                <WorkRow key={w.id} w={w} />
              ))}
            </details>
          )}
          {done.length > 0 && <h2 className="section-title">Turned in</h2>}
          {done.map((w) => (
            <WorkRow key={w.id} w={w} />
          ))}
        </div>
      )}
    </div>
  );
}

function WorkRow({ w }: { w: WorkItem }) {
  const late = !!w.dueAt && Date.parse(w.dueAt) < Date.now();
  return (
    <a className="card work-item" href={`#/assignment/${w.id}`}>
      <div>
        <strong>{w.title}</strong>
        <div className="muted small">
          <span className="cap">{w.kind}</span>
          {w.dueAt ? ` · ${late ? 'Was due' : 'Due'} ${fmtDate(w.dueAt)}` : ''} · AI tutor: {AI_MODE_LABELS[w.aiMode]}
        </div>
      </div>
      {w.state === 'excused' ? (
        <Badge>Excused</Badge>
      ) : w.state === 'submitted' ? (
        w.finalPercent !== null ? (
          <Badge tone={tone(w.finalPercent)}>{pct(w.finalPercent)}</Badge>
        ) : (
          <Badge tone="info">Turned in</Badge>
        )
      ) : late ? (
        <Badge tone="bad">{w.state === 'started' ? 'Late, not finished' : 'Missing'}</Badge>
      ) : w.state === 'started' ? (
        <Badge tone="warn">In progress</Badge>
      ) : (
        <Badge>Not started</Badge>
      )}
    </a>
  );
}

/**
 * Full-screen test mode. Leaving the page, the window or full screen is sent to the teacher, and a
 * cover asks the student to come back. It records; it can't stop a determined student, and says so to no one.
 */
function useLockdown(on: boolean, assignmentId: string) {
  const [away, setAway] = useState(false);
  const [outOfFull, setOutOfFull] = useState(false);
  const [count, setCount] = useState(0);
  const since = useRef<number | null>(null);
  useEffect(() => {
    if (!on) return;
    const send = (kind: string, awayMs = 0) => void api('POST', `/assignments/${assignmentId}/focus`, { kind, awayMs }).catch(() => {});
    const leave = () => {
      if (since.current !== null) return;
      since.current = Date.now();
      setAway(true);
      setCount((n) => n + 1);
      send('left');
    };
    const back = () => {
      if (since.current === null) return;
      send('returned', Date.now() - since.current);
      since.current = null;
      setAway(false);
    };
    const vis = () => (document.hidden ? leave() : back());
    const fs = () => {
      const out = !document.fullscreenElement;
      setOutOfFull(out);
      if (out) {
        setCount((n) => n + 1);
        send('exit_fullscreen');
      }
    };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    document.addEventListener('fullscreenchange', fs);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
      document.removeEventListener('fullscreenchange', fs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [on, assignmentId]);
  const enter = () => document.documentElement.requestFullscreen?.().catch(() => {});
  return { away, outOfFull, count, enter };
}

export function StudentAssignmentPage({ assignmentId }: { assignmentId: string }) {
  const [chat, setChat] = useState(false);
  const { data, error, reload } = useLoad<StudentAssignment>(`/assignments/${assignmentId}`);
  useEvents((ev, d) => d.assignmentId === assignmentId && (ev === 'graded' || ev === 'reopened') && reload());
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reflection, setReflection] = useState('');
  // Writing activity per question, so the teacher can see what was typed and what was pasted (and from where).
  const activity = useRef<Record<string, { typed: number; pastes: { chars: number; text: string; at: string }[]; ms: number; last?: number }>>({});
  const act = (qid: string) => (activity.current[qid] ??= { typed: 0, pastes: [], ms: 0 });
  const activityFor = (keys: string[]) => Object.fromEntries(keys.flatMap((k) => (activity.current[k] ? [[k, (({ last: _l, ...v }) => v)(activity.current[k])]] : [])));
  // What was changed here and the server hasn't confirmed. A copy stays on this device until it does.
  const pending = useRef<{ answers: Record<string, string>; reflection?: string }>({ answers: {} });
  const keepKey = `work:${assignmentId}`;
  const outgoing = () => ({ ...pending.current, answers: { ...pending.current.answers }, activity: activityFor(Object.keys(pending.current.answers)) });
  const [saved, setSaved] = useState<string>('');
  const [nowMs, setNowMs] = useState(Date.now());
  const a = useAction();
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const [photos, setPhotos] = useState<WorkPhoto[]>([]);
  // The answer box the student was last in, so the math keys type into it.
  const [focus, setFocus] = useState<{ key: string; qid: string } | null>(null);
  const focusEl = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const track = (key: string, qid: string) => ({
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      focusEl.current = e.currentTarget;
      setFocus({ key, qid });
    },
  });

  useEffect(() => {
    setPhotos(data?.photos ?? []);
  }, [data?.photos]);
  useEffect(() => {
    if (data?.submission) {
      if (data.submission.submittedAt) {
        pending.current = { answers: {} };
        forget(keepKey);
      } else pending.current = kept<typeof pending.current>(keepKey) ?? { answers: {} };
      setAnswers({ ...data.submission.answers, ...pending.current.answers });
      setReflection(pending.current.reflection ?? data.submission.reflection);
      if (data.submission.activity) activity.current = { ...data.submission.activity, ...activity.current };
    }
  }, [data?.submission?.startedAt, data?.submission?.submittedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const started = !!data?.submission;
  const submitted = !!data?.submission?.submittedAt;
  // Save every few seconds while working, and straight away when the student leaves the page or the tab.
  useEffect(() => {
    if (!started || submitted) return;
    let saving = false;
    const save = () => {
      const sent = outgoing();
      if (saving || (!Object.keys(sent.answers).length && sent.reflection === undefined)) return;
      saving = true;
      api<{ answers: Record<string, string> }>('PUT', `/assignments/${assignmentId}/draft`, sent)
        .then((r) => {
          const p = pending.current;
          for (const [k, v] of Object.entries(sent.answers)) if (p.answers[k] === v) delete p.answers[k];
          if (p.reflection === sent.reflection) delete p.reflection;
          if (Object.keys(p.answers).length || p.reflection !== undefined) keep(keepKey, p);
          else forget(keepKey);
          // Another tab may have saved answers too. Show those, but never over something being typed here.
          setAnswers({ ...r.answers, ...p.answers });
          setSaved(`Saved ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`);
        })
        .catch((e: ApiError) => {
          // Turned in from another tab: show that instead of asking for more work.
          if (e.status === 409) return reload();
          setSaved('Not saved online yet. Your work is safe on this device, and it keeps trying.');
        })
        .finally(() => (saving = false));
    };
    const t = setInterval(save, 4000);
    const hide = () => document.hidden && save();
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', hide);
      save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, submitted, assignmentId]);
  useEffect(() => {
    if (!data?.timeLimitMin || !started || submitted) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [data?.timeLimitMin, started, submitted]);

  if (!data) return <Loading page error={error} />;
  const deadline = data.timeLimitMin && data.submission ? Date.parse(data.submission.startedAt) + data.timeLimitMin * 60_000 : null;
  const left = deadline ? Math.max(0, deadline - nowMs) : null;
  const edit = (id: string, v: string) => {
    pending.current.answers[id] = v;
    keep(keepKey, pending.current);
    setAnswers((cur) => ({ ...cur, [id]: v }));
  };
  const typeSymbol = (sym: string) => {
    const el = focusEl.current;
    if (!el || !focus) return;
    const { value, cursor } = insertAt(el, sym);
    edit(focus.key, value);
    act(focus.key).typed += 1;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  };
  const onPaste = (qid: string) => (e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text');
    act(qid).pastes.push({ chars: text.length, text: text.slice(0, 400), at: new Date().toISOString() });
  };
  const onKey = (qid: string) => (e: React.KeyboardEvent) => {
    const x = act(qid);
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) x.typed += 1;
    const t = Date.now();
    if (x.last && t - x.last < 60_000) x.ms += t - x.last;
    x.last = t;
  };
  const submit = () =>
    a.run(async () => {
      await api('POST', `/assignments/${assignmentId}/submit`, outgoing()).catch((e: ApiError) => {
        throw e.status === 0 ? new Error('This isn’t turned in yet, because TeachAID can’t be reached. Your answers are safe on this device. Check your internet, then turn it in again.') : e;
      });
      pending.current = { answers: {} };
      forget(keepKey);
      reload();
      window.scrollTo(0, 0);
    });
  const askSubmit = () => {
    const blank = data.questions.map((q, i) => ((answers[q.id] ?? '').trim() || photos.some((p) => p.questionId === q.id) ? 0 : i + 1)).filter(Boolean);
    const left = blank.length ? (blank.length === 1 ? `Question ${blank[0]} is blank. ` : `Questions ${blank.slice(0, -1).join(', ')} and ${blank.at(-1)} are blank. `) : '';
    sure(`${left}Turn in your work now? You can’t change your answers after.`, 'Turn it in', submit);
  };
  const graded = submitted && !!data.grade && (!data.grade.needsReview || data.grade.status === 'reviewed');
  const released = graded && (!data.reviewOpensAt || Date.parse(data.reviewOpensAt) <= Date.now());
  // Once work is turned in, the page is about the result. The tutor opens only when the student asks for it.
  const canChat = submitted ? released || (!graded && data.aiMode !== 'off') : data.aiMode !== 'off' && started;
  const showTutor = canChat && (!submitted || chat);
  const locked = data.lockdown && started && !submitted;
  const hasEq = (data.tools ?? []).includes('equation');

  return (
    <div className={showTutor ? 'page work-layout' : 'page'}>
      {showTutor && !submitted && <JumpToTutor />}
      {locked && <LockdownCover assignmentId={assignmentId} />}
      <div className="work-main">
        <h1>{data.title}</h1>
        <div className="muted">
          <span className="cap">{data.kind}</span> {data.dueAt ? `· due ${fmtDate(data.dueAt)}` : ''} · AI tutor: {AI_MODE_LABELS[data.aiMode]}
          {data.timeLimitMin ? ` · ${data.timeLimitMin} minute limit` : ''}
          {data.extraTimePct ? ` (includes your ${data.extraTimePct}% extra time)` : ''}
          {data.lockdown ? ' · full-screen mode' : ''}
        </div>
        <LateNote key={data.submission?.submittedAt ?? 'open'} assignmentId={assignmentId} />
        {data.instructions && <Md text={data.instructions} />}
        {data.materials && <ReadingNotes assignmentId={assignmentId} text={data.materials} level={data.readingLevel} />}
        {!started ? (
          <div className="card">
            <p>{data.timeLimitMin ? `The ${data.timeLimitMin} minute timer starts when you click Start.` : 'Your answers save automatically as you work.'}</p>
            {data.lockdown && <p className="notice">This opens full screen. If you switch tabs, leave the window or exit full screen, your teacher sees when and for how long.</p>}
            <button
              className="primary"
              onClick={() => {
                if (data.lockdown) void document.documentElement.requestFullscreen?.().catch(() => {});
                void a.run(async () => (await api('POST', `/assignments/${assignmentId}/start`), reload()));
              }}
            >
              Start
            </button>
            <Err msg={a.error} />
          </div>
        ) : (
          <>
            {left !== null && !submitted && (
              <div className={left < 120_000 ? 'alert time-left bad' : 'alert time-left'} role="timer">
                {left === 0 ? (
                  <>
                    <span>Time is up. Turn in what you have now.</span>
                    <button className="small" disabled={a.busy} onClick={submit}>
                      Turn in
                    </button>
                  </>
                ) : (
                  <>
                    Time left: {Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}
                  </>
                )}
              </div>
            )}
            {submitted && data.oralCheck && <OralCheckCard assignmentId={assignmentId} />}
            {data.revise && <ReviseCard assignmentId={assignmentId} revise={data.revise} percent={data.grade?.finalPercent ?? null} onChange={reload} />}
            {submitted && <GradeCard grade={data.grade} />}
            {data.questions.map((q, i) => {
              const result = data.grade?.workDetail.find((r) => r.questionId === q.id);
              return (
                <div key={q.id} className="card question">
                  <div className="row between">
                    <strong>Question {i + 1}</strong>
                    <span className="muted small">{result && data.grade && (!data.grade.needsReview || data.grade.status === 'reviewed') ? `${result.earned} / ${result.max}` : `${q.points} ${q.points === 1 ? 'point' : 'points'}`}</span>
                  </div>
                  <Md text={q.prompt} />
                  {q.type === 'mc' ? (
                    <div className="choices">
                      {(q.choices ?? []).map((c) => (
                        <label key={c} className="check">
                          <input type="radio" name={q.id} disabled={submitted} checked={answers[q.id] === c} onChange={() => edit(q.id, c)} /> {c}
                        </label>
                      ))}
                    </div>
                  ) : q.type === 'long' ? (
                    <>
                      <textarea rows={6} aria-label={`Answer to question ${i + 1}`} disabled={submitted} value={answers[q.id] ?? ''} onPaste={onPaste(q.id)} onKeyDown={onKey(q.id)} onChange={(e) => edit(q.id, e.target.value)} />
                      {!submitted && data.aiMode !== 'off' && <EssayCoach assignmentId={assignmentId} questionId={q.id} text={answers[q.id] ?? ''} disabled={!started} />}
                    </>
                  ) : (
                    <input aria-label={`Answer to question ${i + 1}`} placeholder={submitted ? '' : q.type === 'numeric' ? 'Type a number' : 'Type your answer'} inputMode={q.type === 'numeric' ? 'decimal' : 'text'} disabled={submitted} value={answers[q.id] ?? ''} onPaste={onPaste(q.id)} onKeyDown={onKey(q.id)} onChange={(e) => edit(q.id, e.target.value)} {...track(q.id, q.id)} />
                  )}
                  {data.showThinking && q.type !== 'long' && (
                    <div className="thinking">
                      <label className="field-label" htmlFor={`think-${q.id}`}>
                        Show your thinking
                      </label>
                      <textarea
                        id={`think-${q.id}`}
                        rows={3}
                        disabled={submitted}
                        placeholder="Write your steps: what you did first, and why."
                        value={answers[thinkingKey(q.id)] ?? ''}
                        onPaste={onPaste(thinkingKey(q.id))}
                        onKeyDown={onKey(thinkingKey(q.id))}
                        onChange={(e) => edit(thinkingKey(q.id), e.target.value)}
                        {...track(thinkingKey(q.id), q.id)}
                      />
                    </div>
                  )}
                  {!submitted && hasEq && q.type !== 'mc' && q.type !== 'long' && <MathPreview text={answers[q.id] ?? ''} />}
                  {!submitted && hasEq && focus?.qid === q.id && q.type !== 'mc' && <MathKeys onKey={typeSymbol} />}
                  {q.type !== 'mc' && <PhotoWork assignmentId={assignmentId} questionId={q.id} photos={photos} editable={!submitted} onChange={setPhotos} />}
                  {result && submitted && <div className="muted small">{result.note}</div>}
                </div>
              );
            })}
            {data.revise && <VersionsCard key={`${data.submission?.submittedAt}-${data.revise.revising}`} path={`/assignments/${assignmentId}/versions`} questions={data.questions} answers={answers} />}
            {!submitted && <StudentToolsCard tools={data.tools} tutorOn={showTutor} />}
            {data.aiMode !== 'off' && (!submitted || reflection) && (
              <div className="card">
                <strong>Reflection</strong>
                <p className="muted small">In a sentence or two: how did the AI tutor help you, and what did you figure out yourself? This counts toward your AI-use score.</p>
                <textarea rows={3} aria-label="Reflection" disabled={submitted} value={reflection} onChange={(e) => ((pending.current.reflection = e.target.value), keep(keepKey, pending.current), setReflection(e.target.value))} />
              </div>
            )}
            {!submitted && (
              <div className="row">
                <button className="primary" disabled={a.busy} onClick={askSubmit}>
                  Turn in
                </button>
                <span className="muted small" role="status">{saved}</span>
              </div>
            )}
            {submitted && canChat && (
              <button aria-expanded={chat} onClick={() => setChat(!chat)}>
                {chat ? 'Close the tutor' : released ? 'Go over my answers with the tutor' : 'See my tutor chat'}
              </button>
            )}
            {graded && !released && <p className="muted small">You can go over your answers with the tutor after {fmtDate(data.reviewOpensAt)}, once everyone has handed in.</p>}
            <Err msg={a.error} />
          </>
        )}
        {started && data.kind !== 'test' && !data.lockdown && (
          <p>
            <a href={`#/assignment/${assignmentId}/print`}>Print this</a>
          </p>
        )}
        {data.kind === 'homework' && !data.timeLimitMin && !submitted && !locked && <StepsCard assignmentId={assignmentId} />}
      </div>
      {showTutor && (
        <div className="work-side" ref={submitted ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>
          {released ? <TutorPanel key="review" assignmentId={assignmentId} review /> : <TutorPanel key="work" assignmentId={assignmentId} getDraft={() => answersRef.current} closed={submitted} />}
        </div>
      )}
    </div>
  );
}

/** On a phone the tutor sits under the questions. This jumps to it, and hides once it is on screen. */
function JumpToTutor() {
  const [there, setThere] = useState(false);
  useEffect(() => {
    const side = document.querySelector('.work-side');
    if (!side) return;
    const seen = new IntersectionObserver(([e]) => setThere(!!e?.isIntersecting), { rootMargin: '0px 0px -160px 0px' });
    seen.observe(side);
    return () => seen.disconnect();
  }, []);
  if (there) return null;
  return (
    <button className="primary jump-tutor" onClick={() => document.querySelector('.work-side')?.scrollIntoView({ behavior: 'smooth' })}>
      Ask the tutor
    </button>
  );
}

function GradeCard({ grade }: { grade: GradeView | null }) {
  if (!grade) return <div className="card">Turned in. Your grade will appear here.</div>;
  if (grade.needsReview && grade.status !== 'reviewed') return <div className="card">Turned in. Some answers need your teacher to grade them, so your grade will appear soon.</div>;
  return (
    <div className="card grade-card">
      <div className="row between">
        <div>
          <div className="muted small">Final grade</div>
          <div className="big-num">{pct(grade.finalPercent)}</div>
        </div>
        <div>
          <div className="muted small">Work</div>
          <div className="mid-num">
            {grade.workScore} / {grade.workMax}
          </div>
        </div>
        <div>
          <div className="muted small">AI use</div>
          <div className="mid-num">{grade.aiScore === null ? 'No AI used' : `${Math.round(grade.aiScore)} / 100`}</div>
        </div>
      </div>
      {grade.teacherComment && (
        <div className="notice">
          <strong>Your teacher:</strong> {grade.teacherComment}
        </div>
      )}
      {grade.aiDetail.length > 0 && (
        <details className="criteria">
          <summary>How your AI use was marked</summary>
          {grade.aiDetail.map((c) => (
            <div key={c.key} className="criterion">
              <div className="row between">
                <span>{c.label}</span>
                <span className="muted small">{Math.round(c.score * 100)}%</span>
              </div>
              <div className="bar">
                <span style={{ width: `${c.score * 100}%` }} />
              </div>
              <div className="muted small">{c.note}</div>
            </div>
          ))}
        </details>
      )}
      <LateMark grade={grade} />
      {grade.revision && (
        <p className="muted small">
          Revised {grade.revision.count === 1 ? 'once' : `${grade.revision.count} times`}. Before: {pct(grade.revision.before)}. This version by itself: {pct(grade.revision.own)}.
        </p>
      )}
    </div>
  );
}

function LockdownCover({ assignmentId }: { assignmentId: string }) {
  const lock = useLockdown(true, assignmentId);
  if (!lock.away && !lock.outOfFull) return lock.count ? <div className="lock-count">Left the test {lock.count} time{lock.count === 1 ? '' : 's'}</div> : null;
  return (
    <div className="lock-cover" role="alertdialog" aria-label="You left the test">
      <div className="card">
        <h2>You left the test</h2>
        <p>Your teacher can see each time you leave and for how long. Come back to keep working; your answers are saved.</p>
        <button className="primary" onClick={() => void lock.enter()}>
          Return to the test
        </button>
      </div>
    </div>
  );
}
