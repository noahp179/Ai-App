import { useEffect, useState } from 'react';
import type { Assignment, ClassSummary, Question, QuestionBank, Rubric } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Loading, useAction, sure } from '../ui';
import { QuestionEditor } from './AssignmentEditor';

const blank = (): Question => ({ id: Math.random().toString(36).slice(2, 8), type: 'numeric', prompt: '', answer: '', points: 1 });

/** The school's question banks: shared for drawing random questions into tests, edited by their owner. */
export function BanksPage({ bankId }: { bankId?: string }) {
  const banks = useLoad<QuestionBank[]>('/question-banks');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [from, setFrom] = useState('');
  const classes = useLoad<ClassSummary[]>('/classes');
  const a = useAction();
  if (bankId) return <BankEditor id={bankId} onChange={banks.reload} />;
  return (
    <div className="page">
      <h1>Question banks</h1>
      <p className="muted">Put questions in a bank once, then have each test draw a few at random, so every student gets a different set. Banks are shared with every teacher at your school.</p>
      <Err msg={banks.error ?? a.error} />
      <div className="grid cards">
        {(banks.data ?? []).map((b) => (
          <a key={b.id} className="card class-card" href={`#/banks/${b.id}`}>
            <div className="row between">
              <div className="class-name">{b.title}</div>
              {b.mine ? <Badge tone="info">Yours</Badge> : <span className="muted small">by {b.ownerName}</span>}
            </div>
            <div className="muted small">
              {b.subject || 'Any subject'} · {b.questions.length} question{b.questions.length === 1 ? '' : 's'}
              {b.questions.some((q) => q.vars) ? ' · different numbers per student' : ''}
            </div>
          </a>
        ))}
        {banks.data?.length === 0 && <Empty>No question banks yet.</Empty>}
      </div>
      <div className="card narrow">
        <h3>New question bank</h3>
        <div className="row wrap">
          <input aria-label="Title" placeholder="Title, e.g. Linear equations" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input aria-label="Subject" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <Field label="Start with the questions from an assignment (optional)">
          <ImportPicker classes={classes.data ?? []} value={from} onChange={setFrom} />
        </Field>
        <div className="row">
          <button
            className="primary"
            disabled={!title.trim() || a.busy}
            onClick={() =>
              a.run(async () => {
                const { id } = await api<{ id: string }>('POST', '/question-banks', { title, subject, ...(from ? { fromAssignment: from } : {}) });
                go(`banks/${id}`);
              })
            }
          >
            Create bank
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportPicker({ classes, value, onChange }: { classes: ClassSummary[]; value: string; onChange: (v: string) => void }) {
  const [cls, setCls] = useState('');
  const list = useLoad<Assignment[]>(cls ? `/classes/${cls}/assignments` : null, [cls]);
  return (
    <div className="row">
      <select aria-label="Class" value={cls} onChange={(e) => (setCls(e.target.value), onChange(''))}>
        <option value="">Pick a class</option>
        {classes.map((k) => (
          <option key={k.id} value={k.id}>
            {k.name}
          </option>
        ))}
      </select>
      {cls && (
        <select aria-label="Assignment" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Pick an assignment</option>
          {(list.data ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.title} ({x.questions.length} questions)
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function BankEditor({ id, onChange }: { id: string; onChange: () => void }) {
  const banks = useLoad<QuestionBank[]>('/question-banks');
  const rubrics = useLoad<Rubric[]>('/rubrics');
  const bank = banks.data?.find((b) => b.id === id) ?? null;
  const [qs, setQs] = useState<Question[]>([]);
  const [meta, setMeta] = useState({ title: '', subject: '' });
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    if (!bank) return;
    setQs(bank.questions.length ? bank.questions : [blank()]);
    setMeta({ title: bank.title, subject: bank.subject });
  }, [bank]);
  if (!banks.data) return <Loading page error={banks.error} />;
  if (!bank) return <div className="page"><Empty>Question bank not found.</Empty></div>;
  return (
    <div className="page">
      <div className="muted small">
        <a href="#/banks">Question banks</a>
      </div>
      <h1>{bank.title}</h1>
      <div className="muted">
        {bank.questions.length} questions · {bank.mine ? 'yours' : `by ${bank.ownerName}. You can draw from it; only ${bank.ownerName} can change it.`}
      </div>
      {bank.mine ? (
        <>
          <div className="card">
            <div className="row wrap">
              <Field label="Title">
                <input value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
              </Field>
              <Field label="Subject">
                <input value={meta.subject} onChange={(e) => setMeta({ ...meta, subject: e.target.value })} />
              </Field>
            </div>
          </div>
          <div className="card">
            <h3>Questions</h3>
            {qs.map((q, i) => (
              <QuestionEditor
                key={q.id}
                q={q}
                n={i + 1}
                exps={[]}
                cats={[]}
                rubrics={rubrics.data ?? []}
                set={(patch) => (setQs(qs.map((x, j) => (j === i ? { ...x, ...patch } : x))), setSaved(false))}
                onRemove={() => setQs(qs.filter((_, j) => j !== i))}
              />
            ))}
            <button onClick={() => setQs([...qs, blank()])}>Add question</button>
          </div>
          <Err msg={a.error} />
          <div className="row sticky-actions">
            <button
              className="primary"
              disabled={a.busy}
              onClick={() =>
                a.run(async () => {
                  await api('PUT', `/question-banks/${id}`, { ...meta, questions: qs.filter((q) => q.prompt.trim()) });
                  setSaved(true);
                  onChange();
                  banks.reload();
                })
              }
            >
              Save bank
            </button>
            <button
              className="link danger"
              onClick={() =>
                sure('Delete this bank? Tests that draw from it keep the copies students already have.', 'Delete bank', () => a.run(async () => {
                  await api('DELETE', `/question-banks/${id}`);
                  go('banks');
                }))
              }
            >
              Delete bank
            </button>
            {saved && <span className="ok small">Saved.</span>}
          </div>
        </>
      ) : (
        <div className="card">
          <ol>
            {bank.questions.map((q) => (
              <li key={q.id}>
                {q.prompt} <span className="muted small">→ {q.answer}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
