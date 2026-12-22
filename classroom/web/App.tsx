import { useEffect, useState } from 'react';
import type { ClassSummary, Me } from '../shared';
import { api, go, greetName, setToken, getToken, useLoad, useRoute } from './api';
import { AssignmentEditor } from './pages/AssignmentEditor';
import { AuthPage } from './pages/Auth';
import { SchoolPage } from './pages/School';
import { StudentAssignmentPage, StudentClassPage } from './pages/Student';
import { GroupPage, ReviewQuizPage, ReviewsCard, SelfStudyPage, TodayPlan } from './pages/Study';
import { SubmissionPage, AssignmentResultsPage } from './pages/Review';
import { TeacherClassPage } from './pages/Teacher';
import { TeacherDashboard } from './pages/Dashboard';
import { StudentProfilePage } from './pages/Profile';
import { WorkPage } from './pages/Work';
import { Err } from './ui';
import { CalendarPage } from './pages/Calendar';
import { ProgressPage } from './pages/Learning';
import { LibraryPage } from './pages/TeacherTools';
import type { ProgressView } from '../shared';
import { InviteParentCard, ParentShell } from './pages/Parent';
import { ClassReportCardsPage, ReportCardLinks, ReportCardPage, RubricsPage } from './pages/Marks';
import { TodayCard } from './pages/Daily';
import { BanksPage } from './pages/Banks';
import { MessagesPage, useUnreadMessages } from './pages/Messages';
import { AdaptiveListPage, AdaptivePage } from './pages/Tutoring';
import { AiPolicyPage, AnnouncementsBar, AnnouncementsPage, DistrictPage, FormsPage, GuidesPage, InterviewsTeacherPage } from './pages/Community';
import { CheckinsPage, GoalsCard, MoodCheckInCard, StudyHubPage } from './pages/Growth';
import { PartnerPage, SourcePage } from './pages/AiLearning';
import { AiCoursePage, ConfirmHoursPage, VolunteerPage } from './pages/StudentTools';
import { ClubPage, ClubsPage, OfficeHoursPage, ProjectPage } from './pages/Together';
import { MyBusNote, StaffEventsPage } from './pages/Family';
import { BookingsPage, EmergencyBar, SurveysPage, TimetablePage, TrainingPage } from './pages/SchoolLife';
import { LiveBar, QuizPage, SubPlanPage } from './pages/LiveClass';
import { AssistantPage, PrintPage } from './pages/TeacherTime';
import { NotificationToast, NotificationsPage, useNotifications } from './pages/Notifications';
import { GettingStartedCard, HelpMenu, JoinClassPage, OnboardingLayer, onboardingChanged, TutorArenaPage, useOnboarding } from './pages/Onboarding';

export function App() {
  // A volunteer supervisor has no account: their link opens one page and nothing else.
  const confirming = location.hash.match(/^#\/confirm-hours\/([\w-]+)$/);
  return confirming ? <ConfirmHoursPage token={confirming[1]!} /> : <SignedApp />;
}

function SignedApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [checked, setChecked] = useState(false);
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
        setMe(m);
        void api('POST', '/me/timezone', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => {});
      })
      .catch(() => setToken(null))
      .finally(() => setChecked(true));
  }, [ssoError]);
  if (!checked) return null;
  if (!me)
    return (
      <AuthPage
        initialError={ssoError}
        onAuthed={(token, m) => {
          setToken(token);
          setMe(m);
          go('');
        }}
      />
    );
  return me.role === 'parent' ? <ParentShell me={me} /> : <Shell me={me} />;
}

function Shell({ me }: { me: Me }) {
  const route = useRoute();
  const classes = useLoad<ClassSummary[]>('/classes', [route[0], route[1]]);
  const progress = useLoad<ProgressView>(me.role === 'student' ? '/me/progress' : null, [route[0], route[1]]);
  const notes = useNotifications();
  const unreadMsgs = useUnreadMessages();
  const ob = useOnboarding();
  const staff = me.role !== 'student';
  const signOut = async () => {
    await api('POST', `/logout?token=${encodeURIComponent(getToken() ?? '')}`).catch(() => {});
    setToken(null);
    // No hashchange: that would make open pages reload their data without a token.
    history.replaceState(null, '', '#/');
    location.reload();
  };
  const [section, id, sub, extra] = route;
  let page;
  if (section === 'class' && id && sub === 'student' && extra && staff) page = <StudentProfilePage classId={id} studentId={extra} />;
  else if (section === 'work' && id && sub && staff) page = <WorkPage assignmentId={id} studentId={sub} />;
  else if (section === 'class' && id) page = staff ? <TeacherClassPage classId={id} tab={sub ?? 'stream'} extra={extra} /> : <StudentClassPage classId={id} tab={sub ?? 'work'} />;
  else if (section === 'assignment' && id && sub === 'edit') page = <AssignmentEditor assignmentId={id} />;
  else if (section === 'assignment' && id && sub === 'print') page = <PrintPage assignmentId={id} staff={staff} />;
  else if (section === 'source' && id) page = <SourcePage key={id} id={id} page={Number(route[2]) || 1} />;
  else if (section === 'partner' && id && route[2]) page = <PartnerPage key={route[2]} classId={id} scenarioId={route[2]} />;
  else if (section === 'quiz' && id) page = <QuizPage key={id} quizId={id} />;
  else if (section === 'sub-plan' && staff) page = <SubPlanPage />;
  else if (section === 'assistant' && staff) page = <AssistantPage />;
  else if (section === 'new-assignment' && id) page = <AssignmentEditor classId={id} initialCodes={sub ? sub.split(',') : undefined} />;
  else if (section === 'assignment' && id) page = staff ? <AssignmentResultsPage assignmentId={id} /> : <StudentAssignmentPage assignmentId={id} />;
  else if (section === 'submission' && id) page = <SubmissionPage submissionId={id} />;
  else if (section === 'self-study') page = <SelfStudyPage classId={id} />;
  else if (section === 'review' && id && sub && !staff) page = <ReviewQuizPage classId={id} code={sub} />;
  else if (section === 'adaptive' && !staff) page = id && sub ? <AdaptivePage classId={id} code={sub} /> : <AdaptiveListPage />;
  else if (section === 'group' && id) page = <GroupPage groupId={id} meId={me.id} staff={staff} />;
  else if (section === 'progress' && !staff)
    page = (
      <>
        <ProgressPage />
        <div className="page no-top narrow-page">
          <ReportCardLinks studentId={me.id} />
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
  else if (section === 'messages') page = <div className="page"><MessagesPage threadId={id} me={me} /></div>;
  else if (section === 'school' && staff) page = <SchoolPage isAdmin={me.role === 'admin'} tab={id ?? 'overview'} extra={sub} meId={me.id} />;
  else page = <Home me={me} classes={classes.data} reload={classes.reload} error={classes.error} />;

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
          {staff && (
            <a href="#/assistant" className={section === 'assistant' ? 'nav active' : 'nav'}>
              Class assistant
            </a>
          )}
          <a href="#/calendar" className={section === 'calendar' ? 'nav active' : 'nav'} data-tour="calendar">
            Calendar
          </a>
          <a href="#/notifications" className={section === 'notifications' ? 'nav active' : 'nav'} data-tour="notifications">
            Notifications
            {!!notes.data?.unread && <span className="nav-count">{notes.data.unread > 99 ? '99+' : notes.data.unread}</span>}
          </a>
          <a href="#/messages" className={section === 'messages' ? 'nav active' : 'nav'} data-tour="messages">
            Messages
            {unreadMsgs > 0 && <span className="nav-count">{unreadMsgs}</span>}
          </a>
          <div className="nav-head" data-tour="classes">Classes</div>
          {(classes.data ?? []).map((k) => (
            <a key={k.id} href={`#/class/${k.id}`} className={section === 'class' && id === k.id ? 'nav active' : 'nav'}>
              {k.name}
            </a>
          ))}
          {!staff && (
            <>
              <div className="nav-head" data-tour="learn">Learn</div>
              <a href="#/self-study" className={section === 'self-study' ? 'nav active' : 'nav'}>
                Self-study tutor
              </a>
              <a href="#/progress" className={section === 'progress' ? 'nav active' : 'nav'} data-tour="progress">
                My progress
                {progress.data?.enabled && <span className="nav-level">Lv {progress.data.level}</span>}
              </a>
              <a href="#/adaptive" className={section === 'adaptive' ? 'nav active' : 'nav'}>
                Adaptive practice
              </a>
              <a href="#/study" className={section === 'study' || section === 'peer-review' ? 'nav active' : 'nav'}>
                Study hub
              </a>
              <a href="#/ai-course" className={section === 'ai-course' ? 'nav active' : 'nav'}>
                Using AI well
              </a>
              <a href="#/ai-policy" className={section === 'ai-policy' ? 'nav active' : 'nav'}>
                AI rules
              </a>
              <div className="nav-head">School life</div>
              <a href="#/timetable" className={section === 'timetable' ? 'nav active' : 'nav'}>
                My timetable
              </a>
              <a href="#/surveys" className={section === 'surveys' ? 'nav active' : 'nav'}>
                Surveys
              </a>
              <a href="#/office-hours" className={section === 'office-hours' ? 'nav active' : 'nav'}>
                Office hours
              </a>
              <a href="#/clubs" className={section === 'clubs' ? 'nav active' : 'nav'}>
                Clubs and teams
              </a>
              <a href="#/volunteer" className={section === 'volunteer' ? 'nav active' : 'nav'}>
                Volunteer hours
              </a>
            </>
          )}
          {staff && (
            <>
              <div className="nav-head" data-tour="community">Community</div>
              <a href="#/announcements" className={section === 'announcements' ? 'nav active' : 'nav'}>
                Announcements
              </a>
              <a href="#/interviews" className={section === 'interviews' ? 'nav active' : 'nav'}>
                Interviews
              </a>
              <a href="#/office-hours" className={section === 'office-hours' ? 'nav active' : 'nav'}>
                Office hours
              </a>
              <a href="#/clubs" className={section === 'clubs' ? 'nav active' : 'nav'}>
                Clubs and teams
              </a>
              <a href="#/events" className={section === 'events' ? 'nav active' : 'nav'}>
                Events
              </a>
              <a href="#/forms" className={section === 'forms' ? 'nav active' : 'nav'}>
                Forms and fees
              </a>
              <div className="nav-head" data-tour="school-tools">School</div>
              <a href="#/timetable" className={section === 'timetable' ? 'nav active' : 'nav'}>
                My timetable
              </a>
              <a href="#/bookings" className={section === 'bookings' ? 'nav active' : 'nav'}>
                Rooms and equipment
              </a>
              <a href="#/training" className={section === 'training' ? 'nav active' : 'nav'}>
                Staff training
              </a>
              <a href="#/surveys" className={section === 'surveys' ? 'nav active' : 'nav'}>
                Surveys
              </a>
              <a href="#/library" className={section === 'library' ? 'nav active' : 'nav'}>
                Library
              </a>
              <a href="#/rubrics" className={section === 'rubrics' ? 'nav active' : 'nav'}>
                Rubrics
              </a>
              <a href="#/banks" className={section === 'banks' ? 'nav active' : 'nav'}>
                Question banks
              </a>
              {me.isCounsellor && (
                <a href="#/checkins" className={section === 'checkins' ? 'nav active' : 'nav'}>
                  Check-ins
                </a>
              )}
              <a href="#/guides" className={section === 'guides' ? 'nav active' : 'nav'}>
                Staff guides
              </a>
              {me.isDistrict && (
                <a href="#/district" className={section === 'district' ? 'nav active' : 'nav'}>
                  District
                </a>
              )}
              <a href="#/school" className={section === 'school' ? 'nav active' : 'nav'} data-tour="school">
                {me.role === 'admin' ? 'School' : 'Settings and AI'}
              </a>
            </>
          )}
        </nav>
        <HelpMenu staff={staff} />
        <div className="me">
          {ob.data?.answers.emoji && <span className="me-avatar">{ob.data.answers.emoji}</span>}
          <div>
            <strong>{me.name}</strong>
            <div className="muted small">{me.role === 'admin' ? 'School admin' : me.role === 'teacher' ? 'Teacher' : 'Student'}</div>
          </div>
          <button className="link" onClick={signOut}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <LiveBar staff={staff} route={route} />
        {page}
      </main>
      <NotificationToast items={notes.data?.items} />
      <OnboardingLayer me={me} />
    </div>
  );
}

function Home({ me, classes, reload, error }: { me: Me; classes: ClassSummary[] | null; reload: () => void; error: string | null }) {
  const staff = me.role !== 'student';
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    setErr(null);
    try {
      const { id } = await api<{ id: string }>('POST', '/classes', { name, subject });
      setName('');
      setSubject('');
      reload();
      onboardingChanged();
      go(`class/${id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const join = async () => {
    setErr(null);
    try {
      const { id } = await api<{ id: string }>('POST', '/classes/join', { joinCode });
      reload();
      onboardingChanged();
      go(`class/${id}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (staff && classes && classes.length > 0)
    return (
      <>
        <div className="page no-bottom">
          <GettingStartedCard me={me} />
          <AnnouncementsBar />
          <TodayCard staff />
        </div>
        <TeacherDashboard me={me} />
        <div className="page no-top">
          <div className="card narrow">
            <h3>Create another class</h3>
            <div className="row">
              <input placeholder="Class name, e.g. Biology 10" value={name} onChange={(e) => setName(e.target.value)} />
              <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
              <button className="primary" disabled={!name.trim()} onClick={create}>
                Create
              </button>
            </div>
            <Err msg={err} />
          </div>
        </div>
      </>
    );
  return (
    <div className="page">
      <h1>Hi, {greetName(me.name)}</h1>
      <Err msg={error} />
      <GettingStartedCard me={me} />
      <AnnouncementsBar />
      {!staff && <MyBusNote />}
      {!staff && <TodayCard staff={false} />}
      {!staff && <MoodCheckInCard />}
      {!staff && (
        <div className="home-study">
          <TodayPlan />
          <div>
            <GoalsCard />
            <ReviewsCard />
          </div>
        </div>
      )}
      {!staff && <h2 className="section-title">Your classes</h2>}
      <div className="grid cards">
        {(classes ?? []).map((k) => (
          <a key={k.id} className="card class-card" href={`#/class/${k.id}`}>
            <div className="class-name">{k.name}</div>
            <div className="muted">{k.subject || 'Class'}</div>
            <div className="muted small">{staff ? `${k.studentCount} students · join code ${k.joinCode}` : k.teacherName}</div>
          </a>
        ))}
        {classes && classes.length === 0 && <div className="card muted">{staff ? 'Create your first class below.' : 'Join a class with the code from your teacher.'}</div>}
      </div>
      {staff ? (
        <div className="card narrow">
          <h3>Create a class</h3>
          <div className="row">
            <input placeholder="Class name, e.g. Biology 10" value={name} onChange={(e) => setName(e.target.value)} />
            <input placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            <button className="primary" disabled={!name.trim()} onClick={create}>
              Create
            </button>
          </div>
          <Err msg={err} />
        </div>
      ) : (
        <div className="card narrow">
          <h3>Join a class</h3>
          <div className="row">
            <input placeholder="Class code" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} />
            <button className="primary" disabled={!joinCode.trim()} onClick={join}>
              Join
            </button>
          </div>
          <Err msg={err} />
        </div>
      )}
    </div>
  );
}
