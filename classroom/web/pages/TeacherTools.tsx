import { useState } from 'react';
import type { ClassSummary, CurriculumView } from '../../shared';
import { api, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, Table, sure, useAction } from '../ui';

// ---------- grading assistant ----------
interface Suggestion {
  studentId: string;
  name: string;
  submissionId: string;
  questionId: string;
  n: number;
  prompt: string;
  answer: string;
  max: number;
  earned: number;
  note: string;
  feedback: string;
}

/** Suggested points and feedback for every written answer waiting to be graded, accepted in one go. */
export function GradingAssistant({ assignmentId, waiting, onDone }: { assignmentId: string; waiting: number; onDone: () => void }) {
  const [items, setItems] = useState<(Suggestion & { keep: boolean })[] | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const a = useAction();
  if (!waiting && !items && !done) return null;
  const load = () =>
    a.run(async () => {
      const s = await api<Suggestion[]>('GET', `/assignments/${assignmentId}/suggestions`);
      setItems(s.map((x) => ({ ...x, keep: true })));
    });
  const set = (i: number, patch: Partial<Suggestion & { keep: boolean }>) => setItems((xs) => xs!.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const accept = () =>
    a.run(async () => {
      const keep = items!.filter((x) => x.keep);
      const r = await api<{ graded: number }>('POST', `/assignments/${assignmentId}/suggestions/accept`, {
        items: keep.map((x) => ({ submissionId: x.submissionId, questionId: x.questionId, earned: x.earned, feedback: x.feedback })),
      });
      setDone(`Graded ${r.graded} student${r.graded === 1 ? '' : 's'}. Each one has been told their grade is ready.`);
      setItems(null);
      onDone();
    });
  return (
    <section className="card assistant">
      <div className="row between">
        <div>
          <h3>Grading assistant</h3>
          <div className="muted small">
            {items ? `${items.length} written answer${items.length === 1 ? '' : 's'} with suggested points and feedback. Change anything, then accept.` : !waiting ? 'Every written answer is graded.' : `${waiting} ${waiting === 1 ? 'student has' : 'students have'} written answers waiting for you.`}
          </div>
        </div>
        {!items && !waiting ? null : !items ? (
          <button disabled={a.busy} onClick={load}>
            {a.busy ? 'Reading answers…' : 'Suggest grades'}
          </button>
        ) : (
          <button className="primary" disabled={a.busy || !items.some((x) => x.keep)} onClick={accept}>
            Accept {items.filter((x) => x.keep).length} and release grades
          </button>
        )}
      </div>
      {done && <div className="alert">{done}</div>}
      <Err msg={a.error} />
      {items && (
        <div className="stack suggestions">
          {items.map((x, i) => (
            <div key={`${x.submissionId}:${x.questionId}`} className={x.keep ? 'suggestion' : 'suggestion off'}>
              <div className="row between">
                <label className="check">
                  <input type="checkbox" checked={x.keep} onChange={(e) => set(i, { keep: e.target.checked })} />
                  <strong>{x.name}</strong> <span className="muted small">· question {x.n}</span>
                </label>
                <span className="row tight">
                  <input className="small-input" type="number" min={0} max={x.max} step={0.5} value={x.earned} onChange={(e) => set(i, { earned: Number(e.target.value) })} aria-label="Points" />
                  <span className="muted">/ {x.max}</span>
                </span>
              </div>
              <div className="answer small">{x.answer || <span className="muted">No answer</span>}</div>
              <div className="muted small">{x.note}</div>
              <Field label="Feedback for the student">
                <textarea rows={2} value={x.feedback} onChange={(e) => set(i, { feedback: e.target.value })} />
              </Field>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Puts a copy of an assignment in the school library. */
export function ShareButton({ assignmentId }: { assignmentId: string }) {
  const [shared, setShared] = useState(false);
  const a = useAction();
  return (
    <>
      <button disabled={shared || a.busy} onClick={() => a.run(async () => (await api('POST', `/assignments/${assignmentId}/share`, {}), setShared(true)))}>
        {shared ? 'Shared to library' : 'Share to school library'}
      </button>
      {a.error && <span className="error small">{a.error}</span>}
    </>
  );
}

// ---------- library ----------
interface LibItem {
  id: string;
  title: string;
  kind: string;
  subject: string;
  note: string;
  codes: string[];
  authorId: string;
  authorName: string;
  questionCount: number;
  aiMode: string;
  showThinking: boolean;
  uses: number;
  createdAt: string;
  preview: string[];
}

export function LibraryPage({ meId, isAdmin }: { meId: string; isAdmin: boolean }) {
  const [q, setQ] = useState('');
  const lib = useLoad<LibItem[]>(`/library?q=${encodeURIComponent(q)}`, [q]);
  const classes = useLoad<ClassSummary[]>('/classes');
  const [target, setTarget] = useState<Record<string, string>>({});
  const a = useAction();
  return (
    <div className="page">
      <h1>School library</h1>
      <p className="muted">Assignments and tests your colleagues have shared. Copy one into your class as a draft, then change anything before posting.</p>
      <div className="row wrap toolbar">
        <input aria-label="Search titles, subjects or questions" className="search wide" placeholder="Search titles, subjects or questions" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted small">{lib.data ? `${lib.data.length} shared` : ''}</span>
      </div>
      <Err msg={lib.error ?? a.error} />
      {lib.data && lib.data.length === 0 && <Empty>Nothing shared yet. Open any assignment and click Share to school library.</Empty>}
      <div className="lib-grid">
        {(lib.data ?? []).map((x) => (
          <section key={x.id} className="card lib-card">
            <div className="row between">
              <Badge tone="info">{x.kind}</Badge>
              <span className="row tight">
                <span className="muted small">
                  Used {x.uses} time{x.uses === 1 ? '' : 's'}
                </span>
                {(x.authorId === meId || isAdmin) && (
                  <button className="link danger small" onClick={() => sure('Remove this from the shared library? Copies teachers already made stay.', 'Remove it', () => a.run(async () => (await api('DELETE', `/library/${x.id}`), lib.reload())))}>
                    Remove
                  </button>
                )}
              </span>
            </div>
            <h3>{x.title}</h3>
            <div className="muted small">
              {x.subject} · {x.questionCount} questions · shared by {x.authorName} on {fmtDate(x.createdAt)}
            </div>
            {x.codes.length > 0 && (
              <div className="row wrap tight codes">
                {x.codes.map((cd) => (
                  <span key={cd} className="pill">
                    {cd}
                  </span>
                ))}
                {x.showThinking && <span className="pill on">Show your thinking</span>}
              </div>
            )}
            <ol className="preview small">
              {x.preview.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
            <div className="row lib-actions">
              <select value={target[x.id] ?? ''} onChange={(e) => setTarget({ ...target, [x.id]: e.target.value })} aria-label="Class to copy into">
                <option value="">Choose a class</option>
                {(classes.data ?? []).map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
              <button
                disabled={!target[x.id] || a.busy}
                onClick={() =>
                  a.run(async () => {
                    const r = await api<{ id: string }>('POST', `/library/${x.id}/copy`, { classId: target[x.id] });
                    go(`assignment/${r.id}/edit`);
                  })
                }
              >
                Copy to class
              </button>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------- unit planner ----------
interface PlanItem {
  title: string;
  kind: string;
  codes: string[];
  dueDate: string | null;
  postDate: string | null;
}
const dayLabel = (d: string | null) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '–');
const isoDay = (offset: number) => {
  const d = new Date(Date.now() + offset * 864e5);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export function UnitPlannerTab({ classId }: { classId: string }) {
  const cur = useLoad<{ curriculum: CurriculumView | null }>(`/classes/${classId}/curriculum`);
  const [codes, setCodes] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [from, setFrom] = useState(isoDay(1));
  const [to, setTo] = useState(isoDay(21));
  const [test, setTest] = useState(true);
  const [preview, setPreview] = useState<PlanItem[] | null>(null);
  const [made, setMade] = useState<{ title: string; dueAt: string; publishAt: string }[] | null>(null);
  const a = useAction();
  const exps = cur.data?.curriculum?.expectations ?? [];
  if (cur.data && !cur.data.curriculum) return <Empty>Pick a curriculum on the Skills tab first. The planner builds a unit from its expectations.</Empty>;
  const body = () => ({ codes, title, from, to, includeTest: test, tz: new Date().getTimezoneOffset() });
  const strands = [...new Set(exps.map((e) => e.strand || 'Other'))];
  return (
    <div>
      <section className="card">
        <h3>Plan a unit</h3>
        <p className="muted small">
          Pick what the unit covers and when it runs. The planner drafts homework for each pair of expectations and a unit test at the end, then spreads them over school days, avoiding no-school days and days your students are already busy.
        </p>
        <div className="exp-grid">
          {strands.map((s) => (
            <div key={s}>
              <div className="strand-name">{s}</div>
              {exps
                .filter((e) => (e.strand || 'Other') === s)
                .map((e) => (
                  <label key={e.code} className="check exp">
                    <input type="checkbox" checked={codes.includes(e.code)} onChange={() => (setPreview(null), setCodes((c) => (c.includes(e.code) ? c.filter((x) => x !== e.code) : [...c, e.code])))} />
                    <span>
                      <strong>{e.code}</strong> {e.description}
                    </span>
                  </label>
                ))}
            </div>
          ))}
        </div>
        <div className="form-grid planner-opts">
          <label>
            Unit name
            <input placeholder="Unit 3: Quadratics" value={title} onChange={(e) => (setPreview(null), setTitle(e.target.value))} />
          </label>
          <label>
            Starts
            <input type="date" value={from} onChange={(e) => (setPreview(null), setFrom(e.target.value))} />
          </label>
          <label>
            Ends
            <input type="date" value={to} onChange={(e) => (setPreview(null), setTo(e.target.value))} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={test} onChange={(e) => (setPreview(null), setTest(e.target.checked))} /> End with a unit test
        </label>
        <Err msg={a.error} />
        <div className="row planner-actions">
          <button disabled={!codes.length || a.busy} onClick={() => a.run(async () => setPreview((await api<{ items: PlanItem[] }>('POST', `/classes/${classId}/unit-plan`, body())).items))}>
            Preview plan
          </button>
          <button
            className="primary"
            disabled={!preview || a.busy}
            onClick={() => a.run(async () => (setMade((await api<{ plan: { title: string; dueAt: string; publishAt: string }[] }>('POST', `/classes/${classId}/unit-plan`, { ...body(), apply: true })).plan), setPreview(null)))}
          >
            {a.busy ? 'Creating…' : 'Create the unit'}
          </button>
        </div>
      </section>
      {preview && (
        <section className="card">
          <h3>Plan preview</h3>
          <Table>
            <thead>
              <tr>
                <th>Assignment</th>
                <th>Covers</th>
                <th>Posts</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {preview.map((p) => (
                <tr key={p.title}>
                  <td>
                    {p.title} {p.kind === 'test' && <Badge tone="warn">Test</Badge>}
                  </td>
                  <td className="small">{p.codes.join(', ')}</td>
                  <td>{dayLabel(p.postDate)}</td>
                  <td>
                    <strong>{dayLabel(p.dueDate)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}
      {made && (
        <section className="card">
          <h3>Unit created</h3>
          <p className="muted small">Each one is a draft that posts itself on its date. Open any to review the questions first. The test is on the class calendar.</p>
          <div className="stack">
            {made.map((m) => (
              <div key={m.title} className="row between">
                <span>{m.title}</span>
                <span className="muted small">
                  posts {fmtDate(m.publishAt)} · due {fmtDate(m.dueAt)}
                </span>
              </div>
            ))}
          </div>
          <div className="row">
            <button onClick={() => go(`class/${classId}/assignments`)}>See them in Assignments</button>
          </div>
        </section>
      )}
    </div>
  );
}
