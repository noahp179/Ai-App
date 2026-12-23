// Round 15, AI and learning: materials the tutor quotes, the school's AI library, tutor characters, debates and
// role-plays, worked examples that fade out, reading levels, and revise and resubmit.
import { useEffect, useRef, useState } from 'react';
import type { AiMode, ClassAiLevel, ReadingLevel, ReadingVersions, ResubmitPolicy, Scenario, ShowMeView, SourceFile, SourceKind, StudentAssignment, TutorCharacter, WorkVersion } from '../../shared';
import { AI_MODE_LABELS } from '../../shared';
import { api, fmtDate, go, useLoad, noStop } from '../api';
import { Badge, Empty, Err, Field, Loading, Md, PhoneFold, pct, sure, useAction } from '../ui';
import { TutorPanel } from './Chat';
import { TutorStyleCard } from './Tutoring';

// ---------- adding files ----------
const readFile = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('That file could not be read.'));
    r.readAsDataURL(f);
  });
const isCloudLink = (s: string) => /^https:\/\/([\w-]+\.)*(google\.com|1drv\.ms|onedrive\.live\.com|sharepoint\.com)\//.test(s.trim());

/** Upload a file, or paste a Google Drive or OneDrive share link. */
export function AddFile({ accept, maxMb, busy, anyLink, onFile, onLink, onError }: { accept?: string; maxMb: number; busy: boolean; anyLink?: boolean; onFile: (name: string, url: string) => void; onLink: (url: string, name: string) => void; onError: (m: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  return (
    <div className="add-file">
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Reading…' : 'Upload a file'}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (f.size > maxMb * 1_000_000) return onError(`Files can be up to ${maxMb} MB. For bigger files, paste a Drive or OneDrive link.`);
          void readFile(f).then((url) => onFile(f.name, url), (err: Error) => onError(err.message));
        }}
      />
      <span className="muted small">or</span>
      <form
        className="row grow"
        onSubmit={(e) => {
          e.preventDefault();
          if (anyLink ? !/^https?:\/\//.test(link.trim()) : !isCloudLink(link)) return onError(anyLink ? 'Paste a full link, starting with https://' : 'Paste the share link from Google Drive or OneDrive.');
          onLink(link.trim(), name.trim());
          setLink('');
          setName('');
        }}
      >
        <input aria-label={anyLink ? 'Link' : 'Google Drive or OneDrive link'} placeholder={anyLink ? 'Paste any link' : 'Paste a Google Drive or OneDrive link'} value={link} onChange={(e) => setLink(e.target.value)} />
        {link.trim() && <input aria-label="Name for the link" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />}
        <button disabled={busy || !link.trim()}>Add</button>
      </form>
    </div>
  );
}

function FileRow({ f, canEdit, onChange }: { f: SourceFile; canEdit: boolean; onChange: () => void }) {
  const a = useAction();
  return (
    <li className="source-row">
      <div className="grow">
        <a href={`#/source/${f.id}/1`}>{f.name}</a>
        <div className="muted small">
          {f.pages > 0 ? `${f.pages} ${f.unit}${f.pages === 1 ? '' : 's'} the tutor can use` : 'The tutor can’t read this one'}
          {f.provider === 'google' ? ', from Google Drive' : f.provider === 'microsoft' ? ', from OneDrive' : ''}
          {f.subject && `, for ${f.subject}`}
        </div>
        {f.note && <div className="small warn-text">{f.note}</div>}
        <Err msg={a.error} />
      </div>
      {f.link && (
        <a className="small" href={f.link} target="_blank" rel="noreferrer">
          Open original
        </a>
      )}
      {canEdit && f.link && (
        <button className="link small" disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/sources/${f.id}/refresh`), onChange()))}>
          Read again
        </button>
      )}
      {canEdit && (
        <button className="link small danger" disabled={a.busy} onClick={() => sure('Remove this file? The tutor stops using it.', 'Remove file', () => a.run(async () => (await api('DELETE', `/sources/${f.id}`), onChange())))}>
          Remove
        </button>
      )}
    </li>
  );
}

const DOCS = '.pdf,.docx,.pptx,.txt,.md';
export function ClassSourcesCard({ classId, canEdit }: { classId: string; canEdit: boolean }) {
  const { data, error, reload } = useLoad<{ sourcesOnly: boolean; files: SourceFile[]; school: SourceFile[] }>(`/classes/${classId}/sources`);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const add = (body: { name?: string; url: string }) => void a.run(async () => (await api('POST', `/classes/${classId}/sources`, body), reload()));
  return (
    <section className="card">
      <h3>Class materials</h3>
      <p className="muted small">{canEdit ? 'Add your slides, notes and handouts. The tutor uses them and links the page each answer came from. Don’t add answer keys: students can open these files.' : 'The tutor uses these and links the page each answer came from.'}</p>
      {data.files.length + data.school.length === 0 ? (
        <Empty>No files yet.</Empty>
      ) : (
        <ul className="list">
          {data.files.map((f) => (
            <FileRow key={f.id} f={f} canEdit={canEdit} onChange={reload} />
          ))}
          {data.school.map((f) => (
            <FileRow key={f.id} f={f} canEdit={false} onChange={reload} />
          ))}
        </ul>
      )}
      {canEdit && (
        <>
          <AddFile accept={DOCS} maxMb={10} busy={a.busy} onFile={(name, url) => add({ name, url })} onLink={(url, name) => add({ url, name })} onError={a.setError} />
          <Err msg={a.error} />
          <label className="check mt">
            <input type="checkbox" checked={data.sourcesOnly} onChange={(e) => void a.run(async () => (await api('PUT', `/classes/${classId}/sources`, { sourcesOnly: e.target.checked }), reload()))} />
            <span>
              <strong>Answer only from class materials.</strong> <span className="muted">If a question isn’t covered, the tutor says so and doesn’t guess.</span>
            </span>
          </label>
        </>
      )}
    </section>
  );
}

const LIB: Record<Exclude<SourceKind, 'material'>, { label: string; help: string }> = {
  curriculum: { label: 'Curriculum', help: 'Course documents. The tutor can quote these to students, and the co-pilot follows them.' },
  policy: { label: 'Policies', help: 'AI policy, homework policy, code of conduct. Every AI feature follows them. Students don’t see them here.' },
  rubric: { label: 'Rubrics', help: 'School-wide rubrics. AI grading suggestions follow them.' },
};
export function SchoolLibraryTab() {
  const { data, error, reload } = useLoad<SourceFile[]>('/school/library-files');
  const [subject, setSubject] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <div className="stack">
      <p className="muted no-margin">Upload the school’s documents once, and every AI feature in every class follows them.</p>
      {(Object.keys(LIB) as (keyof typeof LIB)[]).map((kind) => {
        const files = data.filter((f) => f.kind === kind);
        const add = (body: { name?: string; url: string }) => void a.run(async () => (await api('POST', '/school/library-files', { ...body, kind, subject: kind === 'curriculum' ? subject : '' }), reload()));
        return (
          <section key={kind} className="card">
            <h3>{LIB[kind].label}</h3>
            <p className="muted small">{LIB[kind].help}</p>
            {files.length > 0 && (
              <ul className="list">
                {files.map((f) => (
                  <FileRow key={f.id} f={f} canEdit onChange={reload} />
                ))}
              </ul>
            )}
            {kind === 'curriculum' && (
              <Field label="Subject" hint="Must match the class’s subject, such as Science. Students in those classes see quotes from it.">
                <input className="medium-input" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
            )}
            <AddFile accept={DOCS} maxMb={10} busy={a.busy} onFile={(name, url) => add({ name, url })} onLink={(url, name) => add({ url, name })} onError={a.setError} />
          </section>
        );
      })}
      <Err msg={a.error} />
    </div>
  );
}

/** The page an answer came from. */
export function SourcePage({ id, page }: { id: string; page: number }) {
  const { data, error } = useLoad<SourceFile & { classId: string | null; hasFile: boolean; text: { page: number; text: string }[] }>(`/sources/${id}`);
  const a = useAction();
  if (!data) return <Loading page error={error} />;
  const cur = data.text.find((p) => p.page === page) ?? data.text[0];
  const unit = data.unit.charAt(0).toUpperCase() + data.unit.slice(1);
  const open = () =>
    a.run(async () => {
      if (data.link) return void window.open(data.link, '_blank', 'noreferrer');
      const { url } = await api<{ url: string }>('GET', `/sources/${id}/file`);
      const blob = await (await fetch(url)).blob();
      window.open(`${URL.createObjectURL(blob)}#page=${cur?.page ?? 1}`, '_blank');
    });
  return (
    <div className="page source-page">
      <div className="row between wrap">
        <div>
          <h1>{data.name}</h1>
          <div className="muted">{cur ? `${unit} ${cur.page} of ${data.text.length}` : 'No text to show'}</div>
        </div>
        <div className="row">
          {data.classId && <button onClick={() => history.back()}>Back</button>}
          {data.hasFile && (
            <button className="primary" disabled={a.busy} onClick={open}>
              Open the original
            </button>
          )}
        </div>
      </div>
      <Err msg={a.error ?? data.note} />
      {cur && (
        <>
          <div className="card source-text">{cur.text || <span className="muted">This {data.unit} has no text.</span>}</div>
          <div className="row between">
            <button disabled={cur.page <= 1} onClick={() => go(`source/${id}/${cur.page - 1}`)}>
              Previous {data.unit}
            </button>
            <button disabled={cur.page >= data.text.length} onClick={() => go(`source/${id}/${cur.page + 1}`)}>
              Next {data.unit}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------- teacher: the class's "AI tutor" tab ----------
type AiLevelView = ClassAiLevel & { openWork: number };

/** The teacher picks how much AI this class gets. Until they do, the class follows what the school recommends. */
function AiLevelCard({ classId }: { classId: string }) {
  const { data, setData, error } = useLoad<AiLevelView>(`/classes/${classId}/ai-level`);
  const [picked, setPicked] = useState(false);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const save = (level: AiMode, openWork = false) =>
    a.run(async () => {
      setData({ ...data, level });
      // Picking the recommended level means following it, so it moves if the school changes its mind.
      const r = await api<AiLevelView>('PUT', `/classes/${classId}/ai-level`, { level: level === data.recommended ? null : level, openWork }).catch((e: unknown) => {
        setData(data);
        throw e;
      });
      setData(r);
      setPicked(!openWork);
    });
  return (
    <section className="card">
      <h3>AI in this class</h3>
      <p className="muted small">
        {!data.canChange
          ? 'The teacher of this class chooses this.'
          : data.own
            ? 'You chose this level for your class. New homework starts with it.'
            : 'This class follows your school’s recommendation. Pick another level to choose for yourself.'}
      </p>
      <div className="mode-pick" role="radiogroup" aria-label="AI level for this class">
        {(['off', 'hints', 'tutor', 'open'] as AiMode[]).map((m) => (
          <label key={m} className={data.level === m ? 'mode-opt tall active' : 'mode-opt tall'}>
            <input type="radio" name="ai-level" checked={data.level === m} disabled={a.busy || !data.canChange} onChange={() => save(m)} />
            <span>
              <strong>{AI_MODE_LABELS[m]}</strong>
              {data.recommended === m && <Badge tone="info">School recommends</Badge>}
              <span className="muted small block">{CLASS_MODE_HELP[m]}</span>
            </span>
          </label>
        ))}
      </div>
      {picked && data.openWork > 0 && (
        <p className="notice row between wrap">
          <span>
            {data.openWork} {data.openWork === 1 ? 'assignment that is still open keeps its' : 'assignments that are still open keep their'} old level.
          </span>
          <button disabled={a.busy} onClick={() => save(data.level, true)}>
            Change {data.openWork === 1 ? 'it' : 'them'} too
          </button>
        </p>
      )}
      <Err msg={a.error} />
    </section>
  );
}
const CLASS_MODE_HELP: Record<AiMode, string> = {
  off: 'Students can’t use the AI tutor on homework.',
  hints: 'Asks guiding questions and gives one small hint at a time.',
  tutor: 'Explains ideas with similar examples, never the assigned questions.',
  open: 'Students can use AI freely. You still see every message.',
};

export function ClassTutorTab({ classId }: { classId: string }) {
  return (
    <div className="stack">
      <AiLevelCard classId={classId} />
      <TutorStyleCard classId={classId} />
      <ClassSourcesCard classId={classId} canEdit />
      <PhoneFold title="Tutor characters">
        <CharactersCard classId={classId} />
      </PhoneFold>
      <PhoneFold title="Debates and role-plays">
        <ScenariosCard classId={classId} />
      </PhoneFold>
      <PhoneFold title="Reading levels">
        <ReadingLevelsCard classId={classId} />
      </PhoneFold>
    </div>
  );
}

function CharactersCard({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<{ characters: TutorCharacter[]; presets: Omit<TutorCharacter, 'id' | 'unit'>[]; units: string[] }>(`/classes/${classId}/characters`);
  const [edit, setEdit] = useState<{ unit: string; name: string; voice: string } | null>(null);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const save = (characters: Partial<TutorCharacter>[]) => a.run(async () => (await api('PUT', `/classes/${classId}/characters`, { characters }), setEdit(null), reload()));
  const rows = [...data.units, ''];
  return (
    <section className="card">
      <h3>Tutor characters</h3>
      <p className="muted small">Give the tutor a voice for each unit. It changes how the tutor talks, never its rules.</p>
      <ul className="list">
        {rows.map((unit) => {
          const c = data.characters.find((x) => x.unit === unit);
          return (
            <li key={unit} className="row between wrap">
              <span>
                <strong>{unit || (data.units.length ? 'Everything else' : 'Whole class')}</strong>
                <span className="muted small"> {c ? c.voice : 'The usual tutor'}</span>
              </span>
              <select
                className="auto-width"
                aria-label={`Character for ${unit || 'the class'}`}
                value={c ? (data.presets.some((p) => p.name === c.name) ? c.name : '__custom__') : ''}
                onChange={(e) => {
                  const rest = data.characters.filter((x) => x.unit !== unit);
                  const p = data.presets.find((x) => x.name === e.target.value);
                  if (e.target.value === '__custom__') setEdit({ unit, name: c?.name ?? '', voice: c?.voice ?? '' });
                  else void save(p ? [...rest, { ...p, unit }] : rest);
                }}
              >
                <option value="">Usual tutor</option>
                {data.presets.map((p) => (
                  <option key={p.name}>{p.name}</option>
                ))}
                <option value="__custom__">{c && !data.presets.some((p) => p.name === c.name) ? c.name : 'Write my own'}</option>
              </select>
            </li>
          );
        })}
      </ul>
      {edit && (
        <div className="card inset">
          <Field label="Name">
            <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Time traveller" />
          </Field>
          <Field label="How it talks">
            <textarea rows={2} value={edit.voice} onChange={(e) => setEdit({ ...edit, voice: e.target.value })} placeholder="Speaks as if visiting from the year 2300 and is amazed by simple things." />
          </Field>
          <div className="row">
            <button className="primary" disabled={a.busy || !edit.name.trim()} onClick={() => save([...data.characters.filter((x) => x.unit !== edit.unit), edit])}>
              Save
            </button>
            <button onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      <Err msg={a.error} />
    </section>
  );
}

const who = (s: Scenario) => s.character.replace(/^(A|An|The) /, (x) => x.toLowerCase());
const KIND: Record<Scenario['kind'], string> = { debate: 'Debate', interview: 'Interview', roleplay: 'Role-play' };
function ScenariosCard({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<{ scenarios: Scenario[]; starters: Omit<Scenario, 'id'>[] }>(`/classes/${classId}/scenarios`);
  const [f, setF] = useState<{ kind: Scenario['kind']; title: string; character: string; brief: string; points: string } | null>(null);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  const unused = data.starters.filter((s) => !data.scenarios.some((x) => x.title === s.title));
  return (
    <section className="card">
      <h3>Debates and role-plays</h3>
      <p className="muted small">Students argue a position, or interview a figure from history. The partner stays in character and still never does their work. You can read every chat in the Live monitor.</p>
      {data.scenarios.length > 0 && (
        <ul className="list">
          {data.scenarios.map((s) => (
            <li key={s.id} className="row between">
              <span>
                <Badge>{KIND[s.kind]}</Badge> <strong>{s.title}</strong> <span className="muted small">with {who(s)}</span>
              </span>
              <button className="link small danger" onClick={() => sure('Remove this activity? Students can’t open it any more.', 'Remove activity', () => a.run(async () => (await api('DELETE', `/scenarios/${s.id}`), reload())))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {f ? (
        <div className="card inset">
          <div className="form-grid">
            <label>
              Type
              <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Scenario['kind'] })}>
                {(Object.keys(KIND) as Scenario['kind'][]).map((k) => (
                  <option key={k} value={k}>
                    {KIND[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            </label>
            <label className="span2">
              Who the AI plays
              <input value={f.character} onChange={(e) => setF({ ...f, character: e.target.value })} placeholder="A debater who argues against zoos" />
            </label>
            <label className="span2">
              What it should do
              <textarea rows={2} value={f.brief} onChange={(e) => setF({ ...f, brief: e.target.value })} />
            </label>
            <label className="span2">
              Facts and arguments it should use, one per line
              <textarea rows={4} value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} />
            </label>
          </div>
          <div className="row mt">
            <button className="primary" disabled={a.busy || !f.title.trim() || !f.character.trim() || !f.brief.trim()} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/scenarios`, f), setF(null), reload()))}>
              Add to class
            </button>
            <button onClick={() => setF(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="chips-row">
          {unused.map((s) => (
            <button key={s.title} className="small" onClick={() => setF({ ...s, points: s.points.join('\n') })}>
              {s.title}
            </button>
          ))}
          <button className="small" onClick={() => setF({ kind: 'debate', title: '', character: '', brief: '', points: '' })}>
            Write my own
          </button>
        </div>
      )}
      <Err msg={a.error} />
    </section>
  );
}

const LEVEL: Record<ReadingLevel, string> = { easier: 'Easier to read', on: 'On level', stretch: 'Stretch' };
function ReadingLevelsCard({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<{ id: string; name: string; set: string; auto: ReadingLevel }[]>(`/classes/${classId}/reading-levels`);
  const a = useAction();
  if (!data) return <Loading error={error} />;
  return (
    <section className="card">
      <h3>Reading levels</h3>
      <p className="muted small">When an assignment has reading versions, each student gets the one that fits. “Automatic” follows their average in this class. Students never see a level name.</p>
      <div className="level-grid">
        {data.map((s) => (
          <label key={s.id} className="row between nowrap">
            <span>{s.name}</span>
            <select className="auto-width" value={s.set} onChange={(e) => void a.run(async () => (await api('PUT', `/classes/${classId}/reading-levels/${s.id}`, { level: e.target.value }), reload()))}>
              <option value="auto">Automatic: {LEVEL[s.auto].toLowerCase()}</option>
              {(Object.keys(LEVEL) as ReadingLevel[]).map((l) => (
                <option key={l} value={l}>
                  {LEVEL[l]}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <Err msg={a.error} />
    </section>
  );
}

/** On a saved assignment: three versions of its notes. */
export function ReadingVersionsCard({ assignmentId }: { assignmentId: string }) {
  const { data, error, reload } = useLoad<ReadingVersions & { original: string; students: Record<ReadingLevel, number>; builtIn: boolean }>(`/assignments/${assignmentId}/reading`);
  const [v, setV] = useState<ReadingVersions | null>(null);
  const [tab, setTab] = useState<ReadingLevel>('easier');
  const a = useAction();
  useEffect(() => setV(data ? { on: data.on, easier: data.easier, stretch: data.stretch } : null), [data]);
  if (!data || !v) return <Loading error={error} />;
  if (!data.original.trim()) return null;
  const made = !!(v.easier || v.stretch);
  const save = (next: ReadingVersions) => a.run(async () => (await api('PUT', `/assignments/${assignmentId}/reading`, next), reload()));
  return (
    <section className="card">
      <div className="row between wrap">
        <h3 className="no-margin">Three reading levels</h3>
        {data.on ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}
      </div>
      <p className="muted small">
        The class notes at three levels, given to the right students automatically: {data.students.easier} easier, {data.students.on} on level, {data.students.stretch} stretch.
        {data.builtIn && ' Without your school’s AI connected, the built-in version only shortens sentences and swaps hard words.'}
      </p>
      {made && (
        <>
          <div className="seg" role="tablist">
            {(Object.keys(LEVEL) as ReadingLevel[]).map((l) => (
              <button key={l} role="tab" aria-selected={tab === l} className={tab === l ? 'active' : ''} onClick={() => setTab(l)}>
                {LEVEL[l]}
              </button>
            ))}
          </div>
          {tab === 'on' ? <div className="reading-orig"><Md text={data.original} /></div> : <textarea rows={9} aria-label={LEVEL[tab]} value={v[tab]} onChange={(e) => setV({ ...v, [tab]: e.target.value })} />}
        </>
      )}
      <div className="row mt">
        <button className={made ? '' : 'primary'} disabled={a.busy} onClick={() => a.run(async () => setV({ ...(await api<{ easier: string; stretch: string }>('POST', `/assignments/${assignmentId}/reading/draft`)), on: v.on }))}>
          {a.busy ? 'Writing…' : made ? 'Write them again' : 'Write the two other versions'}
        </button>
        {made && (
          <button className="primary" disabled={a.busy} onClick={() => save({ ...v, on: true })}>
            {data.on ? 'Save changes' : 'Give these to students'}
          </button>
        )}
        {data.on && (
          <button className="link" onClick={() => save({ ...v, on: false })}>
            Turn off
          </button>
        )}
      </div>
      <Err msg={a.error} />
    </section>
  );
}
const NEUTRAL: Record<ReadingLevel, string> = { easier: 'Shorter sentences', on: 'Class version', stretch: 'More depth' };
/** The student's notes, with a way to pick another version. No level is named. */
export function ReadingNotes({ assignmentId, text, level }: { assignmentId: string; text: string; level?: ReadingLevel }) {
  const [cur, setCur] = useState({ text, level });
  const a = useAction();
  useEffect(() => setCur({ text, level }), [text, level]);
  return (
    <details className="card" open={!!level}>
      <summary>Class notes for this assignment</summary>
      {level && (
        <label className="row small mt">
          Version
          <select
            className="auto-width"
            value={cur.level}
            onChange={(e) => {
              const l = e.target.value;
              void a.run(async () => setCur(await api('GET', `/assignments/${assignmentId}/my-reading?level=${l}`)));
            }}
          >
            {(Object.keys(NEUTRAL) as ReadingLevel[]).map((l) => (
              <option key={l} value={l}>
                {NEUTRAL[l]}
              </option>
            ))}
          </select>
        </label>
      )}
      <Md text={cur.text} />
      <Err msg={a.error} />
    </details>
  );
}

// ---------- student: Learn tab ----------
export function LearnTab({ classId }: { classId: string }) {
  return (
    <div className="stack">
      <ShowMeCard classId={classId} />
      <PartnersCard classId={classId} />
      <ClassSourcesCard classId={classId} canEdit={false} />
    </div>
  );
}

function ShowMeCard({ classId }: { classId: string }) {
  const { data, error } = useLoad<{ topics: { id: string; label: string; done: boolean }[]; anyTopic: boolean }>(`/classes/${classId}/show-me`);
  const [run, setRun] = useState<ShowMeView | null>(null);
  const [own, setOwn] = useState('');
  const a = useAction();
  if (!data) return <Loading error={error} />;
  if (run) return <ShowMeRun key={run.id} first={run} onClose={() => setRun(null)} />;
  const start = (topic: string) => a.run(async () => setRun(await api<ShowMeView>('POST', `/classes/${classId}/show-me`, { topic })));
  if (!data.topics.length && !data.anyTopic) return null;
  return (
    <section className="card">
      <h3>Show me, don’t tell me</h3>
      <p className="muted small">See one worked all the way through. Then do the last step yourself, then the last two, until you do the whole thing. New numbers every time.</p>
      <div className="chips-row">
        {data.topics.map((t) => (
          <button key={t.id} disabled={a.busy} onClick={() => start(t.id)}>
            {t.label} {t.done && <Badge tone="good">Done</Badge>}
          </button>
        ))}
      </div>
      {data.anyTopic && (
        <form className="row mt" onSubmit={(e) => (e.preventDefault(), void start(own))}>
          <input aria-label="Or name another skill" placeholder="Or name another skill" value={own} onChange={(e) => setOwn(e.target.value)} />
          <button disabled={a.busy || !own.trim()}>Show me</button>
        </form>
      )}
      <Err msg={a.error} />
    </section>
  );
}
function ShowMeRun({ first, onClose }: { first: ShowMeView; onClose: () => void }) {
  const [v, setV] = useState(first);
  const [ans, setAns] = useState<string[]>([]);
  const [right, setRight] = useState<boolean[]>([]);
  const [shown, setShown] = useState<{ problem: string; steps: { say: string; work: string }[] } | null>(null);
  const a = useAction();
  const next = (reveal = false) =>
    a.run(async () => {
      const out = await api<{ view: ShowMeView; right: boolean[]; shown?: typeof shown }>('POST', `/show-me/${v.id}/next`, { answers: ans, reveal });
      const moved = out.view.round !== v.round || out.view.done;
      setV(out.view);
      setShown(out.shown ?? null);
      setRight(moved ? [] : out.right);
      if (moved) setAns([]);
    });
  const n = v.steps.length;
  return (
    <section className="card show-me">
      <div className="row between">
        <h3 className="no-margin">{v.label}</h3>
        <button className="link" onClick={onClose}>
          {v.done ? 'Pick another' : 'Stop'}
        </button>
      </div>
      <div className="fade-meter" aria-label={`You do ${v.hidden} of ${n} steps`}>
        {v.steps.map((_, i) => (
          <span key={i} className={i >= n - v.hidden || v.done ? 'mine' : ''} />
        ))}
        <span className="muted small">{v.done ? 'You did it all yourself' : v.hidden === 0 ? 'Read this one' : v.hidden >= n ? 'All yours' : `You do the last ${v.hidden === 1 ? 'step' : `${v.hidden} steps`}`}</span>
      </div>
      {shown && (
        <div className="notice">
          <strong>Here is how that one goes.</strong> {shown.problem}
          <ol>
            {shown.steps.map((s, i) => (
              <li key={i}>
                {s.say} <strong>{s.work}</strong>
              </li>
            ))}
          </ol>
          Now try it with new numbers.
        </div>
      )}
      <div className="show-problem">
        <Md text={v.problem} />
      </div>
      <ol className="show-steps">
        {v.steps.map((s, i) => (
          <li key={i} className={s.work === null ? (right.length ? (right[i] ? 'right' : 'wrong') : 'mine') : ''}>
            <div>{s.say}</div>
            {s.work !== null ? (
              <div className="show-work">{s.work}</div>
            ) : (
              <div className="row">
                <input aria-label={`Your step ${i + 1}`} value={ans[i] ?? ''} onChange={(e) => setAns(Array.from({ length: n }, (_, j) => (j === i ? e.target.value : (ans[j] ?? ''))))} onKeyDown={(e) => e.key === 'Enter' && void next()} />
                {right.length > 0 && <Badge tone={right[i] ? 'good' : 'bad'}>{right[i] ? 'Yes' : 'Not yet'}</Badge>}
              </div>
            )}
          </li>
        ))}
      </ol>
      {v.done ? (
        <div className="alert good">You can do this one on your own now. Nice work.</div>
      ) : (
        <div className="row">
          <button className="primary" disabled={a.busy} onClick={() => next()}>
            {v.hidden === 0 ? 'I get it. Hide the last step' : 'Check my steps'}
          </button>
          {v.tries >= 2 && (
            <button disabled={a.busy} onClick={() => next(true)}>
              Show me how, then give me a new one
            </button>
          )}
        </div>
      )}
      <Err msg={a.error} />
    </section>
  );
}

function PartnersCard({ classId }: { classId: string }) {
  const { data, error } = useLoad<{ scenarios: Scenario[] }>(`/classes/${classId}/scenarios`);
  if (!data) return <Loading error={error} />;
  if (!data.scenarios.length) return null;
  return (
    <section className="card">
      <h3>Debate and role-play</h3>
      <p className="muted small">Practise an argument or interview someone from history.</p>
      <div className="grid cards partner-grid">
        {data.scenarios.map((s) => (
          <a key={s.id} className="card partner" href={`#/partner/${classId}/${s.id}`}>
            <Badge>{KIND[s.kind]}</Badge>
            <strong>{s.title}</strong>
            <span className="muted small">with {who(s)}</span>
          </a>
        ))}
      </div>
    </section>
  );
}
export function PartnerPage({ classId, scenarioId }: { classId: string; scenarioId: string }) {
  const { data, error } = useLoad<{ scenarios: Scenario[] }>(`/classes/${classId}/scenarios`);
  const [n, setN] = useState(0);
  const a = useAction();
  const s = data?.scenarios.find((x) => x.id === scenarioId);
  if (!s) return <Loading page error={error ?? (data ? 'Your teacher removed this activity.' : null)} />;
  return (
    <div className="page">
      <div className="row between wrap">
        <div>
          <h1>{s.title}</h1>
          <div className="muted">
            {KIND[s.kind]} with {who(s)}
          </div>
        </div>
        <div className="row">
          <button onClick={() => go(`class/${classId}/learn`)}>Back to class</button>
          <button disabled={a.busy} onClick={() => a.run(async () => (await api('POST', '/ai/sessions', { scenarioId, restart: true }), setN(n + 1)))}>
            Start over
          </button>
        </div>
      </div>
      <Err msg={a.error} />
      <div className="narrow mt">
        <TutorPanel key={n} assignmentId={null} scenario={s} />
        {s.kind === 'interview' && <p className="muted small">This is an AI playing a part, not the real person. Check facts in another source before you use them.</p>}
      </div>
    </div>
  );
}

// ---------- revise and resubmit ----------
const COUNT: Record<ResubmitPolicy['count'], string> = { best: 'The better mark counts', latest: 'The new mark replaces the old one', average: 'The average of the two', cap: 'The new mark, up to a limit' };
export function ResubmitFields({ value: p, onChange, hasDue }: { value: ResubmitPolicy; onChange: (p: ResubmitPolicy) => void; hasDue: boolean }) {
  return (
    <div className="resubmit">
      <label className="check thinking-toggle">
        <input type="checkbox" checked={p.on} onChange={(e) => onChange({ ...p, on: e.target.checked })} />
        <span>
          <strong>Revise and resubmit.</strong> <span className="muted">Students can fix this after they see your feedback. Every version is kept.</span>
        </span>
      </label>
      {p.on && (
        <>
          <div className="row wrap end">
            <Field label="Days after the due date">
              <input className="small-input" type="number" min={1} max={60} value={p.days} onChange={(e) => onChange({ ...p, days: Number(e.target.value) })} />
            </Field>
            <Field label="Revisions each">
              <input className="small-input" type="number" min={1} max={10} value={p.tries} onChange={(e) => onChange({ ...p, tries: Number(e.target.value) })} />
            </Field>
            <Field label="How the mark counts">
              <select value={p.count} onChange={(e) => onChange({ ...p, count: e.target.value as ResubmitPolicy['count'] })}>
                {(Object.keys(COUNT) as ResubmitPolicy['count'][]).map((k) => (
                  <option key={k} value={k}>
                    {COUNT[k]}
                  </option>
                ))}
              </select>
            </Field>
            {p.count === 'cap' && (
              <Field label="Up to %">
                <input className="small-input" type="number" min={1} max={100} value={p.cap} onChange={(e) => onChange({ ...p, cap: Number(e.target.value) })} />
              </Field>
            )}
          </div>
          <p className={hasDue ? 'muted small' : 'warn-text small'}>{hasDue ? 'Correct answers stay hidden from everyone until the time to revise is over.' : 'Set a due date to turn this on for students.'}</p>
        </>
      )}
    </div>
  );
}
/** The student's side: what is allowed, and the button. */
export function ReviseCard({ assignmentId, revise: r, percent, onChange }: { assignmentId: string; revise: NonNullable<StudentAssignment['revise']>; percent: number | null; onChange: () => void }) {
  const a = useAction();
  if (r.revising)
    return (
      <div className="notice row between wrap">
        <span>
          <strong>You are revising.</strong> Your mark of {pct(percent)} stands until you hand this in. {r.rule} Hand in by {noStop(fmtDate(r.until))}.
        </span>
        <button className="small" disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/assignments/${assignmentId}/revise/cancel`), onChange()))}>
          Keep my old version
        </button>
        <Err msg={a.error} />
      </div>
    );
  if (!r.open) return null;
  return (
    <div className="card revise-card">
      <div className="row between wrap">
        <div>
          <strong>You can revise this</strong>
          <div className="muted small">
            Use the feedback, fix your answers and hand it in again by {noStop(fmtDate(r.until))}. {r.rule} {r.left} revision{r.left === 1 ? '' : 's'} left.
          </div>
        </div>
        <button className="primary" disabled={a.busy} onClick={() => a.run(async () => (await api('POST', `/assignments/${assignmentId}/revise`), onChange()))}>
          Revise my work
        </button>
      </div>
      <Err msg={a.error} />
    </div>
  );
}
/** Earlier versions beside the current answers. */
export function VersionsCard({ path, questions, answers }: { path: string; questions: { id: string; prompt: string }[]; answers: Record<string, string> }) {
  const { data } = useLoad<WorkVersion[]>(path);
  if (!data?.length) return null;
  const all = [...data.map((v) => ({ label: `Version ${v.n}`, sub: pct(v.percent), answers: v.answers, comment: v.comment })), { label: 'Now', sub: '', answers, comment: '' }];
  const changed = questions.filter((q) => new Set(all.map((v) => (v.answers[q.id] ?? '').trim())).size > 1);
  return (
    <details className="card">
      <summary>
        Earlier versions ({data.length}), {changed.length} answer{changed.length === 1 ? '' : 's'} changed
      </summary>
      {changed.map((q) => (
        <div key={q.id} className="version-q">
          <Md text={q.prompt} />
          <div className="version-cols">
            {all.map((v) => (
              <div key={v.label}>
                <div className="muted small">
                  {v.label} {v.sub && `(${v.sub})`}
                </div>
                <div className="version-a">{v.answers[q.id]?.trim() || <span className="muted">Blank</span>}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
      {data.map((v) => v.comment && <p key={v.n} className="small"><strong>Feedback on version {v.n}:</strong> {v.comment}</p>)}
    </details>
  );
}
