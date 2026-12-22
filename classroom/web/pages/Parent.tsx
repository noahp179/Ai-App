import { AiPolicyPage, AnnouncementsBar, InterviewsParentPage, LanguagePicker, ParentFormsPage, PayPage } from './Community';
import { GettingStartedCard, OnboardingLayer, onboardingChanged } from './Onboarding';
import { StudentPortfolioCard } from './Growth';
import { useState } from 'react';
import { Bell, BellRing, Bus, CalendarDays, CalendarX2, FileSignature, GraduationCap, House, MessageCircle, Newspaper, ShieldCheck, Ticket, Users, Vote } from 'lucide-react';
import { AppFrame, type NavGroup } from '../Nav';
import { AccountPage } from './Account';
import type { ChildSummary, DigestView, Me } from '../../shared';
import { api, greetName, useLoad, useRoute } from '../api';
import { Badge, Empty, Err, Field, Loading, pct, tone, useAction } from '../ui';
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
  let page;
  if (section === 'notifications') page = <NotificationsPage parent />;
  else if (section === 'news') page = <NewsPage />;
  else if (section === 'calendar') page = <CalendarPage me={me} />;
  else if (section === 'surveys') page = <SurveysPage />;
  else if (section === 'absences') page = <AbsencesPage />;
  else if (section === 'alerts') page = <AlertsPage />;
  else if (section === 'events') page = <ParentEventsPage />;
  else if (section === 'lunch-bus') page = <LunchBusPage key={id ?? ''} topupId={id} />;
  else if (section === 'messages') page = <MessagesPage threadId={id} me={me} />;
  else if (section === 'interviews') page = <InterviewsParentPage />;
  else if (section === 'forms') page = <ParentFormsPage />;
  else if (section === 'pay' && id) page = <PayPage paymentId={id} />;
  else if (section === 'ai-policy') page = <AiPolicyPage />;
  else if (section === 'report-card' && id && sub) page = <ReportCardPage termId={id} studentId={sub} />;
  else if (section === 'parent' && id && sub === 'digest') page = <DigestPage studentId={id} name={kids.data?.find((k) => k.id === id)?.name ?? ''} />;
  else if (section === 'parent' && id) page = <ChildPage child={kids.data?.find((k) => k.id === id) ?? null} error={kids.error ?? (kids.data ? 'That child isn’t linked to your account.' : null)} />;
  else if (section === 'account') page = <AccountPage me={me} role="Parent" />;
  else page = <ParentHome me={me} kids={kids.data} error={kids.error} reload={kids.reload} />;
  const at = (...names: string[]) => names.includes(section ?? '');
  const groups: NavGroup[] = [
    {
      id: 'main',
      items: [
        { href: '#/', label: 'Home', icon: House, active: !section, tour: 'home' },
        { href: '#/calendar', label: 'Family calendar', short: 'Calendar', icon: CalendarDays, active: at('calendar') },
        { href: '#/messages', label: 'Messages', icon: MessageCircle, active: at('messages'), count: unreadMsgs, tour: 'messages' },
        { href: '#/notifications', label: 'Notifications', short: 'Alerts', icon: Bell, active: at('notifications'), count: notes.data?.unread },
        { href: '#/news', label: 'News', icon: Newspaper, active: at('news') },
      ],
    },
    {
      id: 'children',
      label: 'Your children',
      tour: 'children',
      items: (kids.data ?? []).map((k) => ({ href: `#/parent/${k.id}`, label: k.name, icon: GraduationCap, active: at('parent') && id === k.id })),
    },
    {
      id: 'do',
      label: 'Things to do',
      tour: 'forms',
      items: [
        { href: '#/absences', label: 'Report an absence', icon: CalendarX2, active: at('absences') },
        { href: '#/forms', label: 'Forms and fees', icon: FileSignature, active: at('forms', 'pay') },
        { href: '#/interviews', label: 'Book an interview', icon: Users, active: at('interviews') },
        { href: '#/lunch-bus', label: 'Lunch and bus', icon: Bus, active: at('lunch-bus') },
      ],
    },
    {
      id: 'more',
      label: 'More',
      folded: true,
      items: [
        { href: '#/events', label: 'Events', icon: Ticket, active: at('events') },
        { href: '#/surveys', label: 'Surveys', icon: Vote, active: at('surveys') },
        { href: '#/alerts', label: 'What to tell me about', icon: BellRing, active: at('alerts') },
        { href: '#/ai-policy', label: 'AI rules', icon: ShieldCheck, active: at('ai-policy') },
      ],
    },
  ];
  return (
    <>
      <EmergencyBar />
      <AppFrame me={me} staff={false} role="Parent" groups={groups} pageKey={[section, section === 'messages' ? '' : id, sub].join('/')}>
        {page}
      </AppFrame>
      <NotificationToast items={notes.data?.items} />
      <OnboardingLayer me={me} />
    </>
  );
}

function ParentHome({ me, kids, error, reload }: { me: Me; kids: ChildSummary[] | null; error: string | null; reload: () => void }) {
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
          <p className="muted small">Every Friday afternoon you get a short summary of each child’s week in your notifications: grades, what’s missing and what’s due next.</p>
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
        <h2 className="no-margin">
          <a href={`#/parent/${child.id}`}>{child.name}</a>
        </h2>
        <div className="row">
          {child.level !== null && <Badge tone="info">Level {child.level}</Badge>}
          {child.streak > 1 && <Badge tone="good">{child.streak}-day streak</Badge>}
          {missing > 0 ? <Badge tone="bad">{missing} missing</Badge> : <Badge tone="good">Nothing missing</Badge>}
        </div>
      </div>
      <table className="compact stack">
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
              <td data-label="Teacher">{k.teacherName}</td>
              <td data-label="Average">
                <Badge tone={tone(k.average)}>{pct(k.average)}</Badge>
              </td>
              <td data-label="AI-use score">{k.aiAverage === null ? '–' : Math.round(k.aiAverage)}</td>
              <td className="small" data-label="Latest grade">{k.recent[0] ? `${k.recent[0].title}: ${pct(k.recent[0].percent)}` : <span className="muted">None yet</span>}</td>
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
  if (!child) return <Loading page error={error} />;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{child.name}</h1>
          <p className="muted">Grades and work for each class. Comments are from the teacher.</p>
        </div>
        <a className="button primary" href={`#/parent/${child.id}/digest`}>
          This week’s summary
        </a>
      </div>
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
            <table className="compact stack">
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
                    <td>
                      <strong>{r.title}</strong>
                    </td>
                    <td data-label="Grade">
                      <Badge tone={tone(r.percent)}>{pct(r.percent)}</Badge>
                    </td>
                    <td data-label="AI use">{r.aiScore === null ? '–' : Math.round(r.aiScore)}</td>
                    <td className="small" data-label="Teacher comment">{r.comment || <span className="muted">–</span>}</td>
                    <td className="small muted" data-label="Graded">{fmtDay(r.gradedAt)}</td>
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
        <p className="muted no-margin">This is the summary you get here every Friday afternoon.</p>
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
        <Field label="Give this code to your parent" hint={`They choose “I’m a parent” on the sign-in page and type it in. It works once, until ${fmtDay(made.expiresAt)}.`}>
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
