import { useMemo, useState } from 'react';
import type { AssignmentInsights, ClassSkillRow, CurriculumView, ExpectationView, LearningMap, SkillView } from '../../shared';
import { api, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, pct, tone, useAction } from '../ui';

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
                <strong>{s.code}</strong> {s.description}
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
          <summary className="muted small">{map.untested.length} expectations not assessed yet</summary>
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
              {p.status === 'graded' ? <Badge tone={tone(p.percent)}>{pct(p.percent)}</Badge> : p.status === 'turned_in' ? <Badge tone="info">Turned in</Badge> : <Badge>To do</Badge>}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

export function StudentMap({ classId }: { classId: string }) {
  const { data, error } = useLoad<LearningMap>(`/classes/${classId}/my-map`);
  if (!data) return <Err msg={error} />;
  return <LearningMapView map={data} viewer="student" />;
}
export function TeacherStudentMap({ classId, studentId }: { classId: string; studentId: string }) {
  const { data, error } = useLoad<LearningMap>(`/classes/${classId}/students/${studentId}/map`);
  if (!data) return <Err msg={error} />;
  return <LearningMapView map={data} viewer="teacher" studentId={studentId} />;
}

interface SkillsData {
  curriculum: CurriculumView | null;
  autoPractice: boolean;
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
  if (!d.data) return <Err msg={d.error} />;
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
              <table className="skills-table">
                <tbody>
                  {x.skills
                    .filter((s) => (s.strand || 'Other') === strand)
                    .map((s) => (
                      <tr key={s.code}>
                        <td className="pick">
                          <input type="checkbox" aria-label={`Pick ${s.code}`} checked={picked.includes(s.code)} onChange={() => toggle(s.code)} />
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
              </table>
            </section>
          ))}
        </>
      )}
    </div>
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
export function InsightsCard({ assignmentId, classId }: { assignmentId: string; classId: string }) {
  const { data, error } = useLoad<AssignmentInsights>(`/assignments/${assignmentId}/insights`);
  if (!data) return <Err msg={error} />;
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
            <table className="compact">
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
            </table>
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
    </section>
  );
}
