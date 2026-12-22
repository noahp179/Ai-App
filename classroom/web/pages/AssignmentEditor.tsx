import { useEffect, useState } from 'react';
import { AI_MODE_HELP, AI_MODE_LABELS, type AiMode, type Assignment, type Question, type QuestionType, type ResubmitPolicy, type StudentTool } from '../../shared';
import { api, go, useLoad } from '../api';
import { Err, Field, useAction } from '../ui';
import { ReadingVersionsCard, ResubmitFields } from './AiLearning';
import { WorkloadStrip } from './Calendar';
import { instantiate } from '../../variants';
import { CopilotCard, SkillTags } from './Learning';
import type { CurriculumView, ExpectationView, MarkCategory, QuestionBank, Rubric } from '../../shared';

const TYPE_LABELS: Record<QuestionType, string> = { mc: 'Multiple choice', numeric: 'Number', short: 'Short answer', long: 'Written answer' };
const ANSWER_HINT: Record<QuestionType, string> = {
  mc: 'Pick the correct choice.',
  numeric: 'The correct number.',
  short: 'Key ideas separated by commas. Each one found earns part of the points.',
  long: 'A model answer or rubric. With an AI key set, the AI grades against it; otherwise you grade it.',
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
  }, [existing.data]);
  // New assignments start from the school's AI policy.
  const policy = useLoad<{ policy: { mode: AiMode; maxMessages: number; aiWeight: number; blockedTopics: string[]; tools: StudentTool[]; showThinking: boolean; oralCheck: boolean } }>(assignmentId ? null : '/school/ai-policy');
  useEffect(() => {
    const p = policy.data?.policy;
    if (!p || assignmentId) return;
    setF((cur) => ({
      ...cur,
      aiMode: cur.kind === 'test' ? 'off' : p.mode,
      aiMaxMessages: p.maxMessages,
      aiWeight: p.aiWeight,
      aiBlockedTopics: p.blockedTopics.join(', '),
      tools: p.tools,
      showThinking: p.showThinking,
      oralCheck: p.oralCheck,
    }));
  }, [policy.data, assignmentId]);
  const cls = classId ?? existing.data?.classId;
  const cur = useLoad<{ curriculum: CurriculumView | null }>(cls ? `/classes/${cls}/curriculum` : null, [cls]);
  const exps = cur.data?.curriculum?.expectations ?? [];
  const klass = useLoad<{ markCategories: MarkCategory[] }>(cls ? `/classes/${cls}` : null, [cls]);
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
  const save = (how: 'draft' | 'post' | 'template' | 'schedule') =>
    a.run(async () => {
      let id = assignmentId;
      if (id) {
        await api('PUT', `/assignments/${id}`, payload());
        if (how === 'post' && existing.data?.status === 'draft') await api('POST', `/assignments/${id}/publish`);
      } else {
        ({ id } = await api<{ id: string }>('POST', `/classes/${cls}/assignments`, { ...payload(), publish: how === 'post', template: how === 'template' }));
      }
      go(how === 'template' ? `class/${cls}/auto` : how === 'schedule' ? `class/${cls}/assignments` : `assignment/${id}`);
    });
  const setKind = (kind: Assignment['kind']) => setF({ ...f, kind, ...(kind === 'test' ? { aiMode: 'off' as AiMode, timeLimitMin: f.timeLimitMin || 30, lockdown: true } : {}) });
  return (
    <div className="page">
      <h1>{assignmentId ? 'Edit assignment' : 'New assignment'}</h1>
      {!assignmentId && cls && <CopilotCard classId={cls} initial={initialCodes ?? []} />}
      <div className="editor">
        <div className="card">
          <Field label="Title">
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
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
            <label>
              Time limit (minutes)
              <input type="number" min={1} value={f.timeLimitMin} onChange={(e) => setF({ ...f, timeLimitMin: e.target.value === '' ? '' : Number(e.target.value) })} />
            </label>
            <label>
              Only for group
              <input placeholder="Whole class" value={f.targetGroup} onChange={(e) => setF({ ...f, targetGroup: e.target.value })} />
            </label>
            {canSchedule && (
              <label>
                Post automatically on
                <input type="datetime-local" value={f.publishAt} onChange={(e) => setF({ ...f, publishAt: e.target.value })} />
              </label>
            )}
          </div>
          {cls && <WorkloadStrip classId={cls} kind={f.kind} exclude={assignmentId} value={f.dueAt} onPick={pickDue} />}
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
          <Field label="Instructions">
            <textarea rows={3} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />
          </Field>
          <Field label="Class notes and materials" hint="Students can read these, and the AI tutor uses only these as its source.">
            <textarea rows={6} value={f.materials} onChange={(e) => setF({ ...f, materials: e.target.value })} />
          </Field>
        </div>

        <div className="card">
          <h3>AI tutor rules</h3>
          <label className="check thinking-toggle">
            <input type="checkbox" checked={f.showThinking} onChange={(e) => setF({ ...f, showThinking: e.target.checked })} />
            <span>
              <strong>Show your thinking.</strong> <span className="muted">Students explain how they got each answer. The working is worth a quarter of each question's points, and the answer must appear in it.</span>
            </span>
          </label>
          <div className="modes">
            {(Object.keys(AI_MODE_LABELS) as AiMode[]).map((m) => (
              <label key={m} className={f.aiMode === m ? 'mode active' : 'mode'}>
                <input type="radio" name="mode" checked={f.aiMode === m} onChange={() => setF({ ...f, aiMode: m })} />
                <strong>{AI_MODE_LABELS[m]}</strong>
                <span className="muted small">{AI_MODE_HELP[m]}</span>
              </label>
            ))}
          </div>
          {f.aiMode !== 'off' && (
            <div className="form-grid">
              <label>
                Messages per student
                <input type="number" min={1} max={500} value={f.aiMaxMessages} onChange={(e) => setF({ ...f, aiMaxMessages: Number(e.target.value) })} />
              </label>
              <label>
                AI use counts for (% of grade)
                <input type="number" min={0} max={100} value={f.aiWeight} onChange={(e) => setF({ ...f, aiWeight: Number(e.target.value) })} />
              </label>
              <label className="span2">
                Blocked topics (comma separated)
                <input placeholder="e.g. video games, other classes' homework" value={f.aiBlockedTopics} onChange={(e) => setF({ ...f, aiBlockedTopics: e.target.value })} />
              </label>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Questions</h3>
          {questions.map((q, i) => (
            <QuestionEditor key={q.id} q={q} n={i + 1} exps={exps} cats={cats} rubrics={rubrics.data ?? []} set={(patch) => setQ(i, patch)} onRemove={() => setQuestions(questions.filter((_, j) => j !== i))} />
          ))}
          <button onClick={() => setQuestions([...questions, blank()])}>Add question</button>
          <div className="draws">
            <h4>Random questions from a bank</h4>
            <p className="muted small">
              Each student also gets questions picked at random from a question bank, so neighbours have different tests. <a href="#/banks">Manage question banks</a>
            </p>
            {draws.map((d, i) => {
              const b = (banks.data ?? []).find((x) => x.id === d.bankId);
              return (
                <div key={i} className="row draw-row">
                  <input type="number" min={1} max={b?.questions.length ?? 50} value={d.count} onChange={(e) => setDraws(draws.map((x, j) => (j === i ? { ...x, count: Number(e.target.value) } : x)))} />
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
              <select value="" onChange={(e) => e.target.value && setDraws([...draws, { bankId: e.target.value, count: Math.min(5, (banks.data ?? []).find((b) => b.id === e.target.value)?.questions.length ?? 5) }])}>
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
            {assignmentId && (draws.length > 0 || questions.some((q) => q.vars)) && <PreviewCopy assignmentId={assignmentId} />}
          </div>
        </div>

        {assignmentId && <ReadingVersionsCard assignmentId={assignmentId} />}

        <Err msg={a.error ?? existing.error} />
        <div className="row sticky-actions">
          {canSchedule && f.publishAt ? (
            <button className="primary" disabled={a.busy || !f.title.trim()} onClick={() => save('schedule')}>
              Schedule for {new Date(f.publishAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            </button>
          ) : (
            canSchedule && (
              <button className="primary" disabled={a.busy || !f.title.trim()} onClick={() => save('post')}>
                Post to class
              </button>
            )
          )}
          <button disabled={a.busy || !f.title.trim()} onClick={() => save('draft')}>
            {assignmentId ? 'Save' : 'Save draft'}
          </button>
          {!assignmentId && (
            <button disabled={a.busy || !f.title.trim()} onClick={() => save('template')}>
              Save as template for auto-assign
            </button>
          )}
          <button className="link" onClick={() => history.back()}>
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
  return (
<div className="q-edit">
      <div className="row between">
        <strong>Question {n}</strong>
        <div className="row">
          <select value={q.type} onChange={(e) => set({ type: e.target.value as QuestionType, answer: '', choices: e.target.value === 'mc' ? ['', ''] : undefined })}>
            {(Object.keys(TYPE_LABELS) as QuestionType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <input className="small-input" type="number" min={1} value={q.points} onChange={(e) => set({ points: Number(e.target.value) })} title="Points" /> pts
          <button className="link danger" onClick={onRemove}>
            Remove
          </button>
        </div>
      </div>
      <textarea rows={2} placeholder="Question" value={q.prompt} onChange={(e) => set({ prompt: e.target.value })} />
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
      {q.type === 'mc' && (
        <div className="choices">
          {(q.choices ?? []).map((c, ci) => (
            <div key={ci} className="row">
              <input type="radio" name={`ans-${q.id}`} checked={!!c && q.answer === c} onChange={() => set({ answer: c })} title="Correct answer" />
              <input
                placeholder={`Choice ${ci + 1}`}
                value={c}
                onChange={(e) => {
                  const choices = [...(q.choices ?? [])];
                  const was = choices[ci];
                  choices[ci] = e.target.value;
                  set({ choices, answer: q.answer === was ? e.target.value : q.answer });
                }}
              />
            </div>
          ))}
          <button className="link" onClick={() => set({ choices: [...(q.choices ?? []), ''] })}>
            Add choice
          </button>
        </div>
      )}
      {q.type !== 'mc' && (
        <Field label="Answer" hint={ANSWER_HINT[q.type]}>
          {q.type === 'long' ? <textarea rows={2} value={q.answer} onChange={(e) => set({ answer: e.target.value })} /> : <input value={q.answer} onChange={(e) => set({ answer: e.target.value })} />}
        </Field>
      )}
      {q.type === 'mc' && <div className="muted small">{ANSWER_HINT.mc}</div>}
      {q.type !== 'long' && <VarsEditor q={q} set={set} />}
      <Field label="Explanation (optional)" hint="Shown only after grading, when the student reviews answers with the tutor.">
        <textarea rows={2} value={q.explanation ?? ''} onChange={(e) => set({ explanation: e.target.value })} />
      </Field>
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
    problem = `The answer formula has a problem: ${(e as Error).message}`;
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
