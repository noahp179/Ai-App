import { Suspense, useEffect, useState } from 'react';
import {
  Armchair,
  Bell,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  ClipboardList,
  Clock,
  DoorOpen,
  FileSignature,
  GraduationCap,
  HeartHandshake,
  House,
  Layers,
  LibraryBig,
  ListChecks,
  Megaphone,
  MessageCircle,
  School,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Ticket,
  Trophy,
  Users,
  Vote,
} from 'lucide-react';
import type { ClassSummary, Me } from '../shared';
import { api, forgetReturn, go, greetName, pageToReturnTo, setToken, getToken, useEvents, useLoad, useRoute } from './api';
import { keepFor } from './keep';
import { AuthPage } from './pages/Auth';
import { DemoStrip } from './pages/Demo';
import { GradesPage, HomeworkCard, HomeworkPage } from './pages/Homework';
import { Err, later, Loading, SureDialog, useAction } from './ui';
import { AppFrame, type NavGroup } from './Nav';
import type { ProgressView } from '../shared';
import { InviteParentCard, ParentShell } from './pages/Parent';
import { ClassReportCardsPage, ReportCardPage, RubricsPage } from './pages/Marks';
import { TodayCard } from './pages/Daily';
import { MessagesPage, useUnreadMessages } from './pages/Messages';
import { AiPolicyPage, AnnouncementsBar, AnnouncementsPage, DistrictPage, FormsPage, GuidesPage, InterviewsTeacherPage } from './pages/Community';
import { CheckinsPage, MoodCheckInCard, StudyHubPage } from './pages/Growth';
import { MyBusNote, StaffEventsPage } from './pages/Family';
import { FeaturesOff, useOn } from './useOn';
import { BookingsPage, EmergencyBar, SurveysPage, TrainingPage } from './pages/SchoolLife';
import { LiveBar, QuizPage, SubPlanPage } from './pages/LiveClass';
import { NotificationToast, NotificationsPage, useNotifications } from './pages/Notifications';
import { GettingStartedCard, JoinClassPage, OnboardingLayer, onboardingChanged, TutorArenaPage, useOnboarding, useOnboardingChanged } from './pages/Onboarding';

// Everything past the home page loads when it is first opened, so the site starts quickly on a phone.
const StudentAssignmentPage = later(() => import('./pages/Student'), 'StudentAssignmentPage');
const StudentClassPage = later(() => import('./pages/Student'), 'StudentClassPage');
const GroupPage = later(() => import('./pages/Study'), 'GroupPage');
const ReviewQuizPage = later(() => import('./pages/Study'), 'ReviewQuizPage');
const SelfStudyPage = later(() => import('./pages/Study'), 'SelfStudyPage');
const CalendarPage = later(() => import('./pages/Calendar'), 'CalendarPage');
const ProgressPage = later(() => import('./pages/Learning'), 'ProgressPage');
const AdaptiveListPage = later(() => import('./pages/Tutoring'), 'AdaptiveListPage');
const AdaptivePage = later(() => import('./pages/Tutoring'), 'AdaptivePage');
const PartnerPage = later(() => import('./pages/AiLearning'), 'PartnerPage');
const SourcePage = later(() => import('./pages/AiLearning'), 'SourcePage');
const AiCoursePage = later(() => import('./pages/StudentTools'), 'AiCoursePage');
const ConfirmHoursPage = later(() => import('./pages/StudentTools'), 'ConfirmHoursPage');
const VolunteerPage = later(() => import('./pages/StudentTools'), 'VolunteerPage');
const ClubPage = later(() => import('./pages/Together'), 'ClubPage');
const ClubsPage = later(() => import('./pages/Together'), 'ClubsPage');
const OfficeHoursPage = later(() => import('./pages/Together'), 'OfficeHoursPage');
const TeacherHomeworkPage = later(() => import('./pages/TeacherHomework'), 'TeacherHomeworkPage');
const ProjectPage = later(() => import('./pages/Project'), 'ProjectPage');
const AssistantPage = later(() => import('./pages/TeacherTime'), 'AssistantPage');
const PrintPage = later(() => import('./pages/TeacherTime'), 'PrintPage');
const AccountPage = later(() => import('./pages/Account'), 'AccountPage');
const AssignmentEditor = later(() => import('./pages/AssignmentEditor'), 'AssignmentEditor');
const SchoolHome = later(() => import('./pages/SchoolHealth'), 'SchoolHome');
const SchoolPage = later(() => import('./pages/School'), 'SchoolPage');
const SubmissionPage = later(() => import('./pages/Review'), 'SubmissionPage');
const AssignmentResultsPage = later(() => import('./pages/Review'), 'AssignmentResultsPage');
const TeacherClassPage = later(() => import('./pages/Teacher'), 'TeacherClassPage');
const TeacherDashboard = later(() => import('./pages/Dashboard'), 'TeacherDashboard');
const StudentProfilePage = later(() => import('./pages/Profile'), 'StudentProfilePage');
const WorkPage = later(() => import('./pages/Work'), 'WorkPage');
const LibraryPage = later(() => import('./pages/TeacherTools'), 'LibraryPage');
const TimetablePage = later(() => import('./pages/Timetable'), 'TimetablePage');
const BanksPage = later(() => import('./pages/Banks'), 'BanksPage');

export function App() {
  // A volunteer supervisor has no account: their link opens one page and nothing else.
  const confirming = location.hash.match(/^#\/confirm-hours\/([\w-]+)$/);
  return (
    <>
      <Suspense fallback={<Loading page />}>{confirming ? <ConfirmHoursPage token={confirming[1]!} /> : <SignedApp />}</Suspense>
      <SureDialog />
    </>
  );
}

function SignedApp() {
  const [me, setMe] = useState<Me | null>(null);
  const setup = useLoad<{ publicDemo?: boolean }>('/auth/providers');
  const [checked, setChecked] = useState(false);
  const signedIn = (m: Me) => {
    keepFor(m.id);
    setMe(m);
    void api('POST', '/me/timezone', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => {});
  };
  const [ssoError] = useState(() => {
    const m = location.hash.match(/^#\/sso-error\/(.*)$/);
    return m ? decodeURIComponent(m[1]!) : null;
  });
  useEffect(() => {
    const sso = location.hash.match(/^#\/sso\/([^/]+)$/);
    if (sso) {
      setToken(sso[1]!);
      history.replaceState(null, '', '#/');
    } else if (ssoError) history.replaceState(null, '', '#/');
    if (!getToken()) return setChecked(true);
    api<Me>('GET', '/me')
      .then((m) => {
        signedIn(m);
      })
      .catch(() => setToken(null))
      .finally(() => setChecked(true));
  }, [ssoError]);
  // An administrator turned a part of TeachAID on or off: the menu follows without a reload.
  useEvents((ev) => ev === 'features' && void api<Me>('GET', '/me').then(setMe).catch(() => {}));
  if (!checked) return null;
  if (!me)
    return (
      <AuthPage
        initialError={ssoError}
        onAuthed={(token, m) => {
          const back = pageToReturnTo();
          forgetReturn();
          setToken(token);
          signedIn(m);
          if (back?.who !== m.id) go('');
        }}
      />
    );
  return (
    <FeaturesOff value={me.off}>
      {setup.data?.publicDemo && me.email.endsWith('@demo.teachaid') && <DemoStrip me={me} />}
      {me.role === 'parent' ? <ParentShell me={me} /> : <Shell me={me} />}
    </FeaturesOff>
  );
}

function Shell({ me }: { me: Me }) {
  const route = useRoute();
  const classes = useLoad<ClassSummary[]>('/classes', [route[0], route[1]]);
  const progress = useLoad<ProgressView>(me.role === 'student' ? '/me/progress' : null, [route[0], route[1]]);
  const notes = useNotifications();
  const unreadMsgs = useUnreadMessages();
  const ob = useOnboarding();
  useOnboardingChanged(classes.reload);
  const staff = me.role !== 'student';
  const [section, id, sub, extra] = route;
  const role = me.role === 'admin' ? 'School admin' : me.role === 'teacher' ? 'Teacher' : 'Student';
  let page;
  if (section === 'class' && id && sub === 'student' && extra && staff) page = <StudentProfilePage classId={id} studentId={extra} />;
  else if (section === 'work' && id && sub && staff) page = <WorkPage assignmentId={id} studentId={sub} />;
  else if (section === 'class' && id) page = staff ? <TeacherClassPage classId={id} tab={sub ?? 'stream'} extra={extra} /> : <StudentClassPage classId={id} tab={sub ?? 'work'} />;
  else if (section === 'assignment' && id && sub === 'edit') page = <AssignmentEditor assignmentId={id} />;
  else if (section === 'assignment' && id && sub === 'print') page = <PrintPage assignmentId={id} staff={staff} />;
  else if (section === 'source' && id) page = <SourcePage key={id} id={id} page={Number(route[2]) || 1} />;
  else if (section === 'partner' && id && route[2]) page = <PartnerPage key={route[2]} classId={id} scenarioId={route[2]} />;
  else if (section === 'quiz' && id) page = <QuizPage key={id} quizId={id} />;
  else if (section === 'sub-plan' && staff) page = <SubPlanPage key={id ?? ''} day={id} />;
  else if (section === 'assistant' && staff) page = <AssistantPage />;
  else if (section === 'new-assignment' && id) page = <AssignmentEditor classId={id} initialCodes={sub ? sub.split(',') : undefined} />;
  else if (section === 'assignment' && id) page = staff ? <AssignmentResultsPage assignmentId={id} /> : <StudentAssignmentPage assignmentId={id} />;
  else if (section === 'submission' && id) page = <SubmissionPage submissionId={id} />;
  else if (section === 'self-study') page = <SelfStudyPage classId={id} />;
  else if (section === 'review' && id && sub && !staff) page = <ReviewQuizPage classId={id} code={sub} />;
  else if (section === 'adaptive' && !staff) page = id && sub ? <AdaptivePage classId={id} code={sub} /> : <AdaptiveListPage />;
  else if (section === 'group' && id) page = <GroupPage groupId={id} meId={me.id} staff={staff} />;
  else if (section === 'homework') page = staff ? <TeacherHomeworkPage /> : <HomeworkPage />;
  else if (section === 'grades' && !staff) page = <GradesPage meId={me.id} />;
  else if (section === 'progress' && !staff)
    page = (
      <>
        <ProgressPage />
        <div className="page no-top narrow-page">
          <InviteParentCard />
        </div>
      </>
    );
  else if (section === 'library' && staff) page = <LibraryPage meId={me.id} isAdmin={me.role === 'admin'} />;
  else if (section === 'report-card' && id) page = <ReportCardPage termId={id} studentId={sub ?? me.id} />;
  else if (section === 'report-cards' && id && sub && staff) page = <ClassReportCardsPage classId={id} termId={sub} />;
  else if (section === 'rubrics' && staff) page = <RubricsPage />;
  else if (section === 'banks' && staff) page = <BanksPage bankId={id} />;
  else if (section === 'study' && !staff) page = <StudyHubPage tab={id ?? 'prep'} />;
  else if (section === 'peer-review' && !staff) page = <StudyHubPage tab="peer" />;
  else if (section === 'checkins' && me.isCounsellor) page = <CheckinsPage />;
  else if (section === 'announcements' && staff) page = <AnnouncementsPage me={me} />;
  else if (section === 'interviews' && staff) page = <InterviewsTeacherPage />;
  else if (section === 'forms' && staff) page = <FormsPage me={me} formId={id} />;
  else if (section === 'guides' && staff) page = <GuidesPage guideId={id} />;
  else if (section === 'district' && me.isDistrict) page = <DistrictPage />;
  else if (section === 'ai-policy') page = <AiPolicyPage />;
  else if (section === 'calendar') page = <CalendarPage me={me} />;
  else if (section === 'tutor-arena' && !staff) page = <TutorArenaPage />;
  else if (section === 'join' && id && !staff) page = <JoinClassPage code={id.toUpperCase()} onJoined={classes.reload} />;
  else if (section === 'notifications') page = <NotificationsPage student={!staff} />;
  else if (section === 'project' && id) page = <ProjectPage key={id} groupId={id} meId={me.id} staff={staff} />;
  else if (section === 'events' && staff) page = <StaffEventsPage isAdmin={me.role === 'admin'} />;
  else if (section === 'timetable') page = <TimetablePage staff={staff} />;
  else if (section === 'surveys') page = <SurveysPage />;
  else if (section === 'training' && staff) page = <TrainingPage id={id} />;
  else if (section === 'bookings' && staff) page = <BookingsPage isAdmin={me.role === 'admin'} />;
  else if (section === 'office-hours') page = <OfficeHoursPage staff={staff} />;
  else if (section === 'clubs') page = id ? <ClubPage key={id} id={id} staff={staff} /> : <ClubsPage staff={staff} />;
  else if (section === 'volunteer' && !staff) page = <VolunteerPage name={me.name} />;
  else if (section === 'ai-course' && !staff) page = <AiCoursePage />;
  else if (section === 'messages') page = <MessagesPage threadId={id} me={me} />;
  else if (section === 'school' && staff) page = <SchoolPage isAdmin={me.role === 'admin'} tab={id ?? 'overview'} extra={sub} meId={me.id} />;
  else if (section === 'account') page = <AccountPage me={me} role={role} />;
  else page = <Home me={me} classes={classes.data} reload={classes.reload} error={classes.error} />;

  const at = (...names: string[]) => names.includes(section ?? '');
  const calendar = { href: '#/calendar', label: 'Calendar', icon: CalendarDays, active: at('calendar'), tour: 'calendar' };
  const messages = { href: '#/messages', label: 'Messages', icon: MessageCircle, active: at('messages'), count: unreadMsgs, tour: 'messages' };
  const alerts = { href: '#/notifications', label: 'Notifications', short: 'Alerts', icon: Bell, active: at('notifications'), count: notes.data?.unread, tour: 'notifications' };
  // An administrator with no classes of their own doesn’t need the teaching pages.
  const teaches = me.role === 'teacher' || (classes.data ?? []).length > 0;
  const groups: NavGroup[] = [
    {
      id: 'main',
      items: [
        { href: '#/', label: 'Home', icon: House, active: !section, tour: 'home' },
        ...(staff
          ? me.role === 'admin'
            ? [{ href: '#/school/people', label: 'People', icon: Users, active: at('school') && id === 'people' }]
            : [{ href: '#/homework', label: 'Homework', icon: ClipboardList, active: at('homework', 'assignment', 'work', 'submission') }]
          : [
              { href: '#/homework', label: 'Homework', icon: ClipboardList, active: at('homework', 'assignment') },
              { href: '#/grades', label: 'Grades', icon: GraduationCap, active: at('grades', 'report-card') },
            ]),
        ...(staff ? [...(me.role === 'admin' ? [calendar, messages, alerts] : [messages, alerts, calendar]), ...(teaches ? [{ href: '#/assistant', label: 'Class assistant', icon: Sparkles, active: at('assistant') }] : [])] : [alerts, messages, calendar]),
      ],
    },
    {
      id: 'classes',
      label: 'Classes',
      tour: 'classes',
      items: (classes.data ?? []).map((k) => ({ href: `#/class/${k.id}`, label: k.name, icon: BookOpen, active: at('class') && id === k.id })),
    },
    ...(staff
      ? [
          ...(teaches
            ? [
          {
            id: 'tools',
            label: 'Teaching tools',
            tour: 'school-tools',
            folded: true,
            items: [
              { href: '#/library', label: 'Assignment library', icon: LibraryBig, active: at('library') },
              { href: '#/banks', label: 'Question banks', icon: Layers, active: at('banks') },
              { href: '#/rubrics', label: 'Rubrics', icon: ListChecks, active: at('rubrics') },
              { href: '#/timetable', label: 'My timetable', icon: Clock, active: at('timetable') },
              { href: '#/bookings', label: 'Book a room', icon: DoorOpen, active: at('bookings'), part: 'bookings' as const },
              { href: '#/sub-plan', label: 'Substitute plan', icon: ClipboardList, active: at('sub-plan') },
            ],
          },
              ]
            : []),
          {
            id: 'community',
            label: 'Families and students',
            tour: 'community',
            folded: true,
            items: [
              { href: '#/announcements', label: 'Announcements', icon: Megaphone, active: at('announcements') },
              { href: '#/forms', label: 'Forms and fees', icon: FileSignature, active: at('forms'), part: 'forms' as const },
              { href: '#/interviews', label: 'Parent interviews', icon: Users, active: at('interviews'), part: 'interviews' as const },
              { href: '#/office-hours', label: 'Office hours', icon: Armchair, active: at('office-hours'), part: 'officeHours' as const },
              { href: '#/events', label: 'Events', icon: Ticket, active: at('events'), part: 'events' as const },
              { href: '#/clubs', label: 'Clubs and teams', icon: Trophy, active: at('clubs'), part: 'clubs' as const },
            ],
          },
          {
            id: 'staff',
            label: 'For staff',
            folded: true,
            items: [
              { href: '#/guides', label: 'How-to guides', icon: BookMarked, active: at('guides') },
              { href: '#/training', label: 'Staff training', icon: GraduationCap, active: at('training'), part: 'training' as const },
              { href: '#/surveys', label: 'Surveys', icon: Vote, active: at('surveys'), part: 'surveys' as const },
            ],
          },
          {
            id: 'school',
            label: 'School',
            items: [
              { href: '#/school', label: me.role === 'admin' ? 'Manage school' : 'Settings', icon: me.role === 'admin' ? School : Settings, active: at('school') && id !== 'people', tour: 'school' },
              ...(me.isCounsellor ? [{ href: '#/checkins', label: 'Student check-ins', icon: HeartHandshake, active: at('checkins'), part: 'moods' as const }] : []),
              ...(me.isDistrict ? [{ href: '#/district', label: 'District', icon: Building2, active: at('district') }] : []),
            ],
          },
        ]
      : [
          {
            id: 'learn',
            label: 'Study',
            tour: 'learn',
            items: [
              { href: '#/self-study', label: 'AI tutor', icon: Sparkles, active: at('self-study') },
              { href: '#/adaptive', label: 'Practice questions', icon: Target, active: at('adaptive', 'review') },
              { href: '#/study', label: 'Study hub', icon: Layers, active: at('study', 'peer-review') },
              { href: '#/progress', label: 'My progress', icon: Trophy, active: at('progress'), tag: progress.data?.enabled ? `Lv ${progress.data.level}` : undefined, tour: 'progress' },
            ],
          },
          {
            id: 'life',
            label: 'School life',
            folded: true,
            items: [
              { href: '#/timetable', label: 'My timetable', icon: Clock, active: at('timetable') },
              { href: '#/office-hours', label: 'Office hours', icon: Armchair, active: at('office-hours'), part: 'officeHours' as const },
              { href: '#/clubs', label: 'Clubs and teams', icon: Users, active: at('clubs'), part: 'clubs' as const },
              { href: '#/volunteer', label: 'Volunteer hours', icon: HeartHandshake, active: at('volunteer'), part: 'volunteer' as const },
              { href: '#/surveys', label: 'Surveys', icon: Vote, active: at('surveys'), part: 'surveys' as const },
            ],
          },
          {
            id: 'ai',
            label: 'About AI',
            folded: true,
            items: [
              { href: '#/ai-policy', label: 'AI rules', icon: ShieldCheck, active: at('ai-policy') },
              { href: '#/ai-course', label: 'Using AI well', icon: GraduationCap, active: at('ai-course') },
            ],
          },
        ]),
  ];
  // Pages with an id start fresh for each one, so nothing from the last class or student shows on the next.
  const pageKey = [section, section === 'messages' ? '' : id, at('work', 'class') && (section === 'work' || sub === 'student') ? `${sub}/${extra ?? ''}` : ''].join('/');

  return (
    <>
      <EmergencyBar />
      <AppFrame
        me={me}
        staff={staff}
        role={role}
        avatar={ob.data?.answers.emoji}
        groups={groups}
        pageKey={pageKey}
        bar={<LiveBar staff={staff} route={route} />}
      >
        <Suspense fallback={<Loading page />}>{page}</Suspense>
      </AppFrame>
      <NotificationToast items={notes.data?.items} />
      <OnboardingLayer me={me} />
    </>
  );
}

function NewClass({ onMade }: { onMade: () => void }) {
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const a = useAction();
  const create = () =>
    a.run(async () => {
      const { id } = await api<{ id: string }>('POST', '/classes', { name, subject });
      onMade();
      onboardingChanged();
      go(`class/${id}`);
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && !a.busy) void create();
      }}
    >
      <div className="row wrap">
        <input aria-label="Class name" placeholder="Class name, e.g. Biology 10" value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Subject" placeholder="Subject, e.g. Science" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <button type="submit" className="primary" disabled={!name.trim() || a.busy}>
          Create class
        </button>
      </div>
      <Err msg={a.error} />
    </form>
  );
}

function JoinClass({ onJoined }: { onJoined: () => void }) {
  const [joinCode, setJoinCode] = useState('');
  const a = useAction();
  const join = () =>
    a.run(async () => {
      const { id } = await api<{ id: string }>('POST', '/classes/join', { joinCode: joinCode.trim() });
      onJoined();
      onboardingChanged();
      go(`class/${id}`);
    });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (joinCode.trim() && !a.busy) void join();
      }}
    >
      <div className="row">
        <input aria-label="Class code" placeholder="Class code from your teacher" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} />
        <button type="submit" className="primary" disabled={!joinCode.trim() || a.busy}>
          Join
        </button>
      </div>
      <Err msg={a.error} />
    </form>
  );
}

function Home({ me, classes, reload, error }: { me: Me; classes: ClassSummary[] | null; reload: () => void; error: string | null }) {
  const staff = me.role !== 'student';
  const on = useOn();
  const none = !!classes && classes.length === 0;
  const hour = new Date().getHours();
  const greeting = (
    <>
      Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}
      <span className="wide-only">, {greetName(me.name)}</span>
    </>
  );
  if (me.role === 'admin')
    return (
      <div className="page">
        <h1>{greeting}</h1>
        <Err msg={error} />
        <SchoolHome />
        <AnnouncementsBar />
        <GettingStartedCard me={me} />
        {!none && (
          <TeacherDashboard title="Classes you teach" myName={me.name} />
        )}
      </div>
    );
  if (staff)
    return (
      <div className="page">
        {none && (
          <>
            <h1>{greeting}</h1>
            <div className="card narrow">
              <h3>Create your first class</h3>
              <NewClass onMade={reload} />
            </div>
          </>
        )}
        <Err msg={error} />
        {classes && !none && <TeacherDashboard title={greeting} myName={me.name} />}
        <GettingStartedCard me={me} />
        {!none && (
          <details className="fold narrow">
            <summary>Create another class</summary>
            <NewClass onMade={reload} />
          </details>
        )}
      </div>
    );
  return (
    <div className="page">
      <h1>Hi, {greetName(me.name)}</h1>
      <Err msg={error} />
      {none && (
        <div className="card narrow">
          <h3>Join your first class</h3>
          <JoinClass onJoined={reload} />
        </div>
      )}
      <AnnouncementsBar />
      {on('lunchBus') && <MyBusNote />}
      <div className="home-study">
        {!none && <HomeworkCard />}
        <TodayCard staff={false} />
      </div>
      {!none && (
        <>
          <section className="card no-sidebar-only">
            <h3>Your classes</h3>
            <ul className="list plain-links">
              {(classes ?? []).map((k) => (
                <li key={k.id}>
                  <a href={`#/class/${k.id}`}>
                    <strong>{k.name}</strong>
                    <span className="muted small block">{k.teacherName}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {on('moods') && <MoodCheckInCard />}
      <GettingStartedCard me={me} />
      {!none && (
        <details className="fold narrow">
          <summary>Join another class</summary>
          <JoinClass onJoined={reload} />
        </details>
      )}
    </div>
  );
}
