import { ChevronDown } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import type { ClassMarks, GradeScale, MarkCategory, Question, ReportCard, Rubric, Term } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, RowMore, Table, pct, sure, tone, useAction, usePhone } from '../ui';

const DEFAULT_CATS: MarkCategory[] = [
  { id: 'K', name: 'Knowledge and understanding', weight: 25 },
  { id: 'T', name: 'Thinking and investigation', weight: 25 },
  { id: 'C', name: 'Communication', weight: 25 },
  { id: 'A', name: 'Application', weight: 25 },
];

/** Teacher's term marks for a class: category marks, overrides and releasing report cards. */
export function MarksTab({ classId }: { classId: string }) {
  const [termId, setTermId] = useState<string | null>(null);
  const { data, error, reload } = useLoad<ClassMarks>(`/classes/${classId}/marks${termId ? `?term=${termId}` : ''}`);
  const [editCats, setEditCats] = useState<MarkCategory[] | null>(null);
  const [over, setOver] = useState<Record<string, string>>({});
  const a = useAction();
  useEffect(() => setOver(Object.fromEntries((data?.students ?? []).map((s) => [s.id, s.override === null ? '' : String(s.override)]))), [data]);
  if (!data) return <Loading error={error} />;
  if (!data.term) return <Empty>Your school admin hasn't set up terms yet. They can add them under School, then Settings.</Empty>;
  const t = data.term;
  const saveOverride = (sid: string) =>
    a.run(async () => {
      await api('PUT', `/classes/${classId}/marks/${sid}`, { termId: t.id, percent: over[sid] === '' ? null : Number(over[sid]) });
      reload();
    });
  const cats = data.categories;
  const totalW = cats.reduce((s, c) => s + c.weight, 0);
  return (
    <div>
      <div className="row between wrap toolbar">
        <div className="row">
          <select aria-label="Term" value={t.id} onChange={(e) => setTermId(e.target.value)}>
            {data.terms.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <span className="muted small">
            {fmtDay(t.startsOn)} to {fmtDay(t.endsOn)} · shown as {SCALE_NAME[data.scale]}
          </span>
        </div>
        <div className="row">
          <a className="button" href={`#/report-cards/${classId}/${t.id}`}>
            Print report cards
          </a>
          {data.released ? (
            <>
              <Badge tone="good">Released {fmtDay(data.released)}</Badge>
              <button className="link" disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/report-cards/release`, { termId: t.id, release: false }), reload()))}>
                Take back
              </button>
            </>
          ) : (
            <button className="primary" disabled={a.busy} onClick={() => sure('Release report cards for this term? Students and their parents can see them right away.', 'Release report cards', () => a.run(async () => (await api('POST', `/classes/${classId}/report-cards/release`, { termId: t.id }), reload())))}>
              Release to students and parents
            </button>
          )}
        </div>
      </div>
      <div className="card">
        <div className="row between">
          <h3 className="no-margin">Mark categories</h3>
          {!editCats && (
            <button className="small" onClick={() => setEditCats(cats.length ? cats : DEFAULT_CATS)}>
              {cats.length ? 'Edit categories' : 'Use categories'}
            </button>
          )}
        </div>
        {!editCats ? (
          <p className="muted small">
            {cats.length
              ? `The term mark weights ${cats.map((c) => `${c.name} ${Math.round((c.weight / (totalW || 1)) * 100)}%`).join(', ')}. Tag each question with a category in the assignment editor; untagged questions count as "Other".`
              : 'The term mark is the average of every graded assignment, including the AI-use part. Turn on categories to weight knowledge, thinking, communication and application separately.'}
          </p>
        ) : (
          <>
            <Table className="compact">
              <thead>
                <tr>
                  <th>Short code</th>
                  <th>Category</th>
                  <th>Weight</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {editCats.map((c, i) => (
                  <tr key={i}>
                    <td>
                      <input aria-label="Category code" className="small-input" value={c.id} onChange={(e) => setEditCats(editCats.map((x, j) => (j === i ? { ...x, id: e.target.value.toUpperCase() } : x)))} />
                    </td>
                    <td>
                      <input aria-label="Category name" value={c.name} onChange={(e) => setEditCats(editCats.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                    </td>
                    <td>
                      <input aria-label="Weight in percent" className="small-input" type="number" min={0} max={100} value={c.weight} onChange={(e) => setEditCats(editCats.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} />
                    </td>
                    <td>
                      <button className="link danger" onClick={() => setEditCats(editCats.filter((_, j) => j !== i))}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="row">
              <button className="link" onClick={() => setEditCats([...editCats, { id: '', name: '', weight: 25 }])}>
                Add category
              </button>
            </div>
            <div className="row">
              <button
                className="primary"
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    await api('PUT', `/classes/${classId}/categories`, { categories: editCats });
                    setEditCats(null);
                    reload();
                  })
                }
              >
                Save categories
              </button>
              {cats.length > 0 && (
                <button
                  onClick={() =>
                    a.run(async () => {
                      await api('PUT', `/classes/${classId}/categories`, { categories: [] });
                      setEditCats(null);
                      reload();
                    })
                  }
                >
                  Turn categories off
                </button>
              )}
              <button className="link" onClick={() => setEditCats(null)}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
      <Err msg={a.error} />
      <div className="table-wrap">
        <Table fold className="compact marks-table">
          <thead>
            <tr>
              <th>Student</th>
              {cats.map((c) => (
                <th key={c.id} title={c.name} data-label={c.name}>
                  {c.name.split(' ')[0]}
                </th>
              ))}
              {data.students.some((s) => s.byCategory.some((b) => b.id === 'other')) && <th>Other</th>}
              <th>AI-use skill</th>
              <th>Calculated</th>
              <th>Override</th>
              <th>Term mark</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.students.map((s) => {
              const hasOther = data.students.some((x) => x.byCategory.some((b) => b.id === 'other'));
              return (
                <tr key={s.id}>
                  <td>
                    <a href={`#/class/${classId}/student/${s.id}`}>{s.name}</a>
                    <div className="muted small">
                      {s.graded} graded{s.missing ? ` · ${s.missing} overdue` : ''}
                    </div>
                  </td>
                  {cats.map((c) => {
                    const b = s.byCategory.find((x) => x.id === c.id);
                    return <td key={c.id}>{b?.percent === null || b === undefined ? <span className="muted">–</span> : pct(b.percent)}</td>;
                  })}
                  {hasOther && <td>{pct(s.byCategory.find((x) => x.id === 'other')?.percent ?? null)}</td>}
                  <td>{s.aiAverage === null ? '–' : s.aiAverage}</td>
                  <td className="muted">{pct(s.calculated)}</td>
                  <td>
                    <input aria-label={`Report card mark for ${s.name}`}
                      className="small-input"
                      type="number"
                      min={0}
                      max={100}
                      placeholder="–"
                      value={over[s.id] ?? ''}
                      onChange={(e) => setOver({ ...over, [s.id]: e.target.value })}
                      onBlur={() => (over[s.id] ?? '') !== (s.override === null ? '' : String(s.override)) && void saveOverride(s.id)}
                    />
                  </td>
                  <td className="main">
                    <Badge tone={tone(s.percent)}>{s.display}</Badge>
                    {s.override !== null && <span className="muted small wide-only"> overridden</span>}
                    <RowMore of={s.name} />
                  </td>
                  <td>
                    <a className="small" href={`#/report-card/${t.id}/${s.id}`}>
                      Report card
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      <p className="muted small">Missing work counts as zero once it's due, like the gradebook. Type an override to replace the calculated mark; clear it to go back.</p>
    </div>
  );
}

const SCALE_NAME: Record<GradeScale, string> = { percent: 'percentages', letter: 'letter grades', levels: 'achievement levels' };
const fmtDay = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function Card({ card }: { card: ReportCard }) {
  const cats = [...new Set(card.classes.flatMap((k) => k.byCategory.map((b) => b.name)))];
  return (
    <div className="card report-card">
      <div className="report-head">
        <div>
          <div className="muted small">{card.school}</div>
          <h2 className="no-margin">{card.student.name}</h2>
        </div>
        <div className="right">
          <div className="report-title">{card.term.name} report card</div>
          <div className="muted small">
            {fmtDay(card.term.startsOn)} to {fmtDay(card.term.endsOn)} · issued {fmtDay(card.issuedOn)}
          </div>
        </div>
      </div>
      {card.classes.length === 0 ? (
        <p className="muted">No marks have been released for this term yet.</p>
      ) : (
        <div className="table-wrap">
          <Table className="compact">
            <thead>
              <tr>
                <th>Class</th>
                <th>Mark</th>
                {cats.map((c) => (
                  <th key={c} title={c} data-label={c}>
                    {c.split(' ')[0]}
                  </th>
                ))}
                <th title="How well the student used AI to learn, out of 100">AI-use skill</th>
                <th>Work done</th>
                <th>Missing</th>
                <th>Late</th>
                <th>Absences</th>
              </tr>
            </thead>
            <tbody>
              {card.classes.map((k) => (
                <tr key={k.id}>
                  <td>
                    <strong>{k.name}</strong>
                    <div className="muted small">{k.teacherName}</div>
                  </td>
                  <td className="main">
                    <strong className="report-mark">{k.mark}</strong>
                  </td>
                  {cats.map((c) => (
                    <td key={c}>{k.byCategory.find((b) => b.name === c)?.mark ?? '–'}</td>
                  ))}
                  <td>{k.aiSkill}</td>
                  <td>{k.completed}</td>
                  <td>{k.missing}</td>
                  <td>{k.late}</td>
                  <td>
                    {k.absences}
                    {k.lateArrivals ? <span className="muted small"> · {k.lateArrivals} late</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      <p className="muted small report-key">
        {card.scale === 'levels'
          ? 'Level 4: 80–100%, well above the provincial standard. Level 3: 70–79%, the provincial standard. Level 2: 60–69%. Level 1: 50–59%. R: below 50%, more work is needed.'
          : card.scale === 'letter'
            ? 'A: 80–100%. B: 70–79%. C: 60–69%. D: 50–59%. F: below 50%.'
            : 'Marks are percentages.'}{' '}
        The AI-use skill shows how well the student used the AI tutor to learn rather than to get answers.
      </p>
    </div>
  );
}

export function ReportCardPage({ termId, studentId }: { termId: string; studentId: string }) {
  const { data, error } = useLoad<ReportCard>(`/report-cards/${termId}/${studentId}`);
  if (!data) return <Loading page error={error} />;
  return (
    <div className="page report-page">
      <div className="row between no-print">
        <button className="link" onClick={() => history.back()}>
          Back
        </button>
        <button onClick={() => print()}>Print</button>
      </div>
      <Card card={data} />
    </div>
  );
}

/** Every student's report card for one class, ready to print. */
export function ClassReportCardsPage({ classId, termId }: { classId: string; termId: string }) {
  const marks = useLoad<ClassMarks>(`/classes/${classId}/marks?term=${termId}`);
  const [cards, setCards] = useState<ReportCard[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!marks.data) return;
    void Promise.all(marks.data.students.map((s) => api<ReportCard>('GET', `/report-cards/${termId}/${s.id}`))).then(setCards);
  }, [marks.data, termId]);
  return (
    <div className="page report-page">
      <div className="row between no-print">
        <button className="link" onClick={() => go(`class/${classId}/marks`)}>
          Back to marks
        </button>
        <button className="primary" disabled={!cards} onClick={() => print()}>
          Print {cards?.length ?? ''} report cards
        </button>
      </div>
      <Err msg={marks.error} />
      {!cards && !marks.error && <Loading />}
      {(cards ?? []).map((c) => (
        <section key={c.student.id} className={open === c.student.id ? 'one-report open' : 'one-report'}>
          <button className="report-open" aria-expanded={open === c.student.id} onClick={() => setOpen(open === c.student.id ? null : c.student.id)}>
            {c.student.name}
            <ChevronDown size={20} aria-hidden />
          </button>
          <Card card={c} />
        </section>
      ))}
    </div>
  );
}

/** Student or parent list of released report cards. */
export function ReportCardLinks({ studentId, parent }: { studentId: string; parent?: boolean }) {
  const { data } = useLoad<Term[]>(parent ? `/parent/report-cards/${studentId}` : '/me/report-cards');
  if (!data?.length) return null;
  return (
    <div className="card">
      <h3>Report cards</h3>
      <div className="row wrap">
        {data.map((t) => (
          <a key={t.id} className="button" href={`#/report-card/${t.id}/${studentId}`}>
            {t.name}
          </a>
        ))}
      </div>
    </div>
  );
}

const blankRubric = (): Pick<Rubric, 'title' | 'criteria'> => ({
  title: '',
  criteria: [{ id: 'c1', name: '', levels: ['', '', '', ''] }],
});

/** The school's rubrics: build once, reuse on any written question. */
export function RubricsPage() {
  const { data, error, reload } = useLoad<Rubric[]>('/rubrics');
  const [edit, setEdit] = useState<(Pick<Rubric, 'title' | 'criteria'> & { id?: string }) | null>(null);
  const a = useAction();
  return (
    <div className="page">
      <div className="row between">
        <h1>Rubrics</h1>
        {!edit && (
          <button className="primary" onClick={() => setEdit(blankRubric())}>
            New rubric
          </button>
        )}
      </div>
      <p className="muted">Build a rubric once and use it on any written question. You grade by clicking a level for each row, and the points are worked out for you. Everyone at your school can use these.</p>
      <Err msg={error ?? a.error} />
      {edit && (
        <div className="card rubric-edit">
          <Field label="Title">
            <input value={edit.title} placeholder="e.g. Lab report" onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
          </Field>
          <div className="table-wrap">
            <Table className="compact rubric-grid">
              <thead>
                <tr>
                  <th>Criterion</th>
                  <th>Level 1</th>
                  <th>Level 2</th>
                  <th>Level 3</th>
                  <th>Level 4</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {edit.criteria.map((c, i) => (
                  <tr key={i}>
                    <td>
                      <input aria-label="Criterion name" value={c.name} placeholder="e.g. Analysis" onChange={(e) => setEdit({ ...edit, criteria: edit.criteria.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                    </td>
                    {[0, 1, 2, 3].map((l) => (
                      <td key={l}>
                        <textarea aria-label={`Level ${l + 1} description`}
                          rows={3}
                          value={c.levels[l] ?? ''}
                          placeholder={['Limited', 'Some', 'Considerable', 'Thorough'][l]}
                          onChange={(e) =>
                            setEdit({ ...edit, criteria: edit.criteria.map((x, j) => (j === i ? { ...x, levels: x.levels.map((y, k) => (k === l ? e.target.value : y)) } : x)) })
                          }
                        />
                      </td>
                    ))}
                    <td>
                      <button className="link danger" onClick={() => setEdit({ ...edit, criteria: edit.criteria.filter((_, j) => j !== i) })}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          <button className="link" onClick={() => setEdit({ ...edit, criteria: [...edit.criteria, { id: `c${Date.now().toString(36)}`, name: '', levels: ['', '', '', ''] }] })}>
            Add criterion
          </button>
          <div className="row">
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await api(edit.id ? 'PUT' : 'POST', edit.id ? `/rubrics/${edit.id}` : '/rubrics', edit);
                  setEdit(null);
                  reload();
                })
              }
            >
              Save rubric
            </button>
            <button className="link" onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {data?.length === 0 && !edit && <Empty>No rubrics yet.</Empty>}
      {(data ?? []).map((r) => (
        <div key={r.id} className="card">
          <div className="row between">
            <div>
              <h3 className="no-margin">{r.title}</h3>
              <div className="muted small">
                {r.criteria.length} criteria · by {r.ownerName}
              </div>
            </div>
            <div className="row">
              {r.mine && <button onClick={() => setEdit({ id: r.id, title: r.title, criteria: r.criteria })}>Edit</button>}
              <button onClick={() => setEdit({ title: `${r.title} (copy)`, criteria: r.criteria })}>Copy</button>
              {r.mine && (
                <button className="link danger" onClick={() => sure('Delete this rubric?', 'Delete rubric', () => a.run(async () => (await api('DELETE', `/rubrics/${r.id}`), reload())))}>
                  Delete
                </button>
              )}
            </div>
          </div>
          <RubricTable rubric={r} />
        </div>
      ))}
    </div>
  );
}

/** A rubric as a grid; with onPick, clicking a cell picks that level for the row. */
export function RubricTable({
  rubric,
  picks,
  onPick,
  suggested,
}: {
  rubric: Pick<Rubric, 'criteria'>;
  picks?: Record<string, number>;
  onPick?: (criterionId: string, level: number) => void;
  suggested?: Record<string, { level: number; why: string }>;
}) {
  const phone = usePhone();
  // Four levels for each row is a long way to scroll on a phone, so each row is one menu there.
  if (phone && onPick)
    return (
      <div className="rubric-menus">
        {rubric.criteria.map((c) => (
          <div key={c.id}>
            <label className="field">
              <strong>{c.name}</strong>
              <select value={picks?.[c.id] ?? ''} onChange={(e) => onPick(c.id, Number(e.target.value))}>
                <option value="" disabled>
                  Pick a level
                </option>
                {[1, 2, 3, 4].map((l) => (
                  <option key={l} value={l}>
                    Level {l}
                    {c.levels[l - 1] ? `: ${c.levels[l - 1]}` : ''}
                  </option>
                ))}
              </select>
            </label>
            {!!picks?.[c.id] && <p className="muted small">{c.levels[picks[c.id]! - 1]}</p>}
            {suggested?.[c.id] && (
              <p className="muted small">
                Suggested level {suggested[c.id]!.level}: {suggested[c.id]!.why}
              </p>
            )}
          </div>
        ))}
      </div>
    );
  return (
    <div className="table-wrap">
      <Table className={onPick ? 'compact rubric-grid pickable' : 'compact rubric-grid'}>
        <thead>
          <tr>
            <th>Criterion</th>
            <th>Level 1</th>
            <th>Level 2</th>
            <th>Level 3</th>
            <th>Level 4</th>
          </tr>
        </thead>
        <tbody>
          {rubric.criteria.map((c) => (
            <tr key={c.id}>
              <td>
                <strong>{c.name}</strong>
                {suggested?.[c.id] && <div className="muted small">Suggested level {suggested[c.id]!.level}: {suggested[c.id]!.why}</div>}
              </td>
              {[1, 2, 3, 4].map((l) => {
                const on = picks?.[c.id] === l;
                const sug = suggested?.[c.id]?.level === l;
                return (
                  <td
                    key={l}
                    className={`${on ? 'picked' : ''} ${sug && !on ? 'suggested' : ''}`}
                    {...(onPick && {
                      role: 'button',
                      tabIndex: 0,
                      'aria-pressed': on,
                      onClick: () => onPick(c.id, l),
                      onKeyDown: (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick(c.id, l)),
                    })}
                  >
                    {c.levels[l - 1] || <span className="muted">Level {l}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/** Grade one written answer with its rubric, inside the teacher's work view. */
export function RubricGrader({
  submissionId,
  question,
  picks,
  onChange,
}: {
  submissionId: string;
  question: Question;
  picks: Record<string, number>;
  onChange: (p: Record<string, number>) => void;
}) {
  const rubrics = useLoad<Rubric[]>('/rubrics');
  const [sug, setSug] = useState<Record<string, { level: number; why: string }> | null>(null);
  const a = useAction();
  const rb = rubrics.data?.find((r) => r.id === question.rubricId);
  if (!rb) return null;
  const got = rb.criteria.reduce((s, c) => s + (picks[c.id] ?? 0), 0);
  const points = Math.round((got / (4 * rb.criteria.length)) * question.points * 2) / 2;
  const complete = rb.criteria.every((c) => picks[c.id]);
  return (
    <div className="rubric-grader">
      <div className="row between">
        <span className="small">
          <strong>{rb.title}</strong> · click a level in each row
          {complete && (
            <>
              {' '}
              · <strong>{points}</strong> / {question.points} points
            </>
          )}
        </span>
        <div className="row">
          <button
            className="small"
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                const s = await api<Record<string, { level: number; why: string }>>('GET', `/submissions/${submissionId}/rubric-suggestions?question=${question.id}`);
                setSug(s);
              })
            }
          >
            {a.busy ? 'Thinking…' : 'Suggest levels'}
          </button>
          {sug && (
            <button className="small" onClick={() => onChange(Object.fromEntries(Object.entries(sug).map(([k, v]) => [k, v.level])))}>
              Use suggestions
            </button>
          )}
        </div>
      </div>
      <Err msg={a.error} />
      <RubricTable rubric={rb} picks={picks} suggested={sug ?? undefined} onPick={(cid, l) => onChange({ ...picks, [cid]: l })} />
    </div>
  );
}

/** School grade scale and terms, for the admin's settings. */
export function MarksSettings() {
  const { data, error, reload } = useLoad<{ scale: GradeScale; scales: Record<GradeScale, string>; terms: Term[] }>('/school/marks');
  const [scale, setScale] = useState<GradeScale>('percent');
  const [terms, setTerms] = useState<(Term | Omit<Term, 'id'>)[]>([]);
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    if (!data) return;
    setScale(data.scale);
    setTerms(data.terms);
  }, [data]);
  if (!data) return <Loading error={error} />;
  return (
    <div className="card narrow">
      <h3>Marks and terms</h3>
      <Field label="Show marks as" hint="Used on term marks and report cards. Assignment marks stay as percentages.">
        <select value={scale} onChange={(e) => setScale(e.target.value as GradeScale)}>
          {(Object.keys(data.scales) as GradeScale[]).map((s) => (
            <option key={s} value={s}>
              {data.scales[s]}
            </option>
          ))}
        </select>
      </Field>
      <h4>Terms</h4>
      {terms.map((t, i) => (
        <div key={i} className="row term-row">
          <input aria-label="Term name" value={t.name} placeholder="Semester 1" onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input type="date" aria-label={`First day of ${t.name || "term"}`} value={t.startsOn} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, startsOn: e.target.value } : x)))} />
          <input type="date" aria-label={`Last day of ${t.name || "term"}`} value={t.endsOn} onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, endsOn: e.target.value } : x)))} />
          <button className="link danger" onClick={() => setTerms(terms.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button className="link" onClick={() => setTerms([...terms, { name: '', startsOn: '', endsOn: '' }])}>
        Add term
      </button>
      <Err msg={a.error} />
      <div className="row">
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              await api('PUT', '/school/marks', { scale, terms });
              setSaved(true);
              reload();
            })
          }
        >
          Save marks and terms
        </button>
        {saved && <span className="ok small">Saved.</span>}
      </div>
    </div>
  );
}
