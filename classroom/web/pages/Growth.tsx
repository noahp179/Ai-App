import { useState } from 'react';
import { api, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, Table, Tabs, pct, sure, tone, useAction } from '../ui';

// ---------- shapes returned by the server ----------

interface PrepItem {
  code: string;
  description: string;
  mastery: number | null;
  action: 'flashcards' | 'adaptive' | 'practice-test' | 'rest';
}
interface PrepClass {
  classId: string;
  className: string;
  test: { title: string; at: string; allDay: boolean; assignmentId: string | null };
  weak: { code: string; description: string; mastery: number | null }[];
  plan: { date: string; items: PrepItem[] }[];
}
interface DeckClass {
  classId: string;
  className: string;
  total: number;
  learned: number;
  dueCount: number;
  due: { id: string; front: string; back: string; isNew: boolean }[];
}
interface Goal {
  id: string;
  kind: string;
  text: string;
  target: number;
  progress: number;
  done: boolean;
}
interface Goals {
  weekOf: string;
  goals: Goal[];
  suggestions: { kind: string; target: number; text: string }[];
}
interface Challenge {
  id: string;
  title: string;
  kind: string;
  target: number;
  total: number;
  participants: number;
  mine?: number;
  startsAt: string;
  endsAt: string;
  done: boolean;
  ended: boolean;
}
interface PeerRubric {
  title: string;
  criteria: { id: string; name: string; levels: string[] }[];
}
interface PeerItem {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  className: string;
  question: string;
  answer?: string;
  rubric: PeerRubric | null;
  levels: Record<string, number>;
  comment: string;
  status: string;
  submittedAt: string | null;
}
interface PortfolioItem {
  id: string;
  assignmentId: string | null;
  title: string;
  className: string;
  content: string;
  reflection: string;
  percent: number | null;
  skills: string[];
  createdAt: string;
}
interface Portfolio {
  items: PortfolioItem[];
  candidates: { assignmentId: string; title: string; className: string; submittedAt: string; percent: number | null }[];
}
interface CareerSkill {
  code: string;
  description: string;
  mastery: number;
  careers: { title: string; how: string }[];
}
interface MoodState {
  enabled: boolean;
  moods: string[];
  today: { day: string; mood: number } | null;
  recent: { day: string; mood: number }[];
}

const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const MOOD_FACES = ['😞', '🙁', '😐', '🙂', '😄'];

// ---------- study hub ----------

export function StudyHubPage({ tab }: { tab: string }) {
  return (
    <div className="page">
      <h1>Study hub</h1>
            <Tabs
        active={tab}
        onChange={(t) => go(`study/${t}`)}
        tabs={[
          { id: 'prep', label: 'Exam prep' },
          { id: 'cards', label: 'Flashcards' },
          { id: 'goals', label: 'Weekly goals' },
          { id: 'peer', label: 'Peer review' },
          { id: 'portfolio', label: 'Portfolio' },
          { id: 'careers', label: 'Careers' },
        ]}
      />
      {tab === 'prep' && <ExamPrepTab />}
      {tab === 'cards' && <FlashcardsTab />}
      {tab === 'goals' && <GoalsCard full />}
      {tab === 'peer' && <PeerReviewTab />}
      {tab === 'portfolio' && <PortfolioTab />}
      {tab === 'careers' && <CareersTab />}
    </div>
  );
}

function PracticeTestButton({ classId, label = 'Start a practice test' }: { classId: string; label?: string }) {
  const act = useAction();
  return (
    <>
      <button disabled={act.busy} onClick={() => act.run(async () => go(`assignment/${(await api<{ id: string }>('POST', '/me/practice-test', { classId })).id}`))}>
        {act.busy ? 'Making your test…' : label}
      </button>
      <Err msg={act.error} />
    </>
  );
}

function ExamPrepTab() {
  const prep = useLoad<PrepClass[]>('/me/exam-prep');
  if (!prep.data) return <Loading error={prep.error} />;
  if (!prep.data.length) return <Empty>No tests in the next three weeks. When one is posted, your study plan shows up here.</Empty>;
  return (
    <>
      {prep.data.map((k) => (
        <div key={k.classId} className="card">
          <div className="row between">
            <div>
              <h3 className="no-margin">{k.test.title}</h3>
              <div className="muted small">
                {k.className} · {k.test.allDay ? fmtDate(k.test.at).replace(/, [^,]*$/, '') : fmtDate(k.test.at)}
              </div>
            </div>
            <PracticeTestButton classId={k.classId} />
          </div>
          {k.weak.length > 0 && (
            <>
              <h4>Skills to work on</h4>
              <div className="chip-row">
                {k.weak.map((s) => (
                  <span key={s.code} className="chip" title={s.description}>
                    {s.description} <Badge tone={s.mastery === null ? 'plain' : tone(s.mastery)}>{s.mastery === null ? 'not tried' : pct(s.mastery)}</Badge>
                  </span>
                ))}
              </div>
            </>
          )}
          <h4>Your plan</h4>
          <div className="prep-plan">
            {k.plan.map((d) => (
              <div key={d.date} className="prep-day">
                <div className="prep-date">{dayLabel(d.date)}</div>
                {d.items.length === 0 && (
                  <div className="prep-item">
                    <a href="#/study/cards">10 minutes of flashcards</a>
                  </div>
                )}
                {d.items.map((it, i) => (
                  <div key={i} className="prep-item">
                    {it.action === 'flashcards' ? (
                      <a href="#/study/cards">Flashcards: {it.description}</a>
                    ) : it.action === 'adaptive' ? (
                      <a href={`#/adaptive/${k.classId}/${encodeURIComponent(it.code)}`}>Practise: {it.description}</a>
                    ) : it.action === 'practice-test' ? (
                      <span>Full practice test</span>
                    ) : (
                      <span className="muted">Rest and sleep well</span>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function FlashcardsTab() {
  const decks = useLoad<DeckClass[]>('/me/flashcards');
  const [open, setOpen] = useState<string | null>(null);
  if (!decks.data) return <Loading error={decks.error} />;
  const withCards = decks.data.filter((d) => d.total > 0);
  if (!withCards.length) return <Empty>Your teachers haven't made flashcards yet.</Empty>;
  const deck = withCards.find((d) => d.classId === open);
  if (deck) return <FlashcardSession deck={deck} onDone={() => (setOpen(null), decks.reload())} />;
  return (
    <div className="grid cards">
      {withCards.map((d) => (
        <div key={d.classId} className="card">
          <h3 className="no-margin">{d.className}</h3>
          <div className="muted small">
            {d.learned} of {d.total} cards learned
          </div>
          <div className="meter good">
            <span style={{ width: `${(100 * d.learned) / d.total}%` }} />
          </div>
          <div className="row between top-gap">
            <span>{d.dueCount ? `${d.dueCount} to review` : 'All caught up'}</span>
            <button disabled={!d.dueCount} onClick={() => setOpen(d.classId)}>
              Review
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function FlashcardSession({ deck, onDone }: { deck: DeckClass; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [right, setRight] = useState(0);
  const act = useAction();
  const card = deck.due[i];
  const answer = (knew: boolean) =>
    act.run(async () => {
      await api('POST', `/me/flashcards/${card!.id}/review`, { knew });
      if (knew) setRight((x) => x + 1);
      setFlipped(false);
      setI((x) => x + 1);
    });
  if (!card)
    return (
      <div className="card center">
        <h3>Done for now</h3>
        <p>
          You knew {right} of {deck.due.length}. Cards you knew come back in a few days, and the rest come back soon.
        </p>
        <button className="primary" onClick={onDone}>
          Back to decks
        </button>
      </div>
    );
  return (
    <div>
      <div className="row between">
        <strong>{deck.className}</strong>
        <span className="muted small">
          Card {i + 1} of {deck.due.length}
          {card.isNew ? ' · new' : ''}
        </span>
      </div>
      <button className={flipped ? 'flashcard flipped' : 'flashcard'} onClick={() => setFlipped((x) => !x)}>
        <span className="flash-side muted small">{flipped ? 'Answer' : 'Question'}</span>
        <span className="flash-text">{flipped ? card.back : card.front}</span>
        {!flipped && <span className="muted small">Click to flip</span>}
      </button>
      <Err msg={act.error} />
      {flipped ? (
        <div className="row center-row">
          <button disabled={act.busy} onClick={() => answer(false)}>
            Not yet
          </button>
          <button className="primary" disabled={act.busy} onClick={() => answer(true)}>
            I knew it
          </button>
        </div>
      ) : (
        <div className="row center-row">
          <button onClick={() => setFlipped(true)}>Show answer</button>
        </div>
      )}
      <div className="row center-row top-gap">
        <button className="link" onClick={onDone}>
          Stop for now
        </button>
      </div>
    </div>
  );
}

export function GoalsCard({ full }: { full?: boolean }) {
  const g = useLoad<Goals>('/me/goals');
  const act = useAction();
  const [custom, setCustom] = useState('');
  if (!g.data) return <Loading error={g.error} />;
  const add = (body: Record<string, unknown>) => act.run(async () => (await api('POST', '/me/goals', body), setCustom(''), g.reload()));
  const done = g.data.goals.filter((x) => x.done).length;
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">This week's goals</h3>
        {g.data.goals.length > 0 && <Badge tone={done === g.data.goals.length ? 'good' : 'info'}>{done} of {g.data.goals.length} done</Badge>}
      </div>
      {g.data.goals.length === 0 && <p className="muted">Pick up to three goals for the week. They tick themselves off as you study.</p>}
      {g.data.goals.map((x) => (
        <div key={x.id} className="goal-row">
          <div className="goal-text">
            {x.kind === 'custom' ? (
              <label className="check">
                <input type="checkbox" checked={x.done} onChange={(e) => act.run(async () => (await api('PUT', `/me/goals/${x.id}`, { done: e.target.checked }), g.reload()))} /> {x.text}
              </label>
            ) : (
              <span>
                {x.done ? '✓ ' : ''}
                {x.text}
              </span>
            )}
            {x.target > 1 && (
              <div className="meter good">
                <span style={{ width: `${(100 * x.progress) / x.target}%` }} />
              </div>
            )}
          </div>
          <span className="muted small">{x.target > 1 ? `${x.progress} / ${x.target}` : x.done ? 'Done' : 'Not yet'}</span>
          <button className="link" onClick={() => sure('Remove this goal?', 'Remove goal', () => act.run(async () => (await api('DELETE', `/me/goals/${x.id}`), g.reload())))}>
            Remove
          </button>
        </div>
      ))}
      {g.data.goals.length < 3 && (
        <>
          <div className="chip-row top-gap">
            {g.data.suggestions.map((s) => (
              <button key={s.kind} className="chip-btn" disabled={act.busy} onClick={() => add({ kind: s.kind, target: s.target })}>
                + {s.text}
              </button>
            ))}
          </div>
          {full && (
            <div className="row top-gap">
              <input aria-label="Your own goal" placeholder="Your own goal, e.g. Finish the lab report draft" value={custom} onChange={(e) => setCustom(e.target.value)} />
              <button disabled={!custom.trim() || act.busy} onClick={() => add({ kind: 'custom', text: custom })}>
                Add
              </button>
            </div>
          )}
        </>
      )}
      <Err msg={act.error} />
    </div>
  );
}

// ---------- peer review ----------

function PeerReviewTab() {
  const pr = useLoad<{ toDo: PeerItem[]; received: PeerItem[] }>('/me/peer-reviews');
  if (!pr.data) return <Loading error={pr.error} />;
  const open = pr.data.toDo.filter((x) => x.status !== 'submitted');
  const sent = pr.data.toDo.filter((x) => x.status === 'submitted');
  return (
    <>
      <h2 className="section-title">To review</h2>
      {open.length === 0 && <Empty>No reviews to do right now.</Empty>}
      {open.map((x) => (
        <PeerReviewForm key={x.id} item={x} onSent={pr.reload} />
      ))}
      <h2 className="section-title">Feedback on your work</h2>
      {pr.data.received.length === 0 && <Empty>When classmates review your answers, their feedback shows up here. You won't see who wrote it.</Empty>}
      {pr.data.received.map((x) => (
        <div key={x.id} className="card">
          <div className="muted small">
            {x.className} · {x.assignmentTitle} · from a classmate
          </div>
          <p>
            <strong>{x.question}</strong>
          </p>
          <PeerLevels item={x} />
          <Md text={x.comment} />
        </div>
      ))}
      {sent.length > 0 && (
        <p className="muted small">
          You've sent {sent.length} review{sent.length === 1 ? '' : 's'}.
        </p>
      )}
    </>
  );
}

function PeerLevels({ item }: { item: PeerItem }) {
  if (!item.rubric || !Object.keys(item.levels).length) return null;
  return (
    <div className="chip-row">
      {item.rubric.criteria.map((c) => (item.levels[c.id] ? <span key={c.id} className="chip">{c.name}: level {item.levels[c.id]}</span> : null))}
    </div>
  );
}

function PeerReviewForm({ item, onSent }: { item: PeerItem; onSent: () => void }) {
  const [comment, setComment] = useState('');
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [check, setCheck] = useState<{ ok: boolean; issues: string[]; tips: string[] } | null>(null);
  const act = useAction();
  return (
    <div className="card">
      <div className="muted small">
        {item.className} · {item.assignmentTitle} · a classmate's answer
      </div>
      <p>
        <strong>{item.question}</strong>
      </p>
      <blockquote className="peer-answer">{item.answer}</blockquote>
      {item.rubric && (
        <div className="peer-rubric">
          <div className="muted small">Use your teacher's rubric: {item.rubric.title}</div>
          {item.rubric.criteria.map((c) => (
            <div key={c.id} className="peer-crit">
              <span>{c.name}</span>
              <div className="row">
                {c.levels.map((desc, i) => (
                  <button key={i} title={desc} className={levels[c.id] === i + 1 ? 'level-btn active' : 'level-btn'} onClick={() => setLevels((l) => ({ ...l, [c.id]: i + 1 }))}>
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <Field label="Your feedback" hint="Say one thing that works, and one specific thing to try. Be kind: your classmate will read this.">
        <textarea rows={4} value={comment} onChange={(e) => (setComment(e.target.value), setCheck(null))} />
      </Field>
      {check && !check.ok && (
        <div className="notice warn">
          {check.issues.map((x, i) => (
            <div key={i}>{x}</div>
          ))}
        </div>
      )}
      {check && check.ok && <div className="notice good">Looks kind and specific. Ready to send.</div>}
      {check && check.tips.length > 0 && (
        <ul className="muted small">
          {check.tips.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      <Err msg={act.error} />
      <div className="row">
        <button disabled={!comment.trim() || act.busy} onClick={() => act.run(async () => setCheck(await api('POST', `/peer-reviews/${item.id}/check`, { comment })))}>
          Check my feedback
        </button>
        <button className="primary" disabled={!comment.trim() || act.busy} onClick={() => act.run(async () => (await api('POST', `/peer-reviews/${item.id}`, { comment, levels }), onSent()))}>
          Send
        </button>
      </div>
    </div>
  );
}

/** Teacher view on an assignment: start peer review and read every review. */
export function PeerReviewTeacherCard({ assignmentId, started }: { assignmentId: string; started: boolean }) {
  const list = useLoad<{ id: string; reviewer: string; author: string; status: string; comment: string; hidden: boolean; submittedAt: string | null }[]>(started ? `/assignments/${assignmentId}/peer-reviews` : null);
  const [per, setPer] = useState(2);
  const [on, setOn] = useState(started);
  const act = useAction();
  const [msg, setMsg] = useState('');
  const rows = list.data ?? [];
  const sent = rows.filter((r) => r.status === 'submitted');
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Peer review</h3>
        {on && <Badge tone="info">{sent.length} of {rows.length} sent</Badge>}
      </div>
      {!on ? (
        <>
          <p className="muted">Each student reads classmates' written answers, scores them with your rubric and leaves feedback. Names are hidden, and unkind or vague comments are stopped before they send.</p>
          <div className="row">
            <label className="row">
              Reviews per student
              <select value={per} onChange={(e) => setPer(Number(e.target.value))}>
                {[1, 2, 3].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <button
              className="primary"
              disabled={act.busy}
              onClick={() =>
                act.run(async () => {
                  const r = await api<{ reviews: number; students: number }>('POST', `/assignments/${assignmentId}/peer-review`, { per });
                  setMsg(`${r.reviews} reviews handed out to ${r.students} students.`);
                  setOn(true);
                  list.reload();
                })
              }
            >
              Start peer review
            </button>
          </div>
        </>
      ) : (
        <>
          {msg && <p className="muted small">{msg}</p>}
          <Table>
            <thead>
              <tr>
                <th>Reviewer</th>
                <th>For</th>
                <th>Feedback</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.hidden ? 'dim' : ''}>
                  <td>{r.reviewer}</td>
                  <td>{r.author}</td>
                  <td>{r.status === 'submitted' ? r.comment : <span className="muted">Not sent yet</span>}</td>
                  <td>
                    {r.status === 'submitted' && (
                      <button className="link" onClick={() => act.run(async () => (await api('PUT', `/peer-reviews/${r.id}/hide`, { hidden: !r.hidden }), list.reload()))}>
                        {r.hidden ? 'Show to student' : 'Hide'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
      <Err msg={act.error ?? list.error} />
    </div>
  );
}

// ---------- portfolio ----------

function PortfolioTab() {
  const p = useLoad<Portfolio>('/me/portfolio');
  const act = useAction();
  const [pick, setPick] = useState('');
  const [reflection, setReflection] = useState('');
  if (!p.data) return <Loading error={p.error} />;
  return (
    <>
      <div className="card">
        <h3 className="no-margin">Add work you're proud of</h3>
        <p className="muted small">Your portfolio stays with you from class to class and year to year. Parents and your teachers can see it.</p>
        {p.data.candidates.length === 0 ? (
          <p className="muted">Turn in some work first.</p>
        ) : (
          <>
            <Field label="Work">
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose…</option>
                {p.data.candidates.map((c) => (
                  <option key={c.assignmentId} value={c.assignmentId}>
                    {c.className}: {c.title}
                    {c.percent !== null ? ` (${pct(c.percent)})` : ''}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Why you chose it" hint="What did you learn, or what are you proud of?">
              <textarea rows={2} value={reflection} onChange={(e) => setReflection(e.target.value)} />
            </Field>
            <button className="primary" disabled={!pick || act.busy} onClick={() => act.run(async () => (await api('POST', '/me/portfolio', { assignmentId: pick, reflection }), setPick(''), setReflection(''), p.reload()))}>
              Add to portfolio
            </button>
          </>
        )}
        <Err msg={act.error} />
      </div>
      <PortfolioList items={p.data.items} onRemove={(id) => act.run(async () => (await api('DELETE', `/me/portfolio/${id}`), p.reload()))} />
    </>
  );
}

export function PortfolioList({ items, onRemove }: { items: PortfolioItem[]; onRemove?: (id: string) => void }) {
  if (!items.length) return <Empty>No portfolio pieces yet.</Empty>;
  return (
    <div className="portfolio">
      {items.map((x) => (
        <div key={x.id} className="card portfolio-item">
          <div className="row between">
            <div>
              <h3 className="no-margin">{x.title}</h3>
              <div className="muted small">
                {x.className} · {fmtDate(x.createdAt)}
              </div>
            </div>
            <div className="row">
              {x.percent !== null && <Badge tone={tone(x.percent)}>{pct(x.percent)}</Badge>}
              {onRemove && (
                <button className="link" onClick={() => sure('Remove this from your portfolio? The work and its grade stay.', 'Remove it', () => onRemove(x.id))}>
                  Remove
                </button>
              )}
            </div>
          </div>
          {x.reflection && <p className="reflection">“{x.reflection}”</p>}
          <details>
            <summary>Show the work</summary>
            <Md text={x.content} />
          </details>
        </div>
      ))}
    </div>
  );
}

/** Staff and parents see a student's portfolio. */
export function StudentPortfolioCard({ studentId }: { studentId: string }) {
  const p = useLoad<PortfolioItem[]>(`/students/${studentId}/portfolio`);
  if (!p.data) return <Loading error={p.error} />;
  return (
    <>
      <h2 className="section-title">Portfolio</h2>
      <PortfolioList items={p.data} />
    </>
  );
}

// ---------- careers ----------

function CareersTab() {
  const c = useLoad<CareerSkill[]>('/me/careers');
  if (!c.data) return <Loading error={c.error} />;
  if (!c.data.length) return <Empty>Do some practice and homework first, and we'll show careers that use the skills you're strongest in.</Empty>;
  return (
    <>
      <p className="muted">Jobs that use the skills you're strongest in right now.</p>
      {c.data.map((s) => (
        <div key={s.code} className="card">
          <div className="row between">
            <h3 className="no-margin">{s.description}</h3>
            <Badge tone={tone(s.mastery)}>{pct(s.mastery)}</Badge>
          </div>
          <div className="career-list">
            {s.careers.map((x) => (
              <div key={x.title} className="career">
                <strong>{x.title}</strong>
                <div className="muted small">Uses it when it {x.how}.</div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

// ---------- challenges ----------

export function ChallengesCard({ classId, staff }: { classId: string; staff: boolean }) {
  const list = useLoad<Challenge[]>(`/classes/${classId}/challenges`);
  const act = useAction();
  const [kind, setKind] = useState('flashcards');
  const [target, setTarget] = useState(300);
  const [days, setDays] = useState(7);
  if (!list.data) return <Loading error={list.error} />;
  const live = list.data.filter((x) => !x.ended);
  const past = list.data.filter((x) => x.ended);
  if (!staff && !live.length) return null;
  return (
    <div className="card">
      <h3 className="no-margin">Class challenge{live.length === 1 ? '' : 's'}</h3>
      <p className="muted small">The whole class works toward one goal together. There are no rankings.</p>
      {live.map((x) => (
        <div key={x.id} className="challenge">
          <div className="row between">
            <strong>{x.title}</strong>
            {x.done ? <Badge tone="good">Done!</Badge> : <span className="muted small">ends {fmtDate(x.endsAt)}</span>}
          </div>
          <div className="meter good big">
            <span style={{ width: `${Math.min(100, (100 * x.total) / x.target)}%` }} />
          </div>
          <div className="row between muted small">
            <span>
              {x.total} of {x.target} · {x.participants} {staff ? 'student' : 'classmate'}{x.participants === 1 ? '' : 's'} joined in
            </span>
            {x.mine !== undefined && <span>You added {x.mine}</span>}
            {staff && (
              <button className="link" onClick={() => act.run(async () => (await api('DELETE', `/challenges/${x.id}`), list.reload()))}>
                End
              </button>
            )}
          </div>
        </div>
      ))}
      {staff && (
        <>
          <div className="row top-gap">
            <select aria-label="What to count" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="flashcards">Flashcard reviews</option>
              <option value="practice">Practice questions</option>
            </select>
            <input type="number" aria-label="Goal" min={5} value={target} onChange={(e) => setTarget(Number(e.target.value))} style={{ width: 90 }} />
            <span>in</span>
            <input type="number" aria-label="Days" min={1} max={60} value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 70 }} />
            <span>days</span>
            <button disabled={act.busy} onClick={() => act.run(async () => (await api('POST', `/classes/${classId}/challenges`, { kind, target, days }), list.reload()))}>
              Start challenge
            </button>
          </div>
          {past.length > 0 && (
            <p className="muted small">
              Past: {past.map((x) => `${x.title} (${x.done ? 'reached' : `${x.total} of ${x.target}`})`).join(' · ')}
            </p>
          )}
        </>
      )}
      <Err msg={act.error} />
    </div>
  );
}

// ---------- teacher flashcards ----------

export function FlashcardsTeacherTab({ classId }: { classId: string }) {
  const cards = useLoad<{ id: string; front: string; back: string; source: string }[]>(`/classes/${classId}/flashcards`);
  const act = useAction();
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <>
      <ChallengesCard classId={classId} staff />
      <div className="card">
        <h3 className="no-margin">Make flashcards from your notes</h3>
        <p className="muted small">Leave this empty to use the notes and readings on your assignments, or paste notes here. Students review the cards with spaced repetition.</p>
        <textarea aria-label="Class notes (optional)" rows={3} placeholder="Optional: paste class notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="row top-gap">
          <button
            className="primary"
            disabled={act.busy}
            onClick={() =>
              act.run(async () => {
                const r = await api<{ added: number }>('POST', `/classes/${classId}/flashcards/generate`, notes.trim() ? { notes } : {});
                setMsg(r.added ? `Added ${r.added} cards.` : 'No new cards: these notes are already covered.');
                setNotes('');
                cards.reload();
              })
            }
          >
            {act.busy ? 'Making cards…' : 'Make cards'}
          </button>
          {msg && <span className="muted small">{msg}</span>}
        </div>
        <Err msg={act.error} />
      </div>
      <div className="card">
        <h3 className="no-margin">Cards ({cards.data?.length ?? 0})</h3>
        <div className="row top-gap">
          <input aria-label="Front of the card" placeholder="Front" value={front} onChange={(e) => setFront(e.target.value)} />
          <input aria-label="Back of the card" placeholder="Back" value={back} onChange={(e) => setBack(e.target.value)} />
          <button disabled={!front.trim() || !back.trim()} onClick={() => act.run(async () => (await api('POST', `/classes/${classId}/flashcards`, { front, back }), setFront(''), setBack(''), cards.reload()))}>
            Add card
          </button>
        </div>
        <Table className="top-gap">
          <tbody>
            {(cards.data ?? []).map((x) => (
              <tr key={x.id}>
                <td>
                  <strong>{x.front}</strong>
                </td>
                <td>{x.back}</td>
                <td className="muted small">{x.source === 'ai' ? 'From notes' : 'Typed'}</td>
                <td>
                  <button className="link" onClick={() => sure('Delete this flashcard for the whole class?', 'Delete card', () => act.run(async () => (await api('DELETE', `/flashcards/${x.id}`), cards.reload())))}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </>
  );
}

// ---------- mood check-in ----------

export function MoodCheckInCard() {
  const m = useLoad<MoodState>('/me/mood');
  const [mood, setMood] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<{ care: string | null; support: string | null } | null>(null);
  const act = useAction();
  if (!m.data?.enabled) return null;
  const today = m.data.today;
  if (result || (today && mood === null))
    return (
      <div className="card mood-card">
        <div className="row between">
          <strong>Check-in</strong>
          <span className="muted small">Only your school counsellor sees these.</span>
        </div>
        <p>
          Thanks for checking in today {MOOD_FACES[((result ? mood : today?.mood) ?? 3) - 1]}.{' '}
          {!result && (
            <button className="link" onClick={() => setMood(today!.mood)}>
              Change
            </button>
          )}
        </p>
        {result?.support && <div className="notice warn">{result.support}</div>}
        {m.data.recent.length > 1 && (
          <div className="mood-strip" title="Your last two weeks">
            {m.data.recent.map((r) => (
              <span key={r.day} title={`${dayLabel(r.day)}: ${m.data!.moods[r.mood - 1]}`}>
                {MOOD_FACES[r.mood - 1]}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  return (
    <div className="card mood-card">
      <div className="row between">
        <strong>How are you doing today?</strong>
        <span className="muted small">Optional · only your school counsellor sees this</span>
      </div>
      <div className="mood-row">
        {m.data.moods.map((label, i) => (
          <button key={label} className={mood === i + 1 ? 'mood-btn active' : 'mood-btn'} onClick={() => setMood(i + 1)}>
            <span className="mood-face">{MOOD_FACES[i]}</span>
            <span className="small">{label}</span>
          </button>
        ))}
      </div>
      {mood !== null && (
        <>
          <textarea aria-label="Anything you want the counsellor to know? (optional)" rows={2} placeholder="Anything you want the counsellor to know? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row top-gap">
            <button className="primary" disabled={act.busy} onClick={() => act.run(async () => (setResult(await api('POST', '/me/mood', { mood, note })), m.reload()))}>
              Send check-in
            </button>
          </div>
        </>
      )}
      <Err msg={act.error} />
    </div>
  );
}

export function CheckinsPage() {
  const d = useLoad<{
    moods: string[];
    flagged: { id: string; studentId: string; name: string; day: string; mood: number; note: string; care: string | null; seen: boolean }[];
    counts: number[];
    total: number;
  }>('/counsellor/checkins');
  const act = useAction();
  if (!d.data)
    return (
      <div className="page">
        <Err msg={d.error} />
      </div>
    );
  const max = Math.max(1, ...d.data.counts);
  const unseen = d.data.flagged.filter((x) => !x.seen);
  return (
    <div className="page">
      <h1>Student check-ins</h1>
      <p className="muted">Only you can see these. Students who chose a low mood or left a note are listed first. Teachers and parents never see check-ins.</p>
      <div className="card">
        <h3 className="no-margin">Last two weeks · {d.data.total} check-ins</h3>
        <div className="mood-bars">
          {d.data.moods.map((label, i) => (
            <div key={label} className="mood-bar">
              <span>
                {MOOD_FACES[i]} {label}
              </span>
              <div className="meter">
                <span style={{ width: `${(100 * d.data!.counts[i]!) / max}%` }} />
              </div>
              <span className="muted small">{d.data!.counts[i]}</span>
            </div>
          ))}
        </div>
      </div>
      <h2 className="section-title">Needs a look ({unseen.length})</h2>
      {unseen.length === 0 && <Empty>Nothing new to follow up.</Empty>}
      {unseen.map((x) => (
        <div key={x.id} className={x.seen ? 'card dim' : 'card'}>
          <div className="row between">
            <div>
              <strong>{x.name}</strong> <span className="muted small">· {dayLabel(x.day)}</span>
            </div>
            <div className="row">
              {x.care === 'urgent' && <Badge tone="bad">Urgent</Badge>}
              {x.care === 'low' && <Badge tone="warn">Hard day</Badge>}
              <span>
                {MOOD_FACES[x.mood - 1]} {d.data!.moods[x.mood - 1]}
              </span>
            </div>
          </div>
          {x.note && <p>“{x.note}”</p>}
          {!x.seen && (
            <button onClick={() => act.run(async () => (await api('PUT', `/counsellor/checkins/${x.id}/seen`), d.reload()))}>
              Mark followed up
            </button>
          )}
        </div>
      ))}
      {d.data.flagged.some((x) => x.seen) && (
        <details className="card">
          <summary>Followed up ({d.data.flagged.filter((x) => x.seen).length})</summary>
          <Table className="compact top-gap">
            <tbody>
              {d.data.flagged
                .filter((x) => x.seen)
                .map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td className="muted small">{dayLabel(x.day)}</td>
                    <td>
                      {MOOD_FACES[x.mood - 1]} {d.data!.moods[x.mood - 1]}
                    </td>
                    <td className="small">{x.note}</td>
                  </tr>
                ))}
            </tbody>
          </Table>
        </details>
      )}
      <Err msg={act.error} />
    </div>
  );
}

/** Admin picks the staff member who reads check-ins. */
export function CounsellorSetting() {
  const d = useLoad<{ counsellorId: string | null; staff: { id: string; name: string }[] }>('/school/counsellor');
  const act = useAction();
  if (!d.data) return <Loading error={d.error} />;
  return (
    <div className="card">
      <h3 className="no-margin">Student check-ins</h3>
      <p className="muted small">Students can share how they're doing each day. Only the person you choose here can read check-ins, and they're told right away about anything urgent. Leave it off to hide check-ins.</p>
      <select aria-label="Counsellor" value={d.data.counsellorId ?? ''} onChange={(e) => act.run(async () => (await api('PUT', '/school/counsellor', { userId: e.target.value || null }), d.reload()))}>
        <option value="">Off</option>
        {d.data.staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <Err msg={act.error} />
    </div>
  );
}
