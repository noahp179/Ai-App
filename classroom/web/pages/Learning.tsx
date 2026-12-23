import { useEffect, useMemo, useState } from 'react';
import type { AssignmentInsights, ClassSkillRow, CurriculumView, ExpectationView, IntegrityView, LearningMap, ProgressView, SkillView } from '../../shared';
import { api, fmtDate, go, useLoad } from '../api';
import { ExitTicketButton, MisconceptionsCard } from './Tutoring';
import { Badge, Empty, Err, Field, Loading, Table, pct, tone, useAction } from '../ui';

const level = (m: number) => (m >= 80 ? 'Strong' : m >= 60 ? 'Getting there' : 'Needs work');

function Meter({ value }: { value: number | null }) {
  const t = value === null ? 'plain' : tone(value);
  return (
    <div className={`meter ${t}`} title={value === null ? 'Not assessed yet' : `${value}%`}>
      <span style={{ width: `${value ?? 0}%` }} />
    </div>
  );
}

/** A student's strengths and weak spots by curriculum expectation. Students and teachers see the same map. */
export function LearningMapView({ map, viewer, studentId }: { map: LearningMap; viewer: 'student' | 'teacher'; studentId?: string }) {
  const byStrand = useMemo(() => {
    const out = new Map<string, SkillView[]>();
    for (const s of [...map.skills].sort((a, b) => a.code.localeCompare(b.code))) out.set(s.strand || 'Other', [...(out.get(s.strand || 'Other') ?? []), s]);
    return [...out.entries()];
  }, [map.skills]);
  return (
    <section className="card learning-map">
      <div className="row between">
        <h3>{viewer === 'student' ? 'My learning map' : 'Learning map'}</h3>
        {map.course && <span className="muted small">{map.course}</span>}
      </div>
      <ul className="summary">
        {map.summary.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {byStrand.map(([strand, skills]) => (
        <div key={strand} className="strand">
          <div className="strand-name">{strand}</div>
          {skills.map((s) => (
            <div key={s.code} className="skill-row">
              <div className="skill-text">
                {viewer === 'teacher' && <strong>{s.code} </strong>}
                {s.description} {viewer === 'student' && <span className="muted small">{s.code}</span>}
                <div className="muted small">
                  {s.attempts} question{s.attempts === 1 ? '' : 's'} · last {fmtDate(s.lastAt)}
                  {s.trend >= 10 ? ` · up ${s.trend} points` : s.trend <= -10 ? ` · down ${-s.trend} points` : ''}
                  {viewer === 'teacher' && s.tutorQuestions > 0 ? ` · asked the tutor ${s.tutorQuestions}×` : ''}
                </div>
                {viewer === 'teacher' && s.slips.length > 0 && <div className="muted small">Recent slips: {s.slips.join('; ')}</div>}
              </div>
              <div className="skill-score">
                <Meter value={s.mastery} />
                <Badge tone={tone(s.mastery)}>
                  {level(s.mastery)} · {s.mastery}%
                </Badge>
              </div>
            </div>
          ))}
        </div>
      ))}
      {map.untested.length > 0 && (
        <details className="untested">
          <summary className="muted small">{map.untested.length} {map.untested.length === 1 ? 'topic' : 'topics'} not graded yet</summary>
          <ul className="small">
            {map.untested.map((e) => (
              <li key={e.code}>
                <strong>{e.code}</strong> {e.description}
              </li>
            ))}
          </ul>
        </details>
      )}
      <h4>Personal practice</h4>
      {map.practice.length === 0 ? (
        <p className="muted small">After each graded assignment, {viewer === 'student' ? 'you get' : 'the student gets'} new questions on any skill that was missed. Nothing yet.</p>
      ) : (
        <div className="stack">
          {map.practice.map((p) => (
            <a key={p.id} className="row between practice-item" href={viewer === 'student' ? `#/assignment/${p.id}` : `#/work/${p.id}/${studentId}`}>
              <span>
                {p.title} <span className="muted small">· {fmtDate(p.createdAt)}</span>
              </span>
              {p.status === 'graded' ? <Badge tone={tone(p.percent)}>{pct(p.percent)}</Badge> : p.status === 'turned_in' ? <Badge tone="info">Submitted</Badge> : <Badge>Not started</Badge>}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

export function StudentMap({ classId }: { classId: string }) {
  const { data, error } = useLoad<LearningMap>(`/classes/${classId}/my-map`);
  if (!data) return <Loading error={error} />;
  return <LearningMapView map={data} viewer="student" />;
}
export function TeacherStudentMap({ classId, studentId }: { classId: string; studentId: string }) {
  const { data, error } = useLoad<LearningMap>(`/classes/${classId}/students/${studentId}/map`);
  if (!data) return <Loading error={error} />;
  return <LearningMapView map={data} viewer="teacher" studentId={studentId} />;
}

interface SkillsData {
  curriculum: CurriculumView | null;
  autoPractice: boolean;
  gamify: boolean;
  students: number;
  skills: ClassSkillRow[];
}

/** Teacher's Skills tab: which course the class follows, class mastery per expectation, and the co-pilot. */
export function ClassSkillsTab({ classId }: { classId: string }) {
  const d = useLoad<SkillsData>(`/classes/${classId}/skills`);
  const courses = useLoad<CurriculumView[]>('/curricula');
  const a = useAction();
  const [picked, setPicked] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  if (!d.data) return <Loading error={d.error} />;
  const x = d.data;
  const save = (body: Record<string, unknown>) => a.run(async () => (await api('PUT', `/classes/${classId}/curriculum`, body), d.reload()));
  const toggle = (code: string) => setPicked((p) => (p.includes(code) ? p.filter((c) => c !== code) : [...p, code]));
  const strands = [...new Set(x.skills.map((s) => s.strand || 'Other'))];
  return (
    <div>
      <Err msg={a.error} />
      <section className="card">
        <div className="row between wrap">
          <div className="row wrap">
            <Field label="Curriculum">
              <select value={x.curriculum?.id ?? ''} onChange={(e) => save({ curriculumId: e.target.value || null })}>
                <option value="">None</option>
                {(courses.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <label className="check">
              <input type="checkbox" checked={x.autoPractice} onChange={(e) => save({ autoPractice: e.target.checked })} /> Send personal practice after grading
            </label>
            <label className="check">
              <input type="checkbox" checked={x.gamify} onChange={(e) => save({ gamify: e.target.checked })} /> Points and badges for students
            </label>
          </div>
          <button onClick={() => setImporting((v) => !v)}>{importing ? 'Close import' : 'Import expectations'}</button>
        </div>
        {x.curriculum && <p className="muted small">{x.curriculum.note}</p>}
        {importing && <ImportCurriculum onDone={() => (setImporting(false), courses.reload())} />}
      </section>
      {!x.curriculum ? (
        <Empty>Pick a curriculum to see class mastery by expectation.</Empty>
      ) : (
        <>
          <WeakSpots classId={classId} skills={x.skills} />
          <MisconceptionsCard classId={classId} />
          <section className="card">
            <h3 className="no-margin">Exit ticket</h3>
            <p className="muted small">End the lesson with two quick questions on one skill. Results show up as students finish.</p>
            <ExitTicketButton classId={classId} label="Send exit ticket" />
          </section>
          <div className="row between">
            <p className="muted small">
              Average mastery across {x.students} students. Tick expectations and the co-pilot drafts an assignment for them.
            </p>
            <button className="primary" disabled={!picked.length} onClick={() => go(`new-assignment/${classId}/${picked.join(',')}`)}>
              Draft with co-pilot{picked.length ? ` (${picked.length})` : ''}
            </button>
          </div>
          {strands.map((strand) => (
            <section key={strand} className="card">
              <h3>{strand}</h3>
              <Table className="skills-table">
                <tbody>
                  {x.skills
                    .filter((s) => (s.strand || 'Other') === strand)
                    .map((s) => (
                      <tr key={s.code}>
                        <td className="pick">
                          <label className="hit">
                            <input type="checkbox" aria-label={`Pick ${s.code}`} checked={picked.includes(s.code)} onChange={() => toggle(s.code)} />
                          </label>
                        </td>
                        <td>
                          <strong>{s.code}</strong> {s.description}
                        </td>
                        <td className="meter-cell">
                          <Meter value={s.average} />
                          <span className="muted small">{s.average === null ? 'Not assessed yet' : `${s.average}% · ${s.assessed} students`}</span>
                        </td>
                        <td className="struggling">
                          {s.struggling.slice(0, 4).map((p) => (
                            <a key={p.id} className="pill" href={`#/class/${classId}/student/${p.id}`} title={`${p.mastery}%`}>
                              {p.name.split(' ')[0]} {p.mastery}%
                            </a>
                          ))}
                          {s.struggling.length > 4 && <span className="muted small">+{s.struggling.length - 4} more</span>}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </Table>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** The three expectations the class is weakest on, with who is struggling and a one-click re-teach. */
function WeakSpots({ classId, skills }: { classId: string; skills: ClassSkillRow[] }) {
  const weak = skills.filter((s) => s.average !== null && s.average < 75).sort((a, b) => a.average! - b.average!).slice(0, 3);
  if (!weak.length) return null;
  return (
    <section className="card weak-spots">
      <h3>Weak spots</h3>
      <p className="muted small">Where the class is struggling most right now. Re-teach these, or send practice on them.</p>
      <div className="weak-grid">
        {weak.map((s) => (
          <div key={s.code} className="weak">
            <div className="row between">
              <strong>{s.code}</strong>
              <Badge tone={s.average! < 60 ? 'bad' : 'warn'}>{s.average}%</Badge>
            </div>
            <div className="small">{s.description}</div>
            <div className="muted small">
              {s.struggling.length} of {s.assessed} students below 60%
            </div>
            <button className="small" onClick={() => go(`new-assignment/${classId}/${s.code}`)}>
              Draft practice on this
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function ImportCurriculum({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const a = useAction();
  return (
    <div className="stack import">
      <p className="muted small">
        Copy the expectations for your course from the Ontario curriculum (dcp.edu.gov.on.ca) and paste them here, one per line, each starting with its code. Lines starting
        with # become strand names.
      </p>
      <Field label="Course name">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="MPM2D Principles of Mathematics, Grade 10" />
      </Field>
      <Field label="Expectations">
        <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'# Quadratic relations\nB1.1 Factor trinomials of the form x^2 + bx + c.\nB1.2 Solve quadratic equations by factoring.'} />
      </Field>
      <Err msg={a.error} />
      <div className="row">
        <button className="primary" disabled={!name.trim() || !text.trim()} onClick={() => a.run(async () => (await api('POST', '/curricula', { name, text }), onDone()))}>
          Save course
        </button>
      </div>
    </div>
  );
}

/** Shown on a new assignment: draft the whole thing from curriculum expectations. */
export function CopilotCard({ classId, initial }: { classId: string; initial: string[] }) {
  const cur = useLoad<{ curriculum: CurriculumView | null }>(`/classes/${classId}/curriculum`);
  const [codes, setCodes] = useState<string[]>(initial);
  const [kind, setKind] = useState('homework');
  const [per, setPer] = useState(2);
  const [open, setOpen] = useState(initial.length > 0);
  const a = useAction();
  const exps: ExpectationView[] = cur.data?.curriculum?.expectations ?? [];
  if (!cur.data?.curriculum) return null;
  const strands = [...new Set(exps.map((e) => e.strand || 'Other'))];
  return (
    <section className="card copilot">
      <div className="row between">
        <div>
          <h3>Start from the curriculum</h3>
          <div className="muted small">Pick expectations and the co-pilot writes the questions, answers, explanations and AI rules. You review everything before posting.</div>
        </div>
        <button onClick={() => setOpen((v) => !v)}>{open ? 'Hide' : 'Use the co-pilot'}</button>
      </div>
      {open && (
        <>
          <div className="exp-grid">
            {strands.map((s) => (
              <div key={s}>
                <div className="strand-name">{s}</div>
                {exps
                  .filter((e) => (e.strand || 'Other') === s)
                  .map((e) => (
                    <label key={e.code} className="check exp">
                      <input type="checkbox" checked={codes.includes(e.code)} onChange={() => setCodes((c) => (c.includes(e.code) ? c.filter((x) => x !== e.code) : [...c, e.code]))} />
                      <span>
                        <strong>{e.code}</strong> {e.description}
                      </span>
                    </label>
                  ))}
              </div>
            ))}
          </div>
          <div className="form-grid copilot-opts">
            <label>
              Type
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="homework">Homework</option>
                <option value="practice">Practice</option>
                <option value="test">Test</option>
              </select>
            </label>
            <label>
              Questions per expectation
              <select value={per} onChange={(e) => setPer(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <Err msg={a.error} />
          <div className="row">
            <button
              className="primary"
              disabled={!codes.length || a.busy}
              onClick={() =>
                a.run(async () => {
                  const r = await api<{ id: string }>('POST', `/classes/${classId}/copilot`, { codes, kind, perSkill: per });
                  go(`assignment/${r.id}/edit`);
                })
              }
            >
              {a.busy ? 'Drafting…' : `Draft ${kind}`}
            </button>
            <span className="muted small">{codes.length} picked</span>
          </div>
        </>
      )}
    </section>
  );
}

/** Small multi-select of expectation codes for one question in the editor. */
export function SkillTags({ exps, value, onChange }: { exps: ExpectationView[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!exps.length) return null;
  return (
    <div className="row wrap tight skill-tags">
      <span className="muted small">Curriculum:</span>
      {value.map((c) => (
        <button key={c} type="button" className="pill on" title={exps.find((e) => e.code === c)?.description} onClick={() => onChange(value.filter((x) => x !== c))}>
          {c} ×
        </button>
      ))}
      <select
        className="small-select"
        value=""
        onChange={(e) => e.target.value && onChange([...value, e.target.value])}
        aria-label="Add a curriculum expectation"
      >
        <option value="">+ Add expectation</option>
        {exps
          .filter((e) => !value.includes(e.code))
          .map((e) => (
            <option key={e.code} value={e.code}>
              {e.code} {e.description.slice(0, 70)}
            </option>
          ))}
      </select>
    </div>
  );
}

/** Class insights for one assignment: what went wrong, who to check in with, what to reteach. */
export function InsightsCard({ assignmentId, classId, onChecks }: { assignmentId: string; classId: string; onChecks?: (n: number) => void }) {
  const { data, error } = useLoad<AssignmentInsights>(`/assignments/${assignmentId}/insights`);
  const integrity = useLoad<IntegrityView[]>(`/assignments/${assignmentId}/integrity`);
  const checks = integrity.data?.length ?? 0;
  useEffect(() => onChecks?.(checks), [checks, onChecks]);
  if (!data) return <Loading error={error} />;
  return (
    <section className="card insights">
      <h3>Class insights</h3>
      <ul className="summary">
        {data.headline.map((l) => (
          <li key={l}>{l}</li>
        ))}
        {data.practiceSent > 0 && <li>Personal practice sent to {data.practiceSent} student{data.practiceSent === 1 ? '' : 's'} on the skills they missed.</li>}
      </ul>
      {data.graded > 0 && (
        <div className="insight-grid">
          <div>
            <h4>By question</h4>
            <Table className="compact">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Class average</th>
                  <th>Common wrong answers</th>
                  <th>Tutor questions</th>
                </tr>
              </thead>
              <tbody>
                {data.questions.map((q) => (
                  <tr key={q.questionId}>
                    <td title={q.prompt}>
                      Q{q.n} {q.skills[0] && <span className="muted small">{q.skills[0]}</span>}
                    </td>
                    <td className="meter-cell">
                      <Meter value={q.correctPct} />
                      <span className="small">{q.correctPct}%</span>
                    </td>
                    <td className="small">{q.commonWrong.length ? q.commonWrong.map((w) => `"${w.answer}" ×${w.count}`).join(', ') : <span className="muted">–</span>}</td>
                    <td>{q.tutorAsks || <span className="muted">–</span>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <div className="stack">
            {data.reteach.length > 0 && (
              <div>
                <h4>Worth reteaching</h4>
                {data.reteach.map((r) => (
                  <div key={r.code} className="small">
                    <strong>{r.code}</strong> {r.description} <Badge tone="bad">{r.correctPct}%</Badge>
                  </div>
                ))}
              </div>
            )}
            <div>
              <h4>Check in with</h4>
              {data.checkIn.length === 0 ? (
                <p className="muted small">Nobody stands out.</p>
              ) : (
                <div className="row wrap tight">
                  {data.checkIn.slice(0, 10).map((s) => (
                    <a key={s.id} className="pill" href={`#/class/${classId}/student/${s.id}`}>
                      {s.name} <span className="muted">· {s.reason}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {integrity.data && integrity.data.length > 0 && (
        <div className="integrity">
          <h4>Integrity checks</h4>
          <p className="muted small">Signals worth a look, not proof. Open a student's work to see what they typed and pasted.</p>
          {integrity.data.map((x, i) => (
            <div key={i} className="row tight integrity-item">
              <Badge tone={x.severity === 'high' ? 'bad' : 'warn'}>{INTEGRITY_LABEL[x.kind]}</Badge>
              <a href={`#/work/${assignmentId}/${x.studentId}`}>{x.name}</a>
              <span className="small">{x.detail}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const INTEGRITY_LABEL: Record<IntegrityView['kind'], string> = {
  paste_tutor: 'Pasted from tutor',
  paste_classmate: 'Pasted a classmate',
  paste_outside: 'Pasted from outside',
  similar_answer: 'Same as a classmate',
  too_fast: 'Very fast',
  working_mismatch: 'Working mismatch',
  tutor_attempts: 'Asked for answers',
};

/** Points, level, streak and badges. Students see their own; teachers see a student's on their profile. */
export function ProgressPanel({ p, compact }: { p: ProgressView; compact?: boolean }) {
  if (!p.enabled) return null;
  const earned = p.badges.filter((b) => b.earned).length;
  return (
    <section className={compact ? 'card progress compact' : 'card progress'}>
      <div className="progress-head">
        <div className="level-ring" aria-label={`Level ${p.level}`}>
          <span>{p.level}</span>
          <small>level</small>
        </div>
        <div className="progress-main">
          <div className="row between">
            <strong>{p.xp.toLocaleString()} points</strong>
            <span className="muted small">
              {p.levelSize - p.levelXp} to level {p.level + 1}
            </span>
          </div>
          <div className="meter good tall">
            <span style={{ width: `${(p.levelXp / p.levelSize) * 100}%` }} />
          </div>
          <div className="row wrap progress-stats">
            <span>
              <strong>{p.streak}</strong> day streak
            </span>
            <span>
              <strong>{p.bestStreak}</strong> best streak
            </span>
            <span>
              <strong>+{p.weekXp}</strong> this week
            </span>
            <span>
              <strong>{earned}</strong> of {p.badges.length} badges
            </span>
          </div>
        </div>
      </div>
      <div className="badges">
        {p.badges.map((b) => (
          <div key={b.id} className={b.earned ? 'badge-tile earned' : 'badge-tile'} title={b.description}>
            <div className="badge-icon">{b.icon}</div>
            <div>
              <strong>{b.name}</strong>
              <div className="muted small">{b.description}</div>
              {!b.earned && (
                <div className="row tight">
                  <div className="meter">
                    <span style={{ width: `${b.progress * 100}%` }} />
                  </div>
                  <span className="muted small">{b.progressText}</span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {!compact && p.recent.length > 0 && (
        <>
          <h4>Recent points</h4>
          <div className="stack recent-xp">
            {p.recent.map((e, i) => (
              <div key={i} className="row between">
                <span>{e.label}</span>
                <span className="row tight">
                  <span className="muted small">{new Date(e.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                  <Badge tone="good">+{e.points}</Badge>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function ProgressPage() {
  const { data, error } = useLoad<ProgressView>('/me/progress');
  if (!data) return <Loading page error={error} />;
  return (
    <div className="page">
      <h1>My progress</h1>
      <p className="muted">
        You earn points for turning work in on time, asking the tutor honest questions, finishing practice and mastering skills. Asking the tutor for answers never earns points.
      </p>
      {data.enabled ? <ProgressPanel p={data} /> : <Empty>Points and badges are turned off for your classes.</Empty>}
    </div>
  );
}

export function TeacherStudentProgress({ classId, studentId }: { classId: string; studentId: string }) {
  const { data } = useLoad<ProgressView>(`/classes/${classId}/students/${studentId}/progress`);
  return data ? <ProgressPanel p={data} compact /> : null;
}
