// What the feature modules (teacherTime.ts and friends) share with the main API: the database, the router and
// the helpers that enforce who can see what. app.ts builds one of these and hands it to each module.
import type { Db } from '../../src/core/db/database';
import type { FeatureId } from '../features';
import type { AiMode, CalendarItem, Flag, GradeView, Question } from '../shared';
import type { SchoolAi } from './ai';
import type { Misconception } from './coach';
import type { AssignmentRow, ClassRow, Ctx, Handler, Row, UserRow } from './core';
import type { Expectation, SkillState } from './learning';
import type { SchoolDays } from './schoolDays';

export type Cell = {
  state: 'assigned' | 'started' | 'submitted' | 'missing' | 'excused';
  percent: number | null;
  aiScore: number | null;
  needsReview: boolean;
  submissionId: string | null;
  submittedAt: string | null;
  dueAt: string | null;
  late: boolean;
};
export type PublishedRow = { id: string; title: string; kind: string; due_at: string | null; ai_mode: string };
export type RosterStudent = { id: string; name: string; email: string; grp: string };
export type Notice = { kind: string; title: string; body?: string; link?: string; key?: string };
export type FoundMisconception = Misconception & { skills: string[]; assignmentId: string; assignmentTitle: string };

export interface AppCtx {
  db: Db;
  log: (line: string) => void;
  /** The current time as an ISO string. Tests can move it. */
  now: () => string;
  route: (method: string, path: string, handler: Handler) => void;
  /** Live event to one user's open pages. */
  publish: (userId: string, event: string, data: unknown) => void;
  notify: (userId: string, n: Notice) => void;
  notifyOnce: (userId: string, n: Notice & { key: string }) => void;
  /** Tells the right adults that a student may be in danger. */
  raiseSafety: (student: UserRow, where: { classId?: string | null; body: string; link?: string; event?: Record<string, unknown> }) => void;
  dueText: (iso: string | null, userId?: string) => string;

  requireUser: (c: Ctx) => UserRow;
  requireStaff: (c: Ctx) => UserRow;
  requireParent: (c: Ctx) => UserRow;
  requireAdmin: (c: Ctx) => UserRow;
  requireStudent: (c: Ctx) => UserRow;
  classFor: (id: string) => ClassRow;
  /** Throws unless this member of staff teaches the class. */
  teacherClass: (u: UserRow, classId: string) => ClassRow;
  /** Throws unless this user is in the class, as a student or as staff. */
  memberClass: (u: UserRow, classId: string) => ClassRow;
  staffClassIds: (u: UserRow) => string[];
  markingClassIds: (u: UserRow) => string[];
  isEnrolled: (classId: string, studentId: string) => boolean;

  studentsIn: (classId: string) => RosterStudent[];
  publishedIn: (classId: string) => PublishedRow[];
  assignmentRow: (id: string) => AssignmentRow;
  questionsOf: (a: AssignmentRow, studentId?: string | null) => Question[];
  isAssigned: (assignmentId: string, studentId: string) => boolean;
  insertAssignment: (row: Omit<AssignmentRow, 'created_at' | 'published_at' | 'publish_at'>) => AssignmentRow;
  assignToStudents: (a: AssignmentRow, studentIds: string[], reason: string) => void;
  cellFor: (a: { id: string; due_at: string | null }, studentId: string) => Cell | null;
  statsOf: (cells: Cell[]) => { average: number | null; aiAverage: number | null; missing: number; toReview: number; submitted: number; assigned: number; late: number };
  gradeOf: (submissionId: string) => GradeView | null;
  reviewIsOpen: (assignmentId: string) => boolean;

  schoolAi: (schoolId: string, feature?: string, classId?: string | null) => SchoolAi;
  expectationsFor: (classId: string) => Expectation[];
  statesFor: (classId: string, studentId: string, forStudent?: boolean) => SkillState[];
  questionsForSkill: (code: string, count: number, seed: string, avoid: Set<string>) => Question[];
  misconceptionsFor: (a: AssignmentRow) => FoundMisconception[];
  /** Questions on work this student could still hand in. Nothing may show their answers. */
  openQuestionsFor: (studentId: string, classId?: string | null) => Question[];
  classNotes: (classId: string) => { text: string; titles: string[] };

  /** Adds things to everyone's calendar page and phone calendar link. */
  addCalendar: (items: (u: UserRow, from: string, to: string) => CalendarItem[]) => void;

  /** Everything on one person's calendar. */
  calendarOf: (u: UserRow, from: string, to: string) => CalendarItem[];

  /** Announcements this person can see that haven't expired. */
  announcementsFor: (u: UserRow) => { id: string; title: string; body: string; author_id: string; class_ids: string; grades: string; pinned: number; created_at: string }[];
  /** Whether a student is in these classes or grades. Naming none means everyone. */
  inTarget: (studentId: string, classIds: string[], grades: number[]) => boolean;
  /** Throws when a teacher targets a class that isn't theirs. */
  checkTargets: (u: UserRow, classIds: string[]) => void;
  /** Opens a payment with the school's provider. Demo schools confirm inside the app and get no url. */
  startPayment: (schoolId: string, p: { id: string; cents: number; name: string; back: string; cancel: string; origin: string }) => Promise<{ provider: 'demo' | 'stripe'; url: string; ref: string }>;
  paymentDone: (schoolId: string, ref: string) => Promise<boolean>;

  parentsOf: (studentId: string) => string[];
  childrenOf: (parentId: string) => { id: string; name: string }[];
  childOf: (parentId: string, studentId: string) => { id: string; name: string };
  nameOf: (userId: string | null) => string;
  /** The user's time zone, or Toronto when their browser hasn't told us yet. */
  localTz: (userId: string) => string;
  /** Today's date (YYYY-MM-DD) where the user is. */
  todayOf: (userId: string) => string;
  /** 1 for Monday to 7 for Sunday. */
  weekdayOf: (date: string) => number;
  /** When classes meet, whatever kind of timetable the school runs. */
  days: SchoolDays;
  featuresOff: (schoolId: string) => FeatureId[];
  featureOn: (schoolId: string, id: FeatureId) => boolean;
  /** How much AI help a class gets, and whether its teacher chose it. */
  classAi: (classId: string) => { level: AiMode; own: boolean; recommended: AiMode };
  /** The grade level in a class name, such as 10 in "Math 10". */
  guessGrade: (className: string) => number | null;
  /** Puts a student in a class and gives them its open work. */
  enroll: (k: ClassRow, studentId: string) => void;
  joinCode: () => string;
}

export type { Flag, Row };
