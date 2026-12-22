import { useEffect, useRef, useState } from 'react';
import type { ReviewDue, ReviewQuizView, StudyGroupSummary, StudyGroupView, StudyPlan, StudyPlanItem } from '../../shared';
import { ago, api, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Md, Tabs, useAction, sure } from '../ui';
import { TutorPanel } from './Chat';

const PLAN_LABEL: Record<StudyPlanItem['kind'], { text: string; tone: 'bad' | 'warn' | 'info' | 'good' | 'plain' }> = {
  overdue: { text: 'Catch up', tone: 'bad' },
  due: { text: 'Due soon', tone: 'warn' },
  test_prep: { text: 'Test prep', tone: 'info' },
  review: { text: 'Review', tone: 'good' },
  practice: { text: 'Practice', tone: 'plain' },
  study: { text: 'Study', tone: 'plain' },
};

/** Today's plan on the student home page: what to do first, and roughly how long it takes. */
export function TodayPlan() {
  const { data, error, reload } = useLoad<StudyPlan>('/me/plan');
  useEvents((ev) => (ev === 'assigned' || ev === 'graded' || ev === 'reopened') && reload());
  if (!data) return <Loading error={error} />;
  const left = data.items.filter((i) => !i.done);
  return (
    <section className="card plan">
      <div className="row between">
        <div>
          <h2>Today's plan</h2>
          <div className="muted small">
            {left.length ? `${left.length} thing${left.length === 1 ? '' : 's'} to do · about ${data.minutesLeft} minutes` : 'All done for today. Nice work.'}
            {data.doneCount > 0 && ` · ${data.doneCount} done`}
          </div>
        </div>
      </div>
      <ol className="plan-list">
        {data.items.map((i) => (
          <li key={i.key} className={i.done ? 'done' : ''}>
            <a href={`#/${i.link}`}>
              <span className="plan-check" aria-hidden>
                {i.done ? '✓' : ''}
              </span>
              <span className="plan-body">
                <span className="row tight">
                  <Badge tone={PLAN_LABEL[i.kind].tone}>{PLAN_LABEL[i.kind].text}</Badge>
                  <strong>{i.title}</strong>
                </span>
                <span className="muted small">
                  {i.className} · {i.detail}
                </span>
              </span>
              {!i.done && <span className="muted small nowrap">{i.minutes} min</span>}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Skills that are due to come back, and the next few after that. */
export function ReviewsCard() {
  const { data } = useLoad<{ today: string; due: ReviewDue[]; upcoming: ReviewDue[]; doneToday: { classId: string; code: string; score: number }[] }>('/me/reviews');
  if (!data || (!data.due.length && !data.upcoming.length)) return null;
  const when = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <section className="card">
      <h3>Quick reviews</h3>
      <p className="muted small">Three questions each, so you don’t forget what you’ve learned. Get them right and the next one waits longer.</p>
      {data.due.length > 0 && (
        <div className="stack">
          {data.due.map((r) => (
            <a key={r.classId + r.code} className="review-row" href={`#/review/${r.classId}/${r.code}`}>
              <span>
                <strong>{r.description.replace(/\.$/, '')}</strong>
                <div className="muted small">{r.className} · {r.code} · you know this {r.mastery}%</div>
              </span>
              <Badge tone={r.overdueDays ? 'warn' : 'good'}>{r.overdueDays ? r.overdueDays === 1 ? '1 day late' : `${r.overdueDays} days late` : 'Due today'}</Badge>
            </a>
          ))}
        </div>
      )}
      {data.upcoming.length > 0 && (
        <div className="muted small upcoming">
          Next one: {when(data.upcoming[0]!.dueOn)}
        </div>
      )}
    </section>
  );
}

/** A 3-question review of one skill, checked straight away. */
export function ReviewQuizPage({ classId, code }: { classId: string; code: string }) {
  const [quiz, setQuiz] = useState<ReviewQuizView | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const a = useAction();
  useEffect(() => {
    void a.run(async () => setQuiz(await api<ReviewQuizView>('POST', '/me/reviews/start', { classId, code })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, code]);
  if (!quiz) return <Loading page error={a.error} />;
  const done = !!quiz.results;
  const right = quiz.results?.filter((r) => r.correct).length ?? 0;
  return (
    <div className="page narrow-page">
      <a className="muted small" href="#/">
        ← Back to today's plan
      </a>
      <h1>
        Quick review
      </h1>
      <p className="muted">{quiz.description} New numbers each time, and it doesn't count toward your grade.</p>
      {done && (
        <div className={right === quiz.questions.length ? 'alert good' : right ? 'alert' : 'alert bad'}>
          <strong>
            {right} of {quiz.questions.length} right.
          </strong>{' '}
          {quiz.nextDueOn &&
            `${right / quiz.questions.length >= 0.67 ? 'Nice. ' : 'This one comes back soon so it sticks. '}Next review in ${quiz.interval} day${quiz.interval === 1 ? '' : 's'}.`}
        </div>
      )}
      {quiz.questions.map((q, i) => {
        const r = quiz.results?.find((x) => x.questionId === q.id);
        return (
          <div key={q.id} className={`card question ${r ? (r.correct ? 'right' : 'wrong') : ''}`}>
            <strong>Question {i + 1}</strong>
            <Md text={q.prompt} />
            {q.type === 'mc' ? (
              <div className="choices">
                {(q.choices ?? []).map((c) => (
                  <label key={c} className="check">
                    <input type="radio" name={q.id} disabled={done} checked={(r?.given ?? answers[q.id]) === c} onChange={() => setAnswers({ ...answers, [q.id]: c })} /> {c}
                  </label>
                ))}
              </div>
            ) : (
              <input aria-label={`Answer to question ${i + 1}`} placeholder={done ? '' : 'Your answer'} disabled={done} value={r?.given ?? answers[q.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
            )}
            {r && (
              <div className="small">
                {r.correct ? <Badge tone="good">Right</Badge> : <Badge tone="bad">Not quite</Badge>} {!r.correct && <>The answer is <strong>{r.expected}</strong>.</>} {q.explanation && <span className="muted">{q.explanation}</span>}
              </div>
            )}
          </div>
        );
      })}
      {!done ? (
        <button className="primary" disabled={a.busy} onClick={() => a.run(async () => setQuiz(await api<ReviewQuizView>('POST', `/review-quizzes/${quiz.id}/submit`, { answers })))}>
          Check my answers
        </button>
      ) : (
        <button onClick={() => go('')}>Back to today's plan</button>
      )}
      <Err msg={a.error} />
    </div>
  );
}

interface StudyClass {
  classId: string;
  className: string;
  teacherName: string;
  posts: number;
  handouts: number;
  titles: string[];
}

/** Self-study: one general tutor, plus one per class that uses that class's notes. */
export function SelfStudyPage({ classId }: { classId?: string }) {
  const classes = useLoad<StudyClass[]>('/me/study-classes');
  const k = classes.data?.find((x) => x.classId === classId) ?? null;
  return (
    <div className="page">
      <h1>AI tutor</h1>
      <p className="muted">Learn at your own pace. Pick a class to study from your teacher's notes, or ask about anything in General. It won't help with homework or tests that are still open.</p>
      <Tabs
        active={classId ?? 'general'}
        onChange={(t) => go(t === 'general' ? 'self-study' : `self-study/${t}`)}
        tabs={[{ id: 'general', label: 'General' }, ...(classes.data ?? []).map((x) => ({ id: x.classId, label: x.className }))]}
      />
      <div className="study-layout">
        <div className="narrow">
          <TutorPanel key={classId ?? 'general'} assignmentId={null} classId={classId ?? null} />
        </div>
        {k && (
          <aside className="card study-notes">
            <h3>Using {k.teacherName}'s notes</h3>
            <p className="muted small">
              {k.posts} class post{k.posts === 1 ? '' : 's'} and {k.handouts} set{k.handouts === 1 ? '' : 's'} of notes from {k.className}. Your teacher can read this chat.
            </p>
            {k.titles.length > 0 && (
              <ul className="small">
                {k.titles.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            )}
            <div className="muted small">Try: "Quiz me on this week's notes" or "Explain the discriminant like I'm new to it".</div>
          </aside>
        )}
      </div>
    </div>
  );
}

/** A class's study groups: the student's own (with a way to start one), or every group for the teacher. */
export function GroupsTab({ classId, staff }: { classId: string; staff: boolean }) {
  const { data, error, reload } = useLoad<{ groups: StudyGroupSummary[]; classmates: { id: string; name: string }[] }>(`/classes/${classId}/groups`);
  useEvents((ev) => ev === 'group' && reload());
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <div>
      {!staff && (
        <div className="row between toolbar">
          <p className="muted small">Study with classmates. The AI facilitator joins when you type @facilitator, gets everyone explaining, and never gives answers to open work.</p>
          {!creating && (
            <button className="primary" onClick={() => setCreating(true)}>
              Start a study group
            </button>
          )}
        </div>
      )}
      {staff && <p className="muted small">Every study group in this class. Students know you can read these chats; flagged messages are marked.</p>}
      {creating && (
        <section className="card">
          <h3>New study group</h3>
          <label className="field">
            <span className="field-label">Name</span>
            <input placeholder="e.g. Quadratics crew" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <span className="field-label">Add up to 5 classmates</span>
          <div className="pick-grid">
            {data.classmates.map((m) => (
              <label key={m.id} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  disabled={!picked.includes(m.id) && picked.length >= 5}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))}
                />
                {m.name}
              </label>
            ))}
          </div>
          <div className="row">
            <button
              className="primary"
              disabled={!name.trim() || !picked.length || a.busy}
              onClick={() =>
                a.run(async () => {
                  const r = await api<{ id: string }>('POST', `/classes/${classId}/groups`, { name, memberIds: picked });
                  go(`group/${r.id}`);
                })
              }
            >
              Create group
            </button>
            <button onClick={() => setCreating(false)}>Cancel</button>
          </div>
          <Err msg={a.error} />
        </section>
      )}
      {data.groups.length === 0 && !creating && <Empty>{staff ? 'No study groups yet.' : 'You are not in a study group yet.'}</Empty>}
      <div className="group-grid">
        {data.groups.map((g) => (
          <a key={g.id} className="card group-card" href={`#/group/${g.id}`}>
            <div className="row between">
              <strong>{g.name}</strong>
              {staff && g.flagCount > 0 && <Badge tone="warn">{g.flagCount} flagged</Badge>}
            </div>
            <div className="muted small">{g.members.map((m) => m.name.split(' ')[0]).join(', ')}</div>
            <div className="small last-line">{g.lastMessage || <span className="muted">No messages yet</span>}</div>
            <div className="muted small">
              {g.messageCount} messages{g.lastAt ? ` · ${ago(g.lastAt)}` : ''}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

/** One study group's chat. */
export function GroupPage({ groupId, meId, staff }: { groupId: string; meId: string; staff: boolean }) {
  const { data, error, reload } = useLoad<StudyGroupView>(`/groups/${groupId}`);
  useEvents((ev, d) => ev === 'group' && d.groupId === groupId && reload());
  const [text, setText] = useState('');
  const [add, setAdd] = useState('');
  const a = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Newer browsers return a promise from scrollIntoView; an effect must not return it.
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [data?.messages.length]);
  if (!data) return <Loading page error={error} />;
  const send = (askFacilitator: boolean) =>
    a.run(async () => {
      const content = text.trim();
      if (!content) return;
      setText('');
      try {
        await api('POST', `/groups/${groupId}/messages`, { content, askFacilitator });
      } catch (e) {
        setText(content);
        throw e;
      }
      reload();
    });
  return (
    <div className="page">
      <a className="muted small" href={`#/class/${data.classId}/groups`}>
        ← {data.className} study groups
      </a>
      <h1>{data.name}</h1>
      <div className="muted">
        {data.members.map((m) => m.name).join(', ')} · {staff ? 'You can read and post here.' : 'Your teacher can read this chat.'}
      </div>
      <div className="group-layout">
        <section className="card group-chat">
          <div className="chat-log tall">
            {data.messages.map((m) => (
              <div key={m.id} className={`msg ${m.role === 'student' ? (m.authorId === meId ? 'student' : 'peer') : m.role === 'facilitator' ? 'assistant' : m.role}`}>
                <div className="msg-who">
                  {m.authorId === meId ? 'You' : m.authorName}
                  {m.flags.map((f, i) => (
                    <Badge key={i} tone={f.kind === 'safety' ? 'bad' : 'warn'}>
                      <span title={f.note}>{f.kind.replace(/_/g, ' ')}</span>
                    </Badge>
                  ))}
                </div>
                <div className="msg-body">{m.role === 'facilitator' ? <Md text={m.content} /> : m.content}</div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void send(false);
            }}
          >
            <input placeholder={staff ? 'Post to the group as the teacher' : 'Message the group, or type @facilitator to ask the AI'} value={text} onChange={(e) => setText(e.target.value)} />
            <button disabled={a.busy || !text.trim()}>Send</button>
            {!staff && (
              <button type="button" className="primary" disabled={a.busy || !text.trim()} onClick={() => void send(true)}>
                Ask the facilitator
              </button>
            )}
          </form>
          <Err msg={a.error} />
        </section>
        {!staff && (
          <aside className="card">
            <h3>Members</h3>
            <ul className="plain">
              {data.members.map((m) => (
                <li key={m.id}>{m.name}</li>
              ))}
            </ul>
            {data.members.length < 6 && data.classmates.length > 0 && (
              <div className="row tight">
                <select value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Add a classmate">
                  <option value="">Add a classmate…</option>
                  {data.classmates.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button disabled={!add || a.busy} onClick={() => a.run(async () => (await api('POST', `/groups/${groupId}/members`, { studentId: add }), setAdd(''), reload()))}>
                  Add
                </button>
              </div>
            )}
            <button className="link danger small" onClick={() => sure('Leave this study group? You won’t see its chat any more.', 'Leave group', () => a.run(async () => (await api('POST', `/groups/${groupId}/leave`), go(`class/${data.classId}/groups`))))}>
              Leave group
            </button>
          </aside>
        )}
      </div>
    </div>
  );
}
