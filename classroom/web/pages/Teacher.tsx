import { ResetPassword } from './Account';
import { ProjectsTab } from './Together';
import { FlashcardsTeacherTab } from './Growth';
import { ClassTutorTab } from './AiLearning';
import { RoomTab } from './LiveClass';
import { ClassSettingsTab, ExportMenu } from './TeacherTime';
import { RosterImport } from './Roster';
import { MarksTab } from './Marks';
import { GroupsTab } from './Study';
import { useState } from 'react';
import { AI_MODE_LABELS, type Assignment, type ChatMessage, type LiveSession } from '../../shared';
import { ago, api, fmtDate, go, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, GroupedTabs, Loading, type TabGroup, RowMore, Table, Tabs, pct, sure, tone, useAction, usePhone, students } from '../ui';
import { ChatLog } from './Chat';
import { Stream } from './Stream';
import { ClassSkillsTab } from './Learning';
import { UnitPlannerTab } from './TeacherTools';
import { AttendanceTab, LessonsTab, SubTodayTab, TeachersCard } from './Daily';
import { AccommodationList, describeAcc, useClassAccommodations } from './Supports';

interface ClassDetail {
  id: string;
  name: string;
  subject: string;
  joinCode: string;
  teacherName: string;
  students: { id: string; name: string; email: string; group: string }[];
  myRole?: 'owner' | 'co' | 'sub';
}

const CLASS_TABS: TabGroup[] = [
  { id: 'posts', label: 'Posts', tabs: [{ id: 'stream', label: 'Posts' }] },
  {
    id: 'work',
    label: 'Assignments',
    tabs: [
      { id: 'assignments', label: 'All assignments' },
      { id: 'planner', label: 'Unit planner' },
      { id: 'auto', label: 'Auto-assign' },
      { id: 'projects', label: 'Group projects' },
    ],
  },
  {
    id: 'marks-area',
    label: 'Marks',
    tabs: [
      { id: 'grades', label: 'Gradebook' },
      { id: 'marks', label: 'Term marks' },
      { id: 'skills', label: 'Skills' },
    ],
  },
  {
    id: 'day',
    label: 'In class',
    tabs: [
      { id: 'attendance', label: 'Attendance' },
      { id: 'lessons', label: 'Lesson plans' },
      { id: 'room', label: 'Quiz, seating and groups' },
    ],
  },
  {
    id: 'ai',
    label: 'AI tutor',
    tabs: [
      { id: 'live', label: 'Live monitor' },
      { id: 'tutor', label: 'Tutor setup' },
    ],
  },
  {
    id: 'people',
    label: 'Students',
    tabs: [
      { id: 'students', label: 'Class list' },
      { id: 'groups', label: 'Study groups', part: 'studyGroups' },
      { id: 'flashcards', label: 'Flashcards and challenges' },
    ],
  },
  { id: 'settings-area', label: 'Settings', tabs: [{ id: 'settings', label: 'Settings' }] },
];

export function TeacherClassPage({ classId, tab: asked, extra }: { classId: string; tab: string; extra?: string }) {
  const tab = CLASS_TABS.some((g) => g.tabs.some((t) => t.id === asked)) ? asked : 'stream';
  const k = useLoad<ClassDetail>(`/classes/${classId}`);
  const [safety, setSafety] = useState<string | null>(null);
  useEvents((ev, d) => {
    if (ev === 'safety' && d.classId === classId) setSafety(`${String(d.studentName)} wrote something that may mean they are at risk. Open Live monitor now.`);
  });
  if (!k.data) return <Loading page error={k.error} />;
  if (k.data.myRole === 'sub') {
    const t = tab === 'attendance' ? 'attendance' : 'today';
    return (
      <div className="page">
        <h1>{k.data.name}</h1>
        <div className="muted">
          {k.data.subject} · {students(k.data.students.length)} · covering for {k.data.teacherName}
        </div>
        <Tabs active={t} onChange={(x) => go(`class/${classId}/${x}`)} tabs={[{ id: 'today', label: 'Today' }, { id: 'attendance', label: 'Attendance' }]} />
        {t === 'today' && (
          <>
            <SubTodayTab classId={classId} />
            <AccommodationList classId={classId} />
          </>
        )}
        {t === 'attendance' && <AttendanceTab classId={classId} />}
      </div>
    );
  }
  return (
    <div className="page">
      <div className="row between">
        <div>
          <h1>{k.data.name}</h1>
          <div className="muted">
            {k.data.subject} · {students(k.data.students.length)} · class code <code className="code">{k.data.joinCode}</code>
          </div>
        </div>
        <div className="row">
          <ExportMenu classId={classId} />
          <button className={tab === 'assignments' ? 'primary' : ''} onClick={() => go(`new-assignment/${classId}`)}>
            New assignment
          </button>
        </div>
      </div>
      {safety && (
        <div className="alert bad" role="alert">
          {safety}{' '}
          <button className="link" onClick={() => (setSafety(null), go(`class/${classId}/live`))}>
            Go to Live monitor
          </button>
        </div>
      )}
      <GroupedTabs active={tab} onChange={(t) => go(`class/${classId}/${t}`)} groups={CLASS_TABS} />
      {tab === 'stream' && <Stream classId={classId} canPost />}
      {tab === 'assignments' && <AssignmentsTab classId={classId} />}
      {tab === 'auto' && <RulesTab classId={classId} />}
      {tab === 'tutor' && <ClassTutorTab key={classId} classId={classId} />}
      {tab === 'projects' && <ProjectsTab classId={classId} staff />}
      {tab === 'room' && <RoomTab key={classId} classId={classId} />}
      {tab === 'settings' && <ClassSettingsTab key={classId} classId={classId} name={k.data.name} />}
      {tab === 'live' && (
        <LiveTab classId={classId} initial={extra ?? null} />
      )}
      {tab === 'grades' && <Gradebook classId={classId} />}
      {tab === 'marks' && <MarksTab classId={classId} />}
      {tab === 'skills' && <ClassSkillsTab classId={classId} />}
      {tab === 'planner' && <UnitPlannerTab classId={classId} />}
      {tab === 'groups' && <GroupsTab classId={classId} staff />}
      {tab === 'flashcards' && <FlashcardsTeacherTab classId={classId} />}
      {tab === 'attendance' && <AttendanceTab classId={classId} />}
      {tab === 'lessons' && <LessonsTab classId={classId} />}
      {tab === 'students' && (
        <>
          <StudentsTab k={k.data} reload={k.reload} />
          <TeachersCard classId={classId} canManage={k.data.myRole !== 'co'} />
        </>
      )}
    </div>
  );
}

type AssignmentRow = Assignment & { assigned: number; submitted: number };

function AssignmentsTab({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<AssignmentRow[]>(`/classes/${classId}/assignments`);
  useEvents((ev) => ev === 'submitted' && reload());
  const a = useAction();
  if (!data) return <Loading error={error} />;
  if (!data.length) return <Empty>No assignments yet. Click New assignment to make one.</Empty>;
  return (
    <div className="table-wrap">
      <Err msg={a.error} />
      <Table>
        <thead>
          <tr>
            <th>Title</th>
            <th className="phone-hide">Type</th>
            <th className="phone-hide tablet-hide">AI</th>
            <th className="phone-hide">Due</th>
            <th>Status</th>
            <th className="phone-hide">Submitted</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.map((x) => (
            <tr key={x.id}>
              <td>
                <a href={`#/assignment/${x.id}`}>{x.title}</a>
                <span className="phone-only muted">{[x.dueAt && `Due ${fmtDate(x.dueAt)}`, x.status === 'published' && `${x.submitted} of ${x.assigned} submitted`, x.targetGroup && (x.targetGroup === '__individual__' ? 'auto-assigned' : `group ${x.targetGroup}`)].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="cap phone-hide">{x.kind}</td>
              <td className="nowrap phone-hide tablet-hide">{AI_MODE_LABELS[x.aiMode]}</td>
              <td className="nowrap phone-hide">{fmtDate(x.dueAt) || '–'}</td>
              <td className="main">
                {x.status === 'published' ? <Badge tone="good">Posted</Badge> : x.status === 'template' ? <Badge tone="info">Template</Badge> : x.publishAt ? <Badge tone="info">Posts {fmtDate(x.publishAt)}</Badge> : <Badge>Draft</Badge>}
                {x.targetGroup && <span className="phone-hide"><Badge>{x.targetGroup === '__individual__' ? 'Auto-assigned' : `Group ${x.targetGroup}`}</Badge></span>}
              </td>
              <td className="nowrap phone-hide">{x.status === 'published' ? `${x.submitted} / ${x.assigned}` : '–'}</td>
              <td className="phone-hide">
                <div className="row">
                  <a href={`#/assignment/${x.id}/edit`} aria-label={`Edit ${x.title}`}>
                    Edit
                  </a>
                  {x.status === 'draft' && (
                    <button className="link" aria-label={`Post ${x.title}`} onClick={() => a.run(async () => (await api('POST', `/assignments/${x.id}/publish`), reload()))}>
                      Post
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
interface Rule {
  id: string;
  kind: 'weekly' | 'score_below';
  templateTitle: string;
  targetGroup: string;
  weekday: number | null;
  time: string | null;
  dueDays: number;
  sourceTitle: string | null;
  threshold: number | null;
  active: boolean;
  lastRunAt: string | null;
}

const clock = (hhmm: string | null) => new Date(`2026-01-01T${hhmm ?? '00:00'}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function RulesTab({ classId }: { classId: string }) {
  const rules = useLoad<Rule[]>(`/classes/${classId}/rules`);
  const assignments = useLoad<AssignmentRow[]>(`/classes/${classId}/assignments`);
  const [f, setF] = useState({ kind: 'weekly', templateId: '', weekday: 1, time: '08:00', dueDays: 7, targetGroup: '', sourceAssignmentId: '', threshold: 70 });
  const a = useAction();
  const all = assignments.data ?? [];
  const templates = all.filter((x) => x.status === 'template' || x.status === 'draft');
  const posted = all.filter((x) => x.status === 'published');
  return (
    <div>
      <p className="muted">
        Rules post work for you. A weekly rule posts a copy of a template every week. A score rule gives extra practice to any student who scores under a mark you choose.
      </p>
      <Err msg={rules.error} />
      {(rules.data ?? []).map((r) => (
        <div key={r.id} className="card row between">
          <div>
            {r.kind === 'weekly' ? (
              <>
                Every <strong>{DAYS[r.weekday ?? 0]}</strong> at {clock(r.time)}, post <strong>{r.templateTitle}</strong> to {r.targetGroup ? `group ${r.targetGroup}` : 'the whole class'}, due in {r.dueDays} days.
              </>
            ) : (
              <>
                If a student scores under <strong>{r.threshold}%</strong> on <strong>{r.sourceTitle}</strong>, assign <strong>{r.templateTitle}</strong> to them, due in {r.dueDays} days.
              </>
            )}
            <div className="muted small">{r.lastRunAt ? `Last posted ${ago(r.lastRunAt)}` : 'Not run yet'}</div>
          </div>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={r.active} onChange={(e) => a.run(async () => (await api('PUT', `/rules/${r.id}`, { active: e.target.checked }), rules.reload()))} /> On
            </label>
            {r.kind === 'weekly' && (
              <button onClick={() => a.run(async () => (await api('POST', `/rules/${r.id}/run`), rules.reload(), assignments.reload()))}>Post now</button>
            )}
            <button className="link danger" onClick={() => sure('Delete this rule? Work it already posted stays.', 'Delete rule', () => a.run(async () => (await api('DELETE', `/rules/${r.id}`), rules.reload())))}>
              Delete
            </button>
          </div>
        </div>
      ))}
      <div className="card">
        <h3>Add a rule</h3>
        {templates.length === 0 ? (
          <p className="muted">First make an assignment and choose "Save as template". Templates are not posted until a rule posts them.</p>
        ) : (
          <div className="form-grid">
            <label>
              Kind
              <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                <option value="weekly">Post every week</option>
                <option value="score_below">Extra practice after a low score</option>
              </select>
            </label>
            <label>
              Assignment to post
              <select value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })}>
                <option value="">Choose…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            {f.kind === 'weekly' ? (
              <>
                <label>
                  Day
                  <select value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })}>
                    {DAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Time
                  <input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} />
                </label>
                <label>
                  Group (blank for whole class)
                  <input value={f.targetGroup} onChange={(e) => setF({ ...f, targetGroup: e.target.value })} />
                </label>
              </>
            ) : (
              <>
                <label>
                  After this assignment
                  <select value={f.sourceAssignmentId} onChange={(e) => setF({ ...f, sourceAssignmentId: e.target.value })}>
                    <option value="">Choose…</option>
                    {posted.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Score under (%)
                  <input type="number" min={1} max={100} value={f.threshold} onChange={(e) => setF({ ...f, threshold: Number(e.target.value) })} />
                </label>
              </>
            )}
            <label>
              Due after (days)
              <input type="number" min={0} max={60} value={f.dueDays} onChange={(e) => setF({ ...f, dueDays: Number(e.target.value) })} />
            </label>
          </div>
        )}
        <Err msg={a.error} />
        {templates.length > 0 && (
          <button className="primary" disabled={!f.templateId || a.busy} onClick={() => a.run(async () => (await api('POST', `/classes/${classId}/rules`, f), rules.reload()))}>
            Add rule
          </button>
        )}
      </div>
    </div>
  );
}

function LiveTab({ classId, initial }: { classId: string; initial: string | null }) {
  const live = useLoad<LiveSession[]>(`/classes/${classId}/live`);
  const [open, setOpen] = useState<string | null>(initial);
  const [all, setAll] = useState(false);
  const [n, setN] = useState(0);
  useEvents((ev, d) => {
    if ((ev === 'ai.message' || ev === 'safety') && d.classId === classId) {
      live.reload();
      setN((x) => x + 1);
    }
  });
  const list = live.data ?? [];
  const current = list.find((s) => s.sessionId === open) ?? null;
  // The list is sorted with flagged and recent chats first, so the rest can wait behind a button.
  const shown = all ? list : list.slice(0, 12);
  return (
    <div className={current ? 'split picked' : 'split'}>
      <div className="split-left">
        <p className="muted small">Updates live. Sessions with flags are on top.</p>
        <Err msg={live.error} />
        {list.length === 0 && <Empty>No AI chats yet in this class.</Empty>}
        {shown.map((s) => {
          const fresh = Date.now() - Date.parse(s.lastActiveAt) < 5 * 60_000;
          return (
            <button key={s.sessionId} className={open === s.sessionId ? 'session active' : 'session'} onClick={() => setOpen(s.sessionId)}>
              <div className="row between">
                <strong>{s.studentName}</strong>
                <span className="row">
                  {fresh && <span className="dot" title="Active in the last 5 minutes" />}
                  {s.flagCount > 0 && <Badge tone="bad">{s.flagCount === 1 ? '1 flag' : `${s.flagCount} flags`}</Badge>}
                  {s.paused && <Badge tone="warn">Paused</Badge>}
                </span>
              </div>
              <div className="muted small">
                {s.assignmentTitle} · {s.messageCount} messages · {ago(s.lastActiveAt)}
              </div>
              <div className="small clip">{s.lastMessage}</div>
            </button>
          );
        })}
        {shown.length < list.length && (
          <button className="link" onClick={() => setAll(true)}>
            Show all {list.length} chats
          </button>
        )}
      </div>
      <div className="split-right">
        {current && (
          <button className="link split-back" onClick={() => setOpen(null)}>
            Back to all chats
          </button>
        )}
        {current ? <LiveChat key={current.sessionId} s={current} refresh={n} onChanged={live.reload} /> : <Empty>Pick a student to read their chat.</Empty>}
      </div>
    </div>
  );
}

function LiveChat({ s, refresh, onChanged }: { s: LiveSession; refresh: number; onChanged: () => void }) {
  const chat = useLoad<{ messages: ChatMessage[]; paused: boolean; remaining: number }>(`/ai/sessions/${s.sessionId}`, [refresh]);
  const [nudge, setNudge] = useState('');
  const a = useAction();
  return (
    <div className="card live-chat">
      <div className="row between">
        <div>
          <h3>{s.studentName}</h3>
          <div className="muted small">
            {s.assignmentTitle} · {chat.data?.remaining ?? '–'} messages left
          </div>
        </div>
        <button
          className={s.paused ? 'primary' : ''}
          onClick={() => a.run(async () => (await api('POST', `/ai/sessions/${s.sessionId}/pause`, { paused: !s.paused }), onChanged(), chat.reload()))}
        >
          {s.paused ? 'Turn AI back on' : 'Pause AI for this student'}
        </button>
      </div>
      <ChatLog messages={chat.data?.messages ?? []} viewer="teacher" />
      <div className="row">
        <input aria-label="Send a note to the student" placeholder="Send a note to the student" value={nudge} onChange={(e) => setNudge(e.target.value)} />
        <button
          disabled={!nudge.trim() || a.busy}
          onClick={() =>
            a.run(async () => {
              await api('POST', `/ai/sessions/${s.sessionId}/nudge`, { content: nudge });
              setNudge('');
              chat.reload();
            })
          }
        >
          Send
        </button>
      </div>
      <Err msg={a.error ?? chat.error} />
    </div>
  );
}

type Stats = { average: number | null; aiAverage: number | null; missing: number; toReview: number; submitted: number; assigned: number; late: number };
interface Book {
  students: { id: string; name: string; group: string }[];
  assignments: { id: string; title: string; kind: string; dueAt: string | null; aiMode: string }[];
  cells: Record<string, Record<string, { state: string; percent: number | null; aiScore: number | null; needsReview: boolean; submissionId: string | null; late: boolean }>>;
  studentStats: Record<string, Stats>;
  assignmentStats: Record<string, Stats>;
  classStats: Stats;
}

function Gradebook({ classId }: { classId: string }) {
  const { data, error, reload } = useLoad<Book>(`/classes/${classId}/gradebook`);
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  const [show, setShow] = useState<'final' | 'ai'>('final');
  const [picked, setPicked] = useState<string[]>([]);
  const phone = usePhone();
  useEvents((ev) => ev === 'submitted' && reload());
  if (!data) return <Loading error={error} />;
  if (!data.assignments.length) return <Empty>Post an assignment to start the gradebook.</Empty>;
  const groups = [...new Set(data.students.map((s) => s.group).filter(Boolean))].sort();
  const students = data.students.filter((s) => (!group || s.group === group) && s.name.toLowerCase().includes(q.toLowerCase()));
  const cs = data.classStats;
  return (
    <div>
      <div className="stats four">
        <div className="card stat">
          <div className="muted small">Class average</div>
          <div className="mid-num">{pct(cs.average)}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Average AI-use score</div>
          <div className="mid-num">{cs.aiAverage === null ? '–' : Math.round(cs.aiAverage)}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Overdue</div>
          <div className="mid-num">{cs.missing}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Waiting to grade</div>
          <div className="mid-num">{cs.toReview}</div>
        </div>
      </div>
      <div className="row wrap toolbar">
        <input aria-label="Find a student" className="search" placeholder="Find a student" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.length > 0 && (
          <select className="auto" aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                Group {g}
              </option>
            ))}
          </select>
        )}
        <select className="auto" aria-label="What to show" value={show} onChange={(e) => setShow(e.target.value as 'final' | 'ai')}>
          <option value="final">Show final grades</option>
          <option value="ai">Show AI-use scores</option>
        </select>
        <span className="muted small">{phone ? 'Open a student to see each grade.' : 'Click any cell to open, grade or edit that student’s work.'} Tick students to act on several at once.</span>
      </div>
      {picked.length > 0 && <BulkBar classId={classId} studentIds={picked} assignments={data.assignments} onDone={reload} onClear={() => setPicked([])} />}
      <div className="table-wrap">
        <Table fold className="gradebook">
          <thead>
            <tr>
              <th className="sticky-col">
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label="Select all students"
                    checked={students.length > 0 && students.every((s) => picked.includes(s.id))}
                    onChange={(e) => setPicked(e.target.checked ? students.map((s) => s.id) : [])}
                  />
                  Student
                </label>
              </th>
              <th>Average</th>
              {data.assignments.map((a) => (
                <th key={a.id} title={a.title} data-label={a.title}>
                  <a href={`#/assignment/${a.id}`}>{a.title}</a>
                  <div className="muted small normal">{a.dueAt ? new Date(a.dueAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {students.map((s) => {
              const st = data.studentStats[s.id]!;
              return (
                <tr key={s.id}>
                  <td className="sticky-col">
                    <label className="hit">
                      <input
                        type="checkbox"
                        className="row-pick"
                        aria-label={`Select ${s.name}`}
                        checked={picked.includes(s.id)}
                        onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))}
                      />
                    </label>
                    <span>
                      <a href={`#/class/${classId}/student/${s.id}`}>{s.name}</a>
                      {s.group && <span className="muted small"> · {s.group}</span>}
                    </span>
                  </td>
                  <td className="main">
                    <span>
                      <strong>{show === 'ai' ? (st.aiAverage === null ? '–' : Math.round(st.aiAverage)) : pct(st.average)}</strong>
                      {st.missing > 0 && <span className="muted small late-count">{st.missing} overdue</span>}
                    </span>
                    <RowMore of={s.name} />
                  </td>
                  {data.assignments.map((a) => {
                    const c = data.cells[s.id]?.[a.id];
                    if (!c) return <td key={a.id} className="muted">·</td>;
                    const v = show === 'ai' ? c.aiScore : c.percent;
                    let label: React.ReactNode;
                    if (c.state === 'excused') label = <Badge tone="info">Excused</Badge>;
                    else if (c.state === 'submitted') label = c.needsReview ? <Badge tone="warn">Grade</Badge> : <Badge tone={show === 'ai' ? 'plain' : tone(v)}>{show === 'ai' ? (v === null ? 'No AI' : Math.round(v)) : pct(v)}</Badge>;
                    else label = <Badge tone={c.state === 'missing' ? 'bad' : 'plain'}>{c.state === 'started' ? 'In progress' : c.state === 'missing' ? 'Overdue' : 'Not started'}</Badge>;
                    return (
                      <td key={a.id} className="cell-link">
                        <a href={`#/work/${a.id}/${s.id}`} aria-label={`${s.name}, ${a.title}`}>
                          {label}
                          {c.late && <span className="late-dot" title="Submitted late" />}
                        </a>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            <tr className="avg-row">
              <td className="sticky-col">
                <strong>Assignment average</strong>
              </td>
              <td className="main">
                <RowMore of="assignment averages" />
              </td>
              {data.assignments.map((a) => {
                const st = data.assignmentStats[a.id]!;
                return (
                  <td key={a.id} className="avg-cell">
                    <strong>{show === 'ai' ? (st.aiAverage === null ? '–' : Math.round(st.aiAverage)) : pct(st.average)}</strong>
                    <div className="muted small">
                      {st.submitted}/{st.assigned} in
                    </div>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </Table>
      </div>
    </div>
  );
}

function StudentsTab({ k, reload }: { k: ClassDetail; reload: () => void }) {
  const book = useLoad<Book>(`/classes/${k.id}/gradebook`);
  const accs = useClassAccommodations(k.id);
  const [confirm, setConfirm] = useState<string | null>(null);
  const a = useAction();
  return (
    <div>
      <p className="muted">
        Students join with the class code <code className="code">{k.joinCode}</code>, or you can import your class list. Groups let you post work to part of the class. Click a name to see everything for that student.
      </p>
      <div className="roster-bar">
        <RosterImport classId={k.id} onDone={() => { reload(); book.reload(); }} />
      </div>
      <Err msg={a.error} />
      {k.students.length === 0 ? (
        <Empty>No students yet.</Empty>
      ) : (
        <div className="table-wrap">
          <Table fold>
            <thead>
              <tr>
                <th>Name</th>
                <th>Average</th>
                <th>AI use</th>
                <th>Submitted</th>
                <th>Overdue</th>
                <th>Group</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {k.students.map((s) => {
                const st = book.data?.studentStats[s.id];
                return (
                  <tr key={s.id}>
                    <td>
                      <a href={`#/class/${k.id}/student/${s.id}`}>
                        <strong>{s.name}</strong>
                      </a>
                      {accs.get(s.id) && (
                        <span title={[describeAcc(accs.get(s.id)!), accs.get(s.id)!.notes].filter(Boolean).join('. ')}>
                          {' '}
                          <Badge tone="info">Accommodations</Badge>
                        </span>
                      )}
                      <div className="muted small">{s.email}</div>
                    </td>
                    <td className="main">
                      {st ? <Badge tone={tone(st.average)}>{pct(st.average)}</Badge> : '–'}
                      <RowMore of={s.name} />
                    </td>
                    <td>{st?.aiAverage === null || !st ? '–' : Math.round(st.aiAverage)}</td>
                    <td>{st ? `${st.submitted} / ${st.assigned}` : '–'}</td>
                    <td>{st?.missing ? <Badge tone="bad">{st.missing}</Badge> : '0'}</td>
                    <td>
                      <input className="small-input" aria-label={`Group for ${s.name}`} defaultValue={s.group} onBlur={(e) => e.target.value !== s.group && a.run(async () => (await api('PUT', `/classes/${k.id}/students/${s.id}`, { group: e.target.value }), reload()))} />
                    </td>
                    <td>
                      <ResetPassword id={s.id} name={s.name} />{' '}
                      {confirm === s.id ? (
                        <span className="row">
                          <button className="danger" onClick={() => a.run(async () => (await api('DELETE', `/classes/${k.id}/students/${s.id}`), setConfirm(null), reload()))}>
                            Remove
                          </button>
                          <button onClick={() => setConfirm(null)}>Keep</button>
                        </span>
                      ) : (
                        <button className="link danger" onClick={() => setConfirm(s.id)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}

/** Acts on several students at once: extend, excuse or remind about one assignment. */
function BulkBar({ classId, studentIds, assignments, onDone, onClear }: { classId: string; studentIds: string[]; assignments: { id: string; title: string }[]; onDone: () => void; onClear: () => void }) {
  const [aid, setAid] = useState(assignments[assignments.length - 1]?.id ?? '');
  const [due, setDue] = useState('');
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const a = useAction();
  const run = (action: string, extra: Record<string, unknown>, label: string) =>
    a.run(async () => {
      const r = await api<{ done: number }>('POST', `/classes/${classId}/bulk`, { action, assignmentId: aid, studentIds, ...extra });
      setDone(`${label} for ${r.done} student${r.done === 1 ? '' : 's'}.`);
      onDone();
    });
  return (
    <div className="card bulk-bar">
      <div className="row wrap">
        <strong>{studentIds.length} selected</strong>
        <button className="link" onClick={onClear}>
          Clear
        </button>
        <select className="auto" value={aid} onChange={(e) => (setAid(e.target.value), setDone(null))} aria-label="Assignment">
          {assignments.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </div>
      <div className="bulk-actions">
        <div className="bulk-group">
          <span className="muted small">New due date</span>
          <div className="row tight">
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="New due date" />
            <button disabled={!due || a.busy} onClick={() => run('extend', { dueAt: new Date(due).toISOString() }, 'Extended')}>
              Extend
            </button>
            <button disabled={a.busy} onClick={() => run('excuse', {}, 'Excused')}>
              Excuse
            </button>
          </div>
        </div>
        <div className="bulk-group grow">
          <span className="muted small">Reminder</span>
          <div className="row tight">
            <input aria-label="Message (optional)" className="grow" placeholder="Message (optional)" value={msg} onChange={(e) => setMsg(e.target.value)} />
            <button disabled={a.busy} onClick={() => run('remind', { message: msg }, 'Reminder sent')}>
              Send reminder
            </button>
          </div>
        </div>
      </div>
      {done && <div className="alert bulk-done">{done}</div>}
      <Err msg={a.error} />
    </div>
  );
}
