import { useEffect, useState } from 'react';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, useAction } from '../ui';
import { ReviewsCard } from './Study';

// ---------- Tutor style and class rules ----------

interface TutorSettings {
  style?: string;
  rules?: string[];
  styles: { id: string; label: string; help: string }[];
}

export function TutorStyleCard({ classId }: { classId: string }) {
  const d = useLoad<TutorSettings>(`/classes/${classId}/tutor`);
  const a = useAction();
  const [rules, setRules] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => setRules((d.data?.rules ?? []).join('\n')), [d.data]);
  if (!d.data) return <Loading error={d.error} />;
  const save = (body: Record<string, unknown>) =>
    a.run(async () => {
      await api('PUT', `/classes/${classId}/tutor`, body);
      d.reload();
      setSaved(true);
    });
  return (
    <section className="card tutor-style">
      <div className="row between wrap">
        <h3 className="no-margin">How the tutor talks in this class</h3>
        {saved && <Badge tone="good">Saved</Badge>}
      </div>
      <div className="style-picks">
        {d.data.styles.map((s) => (
          <button key={s.id} className={d.data!.style === s.id ? 'style-pick active' : 'style-pick'} onClick={() => save({ style: s.id })} disabled={a.busy}>
            <strong>{s.label}</strong>
            <span className="small muted">{s.help}</span>
          </button>
        ))}
      </div>
      <Field label="Class rules for the tutor" hint="One per line, up to 10. For example: Always ask for units. Make students show their work. Use the science words from the notes.">
        <textarea rows={3} value={rules} onChange={(e) => (setSaved(false), setRules(e.target.value))} />
      </Field>
      <div className="row">
        <button onClick={() => save({ rules: rules.split('\n') })} disabled={a.busy}>
          Save rules
        </button>
        <span className="muted small">The no-answers rules always apply on top of these.</span>
      </div>
      <Err msg={a.error} />
    </section>
  );
}

// ---------- Essay coach (student) ----------

interface EssayComment {
  area: 'structure' | 'evidence' | 'clarity' | 'next';
  text: string;
}
const AREA: Record<EssayComment['area'], string> = { structure: 'Structure', evidence: 'Evidence', clarity: 'Clarity', next: 'Next step' };

export function EssayCoach({ assignmentId, questionId, text, disabled }: { assignmentId: string; questionId: string; text: string; disabled: boolean }) {
  const a = useAction();
  const [fb, setFb] = useState<{ comments: EssayComment[]; left: number } | null>(null);
  const ask = () => a.run(async () => setFb(await api('POST', `/assignments/${assignmentId}/essay-feedback`, { questionId, text })));
  return (
    <div className="essay-coach">
      <div className="row between wrap">
        <button onClick={ask} disabled={disabled || a.busy}>
          {a.busy ? 'Reading your draft…' : 'Get feedback on my draft'}
        </button>
        <span className="muted small">Feedback on structure and evidence. It won't write any of it for you.</span>
      </div>
      <Err msg={a.error} />
      {fb && (
        <div className="essay-feedback">
          {fb.comments.map((c, i) => (
            <div key={i} className={`essay-comment ${c.area}`}>
              <span className="field-label">{AREA[c.area]}</span>
              <span>{c.text}</span>
            </div>
          ))}
          <div className="muted small">{fb.left > 0 ? `${fb.left} more feedback rounds on this answer.` : 'That was the last feedback round on this answer.'}</div>
        </div>
      )}
    </div>
  );
}

// ---------- Draft replay (teacher) ----------

interface Replay {
  snapshots: { text: string; at: string }[];
  pastes: { at?: string; chars?: number; text?: string }[];
  feedback: { at: string; words: number; comments: EssayComment[] }[];
}
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function DraftReplay({ assignmentId, studentId, questionId }: { assignmentId: string; studentId: string; questionId: string }) {
  const d = useLoad<Replay>(`/assignments/${assignmentId}/students/${studentId}/replay?question=${encodeURIComponent(questionId)}`);
  const [i, setI] = useState<number | null>(null);
  if (!d.data || d.data.snapshots.length < 2) return null;
  const snaps = d.data.snapshots;
  const at = i ?? snaps.length - 1;
  const cur = snaps[at]!;
  const prev = at > 0 ? snaps[at - 1]!.text : '';
  const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  const jump = words(cur.text) - words(prev);
  const fbBefore = d.data.feedback.filter((f) => f.at <= cur.at).length;
  return (
    <details className="replay fold">
      <summary>Replay how it was written</summary>
      <div className="row between wrap">
        <span className="muted small">
          Draft {at + 1} of {snaps.length} · {time(cur.at)} · {words(cur.text)} words {jump > 0 ? `(+${jump})` : jump < 0 ? `(${jump})` : ''}
          {jump >= 80 && <Badge tone="warn">Big jump</Badge>}
        </span>
      </div>
      <input type="range" min={0} max={snaps.length - 1} value={at} onChange={(e) => setI(Number(e.target.value))} aria-label="Draft" />
      <div className="replay-text">{cur.text || <span className="muted">Empty</span>}</div>
      <div className="muted small">
        {fbBefore ? `Asked the essay coach ${fbBefore} time${fbBefore === 1 ? '' : 's'} by this point.` : 'No essay coach feedback yet at this point.'} {d.data.pastes.length ? `${d.data.pastes.length} paste${d.data.pastes.length === 1 ? '' : 's'} in this answer.` : ''}
      </div>
    </details>
  );
}

// ---------- Misconceptions and exit tickets ----------

interface Misconception {
  questionId: string;
  n: number;
  prompt: string;
  answer: string;
  count: number;
  total: number;
  students: { id: string; name: string }[];
  idea: string;
  miniLesson: string[];
  assignmentId: string;
  assignmentTitle: string;
  skills?: string[];
}

export function MisconceptionsCard({ classId, assignmentId }: { classId: string; assignmentId?: string }) {
  const d = useLoad<Misconception[]>(assignmentId ? `/assignments/${assignmentId}/misconceptions` : `/classes/${classId}/misconceptions`);
  const [open, setOpen] = useState<number | null>(0);
  if (!d.data) return <Loading error={d.error} />;
  return (
    <section className="card">
      <h3 className="no-margin">Shared mistakes</h3>
      <p className="muted small">Wrong answers that several students gave, with the likely idea behind them and a five-minute re-teach.</p>
      {!d.data.length ? (
        <Empty>No wrong answer is shared by enough students to point to a common idea.</Empty>
      ) : (
        d.data.map((m, i) => (
          <div key={`${m.assignmentId}${m.questionId}${m.answer}`} className="misconception">
            <button className="misconception-head" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
              <span>
                <strong>
                  {m.count} of {m.total} answered “{m.answer}”
                </strong>{' '}
                <span className="muted">
                  {assignmentId ? '' : `${m.assignmentTitle} · `}Question {m.n}
                </span>
              </span>
              <span className="muted small">{open === i ? 'Hide' : 'Show'}</span>
            </button>
            {open === i && (
              <div className="misconception-body">
                <Md text={m.prompt} />
                <p>
                  <strong>Likely idea:</strong> {m.idea}
                </p>
                <div className="field-label">Five-minute re-teach</div>
                <ol className="mini-lesson">
                  {m.miniLesson.map((s, j) => (
                    <li key={j}>{s}</li>
                  ))}
                </ol>
                <div className="muted small">Students: {m.students.map((s) => s.name).join(', ')}</div>
                <ExitTicketButton classId={classId} codes={m.skills ?? []} label="Check with an exit ticket" />
              </div>
            )}
          </div>
        ))
      )}
    </section>
  );
}

export function ExitTicketButton({ classId, codes, label = 'Exit ticket' }: { classId: string; codes?: string[]; label?: string }) {
  const skills = useLoad<{ skills: { code: string; description: string; practice?: boolean }[] }>(codes?.length ? null : `/classes/${classId}/skills`);
  const a = useAction();
  const [pick, setPick] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const options = (skills.data?.skills ?? []).filter((s) => /^[A-Z]\d/.test(s.code));
  const send = () =>
    a.run(async () => {
      const r = await api<{ id: string }>('POST', `/classes/${classId}/exit-ticket`, { codes: codes?.length ? codes : [pick] });
      setDone(r.id);
    });
  if (done)
    return (
      <div className="row">
        <Badge tone="good">Exit ticket sent</Badge>
        <button className="link" onClick={() => go(`assignment/${done}`)}>
          See results as they come in
        </button>
      </div>
    );
  return (
    <div className="row wrap exit-ticket">
      {!codes?.length && (
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Skill">
          <option value="">Pick a skill…</option>
          {options.map((s) => (
            <option key={s.code} value={s.code}>
              {s.code} {s.description.slice(0, 60)}
            </option>
          ))}
        </select>
      )}
      <button onClick={send} disabled={a.busy || (!codes?.length && !pick)}>
        {label}
      </button>
      <span className="muted small">Two quick auto-graded questions, no AI, due end of today.</span>
      <Err msg={a.error} />
    </div>
  );
}

// ---------- Weekly tutor quality check (admin) ----------

interface QualityReport {
  id: string;
  weekOf: string;
  reviewer: string;
  reviewed: number;
  flagged: number;
  createdAt: string;
  items: { messageId: string; studentName: string; className: string; ask: string; reply: string; ok: boolean; issues: string[] }[];
}

export function QualityTab() {
  const d = useLoad<QualityReport[]>('/school/quality');
  const a = useAction();
  const [show, setShow] = useState<'flagged' | 'all'>('flagged');
  if (!d.data) return <Loading error={d.error} />;
  const r = d.data[0];
  const run = () => a.run(async () => (await api('POST', '/school/quality'), d.reload()));
  return (
    <div>
      <section className="card">
        <div className="row between wrap">
          <div>
            <h3 className="no-margin">Tutor quality check</h3>
            <p className="muted small no-margin">Every Monday morning a second reviewer reads a sample of last week's tutor replies and checks they followed the rules: no answers, no marking work, kind, and on topic.</p>
          </div>
          <button onClick={run} disabled={a.busy}>
            {a.busy ? 'Checking…' : 'Check this week now'}
          </button>
        </div>
        <Err msg={a.error} />
        {d.data.length > 0 && (
          <div className="quality-weeks">
            {d.data.map((w) => (
              <div key={w.id} className="card stat">
                <div className="muted small">Week of {new Date(`${w.weekOf}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}</div>
                <div className="mid-num">
                  {w.reviewed - w.flagged}/{w.reviewed}
                </div>
                <div className="small">{w.flagged ? <Badge tone="warn">{w.flagged} to look at</Badge> : <Badge tone="good">All passed</Badge>}</div>
              </div>
            ))}
          </div>
        )}
      </section>
      {!r ? (
        <Empty>No checks yet. The first one runs next Monday, or press “Check this week now”.</Empty>
      ) : (
        <section className="card">
          <div className="row between wrap">
            <h3 className="no-margin">
              Week of {new Date(`${r.weekOf}T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })} · {r.reviewer}
            </h3>
            <div className="row">
              <button className={show === 'flagged' ? 'primary' : ''} onClick={() => setShow('flagged')}>
                Needs a look ({r.flagged})
              </button>
              <button className={show === 'all' ? 'primary' : ''} onClick={() => setShow('all')}>
                All {r.reviewed}
              </button>
            </div>
          </div>
          {r.items
            .filter((x) => show === 'all' || !x.ok)
            .map((x) => (
              <div key={x.messageId} className={x.ok ? 'quality-item' : 'quality-item flagged'}>
                <div className="row between wrap">
                  <span className="small">
                    <strong>{x.studentName}</strong> <span className="muted">· {x.className}</span>
                  </span>
                  {x.ok ? <Badge tone="good">Passed</Badge> : <Badge tone="warn">Needs a look</Badge>}
                </div>
                {x.ask && (
                  <div className="bubble student small">
                    <span className="field-label">Student</span> {x.ask}
                  </div>
                )}
                <div className="bubble assistant small">
                  <span className="field-label">Tutor</span> {x.reply}
                </div>
                {x.issues.length > 0 && (
                  <ul className="issues">
                    {x.issues.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          {show === 'flagged' && !r.flagged && <Empty>Every reply in the sample followed the rules.</Empty>}
        </section>
      )}
    </div>
  );
}

// ---------- Adaptive practice (student) ----------

interface Run {
  id: string;
  classId: string;
  code: string;
  description: string;
  level: number;
  levels: string[];
  best: number;
  streak: number;
  right: number;
  total: number;
  question: { id: string; type: string; prompt: string; choices?: string[]; points: number } | null;
  explain: boolean;
  history: { right: boolean; level: number }[];
}

export function AdaptiveListPage() {
  const d = useLoad<{ classId: string; className: string; skills: { code: string; description: string; level: number | null; best: number | null; total: number }[] }[]>('/me/adaptive');
  if (!d.data) return <Loading page error={d.error} />;
  const withSkills = d.data.filter((k) => k.skills.length);
  return (
    <div className="page">
      <h1>Practice questions</h1>
      <p className="muted">One question at a time. Get two right in a row and it gets harder; miss one and it steps back. Practice here doesn't count toward your marks.</p>
      <ReviewsCard />
      {!withSkills.length && <Empty>Your classes don't have practice skills yet.</Empty>}
      {withSkills.map((k) => (
        <section key={k.classId} className="card">
          <h3 className="no-margin">{k.className}</h3>
          <div className="adaptive-skills">
            {k.skills.map((s) => (
              <button key={s.code} className="adaptive-skill" onClick={() => go(`adaptive/${k.classId}/${s.code}`)}>
                <span>
                  <strong>{s.description}</strong> <span className="muted small">{s.code}</span>
                </span>
                <span className="small muted">{s.total ? `Level ${(s.level ?? 0) + 1} of 4 · ${s.total} done` : 'Start'}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function AdaptivePage({ classId, code }: { classId: string; code: string }) {
  const [run, setRun] = useState<Run | null>(null);
  const [answer, setAnswer] = useState('');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<{ right: boolean; answer: string; explanation: string; moved: 'up' | 'down' | null } | null>(null);
  const a = useAction();
  useEffect(() => {
    void a.run(async () => setRun(await api<Run>('POST', '/me/adaptive', { classId, code })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, code]);
  if (!run) return <Loading page error={a.error} />;
  const q = run.question;
  const submit = () =>
    a.run(async () => {
      const r = await api<{ right: boolean; answer: string; explanation: string; moved: 'up' | 'down' | null; run: Run }>('POST', `/me/adaptive/${run.id}/answer`, { answer, reason });
      setResult(r);
      setRun(r.run);
    });
  const next = () => (setResult(null), setAnswer(''), setReason(''));
  return (
    <div className="page narrow">
      <button className="link" onClick={() => go('adaptive')}>
        ← All practice questions
      </button>
      <h1>
        {run.description.replace(/\.$/, '')}
      </h1>
      <div className="level-track" aria-label={`Level ${run.level + 1} of ${run.levels.length}`}>
        {run.levels.map((l, i) => (
          <div key={l} className={i === run.level ? 'level current' : i < run.level ? 'level done' : 'level'}>
            <span className="level-n">{i + 1}</span>
            <span className="small">{l}</span>
          </div>
        ))}
      </div>
      <div className="row muted small">
        {run.right} of {run.total} right · best level {run.best + 1}
        <span className="history">
          {run.history.slice(-12).map((h, i) => (
            <span key={i} className={h.right ? 'dot good' : 'dot bad'} />
          ))}
        </span>
      </div>
      {result ? (
        <section className={result.right ? 'card result good' : 'card result bad'}>
          <h3 className="no-margin">{result.right ? 'Right!' : 'Not quite.'}</h3>
          {!result.right && (
            <p>
              The answer was <strong>{result.answer}</strong>.
            </p>
          )}
          {result.explanation && <Md text={result.explanation} />}
          {result.moved === 'up' && <Badge tone="good">Two in a row: moving up to “{run.levels[run.level]}”</Badge>}
          {result.moved === 'down' && <Badge tone="warn">Stepping back to “{run.levels[run.level]}” for now</Badge>}
          <div className="row">
            <button className="primary" onClick={next}>
              Next question
            </button>
          </div>
        </section>
      ) : (
        q && (
          <section className="card question">
            <Md text={q.prompt} />
            {q.type === 'mc' ? (
              <div className="choices">
                {(q.choices ?? []).map((c) => (
                  <label key={c} className="check">
                    <input type="radio" name="adaptive" checked={answer === c} onChange={() => setAnswer(c)} /> {c}
                  </label>
                ))}
              </div>
            ) : (
              <input aria-label="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer" inputMode={q.type === 'numeric' ? 'decimal' : 'text'} />
            )}
            {run.explain && (
              <Field label="How did you get it?">
                <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="One sentence about your steps." />
              </Field>
            )}
            <Err msg={a.error} />
            <div className="row">
              <button className="primary" onClick={submit} disabled={a.busy || !answer.trim()}>
                Check
              </button>
            </div>
          </section>
        )
      )}
    </div>
  );
}
