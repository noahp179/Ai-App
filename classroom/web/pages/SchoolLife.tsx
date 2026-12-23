// Round 18: emergency alerts, school surveys, staff training, the timetable and booking.
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { BellPeriod, Bookable, EmergencyBoard, EmergencyNow, SurveyGroup, SurveyQuestion, SurveyResults, SurveyView, TimetableSlot, TrainingLesson } from '../../shared';
import { ago, api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, Loading, Md, Table, Tabs, sure, useAction, usePhone } from '../ui';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const inDays = (n: number) => ymd(new Date(Date.now() + n * 864e5));
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const clock = (t: string) => new Date(`2026-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00`);
  x.setDate(x.getDate() + n);
  return ymd(x);
};

// ---------- emergency ----------
/** Pinned over every page, including full-screen tests and focus mode, until the office ends it. */
export function EmergencyBar() {
  const { data: got, reload } = useLoad<{ now: EmergencyNow | null }>('/emergency');
  const data = got?.now;
  useEvents((ev) => ev === 'emergency' && reload());
  // If the live connection drops at the wrong moment, this still finds out within 30 seconds.
  useEffect(() => {
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [reload]);
  const [helping, setHelping] = useState(false);
  const [note, setNote] = useState('');
  const bar = useRef<HTMLDivElement>(null);
  const a = useAction();
  useEffect(() => {
    if (!bar.current) return;
    // The page and sidebar move down by the height of the bar, so nothing hides behind it.
    const root = document.documentElement.style;
    const seen = new ResizeObserver(() => root.setProperty('--alert-h', `${bar.current?.offsetHeight ?? 0}px`));
    seen.observe(bar.current);
    return () => {
      seen.disconnect();
      root.removeProperty('--alert-h');
    };
  }, [data?.id]);
  if (!data) return null;
  const check = (status: 'safe' | 'help') =>
    void a.run(async () => {
      await api('POST', '/emergency/check-in', { status, note });
      setHelping(false);
      reload();
    });
  return (
    <div ref={bar} className={data.drill ? 'emergency drill' : 'emergency'} role="alert">
      <div className="emergency-main">
        <strong className="emergency-title">{data.title}</strong>
        <div className="emergency-text">{data.text}</div>
        <div className="small">
          Started {ago(data.startedAt)}
          {data.updates.length > 0 && `. Before this: ${data.updates[0]!.text}`}
        </div>
        <Err msg={a.error} />
      </div>
      {data.staff && (
        <div className="emergency-check">
          {data.mine && !helping ? (
            <>
              <strong>{data.mine.status === 'safe' ? '✓ You said you’re safe' : 'The office knows you need help'}</strong>
              <button onClick={() => (data.mine!.status === 'safe' ? setHelping(true) : check('safe'))}>{data.mine.status === 'safe' ? 'I need help' : 'We’re safe now'}</button>
            </>
          ) : helping ? (
            <>
              <input aria-label="What do you need?" autoFocus placeholder="Where are you, and what do you need?" value={note} onChange={(e) => setNote(e.target.value)} />
              <button disabled={a.busy} onClick={() => check('help')}>
                Send
              </button>
            </>
          ) : (
            <>
              <button className="safe" disabled={a.busy} onClick={() => check('safe')}>
                We’re safe
              </button>
              <button onClick={() => setHelping(true)}>I need help</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const PRESETS: { kind: string; label: string; inside: string; families: string }[] = [
  { kind: 'lockdown', label: 'Lockdown', inside: 'Lock your door, turn off the lights and stay out of sight. Stay silent. Do not open the door for anyone.', families: 'The school is in lockdown and police have been called. Please do not come to the school or call. We will update you here.' },
  { kind: 'hold', label: 'Hold and secure', inside: 'Outside doors are locked. Stay inside. Classes continue.', families: 'Outside doors are locked because of something happening nearby. Students are safe inside and classes continue.' },
  { kind: 'evacuate', label: 'Evacuate', inside: 'Leave by the nearest safe exit. Meet at your class’s spot on the field and count your students.', families: 'We are moving everyone out of the building as a precaution. We will tell you where to meet your child.' },
  { kind: 'shelter', label: 'Shelter in place', inside: 'Stay in your room. Close the windows and doors.', families: 'Students are staying inside as a precaution. We will update you here.' },
  { kind: 'weather', label: 'Severe weather', inside: 'Stay inside, away from windows.', families: 'Students are staying inside until the storm passes. Buses may be late.' },
  { kind: 'closed', label: 'School is closed', inside: 'School is closed today. Classes will not meet.', families: 'School is closed today. Buses are not running.' },
  { kind: 'other', label: 'Other', inside: '', families: '' },
];

export function EmergencyTab() {
  const { data, error, reload } = useLoad<{ live: EmergencyBoard | null; past: EmergencyBoard[] }>('/school/emergency');
  useEvents((ev) => ev === 'emergency' && reload());
  const [pick, setPick] = useState<(typeof PRESETS)[number] | null>(null);
  const [f, setF] = useState({ inside: '', families: '', tell: true, drill: false });
  const [sure, setSure] = useState(false);
  const [up, setUp] = useState({ inside: '', families: '' });
  const [clear, setClear] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const b = data.live;
  if (b) {
    const count = (s: string | null) => b.staff.filter((x) => x.status === s).length;
    return (
      <div className="stack">
        <section className="card">
          <div className="row between wrap">
            <h3>
              {b.title}, on since {fmtDate(b.startedAt)}
            </h3>
            <span className="row tight">
              <Badge tone="good">{count('safe')} safe</Badge>
              <Badge tone={count('help') ? 'bad' : 'plain'}>{count('help')} need help</Badge>
              <Badge tone={count(null) ? 'warn' : 'plain'}>{count(null)} no answer</Badge>
            </span>
          </div>
          <Table className="table">
            <tbody>
              {b.staff.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.status === 'safe' ? <Badge tone="good">Safe</Badge> : s.status === 'help' ? <Badge tone="bad">Needs help</Badge> : <Badge tone="warn">No answer yet</Badge>}</td>
                  <td>{s.note}</td>
                  <td className="muted small">{s.at && ago(s.at)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
        <section className="card">
          <h3>Post an update</h3>
          <label className="field">
            <span className="field-label">For staff and students</span>
            <textarea rows={2} value={up.inside} onChange={(e) => setUp({ ...up, inside: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">For families</span>
            <textarea rows={2} value={up.families} onChange={(e) => setUp({ ...up, families: e.target.value })} />
          </label>
          <button
            className="primary"
            disabled={a.busy || (!up.inside.trim() && !up.families.trim())}
            onClick={() =>
              void a.run(async () => {
                await api('POST', '/school/emergency/update', up);
                setUp({ inside: '', families: '' });
                reload();
              })
            }
          >
            Send update
          </button>
          <Err msg={a.error} />
        </section>
        <section className="card">
          <h3>End it</h3>
          <div className="row">
            <input aria-label="All clear message" placeholder="It is safe to go back to normal." value={clear} onChange={(e) => setClear(e.target.value)} />
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                void a.run(async () => {
                  await api('POST', '/school/emergency/end', { text: clear });
                  setPick(null);
                  reload();
                })
              }
            >
              Send the all clear
            </button>
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="stack">
      <section className="card">
        <h3>Start an emergency alert</h3>
        <p className="notice">
          <strong>In danger, call 911 first.</strong> This alert shows only inside TeachAID, on every open page. It does not send texts, calls or emails, so keep using the PA system and your board’s call-out system too.
        </p>
        <div className="pill-row">
          {PRESETS.map((p) => (
            <button
              key={p.kind}
              className={pick?.kind === p.kind ? 'big-choice active' : 'big-choice'}
              onClick={() => {
                setPick(p);
                setSure(false);
                setF({ ...f, inside: p.inside, families: p.families });
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        {pick && (
          <>
            <label className="field">
              <span className="field-label">What staff and students see</span>
              <textarea rows={3} value={f.inside} onChange={(e) => setF({ ...f, inside: e.target.value })} />
            </label>
            <label className="check">
              <input type="checkbox" checked={f.tell} onChange={(e) => setF({ ...f, tell: e.target.checked })} /> Tell families now
            </label>
            {f.tell && (
              <label className="field">
                <span className="field-label">What families see</span>
                <textarea rows={3} value={f.families} onChange={(e) => setF({ ...f, families: e.target.value })} />
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={f.drill} onChange={(e) => setF({ ...f, drill: e.target.checked })} /> This is a drill. The word DRILL shows in front of it.
            </label>
            <div className="row top-gap">
              {sure ? (
                <>
                  <button
                    className="danger"
                    disabled={a.busy}
                    onClick={() =>
                      void a.run(async () => {
                        await api('POST', '/school/emergency', { kind: pick.kind, inside: f.inside, families: f.tell ? f.families : '', drill: f.drill });
                        setSure(false);
                        reload();
                      })
                    }
                  >
                    Yes, alert everyone now
                  </button>
                  <button onClick={() => setSure(false)}>Go back</button>
                </>
              ) : (
                <button className="danger" disabled={!f.inside.trim()} onClick={() => setSure(true)}>
                  {f.drill ? 'Start the drill' : `Alert the school: ${pick.label}`}
                </button>
              )}
            </div>
          </>
        )}
        <Err msg={a.error} />
      </section>
      {data.past.length > 0 && (
        <section className="card">
          <h3>Past alerts</h3>
          <ul className="tight-list">
            {data.past.map((p) => (
              <li key={p.id}>
                {p.title}, {fmtDate(p.startedAt)}: {p.staff.filter((s) => s.status).length} of {p.staff.length} staff checked in
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---------- surveys ----------
const GROUP_LABEL: Record<SurveyGroup, string> = { students: 'Students', parents: 'Parents', staff: 'Staff' };
const SCALE = ['Strongly disagree', 'Disagree', 'Not sure', 'Agree', 'Strongly agree'];
const optionsOf = (q: SurveyQuestion) => (q.type === 'scale' ? SCALE : (q.choices ?? []));

function ResultsView({ s }: { s: SurveyResults }) {
  const [g, setG] = useState<SurveyGroup>(s.audience[0]!);
  const r = s.groups.find((x) => x.group === g)!;
  return (
    <div>
      {s.groups.length > 1 && <Tabs active={g} onChange={(x) => setG(x as SurveyGroup)} tabs={s.groups.map((x) => ({ id: x.group, label: GROUP_LABEL[x.group] }))} />}
      <p className="muted small">
        {r.answered} of {r.asked} {GROUP_LABEL[g].toLowerCase()} answered
      </p>
      {!r.questions && <p className="muted">Results show after five answers, so nobody can be picked out.</p>}
      {r.questions?.map((a) => {
        const q = s.questions.find((x) => x.id === a.id)!;
        if (q.type === 'text' && !a.texts.length) return null;
        return (
          <div key={q.id} className="survey-result">
            <strong>{q.prompt}</strong>
            {q.type === 'text' ? (
              <ul className="tight-list">
                {a.texts.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            ) : (
              optionsOf(q).map((o, i) => (
                <div key={o} className="fb-bar wide">
                  <span>{o}</span>
                  <span className="meter">
                    <span style={{ width: `${(a.counts[i]! / r.answered) * 100}%` }} />
                  </span>
                  <span>{Math.round((a.counts[i]! / r.answered) * 100)}%</span>
                </div>
              ))
            )}
          </div>
        );
      })}
    </div>
  );
}

export function SurveysPage() {
  const { data, error, reload } = useLoad<(SurveyView & { results: SurveyResults | null })[]>('/surveys');
  const open = (data ?? []).filter((s) => s.open && !s.answered);
  const rest = (data ?? []).filter((s) => !open.includes(s) && (s.answered || s.results));
  return (
    <div className="page narrow-page">
      <h1>Surveys</h1>
      <p className="muted">Your name is never saved with your answers.</p>
      <Err msg={error} />
      {data && open.length === 0 && <Empty>Nothing to answer right now.</Empty>}
      {open.map((s) => (
        <AnswerCard key={s.id} s={s} onDone={reload} />
      ))}
      {rest.map((s) => (
        <section key={s.id} className="card">
          <h3>{s.title}</h3>
          {s.results ? <ResultsView s={s.results} /> : <p className="muted small">You answered this one. Thank you.</p>}
        </section>
      ))}
    </div>
  );
}

function AnswerCard({ s, onDone }: { s: SurveyView; onDone: () => void }) {
  const [ans, setAns] = useState<Record<string, string | number>>({});
  const a = useAction();
  const left = s.questions.filter((q) => q.type !== 'text' && ans[q.id] === undefined).length;
  return (
    <section className="card">
      <h3>{s.title}</h3>
      {s.intro && <p>{s.intro}</p>}
      <p className="muted small">Open until {day(s.closesOn)}</p>
      {s.questions.map((q) => (
        <fieldset key={q.id} className="lit-check">
          <legend>{q.prompt}</legend>
          {q.type === 'text' ? (
            <textarea aria-label={q.prompt} rows={2} value={String(ans[q.id] ?? '')} onChange={(e) => setAns({ ...ans, [q.id]: e.target.value })} />
          ) : (
            <div className={q.type === 'scale' ? 'scale-row' : ''}>
              {optionsOf(q).map((o, i) => {
                const v = q.type === 'scale' ? i + 1 : i;
                return (
                  <label key={o} className={q.type === 'scale' ? (ans[q.id] === v ? 'pill on' : 'pill') : 'check'}>
                    <input type="radio" name={`${s.id}-${q.id}`} checked={ans[q.id] === v} onChange={() => setAns({ ...ans, [q.id]: v })} /> {o}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      ))}
      <button className="primary" disabled={a.busy || left > 0} onClick={() => void a.run(async () => (await api('POST', `/surveys/${s.id}/answer`, { answers: ans }), onDone()))}>
        {left ? `${left} to go` : 'Send my answers'}
      </button>
      <Err msg={a.error} />
    </section>
  );
}

const STARTERS: { label: string; title: string; intro: string; audience: SurveyGroup[]; questions: { type: SurveyQuestion['type']; prompt: string; choices: string }[] }[] = [
  {
    label: 'School climate', title: 'How is school going?', intro: 'Help us make school better for everyone.', audience: ['students'],
    questions: [{ type: 'scale', prompt: 'I feel like I belong at this school.', choices: '' }, { type: 'scale', prompt: 'There is an adult here I can talk to.', choices: '' }, { type: 'scale', prompt: 'My classes challenge me the right amount.', choices: '' }, { type: 'text', prompt: 'What is one thing we should change?', choices: '' }],
  },
  {
    label: 'AI in class', title: 'AI in our classrooms', intro: 'Tell us how AI is going this term.', audience: ['students', 'parents', 'staff'],
    questions: [{ type: 'scale', prompt: 'AI tools are helping students learn.', choices: '' }, { type: 'scale', prompt: 'The rules about AI are clear.', choices: '' }, { type: 'choice', prompt: 'How much AI should we use next term?', choices: 'Less, About the same, More' }, { type: 'text', prompt: 'What worries you, or what would you like to see?', choices: '' }],
  },
  {
    label: 'Talking with families', title: 'Are we keeping you informed?', intro: 'Two minutes to tell us how we are doing.', audience: ['parents'],
    questions: [{ type: 'scale', prompt: 'I know how my child is doing.', choices: '' }, { type: 'choice', prompt: 'The number of messages we send is', choices: 'Too few, About right, Too many' }, { type: 'text', prompt: 'What do you wish you heard more about?', choices: '' }],
  },
];

export function SchoolSurveysTab() {
  const { data, error, reload } = useLoad<SurveyResults[]>('/school/surveys');
  const [f, setF] = useState<(Omit<(typeof STARTERS)[number], 'label'> & { closesOn: string }) | null>(null);
  const a = useAction();
  const setQ = (i: number, change: Partial<(typeof STARTERS)[number]['questions'][number]>) => setF({ ...f!, questions: f!.questions.map((q, n) => (n === i ? { ...q, ...change } : q)) });
  return (
    <div className="stack">
      <section className="card">
        <h3>New survey</h3>
        <div className="pill-row">
          {STARTERS.map((s) => (
            <button key={s.label} onClick={() => setF({ title: s.title, intro: s.intro, audience: s.audience, questions: s.questions, closesOn: inDays(10) })}>
              {s.label}
            </button>
          ))}
          <button onClick={() => setF({ title: '', intro: '', audience: ['students'], questions: [{ type: 'scale', prompt: '', choices: '' }], closesOn: inDays(10) })}>Start from blank</button>
        </div>
        {f && (
          <>
            <label className="field">
              <span className="field-label">Title</span>
              <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Why you are asking</span>
              <input value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} />
            </label>
            <div className="field-label">Who to ask</div>
            <div className="pill-row">
              {(Object.keys(GROUP_LABEL) as SurveyGroup[]).map((g) => (
                <label key={g} className={f.audience.includes(g) ? 'pill on' : 'pill'}>
                  <input type="checkbox" checked={f.audience.includes(g)} onChange={() => setF({ ...f, audience: f.audience.includes(g) ? f.audience.filter((x) => x !== g) : [...f.audience, g] })} /> {GROUP_LABEL[g]}
                </label>
              ))}
            </div>
            {f.questions.map((q, i) => (
              <div key={i} className="survey-edit">
                <input aria-label={`Question ${i + 1}`} placeholder="Question" value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
                <select aria-label={`Type of question ${i + 1}`} value={q.type} onChange={(e) => setQ(i, { type: e.target.value as SurveyQuestion['type'] })}>
                  <option value="scale">Agree or disagree</option>
                  <option value="choice">Pick one</option>
                  <option value="text">Own words</option>
                </select>
                <button className="link" aria-label={`Remove question ${i + 1}`} onClick={() => setF({ ...f, questions: f.questions.filter((_, n) => n !== i) })}>
                  Remove
                </button>
                {q.type === 'choice' && <input aria-label={`Choices for question ${i + 1}`} placeholder="Choices, with commas between" value={q.choices} onChange={(e) => setQ(i, { choices: e.target.value })} />}
              </div>
            ))}
            <div className="row wrap">
              <button onClick={() => setF({ ...f, questions: [...f.questions, { type: 'scale', prompt: '', choices: '' }] })}>Add a question</button>
              <label className="row tight">
                Closes <input type="date" className="auto-width" value={f.closesOn} onChange={(e) => setF({ ...f, closesOn: e.target.value })} />
              </label>
              <button
                className="primary"
                disabled={a.busy}
                onClick={() =>
                  void a.run(async () => {
                    await api('POST', '/school/surveys', { ...f, questions: f.questions.map((q) => ({ ...q, choices: q.choices.split(',') })) });
                    setF(null);
                    reload();
                  })
                }
              >
                Send survey
              </button>
              <button className="link" onClick={() => setF(null)}>
                Cancel
              </button>
            </div>
          </>
        )}
        <Err msg={a.error ?? error} />
      </section>
      {data?.map((s) => (
        <section key={s.id} className="card">
          <div className="row between wrap">
            <h3>{s.title}</h3>
            <span className="row tight">
              {s.open ? <Badge tone="good">Open until {day(s.closesOn)}</Badge> : <Badge>Closed</Badge>}
              {s.open && (
                <button className="link" onClick={() => sure('Close this survey now? Nobody can answer it after that.', 'Close survey', () => a.run(async () => (await api('PUT', `/school/surveys/${s.id}`, { close: true }), reload())))}>
                  Close now
                </button>
              )}
            </span>
          </div>
          <ResultsView s={s} />
          <label className="check">
            <input type="checkbox" checked={s.shared} onChange={(e) => void a.run(async () => (await api('PUT', `/school/surveys/${s.id}`, { shared: e.target.checked }), reload()))} /> Share the charts with everyone who was asked. Written comments stay here.
          </label>
        </section>
      ))}
    </div>
  );
}

// ---------- staff training ----------
interface Training {
  name: string;
  lessons: TrainingLesson[];
  record: { title: string; minutes: number; doneAt: string }[];
}
const hours = (m: number) => (m < 60 ? `${m} minutes` : `${(m / 60).toFixed(1).replace('.0', '')} hours`);

export function TrainingPage({ id }: { id?: string }) {
  const { data, error, reload } = useLoad<Training>('/training');
  if (!data) return <Loading page error={error} />;
  const l = data.lessons.find((x) => x.id === id);
  if (l) return <LessonPage key={l.id} l={l} onDone={reload} />;
  const total = data.record.reduce((t, r) => t + r.minutes, 0);
  const list = [...data.lessons].sort((x, y) => Number(!!x.doneAt) - Number(!!y.doneAt) || Number(y.required) - Number(x.required));
  return (
    <div className="page narrow-page training">
      <h1>Staff training</h1>
      <p className="muted">Short lessons on teaching with AI and using TeachAID. Your time counts toward professional development.</p>
      <div className="no-print">
        {list.map((x) => (
          <a key={x.id} className="card work-item row between" href={`#/training/${x.id}`}>
            <div>
              <strong>{x.title}</strong>
              <div className="muted small">
                {x.minutes} minutes{x.own && ' · from your school'}
                {x.required && !x.doneAt && x.dueOn && ` · finish by ${day(x.dueOn)}`}
              </div>
            </div>
            {x.doneAt ? <Badge tone="good">Done</Badge> : x.required ? <Badge tone="warn">Required</Badge> : <Badge>Optional</Badge>}
          </a>
        ))}
      </div>
      <section className="card">
        <div className="row between">
          <h3>
            {data.name}: {hours(total)} completed
          </h3>
          {data.record.length > 0 && (
            <button className="no-print" onClick={() => window.print()}>
              Print my record
            </button>
          )}
        </div>
        {data.record.length === 0 ? (
          <p className="muted">Finished lessons are listed here.</p>
        ) : (
          <Table keep className="table">
            <tbody>
              {data.record.map((r, i) => (
                <tr key={i}>
                  <td>{r.title}</td>
                  <td>{r.minutes} minutes</td>
                  <td>{new Date(r.doneAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
    </div>
  );
}

function LessonPage({ l, onDone }: { l: TrainingLesson; onDone: () => void }) {
  const [ans, setAns] = useState<Record<number, number>>({});
  const [r, setR] = useState<{ right: boolean[]; passed: boolean; why: string[] } | null>(null);
  const a = useAction();
  return (
    <div className="page narrow-page">
      <a className="small" href="#/training">
        ← Staff training
      </a>
      <h1>{l.title}</h1>
      <p className="muted">
        {l.minutes} minutes {l.doneAt && <Badge tone="good">Done</Badge>}
      </p>
      <section className="card">
        <Md text={l.body} />
        {l.checks.length > 0 && <h3>Quick check</h3>}
        {l.checks.map((q, n) => (
          <fieldset key={q.q} className="lit-check">
            <legend>{q.q}</legend>
            {q.choices.map((ch, x) => (
              <label key={ch} className="check">
                <input type="radio" name={`t${n}`} checked={ans[n] === x} onChange={() => (setAns({ ...ans, [n]: x }), setR(null))} /> {ch}
              </label>
            ))}
            {r && <p className={r.right[n] ? 'small ok' : 'small bad-text'}>{r.right[n] ? `Right. ${r.why[n]}` : 'Not quite. Try again.'}</p>}
          </fieldset>
        ))}
        {r?.passed ? (
          <button className="primary" onClick={() => go('training')}>
            Done. Back to all lessons
          </button>
        ) : (
          <button className="primary" disabled={a.busy || Object.keys(ans).length < l.checks.length} onClick={() => void a.run(async () => (setR(await api('POST', `/training/${l.id}`, { answers: l.checks.map((_, n) => ans[n]) })), onDone()))}>
            {l.checks.length ? 'Check' : 'Mark as done'}
          </button>
        )}
        <Err msg={a.error} />
      </section>
    </div>
  );
}

export function SchoolTrainingTab() {
  const { data, error, reload } = useLoad<{ lessons: { id: string; title: string; minutes: number; own: boolean; required: boolean; dueOn: string | null }[]; staff: { id: string; name: string; done: string[]; minutes: number }[] }>('/school/training');
  const [f, setF] = useState({ title: '', body: '', minutes: 10 });
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const need = data.lessons.filter((l) => l.required);
  const put = (id: string, body: unknown) => void a.run(async () => (await api('PUT', `/school/training/${id}`, body), reload()));
  return (
    <div className="stack">
      <section className="card">
        <h3>Lessons</h3>
        <Err msg={a.error} />
        <Table className="table">
          <thead>
            <tr>
              <th>Lesson</th>
              <th>Finished</th>
              <th>Required</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {data.lessons.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.title} <span className="muted small">{l.minutes} min</span>{' '}
                  {l.own && (
                    <button className="link small" onClick={() => sure(`Remove “${l.title}”? Staff who finished it keep the credit.`, 'Remove', () => a.run(async () => (await api('DELETE', `/school/training/${l.id}`), reload())))}>
                      Remove
                    </button>
                  )}
                </td>
                <td>
                  {data.staff.filter((s) => s.done.includes(l.id)).length} of {data.staff.length}
                </td>
                <td>
                  <label className="hit">
                    <input type="checkbox" aria-label={`Require ${l.title}`} checked={l.required} onChange={(e) => put(l.id, { required: e.target.checked, dueOn: inDays(21) })} />
                  </label>
                </td>
                <td>{l.required && <input type="date" aria-label={`Due day for ${l.title}`} className="auto-width" value={l.dueOn ?? ''} onChange={(e) => put(l.id, { required: true, dueOn: e.target.value })} />}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
      <section className="card">
        <h3>Staff</h3>
        <Table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Time</th>
              <th>Required lessons left</th>
            </tr>
          </thead>
          <tbody>
            {data.staff.map((s) => {
              const left = need.filter((l) => !s.done.includes(l.id));
              return (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{hours(s.minutes)}</td>
                  <td>{left.length ? left.map((l) => l.title).join(', ') : <Badge tone="good">All done</Badge>}</td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </section>
      <section className="card">
        <h3>Add your own lesson</h3>
        <div className="row">
          <input aria-label="Lesson title" placeholder="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <label className="row tight">
            <input aria-label="Minutes" type="number" className="num-input" min={1} value={f.minutes} onChange={(e) => setF({ ...f, minutes: Number(e.target.value) })} /> minutes
          </label>
        </div>
        <textarea aria-label="Lesson text" rows={5} placeholder="Write it, or paste a link to a video or document" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        <button
          className="primary"
          disabled={a.busy || !f.title.trim() || !f.body.trim()}
          onClick={() =>
            void a.run(async () => {
              await api('POST', '/school/training', f);
              setF({ title: '', body: '', minutes: 10 });
              reload();
            })
          }
        >
          Add lesson
        </button>
      </section>
    </div>
  );
}

// ---------- timetable ----------
const WEEK = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

function WeekGrid({ bells, slots, sub }: { bells: BellPeriod[]; slots: TimetableSlot[]; sub: (s: TimetableSlot) => string }) {
  // Rows are the bell periods, plus any class that meets outside them.
  const rows = [...bells];
  for (const s of slots) if (!rows.some((b) => b.starts < s.ends && s.starts < b.ends)) rows.push({ name: '', starts: s.starts, ends: s.ends });
  rows.sort((a, b) => a.starts.localeCompare(b.starts));
  const phone = usePhone();
  const now = new Date().getDay();
  const [day, setDay] = useState(now >= 1 && now <= 5 ? now : 1);
  // A week does not fit across a phone, so it shows one day at a time.
  if (phone) {
    const today = slots.filter((s) => s.weekday === day).sort((a, b) => a.starts.localeCompare(b.starts));
    return (
      <div className="day-table">
        <div className="seg" role="group" aria-label="Day">
          {[1, 2, 3, 4, 5].map((d) => (
            <button key={d} className={d === day ? 'active' : ''} aria-pressed={d === day} aria-label={WEEK[d]} onClick={() => setDay(d)}>
              {WEEK[d]!.slice(0, 3)}
            </button>
          ))}
        </div>
        {today.length === 0 && <Empty>No classes on {WEEK[day]}.</Empty>}
        {today.length > 0 && (
          <ul className="lines">
            {today.map((s) => (
              <li key={s.classId + s.starts} className="line">
                <strong>{s.className}</strong>
                <span className="muted">
                  {clock(s.starts)} to {clock(s.ends)}
                </span>
                <span>{sub(s)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <div className="week-grid">
      <div />
      {WEEK.slice(1).map((d) => (
        <strong key={d}>{d}</strong>
      ))}
      {rows.map((b) => [
        <div key={b.starts} className="week-time">
          <strong>{b.name}</strong>
          <span className="muted small">
            {clock(b.starts)} to {clock(b.ends)}
          </span>
        </div>,
        ...[1, 2, 3, 4, 5].map((d) => (
          <div key={`${b.starts}${d}`} className="week-cell">
            {slots
              .filter((s) => s.weekday === d && s.starts < b.ends && b.starts < s.ends)
              .map((s) => (
                <div key={s.classId} className="week-class">
                  <strong>{s.className}</strong>
                  <span className="small">{sub(s)}</span>
                </div>
              ))}
          </div>
        )),
      ])}
    </div>
  );
}

export function TimetablePage({ staff }: { staff: boolean }) {
  const { data, error } = useLoad<{ bells: BellPeriod[]; slots: TimetableSlot[] }>('/timetable');
  return (
    <div className="page wide-page">
      <h1>My timetable</h1>
      <Err msg={error} />
      {data && data.slots.length === 0 && <Empty>No class times yet. The office or your teacher sets them.</Empty>}
      {data && data.slots.length > 0 && <WeekGrid bells={data.bells} slots={data.slots} sub={(s) => [s.room, staff ? '' : s.teacherName].filter(Boolean).join(' · ')} />}
    </div>
  );
}

export function SchoolTimetableTab() {
  const { data, error, reload } = useLoad<{ bells: BellPeriod[]; slots: TimetableSlot[]; clashes: string[]; classes: { id: string; name: string; teacherName: string }[] }>('/school/timetable');
  const [by, setBy] = useState<'all' | 'teacher' | 'room'>('all');
  const [who, setWho] = useState('');
  const [bells, setBells] = useState<BellPeriod[] | null>(null);
  const [f, setF] = useState({ classId: '', period: 0, days: [1, 2, 3, 4, 5], room: '' });
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const names = [...new Set(data.slots.map((s) => (by === 'teacher' ? s.teacherName : s.room)).filter(Boolean))].sort();
  const pick = names.includes(who) ? who : (names[0] ?? '');
  const shown = by === 'all' ? data.slots : data.slots.filter((s) => (by === 'teacher' ? s.teacherName : s.room) === pick);
  const classId = f.classId || data.classes[0]?.id || '';
  return (
    <div className="stack">
      {data.clashes.length > 0 && (
        <div className="alert bad" role="alert">
          <strong>{data.clashes.length === 1 ? 'One clash' : `${data.clashes.length} clashes`}</strong>
          <ul className="tight-list">
            {data.clashes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      <section className="card">
        <div className="row between wrap">
          <h3>School timetable</h3>
          <div className="row tight">
            <select aria-label="Show" className="auto-width" value={by} onChange={(e) => setBy(e.target.value as typeof by)}>
              <option value="all">Everything</option>
              <option value="teacher">One teacher</option>
              <option value="room">One room</option>
            </select>
            {by !== 'all' && (
              <select aria-label="Which one" className="auto-width" value={pick} onChange={(e) => setWho(e.target.value)}>
                {names.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            )}
          </div>
        </div>
        <WeekGrid bells={data.bells} slots={shown} sub={(s) => [s.teacherName, s.room].filter(Boolean).join(' · ')} />
      </section>
      <section className="card">
        <h3>Move a class</h3>
        <div className="form-grid">
          <label>
            Class
            <select value={classId} onChange={(e) => setF({ ...f, classId: e.target.value })}>
              {data.classes.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}, {k.teacherName}
                </option>
              ))}
            </select>
          </label>
          <label>
            Period
            <select value={f.period} onChange={(e) => setF({ ...f, period: Number(e.target.value) })}>
              {data.bells.map((b, i) => (
                <option key={b.starts} value={i}>
                  {b.name}, {clock(b.starts)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room
            <input list="rooms" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} />
            <datalist id="rooms">
              {[...new Set(data.slots.map((s) => s.room))].map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="pill-row">
          {[1, 2, 3, 4, 5].map((d) => (
            <label key={d} className={f.days.includes(d) ? 'pill on' : 'pill'}>
              <input type="checkbox" checked={f.days.includes(d)} onChange={() => setF({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() })} /> {WEEK[d]}
            </label>
          ))}
        </div>
        <button className="primary" disabled={a.busy || !data.bells.length} onClick={() => void a.run(async () => (await api('PUT', `/school/timetable/${classId}`, f), reload()))}>
          Save bell times
        </button>
        <Err msg={a.error} />
      </section>
      <section className="card">
        <h3>Bell times</h3>
        {(bells ?? data.bells).map((b, i, all) => (
          <div key={i} className="row bell-row">
            {(['name', 'starts', 'ends'] as const).map((k) => (
              <input key={k} aria-label={`${k} of period ${i + 1}`} type={k === 'name' ? 'text' : 'time'} value={b[k]} onChange={(e) => setBells(all.map((x, n) => (n === i ? { ...x, [k]: e.target.value } : x)))} />
            ))}
            <button className="link" onClick={() => setBells(all.filter((_, n) => n !== i))}>
              Remove
            </button>
          </div>
        ))}
        <div className="row">
          <button onClick={() => setBells([...(bells ?? data.bells), { name: `Period ${(bells ?? data.bells).length + 1}`, starts: '14:00', ends: '15:15' }])}>Add a period</button>
          {bells && (
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                void a.run(async () => {
                  await api('PUT', '/school/bells', { bells });
                  setBells(null);
                  reload();
                })
              }
            >
              Save bell times
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------- booking ----------
export function BookingsPage({ isAdmin }: { isAdmin: boolean }) {
  const [date, setDate] = useState(inDays(0));
  const { data, error, reload } = useLoad<{ day: string; bells: BellPeriod[]; items: Bookable[] }>(`/bookings?date=${date}`);
  const [pick, setPick] = useState<{ item: Bookable; period: number } | null>(null);
  const [f, setF] = useState({ quantity: 1, weeks: 1, why: '' });
  const [add, setAdd] = useState({ kind: 'room', name: '', details: '', quantity: 1 });
  const a = useAction();
  const choose = (d: string) => {
    setPick(null);
    setDate(d);
  };
  return (
    <div className="page wide-page">
      <h1>Rooms and equipment</h1>
      <div className="row tight booking-day">
        <button aria-label="Day before" onClick={() => choose(addDays(date, -1))}>
          ←
        </button>
        <input type="date" aria-label="Day" className="auto-width" value={date} onChange={(e) => e.target.value && choose(e.target.value)} />
        <button aria-label="Day after" onClick={() => choose(addDays(date, 1))}>
          →
        </button>
        <strong>{day(date)}</strong>
      </div>
      <Err msg={error ?? a.error} />
      {data && !data.bells.length && <Empty>The office needs to set the bell times first, under Manage school, then Staff and timetable.</Empty>}
      {data && data.bells.length > 0 && data.items.length === 0 && <Empty>Nothing to book yet.</Empty>}
      {data && data.bells.length > 0 && data.items.length > 0 && (
        <div className="table-wrap">
          <Table className="table booking-table" style={{ '--periods': data.bells.length } as CSSProperties}>
            <thead>
              <tr>
                <th>Room or equipment</th>
                {data.bells.map((b) => (
                  <th key={b.starts} data-label={`${b.name}, ${clock(b.starts)}`}>
                    {b.name}
                    <span className="block normal">{clock(b.starts)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((it) => (
                <tr key={it.id}>
                  <td>
                    <strong>{it.name}</strong>
                    <div className="muted small">
                      {it.kind === 'equipment' && `${it.quantity} in total. `}
                      {it.details}
                    </div>
                  </td>
                  {it.slots.map((s, i) => (
                    <td key={i}>
                      {s.mine ? (
                        <button className="slot mine" title="Give it back" aria-label={`Yours. Give back ${it.name}, ${data.bells[i]!.name}`} onClick={() => void a.run(async () => (await api('DELETE', `/bookings/${s.mine!.id}`), reload()))}>
                          Yours{it.quantity > 1 ? ` (${s.mine.quantity})` : ''} <X size={16} aria-hidden />
                        </button>
                      ) : s.free > 0 ? (
                        <button
                          className={pick?.item.id === it.id && pick.period === i ? 'slot free active' : 'slot free'}
                          aria-label={`${it.quantity > 1 ? `${s.free} free` : 'Free'}. Book ${it.name}, ${data.bells[i]!.name}`}
                          onClick={() => {
                            setPick({ item: it, period: i });
                            setF({ quantity: 1, weeks: 1, why: '' });
                          }}
                        >
                          {it.quantity > 1 ? `${s.free} free` : 'Free'}
                        </button>
                      ) : (
                        <span className="slot taken">{s.why || 'Taken'}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {pick && data && (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(async () => {
              await api('POST', '/bookings', { itemId: pick.item.id, period: pick.period, date, ...f });
              setPick(null);
              reload();
            });
          }}
        >
          <h3>
            Book {pick.item.name}, {data.bells[pick.period]!.name}
          </h3>
          <div className="row wrap">
            {pick.item.quantity > 1 && (
              <label className="row tight">
                How many
                <input type="number" className="num-input" min={1} max={pick.item.slots[pick.period]!.free} value={f.quantity} onChange={(e) => setF({ ...f, quantity: Number(e.target.value) })} />
              </label>
            )}
            <select aria-label="Repeat" className="auto-width" value={f.weeks} onChange={(e) => setF({ ...f, weeks: Number(e.target.value) })}>
              <option value={1}>Just this day</option>
              <option value={4}>Weekly for 4 weeks</option>
              <option value={8}>Weekly for 8 weeks</option>
            </select>
            <input aria-label="What for" className="grow" placeholder="What for (optional)" value={f.why} onChange={(e) => setF({ ...f, why: e.target.value })} />
            <button className="primary" disabled={a.busy}>
              Book
            </button>
          </div>
        </form>
      )}
      {isAdmin && data && (
        <section className="card">
          <h3>What can be booked</h3>
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              void a.run(async () => {
                await api('POST', '/school/bookables', add);
                setAdd({ ...add, name: '', details: '' });
                reload();
              });
            }}
          >
            <select aria-label="Kind" className="auto-width" value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>
              <option value="room">Room</option>
              <option value="equipment">Equipment</option>
            </select>
            <input aria-label="Name" className="medium-input" placeholder="Name, e.g. Computer lab" value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
            <input aria-label="Details" className="grow" placeholder="Details (optional)" value={add.details} onChange={(e) => setAdd({ ...add, details: e.target.value })} />
            {add.kind === 'equipment' && <input aria-label="How many" type="number" className="num-input" min={1} value={add.quantity} onChange={(e) => setAdd({ ...add, quantity: Number(e.target.value) })} />}
            <button disabled={a.busy || !add.name.trim()}>Add</button>
          </form>
          <p className="muted small">Use the same room name as the timetable, and a class that meets there blocks it.</p>
          {data.items.map((it) => (
            <button key={it.id} className="link small" onClick={() => sure(`Remove ${it.name} and all its bookings?`, 'Remove', () => a.run(async () => (await api('DELETE', `/school/bookables/${it.id}`), reload())))}>
              Remove {it.name}
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
