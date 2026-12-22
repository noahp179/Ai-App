// Round 13, teacher time: class assistant, comment bank, quiet hours, course copies, exports, late rules and printing.
import { useEffect, useRef, useState } from 'react';
import { thinkingKey, type AssistantAction, type AssistantMessage, type Assignment, type BankComment, type CourseCopyPreview, type GradeView, type LatePolicy, type QuietHours, type StudentAssignment } from '../../shared';
import { api, fmtDate, go, useEvents, useLoad, noStop } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, useAction, sure } from '../ui';

// ---------- class assistant ----------
const STARTERS = ["Who hasn't handed in work?", 'Draft a review for Thursday from this week’s mistakes', 'Who is struggling?', 'What do I need to grade?', 'What’s due this week?', 'Who asked the tutor for answers?'];

export function AssistantPage() {
  const { data, error, reload } = useLoad<AssistantMessage[]>('/assistant');
  const [log, setLog] = useState<AssistantMessage[]>([]);
  const [text, setText] = useState('');
  const [sent, setSent] = useState('');
  const a = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => setLog(data ?? []), [data]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [log, sent]);
  const ask = (message: string) =>
    a.run(async () => {
      if (!message.trim()) return;
      setSent(message);
      setText('');
      try {
        const turns = await api<AssistantMessage[]>('POST', '/assistant', { message });
        setLog((l) => [...l, ...turns]);
      } finally {
        setSent('');
      }
    });
  return (
    <div className="page narrow-page assistant-page">
      <div className="row between">
        <div>
          <h1>Class assistant</h1>
          <p className="muted no-margin">Ask about your classes, or have it draft something. Only you see this, and nothing goes to students until you send it.</p>
        </div>
        {log.length > 0 && (
          <button className="link" onClick={() => a.run(async () => (await api('DELETE', '/assistant'), reload()))}>
            Clear chat
          </button>
        )}
      </div>
      <Err msg={error} />
      <div className="card assistant-chat">
        <div className="assistant-log" aria-live="polite">
          {log.length === 0 && !sent && <Empty>Pick a question below, or type your own.</Empty>}
          {log.map((m) => (
            <div key={m.id} className={`msg ${m.role === 'teacher' ? 'student' : 'assistant'}`}>
              <div className="msg-who">{m.role === 'teacher' ? 'You' : 'Assistant'}</div>
              <Md text={m.content} />
              {m.actions.length > 0 && (
                <div className="row wrap assistant-actions">
                  {m.actions.map((x) => (
                    <ActionButton key={x.label} action={x} />
                  ))}
                </div>
              )}
            </div>
          ))}
          {sent && (
            <>
              <div className="msg student">
                <div className="msg-who">You</div>
                <Md text={sent} />
              </div>
              <div className="muted small">Looking through your classes…</div>
            </>
          )}
          <div ref={end} />
        </div>
        <div className="chips-row">
          {STARTERS.map((s) => (
            <button key={s} className="small" disabled={a.busy} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
        <form className="row" onSubmit={(e) => (e.preventDefault(), void ask(text))}>
          <input className="grow" aria-label="Ask about your classes" placeholder="Ask about your classes" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={a.busy || !text.trim()}>
            Ask
          </button>
        </form>
        <Err msg={a.error} />
      </div>
    </div>
  );
}

function ActionButton({ action }: { action: AssistantAction }) {
  const a = useAction();
  const [done, setDone] = useState(false);
  if ('link' in action)
    return (
      <button className="small" onClick={() => go(action.link)}>
        {action.label}
      </button>
    );
  if (done) return <Badge tone="good">Reminder sent</Badge>;
  return (
    <>
      <button className="small primary" disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${action.remind.classId}/bulk`, { action: 'remind', ...action.remind }), setDone(true)))}>
        {action.label}
      </button>
      <Err msg={a.error} />
    </>
  );
}

// ---------- comment bank ----------
/** Saved comments under a comment box. Click one to add it, or type its /shortcut and a space in the box. */
export function CommentBank({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data, reload } = useLoad<BankComment[]>('/comment-bank');
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [shortcut, setShortcut] = useState('');
  const a = useAction();
  const add = (c: BankComment, base = value) => {
    onChange(`${base.trimEnd()}${base.trim() ? ' ' : ''}${c.body}`);
    void api('POST', `/comment-bank/${c.id}/use`).catch(() => {});
  };
  useEffect(() => {
    const m = value.match(/(^|\s)\/([a-z0-9-]+)\s$/i);
    const c = m && data?.find((x) => x.shortcut === m[2]!.toLowerCase());
    if (m && c) add(c, value.slice(0, value.length - m[0].length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, data]);
  const known = (data ?? []).some((c) => c.body === value.trim());
  return (
    <div className="comment-bank">
      <div className="chips-row">
        {(data ?? []).map((c) =>
          editing === c.id ? (
            <EditComment key={c.id} c={c} onDone={() => (setEditing(null), reload())} />
          ) : (
            <span key={c.id} className="bank-chip">
              <button className="bank-insert" title={c.body} onClick={() => add(c)}>
                {c.shortcut && <code>/{c.shortcut}</code>} <span className="ellipsis">{c.body}</span>
              </button>
              <button className="link small" aria-label={`Edit saved comment: ${c.body}`} onClick={() => setEditing(c.id)}>
                Edit
              </button>
            </span>
          ),
        )}
      </div>
      {data?.length === 0 && <p className="muted small no-margin">Write a comment you use often, then save it here to add it with one click.</p>}
      {saving ? (
        <div className="row wrap">
          <input className="shortcut-input" aria-label="Shortcut" placeholder="Shortcut, such as units" value={shortcut} onChange={(e) => setShortcut(e.target.value)} />
          <button
            className="small primary"
            disabled={a.busy}
            onClick={() => a.run(async () => (await api('POST', '/comment-bank', { body: value, shortcut }), setSaving(false), setShortcut(''), reload()))}
          >
            Save to bank
          </button>
          <button className="small" onClick={() => setSaving(false)}>
            Cancel
          </button>
        </div>
      ) : (
        value.trim() && !known && (
          <button className="link small" onClick={() => setSaving(true)}>
            Save this comment to my bank
          </button>
        )
      )}
      {(data ?? []).some((c) => c.shortcut) && <p className="muted small no-margin">Type a shortcut and a space, such as /{data!.find((c) => c.shortcut)!.shortcut}, to add it from the keyboard.</p>}
      <Err msg={a.error} />
    </div>
  );
}
function EditComment({ c, onDone }: { c: BankComment; onDone: () => void }) {
  const [body, setBody] = useState(c.body);
  const [shortcut, setShortcut] = useState(c.shortcut);
  const a = useAction();
  return (
    <div className="bank-edit">
      <textarea rows={2} aria-label="Comment" value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="row wrap">
        <input className="shortcut-input" aria-label="Shortcut" placeholder="Shortcut" value={shortcut} onChange={(e) => setShortcut(e.target.value)} />
        <button className="small primary" disabled={a.busy} onClick={() => a.run(async () => (await api('PUT', `/comment-bank/${c.id}`, { body, shortcut }), onDone()))}>
          Save
        </button>
        <button className="small danger" onClick={() => sure('Delete this saved comment?', 'Delete comment', () => a.run(async () => (await api('DELETE', `/comment-bank/${c.id}`), onDone())))}>
          Delete
        </button>
        <button className="small" onClick={onDone}>
          Cancel
        </button>
      </div>
      <Err msg={a.error} />
    </div>
  );
}

// ---------- quiet hours ----------
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' });

export function QuietHoursCard() {
  const { data, reload } = useLoad<QuietHours & { waiting: number; until: string | null; quietNow: boolean }>('/me/quiet-hours');
  const [q, setQ] = useState<QuietHours | null>(null);
  const a = useAction();
  useEvents((ev) => ev === 'message' && reload());
  useEffect(() => {
    if (data) setQ({ on: data.on, from: data.from, to: data.to, weekends: data.weekends });
  }, [data]);
  if (!data || !q) return null;
  const save = (next: QuietHours) => {
    setQ(next);
    if (!next.from || !next.to) return;
    void a.run(async () => (await api('PUT', '/me/quiet-hours', next), reload()));
  };
  return (
    <div className="card quiet-card">
      <label className="check">
        <input type="checkbox" checked={q.on} onChange={(e) => save({ ...q, on: e.target.checked })} /> <strong>Quiet hours</strong>
        {q.on && data.quietNow && <Badge tone="info">On now</Badge>}
      </label>
      <p className="muted small">Messages from parents and students wait until your quiet hours end, and they see when you’ll get them. Safety messages always come through.</p>
      {q.on && (
        <>
          <div className="row wrap">
            <label className="inline-field">
              From
              <input type="time" value={q.from} onChange={(e) => save({ ...q, from: e.target.value })} />
            </label>
            <label className="inline-field">
              Until
              <input type="time" value={q.to} onChange={(e) => save({ ...q, to: e.target.value })} />
            </label>
          </div>
          <label className="check small">
            <input type="checkbox" checked={q.weekends} onChange={(e) => save({ ...q, weekends: e.target.checked })} /> Quiet all weekend
          </label>
        </>
      )}
      {data.waiting > 0 && data.until && (
        <div className="notice small">
          {data.waiting} message{data.waiting === 1 ? '' : 's'} waiting until {noStop(when(data.until))}.{' '}
          <button className="link" onClick={() => a.run(async () => (await api('POST', '/me/quiet-hours/show'), reload()))}>
            Show now
          </button>
        </div>
      )}
      <Err msg={a.error} />
    </div>
  );
}

/** Tells the person writing that a teacher is in quiet hours, and lets them mark a real emergency. */
export function QuietNotice({ quiet, urgent, onUrgent }: { quiet: { name: string; until: string }[]; urgent: boolean; onUrgent: (v: boolean) => void }) {
  if (!quiet.length) return null;
  return (
    <div className="notice small">
      {quiet.map((x) => (
        <div key={x.name}>
          {urgent ? `${x.name} will get this right away.` : `${x.name} has quiet hours on. They’ll get this ${noStop(when(x.until))}.`}
        </div>
      ))}
      <label className="check">
        <input type="checkbox" checked={urgent} onChange={(e) => onUrgent(e.target.checked)} /> Someone’s safety is at risk, so send it now
      </label>
    </div>
  );
}
/** The staff among these people who are in quiet hours right now. */
export function useQuiet(people: { id: string; name: string }[]): { name: string; until: string }[] {
  const [quiet, setQuiet] = useState<{ name: string; until: string }[]>([]);
  const key = people.map((p) => p.id).join(',');
  useEffect(() => {
    let live = true;
    void Promise.all(people.map(async (p) => ({ name: p.name, until: (await api<{ until: string | null }>('GET', `/messages/quiet/${p.id}`)).until })))
      .then((r) => live && setQuiet(r.filter((x): x is { name: string; until: string } => !!x.until)))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return quiet;
}

// ---------- exports ----------
const EXPORTS: { id: string; label: string }[] = [
  { id: 'gradebook', label: 'Gradebook' },
  { id: 'missing', label: 'Missing work' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'ai-use', label: 'AI use' },
  { id: 'students', label: 'Class list' },
];
export function ExportMenu({ classId }: { classId: string }) {
  const [open, setOpen] = useState(false);
  const a = useAction();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  const download = (kind: string) =>
    a.run(async () => {
      const f = await api<{ filename: string; csv: string }>('GET', `/classes/${classId}/export/${kind}`);
      // The byte order mark makes Excel read accents correctly.
      const url = URL.createObjectURL(new Blob(['\ufeff', f.csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = f.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setOpen(false);
    });
  return (
    <div className="export-menu" ref={box}>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        Export
      </button>
      {open && (
        <div className="export-list">
          <div className="muted small">Download a spreadsheet for Excel or Google Sheets</div>
          {EXPORTS.map((x) => (
            <button key={x.id} disabled={a.busy} onClick={() => download(x.id)}>
              {x.label}
            </button>
          ))}
          <Err msg={a.error} />
        </div>
      )}
    </div>
  );
}

// ---------- class settings: late rules and copying ----------
export function ClassSettingsTab({ classId, name }: { classId: string; name: string }) {
  return (
    <div className="dash-grid">
      <LateRulesCard classId={classId} />
      <CopyCourseCard classId={classId} name={name} />
    </div>
  );
}

function LateRulesCard({ classId }: { classId: string }) {
  const { data, error } = useLoad<{ policy: LatePolicy; text: string }>(`/classes/${classId}/late-policy`);
  const [p, setP] = useState<LatePolicy | null>(null);
  const [saved, setSaved] = useState('');
  const a = useAction();
  useEffect(() => {
    if (data) setP(data.policy);
  }, [data]);
  if (!p) return <Loading error={error} />;
  const set = (k: 'graceDays' | 'perDay' | 'max') => (e: React.ChangeEvent<HTMLInputElement>) => (setSaved(''), setP({ ...p, [k]: Number(e.target.value) }));
  const example = Math.min(p.max, Math.max(0, 3 - p.graceDays) * p.perDay);
  return (
    <div className="card">
      <h3>Late work rules</h3>
      <label className="check">
        <input type="checkbox" checked={p.on} onChange={(e) => (setSaved(''), setP({ ...p, on: e.target.checked }))} /> Take marks off late work automatically
      </label>
      {p.on && (
        <>
          <div className="form-grid late-grid">
            <Field label="Grace days">
              <input type="number" min={0} max={14} value={p.graceDays} onChange={set('graceDays')} />
            </Field>
            <Field label="% off per day">
              <input type="number" min={0} max={100} value={p.perDay} onChange={set('perDay')} />
            </Field>
            <Field label="Most it can take off">
              <input type="number" min={0} max={100} value={p.max} onChange={set('max')} />
            </Field>
          </div>
          <p className="muted small">
            For example, work that earns 80% and is 3 days late becomes {80 - example}%. Extensions count, practice is never penalized, and you can waive it for one student from their work page.
          </p>
        </>
      )}
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={() => a.run(async () => setSaved((await api<{ text: string }>('PUT', `/classes/${classId}/late-policy`, p)).text || 'Late work keeps its full mark.'))}>
          Save rules
        </button>
      </div>
      {saved && <div className="alert mt">Saved. {p.on ? `Students were told: “${saved}”` : saved} Marks already given don’t change.</div>}
      <Err msg={a.error} />
    </div>
  );
}

function CopyCourseCard({ classId, name }: { classId: string; name: string }) {
  const nextYear = `${new Date().getFullYear() + (new Date().getMonth() >= 7 ? 1 : 0)}-09-08`;
  const [newName, setNewName] = useState(name);
  const [startOn, setStartOn] = useState(nextYear);
  const [schedule, setSchedule] = useState(true);
  const [plan, setPlan] = useState<CourseCopyPreview | null>(null);
  const a = useAction();
  const body = { name: newName, startOn, schedule };
  return (
    <div className="card">
      <h3>Copy this course</h3>
      <p className="muted small">Makes a new, empty class with all your assignments, rubrics, lessons, flashcards and settings. Dates move by whole weeks, so a Tuesday quiz stays on a Tuesday. Students, marks and posts aren’t copied.</p>
      <div className="form-grid">
        <Field label="Name of the new class">
          <input value={newName} onChange={(e) => setNewName(e.target.value)} />
        </Field>
        <Field label="First day">
          <input type="date" value={startOn} onChange={(e) => (setStartOn(e.target.value), setPlan(null))} />
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={schedule} onChange={(e) => setSchedule(e.target.checked)} /> Post each assignment automatically on its new date
      </label>
      {plan && (
        <div className="copy-plan">
          <strong>
            {plan.assignments.length} assignments, {plan.lessons} lessons and {plan.flashcards} flashcards, moved {plan.weeks} weeks
          </strong>
          <ul className="list">
            {plan.assignments.slice(0, 6).map((x, i) => (
              <li key={i} className="row between">
                <span className="ellipsis">{x.title}</span>
                <span className="muted small nowrap">{x.dueAt ? fmtDate(x.dueAt) : 'No due date'}</span>
              </li>
            ))}
          </ul>
          {plan.assignments.length > 6 && <div className="muted small">and {plan.assignments.length - 6} more</div>}
        </div>
      )}
      <div className="row mt">
        {plan ? (
          <button className="primary" disabled={a.busy || !newName.trim()} onClick={() => a.run(async () => go(`class/${(await api<{ id: string }>('POST', `/classes/${classId}/copy`, { ...body, apply: true })).id}/assignments`))}>
            Make the copy
          </button>
        ) : (
          <button className="primary" disabled={a.busy || !startOn} onClick={() => a.run(async () => setPlan(await api<CourseCopyPreview>('POST', `/classes/${classId}/copy`, body)))}>
            Preview the new dates
          </button>
        )}
      </div>
      <Err msg={a.error} />
    </div>
  );
}

/** For students: the late rule before they hand in, and what it costs right now. */
export function LateNote({ assignmentId }: { assignmentId: string }) {
  const { data } = useLoad<{ text: string; days: number; penalty: number; submitted: boolean }>(`/assignments/${assignmentId}/late`);
  if (!data?.text || data.submitted) return null;
  return data.days > 0 ? (
    <div className="notice">
      This is {data.days} day{data.days === 1 ? '' : 's'} late. {data.penalty ? `If you hand it in today, ${data.penalty}% comes off your mark.` : 'You’re using a grace day, so nothing comes off yet.'} {data.text}
    </div>
  ) : (
    <p className="muted small">Late work: {data.text}</p>
  );
}
/** What the late rule did to this mark. Teachers can waive it. */
export function LateMark({ grade, onWaive }: { grade: GradeView; onWaive?: (waived: boolean) => void }) {
  const l = grade.late;
  if (!l || (l.waived && !onWaive)) return null;
  return (
    <div className="notice small row between wrap">
      <span>
        {l.waived ? `Late penalty of ${l.penalty}% waived (${l.days} days late).` : `${l.days} day${l.days === 1 ? '' : 's'} late: ${l.penalty}% off, from ${Math.round(l.before)}% to ${Math.round(grade.finalPercent)}%.`}
      </span>
      {onWaive && (
        <button className="small" onClick={() => onWaive(!l.waived)}>
          {l.waived ? 'Apply the penalty' : 'Waive it'}
        </button>
      )}
    </div>
  );
}

// ---------- printing ----------
export function PrintPage({ assignmentId, staff }: { assignmentId: string; staff: boolean }) {
  const { data, error } = useLoad<Assignment | StudentAssignment>(`/assignments/${assignmentId}`);
  const [key, setKey] = useState(false);
  const [notes, setNotes] = useState(false);
  const [space, setSpace] = useState(true);
  if (!data) return <Loading page error={error} />;
  const answers = 'submission' in data ? (data.submission?.answers ?? {}) : {};
  return (
    <div className="page print-page">
      <div className="card no-print print-tools">
        <div className="row wrap between">
          <div className="row wrap">
            {staff && (
              <label className="check">
                <input type="checkbox" checked={key} onChange={(e) => setKey(e.target.checked)} /> Answer key
              </label>
            )}
            {data.materials && (
              <label className="check">
                <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Class notes
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={space} onChange={(e) => setSpace(e.target.checked)} /> Space to write
            </label>
          </div>
          <div className="row">
            <button onClick={() => history.back()}>Back</button>
            <button className="primary" onClick={() => window.print()}>
              Print or save as PDF
            </button>
          </div>
        </div>
      </div>
      <article className="paper">
        <header>
          <h1>
            {data.title}
            {key && ' (answer key)'}
          </h1>
          <div className="row between">
            <span>{data.dueAt ? `Due ${fmtDate(data.dueAt)}` : ''}</span>
            <span>{data.questions.reduce((t, q) => t + q.points, 0)} points</span>
          </div>
          {!key && <div className="paper-name">Name: <span /> Date: <span /></div>}
        </header>
        {data.instructions && <Md text={data.instructions} />}
        {notes && data.materials && (
          <section className="paper-notes">
            <h3>Class notes</h3>
            <Md text={data.materials} />
          </section>
        )}
        <ol>
          {data.questions.map((q) => (
            <li key={q.id}>
              <div className="paper-q">
                <Md text={q.prompt} />
                <span className="nowrap">({q.points})</span>
              </div>
              {q.type === 'mc' && (
                <ul className="paper-choices">
                  {(q.choices ?? []).map((c, i) => (
                    <li key={c} className={key && 'answer' in q && q.answer === c ? 'right' : ''}>
                      <span className="paper-box">{String.fromCharCode(65 + i)}</span> {c}
                    </li>
                  ))}
                </ul>
              )}
              {key && 'answer' in q && (
                <div className="paper-key">
                  {q.type !== 'mc' && <div>Answer: {String(q.answer)}</div>}
                  {'explanation' in q && q.explanation && <div>{String(q.explanation)}</div>}
                </div>
              )}
              {!key && answers[q.id] && <div className="paper-key">My answer: {answers[q.id]}</div>}
              {!key && answers[thinkingKey(q.id)] && <div className="paper-key">My working: {answers[thinkingKey(q.id)]}</div>}
              {!key && space && !answers[q.id] && q.type !== 'mc' && <div className={`paper-lines ${q.type === 'long' ? 'long' : ''}`} />}
            </li>
          ))}
        </ol>
      </article>
    </div>
  );
}
