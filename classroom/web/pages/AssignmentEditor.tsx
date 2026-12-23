import { useEffect, useState } from 'react';
import { AI_MODE_HELP, AI_MODE_LABELS, type AiMode, type Assignment, type ClassAiLevel, type Question, type QuestionType, type ResubmitPolicy, type StudentTool } from '../../shared';
import { api, go, useLoad } from '../api';
import { Restored, useKeptForm } from '../keep';
import { Err, Field, Loading, sure, useAction } from '../ui';
import { ReadingVersionsCard, ResubmitFields } from './AiLearning';
import { WorkloadStrip } from './Calendar';
import { instantiate, plainProblem } from '../../variants';
import { CopilotCard, SkillTags } from './Learning';
import type { CurriculumView, ExpectationView, MarkCategory, QuestionBank, Rubric } from '../../shared';

const TYPE_LABELS: Record<QuestionType, string> = { mc: 'Multiple choice', numeric: 'Number', short: 'Short answer', long: 'Written answer' };
const ANSWER_HINT: Record<QuestionType, string> = {
  mc: 'Pick the correct choice.',
  numeric: 'The correct number.',
  short: 'Key ideas, separated by commas. Each one a student mentions earns part of the points.',
  long: 'What a good answer includes. AI suggests a grade from this if your school has AI grading; otherwise you grade it.',
};

const blank = (): Question => ({ id: Math.random().toString(36).slice(2, 8), type: 'short', prompt: '', answer: '', points: 1 });
const toLocal = (iso: string | null) => (iso ? new Date(Date.parse(iso) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

export function AssignmentEditor({ assignmentId, classId, initialCodes }: { assignmentId?: string; classId?: string; initialCodes?: string[] }) {
  const existing = useLoad<Assignment>(assignmentId ? `/assignments/${assignmentId}` : null);
  const [f, setF] = useState({
    title: '',
    kind: 'homework' as Assignment['kind'],
    instructions: '',
    materials: '',
    aiMode: 'hints' as AiMode,
    aiMaxMessages: 30,
    aiBlockedTopics: '',
    aiWeight: 20,
    timeLimitMin: '' as number | '',
    dueAt: '',
    publishAt: '',
    targetGroup: '',
    showThinking: false,
    lockdown: false,
    oralCheck: false,
    resubmit: { on: false, days: 7, tries: 1, count: 'best', cap: 80 } as ResubmitPolicy,
    tools: ['whiteboard', 'graph', 'equation'] as StudentTool[],
  });
  const [draws, setDraws] = useState<{ bankId: string; count: number }[]>([]);
  const banks = useLoad<QuestionBank[]>('/question-banks');
  const [questions, setQuestions] = useState<Question[]>([blank()]);
  const [more, setMore] = useState(false);
  const [ready, setReady] = useState(false);
  const a = useAction();
  useEffect(() => {
    const x = existing.data;
    if (!x) return;
    setF({
      title: x.title,
      kind: x.kind,
      instructions: x.instructions,
      materials: x.materials,
      aiMode: x.aiMode,
      aiMaxMessages: x.aiMaxMessages,
      aiBlockedTopics: x.aiBlockedTopics,
      aiWeight: x.aiWeight,
      timeLimitMin: x.timeLimitMin ?? '',
      dueAt: toLocal(x.dueAt),
      publishAt: toLocal(x.publishAt),
      targetGroup: x.targetGroup === '__individual__' ? '' : x.targetGroup,
      showThinking: x.showThinking,
      lockdown: x.lockdown,
      oralCheck: x.oralCheck,
      resubmit: x.resubmit,
      tools: x.tools,
    });
    setDraws(x.draws.map((d) => ({ bankId: d.bankId, count: d.count })));
    setQuestions(x.questions.length ? x.questions : [blank()]);
    setReady(true);
  }, [existing.data]);
  // New assignments start from the school's recommended AI settings.
  const policy = useLoad<{ policy: { mode: AiMode; maxMessages: number; aiWeight: number; blockedTopics: string[]; tools: StudentTool[]; showThinking: boolean; oralCheck: boolean } }>(assignmentId ? null : '/school/ai-policy');
  // The level comes from the class: its teacher's choice, or the school's recommendation.
  const level = useLoad<ClassAiLevel>(!assignmentId && classId ? `/classes/${classId}/ai-level` : null);
  useEffect(() => {
    const p = policy.data?.policy;
    if (!p || assignmentId || (classId && !level.data && !level.error)) return;
    setF((cur) => ({
      ...cur,
      aiMode: cur.kind === 'test' ? 'off' : (level.data?.level ?? p.mode),
      aiMaxMessages: p.maxMessages,
      aiWeight: p.aiWeight,
      aiBlockedTopics: p.blockedTopics.join(', '),
      tools: p.tools,
      showThinking: p.showThinking,
      oralCheck: p.oralCheck,
    }));
    setReady(true);
  }, [policy.data, assignmentId, classId, level.data, level.error]);
  const cls = classId ?? existing.data?.classId;
  const cur = useLoad<{ curriculum: CurriculumView | null }>(cls ? `/classes/${cls}/curriculum` : null, [cls]);
  const exps = cur.data?.curriculum?.expectations ?? [];
  const klass = useLoad<{ markCategories: MarkCategory[]; students?: { group: string }[] }>(cls ? `/classes/${cls}` : null, [cls]);
  const cats = klass.data?.markCategories ?? [];
  const rubrics = useLoad<Rubric[]>('/rubrics');
  const canSchedule = !assignmentId || existing.data?.status === 'draft';
  const pickDue = (date: string) => setF({ ...f, dueAt: `${date}T${f.dueAt.slice(11, 16) || '23:59'}` });
  const setQ = (i: number, patch: Partial<Question>) => setQuestions(questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const payload = () => ({
    ...f,
    timeLimitMin: f.timeLimitMin === '' ? null : f.timeLimitMin,
    dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null,
    publishAt: canSchedule && f.publishAt ? new Date(f.publishAt).toISOString() : null,
    questions: questions.filter((q) => q.prompt.trim()),
    draws,
  });
  const mine = useKeptForm(assignmentId ? `assignment:${assignmentId}` : `new-assignment:${cls}`, ready || policy.error ? { f, draws, questions } : null, (v) => (setF(v.f), setDraws(v.draws), setQuestions(v.questions)));
  const save = (how: 'draft' | 'post' | 'template' | 'schedule') =>
    a.run(async () => {
      let id = assignmentId;
      if (id) {
        await api('PUT', `/assignments/${id}`, payload());
        if (how === 'post' && existing.data?.status === 'draft') await api('POST', `/assignments/${id}/publish`);
      } else {
        ({ id } = await api<{ id: string }>('POST', `/classes/${cls}/assignments`, { ...payload(), publish: how === 'post', template: how === 'template' }));
      }
      mine.done();
      go(how === 'template' ? `class/${cls}/auto` : how === 'schedule' ? `class/${cls}/assignments` : `assignment/${id}`);
    });
  /** Posting reaches every student, so point out anything that looks forgotten first. */
  const post = (how: 'post' | 'schedule') => {
    const asked = questions.filter((q) => q.prompt.trim());
    const lost = questions.filter((q) => !q.prompt.trim() && (q.answer.trim() || q.choices?.some((c) => c.trim())));
    const noAnswer = asked.filter((q) => q.type === 'short' && !q.answer.trim()).map((q) => questions.indexOf(q) + 1);
    const odd = [
      !asked.length && !draws.length ? 'It has no questions.' : '',
      lost.length ? `Question ${questions.indexOf(lost[0]!) + 1} has no question text, so it will be left out.` : '',
      noAnswer.length ? `Question ${noAnswer.join(', ')} has no answer, so you will have to grade it yourself.` : '',
      f.dueAt ? (Date.parse(f.dueAt) < Date.now() ? 'The due date has already passed.' : '') : 'It has no due date, so each student can see the answers as soon as their own work is graded.',
    ].filter(Boolean);
    if (odd.length) sure(`${odd.join(' ')} Post it anyway?`, 'Post anyway', () => save(how));
    else void save(how);
  };
  const setKind = (kind: Assignment['kind']) => setF({ ...f, kind, ...(kind === 'test' ? { aiMode: 'off' as AiMode, timeLimitMin: f.timeLimitMin || 30, lockdown: true } : {}) });
  const timeLimit = (
    <label>
      Time limit (minutes)
      <input type="number" min={1} max={600} placeholder="No limit" value={f.timeLimitMin} onChange={(e) => setF({ ...f, timeLimitMin: e.target.value === '' ? '' : Number(e.target.value) })} />
    </label>
  );
  const turnedOn = [
    f.publishAt && canSchedule ? 'posts later' : '',
    f.kind !== 'test' && f.timeLimitMin ? `${f.timeLimitMin} minute limit` : '',
    f.targetGroup ? `only for ${f.targetGroup}` : '',
    f.showThinking ? 'show your thinking' : '',
    f.lockdown ? 'full screen' : '',
    f.oralCheck ? 'oral check' : '',
    f.resubmit.on ? 'resubmitting' : '',
  ].filter(Boolean);
  if ((assignmentId && !existing.data) || klass.error) return <Loading page error={existing.error ?? klass.error} />;
  return (
    <div className="page">
      <h1>{assignmentId ? 'Edit assignment' : 'New assignment'}</h1>
      {!assignmentId && cls && <CopilotCard classId={cls} initial={initialCodes ?? []} />}
      <Restored on={mine.restored} undo={mine.undo} />
      <div className="editor">
        <div className="card">
          <h3>The basics</h3>
          <Field label="Title">
            <input value={f.title} placeholder="For example, Photosynthesis homework" onChange={(e) => setF({ ...f, title: e.target.value })} />
          </Field>
          <div className="form-grid">
            <label>
              Type
              <select value={f.kind} onChange={(e) => setKind(e.target.value as Assignment['kind'])}>
                <option value="homework">Homework</option>
                <option value="practice">Practice</option>
                <option value="test">Test</option>
              </select>
            </label>
            <label>
              Due
              <input type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} />
            </label>
            {f.kind === 'test' && timeLimit}
          </div>
          {cls && <WorkloadStrip classId={cls} kind={f.kind} exclude={assignmentId} value={f.dueAt} onPick={pickDue} />}
          <Field label="Instructions (optional)">
            <textarea rows={2} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />
          </Field>
        </div>

        <div className="card">
          <h3>Questions</h3>
          {questions.map((q, i) => (
            <QuestionEditor key={q.id} q={q} n={i + 1} exps={exps} cats={cats} rubrics={rubrics.data ?? []} set={(patch) => setQ(i, patch)} onRemove={() => (q.prompt.trim() ? sure(`Remove question ${i + 1}?`, 'Remove', () => setQuestions(questions.filter((_, j) => j !== i))) : setQuestions(questions.filter((_, j) => j !== i)))} />
          ))}
          <button onClick={() => setQuestions([...questions, blank()])}>Add question</button>
          <details className="fold" open={draws.length > 0 || undefined}>
            <summary>Add random questions from a question bank</summary>
            <p className="muted small">
              Each student also gets questions picked at random from a bank, so neighbours have different ones. <a href="#/banks">Manage question banks</a>
            </p>
            {draws.map((d, i) => {
              const b = (banks.data ?? []).find((x) => x.id === d.bankId);
              return (
                <div key={i} className="row draw-row">
                  <input type="number" aria-label="How many questions" min={1} max={b?.questions.length ?? 50} value={d.count} onChange={(e) => setDraws(draws.map((x, j) => (j === i ? { ...x, count: Number(e.target.value) } : x)))} />
                  <span className="small">
                    questions from <strong>{b?.title ?? 'a deleted bank'}</strong>
                    {b ? <span className="muted"> ({b.questions.length} in the bank)</span> : null}
                  </span>
                  <button className="link small danger" onClick={() => setDraws(draws.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
              );
            })}
            {(banks.data ?? []).filter((b) => !draws.some((d) => d.bankId === b.id)).length > 0 && (
              <select aria-label="Question bank to add" value="" onChange={(e) => e.target.value && setDraws([...draws, { bankId: e.target.value, count: Math.min(5, (banks.data ?? []).find((b) => b.id === e.target.value)?.questions.length ?? 5) }])}>
                <option value="">+ Add questions from a bank</option>
                {(banks.data ?? [])
                  .filter((b) => !draws.some((d) => d.bankId === b.id))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.questions.length} questions{b.mine ? '' : `, by ${b.ownerName}`})
                    </option>
                  ))}
              </select>
            )}
          </details>
          {assignmentId && (draws.length > 0 || questions.some((q) => q.vars)) && <PreviewCopy assignmentId={assignmentId} />}
        </div>

        <div className="card">
          <h3>How much can the AI tutor help?</h3>
          <div className="modes">
            {(Object.keys(AI_MODE_LABELS) as AiMode[]).map((m) => (
              <label key={m} className={f.aiMode === m ? 'mode active' : 'mode'}>
                <input type="radio" name="mode" checked={f.aiMode === m} onChange={() => setF({ ...f, aiMode: m })} />
                <strong>{AI_MODE_LABELS[m]}</strong>
                <span className="muted small">{AI_MODE_HELP[m]}</span>
              </label>
            ))}
          </div>
          <Field label="Class notes for this assignment (optional)" hint="Students can read these, and the AI tutor answers only from them.">
            <textarea rows={4} value={f.materials} onChange={(e) => setF({ ...f, materials: e.target.value })} />
          </Field>
        </div>

        <details className="card more" open={more || undefined} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary>
            More options <span className="muted">{turnedOn.length ? `On: ${turnedOn.join(', ')}` : 'Schedule, groups, full screen, resubmitting and more'}</span>
          </summary>
          <div className="form-grid">
            {canSchedule && (
              <label>
                Post later, on
                <input type="datetime-local" value={f.publishAt} onChange={(e) => setF({ ...f, publishAt: e.target.value })} />
              </label>
            )}
            {f.kind !== 'test' && timeLimit}
            <label>
              Only for this group
              <input placeholder="Whole class" list="class-groups" value={f.targetGroup} onChange={(e) => setF({ ...f, targetGroup: e.target.value })} />
              <datalist id="class-groups">
                {[...new Set((klass.data?.students ?? []).map((x) => x.group).filter(Boolean))].map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
            {f.aiMode !== 'off' && (
              <>
                <label>
                  Tutor messages per student
                  <input type="number" min={1} max={500} value={f.aiMaxMessages} onChange={(e) => setF({ ...f, aiMaxMessages: Number(e.target.value) })} />
                </label>
                <label>
                  Good AI use counts for (% of grade)
                  <input type="number" min={0} max={100} value={f.aiWeight} onChange={(e) => setF({ ...f, aiWeight: Number(e.target.value) })} />
                </label>
                <label>
                  Topics the tutor won’t discuss
                  <input placeholder="Separate with commas" value={f.aiBlockedTopics} onChange={(e) => setF({ ...f, aiBlockedTopics: e.target.value })} />
                </label>
              </>
            )}
          </div>
          <label className="check thinking-toggle">
            <input type="checkbox" checked={f.showThinking} onChange={(e) => setF({ ...f, showThinking: e.target.checked })} />
            <span>
              <strong>Show your thinking.</strong> <span className="muted">Students explain how they got each answer. The working is worth a quarter of each question's points, and the answer must appear in it.</span>
            </span>
          </label>
          <label className="check thinking-toggle">
            <input type="checkbox" checked={f.lockdown} onChange={(e) => setF({ ...f, lockdown: e.target.checked })} />
            <span>
              <strong>Full-screen mode.</strong> <span className="muted">The work opens full screen. If a student switches tabs, leaves the window or exits full screen, you see when and for how long.</span>
            </span>
          </label>
          <label className="check thinking-toggle">
            <input type="checkbox" checked={f.oralCheck} onChange={(e) => setF({ ...f, oralCheck: e.target.checked })} />
            <span>
              <strong>Oral check after turning in.</strong> <span className="muted">The tutor asks each student to explain a few of their answers, out loud or typed, without saying if they're right. You get a note on how well they understood.</span>
            </span>
          </label>
          <ResubmitFields value={f.resubmit} hasDue={!!f.dueAt} onChange={(resubmit) => setF({ ...f, resubmit })} />
          <div className="tool-toggles">
            <span className="field-label">Student tools</span>
            {(['whiteboard', 'graph', 'equation'] as StudentTool[]).map((t) => (
              <label key={t} className="check">
                <input type="checkbox" checked={f.tools.includes(t)} onChange={(e) => setF({ ...f, tools: e.target.checked ? [...f.tools, t] : f.tools.filter((x) => x !== t) })} />{' '}
                {t === 'whiteboard' ? 'Whiteboard' : t === 'graph' ? 'Graphing calculator' : 'Equation editor'}
              </label>
            ))}
          </div>
          {!assignmentId && (
            <div className="row wrap mt">
              <button disabled={a.busy || !f.title.trim()} onClick={() => save('template')}>
                Save as a template
              </button>
              <span className="muted small">Doesn’t post it. Use templates to post work by itself every week, under Assignments, then Auto-assign.</span>
            </div>
          )}
        </details>

        {assignmentId && <ReadingVersionsCard assignmentId={assignmentId} />}

        <Err msg={a.error ?? existing.error} />
        <div className="row sticky-actions">
          {canSchedule && f.publishAt ? (
            <button className="primary" disabled={a.busy || !f.title.trim()} onClick={() => post('schedule')}>
              Schedule for {new Date(f.publishAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </button>
          ) : (
            canSchedule && (
              <button className="primary" disabled={a.busy || !f.title.trim()} onClick={() => post('post')}>
                Post to class
              </button>
            )
          )}
          <button disabled={a.busy || !f.title.trim()} onClick={() => save('draft')}>
            {assignmentId ? 'Save' : 'Save draft'}
          </button>
          <button className="link" onClick={() => (mine.done(), history.back())}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** One question's editor: type, points, prompt, tags, answer, different numbers per student and explanation. */
export function QuestionEditor({
  q,
  n,
  exps,
  cats,
  rubrics,
  set,
  onRemove,
}: {
  q: Question;
  n: number;
  exps: ExpectationView[];
  cats: MarkCategory[];
  rubrics: Rubric[];
  set: (patch: Partial<Question>) => void;
  onRemove: () => void;
}) {
  const on = [
    q.skills?.length ? q.skills.join(', ') : '',
    q.category ? cats.find((c) => c.id === q.category)?.name : '',
    q.rubricId ? 'rubric' : '',
    q.vars ? 'different numbers' : '',
    q.explanation?.trim() ? 'explanation' : '',
  ].filter(Boolean);
  return (
    <div className="q-edit">
      <div className="row between">
        <strong>Question {n}</strong>
        <div className="row">
          <select aria-label={`Type of question ${n}`} value={q.type} onChange={(e) => set({ type: e.target.value as QuestionType, answer: '', choices: e.target.value === 'mc' ? ['', ''] : undefined })}>
            {(Object.keys(TYPE_LABELS) as QuestionType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <label className="points">
            <input className="small-input" type="number" min={1} max={100} value={q.points} onChange={(e) => set({ points: Number(e.target.value) })} /> {q.points === 1 ? 'point' : 'points'}
          </label>
          <button className="link danger" onClick={onRemove}>
            Remove
          </button>
        </div>
      </div>
      <textarea rows={2} placeholder="Type the question" aria-label={`Question ${n}`} value={q.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      {q.type === 'mc' && (
        <div className="choices">
          {(q.choices ?? []).map((c, ci) => (
            <div key={ci} className="row">
              <label className="hit">
                <input type="radio" name={`ans-${q.id}`} checked={!!c && q.answer === c} onChange={() => set({ answer: c })} aria-label={`Choice ${ci + 1} is correct`} title="Correct answer" />
              </label>
              <input aria-label={`Choice ${ci + 1}`}
                placeholder={`Choice ${ci + 1}`}
                value={c}
                onChange={(e) => {
                  const choices = [...(q.choices ?? [])];
                  const was = choices[ci];
                  choices[ci] = e.target.value;
                  set({ choices, answer: q.answer === was ? e.target.value : q.answer });
                }}
              />
              {(q.choices ?? []).length > 2 && (
                <button className="link small" aria-label={`Remove choice ${ci + 1}`} onClick={() => set({ choices: (q.choices ?? []).filter((_, j) => j !== ci), answer: q.answer === c ? '' : q.answer })}>
                  Remove
                </button>
              )}
            </div>
          ))}
          <button className="link" onClick={() => set({ choices: [...(q.choices ?? []), ''] })}>
            Add choice
          </button>
        </div>
      )}
      {q.type !== 'mc' && (
        <Field label="Correct answer" hint={ANSWER_HINT[q.type]}>
          {q.type === 'long' ? <textarea rows={2} value={q.answer} onChange={(e) => set({ answer: e.target.value })} /> : <input value={q.answer} onChange={(e) => set({ answer: e.target.value })} />}
        </Field>
      )}
      {q.type === 'mc' && <div className="muted small">Mark the circle beside the right answer.</div>}
      <details className="fold">
        <summary>
          More for this question{on.length > 0 && <span className="muted"> · {on.join(', ')}</span>}
        </summary>
      <SkillTags exps={exps} value={q.skills ?? []} onChange={(skills) => set({ skills })} />
      {(cats.length > 0 || ((q.type === 'short' || q.type === 'long') && rubrics.length > 0)) && (
        <div className="row wrap q-tags">
          {cats.length > 0 && (
            <label className="inline-field">
              Category
              <select value={q.category ?? ''} onChange={(e) => set({ category: e.target.value || undefined })}>
                <option value="">None</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(q.type === 'short' || q.type === 'long') && rubrics.length > 0 && (
            <label className="inline-field">
              Grade with rubric
              <select value={q.rubricId ?? ''} onChange={(e) => set({ rubricId: e.target.value || undefined })}>
                <option value="">No rubric</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {q.type !== 'long' && <VarsEditor q={q} set={set} />}
      <Field label="Explanation (optional)" hint="Shown only after grading, when the student reviews answers with the tutor.">
        <textarea rows={2} value={q.explanation ?? ''} onChange={(e) => set({ explanation: e.target.value })} />
      </Field>
      </details>
    </div>
  );
}

/** One worked example, so the teacher can check the formula before saving. */
function Example({ q }: { q: Question }) {
  let ex: Question | null = null;
  let problem = '';
  try {
    ex = instantiate(q, () => 0.37);
    if (q.type === 'numeric' && !Number.isFinite(Number(ex.answer))) problem = 'The answer formula does not give a number.';
  } catch (e) {
    problem = q.answer.trim() ? `This formula doesn’t work: ${plainProblem(e as Error)}.` : 'Type the answer as a formula, such as {a} + {b}.';
  }
  return problem ? <div className="error small">{problem}</div> : ex ? <div className="muted small">Example: “{ex.prompt}” Answer: {ex.answer || '…'}</div> : null;
}

/** Different numbers for each student: name ranges, write {name} in the question and a formula as the answer. */
function VarsEditor({ q, set }: { q: Question; set: (patch: Partial<Question>) => void }) {
  const vars = q.vars;
  const rows = Object.entries(vars ?? {});
  const update = (next: [string, { min: number; max: number; step?: number }][]) => set({ vars: next.length ? Object.fromEntries(next) : undefined });
  if (!vars)
    return (
      <button className="link small vars-toggle" onClick={() => set({ vars: { a: { min: 2, max: 9 } } })}>
        Give each student different numbers
      </button>
    );
  return (
    <div className="vars">
      <div className="row between">
        <strong className="small">Different numbers for each student</strong>
        <button className="link small danger" onClick={() => set({ vars: undefined })}>
          Turn off
        </button>
      </div>
      <p className="muted small">
        Write a name in braces in the question, like {'{a}'}. Each student gets their own number from the range.{' '}
        {q.type === 'numeric' ? 'The answer can be a formula, like {a}*{b} or ({a}+{b})/2.' : 'You can use the names in the choices and answer too.'}
      </p>
      {rows.map(([name, r], i) => (
        <div key={i} className="row var-row">
          <input aria-label="Name" value={name} onChange={(e) => update(rows.map((x, j) => (j === i ? [e.target.value.replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'a', x[1]] : x)))} />
          <span className="small muted">from</span>
          <input type="number" aria-label="Lowest" value={r.min} onChange={(e) => update(rows.map((x, j) => (j === i ? [x[0], { ...x[1], min: Number(e.target.value) }] : x)))} />
          <span className="small muted">to</span>
          <input type="number" aria-label="Highest" value={r.max} onChange={(e) => update(rows.map((x, j) => (j === i ? [x[0], { ...x[1], max: Number(e.target.value) }] : x)))} />
          <span className="small muted">in steps of</span>
          <input type="number" aria-label="Step" value={r.step ?? 1} onChange={(e) => update(rows.map((x, j) => (j === i ? [x[0], { ...x[1], step: Number(e.target.value) || 1 }] : x)))} />
          <button className="link small danger" onClick={() => update(rows.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button className="link small" onClick={() => update([...rows, [String.fromCharCode(97 + rows.length), { min: 1, max: 10 }]])}>
        Add a number
      </button>
      {q.prompt && <Example q={q} />}
    </div>
  );
}

/** Shows one student's copy, with numbers filled in and bank questions drawn, from the saved version. */
function PreviewCopy({ assignmentId }: { assignmentId: string }) {
  const [seed, setSeed] = useState<number | null>(null);
  const { data } = useLoad<Question[]>(seed === null ? null : `/assignments/${assignmentId}/preview-copy?seed=${seed}`);
  return (
    <div className="preview-copy">
      <button className="small" onClick={() => setSeed(Math.floor(Math.random() * 1e6))}>
        {seed === null ? "Preview a student's copy" : 'Another student'}
      </button>
      {data && (
        <ol className="small">
          {data.map((q, i) => (
            <li key={i}>
              {q.prompt} <span className="muted">→ {q.answer}</span>
              {q.fromBank && <span className="muted"> · from {q.fromBank}</span>}
            </li>
          ))}
        </ol>
      )}
      <span className="muted small">Uses the last saved version.</span>
    </div>
  );
}
