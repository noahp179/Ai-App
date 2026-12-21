import { useEffect, useState } from 'react';
import { AI_MODE_HELP, AI_MODE_LABELS, type AiMode, type Assignment, type Question, type QuestionType } from '../../shared';
import { api, go, useLoad } from '../api';
import { Err, Field, useAction } from '../ui';
import { WorkloadStrip } from './Calendar';
import { CopilotCard, SkillTags } from './Learning';
import type { CurriculumView, MarkCategory, Rubric } from '../../shared';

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
  });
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
    });
    setQuestions(x.questions.length ? x.questions : [blank()]);
  }, [existing.data]);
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
  const setKind = (kind: Assignment['kind']) => setF({ ...f, kind, ...(kind === 'test' ? { aiMode: 'off' as AiMode, timeLimitMin: f.timeLimitMin || 30 } : {}) });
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
            <div key={q.id} className="q-edit">
              <div className="row between">
                <strong>Question {i + 1}</strong>
                <div className="row">
                  <select value={q.type} onChange={(e) => setQ(i, { type: e.target.value as QuestionType, answer: '', choices: e.target.value === 'mc' ? ['', ''] : undefined })}>
                    {(Object.keys(TYPE_LABELS) as QuestionType[]).map((t) => (
                      <option key={t} value={t}>
                        {TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                  <input className="small-input" type="number" min={1} value={q.points} onChange={(e) => setQ(i, { points: Number(e.target.value) })} title="Points" /> pts
                  <button className="link danger" onClick={() => setQuestions(questions.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </div>
              </div>
              <textarea rows={2} placeholder="Question" value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
              <SkillTags exps={exps} value={q.skills ?? []} onChange={(skills) => setQ(i, { skills })} />
              {(cats.length > 0 || ((q.type === 'short' || q.type === 'long') && (rubrics.data ?? []).length > 0)) && (
                <div className="row wrap q-tags">
                  {cats.length > 0 && (
                    <label className="inline-field">
                      Category
                      <select value={q.category ?? ''} onChange={(e) => setQ(i, { category: e.target.value || undefined })}>
                        <option value="">None</option>
                        {cats.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {(q.type === 'short' || q.type === 'long') && (rubrics.data ?? []).length > 0 && (
                    <label className="inline-field">
                      Grade with rubric
                      <select value={q.rubricId ?? ''} onChange={(e) => setQ(i, { rubricId: e.target.value || undefined })}>
                        <option value="">No rubric</option>
                        {(rubrics.data ?? []).map((r) => (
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
                      <input type="radio" name={`ans-${q.id}`} checked={!!c && q.answer === c} onChange={() => setQ(i, { answer: c })} title="Correct answer" />
                      <input
                        placeholder={`Choice ${ci + 1}`}
                        value={c}
                        onChange={(e) => {
                          const choices = [...(q.choices ?? [])];
                          const was = choices[ci];
                          choices[ci] = e.target.value;
                          setQ(i, { choices, answer: q.answer === was ? e.target.value : q.answer });
                        }}
                      />
                    </div>
                  ))}
                  <button className="link" onClick={() => setQ(i, { choices: [...(q.choices ?? []), ''] })}>
                    Add choice
                  </button>
                </div>
              )}
              {q.type !== 'mc' && (
                <Field label="Answer" hint={ANSWER_HINT[q.type]}>
                  {q.type === 'long' ? <textarea rows={2} value={q.answer} onChange={(e) => setQ(i, { answer: e.target.value })} /> : <input value={q.answer} onChange={(e) => setQ(i, { answer: e.target.value })} />}
                </Field>
              )}
              {q.type === 'mc' && <div className="muted small">{ANSWER_HINT.mc}</div>}
              <Field label="Explanation (optional)" hint="Shown only after grading, when the student reviews answers with the tutor.">
                <textarea rows={2} value={q.explanation ?? ''} onChange={(e) => setQ(i, { explanation: e.target.value })} />
              </Field>
            </div>
          ))}
          <button onClick={() => setQuestions([...questions, blank()])}>Add question</button>
        </div>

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
