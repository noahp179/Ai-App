import { AiPolicyBuilder, PaymentSettings, SyncTab } from './Community';
import { CounsellorSetting } from './Growth';
import { useEffect, useState } from 'react';
import type { AiUsageView, SchoolOverview } from '../../shared';
import { api, go, useLoad } from '../api';
import { Badge, Empty, Err, Field, GroupedTabs, Loading, type TabGroup, RowMore, Table, pct, tone, useAction } from '../ui';
import { MarksSettings } from './Marks';
import { SchoolAttendanceTab } from './Daily';
import { SchoolLibraryTab } from './AiLearning';
import { EmergencyTab, SchoolSurveysTab, SchoolTimetableTab, SchoolTrainingTab } from './SchoolLife';
import { SchoolFamiliesTab, SchoolLunchBusTab } from './Family';
import { SchoolVolunteerTab } from './StudentTools';
import { SchoolPassesTab } from './LiveClass';
import { QualityTab } from './Tutoring';
import { MessagesPage } from './Messages';
import { FindStudent, PeopleTab } from './People';

interface School {
  publicDemo?: boolean;
  name: string;
  teacherCode: string | null;
  isAdmin: boolean;
  ai: { provider: string; model: string; baseUrl: string; hasKey: boolean };
  providers: { id: string; label: string; needsKey: boolean; defaultModel: string }[];
  teachers: { id: string; name: string; email: string; role: string }[];
}

const SCHOOL_TABS: TabGroup[] = [
  { id: 'overview-area', label: 'Overview', tabs: [{ id: 'overview', label: 'Overview' }] },
  { id: 'people-area', label: 'People', tabs: [{ id: 'people', label: 'People' }] },
  {
    id: 'safety',
    label: 'Safety',
    tabs: [
      { id: 'attendance', label: 'Attendance' },
      { id: 'emergency', label: 'Emergency alerts' },
      { id: 'passes', label: 'Hall passes' },
      { id: 'messages', label: 'Message log' },
    ],
  },
  {
    id: 'families-area',
    label: 'Families',
    tabs: [
      { id: 'families', label: 'Parents and guardians' },
      { id: 'lunch-bus', label: 'Cafeteria and buses' },
      { id: 'volunteer', label: 'Volunteer hours' },
      { id: 'surveys', label: 'Surveys' },
    ],
  },
  {
    id: 'staff-area',
    label: 'Staff and timetable',
    tabs: [
      { id: 'timetable', label: 'Timetable' },
      { id: 'training', label: 'Staff training' },
    ],
  },
  {
    id: 'ai-area',
    label: 'AI',
    tabs: [
      { id: 'ai-policy', label: 'AI rules' },
      { id: 'ai-usage', label: 'Use and budget' },
      { id: 'quality', label: 'Tutor quality' },
      { id: 'ai-library', label: 'School documents' },
    ],
  },
  {
    id: 'setup',
    label: 'Settings',
    tabs: [
      { id: 'settings', label: 'School settings' },
      { id: 'sync', label: 'Class lists' },
      { id: 'sign-in', label: 'Sign-in' },
    ],
  },
];

export function SchoolPage({ isAdmin, tab, extra, meId }: { isAdmin: boolean; tab: string; extra?: string; meId: string }) {
  if (!isAdmin) return <SettingsPage />;
  const t = SCHOOL_TABS.some((g) => g.tabs.some((x) => x.id === tab)) ? tab : 'overview';
  return (
    <div className="page">
      <h1>{SCHOOL_TABS.flatMap((g) => g.tabs).find((x) => x.id === t)!.label}</h1>
      <GroupedTabs active={t} onChange={(x) => go(`school/${x}`)} groups={SCHOOL_TABS} />
      {t === 'overview' && <OverviewTab />}
      {t === 'people' && <PeopleTab key={extra} find={extra} />}
      {t === 'attendance' && <SchoolAttendanceTab />}
      {t === 'emergency' && <EmergencyTab />}
      {t === 'timetable' && <SchoolTimetableTab />}
      {t === 'surveys' && <SchoolSurveysTab />}
      {t === 'training' && <SchoolTrainingTab />}
      {t === 'families' && <SchoolFamiliesTab />}
      {t === 'lunch-bus' && <SchoolLunchBusTab />}
      {t === 'passes' && <SchoolPassesTab />}
      {t === 'volunteer' && <SchoolVolunteerTab isAdmin={isAdmin} />}
      {t === 'messages' && <MessagesPage threadId={extra} me={{ id: meId }} admin />}
      {t === 'ai-usage' && <AiUsageTab />}
      {t === 'ai-library' && <SchoolLibraryTab />}
      {t === 'quality' && <QualityTab />}
      {t === 'ai-policy' && <AiPolicyBuilder />}
      {t === 'sync' && <SyncTab />}
      {t === 'sign-in' && <SignInTab />}
      {t === 'settings' && (
        <div className="settings">
          <SettingsPage embedded />
          <MarksSettings />
          <CounsellorSetting />
          <PaymentSettings />
        </div>
      )}
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  answer_seeking: 'Asked for answers',
  check_work: 'Asked to check work',
  jailbreak: 'Tried to trick the tutor',
  assigned_question: 'Pasted an assigned question',
};
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** The administrator's home page: find anyone, see the school at a glance, and who may need help. */
export function SchoolHome() {
  const { data, error } = useLoad<SchoolOverview>('/school/overview');
  return (
    <>
      <FindStudent />
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <div className="stats four">
            {[
              ['Students', data.totals.students],
              ['Active this week', data.totals.activeStudents7d],
              ['Teachers', data.totals.teachers],
              ['Classes', data.totals.classes],
            ].map(([label, n]) => (
              <div key={label} className="card stat">
                <div className="muted small">{label}</div>
                <div className="mid-num">{n}</div>
              </div>
            ))}
          </div>
          <SupportList rows={data.atRisk} limit={8} />
          <p>
            <a href="#/school/overview">See {byStudent(data.atRisk).length > 8 ? `all ${byStudent(data.atRisk).length} and ` : ''}every class and teacher</a>
          </p>
        </>
      )}
    </>
  );
}

/** One row per student, even when they are struggling in more than one class. */
const byStudent = (rows: SchoolOverview['atRisk']) => {
  const all = new Map<string, SchoolOverview['atRisk']>();
  for (const r of rows) all.set(r.studentId, [...(all.get(r.studentId) ?? []), r]);
  return [...all.values()];
};

function SupportList({ rows, limit }: { rows: SchoolOverview['atRisk']; limit?: number }) {
  const [all, setAll] = useState(false);
  const people = byStudent(rows);
  const shown = people.slice(0, limit ?? (all ? undefined : 10));
  return (
    <section>
      <h2 className="section-title">Students who may need support</h2>
      {rows.length === 0 ? (
        <Empty>No students are below 60% or missing 2 or more pieces of work.</Empty>
      ) : (
        <ul className="plain card support-list">
          {shown.map((one) => (
            <li key={one[0]!.studentId}>
              <a href={`#/class/${one[0]!.classId}/student/${one[0]!.studentId}`}>
                <span>
                  <strong>{one[0]!.name}</strong>
                  <span className="muted small">{one.map((r) => `${r.className} ${pct(r.average)}${r.missing > 0 ? `, ${r.missing} overdue` : ''}`).join(' · ')}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {!limit && shown.length < people.length && (
        <button className="link" onClick={() => setAll(true)}>
          Show all {people.length}
        </button>
      )}
    </section>
  );
}

function OverviewTab() {
  const { data, error } = useLoad<SchoolOverview>('/school/overview');
  if (!data) return <Loading error={error} />;
  const t = data.totals;
  const peak = Math.max(1, ...data.ai.days.map((d) => d.messages));
  return (
    <div>
      <div className="stats five">
        {[
          ['Students', t.students],
          ['Active this week', t.activeStudents7d],
          ['Teachers', t.teachers],
          ['Classes', t.classes],
          ['Parents linked', t.parents],
        ].map(([label, n]) => (
          <div key={label} className="card stat">
            <div className="muted small">{label}</div>
            <div className="mid-num">{n}</div>
          </div>
        ))}
      </div>
      <h2 className="section-title">Classes</h2>
      <Table fold className="compact">
        <thead>
          <tr>
            <th>Class</th>
            <th>Teacher</th>
            <th>Students</th>
            <th>Average</th>
            <th>AI-use score</th>
            <th>Overdue work</th>
            <th>Flagged chats (7 days)</th>
            <th>Posted (30 days)</th>
          </tr>
        </thead>
        <tbody>
          {data.classes.map((k) => (
            <tr key={k.id}>
              <td>
                <strong>{k.name}</strong>
              </td>
              <td className="nowrap">{k.teacherName}</td>
              <td>{k.students}</td>
              <td className="main">
                <Badge tone={tone(k.average)}>{pct(k.average)}</Badge>
                <RowMore of={k.name} />
              </td>
              <td>{k.aiAverage === null ? '–' : Math.round(k.aiAverage)}</td>
              <td>{k.missing > 0 ? <Badge tone="bad">{k.missing}</Badge> : 0}</td>
              <td>{k.flagged7d > 0 ? <Badge tone="warn">{k.flagged7d}</Badge> : 0}</td>
              <td>{k.posted30d}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="split even">
        <div className="card">
          <h3>Student AI use, last 14 days</h3>
          <p className="muted small">
            {data.ai.flaggedPct}% of messages were attempts to get answers or trick the tutor. The tutor refused every one.
          </p>
          <div className="chart-bars" role="img" aria-label="Tutor messages per day">
            {data.ai.days.map((d) => (
              <div key={d.date} className="chart-col" title={`${shortDay(d.date)}: ${d.messages} messages, ${d.flagged} flagged`}>
                <div className="chart-stack" style={{ height: `${(d.messages / peak) * 100}%` }}>
                  <span className="flagged" style={{ height: d.messages ? `${(d.flagged / d.messages) * 100}%` : 0 }} />
                </div>
                <div className="chart-label">{new Date(`${d.date}T12:00:00Z`).getUTCDate()}</div>
              </div>
            ))}
          </div>
          <div className="row small muted chart-key">
            <span>
              <i className="key ok" /> Honest questions
            </span>
            <span>
              <i className="key flagged" /> Flagged
            </span>
          </div>
          {data.ai.kinds.length > 0 && (
            <ul className="plain small">
              {data.ai.kinds.map((k) => (
                <li key={k.kind}>
                  {KIND_LABEL[k.kind] ?? k.kind}: <strong>{k.count}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <h3>Teachers</h3>
          <Table className="compact">
            <thead>
              <tr>
                <th>Teacher</th>
                <th>Classes</th>
                <th>Posted (30 days)</th>
                <th>To grade</th>
              </tr>
            </thead>
            <tbody>
              {data.teachers.map((x) => (
                <tr key={x.id}>
                  <td>
                    {x.name}
                    <span className="phone-only muted">
                      {x.classes} {x.classes === 1 ? 'class' : 'classes'}, {x.posted30d} posted in 30 days, {x.toGrade} to grade
                    </span>
                  </td>
                  <td className="phone-hide">{x.classes}</td>
                  <td className="phone-hide">{x.posted30d}</td>
                  <td className="phone-hide">{x.toGrade > 0 ? <Badge tone="warn">{x.toGrade}</Badge> : 0}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>
      <SupportList rows={data.atRisk} />
    </div>
  );
}

const FEATURE_LABEL: Record<string, string> = {
  tutor: 'Assignment tutor',
  'self-study': 'AI tutor outside assignments',
  'answer review': 'Answer review',
  grading: 'Grading assistant',
  'co-pilot': 'Assignment co-pilot',
  'study group': 'Study group facilitator',
};

function AiUsageTab() {
  const { data, error, reload } = useLoad<AiUsageView>('/school/ai-usage');
  const [f, setF] = useState({ budgetDollars: '', dailyCap: '', priceIn: '', priceOut: '' });
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    if (data)
      setF({
        budgetDollars: data.budgetCents === null ? '' : String(data.budgetCents / 100),
        dailyCap: data.dailyCap === null ? '' : String(data.dailyCap),
        priceIn: data.priceIn === null ? '' : String(data.priceIn),
        priceOut: data.priceOut === null ? '' : String(data.priceOut),
      });
  }, [data]);
  if (!data) return <Loading error={error} />;
  const used = data.budgetCents ? Math.min(100, (data.spentCents / data.budgetCents) * 100) : 0;
  const peak = Math.max(1, ...data.byDay.map((d) => d.cents));
  const monthName = new Date(`${data.month}-15T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return (
    <div>
      <div className="card">
        <div className="row between">
          <h3 className="no-margin">{monthName}</h3>
          {data.overBudget ? <Badge tone="bad">Over budget: using the free demo tutor</Badge> : <Badge tone="good">Within budget</Badge>}
        </div>
        <div className="row between budget-line">
          <span className="big-num">{money(data.spentCents)}</span>
          <span className="muted">{data.budgetCents ? `of ${money(data.budgetCents)} monthly budget` : 'No monthly budget set'}</span>
        </div>
        {data.budgetCents !== null && (
          <div className={`meter tall ${used >= 100 ? 'bad' : used >= 80 ? 'warn' : 'good'}`}>
            <span style={{ width: `${used}%` }} />
          </div>
        )}
        <p className="muted small">
          {data.calls.toLocaleString()} AI calls this month, about {data.tokens.toLocaleString()} tokens. When the budget runs out, students keep a tutor: TeachAID switches to the free scripted tutor until next month, and admins are told at 80% and 100%.
        </p>
      </div>
      <div className="split even">
        <div className="card">
          <h3>Spending by day</h3>
          <div className="chart-bars" role="img" aria-label="AI spending per day">
            {data.byDay.filter((d) => d.date.startsWith(data.month)).map((d) => (
              <div key={d.date} className="chart-col" title={`${shortDay(d.date)}: ${money(d.cents)}, ${d.calls} calls`}>
                <div className="chart-stack" style={{ height: `${(d.cents / peak) * 100}%` }} />
                <div className="chart-label">{new Date(`${d.date}T12:00:00Z`).getUTCDate()}</div>
              </div>
            ))}
          </div>
          <h3>By feature</h3>
          <Table keep className="compact">
            <tbody>
              {data.byFeature.map((x) => (
                <tr key={x.feature}>
                  <td>{FEATURE_LABEL[x.feature] ?? x.feature}</td>
                  <td className="muted">{x.calls.toLocaleString()} calls</td>
                  <td>
                    <strong>{money(x.cents)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        <div className="card">
          <h3>By class</h3>
          <Table keep className="compact">
            <tbody>
              {data.byClass.map((x) => (
                <tr key={x.classId ?? 'none'}>
                  <td>{x.name}</td>
                  <td className="muted">{x.calls.toLocaleString()} calls</td>
                  <td>
                    <strong>{money(x.cents)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          {data.topStudents.length > 0 && (
            <>
              <h3>Heaviest tutor users this month</h3>
              <ul className="plain small">
                {data.topStudents.map((s) => (
                  <li key={s.name}>
                    {s.name}: {s.calls} messages
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      <div className="card narrow">
        <h3>Limits</h3>
        <div className="form-grid">
          <Field label="Monthly budget (dollars)" hint="Blank means no limit.">
            <input inputMode="decimal" value={f.budgetDollars} onChange={(e) => setF({ ...f, budgetDollars: e.target.value })} />
          </Field>
          <Field label="Tutor messages per student per day" hint="Blank means no limit.">
            <input inputMode="numeric" value={f.dailyCap} onChange={(e) => setF({ ...f, dailyCap: e.target.value })} />
          </Field>
          <Field label="Price per million input tokens ($)" hint="From your AI provider's price list.">
            <input inputMode="decimal" value={f.priceIn} onChange={(e) => setF({ ...f, priceIn: e.target.value })} />
          </Field>
          <Field label="Price per million output tokens ($)">
            <input inputMode="decimal" value={f.priceOut} onChange={(e) => setF({ ...f, priceOut: e.target.value })} />
          </Field>
        </div>
        <Err msg={a.error} />
        <div className="row">
          <button
            className="primary"
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                await api('PUT', '/school/ai-limits', f);
                setSaved(true);
                reload();
              })
            }
          >
            Save limits
          </button>
          {saved && <span className="ok small">Saved.</span>}
        </div>
      </div>
    </div>
  );
}

function SignInTab() {
  const { data, error, reload } = useLoad<{ available: { google: boolean; microsoft: boolean }; demo: boolean; google: boolean; microsoft: boolean; domain: string }>('/school/sign-in');
  const [f, setF] = useState({ google: true, microsoft: true, domain: '' });
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    if (data) setF({ google: data.google, microsoft: data.microsoft, domain: data.domain });
  }, [data]);
  if (!data) return <Loading error={error} />;
  return (
    <div className="card narrow">
      <h3>Sign in with school accounts</h3>
      <p className="muted">
        Students and staff can use the Google or Microsoft account the school already gave them, so there are no new passwords to remember. Add students with a class list import first: sign-in only works for people who already have a TeachAID account.
      </p>
      {data.demo && <p className="small notice">This demo uses a pretend Google and Microsoft sign-in page. A hosted copy uses the real ones once the school's app keys are set.</p>}
      <label className="check">
        <input type="checkbox" checked={f.google} disabled={!data.available.google} onChange={(e) => setF({ ...f, google: e.target.checked })} /> Allow Sign in with Google
      </label>
      <label className="check">
        <input type="checkbox" checked={f.microsoft} disabled={!data.available.microsoft} onChange={(e) => setF({ ...f, microsoft: e.target.checked })} /> Allow Sign in with Microsoft
      </label>
      <Field label="Only accounts ending in" hint="For example tdsb.on.ca. Blank allows any address that matches a TeachAID account.">
        <input placeholder="myschool.ca" value={f.domain} onChange={(e) => setF({ ...f, domain: e.target.value })} />
      </Field>
      <Err msg={a.error} />
      <div className="row">
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              await api('PUT', '/school/sign-in', f);
              setSaved(true);
              reload();
            })
          }
        >
          Save
        </button>
        {saved && <span className="ok small">Saved.</span>}
      </div>
    </div>
  );
}

function SettingsPage({ embedded }: { embedded?: boolean }) {
  const { data, error, reload } = useLoad<School>('/school');
  const [ai, setAi] = useState({ provider: 'demo', model: '', baseUrl: '', key: '' });
  const [name, setName] = useState('');
  const [test, setTest] = useState<{ ok: boolean; reply: string } | null>(null);
  const a = useAction();
  useEffect(() => {
    if (data) {
      setAi({ provider: data.ai.provider, model: data.ai.model, baseUrl: data.ai.baseUrl, key: '' });
      setName(data.name);
    }
  }, [data]);
  if (!data) return <div className={embedded ? '' : 'page'}><Err msg={error} /></div>;
  const provider = data.providers.find((p) => p.id === ai.provider);
  const save = () =>
    a.run(async () => {
      await api('PUT', '/school', { name, ai });
      setTest(null);
      reload();
    });
  return (
    <div className={embedded ? '' : 'page'}>
      {!embedded && <h1>School settings</h1>}
      <div className="card narrow">
        <h3>School</h3>
        <Field label="Name">
          <input value={name} disabled={!data.isAdmin} onChange={(e) => setName(e.target.value)} />
        </Field>
        {data.teacherCode && (
          <p>
            Teacher sign-up code: <code className="code">{data.teacherCode}</code>
            <br />
            <span className="muted small">Share this with teachers at your school so they can create accounts.</span>
          </p>
        )}
        {!embedded && (
          <>
            <h4>Staff</h4>
            <ul className="plain">
              {data.teachers.map((t) => (
                <li key={t.id}>
                  {t.name} <span className="muted">· {t.email} · {t.role === 'admin' ? 'school admin' : 'teacher'}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {data.isAdmin && (
        <div className="card narrow">
          <h3>AI provider</h3>
          {data.publicDemo && <p className="notice">In this demo the AI is already set up, so these choices aren’t saved. A real school picks its own provider and adds its key here.</p>}
          <p className="muted">
            Every student chat goes through TeachAID's server using the school's key. Students never see the key. The demo tutor gives scripted hints so you can try everything without a key.
          </p>
          <Field label="Provider">
            <select disabled={data.publicDemo} value={ai.provider} onChange={(e) => setAi({ ...ai, provider: e.target.value, model: data.providers.find((p) => p.id === e.target.value)?.defaultModel ?? '' })}>
              {data.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          {ai.provider !== 'demo' && (
            <>
              <Field label="Model" hint="For example claude-sonnet-5-5 or a model name from your OpenAI account.">
                <input disabled={data.publicDemo} value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} />
              </Field>
              {(ai.provider === 'openai_compatible' || ai.provider === 'ollama') && (
                <Field label="Server address">
                  <input disabled={data.publicDemo} placeholder="http://127.0.0.1:11434" value={ai.baseUrl} onChange={(e) => setAi({ ...ai, baseUrl: e.target.value })} />
                </Field>
              )}
              <Field label="API key" hint={data.ai.hasKey ? 'A key is saved. Leave blank to keep it.' : provider?.needsKey ? 'Required.' : 'Optional.'}>
                <input disabled={data.publicDemo} type="password" value={ai.key} onChange={(e) => setAi({ ...ai, key: e.target.value })} />
              </Field>
            </>
          )}
          <Err msg={a.error} />
          <div className="row">
            <button className="primary" disabled={a.busy} onClick={save}>
              Save school and AI
            </button>
            <button disabled={a.busy} onClick={() => a.run(async () => setTest(await api('POST', '/school/test-ai')))}>
              Test the AI
            </button>
          </div>
          {test && <p className={test.ok ? 'ok' : 'error'}>{test.reply}</p>}
        </div>
      )}
    </div>
  );
}
