// Round 14, live classroom: quiz game, focus mode, seating plans and groups, substitute plan and hall passes.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useOn } from '../useOn';
import { FeedbackCard } from './StudentTools';
import { useEffect, useRef, useState } from 'react';
import type { FocusRoster, FocusSession, HallPass, LiveNow, QuestionBank, QuizView, SeatingPlan, SubPlanClass } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, Table, sure, useAction } from '../ui';

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`;
/** Re-renders every so often, for timers. */
function useTick(ms: number, on = true) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}
/** Counts down from what the server said was left, whatever this computer's clock says. */
function useCountdown(msLeft: number | undefined, key: string): number {
  const end = useRef(0);
  const seen = useRef('');
  if (msLeft !== undefined && seen.current !== `${key}:${msLeft}`) {
    seen.current = `${key}:${msLeft}`;
    end.current = performance.now() + msLeft;
  }
  useTick(250, msLeft !== undefined);
  return Math.max(0, end.current - performance.now());
}

// ---------- the bar on top of every page ----------
export function LiveBar({ staff, route }: { staff: boolean; route: string[] }) {
  const { data, reload } = useLoad<LiveNow>('/me/live');
  useEvents((ev) => (ev === 'quiz' || ev === 'focusmode' || ev === 'pass') && reload());
  const quiz = data?.quizzes.find((q) => !(route[0] === 'quiz' && route[1] === q.id));
  const requests = (data?.passes ?? []).filter((p) => p.status === 'requested');
  const out = (data?.passes ?? []).filter((p) => p.status === 'out');
  // The quiz page is up in front of the class, so it doesn't say where anyone has gone.
  const onProjector = route[0] === 'quiz';
  return (
    <>
      {data?.focus && !staff && <FocusGate key={data.focus.id} f={data.focus} route={route} onOver={reload} />}
      {quiz && !data?.focus && (
        <div className="live-bar quiz" role="status">
          <span>
            <strong>Live quiz in {quiz.className}:</strong> {quiz.title}
          </span>
          <button className="primary small" onClick={() => go(`quiz/${quiz.id}`)}>
            Join
          </button>
        </div>
      )}
      {!staff && data?.passes[0] && <MyPass p={data.passes[0]} onChange={reload} />}
      {staff && requests.map((p) => <PassRequest key={p.id} p={p} projected={onProjector} onChange={reload} />)}
      {staff && !onProjector && out.length > 0 && <PassesOut passes={out} onChange={reload} />}
    </>
  );
}

// ---------- hall passes ----------
const act = (id: string, action: string) => api('PUT', `/passes/${id}`, { action });
function MyPass({ p, onChange }: { p: HallPass; onChange: () => void }) {
  const a = useAction();
  useTick(1000, p.status === 'out');
  const gone = p.outAt ? Date.now() - Date.parse(p.outAt) : 0;
  const over = gone > p.minutes * 60_000;
  return (
    <div className={`live-bar pass ${over ? 'late' : ''}`} role="status">
      {p.status === 'requested' ? (
        <>
          <span>
            <strong>Waiting for your teacher</strong> to approve your pass: {p.reason}
          </span>
          <button className="small" disabled={a.busy} onClick={() => a.run(async () => (await act(p.id, 'cancel'), onChange()))}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <span>
            <strong>Hall pass: {p.reason}</strong> from {p.className}. Out for {clock(Math.max(0, gone))} of {p.minutes} minutes{over ? '. Please head back.' : '.'}
          </span>
          <button className="small primary" disabled={a.busy} onClick={() => a.run(async () => (await act(p.id, 'back'), onChange()))}>
            I’m back
          </button>
        </>
      )}
      <Err msg={a.error} />
    </div>
  );
}
function PassRequest({ p, projected, onChange }: { p: HallPass; projected: boolean; onChange: () => void }) {
  const a = useAction();
  return (
    <div className="live-bar pass" role="alert">
      <span>
        <strong>{p.studentName}</strong> ({p.className}) asks for a pass{projected ? '' : `: ${p.reason}, ${p.minutes} minutes`}
      </span>
      <span className="row">
        <button className="small primary" disabled={a.busy} onClick={() => a.run(async () => (await act(p.id, 'approve'), onChange()))}>
          Approve
        </button>
        <button className="small" disabled={a.busy} onClick={() => a.run(async () => (await act(p.id, 'deny'), onChange()))}>
          Not now
        </button>
      </span>
      <Err msg={a.error} />
    </div>
  );
}
function PassesOut({ passes, onChange }: { passes: HallPass[]; onChange: () => void }) {
  const a = useAction();
  useTick(1000);
  return (
    <div className="live-bar pass" role="status">
      <span>Out of class:</span>
      <span className="chips-row grow">
        {passes.map((p) => {
          const gone = Date.now() - Date.parse(p.outAt!);
          return (
            <span key={p.id} className={gone > p.minutes * 60_000 ? 'pass-chip late' : 'pass-chip'}>
              {p.studentName}, {p.reason.toLowerCase()}, {clock(Math.max(0, gone))}
              <button className="link small" disabled={a.busy} onClick={() => a.run(async () => (await act(p.id, 'back'), onChange()))}>
                Back
              </button>
            </span>
          );
        })}
      </span>
    </div>
  );
}
/** The student's "ask to leave" control on their class page. */
export function AskForPass({ classId }: { classId: string }) {
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(5);
  const a = useAction();
  if (!open) return <button onClick={() => setOpen(true)}>Ask for a hall pass</button>;
  return (
    <div className="card pass-ask">
      <div className="row between">
        <h3 className="no-margin">Where are you going?</h3>
        <button className="link" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <div className="chips-row">
        {['Washroom', 'Water', 'Locker', 'Library', 'Office', 'Guidance', 'Nurse', 'Other'].map((r) => (
          <button key={r} disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/passes`, { reason: r, minutes }), setOpen(false)))}>
            {r}
          </button>
        ))}
      </div>
      <label className="row small">
        Back in
        <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {[3, 5, 10, 15, 30].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </label>
      <Err msg={a.error} />
    </div>
  );
}
export function SchoolPassesTab() {
  const { data, error, reload } = useLoad<{ out: HallPass[]; today: HallPass[] }>('/school/passes');
  useEvents((ev) => ev === 'pass' && reload());
  useTick(1000);
  if (!data) return <Loading error={error} />;
  const at = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
  return (
    <div>
      <h2 className="section-title">Out of class right now</h2>
      {data.out.length === 0 ? (
        <Empty>Nobody is out on a pass.</Empty>
      ) : (
        <div className="grid cards">
          {data.out.map((p) => {
            const gone = Date.now() - Date.parse(p.outAt!);
            const late = gone > p.minutes * 60_000;
            return (
              <div key={p.id} className={late ? 'card pass-card late' : 'card pass-card'}>
                <div className="row between">
                  <strong>{p.studentName}</strong>
                  {late && <Badge tone="bad">Over time</Badge>}
                </div>
                <div className="mid-num">{clock(Math.max(0, gone))}</div>
                <div className="muted small">
                  {p.reason}, from {p.className}. Approved by {p.approvedBy}.
                </div>
              </div>
            );
          })}
        </div>
      )}
      <h2 className="section-title mt">Today’s passes</h2>
      {data.today.length === 0 ? (
        <Empty>No passes yet today.</Empty>
      ) : (
        <div className="table-wrap">
          <Table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Class</th>
                <th>Where</th>
                <th>Left</th>
                <th>Back</th>
                <th>Approved by</th>
              </tr>
            </thead>
            <tbody>
              {data.today.map((p) => (
                <tr key={p.id}>
                  <td>{p.studentName}</td>
                  <td>{p.className}</td>
                  <td>{p.reason}</td>
                  <td>{at(p.outAt)}</td>
                  <td>{p.backAt ? <>{at(p.backAt)} {p.overdue && <Badge tone="warn">Over time</Badge>}</> : <Badge tone="info">Out</Badge>}</td>
                  <td>{p.approvedBy}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}

// ---------- focus mode ----------
/** Keeps a student on the one page their teacher picked, and tells the teacher when they leave it. */
function FocusGate({ f, route, onOver }: { f: FocusSession; route: string[]; onOver: () => void }) {
  const left = useCountdown(f.msLeft, f.id);
  const home = f.assignmentId ? `assignment/${f.assignmentId}` : `self-study/${f.classId}`;
  const [away, setAway] = useState(false);
  const ok = f.assignmentId ? route[0] === 'assignment' && route[1] === f.assignmentId : route[0] === 'self-study';
  useEffect(() => {
    if (!ok) go(home);
  }, [ok, home]);
  useEffect(() => {
    document.body.classList.add('focus-on');
    let state: 'here' | 'away' = document.hidden ? 'away' : 'here';
    const send = () =>
      void api<{ over: boolean }>('POST', `/focus-mode/${f.id}/presence`, { state })
        .then((r) => r.over && onOver())
        .catch(() => {});
    const set = (s: 'here' | 'away') => {
      if (s === state) return;
      state = s;
      if (s === 'away') setAway(true);
      send();
    };
    const vis = () => set(document.hidden ? 'away' : 'here');
    const blur = () => set('away');
    const focus = () => set('here');
    send();
    const t = setInterval(send, 15_000);
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    return () => {
      document.body.classList.remove('focus-on');
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.id]);
  const over = left <= 0;
  useEffect(() => {
    if (over) onOver();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  return (
    <div className="live-bar focus" role="status">
      <span>
        <strong>Focus mode:</strong> {f.assignmentTitle}. {away ? 'Your teacher can see that you left. ' : `${f.teacherName} can see if you leave this page. `}
      </span>
      <span className="focus-left">{clock(left)}</span>
    </div>
  );
}

export function FocusModeCard({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<{ session: FocusRoster | null }>(`/classes/${classId}/focus-mode`);
  const work = useLoad<{ id: string; title: string; status: string }[]>(`/classes/${classId}/assignments`);
  const [target, setTarget] = useState('');
  const [minutes, setMinutes] = useState(30);
  const a = useAction();
  useEvents((ev, d) => ev === 'focusmode' && d.classId === classId && reload());
  const s = data?.session ?? null;
  useEffect(() => {
    if (!s) return;
    const t = setInterval(reload, 15_000);
    return () => clearInterval(t);
  }, [s?.id, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = useCountdown(s?.msLeft, s?.id ?? '');
  if (!data) return <Loading error={error} />;
  if (!s)
    return (
      <div className="card">
        <h3>Focus mode</h3>
        <p className="muted small">Keeps everyone on one assignment, or on the tutor, until time is up. You see who leaves the page. It can’t block other apps or a phone.</p>
        <div className="row wrap end">
          <Field label="Keep them on">
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">The AI tutor</option>
              {(work.data ?? [])
                .filter((x) => x.status === 'published')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="For">
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[10, 20, 30, 45, 60, 75].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </Field>
          <button disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/focus-mode`, { assignmentId: target, minutes }), reload()))}>
            Start focus mode
          </button>
        </div>
        <Err msg={a.error} />
      </div>
    );
  const count = (x: string) => s.students.filter((p) => p.state === x).length;
  const order = { away: 0, here: 1, offline: 2 };
  return (
    <div className="card focus-card">
      <div className="row between">
        <div>
          <h3 className="no-margin">Focus mode: {s.assignmentTitle}</h3>
          <div className="muted small">
            {count('here')} here, {count('away')} away, {count('offline')} not connected
          </div>
        </div>
        <div className="row">
          <span className="mid-num">{clock(left)}</span>
          <button onClick={() => a.run(async () => (await api('DELETE', `/classes/${classId}/focus-mode`), reload()))}>End now</button>
        </div>
      </div>
      <div className="focus-grid">
        {[...s.students]
          .sort((x, y) => order[x.state] - order[y.state] || x.name.localeCompare(y.name))
          .map((p) => (
            <div key={p.id} className={`focus-person ${p.state}`}>
              <strong className="ellipsis">{p.name}</strong>
              <span className="small">
                {p.state === 'here' ? 'On the page' : p.state === 'away' ? `Away ${clock(p.awayMs)}` : 'Not connected'}
                {p.timesLeft > 0 && p.state !== 'away' ? `, left ${p.timesLeft} time${p.timesLeft === 1 ? '' : 's'}` : ''}
              </span>
            </div>
          ))}
      </div>
      <Err msg={a.error} />
    </div>
  );
}

// ---------- live quiz ----------
export function QuizStartCard({ classId }: { classId: string }) {
  const banks = useLoad<QuestionBank[]>('/question-banks');
  const past = useLoad<{ id: string; title: string; state: string; createdAt: string; questions: number; players: number }[]>(`/classes/${classId}/quizzes`);
  const [bankId, setBankId] = useState('');
  const [count, setCount] = useState(8);
  const [seconds, setSeconds] = useState(20);
  const a = useAction();
  const live = past.data?.find((g) => g.state !== 'done');
  const usable = (banks.data ?? []).filter((b) => b.questions.some((q) => q.type === 'mc' || q.type === 'numeric'));
  return (
    <div className="card">
      <h3>Live quiz game</h3>
      <p className="muted small">Put it on the projector. Students answer on their own phone or laptop, and faster right answers earn more points. It doesn’t count toward marks.</p>
      {live && (
        <div className="notice row between">
          <span>“{live.title}” is running.</span>
          <button className="small primary" onClick={() => go(`quiz/${live.id}`)}>
            Open it
          </button>
        </div>
      )}
      {banks.data && usable.length === 0 ? (
        <Empty>
          Make a <a href="#/banks">question bank</a> with multiple choice or number questions first.
        </Empty>
      ) : (
        <div className="row wrap end">
          <Field label="Questions from">
            <select value={bankId || usable[0]?.id || ''} onChange={(e) => setBankId(e.target.value)}>
              {usable.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="How many">
            <input type="number" className="small-input" min={1} max={30} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </Field>
          <Field label="Seconds each">
            <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {[10, 20, 30, 60, 90].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <button disabled={a.busy || !usable.length} onClick={() => a.run(async () => go(`quiz/${(await api<{ id: string }>('POST', `/classes/${classId}/quizzes`, { bankId: bankId || usable[0]!.id, count, seconds })).id}`))}>
            Open the lobby
          </button>
        </div>
      )}
      <Err msg={a.error} />
      {(past.data ?? []).some((g) => g.state === 'done') && (
        <ul className="list">
          {past.data!.filter((g) => g.state === 'done').slice(0, 4).map((g) => (
            <li key={g.id} className="row between">
              <a href={`#/quiz/${g.id}`}>{g.title}</a>
              <span className="muted small">
                {fmtDate(g.createdAt)}, {g.players} played
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SHAPES = ['▲', '◆', '●', '■'];
export function QuizPage({ quizId }: { quizId: string }) {
  const { data, error, reload } = useLoad<QuizView>(`/quizzes/${quizId}`);
  const [g, setG] = useState<QuizView | null>(null);
  const a = useAction();
  useEffect(() => setG(data), [data]);
  useEvents((ev, d) => ev === 'quiz' && d.gameId === quizId && reload());
  const left = useCountdown(g?.state === 'question' ? g.msLeft : undefined, `${g?.index}`);
  const timeUp = g?.state === 'question' && left <= 0;
  useEffect(() => {
    if (timeUp) reload();
  }, [timeUp, reload]);
  if (!g) return <Loading page error={error} />;
  const post = (path: string, body?: unknown) => a.run(async () => setG(await api<QuizView>('POST', `/quizzes/${quizId}/${path}`, body ?? {})));
  const joined = g.isHost || g.me?.joined;
  return (
    <div className={`page quiz-page ${g.isHost ? 'host' : ''}`}>
      <div className="row between">
        <div>
          <h1 className="no-margin">{g.title}</h1>
          <div className="muted">
            {g.state === 'lobby' ? `${g.total} questions, ${g.seconds} seconds each` : g.state === 'done' ? 'Final scores' : `Question ${g.index + 1} of ${g.total}`}
          </div>
        </div>
        {g.isHost ? (
          <div className="row">
            {g.state !== 'done' && <button onClick={() => sure('End the quiz for everyone now? It can’t be restarted.', 'End quiz', () => post('end'))}>End quiz</button>}
            {g.state !== 'done' && (
              <button className="primary" disabled={a.busy || (g.state === 'lobby' && g.players.length === 0)} onClick={() => post('next')}>
                {g.state === 'lobby' ? 'Start' : g.state === 'question' ? 'Show the answer' : g.index + 1 >= g.total ? 'Final scores' : 'Next question'}
              </button>
            )}
            {g.state === 'done' && <button onClick={() => go(`class/${g.classId}/room`)}>Back to class</button>}
          </div>
        ) : (
          g.me?.joined && g.state !== 'lobby' && (
            <div className="quiz-score">
              <span className="mid-num">{g.me.score}</span>
              <span className="muted small">place {g.me.rank}</span>
            </div>
          )
        )}
      </div>
      <Err msg={a.error} />
      {g.state === 'lobby' &&
        (joined ? (
          <div className="quiz-lobby">
            <div className="quiz-big">{g.isHost ? 'Open TeachAID and press Join' : 'You’re in. Watch the board.'}</div>
            {g.isHost && <div className="muted">{g.players.length ? `${g.players.length} ready` : 'Waiting for players'}</div>}
            <div className="quiz-names">
              {(g.isHost ? g.players : []).map((p) => (
                <span key={p.id}>{p.name}</span>
              ))}
            </div>
          </div>
        ) : (
          <div className="quiz-lobby">
            <button className="primary quiz-join" disabled={a.busy} onClick={() => post('join')}>
              Join the quiz
            </button>
          </div>
        ))}
      {!joined && (g.state === 'question' || g.state === 'answer') && (
        <div className="quiz-lobby">
          <p>It has already started, but you can still play.</p>
          <button className="primary quiz-join" disabled={a.busy} onClick={() => post('join')}>
            Join now
          </button>
        </div>
      )}
      {joined && g.question && (
        <>
          {g.state === 'question' && (
            <div className="quiz-timer" role="timer">
              <span style={{ width: `${(left / (g.seconds * 1000)) * 100}%` }} />
              <strong>{Math.ceil(left / 1000)}</strong>
            </div>
          )}
          <div className="quiz-q">
            <Md text={g.question.prompt} />
          </div>
          <div className="quiz-choices">
            {g.question.choices.map((c, i) => {
              const picked = g.me?.choice === i;
              const cls = g.state === 'answer' ? (g.correct === i ? 'right' : 'wrong') : g.me && g.me.choice !== null && !picked ? 'dim' : '';
              return (
                <button key={i} className={`quiz-choice c${i} ${cls} ${picked ? 'picked' : ''}`} disabled={g.isHost || g.state !== 'question' || g.me?.choice !== null || a.busy} onClick={() => post('answer', { index: g.index, choice: i })}>
                  <span aria-hidden="true">{SHAPES[i]}</span>
                  <span className="grow">{c}</span>
                  {g.state === 'answer' && <span className="quiz-count">{g.counts[i]}</span>}
                </button>
              );
            })}
          </div>
          {g.state === 'question' && (
            <p className="muted quiz-note">{g.isHost ? `${g.answered} of ${g.players.length} answered` : g.me?.choice !== null ? 'Locked in. The answer shows when everyone is done.' : 'Pick one. You can’t change it.'}</p>
          )}
          {g.state === 'answer' && (
            <div className="quiz-after">
              {g.me && <div className={g.me.right ? 'alert good' : 'alert'}>{g.me.right ? `Right! +${g.me.gained} points` : g.me.choice === null ? 'No answer this time.' : 'Not this one.'}</div>}
              {g.explanation && <Md text={g.explanation} />}
              {g.isHost && <Board players={g.players.slice(0, 5)} />}
            </div>
          )}
        </>
      )}
      {g.state === 'done' && (
        <>
          {g.me?.joined && (
            <p className="quiz-big">
              You finished in place {g.me.rank} with {g.me.score} points.
            </p>
          )}
          {g.players.length ? <Board players={g.isHost ? g.players : g.players.slice(0, 5)} /> : <Empty>Nobody joined this one.</Empty>}
        </>
      )}
    </div>
  );
}
function Board({ players }: { players: QuizView['players'] }) {
  const top = Math.max(1, ...players.map((p) => p.score));
  return (
    <ol className="quiz-board">
      {players.map((p, i) => (
        <li key={p.id}>
          <span className="quiz-place">{i + 1}</span>
          <span className="quiz-name">{p.name}</span>
          <span className="quiz-bar">
            <span style={{ width: `${(p.score / top) * 100}%` }} />
          </span>
          <strong>{p.score}</strong>
        </li>
      ))}
    </ol>
  );
}

// ---------- seats, name picker and groups ----------
type Room = { students: { id: string; name: string; group: string; away: boolean }[]; seating: SeatingPlan | null; routines: string };
const short = (n: string) => {
  const [first, ...rest] = n.split(' ');
  return `${first} ${rest.at(-1)?.[0] ?? ''}`.trim();
};
export function RoomTab({ classId }: { classId: string }) {
  const { data, error } = useLoad<Room>(`/classes/${classId}/room`);
  const on = useOn();
  if (!data) return <Loading error={error} />;
  return (
    <div className="stack">
      {on('quizzes') && <QuizStartCard classId={classId} />}
      <FocusModeCard classId={classId} />
      <FeedbackCard classId={classId} />
      <div className="room-grid">
        <NamePicker students={data.students} />
        <GroupMaker classId={classId} students={data.students} />
      </div>
      <SeatingCard classId={classId} room={data} />
      <RoutinesCard classId={classId} initial={data.routines} />
    </div>
  );
}

function NamePicker({ students }: { students: Room['students'] }) {
  const here = students.filter((s) => !s.away);
  const [picked, setPicked] = useState<string[]>([]);
  const [show, setShow] = useState('');
  const [spin, setSpin] = useState(false);
  const pick = () => {
    const left = here.filter((s) => !picked.includes(s.id));
    const pool = left.length ? left : here;
    if (!pool.length) return;
    const win = pool[Math.floor(Math.random() * pool.length)]!;
    setSpin(true);
    let n = 0;
    const t = setInterval(() => {
      setShow(here[Math.floor(Math.random() * here.length)]!.name);
      if (++n > 12) {
        clearInterval(t);
        setShow(win.name);
        setSpin(false);
        setPicked(left.length ? [...picked, win.id] : [win.id]);
      }
    }, 70);
  };
  return (
    <div className="card">
      <h3>Name picker</h3>
      <div className={spin ? 'picked-name spin' : 'picked-name'} aria-live="polite">
        {show || 'Ready'}
      </div>
      <div className="row between">
        <button disabled={spin || !here.length} onClick={pick}>
          Pick someone
        </button>
        <span className="muted small">
          {picked.length} of {here.length} picked{students.length > here.length ? `, ${students.length - here.length} away today` : ''}
        </span>
      </div>
      <p className="muted small">Nobody is picked twice until everyone has had a turn.</p>
    </div>
  );
}

function GroupMaker({ classId, students }: { classId: string; students: Room['students'] }) {
  const [size, setSize] = useState(4);
  const [mode, setMode] = useState('balanced');
  const [groups, setGroups] = useState<{ id: string; name: string }[][]>([]);
  const [saved, setSaved] = useState(false);
  const a = useAction();
  const away = students.filter((s) => s.away).map((s) => s.id);
  return (
    <div className="card">
      <h3>Group maker</h3>
      <div className="row wrap end">
        <Field label="People in each">
          <input type="number" className="small-input" min={2} max={12} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </Field>
        <Field label="How">
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="balanced">Mixed skills in every group</option>
            <option value="similar">Similar skills together</option>
            <option value="random">Random</option>
          </select>
        </Field>
        <button disabled={a.busy} onClick={() => a.run(async () => (setSaved(false), setGroups((await api<{ groups: { id: string; name: string }[][] }>('POST', `/classes/${classId}/make-groups`, { size, mode, skip: away })).groups)))}>
          {groups.length ? 'Shuffle again' : 'Make groups'}
        </button>
      </div>
      {groups.length > 0 && (
        <>
          <div className="group-grid">
            {groups.map((g, i) => (
              <div key={i} className="group-box">
                <strong>Group {i + 1}</strong>
                {g.map((s) => (
                  <span key={s.id}>{s.name}</span>
                ))}
              </div>
            ))}
          </div>
          {saved ? (
            <p className="ok small">Saved. You can now post an assignment to one group.</p>
          ) : (
            <button onClick={() => a.run(async () => (await api('PUT', `/classes/${classId}/work-groups`, { groups: groups.map((g) => g.map((s) => s.id)) }), setSaved(true)))}>Use these groups for assignments</button>
          )}
        </>
      )}
      <Err msg={a.error} />
    </div>
  );
}

function SeatingCard({ classId, room }: { classId: string; room: Room }) {
  const [plan, setPlan] = useState<SeatingPlan>(room.seating ?? { rows: 5, cols: 6, seats: {} });
  const [held, setHeld] = useState<string | null>(null);
  const [state, setState] = useState('');
  const a = useAction();
  const save = (next: SeatingPlan) => {
    setPlan(next);
    void a.run(async () => (await api('PUT', `/classes/${classId}/seating`, next), setState('Saved')));
  };
  const seated = new Set(Object.values(plan.seats));
  const waiting = room.students.filter((s) => !seated.has(s.id));
  const byId = new Map(room.students.map((s) => [s.id, s]));
  /** Moves whoever is picked up into this seat, swapping with anyone already there. */
  const place = (at: string) => {
    const there = plan.seats[at];
    if (!held) return there && setHeld(there);
    const from = Object.entries(plan.seats).find(([, id]) => id === held)?.[0];
    const seats = { ...plan.seats, [at]: held };
    if (from && from !== at) {
      if (there) seats[from] = there;
      else delete seats[from];
    }
    setHeld(null);
    save({ ...plan, seats });
  };
  const fill = (ids: string[]) => {
    const seats: Record<string, string> = {};
    ids.forEach((id, i) => {
      if (i < plan.rows * plan.cols) seats[`${Math.floor(i / plan.cols)}-${i % plan.cols}`] = id;
    });
    save({ ...plan, seats });
  };
  return (
    <div className="card">
      <div className="row between wrap">
        <h3 className="no-margin">Seating plan</h3>
        <div className="row wrap">
          {state && <span className="muted small">{state}</span>}
          <label className="row small">
            Rows
            <input type="number" className="small-input" min={1} max={12} value={plan.rows} onChange={(e) => save({ ...plan, rows: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} />
          </label>
          <label className="row small">
            Seats across
            <input type="number" className="small-input" min={1} max={12} value={plan.cols} onChange={(e) => save({ ...plan, cols: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} />
          </label>
          <button onClick={() => fill(room.students.map((s) => s.id))}>A to Z</button>
          <button onClick={() => fill([...room.students].map((s) => ({ id: s.id, r: Math.random() })).sort((x, y) => x.r - y.r).map((x) => x.id))}>Shuffle</button>
        </div>
      </div>
      <p className="muted small">{held ? `Click a seat for ${byId.get(held)?.name}.` : 'Click a student, then click their new seat.'}</p>
      {waiting.length > 0 && (
        <div className="chips-row">
          {waiting.map((s) => (
            <button key={s.id} className={held === s.id ? 'small primary' : 'small'} onClick={() => setHeld(held === s.id ? null : s.id)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <SeatGrid plan={plan} name={(id) => byId.get(id)?.name ?? ''} away={(id) => !!byId.get(id)?.away} held={held} onSeat={place} />
      <Err msg={a.error} />
    </div>
  );
}
function SeatGrid({ plan, name, away, held, onSeat }: { plan: SeatingPlan; name: (id: string) => string; away?: (id: string) => boolean; held?: string | null; onSeat?: (at: string) => void }) {
  return (
    <div className="seating">
      <div className="seat-front">Front of the room</div>
      <div className="seat-grid" style={{ gridTemplateColumns: `repeat(${plan.cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: plan.rows * plan.cols }, (_, i) => {
          const at = `${Math.floor(i / plan.cols)}-${i % plan.cols}`;
          const id = plan.seats[at];
          const cls = `seat ${id ? '' : 'free'} ${id && away?.(id) ? 'away' : ''} ${id && held === id ? 'held' : ''}`;
          return onSeat ? (
            <button key={at} className={cls} onClick={() => onSeat(at)} aria-label={id ? `${short(name(id))}, ${name(id)}` : 'Empty seat'}>
              {id ? short(name(id)) : ''}
            </button>
          ) : (
            <div key={at} className={cls}>
              {id ? short(name(id)) : ''}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RoutinesCard({ classId, initial }: { classId: string; initial: string }) {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(false);
  const a = useAction();
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Notes and routines for a substitute</h3>
        <a href="#/sub-plan">Open today’s substitute plan</a>
      </div>
      <textarea rows={4} className="mt" aria-label="Notes and routines" placeholder="Phones go in the bin at the door. Sam can help with the projector. Ask Mr. Okafor in room 210 if you need anything." value={text} onChange={(e) => (setSaved(false), setText(e.target.value))} />
      <div className="row mt">
        <button disabled={a.busy} onClick={() => a.run(async () => (await api('PUT', `/classes/${classId}/routines`, { routines: text }), setSaved(true)))}>
          Save
        </button>
        {saved && <span className="ok">Saved</span>}
      </div>
      <Err msg={a.error} />
    </div>
  );
}

// ---------- substitute plan ----------
type SubPlanDay = { date: string; dayLabel: string; closed: string; past: boolean; teacherName: string; classes: SubPlanClass[] };
const shiftDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Everything a substitute needs for one day. Teachers can write a plan for just that day; it prints as it reads. */
export function SubPlanPage({ day }: { day?: string }) {
  const { data, error, reload } = useLoad<SubPlanDay>(`/me/sub-plan${day ? `?date=${day}` : ''}`);
  if (!data) return <Loading page error={error} />;
  const t = (hm: string) => new Date(`2026-01-01T${hm}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const long = new Date(`${data.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const writes = data.classes.some((k) => k.canEdit);
  return (
    <div className="page print-page sub-plan-page">
      <h1 className="no-print">Substitute plan</h1>
      {writes && !data.past && <p className="muted no-print">Pick a day and write what the substitute should do. It changes that day only. Your lessons stay as they are.</p>}
      <div className="row between wrap toolbar no-print">
        <div className="row day-step">
          <button aria-label="Day before" onClick={() => go(`sub-plan/${shiftDay(data.date, -1)}`)}>
            <ChevronLeft size={20} />
          </button>
          <input type="date" aria-label="Day" value={data.date} onChange={(e) => e.target.value && go(`sub-plan/${e.target.value}`)} />
          <button aria-label="Day after" onClick={() => go(`sub-plan/${shiftDay(data.date, 1)}`)}>
            <ChevronRight size={20} />
          </button>
        </div>
        {data.classes.length > 0 && <button onClick={() => window.print()}>Print or save as PDF</button>}
      </div>
      <article className="paper sub-plan">
        <header>
          <h2 className="paper-title">{data.teacherName}</h2>
          <div>
            {long}
            {data.dayLabel && `, ${data.dayLabel}`}
          </div>
        </header>
        {data.classes.length === 0 && <p>{data.closed ? `No school: ${data.closed}.` : 'No classes meet on this day.'}</p>}
        {data.classes.map((k) => {
          const helped = k.students.filter((s) => s.supports);
          return (
            <section key={`${k.classId}-${k.starts}`}>
              <h2>
                {k.className}
                <span className="sub-when">
                  {t(k.starts)} to {t(k.ends)}
                  {k.room && `, room ${k.room}`}
                </span>
              </h2>
              <DayPlan k={k} day={data.date} past={data.past} onSaved={reload} />
              {!!k.lesson?.files.length && (
                <p>
                  Files:{' '}
                  {k.lesson.files.map((f, i) => (
                    <span key={f.id}>
                      {i > 0 && ', '}
                      <a href={f.url} target="_blank" rel="noreferrer">
                        {f.name}
                      </a>
                    </span>
                  ))}
                </p>
              )}
              {k.due.length > 0 && <p>Due today: {k.due.join(', ')}</p>}
              {k.routines && (
                <>
                  <h3>Notes and routines</h3>
                  <Md text={k.routines} />
                </>
              )}
              {helped.length > 0 && (
                <>
                  <h3>Students who need support</h3>
                  <ul>
                    {helped.map((s) => (
                      <li key={s.id}>
                        {s.name}: {s.supports}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <h3>Class list ({k.students.length})</h3>
              <ol className="sub-list">
                {k.students.map((s) => (
                  <li key={s.id}>{s.name}</li>
                ))}
              </ol>
              {k.seating && Object.keys(k.seating.seats).length > 0 && (
                <>
                  <h3>Seating plan</h3>
                  <SeatGrid plan={k.seating} name={(id) => k.students.find((s) => s.id === id)?.name ?? ''} />
                </>
              )}
            </section>
          );
        })}
      </article>
    </div>
  );
}

/** The plan for one class on one day: written for the substitute if there is one, otherwise the usual lesson. */
function DayPlan({ k, day, past, onSaved }: { k: SubPlanClass; day: string; past: boolean; onSaved: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const a = useAction();
  const usual = k.lesson ? [k.lesson.title, k.lesson.plan].filter(Boolean).join('\n\n') : '';
  const url = `/classes/${k.classId}/sub-plan/${day}`;
  const save = () => a.run(async () => (await api('PUT', url, { plan: text }), setText(null), onSaved()));
  if (text !== null)
    return (
      <div className="no-print">
        <Field label={`What should the substitute do in ${k.className}?`} hint="Write it in order, with times. Say where to find anything they need.">
          <textarea rows={8} autoFocus value={text} placeholder={'1. Take attendance (5 min)\n2. Students read pages 40 to 45 (20 min)\n3. Questions 1 to 6 in notebooks (30 min)'} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Err msg={a.error} />
        <div className="row wrap">
          <button className="primary" disabled={a.busy || !text.trim()} onClick={save}>
            Save plan
          </button>
          <button disabled={a.busy} onClick={() => setText(null)}>
            Cancel
          </button>
          {usual && text !== usual && !text.trim() && <button onClick={() => setText(usual)}>Start from my lesson</button>}
        </div>
      </div>
    );
  return (
    <>
      <h3>{k.subPlan ? 'Plan for this day' : `Lesson${k.lesson ? `: ${k.lesson.title}` : ''}`}</h3>
      {k.subPlan ? <Md text={k.subPlan.text} /> : k.lesson ? <Md text={k.lesson.plan || 'No written plan.'} /> : <p>No lesson is planned for this day. Students can work on what’s due.</p>}
      {k.canEdit && !past && (
        <div className="row wrap no-print day-plan-tools">
          <button onClick={() => setText(k.subPlan?.text ?? '')}>{k.subPlan ? 'Change plan' : 'Write a plan for this day'}</button>
          {k.subPlan && (
            <button className="link danger" onClick={() => sure('Remove this plan? The substitute will see your usual lesson instead.', 'Remove plan', () => a.run(async () => (await api('DELETE', url), onSaved())))}>
              Remove
            </button>
          )}
          {k.coveredBy ? <span className="muted small">{k.coveredBy} is covering and sees this.</span> : <a href={`#/class/${k.classId}/roster`}>Choose a substitute</a>}
        </div>
      )}
      <Err msg={a.error} />
    </>
  );
}
