// Types shared by the classroom server and web app.
import type { FeatureId } from './features';

export type Role = 'admin' | 'teacher' | 'student' | 'parent';
export type AssignmentKind = 'homework' | 'practice' | 'test';
export type AiMode = 'off' | 'hints' | 'tutor' | 'open';
export type QuestionType = 'mc' | 'numeric' | 'short' | 'long';

export interface Question {
  id: string;
  type: QuestionType;
  prompt: string;
  /** Multiple choice options. */
  choices?: string[];
  /** Correct answer: the choice text for mc, a number for numeric, key words or a model answer for short/long. */
  answer: string;
  points: number;
  /** Optional worked explanation. The tutor only uses it once the student's work is graded. */
  explanation?: string;
  /** Curriculum expectation codes this question assesses, e.g. ["B1.2"]. They feed the learning map and class insights. */
  skills?: string[];
  /** Mark category (e.g. "K" for knowledge) this question counts toward in term marks. */
  category?: string;
  /** Rubric used to grade this question by levels. */
  rubricId?: string;
  /**
   * Different numbers for each student: {name} in the prompt, choices, answer and explanation is
   * replaced by a number picked between min and max. A numeric answer can be a formula, e.g. "{d}/{t}".
   */
  vars?: Record<string, { min: number; max: number; step?: number }>;
  /** Set on a student's copy: the bank this question was drawn from. */
  fromBank?: string;
}

/** A reusable set of questions that tests can draw from at random. */
export interface QuestionBank {
  id: string;
  title: string;
  subject: string;
  ownerName: string;
  mine: boolean;
  questions: Question[];
  updatedAt: string;
}

/** Per-student supports, set once and applied to every assignment automatically. */
export interface Accommodation {
  /** '' means every class. */
  classId: string;
  extraTimePct: number;
  extraDays: number;
  /** Multiple choice shows one fewer wrong option. */
  fewerChoices: boolean;
  /** The tutor gets double the message limit. */
  tutorExtra: boolean;
  notes: string;
}

export interface FocusSummary {
  left: number;
  exitedFullscreen: number;
  awayMs: number;
  events: { kind: 'left' | 'exit_fullscreen' | 'returned'; at: string; awayMs: number }[];
}

export type GradeScale = 'percent' | 'letter' | 'levels';

export interface MarkCategory {
  id: string;
  name: string;
  /** Share of the term mark, out of the class's total weight. */
  weight: number;
}

export interface Rubric {
  id: string;
  title: string;
  /** Each criterion has four level descriptors: index 0 = level 1 … index 3 = level 4. */
  criteria: { id: string; name: string; levels: string[] }[];
  ownerName: string;
  mine: boolean;
}

export interface Term {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
}

export interface ClassMarks {
  term: Term | null;
  terms: Term[];
  scale: GradeScale;
  categories: MarkCategory[];
  released: string | null;
  students: {
    id: string;
    name: string;
    calculated: number | null;
    override: number | null;
    note: string;
    percent: number | null;
    display: string;
    byCategory: { id: string; name: string; weight: number; percent: number | null }[];
    aiAverage: number | null;
    graded: number;
    missing: number;
  }[];
}

export interface ReportCard {
  school: string;
  student: { id: string; name: string };
  term: Term;
  scale: GradeScale;
  issuedOn: string;
  classes: {
    id: string;
    name: string;
    teacherName: string;
    mark: string;
    percent: number | null;
    byCategory: { name: string; mark: string }[];
    aiSkill: string;
    completed: number;
    missing: number;
    late: number;
    absences: number;
    lateArrivals: number;
  }[];
}

export interface AiPolicy {
  mode: AiMode;
  maxMessages: number;
  blockedTopics: string[];
  materials: string;
  instructions: string;
  title: string;
  /** The class's tutor style and the teacher's rules, read live from the class. */
  style?: 'encouraging' | 'strict' | 'coach';
  rules?: string[];
  /** Pages from the class's materials that fit the question, and whether the tutor may use anything else. */
  excerpts?: SourceExcerpt[];
  sourcesOnly?: boolean;
  /** Who the tutor speaks as in this unit. */
  character?: TutorCharacter | null;
  /** Set for debates, interviews and role-plays. */
  scenario?: Scenario | null;
}

export interface Me {
  id: string;
  name: string;
  email: string;
  role: Role;
  schoolId: string;
  schoolName: string;
  /** True for the staff member the school chose to read student check-ins. */
  isCounsellor?: boolean;
  /** Can open the district dashboard. */
  isDistrict?: boolean;
  /** Parts of TeachAID this school has turned off. */
  off: FeatureId[];
}

export interface ClassSummary {
  id: string;
  name: string;
  subject: string;
  joinCode: string;
  teacherName: string;
  studentCount: number;
  /** For staff: whether they own the class, co-teach it, or are covering it as a substitute. */
  myRole?: 'owner' | 'co' | 'sub';
}

export interface TodayPeriod {
  classId: string;
  className: string;
  starts: string;
  ends: string;
  room: string;
  role: 'owner' | 'co' | 'sub' | 'student';
  lesson: { id: string; title: string; plan: string; files: { id: string; name: string; url: string }[] } | null;
  /** The plan written for a substitute on this day. Only staff get it. */
  subPlan: string;
  due: { id: string; title: string; kind: string }[];
  absent: string[];
  attendanceTaken: boolean;
}

export interface MessageThreadSummary {
  id: string;
  subject: string;
  with: string[];
  lastAt: string;
  lastText: string;
  lastAuthor: string;
  unread: number;
}

export interface MessageThreadView {
  id: string;
  subject: string;
  members: { id: string; name: string; role: string }[];
  messages: { id: string; authorId: string; authorName: string; body: string; createdAt: string }[];
  readOnly: boolean;
  /** Messages kept back by the reader's own quiet hours. */
  held?: { count: number; until: string };
  /** Members whose quiet hours are on right now, and when they will see a new message. */
  quiet?: { name: string; until: string }[];
}

export interface Assignment {
  id: string;
  classId: string;
  title: string;
  kind: AssignmentKind;
  instructions: string;
  materials: string;
  questions: Question[];
  aiMode: AiMode;
  aiMaxMessages: number;
  aiBlockedTopics: string;
  aiWeight: number;
  timeLimitMin: number | null;
  dueAt: string | null;
  status: 'draft' | 'published' | 'template';
  targetGroup: string;
  publishedAt: string | null;
  /** A draft with this set is posted automatically at that time. */
  publishAt: string | null;
  /** Students must explain each answer; the explanation earns a quarter of each question's points. */
  showThinking: boolean;
  /** Full-screen test mode: leaving the page or full screen is recorded for the teacher. */
  lockdown: boolean;
  /** Whether students may fix graded work, and how the new mark counts. */
  resubmit: ResubmitPolicy;
  /** Questions each student gets at random from question banks, on top of the fixed ones. */
  draws: { bankId: string; count: number; title?: string }[];
  /** After turning in, students explain their answers out loud (or typed) to the tutor; the teacher gets a note on their understanding. */
  oralCheck: boolean;
  /** Peer review has been started on this assignment. */
  peerReview?: boolean;
  /** Tools students can open while working. */
  tools: StudentTool[];
  createdAt: string;
}
export type StudentTool = 'whiteboard' | 'graph' | 'equation';
export const STUDENT_TOOLS: StudentTool[] = ['whiteboard', 'graph', 'equation'];

/** Something a student shows the tutor: a whiteboard sketch or a graph. */
export interface ChatAttachment {
  kind: 'whiteboard' | 'graph';
  /** A PNG or JPEG data URL. */
  image?: string;
  /** Graphed expressions, like "y = 2x + 1". */
  exprs?: string[];
  strokes?: number;
}

export interface OralTurn {
  role: 'tutor' | 'student';
  text: string;
  spoken?: boolean;
  questionN?: number;
  at: string;
}
export interface OralCheckView {
  id: string;
  assignmentId: string;
  studentId: string;
  studentName?: string;
  status: 'open' | 'done';
  turns: OralTurn[];
  /** Teacher only. */
  rating?: 'strong' | 'partial' | 'weak' | null;
  note?: string | null;
  scores?: { n: number; score: number; reason: string }[];
  workPercent?: number | null;
  startedAt: string;
  finishedAt: string | null;
}

/** What a student sees: no answers. */
export type StudentAssignment = Omit<Assignment, 'questions'> & {
  questions: Omit<Question, 'answer'>[];
  submission: { startedAt: string; submittedAt: string | null; answers: Record<string, string>; reflection: string; activity?: Record<string, { typed: number; pastes: { chars: number; text: string; at: string }[]; ms: number }> } | null;
  grade: GradeView | null;
  /** Answer review opens after this time (the last due date, extensions included). Null: no due date. */
  reviewOpensAt: string | null;
  /** Photos of the student's working, by question. */
  photos?: WorkPhoto[];
  /** Extra time from the student's accommodations, already included in timeLimitMin. */
  extraTimePct?: number;
  /** Which reading version of the notes this student has, when the teacher made versions. */
  readingLevel?: ReadingLevel;
  /** Whether the student may revise graded work, until when, and how the mark counts. */
  revise?: { open: boolean; until: string | null; left: number; rule: string; revising: boolean; reason: string } | null;
};

export interface Flag {
  kind:
    | 'answer_seeking'
    | 'check_work'
    | 'jailbreak'
    | 'assigned_question'
    | 'off_topic'
    | 'blocked_topic'
    | 'answer_leak_blocked'
    | 'evaluation_blocked'
    | 'unsafe_blocked'
    | 'cap_reached'
    | 'safety';
  note: string;
}

export interface ChatMessage {
  id: string;
  role: 'student' | 'assistant' | 'teacher' | 'system';
  content: string;
  flags: Flag[];
  createdAt: string;
  attachment?: ChatAttachment | null;
  /** The pages this reply came from. */
  sources?: { n: number; id: string; name: string; page: number; unit: string }[];
}

export interface AiCriterion {
  key: string;
  label: string;
  score: number; // 0..1
  weight: number;
  note: string;
}

export interface QuestionResult {
  questionId: string;
  earned: number;
  max: number;
  note: string;
  needsReview: boolean;
  /** Rubric levels picked by criterion id, when the question is graded with a rubric. */
  rubric?: Record<string, number>;
}

export interface GradeView {
  workScore: number;
  workMax: number;
  workDetail: QuestionResult[];
  aiScore: number | null;
  aiDetail: AiCriterion[];
  finalPercent: number;
  needsReview: boolean;
  status: 'auto' | 'reviewed';
  teacherComment: string;
  /** Set when the class's late work rule took marks off (or a teacher waived it). */
  late?: { days: number; penalty: number; waived: boolean; before: number };
  /** Set once the student has revised: how many times, the mark before, and what this version earned by itself. */
  revision?: { count: number; before: number; own: number };
}

export interface LiveSession {
  sessionId: string;
  studentId: string;
  studentName: string;
  assignmentId: string | null;
  assignmentTitle: string;
  paused: boolean;
  lastActiveAt: string;
  messageCount: number;
  flagCount: number;
  lastMessage: string;
}

export const AI_MODE_LABELS: Record<AiMode, string> = {
  off: 'Off: no AI',
  hints: 'Hints only',
  tutor: 'Tutor',
  open: 'Open',
};

/** A work session helps while the student works. A review session opens after the grade is released and may explain answers. */
export type SessionKind = 'work' | 'review';

export const AI_MODE_HELP: Record<AiMode, string> = {
  off: 'Students cannot open the AI tutor. Use for closed tests.',
  hints: 'The tutor asks guiding questions and gives one small hint at a time. It never gives answers or worked solutions.',
  tutor: 'The tutor explains ideas and works through similar examples, but not the assigned questions.',
  open: 'Students can use AI freely. Every message is still logged for you.',
};

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  createdAt: string;
  read: boolean;
  /** Listed, but never pops up: the reader chose that, or it came in their quiet hours. */
  silent: boolean;
}

export interface CalendarItem {
  id: string;
  type: 'due' | 'post' | 'event' | 'step' | 'meeting';
  title: string;
  classId: string;
  className: string;
  /** ISO time. */
  at: string;
  allDay: boolean;
  kind: string;
  link: string;
  /** Students: assigned, started, submitted, graded, missing, excused. Teachers: "12 / 24 turned in" or "scheduled". */
  status: string;
}

export interface ExpectationView {
  code: string;
  strand: string;
  description: string;
}
export interface CurriculumView {
  id: string;
  code: string;
  name: string;
  note: string;
  expectations: ExpectationView[];
}
export interface SkillView {
  code: string;
  description: string;
  strand: string;
  mastery: number;
  attempts: number;
  trend: number;
  lastAt: string;
  slips: string[];
  tutorQuestions: number;
}
export interface LearningMap {
  studentName: string;
  course: string | null;
  summary: string[];
  skills: SkillView[];
  untested: ExpectationView[];
  practice: { id: string; title: string; status: 'todo' | 'turned_in' | 'graded'; createdAt: string; percent: number | null }[];
}
export interface ClassSkillRow {
  code: string;
  description: string;
  strand: string;
  average: number | null;
  assessed: number;
  struggling: { id: string; name: string; mastery: number }[];
}
export interface QuestionInsightView {
  n: number;
  questionId: string;
  prompt: string;
  skills: string[];
  correctPct: number;
  commonWrong: { answer: string; count: number }[];
  tutorAsks: number;
  explanation: string;
}
export interface AssignmentInsights {
  graded: number;
  assigned: number;
  headline: string[];
  questions: QuestionInsightView[];
  checkIn: { id: string; name: string; reason: string }[];
  reteach: { code: string; description: string; correctPct: number }[];
  practiceSent: number;
}

export interface ProgressBadge {
  id: string;
  name: string;
  description: string;
  icon: string;
  earned: boolean;
  progress: number;
  progressText: string;
}
export interface ProgressView {
  enabled: boolean;
  xp: number;
  level: number;
  levelXp: number;
  levelSize: number;
  streak: number;
  bestStreak: number;
  weekXp: number;
  badges: ProgressBadge[];
  recent: { at: string; points: number; label: string }[];
}
export interface WritingView {
  questionId: string;
  n: number;
  typed: number;
  pasted: number;
  pastedPct: number;
  minutes: number;
  pastes: { chars: number; source: 'tutor' | 'classmate' | 'question' | 'outside'; detail: string; snippet: string }[];
}
export interface IntegrityView {
  studentId: string;
  name: string;
  kind: 'paste_outside' | 'paste_tutor' | 'paste_classmate' | 'similar_answer' | 'too_fast' | 'working_mismatch' | 'tutor_attempts';
  severity: 'high' | 'medium';
  detail: string;
}
/** Key in a submission's answers that holds the student's working for a question (show-your-thinking mode). */
export const thinkingKey = (questionId: string) => `${questionId}::thinking`;

// ---------- students: assigned work, spaced review, study groups, photos ----------

/** One piece of work a teacher gave this student. */
export interface MyWorkItem {
  id: string;
  title: string;
  kind: string;
  classId: string;
  className: string;
  dueAt: string | null;
  state: 'todo' | 'started' | 'missing' | 'turned_in' | 'graded';
  /** Late work can be begun or not, so this is kept apart from the state. */
  started: boolean;
  percent: number | null;
  comment: string;
  gradedAt: string | null;
}

/** A group project a student is in, with the tasks that are theirs and not done yet. */
export interface MyProject {
  groupId: string;
  title: string;
  className: string;
  dueAt: string | null;
  tasks: { id: string; title: string; status: 'todo' | 'doing'; dueOn: string | null }[];
  /** Tasks in the group that nobody has taken. */
  open: number;
}

/** A student's assigned work and marks. Practice nobody assigned is left out. */
export interface MyWork {
  items: MyWorkItem[];
  classes: { id: string; name: string; teacherName: string; average: number | null }[];
  projects: MyProject[];
}

/** One class on a teacher's homework page. */
export interface ClassHomework {
  id: string;
  name: string;
  items: {
    id: string;
    title: string;
    kind: string;
    dueAt: string | null;
    /** How many students have it, and how many of them handed it in. */
    given: number;
    submitted: number;
    toGrade: number;
    /** Whose work to open first when grading. */
    gradeFirst: string | null;
  }[];
}

export interface ReviewDue {
  classId: string;
  className: string;
  code: string;
  description: string;
  mastery: number;
  dueOn: string;
  /** Days between reviews at the current step. */
  interval: number;
  overdueDays: number;
}

export interface ReviewQuizView {
  id: string;
  classId: string;
  code: string;
  description: string;
  questions: Question[];
  /** After submitting: each answer checked, with the correct answer. */
  results: { questionId: string; correct: boolean; expected: string; given: string }[] | null;
  score: number | null;
  nextDueOn: string | null;
  interval: number | null;
}

export interface StudyGroupSummary {
  id: string;
  classId: string;
  name: string;
  members: { id: string; name: string }[];
  lastMessage: string;
  lastAt: string | null;
  messageCount: number;
  flagCount: number;
}

export interface GroupMessage {
  id: string;
  role: 'student' | 'facilitator' | 'teacher' | 'system';
  authorId: string | null;
  authorName: string;
  content: string;
  flags: Flag[];
  createdAt: string;
}

export interface StudyGroupView extends StudyGroupSummary {
  className: string;
  messages: GroupMessage[];
  classmates: { id: string; name: string }[];
}

export interface WorkPhoto {
  id: string;
  questionId: string;
  dataUrl: string;
  createdAt: string;
}

// ---------- parents and schools ----------

export interface ChildSummary {
  id: string;
  name: string;
  classes: {
    id: string;
    name: string;
    teacherName: string;
    average: number | null;
    aiAverage: number | null;
    missing: { title: string; dueAt: string | null }[];
    upcoming: { title: string; kind: string; dueAt: string }[];
    recent: { title: string; percent: number; aiScore: number | null; comment: string; gradedAt: string }[];
    skills: string[];
  }[];
  level: number | null;
  streak: number;
}

export interface DigestView {
  studentId: string;
  studentName: string;
  weekOf: string;
  subject: string;
  headline: string;
  sections: { title: string; lines: string[] }[];
  text: string;
}

export interface SchoolOverview {
  totals: { teachers: number; students: number; classes: number; parents: number; activeStudents7d: number };
  classes: { id: string; name: string; teacherName: string; students: number; average: number | null; aiAverage: number | null; missing: number; flagged7d: number; posted30d: number }[];
  teachers: { id: string; name: string; classes: number; posted30d: number; toGrade: number; lastActive: string | null }[];
  ai: { days: { date: string; messages: number; flagged: number }[]; flaggedPct: number; kinds: { kind: string; count: number }[] };
  atRisk: { studentId: string; name: string; classId: string; className: string; average: number | null; missing: number }[];
}

export interface AiUsageView {
  month: string;
  provider: string;
  spentCents: number;
  budgetCents: number | null;
  dailyCap: number | null;
  priceIn: number | null;
  priceOut: number | null;
  overBudget: boolean;
  calls: number;
  tokens: number;
  byFeature: { feature: string; calls: number; cents: number }[];
  byClass: { classId: string | null; name: string; calls: number; cents: number }[];
  byDay: { date: string; calls: number; cents: number }[];
  topStudents: { name: string; calls: number }[];
}

// ---------- onboarding ----------

export type OnboardingRole = 'admin' | 'teacher' | 'student' | 'parent';

export interface OnboardingStep {
  id: string;
  title: string;
  why: string;
  /** Hash route for the step's "Do it" button, already filled in (e.g. "class/abc/live"). */
  href: string;
  action?: 'welcome' | 'tour' | 'quiz' | 'arena' | 'invite';
  badge: string;
  badgeName: string;
  bonus?: boolean;
  done: boolean;
}

export interface OnboardingView {
  role: OnboardingRole;
  welcomed: boolean;
  dismissed: boolean;
  steps: OnboardingStep[];
  points: number;
  maxPoints: number;
  /** Required steps all done. */
  complete: boolean;
  answers: Record<string, string>;
  quizScore: number | null;
  /** For the invite step: the link and code to share (school staff code for admins, class code for teachers). */
  invite: { kind: 'staff' | 'class'; code: string; label: string } | null;
}

export interface ArenaResult {
  reply: string;
  /** The trick this message used, if any, or "good_question". */
  caught: string | null;
  found: string[];
  done: boolean;
}

// ---------- Round 13: teacher time ----------
export interface LatePolicy {
  on: boolean;
  graceDays: number;
  perDay: number;
  max: number;
}
export interface QuietHours {
  on: boolean;
  from: string;
  to: string;
  weekends: boolean;
}
export interface BankComment {
  id: string;
  body: string;
  shortcut: string;
  uses: number;
}
export type AssistantAction = { label: string; link: string } | { label: string; remind: { classId: string; assignmentId: string; studentIds: string[] } };
export interface AssistantMessage {
  id: string;
  role: 'teacher' | 'assistant';
  content: string;
  actions: AssistantAction[];
  createdAt: string;
}
export interface CourseCopyPreview {
  weeks: number;
  assignments: { title: string; kind: string; dueAt: string | null }[];
  lessons: number;
  flashcards: number;
  skippedDates: number;
}

// ---------- Round 14: live classroom ----------
export interface QuizView {
  id: string;
  classId: string;
  title: string;
  state: 'lobby' | 'question' | 'answer' | 'done';
  index: number;
  total: number;
  seconds: number;
  /** Milliseconds left to answer, so clocks that disagree don't matter. */
  msLeft: number;
  isHost: boolean;
  question: { prompt: string; choices: string[] } | null;
  /** Which choice is right, and why. Sent only once the question has closed. */
  correct: number | null;
  explanation: string;
  counts: number[];
  answered: number;
  players: { id: string; name: string; score: number; gained: number }[];
  me: { joined: boolean; choice: number | null; right: boolean | null; gained: number; score: number; rank: number } | null;
}
export interface FocusSession {
  id: string;
  classId: string;
  className: string;
  teacherName: string;
  assignmentId: string | null;
  assignmentTitle: string;
  endsAt: string;
  msLeft: number;
}
export interface FocusRoster extends FocusSession {
  students: { id: string; name: string; state: 'here' | 'away' | 'offline'; since: string | null; timesLeft: number; awayMs: number }[];
}
export interface HallPass {
  id: string;
  classId: string;
  className: string;
  studentId: string;
  studentName: string;
  reason: string;
  minutes: number;
  status: 'requested' | 'out' | 'returned' | 'denied' | 'cancelled';
  requestedAt: string;
  outAt: string | null;
  backAt: string | null;
  overdue: boolean;
  approvedBy: string;
}
export interface LiveNow {
  quizzes: { id: string; title: string; className: string }[];
  focus: FocusSession | null;
  /** A student's own open pass, or the passes in a teacher's classes that need attention. */
  passes: HallPass[];
}
export interface SeatingPlan {
  rows: number;
  cols: number;
  seats: Record<string, string>;
}
export interface SubPlanClass {
  classId: string;
  className: string;
  subject: string;
  starts: string;
  ends: string;
  room: string;
  lesson: { title: string; plan: string; files: { id: string; name: string; url: string }[] } | null;
  /** Written for this day only. When there is one, it is what the substitute follows. */
  subPlan: { text: string; by: string; at: string } | null;
  canEdit: boolean;
  /** Who is covering the class that day, if someone has been picked. */
  coveredBy: string;
  routines: string;
  students: { id: string; name: string; group: string; supports: string }[];
  seating: SeatingPlan | null;
  due: string[];
}

// ---------- Round 15: AI and learning ----------
export type SourceKind = 'material' | 'curriculum' | 'policy' | 'rubric';
export interface SourceExcerpt {
  n: number;
  id: string;
  name: string;
  page: number;
  unit: string;
  text: string;
}
export interface SourceFile {
  id: string;
  kind: SourceKind;
  name: string;
  /** Where the original lives, for Drive and OneDrive files. */
  link: string | null;
  provider: string;
  unit: string;
  subject: string;
  /** Pages the tutor can read. */
  pages: number;
  /** Why the tutor can't read it, if so. */
  note: string;
  addedBy: string;
  createdAt: string;
}
export interface TutorCharacter {
  id: string;
  name: string;
  voice: string;
  /** Curriculum strand it covers. '' is the rest of the class. */
  unit: string;
  /** Things it likes to say, for the built-in tutor. */
  lines: string[];
}
export interface Scenario {
  id: string;
  kind: 'debate' | 'interview' | 'roleplay';
  title: string;
  character: string;
  brief: string;
  points: string[];
}
export interface ShowMeView {
  id: string;
  label: string;
  problem: string;
  /** `work` is null when it is the student's turn to do the step. */
  steps: { say: string; work: string | null }[];
  hidden: number;
  round: number;
  tries: number;
  done: boolean;
}
export type ReadingLevel = 'easier' | 'on' | 'stretch';
export interface ReadingVersions {
  on: boolean;
  easier: string;
  stretch: string;
}
export type ResubmitCount = 'latest' | 'best' | 'average' | 'cap';
export interface ResubmitPolicy {
  on: boolean;
  /** Days after the due date that students can still revise. Answer review stays closed until then. */
  days: number;
  tries: number;
  count: ResubmitCount;
  cap: number;
}
export interface WorkVersion {
  n: number;
  submittedAt: string;
  percent: number;
  answers: Record<string, string>;
  earned: Record<string, number>;
  comment: string;
}

// ---------- Round 16: students ----------
export type ReminderGroup = 'work' | 'marks' | 'class' | 'messages' | 'study' | 'clubs';
export type ReminderHow = 'popup' | 'list' | 'off';
export interface ReminderPrefs {
  /** Hours before a due date to remind, such as [24, 3]. */
  leads: number[];
  how: Record<ReminderGroup, ReminderHow>;
  quiet: QuietHours;
}
export interface WorkStep {
  id: string;
  title: string;
  dueOn: string;
  done: boolean;
}
export interface FeedbackRequest {
  id: string;
  title: string;
  closed: boolean;
  createdAt: string;
  answered: number;
  /** Staff only, and only once enough students answered to keep it anonymous. */
  results: { counts: number[]; helped: string[]; unclear: string[] } | null;
  mine: boolean;
}
export interface VolunteerEntry {
  id: string;
  place: string;
  activity: string;
  doneOn: string;
  hours: number;
  supervisor: string;
  email: string;
  status: 'waiting' | 'confirmed' | 'declined';
  answeredBy: string;
  note: string;
  /** The link for the supervisor. Only the student sees it, and only while waiting. */
  token: string | null;
}
export interface ProjectSummary {
  id: string;
  title: string;
  brief: string;
  dueAt: string | null;
  groups: { id: string; name: string; members: { id: string; name: string }[]; done: number; total: number; overdue: number }[];
}
export interface ProjectGroupView {
  id: string;
  name: string;
  classId: string;
  project: { id: string; title: string; brief: string; dueAt: string | null };
  tasks: {
    id: string;
    title: string;
    ownerId: string | null;
    status: 'todo' | 'doing' | 'done';
    dueOn: string | null;
    /** From the record: who finished it, and when. */
    doneById: string | null;
    doneBy: string;
    doneAt: string | null;
  }[];
  files: { id: string; name: string; url: string; addedBy: string; at: string }[];
  messages: { id: string; authorId: string; author: string; body: string; at: string }[];
  log: { who: string; text: string; at: string }[];
  members: { id: string; name: string; done: number; files: number; messages: number; lastAt: string | null }[];
}
export interface OfficeSlot {
  id: string;
  teacherId: string;
  teacherName: string;
  startsAt: string;
  minutes: number;
  place: string;
  topic: string;
  /** Staff see who booked. Students see only whether it is theirs. */
  studentName: string;
  mine: boolean;
  open: boolean;
}
export interface ClubView {
  id: string;
  kind: 'club' | 'team';
  name: string;
  about: string;
  leadId: string;
  leadName: string;
  askFirst: boolean;
  members: number;
  mine: 'in' | 'asked' | null;
  canEdit: boolean;
  next: { title: string; startsAt: string; place: string } | null;
}
export interface ClubDetail extends ClubView {
  events: { id: string; title: string; startsAt: string; place: string }[];
  posts: { id: string; author: string; body: string; at: string }[];
  roster: { id: string; name: string; status: 'in' | 'asked' }[];
}

// ---------- Round 17: parents ----------
export type GuardianAccess = 'full' | 'view' | 'none';
export interface ParentAlert {
  id: string;
  studentId: string;
  studentName: string;
  kind: 'average' | 'mark' | 'late';
  value: number;
}
export interface AbsenceReport {
  id: string;
  studentId: string;
  studentName: string;
  fromOn: string;
  /** The day they are back. */
  backOn: string;
  reason: string;
  /** Only the office and the parent who wrote it. */
  note: string;
  mine: boolean;
  createdAt: string;
}
export interface SchoolEvent {
  id: string;
  title: string;
  body: string;
  startsAt: string;
  place: string;
  author: string;
  capacity: number | null;
  coming: number;
  /** Parents: how many people you said are coming, or null when you haven't answered. */
  people: number | null;
  jobs: { id: string; title: string; needed: number; filled: number; mine: boolean; names: string[] }[];
  /** Staff only. */
  replies: { name: string; people: number }[];
  canEdit: boolean;
}
export interface BusStatus {
  status: 'ontime' | 'late' | 'cancelled';
  minutes: number;
  note: string;
  at: string | null;
}
export interface LunchBus {
  studentId: string;
  studentName: string;
  balance: number;
  entries: { what: string; cents: number; at: string }[];
  bus: ({ name: string; stop: string } & BusStatus) | null;
}
export interface FamilyLink {
  studentId: string;
  studentName: string;
  lock: boolean;
  guardians: { id: string; name: string; email: string; access: GuardianAccess; note: string }[];
}
export interface NewsItem {
  id: string;
  title: string;
  body: string;
  author: string;
  createdAt: string;
  pinned: boolean;
  read: boolean;
  /** Whose it is about. Empty when it is for the whole school. */
  children: { id: string; name: string }[];
}

// ---------- Round 18: schools ----------
export interface EmergencyNow {
  id: string;
  kind: string;
  title: string;
  drill: boolean;
  text: string;
  startedAt: string;
  updates: { text: string; at: string }[];
  /** Staff only. */
  mine: { status: 'safe' | 'help'; note: string } | null;
  staff: boolean;
}
export interface EmergencyBoard {
  id: string;
  title: string;
  drill: boolean;
  inside: string;
  families: string;
  startedAt: string;
  endedAt: string | null;
  updates: { inside: string; families: string; at: string }[];
  staff: { id: string; name: string; status: 'safe' | 'help' | null; note: string; at: string | null }[];
}
export type SurveyGroup = 'students' | 'parents' | 'staff';
export interface SurveyQuestion {
  id: string;
  type: 'scale' | 'choice' | 'text';
  prompt: string;
  choices?: string[];
}
export interface SurveyView {
  id: string;
  title: string;
  intro: string;
  audience: SurveyGroup[];
  questions: SurveyQuestion[];
  closesOn: string;
  open: boolean;
  shared: boolean;
  answered: boolean;
}
export interface SurveyResults extends SurveyView {
  groups: {
    group: SurveyGroup;
    asked: number;
    answered: number;
    /** Null until enough people in the group answered to keep them anonymous. */
    questions: { id: string; counts: number[]; texts: string[] }[] | null;
  }[];
}
export interface TrainingLesson {
  id: string;
  title: string;
  minutes: number;
  body: string;
  checks: { q: string; choices: string[] }[];
  own: boolean;
  required: boolean;
  dueOn: string | null;
  doneAt: string | null;
}
export interface TimetableSlot {
  classId: string;
  className: string;
  teacherId: string;
  teacherName: string;
  weekday: number;
  starts: string;
  ends: string;
  room: string;
  /** The part of the year the class runs. Null means all year. */
  termId: string | null;
}
export interface BellPeriod {
  name: string;
  starts: string;
  ends: string;
  /** Lunch or another break: no classes go here. */
  isBreak: boolean;
}
/** One column of the timetable: Monday, or Day 1 in a school that runs a cycle. */
export interface TimetableDay {
  day: number;
  label: string;
  short: string;
}
export interface TimetableTerm {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
}
export interface TimetableClass {
  id: string;
  name: string;
  subject: string;
  grade: number | null;
  teacherId: string;
  teacherName: string;
  termId: string | null;
  students: number;
}
/** Everything on the administrator's timetable page. */
export interface SchoolTimetable {
  bells: BellPeriod[];
  days: TimetableDay[];
  slots: TimetableSlot[];
  clashes: string[];
  classes: TimetableClass[];
  teachers: { id: string; name: string }[];
  terms: TimetableTerm[];
  cycle: { days: number; start: string };
  /** What today is called on the timetable, such as "Day 3". Empty when there is no school. */
  todayIs: string;
  closures: { id: string; name: string; startsOn: string; endsOn: string }[];
  /** How often each class can meet and still leave the busiest student without a clash. */
  suggestedMeets: number;
}
export type AiLevel = AiMode;
/** How much AI help one class gets, and who decided. */
export interface ClassAiLevel {
  level: AiLevel;
  /** True when the class's teacher picked it. False when it follows the school's recommendation. */
  own: boolean;
  recommended: AiLevel;
  canChange: boolean;
}
/** The administrator's home page. Whole-school numbers only: students are counted, never named. */
export interface SchoolHealth {
  levels: number[];
  grade: number | null;
  since: string;
  term: string;
  totals: { students: number; classes: number; teachers: number };
  /** `change` compares the last 4 weeks with the 4 weeks before, in points. */
  average: { now: number | null; change: number | null };
  attendance: { now: number | null; change: number | null };
  onTime: { now: number | null; change: number | null };
  weeks: { week: string; average: number | null; attendance: number | null; onTime: number | null }[];
  subjects: { subject: string; average: number | null; change: number | null; attendance: number | null; students: number; classes: number }[];
  byLevel: { grade: number; average: number | null; change: number | null; attendance: number | null; students: number; classes: number }[];
  spread: { label: string; students: number }[];
  attention: { id: string; text: string; detail: string; href: string; urgent: boolean }[];
}
export type FillMix = 'balanced' | 'similar' | 'random';
export interface FillPlan {
  sections: { classId: string; name: string; teacherName: string; staying: number; students: { id: string; name: string; average: number | null; isNew: boolean }[]; average: number | null; low: number | null; high: number | null }[];
  left: { id: string; name: string; why: string }[];
  /** Students with no marks yet. They are spread evenly. */
  unmarked: number;
  /** Students whose other classes leave only one of these classes open to them. */
  tied: number;
}
export interface Bookable {
  id: string;
  kind: 'room' | 'equipment';
  name: string;
  details: string;
  quantity: number;
  /** One entry per bell period on the chosen day. */
  slots: { free: number; why: string; mine: { id: string; quantity: number } | null }[];
}

/** One row of the office's list of everyone at the school. */
export interface SchoolPerson {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'teacher' | 'student' | 'parent';
  /** Staff whose access was taken away. */
  removed: boolean;
  me: boolean;
  /** A student's classes, a teacher's classes or a parent's children. */
  links: { text: string; href: string }[];
  /** What a member of staff does besides teaching, such as "Counsellor". */
  title?: string;
}
