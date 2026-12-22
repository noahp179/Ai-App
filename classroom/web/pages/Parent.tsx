import { AiPolicyPage, AnnouncementsBar, InterviewsParentPage, LanguagePicker, ParentFormsPage, PayPage } from './Community';
import { GettingStartedCard, HelpMenu, OnboardingLayer, onboardingChanged } from './Onboarding';
import { StudentPortfolioCard } from './Growth';
import { useState } from 'react';
import type { ChildSummary, DigestView, Me } from '../../shared';
import { api, getToken, greetName, setToken, useLoad, useRoute } from '../api';
import { Badge, Empty, Err, Field, pct, tone, useAction } from '../ui';
import { ReportCardLinks, ReportCardPage } from './Marks';
import { MessagesPage, useUnreadMessages } from './Messages';
import { AbsencesPage, AlertsPage, LunchBusPage, NewsPage, ParentEventsPage } from './Family';
import { CalendarPage } from './Calendar';
import { EmergencyBar, SurveysPage } from './SchoolLife';
import { NotificationToast, NotificationsPage, useNotifications } from './Notifications';

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/** The whole app for a parent account: their children's progress, weekly summaries and notifications. */
export function ParentShell({ me }: { me: Me }) {
  const route = useRoute();
  const kids = useLoad<ChildSummary[]>('/parent/children', [route[0]]);
  const notes = useNotifications();
  const unreadMsgs = useUnreadMessages();
  const [section, id, sub] = route;
  const signOut = async () => {
    await api('POST', `/logout?token=${encodeURIComponent(getToken() ?? '')}`).catch(() => {});
    setToken(null);
    // No hashchange: that would make open pages reload their data without a token.
    history.replaceState(null, '', '#/');
    location.reload();
  };
  let page;
  if (section === 'notifications') page = <NotificationsPage parent />;
  else if (section === 'news') page = <NewsPage />;
  else if (section === 'calendar') page = <CalendarPage me={me} />;
  else if (section === 'surveys') page = <SurveysPage />;
  else if (section === 'absences') page = <AbsencesPage />;
  else if (section === 'alerts') page = <AlertsPage />;
  else if (section === 'events') page = <ParentEventsPage />;
  else if (section === 'lunch-bus') page = <LunchBusPage key={id ?? ''} topupId={id} />;
  else if (section === 'messages') page = <div className="page"><MessagesPage threadId={id} me={me} /></div>;
  else if (section === 'interviews') page = <InterviewsParentPage />;
  else if (section === 'forms') page = <ParentFormsPage />;
  else if (section === 'pay' && id) page = <PayPage paymentId={id} />;
  else if (section === 'ai-policy') page = <AiPolicyPage />;
  else if (section === 'report-card' && id && sub) page = <ReportCardPage termId={id} studentId={sub} />;
  else if (section === 'parent' && id && sub === 'digest') page = <DigestPage studentId={id} name={kids.data?.find((k) => k.id === id)?.name ?? ''} />;
  else if (section === 'parent' && id) page = <ChildPage child={kids.data?.find((k) => k.id === id) ?? null} error={kids.error} />;
  else page = <ParentHome me={me} kids={kids.data} error={kids.error} reload={kids.reload} />;
  return (
    <div className="app">
      <EmergencyBar />
      <aside className="sidebar">
        <a className="brand" href="#/">
          <span className="logo">T</span> TeachAID
        </a>
        <div className="school">{me.schoolName}</div>
        <nav>
          <a href="#/" className={!section ? 'nav active' : 'nav'} data-tour="home">
            Home
          </a>
          <a href="#/news" className={section === 'news' ? 'nav active' : 'nav'}>
            News
          </a>
          <a href="#/calendar" className={section === 'calendar' ? 'nav active' : 'nav'}>
            Family calendar
          </a>
          <a href="#/notifications" className={section === 'notifications' ? 'nav active' : 'nav'}>
            Notifications
            {!!notes.data?.unread && <span className="nav-count">{notes.data.unread > 99 ? '99+' : notes.data.unread}</span>}
          </a>
          <a href="#/messages" className={section === 'messages' ? 'nav active' : 'nav'} data-tour="messages">
            Messages
            {unreadMsgs > 0 && <span className="nav-count">{unreadMsgs}</span>}
          </a>
          <a href="#/absences" className={section === 'absences' ? 'nav active' : 'nav'}>
            Report an absence
          </a>
          <a href="#/events" className={section === 'events' ? 'nav active' : 'nav'}>
            Events
          </a>
          <a href="#/lunch-bus" className={section === 'lunch-bus' ? 'nav active' : 'nav'}>
            Lunch and bus
          </a>
          <a href="#/alerts" className={section === 'alerts' ? 'nav active' : 'nav'}>
            Alerts
          </a>
          <a href="#/surveys" className={section === 'surveys' ? 'nav active' : 'nav'}>
            Surveys
          </a>
          <a href="#/interviews" className={section === 'interviews' ? 'nav active' : 'nav'}>
            Interviews
          </a>
          <a href="#/forms" className={section === 'forms' || section === 'pay' ? 'nav active' : 'nav'} data-tour="forms">
            Forms and fees
          </a>
          <a href="#/ai-policy" className={section === 'ai-policy' ? 'nav active' : 'nav'}>
            AI rules
          </a>
          <div className="nav-head" data-tour="children">Your children</div>
          {(kids.data ?? []).map((k) => (
            <a key={k.id} href={`#/parent/${k.id}`} className={section === 'parent' && id === k.id && !sub ? 'nav active' : 'nav'}>
              {k.name}
            </a>
          ))}
          {(kids.data ?? []).map((k) => (
            <a key={`d${k.id}`} href={`#/parent/${k.id}/digest`} className={section === 'parent' && id === k.id && sub === 'digest' ? 'nav active' : 'nav'}>
              {k.name.split(' ')[0]}'s weekly summary
            </a>
          ))}
        </nav>
        <HelpMenu staff={false} />
        <div className="me">
          <div>
            <strong>{me.name}</strong>
            <div className="muted small">Parent</div>
          </div>
          <button className="link" onClick={signOut}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">{page}</main>
      <NotificationToast items={notes.data?.items} />
      <OnboardingLayer me={me} />
    </div>
  );
}

function ParentHome({ me, kids, error, reload }: { me: Me; kids: ChildSummary[] | null; error: string | null; reload: () => void }) {
  const settings = useLoad<{ digestEmail: boolean }>('/parent/settings');
  const [code, setCode] = useState('');
  const a = useAction();
  return (
    <div className="page">
      <h1>Hi, {greetName(me.name)}</h1>
      <p className="muted">You can see grades, due dates and a weekly summary for each child. Their AI tutor chats stay between them and their teachers.</p>
      <Err msg={error} />
      <GettingStartedCard me={me} />
      <AnnouncementsBar />
      {kids && kids.length === 0 && <Empty>No children linked yet. Ask your child for a parent code from My progress, then add it below.</Empty>}
      {(kids ?? []).map((k) => (
        <ChildCard key={k.id} child={k} />
      ))}
      <div className="grid cards two-up">
        <div className="card">
          <h3>Add another child</h3>
          <p className="muted small">Your child makes a code under My progress, then Invite a parent.</p>
          <div className="row">
            <input placeholder="Parent code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <button
              className="primary"
              disabled={!code.trim() || a.busy}
              onClick={() =>
                a.run(async () => {
                  await api('POST', '/parent/link', { code });
                  setCode('');
                  reload();
                  onboardingChanged();
                })
              }
            >
              Add child
            </button>
          </div>
          <Err msg={a.error} />
        </div>
        <div className="card">
          <h3>Weekly summary</h3>
          <p className="muted small">Every Friday afternoon you get a short summary of each child's week: grades, what's missing and what's due next week.</p>
          {settings.data && (
            <label className="check">
              <input
                type="checkbox"
                checked={settings.data.digestEmail}
                onChange={(e) => void api('PUT', '/parent/settings', { digestEmail: e.target.checked }).then(settings.reload)}
              />{' '}
              Also email it to {me.email}
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

function ChildCard({ child }: { child: ChildSummary }) {
  const missing = child.classes.reduce((t, k) => t + k.missing.length, 0);
  const upcoming = child.classes.flatMap((k) => k.upcoming.map((u) => ({ ...u, cls: k.name }))).sort((x, y) => x.dueAt.localeCompare(y.dueAt));
  return (
    <div className="card child-card">
      <div className="row between">
        <h2 className="no-margin">{child.name}</h2>
        <div className="row">
          {child.level !== null && <Badge tone="info">Level {child.level}</Badge>}
          {child.streak > 1 && <Badge tone="good">{child.streak}-day streak</Badge>}
          {missing > 0 ? <Badge tone="bad">{missing} missing</Badge> : <Badge tone="good">Nothing missing</Badge>}
        </div>
      </div>
      <table className="compact">
        <thead>
          <tr>
            <th>Class</th>
            <th>Teacher</th>
            <th>Average</th>
            <th>AI-use score</th>
            <th>Latest grade</th>
          </tr>
        </thead>
        <tbody>
          {child.classes.map((k) => (
            <tr key={k.id}>
              <td>
                <strong>{k.name}</strong>
              </td>
              <td>{k.teacherName}</td>
              <td>
                <Badge tone={tone(k.average)}>{pct(k.average)}</Badge>
              </td>
              <td>{k.aiAverage === null ? '–' : Math.round(k.aiAverage)}</td>
              <td className="small">{k.recent[0] ? `${k.recent[0].title}: ${pct(k.recent[0].percent)}` : <span className="muted">None yet</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row between wrap">
        <div>
          <h4>Coming up</h4>
          {upcoming.length === 0 ? (
            <p className="muted small">Nothing due in the next two weeks.</p>
          ) : (
            <ul className="plain">
              {upcoming.slice(0, 5).map((u, i) => (
                <li key={i}>
                  <strong>{fmtDay(u.dueAt)}</strong> · {u.title} <span className="muted small">({u.cls}{u.kind === 'test' ? ', test' : ''})</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="row">
          <a className="button" href={`#/parent/${child.id}`}>
            See all grades
          </a>
          <a className="button primary" href={`#/parent/${child.id}/digest`}>
            This week's summary
          </a>
        </div>
      </div>
    </div>
  );
}

function ChildPage({ child, error }: { child: ChildSummary | null; error: string | null }) {
  if (!child) return <div className="page"><Err msg={error} /></div>;
  return (
    <div className="page">
      <h1>{child.name}</h1>
      <p className="muted">Grades and work for each class. Comments are from the teacher.</p>
      <ReportCardLinks studentId={child.id} parent />
      {child.classes.map((k) => (
        <div key={k.id} className="card">
          <div className="row between">
            <h3 className="no-margin">{k.name}</h3>
            <div className="row">
              <span className="muted small">{k.teacherName}</span>
              <Badge tone={tone(k.average)}>{pct(k.average)}</Badge>
            </div>
          </div>
          {k.missing.length > 0 && (
            <p className="error small">
              Missing: {k.missing.map((m) => `${m.title}${m.dueAt ? ` (due ${fmtDay(m.dueAt)})` : ''}`).join(', ')}
            </p>
          )}
          {k.skills.filter((x) => !/^No weak spots/.test(x)).length > 0 && (
            <ul className="plain small skills-list">
              {k.skills
                .filter((x) => !/^No weak spots/.test(x))
                .map((x) => (
                  <li key={x}>{x.replace(/\.$/, '')}</li>
                ))}
            </ul>
          )}
          {k.recent.length === 0 ? (
            <p className="muted small">No grades yet.</p>
          ) : (
            <table className="compact">
              <thead>
                <tr>
                  <th>Work</th>
                  <th>Grade</th>
                  <th>AI use</th>
                  <th>Teacher comment</th>
                  <th>Graded</th>
                </tr>
              </thead>
              <tbody>
                {k.recent.map((r, i) => (
                  <tr key={i}>
                    <td>{r.title}</td>
                    <td>
                      <Badge tone={tone(r.percent)}>{pct(r.percent)}</Badge>
                    </td>
                    <td>{r.aiScore === null ? '–' : Math.round(r.aiScore)}</td>
                    <td className="small">{r.comment || <span className="muted">–</span>}</td>
                    <td className="small muted">{fmtDay(r.gradedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      <StudentPortfolioCard studentId={child.id} />
    </div>
  );
}

const shiftWeek = (weekOf: string, days: number) => {
  const d = new Date(`${weekOf}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function DigestPage({ studentId, name }: { studentId: string; name: string }) {
  const [week, setWeek] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const { data, error } = useLoad<DigestView & { language?: string; translatedBy?: string }>(`/parent/digest/${studentId}${week ? `?week=${week}` : ''}`, [n]);
  return (
    <div className="page">
      <div className="row between">
        <h1>{name ? `${name.split(' ')[0]}'s weekly summary` : 'Weekly summary'}</h1>
        {data && (
          <div className="row">
            <button onClick={() => setWeek(shiftWeek(data.weekOf, -7))}>Previous week</button>
            <button disabled={!week} onClick={() => setWeek(null)}>
              This week
            </button>
          </div>
        )}
      </div>
      <div className="row between">
        <p className="muted no-margin">This is the summary that arrives every Friday afternoon, as it would look in your email.</p>
        <LanguagePicker onChange={() => setN((x) => x + 1)} />
      </div>
      {data?.translatedBy === 'built-in' && <p className="muted small">Translated automatically. Teacher comments stay as the teacher wrote them unless the school has an AI key.</p>}
      {data?.translatedBy === 'ai' && <p className="muted small">Translated automatically by the school's AI.</p>}
      <Err msg={error} />
      {data && (
        <div className="card email-preview" dir={data.language === 'ar' || data.language === 'ur' ? 'rtl' : undefined}>
          <div className="email-head">
            <div>
              <span className="muted small">From</span> TeachAID
            </div>
            <div>
              <span className="muted small">Subject</span> <strong>{data.subject}</strong>
            </div>
          </div>
          <p className="lead">{data.headline}</p>
          {data.sections.map((s) => (
            <div key={s.title} className="digest-section">
              <h4>{s.title}</h4>
              <ul>
                {s.lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Student side: make a code a parent uses to link, and see who is linked. */
export function InviteParentCard() {
  const parents = useLoad<{ name: string; email: string; created_at: string }[]>('/me/parents');
  const [made, setMade] = useState<{ code: string; expiresAt: string } | null>(null);
  const a = useAction();
  return (
    <div className="card">
      <h3>Invite a parent</h3>
      <p className="muted small">A parent or guardian can see your grades, due dates and a weekly summary. They can't read your tutor chats.</p>
      {(parents.data ?? []).length > 0 && (
        <ul className="plain">
          {parents.data!.map((p) => (
            <li key={p.email}>
              {p.name} <span className="muted small">· {p.email}</span>
            </li>
          ))}
        </ul>
      )}
      {made ? (
        <Field label="Give this code to your parent" hint={`They enter it at sign-up under "Parent". It works once, until ${fmtDay(made.expiresAt)}.`}>
          <code className="code big-code">{made.code}</code>
        </Field>
      ) : (
        <button disabled={a.busy} onClick={() => a.run(async () => setMade(await api('POST', '/me/parent-code')))}>
          Make a parent code
        </button>
      )}
      <Err msg={a.error} />
    </div>
  );
}
