// TeachAID classroom API: schools, accounts, classes, the class stream,
// assignments with auto-assign rules, the AI gateway, live monitoring and grading.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import http from 'node:http';
import { Db } from '../../src/core/db/database';
import type {
  AiMode,
  ChatAttachment,
  OralCheckView,
  OralTurn,
  StudentTool,
  AiPolicy,
  Assignment,
  AssignmentInsights,
  ClassSkillRow,
  CurriculumView,
  LearningMap,
  CalendarItem,
  NotificationItem,
  ChatMessage,
  ClassSummary,
  Flag,
  GradeView,
  LiveSession,
  Me,
  Question,
  StudentAssignment,
  ProgressView,
  WritingView,
  AiUsageView,
  ChildSummary,
  DigestView,
  SchoolOverview,
  GroupMessage,
  ReviewDue,
  ReviewQuizView,
  StudyGroupSummary,
  StudyGroupView,
  ClassHomework,
  MyWork,
  WorkPhoto,
  QuestionBank,
  Accommodation,
  FocusSummary,
  ClassMarks,
  ReportCard,
  Rubric,
  Term,
  TodayPeriod,
  MessageThreadSummary,
  MessageThreadView,
  ArenaResult,
  OnboardingRole,
  OnboardingView,
} from '../shared';
import { STUDENT_TOOLS, thinkingKey } from '../shared';
import { callModel, checkLeak, checkReply, questionsInPlay, NOT_IN_SOURCES, outsideSources, classifyStudentMessage, judgeMessage, demoReviewTutor, demoTutor, gate, PROVIDERS, reviewPrompt, systemPrompt, type ModelCall, type ReviewItem, type SchoolAi } from './ai';
import { combine, gradeWork, readNumber, scoreAiUse, type LoggedMessage, type WrittenGrader } from './grading';
import { FREE_FEATURES } from './freeAi';
import { badAddress, readUrl, staticFiles } from './files';
import { addressOf, checkPassword, hashPasswordAsync, signInGuard } from './signin';
import { atRisk, CARE_REPLY, SUPPORT } from './safety';
import { migrateClassroom } from './schema';
import { emailOf, code, HttpError, num, parseQuestions, str, type AssignmentRow, type ClassRow, type Ctx, type Handler, type Row, type UserRow } from './core';
import type { AppCtx, Cell } from './context';
import { registerLiveClass } from './liveClass';
import { cleanResubmit, parseResubmit, registerRevise, reviseUntil } from './revise';
import { registerSources } from './sources';
import { leadFor, LEADS, registerStudentTools } from './studentTools';
import { registerSchoolLife } from './schoolLife';
import { registerSchoolControl } from './schoolControl';
import { registerTimetable } from './timetable';
import { schoolDays, weekdayOf } from './schoolDays';
import { featureOf, isFeature, type FeatureId } from '../features';
import { registerTogether } from './together';
import { REASONS, registerFamilies } from './families';
import { registerPeople } from './people';
import { secretBox } from './secrets';
import { demoPartner, inCharacter, registerTutorModes, scenarioPrompt } from './tutorModes';
import { registerTeacherTime } from './teacherTime';
import { draw, fewerChoices, instantiate, seeded } from '../variants';
import { cardsFromNotes, careersFor, checkPeerComment, examPlan, FLASHCARD_PROMPT, MOODS, moodNeedsCare, pairReviewers, type Card, type PeerCheck } from './growth';
import { cleanAttachment, demoVisualReply, describeAttachment, ORAL_DONE, ORAL_FOLLOW_UP, ORAL_INTRO, ORAL_PROMPT, planOral, rateOral, scoreExplanation, type OralPlanItem } from './tools';
import { ADAPTIVE_LEVELS, atLevel, cleanRules, essayFeedback, findMisconceptions, isStyle, judgeReply, nextLevel, QUALITY_PROMPT, rewritesForStudent, ruleNudge, styled, TUTOR_STYLES, type EssayComment, type MisconceptionInput, type QualityItem, type TutorStyle } from './coach';
import { cleanCategories, cleanRubric, DEFAULT_CATEGORIES, formatMark, isScale, parseCategories, rubricPoints, SCALE_LABELS, termMark, type TermItem } from './marks';
import { cleanActivity, scoreThinking, similarAnswers, THINKING_SHARE, tooFast, writingReport, type Activity, type IntegrityItem } from './integrity';
import { computeProgress, type SubFact } from './progress';
import { bankQuestions, generateQuestion, hasGenerator, parseExpectations, questionInsights, questionRefs, SAMPLE_COURSES, skillStates, summarize, type Attempt, type Expectation, type SkillState } from './learning';
import { buildIcs, dayLoads, planSchedule, suggestDay, type FeedItem, type LoadItem } from './scheduling';
import { buildDigest, costCents, estimateTokens, monthKey, parseRoster, SSO_PROVIDERS, type DigestInput } from './schools';
import { cleanPolicy, DEFAULT_POLICY, GUIDES, LANGUAGES, languageName, money, parseSisFeed, planSync, policyText, slotTimes, TRANSLATE_PROMPT, translateDigestBuiltIn, type AiPolicyDefaults } from './community';
import { ARENA_GOOD, ARENA_POLICY, ARENA_QUESTIONS, ARENA_TRICKS, ARENA_TRICKS_NEEDED, arenaDone, parseOnboarding, POINTS_PER_STEP, sampleAssignment, STEPS, TUTOR_QUIZ, VISIT_STEPS, type OnboardingState } from './onboarding';
import { addDays, demoFacilitator, demoPractice, facilitatorPrompt, firstStep, localDate, nextStep, REVIEW_INTERVALS, zonedToUtc } from './study';

type SessionRow = { id: string; student_id: string; class_id: string | null; assignment_id: string | null; policy: string; paused: number; started_at: string; last_active_at: string; kind: 'work' | 'review' | 'study' | 'roleplay'; scenario_id?: string | null };
type MsgRow = { id: string; session_id: string; role: ChatMessage['role']; content: string; flags: string; draft: string | null; created_at: string; attachment?: string | null; sources?: string | null };

export interface ClassroomOptions {
  dbPath: string;
  /** Set on a real site: only someone with this code can create a school. */
  schoolCode?: string;
  staticDir?: string;
  log?: (line: string) => void;
  now?: () => Date;
  /** Sign in with Google or Microsoft: OAuth client details from the deployment, and the public address for redirects. */
  sso?: {
    publicUrl?: string;
    google?: { clientId: string; clientSecret: string };
    microsoft?: { clientId: string; clientSecret: string };
    /** A stand-in sign-in page for demos, used when a provider has no client details. */
    demo?: boolean;
  };
  /** One visitor's copy of the public demo (publicDemo.ts): shared free AI, and nothing that reaches other servers. */
  publicDemo?: { ai: { ready: () => boolean; call: NonNullable<SchoolAi['call']> } | null };
}

const now = (o: ClassroomOptions) => (o.now ? o.now() : new Date()).toISOString();
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`;
}
type RosterRowOut = { line: number; name: string; email: string; group: string; error: string | null; status: 'error' | 'already' | 'enroll' | 'new'; password: string | null };

/** Who is making the current request, for metering AI calls, and what they asked for, for the substitute rule. */
const reqCtx = new AsyncLocalStorage<{ userId: string | null; method: string; path: string }>();
/**
 * The changes a substitute may make while covering a class: what the lesson needs. Everything else, such as marks,
 * assignments, the class list and settings, stays with the class's own teachers. New routes are closed to them by default.
 */
const SUB_OK = [
  /^PUT classes\/[^/]+\/attendance$/,
  /^POST classes\/[^/]+\/(posts|quizzes|focus-mode|make-groups|feedback|exit-ticket)$/,
  /^DELETE classes\/[^/]+\/focus-mode$/,
  /^PUT (passes|feedback)\/[^/]+$/,
  /^POST ai\/sessions\/[^/]+\/(pause|nudge)$/,
];
/** Marks, handed-in work and writing records. A substitute covers a day, so they never see these. */
const SUB_HIDDEN =
  /^GET (assignments\/[^/]+\/(submissions|insights|integrity|misconceptions|suggestions|oral-checks|peer-reviews|students\/.+)|submissions\/.+|classes\/[^/]+\/(gradebook|marks|skills|misconceptions|rules|export\/.+|students\/[^/]+(\/(map|progress))?))$/;
/** Uploads of whole files. Everything else is small. */
const FILE_ROUTES = /^\/api\/(classes\/[^/]+\/sources|lessons\/[^/]+\/files|project-groups\/[^/]+\/files|school\/library-files)$/;
/** The only API paths a parent account can use. */
const PARENT_OK =
  /^\/api\/(auth\/providers|me|me\/timezone|me\/password|me\/reminders|login|logout|notifications(\/.*)?|parent\/.*|report-cards\/[^/]+\/[^/]+|messages(\/.*)?|students\/[^/]+\/portfolio|interviews\/slots\/[^/]+\/(book|cancel)|forms\/[^/]+\/(respond|pay)|payments\/[^/]+(\/demo-confirm)?|announcements(\/[^/]+\/read)?|calendar(\/feed)?|emergency|surveys(\/[^/]+\/answer)?|demo\/guide|school\/ai-policy|onboarding(\/(welcome|mark|visit|dismiss|restart|quiz))?)$/;

/** Kinds where the same words twice in a day means it was sent twice. */
const SAME_ONCE = new Set(['announcement', 'form', 'bus', 'event', 'invite']);

export function createClassroomServer(opts: ClassroomOptions) {
  const db = new Db(opts.dbPath);
  migrateClassroom(db);
  const box = secretBox(opts.dbPath);
  // Keys saved before they were locked are locked now.
  for (const s of db.all<{ id: string; ai_key: string; pay_key: string }>("SELECT id, ai_key, pay_key FROM schools WHERE ai_key != '' OR pay_key != ''"))
    for (const col of ['ai_key', 'pay_key'] as const) if (s[col] && !box.isSealed(s[col])) db.run(`UPDATE schools SET ${col} = ? WHERE id = ?`, [box.seal(s[col]), s.id]);
  const log = opts.log ?? (() => {});

  // ---------- live events (server-sent events) ----------
  const listeners = new Map<string, Set<http.ServerResponse>>();
  const publish = (userId: string, event: string, data: unknown) => {
    const set = listeners.get(userId);
    if (!set) return;
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) res.write(line);
  };

  // ---------- notifications ----------
  /**
   * Stores a notification and pushes it live. With a dedupe key, an unread notification with the same
   * key is updated in place (a digest such as "3 students turned in X") instead of adding another.
   */
  const notify = (userId: string, n: { kind: string; title: string; body?: string; link?: string; key?: string }) => {
    const how = studentTools.delivery(userId, n.kind);
    if (how === 'off') return;
    const silent = how === 'list' ? 1 : 0;
    const t = now(opts);
    // A parent gets the same words once a day, even when two teachers or two classes sent them.
    if (
      SAME_ONCE.has(n.kind) &&
      db.get<{ role: string }>('SELECT role FROM users WHERE id = ?', [userId])?.role === 'parent' &&
      db.get('SELECT 1 FROM notifications WHERE user_id = ? AND kind = ? AND title = ? AND body = ? AND created_at > ? AND COALESCE(dedupe_key, ?) != ?', [userId, n.kind, n.title, n.body ?? '', new Date(Date.parse(t) - 864e5).toISOString(), '', n.key ?? '-'])
    )
      return;
    if (n.key) {
      const ex = db.get<{ id: string; read_at: string | null }>('SELECT id, read_at FROM notifications WHERE user_id = ? AND dedupe_key = ?', [userId, n.key]);
      if (ex) {
        db.run('UPDATE notifications SET title = ?, body = ?, link = ?, created_at = ?, read_at = NULL, silent = ? WHERE id = ?', [n.title, n.body ?? '', n.link ?? '', t, silent, ex.id]);
        publish(userId, 'notification', { id: ex.id });
        return;
      }
    }
    const id = randomUUID();
    db.run('INSERT INTO notifications (id, user_id, kind, title, body, link, dedupe_key, created_at, silent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, userId, n.kind, n.title, n.body ?? '', n.link ?? '', n.key ?? null, t, silent]);
    publish(userId, 'notification', { id });
  };
  /** Like notify, but only once per key ever (reminders that must not repeat after being read). */
  const notifyOnce = (userId: string, n: { kind: string; title: string; body?: string; link?: string; key: string }) => {
    if (db.get('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', [userId, n.key])) return;
    notify(userId, n);
  };
  /** Tells the class teacher and the school's counsellor. Outside a class with no counsellor set, the school admins hear. */
  const raiseSafety: AppCtx['raiseSafety'] = (student, where) => {
    const counsellor = db.get<{ counsellor_id: string | null }>('SELECT counsellor_id FROM schools WHERE id = ?', [student.school_id])?.counsellor_id;
    const teacher = where.classId ? classFor(where.classId).teacher_id : null;
    const adults = new Set([teacher, counsellor].filter((x): x is string => !!x));
    if (!adults.size) for (const a of db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [student.school_id])) adults.add(a.id);
    for (const id of adults) {
      if (where.classId) publish(id, 'safety', { classId: where.classId, studentName: student.name, ...where.event });
      notify(id, { kind: 'safety', title: `Safety concern: ${student.name}`, body: where.body, link: id === teacher ? where.link : '' });
    }
  };
  /** Formats a time in the reader's own time zone (saved from their browser), so notifications say "Due Mon, Dec 21, 3:12 PM". */
  const dueText = (iso: string | null, userId?: string) => {
    if (!iso) return 'No due date';
    const tz = (userId && db.get<{ timezone: string | null }>('SELECT timezone FROM users WHERE id = ?', [userId])?.timezone) || 'UTC';
    const f = (zone: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone });
    try {
      return `Due ${f(tz)}${tz === 'UTC' ? ' UTC' : ''}`;
    } catch {
      return `Due ${f('UTC')} UTC`;
    }
  };

  // ---------- helpers ----------
  const issueToken = (userId: string) => {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + 30 * 864e5).toISOString();
    db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [hashToken(token), userId, expires]);
    return token;
  };
  const meOf = (u: UserRow): Me => {
    const school = db.get<{ name: string; counsellor_id: string | null }>('SELECT name, counsellor_id FROM schools WHERE id = ?', [u.school_id]);
    return { id: u.id, name: u.name, email: u.email, role: u.role, schoolId: u.school_id, schoolName: school?.name ?? '', isCounsellor: !!school && school.counsellor_id === u.id, isDistrict: !!db.get('SELECT 1 FROM district_admins WHERE user_id = ?', [u.id]), off: featuresOff(u.school_id) };
  };
  /** The parts of TeachAID this school has turned off. */
  const featuresOff = (schoolId: string): FeatureId[] => {
    const raw = db.get<{ features_off: string }>('SELECT features_off FROM schools WHERE id = ?', [schoolId])?.features_off;
    return raw ? (JSON.parse(raw) as unknown[]).filter(isFeature) : [];
  };
  const featureOn = (schoolId: string, id: FeatureId) => !featuresOff(schoolId).includes(id);
  const schoolDates = schoolDays(db);
  const requireUser = (c: Ctx): UserRow => {
    if (!c.user) throw new HttpError(401, 'Please sign in.');
    return c.user;
  };
  const requireStaff = (c: Ctx): UserRow => {
    const u = requireUser(c);
    if (u.role !== 'teacher' && u.role !== 'admin') throw new HttpError(403, 'Only teachers can do this.');
    return u;
  };
  const requireParent = (c: Ctx): UserRow => {
    const u = requireUser(c);
    if (u.role !== 'parent') throw new HttpError(403, 'Only parents can do this.');
    return u;
  };
  const requireAdmin = (c: Ctx): UserRow => {
    const u = requireUser(c);
    if (u.role !== 'admin') throw new HttpError(403, 'Only the school admin can do this.');
    return u;
  };
  const requireStudent = (c: Ctx): UserRow => {
    const u = requireUser(c);
    if (u.role !== 'student') throw new HttpError(403, 'Only students can do this.');
    return u;
  };
  const classFor = (id: string): ClassRow => {
    const k = db.get<ClassRow>('SELECT * FROM classes WHERE id = ?', [id]);
    if (!k) throw new HttpError(404, 'Class not found.');
    return k;
  };
  const isEnrolled = (classId: string, studentId: string) => !!db.get('SELECT 1 FROM enrollments WHERE class_id = ? AND student_id = ?', [classId, studentId]);
  /** Teacher of the class, or an admin of its school. */
  const teacherClass = (u: UserRow, classId: string): ClassRow => {
    const k = classFor(classId);
    if (k.teacher_id === u.id || (u.role === 'admin' && k.school_id === u.school_id)) return k;
    const role = coRole(k.id, u.id);
    if (role === 'sub') {
      const r = reqCtx.getStore();
      if (r && r.method !== 'GET' && !SUB_OK.some((ok) => ok.test(`${r.method} ${r.path}`)))
        throw new HttpError(403, `Substitutes can’t change this. Ask ${nameOf(k.teacher_id) || 'the class teacher'}.`);
      if (r && SUB_HIDDEN.test(`${r.method} ${r.path}`)) throw new HttpError(403, `Substitutes can’t see marks or handed-in work. Ask ${nameOf(k.teacher_id) || 'the class teacher'}.`);
    }
    if (role) return k;
    throw new HttpError(403, 'This is not your class.');
  };
  /** A co-teacher always; a substitute only up to and including their day. */
  const coRole = (classId: string, userId: string): 'co' | 'sub' | null => {
    const r = db.get<{ role: 'co' | 'sub'; until_date: string | null }>('SELECT role, until_date FROM class_teachers WHERE class_id = ? AND user_id = ?', [classId, userId]);
    if (!r) return null;
    if (r.role === 'sub' && r.until_date && r.until_date < localDate(now(opts), tzOf(userId) === 'UTC' ? 'America/Toronto' : tzOf(userId))) return null;
    return r.role;
  };
  /** Classes a teacher owns, co-teaches or is covering today. */
  const staffClassIds = (u: UserRow): string[] => {
    const own = db.all<{ id: string }>('SELECT id FROM classes WHERE teacher_id = ?', [u.id]).map((r) => r.id);
    const extra = db.all<{ class_id: string }>('SELECT class_id FROM class_teachers WHERE user_id = ?', [u.id]).map((r) => r.class_id).filter((id) => coRole(id, u.id));
    return [...new Set([...own, ...extra])];
  };
  /** The classes whose marks a teacher may see: their own and co-taught, not ones they cover for a day. */
  const markingClassIds = (u: UserRow): string[] => staffClassIds(u).filter((id) => coRole(id, u.id) !== 'sub');
  const memberClass = (u: UserRow, classId: string): ClassRow => {
    const k = classFor(classId);
    if (u.role === 'student') {
      if (!isEnrolled(classId, u.id)) throw new HttpError(403, 'You are not in this class.');
      return k;
    }
    return teacherClass(u, classId);
  };
  const assignmentRow = (id: string): AssignmentRow => {
    const a = db.get<AssignmentRow>('SELECT * FROM assignments WHERE id = ?', [id]);
    if (!a) throw new HttpError(404, 'Assignment not found.');
    return a;
  };
  type Draw = { bankId: string; count: number };
  const drawsOf = (a: AssignmentRow): Draw[] => JSON.parse(a.draws || '[]') as Draw[];
  const toolsOf = (a: AssignmentRow): StudentTool[] => STUDENT_TOOLS.filter((t) => (JSON.parse(a.tools || '[]') as string[]).includes(t));
  const bankById = (id: string) => db.get<{ id: string; school_id: string; owner_id: string; title: string; subject: string; questions: string; updated_at: string }>('SELECT * FROM question_banks WHERE id = ?', [id]);
  type AccRow = { student_id: string; class_id: string; extra_time_pct: number; extra_days: number; fewer_choices: number; tutor_extra: number; notes: string };
  /** The student's supports for a class: a class-specific entry wins over the all-classes one. */
  const accommodationOf = (studentId: string, classId: string): AccRow | null =>
    db.get<AccRow>("SELECT * FROM accommodations WHERE student_id = ? AND class_id IN (?, '') ORDER BY class_id DESC LIMIT 1", [studentId, classId]) ?? null;
  const needsPersonal = (a: AssignmentRow, base: Question[], acc: AccRow | null) =>
    drawsOf(a).length > 0 || base.some((q) => q.vars) || (!!acc?.fewer_choices && base.some((q) => q.type === 'mc' && (q.choices?.length ?? 0) >= 4));
  /**
   * The questions one student gets: fixed questions, with their own numbers, plus random draws from question banks.
   * Made once (when they first open the work) and kept, so grading and review see the same copy.
   */
  const questionsOf = (a: AssignmentRow, studentId?: string | null): Question[] => {
    const base = JSON.parse(a.questions) as Question[];
    if (!studentId) return base;
    const kept = db.get<{ questions: string }>('SELECT questions FROM personal_questions WHERE assignment_id = ? AND student_id = ?', [a.id, studentId]);
    if (kept) return JSON.parse(kept.questions) as Question[];
    const acc = accommodationOf(studentId, a.class_id);
    if (!needsPersonal(a, base, acc)) return base;
    const rnd = seeded(`${a.id}:${studentId}`);
    let qs = base.map((q) => instantiate(q, rnd));
    for (const d of drawsOf(a)) {
      const bank = bankById(d.bankId);
      if (!bank) continue;
      const picks = draw(JSON.parse(bank.questions) as Question[], d.count, rnd).map((q) => ({ ...instantiate(q, rnd), id: `${bank.id.slice(0, 6)}-${q.id}`.slice(0, 40), fromBank: bank.title }));
      qs = [...qs, ...picks];
    }
    if (acc?.fewer_choices) qs = qs.map((q) => fewerChoices(q, rnd));
    if (a.status === 'published') db.run('INSERT OR IGNORE INTO personal_questions (assignment_id, student_id, questions, created_at) VALUES (?, ?, ?, ?)', [a.id, studentId, JSON.stringify(qs), now(opts)]);
    return qs;
  };
  const toAssignment = (a: AssignmentRow, studentId?: string | null): Assignment => ({
    id: a.id,
    classId: a.class_id,
    title: a.title,
    kind: a.kind,
    instructions: a.instructions,
    materials: a.materials,
    questions: questionsOf(a, studentId),
    aiMode: a.ai_mode,
    aiMaxMessages: a.ai_max_messages,
    aiBlockedTopics: a.ai_blocked_topics,
    aiWeight: a.ai_weight,
    timeLimitMin: a.time_limit_min,
    dueAt: a.due_at,
    status: a.status,
    targetGroup: a.target_group,
    publishedAt: a.published_at,
    publishAt: a.publish_at ?? null,
    showThinking: !!a.show_thinking,
    lockdown: !!a.lockdown,
    oralCheck: !!a.oral_check,
    peerReview: !!a.peer_review,
    tools: toolsOf(a),
    resubmit: parseResubmit(a.resubmit),
    draws: drawsOf(a).map((d) => ({ ...d, title: bankById(d.bankId)?.title ?? 'Deleted bank' })),
    createdAt: a.created_at,
  });
  /** The work was given to this student, and they are still in its class. */
  const isAssigned = (assignmentId: string, studentId: string) =>
    !!db.get('SELECT 1 FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id JOIN enrollments e ON e.class_id = a.class_id AND e.student_id = t.student_id WHERE t.assignment_id = ? AND t.student_id = ?', [assignmentId, studentId]);
  const schoolAiRaw = (schoolId: string): SchoolAi => {
    const s = db.get<{ ai_provider: string; ai_model: string; ai_base_url: string; ai_key: string }>('SELECT ai_provider, ai_model, ai_base_url, ai_key FROM schools WHERE id = ?', [schoolId]);
    return { provider: s?.ai_provider ?? 'demo', model: s?.ai_model ?? '', baseUrl: s?.ai_base_url ?? '', key: box.open(s?.ai_key ?? '') };
  };
  const monthSpentCents = (schoolId: string) =>
    Number(db.get<{ c: number }>('SELECT COALESCE(SUM(cost_cents), 0) AS c FROM ai_usage WHERE school_id = ? AND created_at >= ?', [schoolId, `${monthKey(now(opts))}-01`])?.c ?? 0);
  /**
   * The school's model for one feature, metered. Once the month's AI budget is spent, every feature falls back to
   * the built-in tutor (free, scripted) until the next month, and the admin is told.
   */
  const schoolAi = (schoolId: string, feature = 'other', classId: string | null = null): SchoolAi => {
    const raw = schoolAiRaw(schoolId);
    if (opts.publicDemo) {
      const free = opts.publicDemo.ai;
      if (!free?.ready() || !FREE_FEATURES.has(feature)) return { provider: 'demo', model: '', baseUrl: '', key: '' };
      Object.assign(raw, { provider: 'free', call: free.call });
    }
    if (raw.provider === 'demo') return raw;
    const sc = db.get<{ ai_budget_cents: number | null; ai_price_in: number | null; ai_price_out: number | null }>('SELECT ai_budget_cents, ai_price_in, ai_price_out FROM schools WHERE id = ?', [schoolId]);
    const month = monthKey(now(opts));
    if (sc?.ai_budget_cents !== null && sc?.ai_budget_cents !== undefined) {
      const spent = monthSpentCents(schoolId);
      const admins = db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [schoolId]);
      if (spent >= sc.ai_budget_cents) {
        for (const ad of admins)
          notifyOnce(ad.id, { kind: 'budget', title: 'AI budget used up for this month', body: 'Students now get the built-in tutor until next month. Raise the budget under Manage school, then AI, to switch back.', link: 'school/ai-usage', key: `budget100:${month}` });
        return { provider: 'demo', model: '', baseUrl: '', key: '' };
      }
      if (spent >= sc.ai_budget_cents * 0.8)
        for (const ad of admins)
          notifyOnce(ad.id, { kind: 'budget', title: '80% of this month’s AI budget is used', body: `$${(spent / 100).toFixed(2)} of $${(sc.ai_budget_cents / 100).toFixed(2)}.`, link: 'school/ai-usage', key: `budget80:${month}` });
    }
    return {
      ...raw,
      guide: (call) => sources.guide(schoolId, call),
      meter: (call, reply) => {
        const input = estimateTokens(call.system + call.history.map((h) => h.content).join(' '));
        const output = estimateTokens(reply);
        const store = reqCtx.getStore();
        db.run('INSERT INTO ai_usage (id, school_id, user_id, class_id, feature, provider, input_tokens, output_tokens, cost_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          randomUUID(),
          schoolId,
          store?.userId ?? null,
          classId,
          feature,
          raw.provider,
          input,
          output,
          costCents(input, output, sc?.ai_price_in ?? null, sc?.ai_price_out ?? null),
          now(opts),
        ]);
      },
    };
  };
  /** The school's model, or the built-in reply when there is no model or the shared free one can't answer just now. */
  const modelOr = async (ai: SchoolAi, call: ModelCall, builtIn: () => string): Promise<string> => {
    if (ai.provider === 'demo') return builtIn();
    try {
      const text = await callModel(ai, call);
      // A blank reply is a failed one: the student is told to try again, not shown an empty bubble.
      if (!text.trim()) throw new Error('The AI sent an empty reply.');
      return text;
    } catch (e) {
      if (!ai.call) throw e;
      return builtIn();
    }
  };
  const toMsg = (m: MsgRow): ChatMessage => ({ id: m.id, role: m.role, content: m.content, flags: JSON.parse(m.flags) as Flag[], createdAt: m.created_at, attachment: m.attachment ? (JSON.parse(m.attachment) as ChatAttachment) : null, ...(m.sources ? { sources: JSON.parse(m.sources) as ChatMessage['sources'] } : {}) });
  const revisionOf = (submissionId: string, g: Row): Pick<GradeView, 'revision'> => {
    const v = db.get<{ n: number; percent: number }>('SELECT n, percent FROM submission_versions WHERE submission_id = ? ORDER BY n DESC LIMIT 1', [submissionId]);
    // While a revision is under way the mark on file is still the earlier one.
    if (!v || db.get('SELECT 1 FROM submissions WHERE id = ? AND revising = 1', [submissionId])) return {};
    return { revision: { count: v.n, before: v.percent, own: (g.own_percent as number | null) ?? (g.final_percent as number) } };
  };
  const gradeOf = (submissionId: string): GradeView | null => {
    const g = db.get<Row>('SELECT * FROM grades WHERE submission_id = ?', [submissionId]);
    if (!g) return null;
    return {
      workScore: g.work_score as number,
      workMax: g.work_max as number,
      workDetail: JSON.parse(g.work_detail as string),
      aiScore: (g.ai_score as number | null) ?? null,
      aiDetail: JSON.parse(g.ai_detail as string),
      finalPercent: g.final_percent as number,
      needsReview: !!g.needs_review,
      status: g.status as GradeView['status'],
      teacherComment: g.teacher_comment as string,
      ...(g.late_days ? { late: { days: g.late_days as number, penalty: g.late_penalty as number, waived: !!g.late_waived, before: (g.raw_percent as number | null) ?? (g.final_percent as number) } } : {}),
      ...revisionOf(submissionId, g),
    };
  };

  // ---------- assigning ----------
  const assignToStudents = (a: AssignmentRow, studentIds: string[], reason: string) => {
    const t = now(opts);
    for (const sid of studentIds) db.run('INSERT OR IGNORE INTO assignment_targets (assignment_id, student_id, reason, assigned_at) VALUES (?, ?, ?, ?)', [a.id, sid, reason, t]);
    // One new student in a big class shouldn't mean checking everyone in it again.
    if (studentIds.length === 1) applyExtraDays(a.id, { student: studentIds[0] });
    else applyExtraDays(a.id);
  };
  /** Students with extra days get their own due date automatically, unless a teacher already set one. */
  const applyExtraDays = (assignmentId: string, was: { due?: string | null; days?: number; student?: string } = {}) => {
    const a = db.get<AssignmentRow>('SELECT * FROM assignments WHERE id = ?', [assignmentId]);
    if (!a?.due_at) return;
    for (const t of db.all<{ student_id: string; due_override: string | null }>(`SELECT student_id, due_override FROM assignment_targets WHERE assignment_id = ? ${was.student ? 'AND student_id = ?' : ''}`, was.student ? [a.id, was.student] : [a.id])) {
      const days = accommodationOf(t.student_id, a.class_id)?.extra_days ?? 0;
      const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86400_000).toISOString();
      // The date we set automatically last time; a different date means a teacher chose it, so it stays.
      const before = was.due ?? a.due_at;
      const prevDays = was.days ?? days;
      const auto = prevDays ? shift(before, prevDays) : null;
      if (t.due_override && t.due_override !== auto) continue;
      db.run('UPDATE assignment_targets SET due_override = ? WHERE assignment_id = ? AND student_id = ?', [days ? shift(a.due_at, days) : null, a.id, t.student_id]);
    }
  };
  const classStudents = (classId: string, group: string): string[] =>
    db.all<{ student_id: string }>(`SELECT student_id FROM enrollments WHERE class_id = ? ${group ? 'AND grp = ?' : ''}`, group ? [classId, group] : [classId]).map((r) => r.student_id);
  /** Posts work: gives it to the students, tells them, and adds the class post. Their open pages update by themselves. */
  const publishAssignment = (a: AssignmentRow, authorId: string, reason = 'class') => {
    const t = now(opts);
    db.run("UPDATE assignments SET status = 'published', published_at = COALESCE(published_at, ?), publish_at = NULL WHERE id = ?", [t, a.id]);
    if (a.target_group !== '__individual__') {
      const ids = classStudents(a.class_id, a.target_group);
      assignToStudents(a, ids, reason);
      const k = classFor(a.class_id);
      for (const sid of ids)
        notify(sid, { kind: 'assigned', title: `New ${a.kind} in ${k.name}: ${a.title}`, body: dueText(a.due_at, sid), link: `assignment/${a.id}`, key: `assigned:${a.id}` });
      for (const sid of ids) publish(sid, 'assigned', { assignmentId: a.id });
    }
    const due = a.due_at ? ` ${dueText(a.due_at, authorId).replace(/\.$/, '')}.` : '';
    const who = a.target_group && a.target_group !== '__individual__' ? ` (group ${a.target_group})` : '';
    if (a.target_group !== '__individual__') {
      db.run('INSERT INTO posts (id, class_id, author_id, body, pinned, assignment_id, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)', [
        randomUUID(),
        a.class_id,
        authorId,
        `New ${a.kind}: **${a.title}**${who}.${due}`,
        a.id,
        t,
      ]);
    }
  };
  const cloneAssignment = (tpl: AssignmentRow, overrides: Partial<AssignmentRow>): AssignmentRow => {
    const row: AssignmentRow = { ...tpl, ...overrides, id: randomUUID(), created_at: now(opts), published_at: null };
    db.run(
      `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, created_at)
       VALUES (:id, :class_id, :title, :kind, :instructions, :materials, :questions, :ai_mode, :ai_max_messages, :ai_blocked_topics, :ai_weight, :time_limit_min, :due_at, 'draft', :target_group, :created_at)`,
      {
        id: row.id,
        class_id: row.class_id,
        title: row.title,
        kind: row.kind,
        instructions: row.instructions,
        materials: row.materials,
        questions: row.questions,
        ai_mode: row.ai_mode,
        ai_max_messages: row.ai_max_messages,
        ai_blocked_topics: row.ai_blocked_topics,
        ai_weight: row.ai_weight,
        time_limit_min: row.time_limit_min,
        due_at: row.due_at,
        target_group: row.target_group,
        created_at: row.created_at,
      },
    );
    if (tpl.show_thinking) db.run('UPDATE assignments SET show_thinking = 1 WHERE id = ?', [row.id]);
    return row;
  };

  type RuleRow = {
    id: string;
    class_id: string;
    kind: 'weekly' | 'score_below';
    template_id: string;
    target_group: string;
    weekday: number | null;
    time: string | null;
    due_days: number;
    source_assignment_id: string | null;
    threshold: number | null;
    active: number;
    last_run_at: string | null;
    copy_id: string | null;
  };
  const runWeeklyRule = (r: RuleRow): string => {
    const tpl = assignmentRow(r.template_id);
    const k = classFor(r.class_id);
    const at = opts.now ? opts.now() : new Date();
    const due = new Date(at.getTime() + r.due_days * 864e5).toISOString();
    const label = at.toISOString().slice(0, 10);
    const copy = cloneAssignment(tpl, { title: `${tpl.title} (${label})`, due_at: due, target_group: r.target_group });
    publishAssignment(copy, k.teacher_id, 'rule');
    db.run('UPDATE assign_rules SET last_run_at = ? WHERE id = ?', [at.toISOString(), r.id]);
    log(`auto-assign rule ${r.id} posted ${copy.id}`);
    return copy.id;
  };
  /** Runs weekly rules that are due. Called every minute and from tests. */
  const tickRules = () => {
    const at = opts.now ? opts.now() : new Date();
    for (const r of db.all<RuleRow>("SELECT * FROM assign_rules WHERE kind = 'weekly' AND active = 1")) {
      // The day and time are the ones on the teacher's own clock.
      const tz = tzOf(classFor(r.class_id).teacher_id);
      const today = localDate(at, tz);
      const hhmm = at.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
      if (r.weekday !== new Date(`${today}T12:00:00Z`).getUTCDay()) continue;
      if ((r.time ?? '00:00') > hhmm) continue;
      if (r.last_run_at && localDate(r.last_run_at, tz) === today) continue;
      runWeeklyRule(r);
    }
  };
  const applyScoreRules = (assignmentId: string, studentId: string, percent: number) => {
    for (const r of db.all<RuleRow>("SELECT * FROM assign_rules WHERE kind = 'score_below' AND active = 1 AND source_assignment_id = ?", [assignmentId])) {
      if (percent >= (r.threshold ?? 0)) continue;
      let copyId = r.copy_id;
      if (!copyId || !db.get('SELECT 1 FROM assignments WHERE id = ?', [copyId])) {
        const tpl = assignmentRow(r.template_id);
        const due = new Date((opts.now ? opts.now() : new Date()).getTime() + r.due_days * 864e5).toISOString();
        const copy = cloneAssignment(tpl, { target_group: '__individual__', due_at: due });
        publishAssignment(copy, classFor(r.class_id).teacher_id, 'rule');
        copyId = copy.id;
        db.run('UPDATE assign_rules SET copy_id = ? WHERE id = ?', [copyId, r.id]);
      }
      const copyRow = assignmentRow(copyId);
      assignToStudents(copyRow, [studentId], `score under ${r.threshold}%`);
      publish(studentId, 'assigned', { assignmentId: copyId });
      notify(studentId, { kind: 'assigned', title: `Extra practice: ${copyRow.title}`, body: `Assigned to help you review. ${dueText(copyRow.due_at, studentId)}`, link: `assignment/${copyId}`, key: `assigned:${copyId}` });
      log(`score rule ${r.id} assigned ${copyId} to ${studentId}`);
    }
  };

  /** Tells the student their grade is ready, once it is released (auto-graded, or reviewed by the teacher). */
  const notifyGraded = (assignmentId: string, studentId: string) => {
    const g = db.get<{ final_percent: number; needs_review: number; status: string }>(
      'SELECT g.final_percent, g.needs_review, g.status FROM grades g JOIN submissions s ON s.id = g.submission_id WHERE s.assignment_id = ? AND s.student_id = ?',
      [assignmentId, studentId],
    );
    if (!g || (g.needs_review && g.status !== 'reviewed')) return;
    const a = assignmentRow(assignmentId);
    notify(studentId, { kind: 'graded', title: `Grade ready: ${a.title}`, body: `You got ${Math.round(g.final_percent)}%. Open it to see feedback and review answers with the tutor.`, link: `assignment/${a.id}`, key: `graded:${a.id}` });
    autoPractice(assignmentId, studentId);
    checkBadges(studentId);
  };

  // ---------- grading ----------
  const writtenGrader = (schoolId: string): WrittenGrader => async (q, answer) => {
    const ai = schoolAi(schoolId, 'grading');
    if (ai.provider === 'demo') return null;
    const text = await callModel(ai, {
      system: 'You grade a secondary-school answer against the teacher\'s model answer or rubric. Reply with JSON only: {"fraction": number from 0 to 1, "note": "one sentence of feedback for the student"}.',
      history: [{ role: 'user', content: `Question: ${q.prompt}\nModel answer or rubric: ${q.answer}\nStudent answer: ${answer}` }],
    });
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const v = JSON.parse(m[0]) as { fraction?: unknown; note?: unknown };
    if (typeof v.fraction !== 'number') return null;
    return { fraction: v.fraction, note: typeof v.note === 'string' ? v.note : '' };
  };
  const loggedMessages = (assignmentId: string, studentId: string): LoggedMessage[] =>
    db
      .all<MsgRow>(
        "SELECT m.* FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.assignment_id = ? AND s.student_id = ? AND s.kind = 'work' ORDER BY m.created_at, m.rowid",
        [assignmentId, studentId],
      )
      .map((m) => ({ role: m.role, content: m.content, flags: JSON.parse(m.flags) as Flag[], draft: m.draft, createdAt: m.created_at }));
  /** Show-your-thinking: a quarter of each question's points is for the working. The AI judges it when the school has a key. */
  const applyThinking = async (questions: Question[], answers: Record<string, string>, work: GradeView['workDetail'], schoolId: string, photos: Set<string> = new Set()) => {
    const ai = schoolAi(schoolId, 'grading');
    for (const q of questions) {
      if (q.type === 'long') continue;
      const r = work.find((x) => x.questionId === q.id);
      if (!r) continue;
      const thinking = answers[thinkingKey(q.id)] ?? '';
      if (photos.has(q.id) && thinking.trim().split(/\s+/).filter(Boolean).length < 3) {
        // Working on paper: the photo earns the working marks for now, and the teacher confirms it.
        const answerPart = r.max ? (r.earned / r.max) * (1 - THINKING_SHARE) : 0;
        r.earned = Math.round((answerPart + THINKING_SHARE) * r.max * 10) / 10;
        r.note = `${r.note} Working: photo attached, your teacher will check it.`;
        r.needsReview = true;
        continue;
      }
      let t = scoreThinking(q, answers[q.id] ?? '', thinking);
      if (ai.provider !== 'demo' && thinking.trim()) {
        const text = await callModel(ai, {
          system: 'You mark a secondary-school student\'s working for one question. Judge only whether the working is clear and actually leads to the answer they gave (not whether the answer is right). Reply with JSON only: {"score": 0 | 0.5 | 1, "note": "one short sentence for the student"}.',
          history: [{ role: 'user', content: `Question: ${q.prompt}\nStudent's answer: ${answers[q.id] ?? ''}\nStudent's working: ${thinking}` }],
        }).catch(() => '');
        const m = text.match(/\{[\s\S]*\}/);
        try {
          const j = m ? (JSON.parse(m[0]) as { score?: number; note?: string }) : null;
          if (j && typeof j.score === 'number') t = { ...t, score: Math.max(0, Math.min(1, j.score)), note: String(j.note ?? t.note).slice(0, 200) };
        } catch {
          // keep the built-in score
        }
      }
      const answerPart = r.max ? (r.earned / r.max) * (1 - THINKING_SHARE) : 0;
      r.earned = Math.round((answerPart + t.score * THINKING_SHARE) * r.max * 10) / 10;
      r.note = `${r.note} Working: ${t.note}`;
    }
  };
  const gradeSubmission = async (subId: string, schoolId: string) => {
    const s = db.get<{ id: string; assignment_id: string; student_id: string; answers: string; reflection: string; paste_count: number; started_at: string }>(
      'SELECT * FROM submissions WHERE id = ?',
      [subId],
    );
    if (!s) throw new HttpError(404, 'Submission not found.');
    const a = toAssignment(assignmentRow(s.assignment_id), s.student_id);
    const answers = JSON.parse(s.answers) as Record<string, string>;
    const work = await gradeWork(a.questions, answers, writtenGrader(schoolId));
    if (a.showThinking) await applyThinking(a.questions, answers, work, schoolId, photoQuestions(a.id, s.student_id));
    const ai = scoreAiUse({
      questions: a.questions,
      answers,
      reflection: s.reflection,
      pasteCount: s.paste_count,
      startedAt: s.started_at,
      aiMode: a.aiMode,
      aiWeight: a.aiWeight,
      messages: loggedMessages(a.id, s.student_id),
    });
    const g = combine(work, ai, a.aiWeight);
    db.run(
      `INSERT INTO grades (submission_id, work_score, work_max, work_detail, ai_score, ai_detail, final_percent, needs_review, status, teacher_comment, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'auto', '', ?)
       ON CONFLICT(submission_id) DO UPDATE SET work_score = excluded.work_score, work_max = excluded.work_max, work_detail = excluded.work_detail,
         ai_score = excluded.ai_score, ai_detail = excluded.ai_detail, final_percent = excluded.final_percent, needs_review = excluded.needs_review,
         status = 'auto', updated_at = excluded.updated_at`,
      [subId, g.workScore, g.workMax, JSON.stringify(g.workDetail), g.aiScore, JSON.stringify(g.aiDetail), g.finalPercent, g.needsReview ? 1 : 0, now(opts)],
    );
    teacherTime.applyLate(subId);
    return { grade: g, assignment: a, studentId: s.student_id };
  };

  /** A visitor to the public demo can't store keys or point the server at an address of their choosing. */
  const notInDemo = (what: string) => {
    if (opts.publicDemo) throw new HttpError(403, `${what} is switched off in the demo. It works in a real school.`);
  };

  // ---------- routes ----------
  const routes: { method: string; pattern: RegExp; handler: Handler }[] = [];
  const route = (method: string, p: string, handler: Handler) =>
    routes.push({ method, pattern: new RegExp(`^/api${p.replace(/:[a-z]+/g, '([A-Za-z0-9_-]{1,64})')}$`), handler });

  // Accounts
  const guard = signInGuard(() => Date.parse(now(opts)));
  route('POST', '/schools', async (c) => {
    if (opts.schoolCode) {
      guard.attempt('new school', c.ip);
      if (str(c.body, 'inviteCode').toUpperCase() !== opts.schoolCode.trim().toUpperCase()) throw new HttpError(403, 'That invite code isn’t right. Check it with the person who gave it to you.');
      guard.right('new school', c.ip);
    }
    const schoolName = str(c.body, 'schoolName');
    const name = str(c.body, 'name');
    const email = emailOf(c.body);
    const password = str(c.body, 'password', { min: 8 });
    const hash = await hashPasswordAsync(password);
    if (db.get('SELECT 1 FROM users WHERE email = ?', [email])) throw new HttpError(409, 'That email already has an account.');
    const schoolId = randomUUID();
    const userId = randomUUID();
    db.tx(() => {
      db.run('INSERT INTO schools (id, name, teacher_code, created_at) VALUES (?, ?, ?, ?)', [schoolId, schoolName, code(8), now(opts)]);
      db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'admin', ?, ?)", [userId, schoolId, email, name, hash, now(opts)]);
    });
    const u = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [userId])!;
    return { token: issueToken(userId), me: meOf(u) };
  });
  route('POST', '/signup/teacher', (c) => {
    const teacherCode = str(c.body, 'teacherCode').toUpperCase();
    const school = db.get<{ id: string }>('SELECT id FROM schools WHERE teacher_code = ?', [teacherCode]);
    if (!school) throw new HttpError(404, 'That school code was not found. Ask your school admin for it.');
    return signup(c, school.id, 'teacher');
  });
  route('POST', '/signup/student', async (c) => {
    const joinCode = str(c.body, 'joinCode').toUpperCase();
    if (c.body.over13 !== true) throw new HttpError(400, 'TeachAID is for students aged 13 and over.');
    const k = db.get<ClassRow>('SELECT * FROM classes WHERE join_code = ?', [joinCode]);
    if (!k) throw new HttpError(404, 'That class code was not found. Check it with your teacher.');
    const out = await signup(c, k.school_id, 'student');
    enroll(k, out.me.id);
    return out;
  });
  const signup = async (c: Ctx, schoolId: string, role: 'teacher' | 'student') => {
    const name = str(c.body, 'name');
    const email = emailOf(c.body);
    const password = str(c.body, 'password', { min: 8 });
    const hash = await hashPasswordAsync(password);
    if (db.get('SELECT 1 FROM users WHERE email = ?', [email])) throw new HttpError(409, 'That email already has an account. Sign in instead.');
    const id = randomUUID();
    db.run('INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, schoolId, email, name, role, hash, now(opts)]);
    const u = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id])!;
    return { token: issueToken(id), me: meOf(u) };
  };
  const enroll = (k: ClassRow, studentId: string) => {
    db.run('INSERT OR IGNORE INTO enrollments (class_id, student_id, joined_at) VALUES (?, ?, ?)', [k.id, studentId, now(opts)]);
    for (const a of db.all<AssignmentRow>("SELECT * FROM assignments WHERE class_id = ? AND status = 'published' AND target_group = ''", [k.id])) assignToStudents(a, [studentId], 'class');
  };
  route('POST', '/login', async (c) => {
    const email = str(c.body, 'email').toLowerCase();
    const password = str(c.body, 'password');
    const u = db.get<UserRow>('SELECT * FROM users WHERE email = ?', [email]);
    guard.attempt(email, c.ip);
    if (!u || !(await checkPassword(password, u.password_hash))) throw new HttpError(401, 'Email or password is wrong.');
    guard.right(email, c.ip);
    return { token: issueToken(u.id), me: meOf(u) };
  });
  route('POST', '/logout', (c) => {
    const t = c.token;
    if (t) db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(t)]);
    return { ok: true };
  });
  route('GET', '/me', (c) => meOf(requireUser(c)));
  route('PUT', '/me/password', async (c) => {
    const u = requireUser(c);
    if (!(await checkPassword(str(c.body, 'current'), u.password_hash))) throw new HttpError(400, 'Your current password is wrong.');
    const hash = await hashPasswordAsync(str(c.body, 'password', { min: 8 }));
    db.tx(() => {
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, u.id]);
      db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    });
    // Every other device is signed out; this one carries on with a new token.
    return { token: issueToken(u.id) };
  });
  /** There is no email, so staff hand out a new temporary password: teachers for their own students, admins for anyone at the school. */
  route('POST', '/users/:id/reset-password', (c, [id]) => {
    const u = requireStaff(c);
    const target = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id!]);
    if (!target || target.school_id !== u.school_id) throw new HttpError(404, 'That person was not found at your school.');
    if (target.id === u.id) throw new HttpError(400, 'Change your own password under My account.');
    const mine =
      target.role === 'student' &&
      db.all<{ class_id: string }>('SELECT class_id FROM enrollments WHERE student_id = ?', [target.id]).some((e) => {
        const k = classFor(e.class_id);
        return k.teacher_id === u.id || coRole(k.id, u.id) === 'co';
      });
    if (u.role !== 'admin' && !mine) throw new HttpError(403, 'You can reset passwords for students in your classes. Ask a school admin for anyone else.');
    if (db.get('SELECT 1 FROM district_admins WHERE user_id = ?', [target.id]) && !db.get('SELECT 1 FROM district_admins WHERE user_id = ?', [u.id])) throw new HttpError(403, 'Only a district admin can reset this password.');
    const password = `${code(4)}-${code(4)}`.toLowerCase();
    db.tx(() => {
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), target.id]);
      db.run('DELETE FROM sessions WHERE user_id = ?', [target.id]);
    });
    guard.forget(target.email);
    return { name: target.name, email: target.email, password };
  });
  route('POST', '/me/timezone', (c) => {
    const u = requireUser(c);
    const tz = str(c.body, 'timezone', { max: 64 });
    try {
      new Date().toLocaleString('en-US', { timeZone: tz });
    } catch {
      throw new HttpError(400, 'Unknown time zone.');
    }
    db.run('UPDATE users SET timezone = ? WHERE id = ?', [tz, u.id]);
    return { ok: true };
  });

  // School settings
  route('GET', '/school', (c) => {
    const u = requireStaff(c);
    const s = db.get<Row>('SELECT * FROM schools WHERE id = ?', [u.school_id])!;
    const teachers = db.all<Row>("SELECT id, name, email, role FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != '' ORDER BY name", [u.school_id]);
    return {
      name: s.name,
      teacherCode: u.role === 'admin' ? s.teacher_code : null,
      ai: { provider: s.ai_provider, model: s.ai_model, baseUrl: s.ai_base_url, hasKey: !!box.open(String(s.ai_key ?? '')) },
      providers: PROVIDERS,
      teachers,
      isAdmin: u.role === 'admin',
      publicDemo: !!opts.publicDemo,
    };
  });
  route('PUT', '/school', (c) => {
    const u = requireStaff(c);
    if (u.role !== 'admin') throw new HttpError(403, 'Only the school admin can change school settings.');
    const name = str(c.body, 'name', { optional: true });
    if (name) db.run('UPDATE schools SET name = ? WHERE id = ?', [name, u.school_id]);
    const ai = opts.publicDemo ? undefined : (c.body.ai as Row | undefined);
    if (ai) {
      const provider = str(ai, 'provider');
      if (!PROVIDERS.some((p) => p.id === provider)) throw new HttpError(400, 'Unknown AI provider.');
      db.run('UPDATE schools SET ai_provider = ?, ai_model = ?, ai_base_url = ? WHERE id = ?', [provider, str(ai, 'model', { optional: true }), str(ai, 'baseUrl', { optional: true, max: 500 }), u.school_id]);
      if (typeof ai.key === 'string' && ai.key.trim()) db.run('UPDATE schools SET ai_key = ? WHERE id = ?', [box.seal(ai.key.trim()), u.school_id]);
      if (ai.clearKey === true) db.run("UPDATE schools SET ai_key = '' WHERE id = ?", [u.school_id]);
    }
    return { ok: true };
  });
  route('POST', '/school/test-ai', async (c) => {
    const u = requireStaff(c);
    const ai = schoolAiRaw(u.school_id);
    if (ai.provider === 'demo') return { ok: true, reply: 'The built-in demo tutor is active.' };
    try {
      const reply = await callModel(schoolAiRaw(u.school_id), { system: 'Reply with one short sentence.', history: [{ role: 'user', content: 'Say hello to the teacher.' }] });
      return { ok: true, reply };
    } catch (e) {
      return { ok: false, reply: e instanceof Error ? e.message : String(e) };
    }
  });

  // Classes
  route('GET', '/classes', (c) => {
    const u = requireUser(c);
    const sql = `SELECT c.*, t.name AS teacher_name, (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id) AS n
                 FROM classes c JOIN users t ON t.id = c.teacher_id`;
    const rows =
      u.role === 'student'
        ? db.all<Row>(`${sql} JOIN enrollments e2 ON e2.class_id = c.id WHERE e2.student_id = ? ORDER BY c.name`, [u.id])
        : (() => {
            const ids = staffClassIds(u);
            return ids.length ? db.all<Row>(`${sql} WHERE c.id IN (${ids.map(() => '?').join(',')}) ORDER BY c.name`, ids) : [];
          })();
    return rows.map(
      (r): ClassSummary => ({
        id: r.id as string,
        name: r.name as string,
        subject: r.subject as string,
        joinCode: u.role === 'student' ? '' : (r.join_code as string),
        teacherName: r.teacher_name as string,
        studentCount: Number(r.n),
        ...(u.role !== 'student' ? { myRole: r.teacher_id === u.id ? ('owner' as const) : (coRole(r.id as string, u.id) ?? 'co') } : {}),
      }),
    );
  });
  route('POST', '/classes', (c) => {
    const u = requireStaff(c);
    const name = str(c.body, 'name');
    const id = randomUUID();
    db.run('INSERT INTO classes (id, school_id, teacher_id, name, subject, join_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      id,
      u.school_id,
      u.id,
      name,
      str(c.body, 'subject', { optional: true }),
      code(6),
      now(opts),
    ]);
    db.run('UPDATE classes SET grade = ? WHERE id = ?', [guessGrade(name), id]);
    return { id };
  });
  route('POST', '/classes/join', (c) => {
    const u = requireStudent(c);
    const k = db.get<ClassRow>('SELECT * FROM classes WHERE join_code = ?', [str(c.body, 'joinCode').toUpperCase()]);
    if (!k || k.school_id !== u.school_id) throw new HttpError(404, 'That class code was not found.');
    enroll(k, u.id);
    return { id: k.id };
  });
  route('GET', '/classes/:id', (c, [id]) => {
    const u = requireUser(c);
    const k = memberClass(u, id!);
    const teacher = db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [k.teacher_id]);
    const students =
      u.role === 'student'
        ? []
        : db.all<Row>('SELECT u.id, u.name, u.email, e.grp AS "group" FROM enrollments e JOIN users u ON u.id = e.student_id WHERE e.class_id = ? ORDER BY u.name', [k.id]);
    return {
      id: k.id,
      name: k.name,
      subject: k.subject,
      joinCode: u.role === 'student' ? '' : k.join_code,
      teacherName: teacher?.name ?? '',
      students,
      isTeacher: u.role !== 'student',
      markCategories: parseCategories(k.mark_categories),
      myRole: u.role === 'student' ? undefined : k.teacher_id === u.id || u.role === 'admin' ? 'owner' : coRole(k.id, u.id),
    };
  });
  route('PUT', '/classes/:id/students/:sid', (c, [id, sid]) => {
    teacherClass(requireStaff(c), id!);
    db.run('UPDATE enrollments SET grp = ? WHERE class_id = ? AND student_id = ?', [str(c.body, 'group', { optional: true, max: 40 }), id!, sid!]);
    return { ok: true };
  });
  route('DELETE', '/classes/:id/students/:sid', (c, [id, sid]) => {
    teacherClass(requireStaff(c), id!);
    db.run('DELETE FROM enrollments WHERE class_id = ? AND student_id = ?', [id!, sid!]);
    return { ok: true };
  });

  // Stream
  route('GET', '/classes/:id/posts', (c, [id]) => {
    memberClass(requireUser(c), id!);
    const posts = db.all<Row>(
      'SELECT p.*, u.name AS author_name, u.role AS author_role FROM posts p JOIN users u ON u.id = p.author_id WHERE p.class_id = ? ORDER BY p.pinned DESC, p.created_at DESC LIMIT 200',
      [id!],
    );
    return posts.map((p) => ({
      id: p.id,
      body: p.body,
      pinned: !!p.pinned,
      assignmentId: p.assignment_id,
      authorName: p.author_name,
      authorRole: p.author_role,
      createdAt: p.created_at,
      comments: db.all<Row>('SELECT c.id, c.body, c.created_at AS createdAt, u.name AS authorName FROM comments c JOIN users u ON u.id = c.author_id WHERE c.post_id = ? ORDER BY c.created_at', [p.id as string]),
    }));
  });
  route('POST', '/classes/:id/posts', (c, [id]) => {
    const u = requireStaff(c);
    teacherClass(u, id!);
    const pid = randomUUID();
    const body = str(c.body, 'body', { max: 10000 });
    db.run('INSERT INTO posts (id, class_id, author_id, body, pinned, created_at) VALUES (?, ?, ?, ?, ?, ?)', [pid, id!, u.id, body, c.body.pinned === true ? 1 : 0, now(opts)]);
    const k = classFor(id!);
    const preview = body.replace(/[*_#>`]/g, '').slice(0, 140);
    for (const sid of classStudents(k.id, '')) notify(sid, { kind: 'post', title: `${u.name} posted in ${k.name}`, body: preview, link: `class/${k.id}/stream` });
    return { id: pid };
  });
  route('PUT', '/posts/:id', (c, [id]) => {
    const u = requireStaff(c);
    const p = db.get<{ class_id: string }>('SELECT class_id FROM posts WHERE id = ?', [id!]);
    if (!p) throw new HttpError(404, 'Post not found.');
    teacherClass(u, p.class_id);
    db.run('UPDATE posts SET pinned = ? WHERE id = ?', [c.body.pinned === true ? 1 : 0, id!]);
    return { ok: true };
  });
  route('DELETE', '/posts/:id', (c, [id]) => {
    const u = requireStaff(c);
    const p = db.get<{ class_id: string }>('SELECT class_id FROM posts WHERE id = ?', [id!]);
    if (!p) throw new HttpError(404, 'Post not found.');
    teacherClass(u, p.class_id);
    db.run('DELETE FROM posts WHERE id = ?', [id!]);
    return { ok: true };
  });
  route('POST', '/posts/:id/comments', (c, [id]) => {
    const u = requireUser(c);
    const p = db.get<{ class_id: string }>('SELECT class_id FROM posts WHERE id = ?', [id!]);
    if (!p) throw new HttpError(404, 'Post not found.');
    memberClass(u, p.class_id);
    db.run('INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [randomUUID(), id!, u.id, str(c.body, 'body', { max: 2000 }), now(opts)]);
    return { ok: true };
  });

  // Assignments
  /** A rubric from another school is dropped, so its wording can't be read by naming its id. */
  const ownRubrics = (qs: Question[], schoolId: string): Question[] => qs.map((q) => (q.rubricId && !db.get('SELECT 1 FROM rubrics WHERE id = ? AND school_id = ?', [q.rubricId, schoolId]) ? { ...q, rubricId: undefined } : q));
  const assignmentFields = (body: Row, partial: boolean, schoolId: string) => {
    const out: Row = {};
    const set = (col: string, key: string, v: unknown) => {
      if (!partial || body[key] !== undefined) out[col] = v;
    };
    if (!partial || body.title !== undefined) out.title = str(body, 'title');
    if (body.kind !== undefined || !partial) {
      const kind = body.kind ?? 'homework';
      if (kind !== 'homework' && kind !== 'practice' && kind !== 'test') throw new HttpError(400, 'Unknown assignment kind.');
      out.kind = kind;
    }
    set('instructions', 'instructions', str(body, 'instructions', { optional: true, max: 20000 }));
    set('materials', 'materials', str(body, 'materials', { optional: true, max: 100000 }));
    if (!partial || body.questions !== undefined) out.questions = JSON.stringify(ownRubrics(parseQuestions(body.questions), schoolId));
    if (!partial || body.aiMode !== undefined) {
      const m = body.aiMode ?? 'hints';
      if (m !== 'off' && m !== 'hints' && m !== 'tutor' && m !== 'open') throw new HttpError(400, 'Unknown AI mode.');
      out.ai_mode = m;
    }
    set('ai_max_messages', 'aiMaxMessages', num(body, 'aiMaxMessages', 30, 1, 500));
    set('ai_blocked_topics', 'aiBlockedTopics', str(body, 'aiBlockedTopics', { optional: true, max: 2000 }));
    set('ai_weight', 'aiWeight', num(body, 'aiWeight', 20, 0, 100));
    set('time_limit_min', 'timeLimitMin', num(body, 'timeLimitMin', null, 1, 600));
    if (!partial || body.dueAt !== undefined) {
      const d = body.dueAt;
      if (d && (typeof d !== 'string' || Number.isNaN(Date.parse(d)))) throw new HttpError(400, 'The due date isn’t a real date. Pick it again.');
      out.due_at = d ? new Date(d as string).toISOString() : null;
    }
    set('target_group', 'targetGroup', str(body, 'targetGroup', { optional: true, max: 40 }));
    if (body.publishAt !== undefined) {
      const d = body.publishAt;
      if (d && (typeof d !== 'string' || Number.isNaN(Date.parse(d)))) throw new HttpError(400, 'The posting date isn’t a real date. Pick it again.');
      out.publish_at = d ? new Date(d as string).toISOString() : null;
    }
    if (body.showThinking !== undefined) out.show_thinking = body.showThinking ? 1 : 0;
    if (body.lockdown !== undefined) out.lockdown = body.lockdown ? 1 : 0;
    if (body.resubmit !== undefined) out.resubmit = JSON.stringify(cleanResubmit(body.resubmit));
    if (body.oralCheck !== undefined) out.oral_check = body.oralCheck ? 1 : 0;
    if (body.tools !== undefined) out.tools = JSON.stringify(STUDENT_TOOLS.filter((t) => Array.isArray(body.tools) && (body.tools as unknown[]).includes(t)));
    if (body.draws !== undefined)
      out.draws = JSON.stringify(
        (Array.isArray(body.draws) ? (body.draws as Row[]) : [])
          .map((d) => ({ bankId: String(d.bankId ?? '').slice(0, 64), count: Math.max(1, Math.min(50, Math.round(Number(d.count) || 1))) }))
          .filter((d) => d.bankId && bankById(d.bankId)?.school_id === schoolId)
          .slice(0, 10),
      );
    if (body.template === true) out.status = 'template';
    return out;
  };

  route('GET', '/classes/:id/assignments', (c, [id]) => {
    const u = requireUser(c);
    memberClass(u, id!);
    if (u.role === 'student') {
      const rows = db.all<AssignmentRow>(
        "SELECT a.* FROM assignments a JOIN assignment_targets t ON t.assignment_id = a.id WHERE a.class_id = ? AND t.student_id = ? AND a.status = 'published' ORDER BY COALESCE(a.due_at, a.published_at) DESC",
        [id!, u.id],
      );
      return rows.map((a) => {
        const s = db.get<{ id: string; submitted_at: string | null; started_at: string }>('SELECT id, submitted_at, started_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
        const g = s ? gradeOf(s.id) : null;
        const t = db.get<{ due_override: string | null; excused: number }>('SELECT due_override, excused FROM assignment_targets WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
        return {
          id: a.id,
          title: a.title,
          kind: a.kind,
          dueAt: t?.due_override ?? a.due_at,
          aiMode: a.ai_mode,
          practice: !!a.practice_for,
          state: t?.excused ? 'excused' : s?.submitted_at ? 'submitted' : s ? 'started' : 'not_started',
          finalPercent: g && !t?.excused && (g.status === 'reviewed' || !g.needsReview) ? g.finalPercent : null,
        };
      });
    }
    const rows = db.all<AssignmentRow>('SELECT * FROM assignments WHERE class_id = ? AND practice_for IS NULL ORDER BY created_at DESC', [id!]);
    return rows.map((a) => ({
      ...toAssignment(a),
      assigned: Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assignment_targets WHERE assignment_id = ?', [a.id])?.n ?? 0),
      submitted: Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM submissions WHERE assignment_id = ? AND submitted_at IS NOT NULL', [a.id])?.n ?? 0),
    }));
  });
  route('POST', '/classes/:id/assignments', (c, [id]) => {
    const u = requireStaff(c);
    const f = assignmentFields(c.body, false, teacherClass(u, id!).school_id);
    const aid = randomUUID();
    db.run(
      `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        aid,
        id!,
        f.title as string,
        f.kind as string,
        f.instructions as string,
        f.materials as string,
        f.questions as string,
        f.ai_mode as string,
        f.ai_max_messages as number,
        f.ai_blocked_topics as string,
        f.ai_weight as number,
        f.time_limit_min as number | null,
        f.due_at as string | null,
        (f.status as string) ?? 'draft',
        f.target_group as string,
        now(opts),
      ],
    );
    if (f.publish_at) db.run('UPDATE assignments SET publish_at = ? WHERE id = ?', [f.publish_at as string, aid]);
    if (f.show_thinking) db.run('UPDATE assignments SET show_thinking = 1 WHERE id = ?', [aid]);
    if (f.lockdown) db.run('UPDATE assignments SET lockdown = 1 WHERE id = ?', [aid]);
    if (f.resubmit) db.run('UPDATE assignments SET resubmit = ? WHERE id = ?', [f.resubmit as string, aid]);
    if (f.oral_check) db.run('UPDATE assignments SET oral_check = 1 WHERE id = ?', [aid]);
    if (f.tools !== undefined) db.run('UPDATE assignments SET tools = ? WHERE id = ?', [f.tools as string, aid]);
    if (f.draws) db.run('UPDATE assignments SET draws = ? WHERE id = ?', [f.draws as string, aid]);
    if (c.body.publish === true && f.status !== 'template') publishAssignment(assignmentRow(aid), u.id);
    return { id: aid };
  });
  route('GET', '/assignments/:id', (c, [id]) => {
    const u = requireUser(c);
    const a = assignmentRow(id!);
    memberClass(u, a.class_id);
    if (u.role !== 'student') return toAssignment(a);
    if (!isAssigned(a.id, u.id) || a.status !== 'published') throw new HttpError(404, 'Assignment not found.');
    const full = toAssignment(a, u.id);
    const acc = accommodationOf(u.id, a.class_id);
    if (full.timeLimitMin && acc?.extra_time_pct) full.timeLimitMin = Math.ceil(full.timeLimitMin * (1 + acc.extra_time_pct / 100));
    const s = db.get<{ id: string; started_at: string; submitted_at: string | null; answers: string; reflection: string; activity: string; revising: number }>('SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    // The clock was for the first try.
    if (s?.revising) full.timeLimitMin = null;
    const reading = tutorModes.readingFor(a, u.id);
    if (reading) full.materials = reading.text;
    const g = s ? gradeOf(s.id) : null;
    const out: StudentAssignment = {
      ...full,
      questions: full.questions.map(({ answer: _answer, explanation: _explanation, ...q }) => q),
      submission: s ? { startedAt: s.started_at, submittedAt: s.submitted_at, answers: JSON.parse(s.answers), reflection: s.reflection, activity: JSON.parse(s.activity || '{}') } : null,
      // Before answer review opens, a student sees right or wrong per question but never the expected answer.
      grade:
        g && !reviewIsOpen(a.id)
          ? { ...g, workDetail: g.workDetail.map((r) => ({ ...r, note: r.note.replace(/^Expected (?:".*?"|\S+)\./, r.earned >= r.max ? 'Correct.' : 'Not right. The answer shows once answer review opens.') })) }
          : g,
      reviewOpensAt: reviewOpensAt(a.id),
      photos: photosOf(a.id, u.id),
      ...(reading ? { readingLevel: reading.level } : {}),
      revise: revise.state(a, u.id),
      ...(acc?.extra_time_pct && a.time_limit_min ? { extraTimePct: acc.extra_time_pct } : {}),
    };
    return out;
  });
  route('PUT', '/assignments/:id', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    const f = assignmentFields(c.body, true, teacherClass(u, a.class_id).school_id);
    for (const [k, v] of Object.entries(f)) {
      if (v === undefined) continue;
      if (!/^[a-z_]+$/.test(k)) continue;
      if (k === 'publish_at' && a.status !== 'draft') continue;
      db.run(`UPDATE assignments SET ${k} = ? WHERE id = ?`, [v as string | number | null, a.id]);
    }
    if (f.due_at !== undefined && f.due_at !== a.due_at) applyExtraDays(a.id, { due: a.due_at });
    return { ok: true };
  });
  route('POST', '/assignments/:id/publish', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    if (a.status === 'template') throw new HttpError(400, 'Templates are posted by auto-assign rules. Make a copy to post it now.');
    publishAssignment(a, u.id);
    return { ok: true };
  });
  route('DELETE', '/assignments/:id', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    db.run('DELETE FROM posts WHERE assignment_id = ?', [a.id]);
    db.run('DELETE FROM assignments WHERE id = ?', [a.id]);
    return { ok: true };
  });
  route('GET', '/assignments/:id/submissions', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    return db
      .all<Row>(
        `SELECT u.id AS studentId, u.name AS studentName, s.id AS submissionId, s.started_at AS startedAt, s.submitted_at AS submittedAt
         FROM assignment_targets t JOIN users u ON u.id = t.student_id
         LEFT JOIN submissions s ON s.assignment_id = t.assignment_id AND s.student_id = t.student_id
         WHERE t.assignment_id = ? ORDER BY u.name`,
        [a.id],
      )
      .map((r) => ({ ...r, grade: r.submissionId ? gradeOf(r.submissionId as string) : null }));
  });

  // Student work
  route('POST', '/assignments/:id/start', (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id) || a.status !== 'published') throw new HttpError(404, 'Assignment not found.');
    db.run("INSERT OR IGNORE INTO submissions (id, assignment_id, student_id, answers, started_at) VALUES (?, ?, ?, '{}', ?)", [randomUUID(), a.id, u.id, now(opts)]);
    return { ok: true };
  });
  /** Each page sends only the answers it changed. They go on top of what is saved, so two open tabs can't wipe each other's work. */
  const draftAnswers = (c: Ctx, saved: string): Record<string, string> => {
    const out = JSON.parse(saved || '{}') as Record<string, string>;
    const sent = c.body.answers && typeof c.body.answers === 'object' ? (c.body.answers as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(sent)) out[k.slice(0, 40)] = String(v ?? '').slice(0, 20000);
    return out;
  };
  const saveDraft = (c: Ctx, a: AssignmentRow, u: UserRow) => {
    const s = db.get<{ id: string; submitted_at: string | null; answers: string; reflection: string; activity: string }>('SELECT id, submitted_at, answers, reflection, activity FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (!s) throw new HttpError(400, 'Start the assignment first.');
    if (s.submitted_at) throw new HttpError(409, 'You already turned this in.');
    const clean = draftAnswers(c, s.answers);
    const activity = c.body.activity !== undefined ? { ...cleanActivity(JSON.parse(s.activity || '{}')), ...cleanActivity(c.body.activity) } : null;
    const pasteCount = activity ? Object.values(activity).reduce((t, q) => t + q.pastes.length, 0) : (num(c.body, 'pasteCount', 0, 0, 10000) ?? 0);
    db.run('UPDATE submissions SET answers = ?, reflection = ?, paste_count = ?, activity = COALESCE(?, activity) WHERE id = ?', [
      JSON.stringify(clean),
      c.body.reflection === undefined ? s.reflection : str(c.body, 'reflection', { optional: true, max: 4000 }),
      pasteCount,
      activity ? JSON.stringify(activity) : null,
      s.id,
    ]);
    snapshotDrafts(a, u.id, clean);
    return { id: s.id, answers: clean };
  };
  route('PUT', '/assignments/:id/draft', (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    return { answers: saveDraft(c, a, u).answers };
  });
  route('POST', '/assignments/:id/submit', async (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    if (a.show_thinking) {
      const given = draftAnswers(c, db.get<{ answers: string }>('SELECT answers FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id])?.answers ?? '');
      const missing = questionsOf(a, u.id)
        .map((q, i) => ({ q, n: i + 1 }))
        .filter(({ q }) => q.type !== 'long' && String(given[q.id] ?? '').trim() && String(given[thinkingKey(q.id)] ?? '').trim().split(/\s+/).filter(Boolean).length < 3 && !photoQuestions(a.id, u.id).has(q.id))
        .map(({ n }) => n);
      if (missing.length) throw new HttpError(400, `Show your thinking for question${missing.length === 1 ? '' : 's'} ${missing.join(', ')} before you submit.`);
    }
    const { id: subId } = saveDraft(c, a, u);
    db.run('UPDATE submissions SET submitted_at = ?, revising = 0 WHERE id = ?', [now(opts), subId]);
    const { grade } = await gradeSubmission(subId, u.school_id);
    if (!grade.needsReview) applyScoreRules(a.id, u.id, grade.finalPercent);
    const k = classFor(a.class_id);
    publish(k.teacher_id, 'submitted', { assignmentId: a.id, studentId: u.id });
    notifyGraded(a.id, u.id);
    checkBadges(u.id);
    const counts = db.get<{ n: number; r: number }>(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN g.needs_review = 1 AND g.status != 'reviewed' THEN 1 ELSE 0 END) AS r
       FROM submissions s LEFT JOIN grades g ON g.submission_id = s.id WHERE s.assignment_id = ? AND s.submitted_at IS NOT NULL`,
      [a.id],
    )!;
    const total = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assignment_targets WHERE assignment_id = ?', [a.id])?.n ?? 0);
    notify(k.teacher_id, {
      kind: 'submitted',
      title: `${counts.n} of ${total} turned in ${a.title}`,
      body: `${u.name} just submitted.${Number(counts.r) ? ` ${counts.r} need you to grade written answers.` : ''}`,
      link: `assignment/${a.id}`,
      key: `submitted:${a.id}`,
    });
    return { ok: true };
  });
  route('GET', '/submissions/:id', (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<Row>('SELECT s.*, u.name AS student_name FROM submissions s JOIN users u ON u.id = s.student_id WHERE s.id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    const a = assignmentRow(s.assignment_id as string);
    teacherClass(u, a.class_id);
    const sessions = db.all<SessionRow>("SELECT * FROM ai_sessions WHERE assignment_id = ? AND student_id = ? AND kind = 'work'", [a.id, s.student_id as string]);
    const chat = sessions.flatMap((ss) => db.all<MsgRow>('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at, rowid', [ss.id]).map(toMsg));
    return {
      id: s.id,
      studentId: s.student_id,
      studentName: s.student_name,
      startedAt: s.started_at,
      submittedAt: s.submitted_at,
      answers: JSON.parse(s.answers as string),
      reflection: s.reflection,
      pasteCount: s.paste_count,
      assignment: toAssignment(a, s.student_id as string),
      grade: gradeOf(s.id as string),
      chat,
    };
  });
  route('PUT', '/submissions/:id/grade', (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<{ id: string; assignment_id: string; student_id: string }>('SELECT * FROM submissions WHERE id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    const a = assignmentRow(s.assignment_id);
    teacherClass(u, a.class_id);
    const g = gradeOf(s.id);
    if (!g) throw new HttpError(400, 'This submission has not been graded yet.');
    const earned = (c.body.earned ?? {}) as Record<string, unknown>;
    const rubricPicks = (c.body.rubric ?? {}) as Record<string, Record<string, unknown>>;
    const questions = questionsOf(a, s.student_id);
    const work = g.workDetail.map((r) => {
      const q = questions.find((x) => x.id === r.questionId);
      const picks = rubricPicks[r.questionId];
      if (q?.rubricId && picks && typeof picks === 'object') {
        const rb = rubricRow(q.rubricId);
        if (rb) {
          const clean = Object.fromEntries(rb.criteria.map((cr) => [cr.id, Math.max(0, Math.min(4, Math.round(Number(picks[cr.id]) || 0)))]));
          if (Object.values(clean).every((x) => x > 0))
            return { ...r, rubric: clean, earned: rubricPoints(rb, clean, r.max), needsReview: false, note: `Rubric: ${rb.criteria.map((cr) => `${cr.name} level ${clean[cr.id]}`).join(', ')}.` };
          const typed = earned[r.questionId];
          if (Object.values(clean).some((x) => x > 0) && (typed === undefined || typed === null || typed === ''))
            throw new HttpError(400, `Question ${questions.indexOf(q) + 1}: pick a level for every row of the rubric, or type the points instead.`);
        }
      }
      const v = earned[r.questionId];
      if (v === undefined || v === null || v === '') return r;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > r.max) throw new HttpError(400, `Points must be between 0 and ${r.max}.`);
      return { ...r, earned: n, needsReview: false, note: r.needsReview ? 'Graded by your teacher.' : r.note };
    });
    const left = work.find((r) => r.needsReview);
    if (left) throw new HttpError(400, `Question ${questions.findIndex((q) => q.id === left.questionId) + 1} still needs points.`);
    const aiScore = c.body.aiScore === undefined ? g.aiScore : c.body.aiScore === null ? null : num(c.body, 'aiScore', null, 0, 100);
    const combined = combine(work, { score: aiScore, criteria: g.aiDetail }, a.ai_weight);
    db.run("UPDATE grades SET work_score = ?, work_detail = ?, ai_score = ?, final_percent = ?, needs_review = 0, status = 'reviewed', teacher_comment = ?, updated_at = ? WHERE submission_id = ?", [
      combined.workScore,
      JSON.stringify(work),
      aiScore,
      combined.finalPercent,
      str(c.body, 'teacherComment', { optional: true, max: 4000 }),
      now(opts),
      s.id,
    ]);
    teacherTime.applyLate(s.id);
    logEdit(a.id, s.student_id, u.id, `Set the grade to ${combined.finalPercent}%`);
    applyScoreRules(a.id, s.student_id, combined.finalPercent);
    publish(s.student_id, 'graded', { assignmentId: a.id });
    notifyGraded(a.id, s.student_id);
    return { ok: true };
  });
  route('POST', '/submissions/:id/regrade', async (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<{ id: string; assignment_id: string }>('SELECT id, assignment_id FROM submissions WHERE id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    teacherClass(u, assignmentRow(s.assignment_id).class_id);
    await gradeSubmission(s.id, u.school_id);
    return { ok: true };
  });
  route('POST', '/submissions/:id/reopen', (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<{ id: string; assignment_id: string; student_id: string }>('SELECT * FROM submissions WHERE id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    teacherClass(u, assignmentRow(s.assignment_id).class_id);
    db.run('UPDATE submissions SET submitted_at = NULL WHERE id = ?', [s.id]);
    db.run('DELETE FROM grades WHERE submission_id = ?', [s.id]);
    publish(s.student_id, 'reopened', { assignmentId: s.assignment_id });
    return { ok: true };
  });

  // Gradebook, dashboard and student profiles
  const cellFor = (a: { id: string; due_at: string | null }, studentId: string): Cell | null => {
    const t = db.get<{ due_override: string | null; excused: number }>('SELECT due_override, excused FROM assignment_targets WHERE assignment_id = ? AND student_id = ?', [a.id, studentId]);
    if (!t) return null;
    const due = t.due_override ?? a.due_at;
    // Late or not goes by the first time it was handed in, and the last mark stands while a student revises.
    const sub = db.get<{ id: string; submitted_at: string | null }>(
      'SELECT id, CASE WHEN revising = 1 OR submitted_at IS NOT NULL THEN COALESCE(first_submitted_at, submitted_at) END AS submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?',
      [a.id, studentId],
    );
    const g = sub ? gradeOf(sub.id) : null;
    const nowIso = now(opts);
    const state: Cell['state'] = t.excused ? 'excused' : sub?.submitted_at ? 'submitted' : due && due < nowIso ? 'missing' : sub ? 'started' : 'assigned';
    return {
      state,
      percent: g && !t.excused ? g.finalPercent : null,
      aiScore: g && !t.excused ? g.aiScore : null,
      needsReview: !!g && g.needsReview && g.status !== 'reviewed',
      submissionId: sub?.id ?? null,
      submittedAt: sub?.submitted_at ?? null,
      dueAt: due,
      late: !!(sub?.submitted_at && due && sub.submitted_at > due),
    };
  };
  const publishedIn = (classId: string) =>
    db.all<{ id: string; title: string; kind: string; due_at: string | null; ai_mode: string }>(
      "SELECT id, title, kind, due_at, ai_mode FROM assignments WHERE class_id = ? AND status = 'published' AND practice_for IS NULL ORDER BY COALESCE(due_at, published_at), created_at",
      [classId],
    );
  const studentsIn = (classId: string) =>
    db.all<{ id: string; name: string; email: string; grp: string }>('SELECT u.id, u.name, u.email, e.grp FROM enrollments e JOIN users u ON u.id = e.student_id WHERE e.class_id = ? ORDER BY u.name', [classId]);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((x, y) => x + y, 0) / xs.length) * 10) / 10 : null);
  /** Counts a graded mark (not waiting for review); missing work counts as 0 once due. */
  const statsOf = (cells: Cell[]) => {
    const graded = cells.filter((c) => c.state === 'submitted' && c.percent !== null && !c.needsReview).map((c) => c.percent!);
    const missing = cells.filter((c) => c.state === 'missing').length;
    return {
      average: avg([...graded, ...Array(missing).fill(0)]),
      aiAverage: avg(cells.filter((c) => c.aiScore !== null && !c.needsReview).map((c) => c.aiScore!)),
      missing,
      toReview: cells.filter((c) => c.needsReview).length,
      submitted: cells.filter((c) => c.state === 'submitted').length,
      assigned: cells.filter((c) => c.state !== 'excused').length,
      late: cells.filter((c) => c.late).length,
    };
  };
  const classMatrix = (classId: string) => {
    const students = studentsIn(classId);
    const assignments = publishedIn(classId);
    const cells: Record<string, Record<string, Cell>> = {};
    for (const s of students) {
      cells[s.id] = {};
      for (const a of assignments) {
        const c = cellFor(a, s.id);
        if (c) cells[s.id]![a.id] = c;
      }
    }
    return { students, assignments, cells };
  };
  route('GET', '/classes/:id/gradebook', (c, [id]) => {
    teacherClass(requireStaff(c), id!);
    const m = classMatrix(id!);
    const studentStats = Object.fromEntries(m.students.map((s) => [s.id, statsOf(Object.values(m.cells[s.id] ?? {}))]));
    const assignmentStats = Object.fromEntries(m.assignments.map((a) => [a.id, statsOf(m.students.map((s) => m.cells[s.id]?.[a.id]).filter((x): x is Cell => !!x))]));
    const all = m.students.flatMap((s) => Object.values(m.cells[s.id] ?? {}));
    return {
      students: m.students.map((s) => ({ id: s.id, name: s.name, group: s.grp })),
      assignments: m.assignments.map((a) => ({ id: a.id, title: a.title, kind: a.kind, dueAt: a.due_at, aiMode: a.ai_mode })),
      cells: m.cells,
      studentStats,
      assignmentStats,
      classStats: statsOf(all),
    };
  });
  route('GET', '/dashboard', (c) => {
    const u = requireStaff(c);
    const myIds = staffClassIds(u);
    const classes = myIds.length ? db.all<ClassRow>(`SELECT * FROM classes WHERE id IN (${myIds.map(() => '?').join(',')}) ORDER BY name`, myIds) : [];
    const out = {
      classes: [] as Row[],
      toReview: [] as Row[],
      flagged: [] as Row[],
      atRisk: [] as Row[],
      recent: [] as Row[],
    };
    const weekAgo = new Date(Date.parse(now(opts)) - 7 * 864e5).toISOString();
    for (const k of classes) {
      // A substitute teaches the day. Marks and work to grade stay with the class's own teachers.
      const covering = coRole(k.id, u.id) === 'sub';
      const m = classMatrix(k.id);
      const all = covering ? [] : m.students.flatMap((s) => Object.values(m.cells[s.id] ?? {}));
      out.classes.push({ id: k.id, name: k.name, subject: k.subject, joinCode: k.join_code, studentCount: m.students.length, covering, ...statsOf(all) });
      for (const s of covering ? [] : m.students) {
        const st = statsOf(Object.values(m.cells[s.id] ?? {}));
        if ((st.average !== null && st.average < 60) || st.missing >= 2) out.atRisk.push({ studentId: s.id, name: s.name, classId: k.id, className: k.name, ...st });
        for (const a of m.assignments) {
          const cell = m.cells[s.id]?.[a.id];
          if (!cell) continue;
          if (cell.needsReview) out.toReview.push({ assignmentId: a.id, title: a.title, classId: k.id, className: k.name, studentId: s.id, studentName: s.name, submittedAt: cell.submittedAt });
          if (cell.submittedAt) out.recent.push({ assignmentId: a.id, title: a.title, className: k.name, studentId: s.id, studentName: s.name, submittedAt: cell.submittedAt, percent: cell.needsReview ? null : cell.percent, late: cell.late });
        }
      }
      for (const r of db.all<Row>(
        `SELECT s.id AS sessionId, s.student_id AS studentId, u.name AS studentName, a.title AS assignmentTitle, s.last_active_at AS lastAt,
           (SELECT GROUP_CONCAT(m.flags, '|') FROM ai_messages m WHERE m.session_id = s.id AND m.flags != '[]') AS flags
         FROM ai_sessions s JOIN users u ON u.id = s.student_id LEFT JOIN assignments a ON a.id = s.assignment_id
         WHERE s.class_id = ? AND s.last_active_at >= ? ORDER BY s.last_active_at DESC`,
        [k.id, weekAgo],
      )) {
        if (!r.flags) continue;
        const kinds = (r.flags as string).split('|').flatMap((f) => (JSON.parse(f) as Flag[]).map((x) => x.kind));
        if (covering && !kinds.includes('safety')) continue;
        out.flagged.push({ ...r, flags: undefined, classId: k.id, className: k.name, kinds: [...new Set(kinds)], count: kinds.length });
      }
    }
    out.recent.sort((x, y) => String(y.submittedAt).localeCompare(String(x.submittedAt)));
    out.recent = out.recent.slice(0, 12);
    out.toReview.sort((x, y) => String(x.submittedAt).localeCompare(String(y.submittedAt)));
    out.atRisk.sort((x, y) => Number(x.average ?? 0) - Number(y.average ?? 0));
    out.flagged.sort((x, y) => (x.kinds as string[]).includes('safety') === (y.kinds as string[]).includes('safety') ? String(y.lastAt).localeCompare(String(x.lastAt)) : (x.kinds as string[]).includes('safety') ? -1 : 1);
    return out;
  });
  route('GET', '/classes/:id/students/:sid', (c, [id, sid]) => {
    const k = teacherClass(requireStaff(c), id!);
    const s = studentsIn(k.id).find((x) => x.id === sid);
    if (!s) throw new HttpError(404, 'Student not found in this class.');
    const rows = publishedIn(k.id)
      .map((a) => ({ a, cell: cellFor(a, s.id) }))
      .filter((r): r is { a: (typeof r)['a']; cell: Cell } => !!r.cell);
    const sessions = db.all<Row>(
      `SELECT s.id AS sessionId, a.title AS assignmentTitle, s.paused, s.last_active_at AS lastAt,
         (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id AND m.role = 'student') AS messageCount,
         (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id AND m.flags != '[]') AS flagCount
       FROM ai_sessions s LEFT JOIN assignments a ON a.id = s.assignment_id WHERE s.class_id = ? AND s.student_id = ? ORDER BY s.last_active_at DESC`,
      [k.id, s.id],
    );
    const classStudents = studentsIn(k.id);
    const i = classStudents.findIndex((x) => x.id === s.id);
    return {
      student: { id: s.id, name: s.name, email: s.email, group: s.grp },
      className: k.name,
      stats: statsOf(rows.map((r) => r.cell)),
      rows: rows.map((r) => ({ assignmentId: r.a.id, title: r.a.title, kind: r.a.kind, aiMode: r.a.ai_mode, ...r.cell })),
      sessions,
      prev: i > 0 ? classStudents[i - 1]!.id : null,
      next: i >= 0 && i + 1 < classStudents.length ? classStudents[i + 1]!.id : null,
    };
  });

  // Teacher view and edits of one student's work on one assignment
  const logEdit = (assignmentId: string, studentId: string, teacherId: string, action: string) =>
    db.run('INSERT INTO submission_edits (id, assignment_id, student_id, teacher_id, action, created_at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), assignmentId, studentId, teacherId, action, now(opts)]);
  const workTarget = (c: Ctx, aid: string, sid: string) => {
    const u = requireStaff(c);
    const a = assignmentRow(aid);
    const k = teacherClass(u, a.class_id);
    if (!isAssigned(a.id, sid)) throw new HttpError(404, 'This student does not have this assignment.');
    return { u, a, k };
  };
  route('GET', '/assignments/:id/students/:sid/work', (c, [id, sid]) => {
    const { a, k } = workTarget(c, id!, sid!);
    const student = studentsIn(k.id).find((x) => x.id === sid) ?? db.get<{ id: string; name: string; email: string; grp: string }>("SELECT id, name, email, '' AS grp FROM users WHERE id = ?", [sid!]);
    const t = db.get<{ due_override: string | null; excused: number; reason: string; assigned_at: string }>('SELECT * FROM assignment_targets WHERE assignment_id = ? AND student_id = ?', [a.id, sid!])!;
    const sub = db.get<{ id: string; started_at: string; submitted_at: string | null; answers: string; reflection: string; paste_count: number }>('SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    const allSessions = db.all<SessionRow>('SELECT * FROM ai_sessions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    const sessions = allSessions.filter((x) => x.kind !== 'review');
    const chat = sessions.flatMap((ss) => db.all<MsgRow>('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at, rowid', [ss.id]).map(toMsg));
    const reviewChat = allSessions
      .filter((x) => x.kind === 'review')
      .flatMap((ss) => db.all<MsgRow>('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at, rowid', [ss.id]).map(toMsg));
    const order = db
      .all<{ student_id: string }>('SELECT t.student_id FROM assignment_targets t JOIN users u ON u.id = t.student_id WHERE t.assignment_id = ? ORDER BY u.name', [a.id])
      .map((r) => r.student_id);
    const i = order.indexOf(sid!);
    return {
      student: { id: student!.id, name: student!.name, email: student!.email, group: student!.grp },
      classId: k.id,
      assignment: toAssignment(a, sid!),
      target: { dueAt: t.due_override ?? a.due_at, dueOverride: t.due_override, excused: !!t.excused, reason: t.reason, assignedAt: t.assigned_at },
      submission: sub ? { id: sub.id, startedAt: sub.started_at, submittedAt: sub.submitted_at, answers: JSON.parse(sub.answers), reflection: sub.reflection, pasteCount: sub.paste_count } : null,
      grade: sub ? gradeOf(sub.id) : null,
      chat,
      reviewChat,
      photos: photosOf(a.id, sid!),
      sessionId: sessions[0]?.id ?? null,
      edits: db.all<Row>('SELECT e.action, e.created_at AS createdAt, u.name AS teacherName FROM submission_edits e JOIN users u ON u.id = e.teacher_id WHERE e.assignment_id = ? AND e.student_id = ? ORDER BY e.created_at DESC', [a.id, sid!]),
      prev: i > 0 ? order[i - 1] : null,
      next: i >= 0 && i + 1 < order.length ? order[i + 1] : null,
    };
  });
  route('PUT', '/assignments/:id/students/:sid', (c, [id, sid]) => {
    const { u, a } = workTarget(c, id!, sid!);
    if (c.body.dueOverride !== undefined) {
      const d = c.body.dueOverride;
      if (d !== null && (typeof d !== 'string' || Number.isNaN(Date.parse(d)))) throw new HttpError(400, 'That due date isn’t a real date. Pick it again.');
      const iso = d ? new Date(d as string).toISOString() : null;
      db.run('UPDATE assignment_targets SET due_override = ? WHERE assignment_id = ? AND student_id = ?', [iso, a.id, sid!]);
      logEdit(a.id, sid!, u.id, iso ? `Extended the due date to ${iso.slice(0, 16).replace('T', ' ')} UTC` : 'Removed the extension');
      if (iso) notify(sid!, { kind: 'extended', title: `Extension: ${a.title}`, body: `Your teacher moved your due date. ${dueText(iso, sid!)}`, link: `assignment/${a.id}` });
    }
    if (c.body.excused !== undefined) {
      db.run('UPDATE assignment_targets SET excused = ? WHERE assignment_id = ? AND student_id = ?', [c.body.excused === true ? 1 : 0, a.id, sid!]);
      logEdit(a.id, sid!, u.id, c.body.excused === true ? 'Excused the student from this assignment' : 'Removed the excuse');
      if (c.body.excused === true) notify(sid!, { kind: 'excused', title: `Excused: ${a.title}`, body: 'You do not need to hand this in.', link: `assignment/${a.id}` });
    }
    publish(sid!, 'graded', { assignmentId: a.id });
    return { ok: true };
  });
  route('PUT', '/assignments/:id/students/:sid/submission', async (c, [id, sid]) => {
    const { u, a, k } = workTarget(c, id!, sid!);
    const answers = c.body.answers && typeof c.body.answers === 'object' ? (c.body.answers as Record<string, unknown>) : {};
    const clean: Record<string, string> = {};
    for (const [key, v] of Object.entries(answers)) clean[key.slice(0, 40)] = String(v ?? '').slice(0, 20000);
    let sub = db.get<{ id: string; submitted_at: string | null }>('SELECT id, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    const created = !sub;
    if (!sub) {
      db.run("INSERT INTO submissions (id, assignment_id, student_id, answers, started_at) VALUES (?, ?, ?, '{}', ?)", [randomUUID(), a.id, sid!, now(opts)]);
      sub = db.get<{ id: string; submitted_at: string | null }>('SELECT id, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!])!;
    }
    const prevComment = db.get<{ teacher_comment: string }>('SELECT teacher_comment FROM grades WHERE submission_id = ?', [sub.id])?.teacher_comment ?? '';
    db.run('UPDATE submissions SET answers = ?, reflection = ?, submitted_at = COALESCE(submitted_at, ?) WHERE id = ?', [
      JSON.stringify(clean),
      str(c.body, 'reflection', { optional: true, max: 4000 }),
      c.body.markSubmitted === false && created ? null : now(opts),
      sub.id,
    ]);
    await gradeSubmission(sub.id, k.school_id);
    if (prevComment) db.run('UPDATE grades SET teacher_comment = ? WHERE submission_id = ?', [prevComment, sub.id]);
    logEdit(a.id, sid!, u.id, created ? 'Entered the submission for the student' : 'Edited the student\'s answers and re-graded');
    publish(sid!, 'graded', { assignmentId: a.id });
    notifyGraded(a.id, sid!);
    return { ok: true, submissionId: sub.id };
  });
  route('DELETE', '/assignments/:id/students/:sid/submission', (c, [id, sid]) => {
    const { u, a } = workTarget(c, id!, sid!);
    db.run('DELETE FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    logEdit(a.id, sid!, u.id, 'Cleared the attempt so the student can start again');
    publish(sid!, 'reopened', { assignmentId: a.id });
    return { ok: true };
  });

  // Auto-assign rules
  route('GET', '/classes/:id/rules', (c, [id]) => {
    teacherClass(requireStaff(c), id!);
    return db
      .all<Row>(
        `SELECT r.*, t.title AS template_title, s.title AS source_title FROM assign_rules r JOIN assignments t ON t.id = r.template_id
         LEFT JOIN assignments s ON s.id = r.source_assignment_id WHERE r.class_id = ? ORDER BY r.created_at`,
        [id!],
      )
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        templateId: r.template_id,
        templateTitle: r.template_title,
        targetGroup: r.target_group,
        weekday: r.weekday,
        time: r.time,
        dueDays: r.due_days,
        sourceAssignmentId: r.source_assignment_id,
        sourceTitle: r.source_title,
        threshold: r.threshold,
        active: !!r.active,
        lastRunAt: r.last_run_at,
      }));
  });
  route('POST', '/classes/:id/rules', (c, [id]) => {
    teacherClass(requireStaff(c), id!);
    const kind = c.body.kind;
    if (kind !== 'weekly' && kind !== 'score_below') throw new HttpError(400, 'Unknown rule kind.');
    const tpl = assignmentRow(str(c.body, 'templateId'));
    if (tpl.class_id !== id) throw new HttpError(400, 'The assignment must be in this class.');
    let source: string | null = null;
    if (kind === 'score_below') {
      const s = assignmentRow(str(c.body, 'sourceAssignmentId'));
      if (s.class_id !== id) throw new HttpError(400, 'The assignment must be in this class.');
      source = s.id;
    }
    const time = kind === 'weekly' ? str(c.body, 'time') : null;
    if (time && !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'Pick a time, like 8:00.');
    const rid = randomUUID();
    db.run(
      'INSERT INTO assign_rules (id, class_id, kind, template_id, target_group, weekday, time, due_days, source_assignment_id, threshold, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        rid,
        id!,
        kind,
        tpl.id,
        str(c.body, 'targetGroup', { optional: true, max: 40 }),
        kind === 'weekly' ? num(c.body, 'weekday', null, 0, 6) : null,
        time,
        num(c.body, 'dueDays', 7, 0, 60) ?? 7,
        source,
        kind === 'score_below' ? num(c.body, 'threshold', 70, 1, 100) : null,
        now(opts),
      ],
    );
    return { id: rid };
  });
  route('POST', '/rules/:id/run', (c, [id]) => {
    const r = db.get<RuleRow>('SELECT * FROM assign_rules WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Rule not found.');
    teacherClass(requireStaff(c), r.class_id);
    if (r.kind !== 'weekly') throw new HttpError(400, 'Only schedule rules can be run now.');
    return { assignmentId: runWeeklyRule(r) };
  });
  route('PUT', '/rules/:id', (c, [id]) => {
    const r = db.get<RuleRow>('SELECT * FROM assign_rules WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Rule not found.');
    teacherClass(requireStaff(c), r.class_id);
    db.run('UPDATE assign_rules SET active = ? WHERE id = ?', [c.body.active === true ? 1 : 0, r.id]);
    return { ok: true };
  });
  route('DELETE', '/rules/:id', (c, [id]) => {
    const r = db.get<RuleRow>('SELECT * FROM assign_rules WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Rule not found.');
    teacherClass(requireStaff(c), r.class_id);
    db.run('DELETE FROM assign_rules WHERE id = ?', [r.id]);
    return { ok: true };
  });

  // AI sessions
  const sessionView = (s: SessionRow) => {
    const policy = JSON.parse(s.policy) as AiPolicy;
    const messages = db.all<MsgRow>('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY created_at, rowid', [s.id]).map(toMsg);
    const used = messages.filter((m) => m.role === 'student').length;
    const character = s.kind === 'roleplay' || s.kind === 'review' ? null : tutorModes.characterFor(s.class_id, s.assignment_id ? assignmentRow(s.assignment_id) : null);
    return { ...(character ? { character: character.name } : {}), id: s.id, kind: s.kind, assignmentId: s.assignment_id, mode: policy.mode, paused: !!s.paused, maxMessages: policy.maxMessages, remaining: Math.max(0, policy.maxMessages - used), messages };
  };
  /** The student's submission once it is submitted and its grade is released (auto-graded, or reviewed by the teacher). */
  /**
   * When answer review opens for everyone: after the last due date any student has, extensions included,
   * so nobody can pass answers to a classmate who is still working. Null when the assignment has no due date.
   */
  const reviewOpensAt = (assignmentId: string): string | null => {
    const r = db.get<{ last: string | null; due: string | null; resubmit: string }>(
      `SELECT MAX(COALESCE(t.due_override, a.due_at)) AS last, a.due_at AS due, a.resubmit FROM assignments a LEFT JOIN assignment_targets t ON t.assignment_id = a.id AND t.excused = 0 WHERE a.id = ?`,
      [assignmentId],
    );
    if (!r?.due) return null;
    const last = r.last && r.last > r.due ? r.last : r.due;
    // Students who may still revise must not see the answers first.
    return reviseUntil(parseResubmit(r.resubmit), last) ?? last;
  };
  const reviewIsOpen = (assignmentId: string) => {
    const at = reviewOpensAt(assignmentId);
    return !at || at <= now(opts);
  };
  const releasedSubmission = (assignmentId: string, studentId: string) => {
    const sub = db.get<{ id: string; answers: string; submitted_at: string | null }>('SELECT id, answers, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [assignmentId, studentId]);
    if (!sub?.submitted_at) return null;
    const g = gradeOf(sub.id);
    if (!g || (g.needsReview && g.status !== 'reviewed')) return null;
    return { answers: JSON.parse(sub.answers) as Record<string, string>, grade: g };
  };
  const reviewItems = (a: AssignmentRow, answers: Record<string, string>, grade: GradeView, studentId: string): ReviewItem[] =>
    questionsOf(a, studentId).map((q, i) => {
      const r = grade.workDetail.find((x) => x.questionId === q.id);
      return { n: i + 1, question: q, studentAnswer: answers[q.id] ?? '', earned: r?.earned ?? 0, max: r?.max ?? q.points, note: r?.note ?? '' };
    });
  route('POST', '/ai/sessions', (c) => {
    const u = requireStudent(c);
    const assignmentId = typeof c.body.assignmentId === 'string' ? c.body.assignmentId : null;
    if (assignmentId && c.body.review === true) {
      const a = assignmentRow(assignmentId);
      if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
      if (!releasedSubmission(a.id, u.id)) throw new HttpError(409, 'Answer review opens once your work is submitted and graded.');
      if (!reviewIsOpen(a.id)) throw new HttpError(409, 'Answer review opens after the due date, once everyone has handed in.');
      const existing = db.get<SessionRow>("SELECT * FROM ai_sessions WHERE assignment_id = ? AND student_id = ? AND kind = 'review'", [a.id, u.id]);
      if (existing) return sessionView(existing);
      const policy: AiPolicy = { mode: 'tutor', maxMessages: 40, blockedTopics: [], materials: a.materials, instructions: '', title: a.title };
      const id = randomUUID();
      db.run("INSERT INTO ai_sessions (id, student_id, class_id, assignment_id, policy, started_at, last_active_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'review')", [
        id,
        u.id,
        a.class_id,
        a.id,
        JSON.stringify(policy),
        now(opts),
        now(opts),
      ]);
      return sessionView(db.get<SessionRow>('SELECT * FROM ai_sessions WHERE id = ?', [id])!);
    }
    if (assignmentId) {
      const a = assignmentRow(assignmentId);
      if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
      if (a.ai_mode === 'off') throw new HttpError(403, 'AI help is turned off for this assignment.');
      const existing = db.get<SessionRow>("SELECT * FROM ai_sessions WHERE assignment_id = ? AND student_id = ? AND kind = 'work'", [a.id, u.id]);
      if (existing) return sessionView(existing);
      const policy: AiPolicy = {
        mode: a.ai_mode,
        maxMessages: a.ai_max_messages * (accommodationOf(u.id, a.class_id)?.tutor_extra ? 2 : 1),
        blockedTopics: a.ai_blocked_topics.split(',').map((t) => t.trim()).filter(Boolean),
        materials: a.materials,
        instructions: [a.instructions, ...questionsOf(a, u.id).map((q, i) => `Question ${i + 1}: ${q.prompt}`)].join('\n'),
        title: a.title,
      };
      const id = randomUUID();
      db.run('INSERT INTO ai_sessions (id, student_id, class_id, assignment_id, policy, started_at, last_active_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, u.id, a.class_id, a.id, JSON.stringify(policy), now(opts), now(opts)]);
      return sessionView(db.get<SessionRow>('SELECT * FROM ai_sessions WHERE id = ?', [id])!);
    }
    if (typeof c.body.scenarioId === 'string') {
      const sc = tutorModes.scenario(c.body.scenarioId)!;
      const k = memberClass(u, tutorModes.scenarioClass(sc.id));
      const existing = c.body.restart === true ? null : db.get<SessionRow>("SELECT * FROM ai_sessions WHERE kind = 'roleplay' AND scenario_id = ? AND student_id = ? ORDER BY started_at DESC, rowid DESC", [sc.id, u.id]);
      if (existing) return sessionView(existing);
      const policy: AiPolicy = { mode: 'tutor', maxMessages: 40, blockedTopics: [], materials: '', instructions: sc.brief, title: sc.title };
      const id = randomUUID();
      db.run("INSERT INTO ai_sessions (id, student_id, class_id, policy, started_at, last_active_at, kind, scenario_id) VALUES (?, ?, ?, ?, ?, ?, 'roleplay', ?)", [id, u.id, k.id, JSON.stringify(policy), now(opts), now(opts), sc.id]);
      return sessionView(sessionRow(id));
    }
    const studyClass = typeof c.body.classId === 'string' ? c.body.classId : null;
    // A class's own choice wins there. Everywhere else the school decides.
    const own = studyClass ? classAi(memberClass(u, studyClass).id) : null;
    if (own?.own ? own.level === 'off' : !schoolPolicy(u.school_id).selfStudy)
      throw new HttpError(403, own?.own ? 'Your teacher has turned off the AI tutor for this class.' : 'Your school has turned off the AI tutor outside assignments.');
    if (studyClass) {
      const k = memberClass(u, studyClass);
      const existingStudy = db.get<SessionRow>("SELECT * FROM ai_sessions WHERE kind = 'study' AND class_id = ? AND student_id = ?", [k.id, u.id]);
      if (existingStudy) {
        // Keep the notes current: the teacher may have posted more since the chat started.
        const p = JSON.parse(existingStudy.policy) as AiPolicy;
        db.run('UPDATE ai_sessions SET policy = ? WHERE id = ?', [JSON.stringify({ ...p, mode: studyMode(k.id), materials: classNotes(k.id).text }), existingStudy.id]);
        return sessionView(sessionRow(existingStudy.id));
      }
      const policy: AiPolicy = {
        mode: studyMode(k.id),
        maxMessages: 200,
        blockedTopics: [],
        materials: classNotes(k.id).text,
        instructions: `Self-study for ${k.name}. Help the student understand this class's topics, using the class notes as your source. Quiz them with new practice questions if they ask.`,
        title: `${k.name}: self-study`,
      };
      const sid = randomUUID();
      db.run("INSERT INTO ai_sessions (id, student_id, class_id, policy, started_at, last_active_at, kind) VALUES (?, ?, ?, ?, ?, ?, 'study')", [sid, u.id, k.id, JSON.stringify(policy), now(opts), now(opts)]);
      return sessionView(sessionRow(sid));
    }
    const existing = db.get<SessionRow>('SELECT * FROM ai_sessions WHERE assignment_id IS NULL AND class_id IS NULL AND student_id = ? ORDER BY started_at DESC', [u.id]);
    if (existing) return sessionView(existing);
    const policy: AiPolicy = { mode: 'tutor', maxMessages: 200, blockedTopics: [], materials: '', instructions: 'Self-study: help the student learn whatever school subject they ask about.', title: 'Self-study' };
    const id = randomUUID();
    db.run('INSERT INTO ai_sessions (id, student_id, policy, started_at, last_active_at) VALUES (?, ?, ?, ?, ?)', [id, u.id, JSON.stringify(policy), now(opts), now(opts)]);
    return sessionView(db.get<SessionRow>('SELECT * FROM ai_sessions WHERE id = ?', [id])!);
  });
  const sessionRow = (id: string) => {
    const s = db.get<SessionRow>('SELECT * FROM ai_sessions WHERE id = ?', [id]);
    if (!s) throw new HttpError(404, 'Chat not found.');
    return s;
  };
  const insertMsg = (sessionId: string, role: ChatMessage['role'], content: string, flags: Flag[], draft: string | null, attachment: ChatAttachment | null = null, cited: NonNullable<ChatMessage['sources']> = []): ChatMessage => {
    const id = randomUUID();
    const t = now(opts);
    db.run('INSERT INTO ai_messages (id, session_id, role, content, flags, draft, created_at, attachment, sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      sessionId,
      role,
      content,
      JSON.stringify(flags),
      draft,
      t,
      attachment ? JSON.stringify(attachment) : null,
      cited.length ? JSON.stringify(cited) : null,
    ]);
    db.run('UPDATE ai_sessions SET last_active_at = ? WHERE id = ?', [t, sessionId]);
    return { id, role, content, flags, createdAt: t, attachment, ...(cited.length ? { sources: cited } : {}) };
  };
  route('GET', '/ai/sessions/:id', (c, [id]) => {
    const u = requireUser(c);
    const s = sessionRow(id!);
    if (u.role === 'student' ? s.student_id !== u.id : !s.class_id || (teacherClass(u, s.class_id), false)) throw new HttpError(403, 'Not your chat.');
    return sessionView(s);
  });
  route('POST', '/ai/sessions/:id/messages', async (c, [id]) => {
    const u = requireStudent(c);
    const s = sessionRow(id!);
    if (s.student_id !== u.id) throw new HttpError(403, 'Not your chat.');
    const policy = JSON.parse(s.policy) as AiPolicy;
    // Before pauses, limits, closed work or the AI itself: a student who may be in danger always gets an answer and an adult.
    if (typeof c.body.content === 'string' && atRisk(c.body.content)) {
      const text = str(c.body, 'content', { max: 4000 });
      const sent = Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_messages WHERE session_id = ? AND role = 'student'", [s.id])?.n ?? 0);
      const mine = insertMsg(s.id, 'student', text, [{ kind: 'safety', note: 'Message may show the student is at risk. Check in with them.' }], null);
      const care = insertMsg(s.id, 'assistant', CARE_REPLY, [], null);
      if (s.class_id) publish(classFor(s.class_id).teacher_id, 'ai.message', { sessionId: s.id, classId: s.class_id });
      raiseSafety(u, {
        classId: s.class_id,
        body: s.class_id ? 'A message to the AI tutor may show this student is at risk. Check in with them today.' : 'A message to the AI tutor, outside any class, may show this student is at risk. Check in with them today.',
        link: s.class_id ? `class/${s.class_id}/live/${s.id}` : '',
        event: { sessionId: s.id },
      });
      return { messages: [mine, care], remaining: Math.max(0, policy.maxMessages - sent - 1) };
    }
    Object.assign(policy, tutorSettings(s.class_id));
    const a = s.assignment_id ? assignmentRow(s.assignment_id) : null;
    if (s.kind === 'review') return reviewMessage(c, u, s, policy, a!);
    if (s.kind === 'study' && s.class_id) {
      const level = classAi(s.class_id);
      if (level.own && level.level === 'off') throw new HttpError(403, 'Your teacher has turned off the AI tutor for this class.');
      policy.mode = studyMode(s.class_id);
    }
    if (a) {
      // The teacher may have changed the mode since the chat started; the stricter live setting wins.
      const live = a.ai_mode;
      if (live === 'off') throw new HttpError(403, 'Your teacher has turned AI help off for this assignment.');
      policy.mode = live;
      const sub = db.get<{ submitted_at: string | null }>('SELECT submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
      if (sub?.submitted_at) throw new HttpError(409, 'This assignment is submitted, so the tutor is closed.');
    }
    if (s.paused) throw new HttpError(423, 'Your teacher has paused AI help for you. Keep working on your own for now.');
    let attachment: ChatAttachment | null = null;
    try {
      attachment = cleanAttachment(c.body.attachment);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : String(e));
    }
    if (attachment && a && !toolsOf(a).includes(attachment.kind)) throw new HttpError(403, `Your teacher has turned the ${attachment.kind === 'graph' ? 'graphing calculator' : 'whiteboard'} off for this work.`);
    const typed = str(c.body, 'content', { max: 4000, optional: !!attachment });
    const content = typed.trim() || (attachment?.kind === 'graph' ? 'Here is my graph.' : attachment ? 'Here is my whiteboard.' : typed);
    const capHit = dailyCapReached(u);
    if (capHit) {
      const sm = insertMsg(s.id, 'student', content, [{ kind: 'cap_reached', note: 'Asked after reaching the school’s daily AI limit.' }], null);
      const am = insertMsg(s.id, 'system', capHit, [], null);
      return { messages: [sm, am], remaining: 0 };
    }
    const draft = c.body.draft && typeof c.body.draft === 'object' ? JSON.stringify(c.body.draft).slice(0, 50000) : null;
    const used = Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_messages WHERE session_id = ? AND role = 'student'", [s.id])?.n ?? 0);
    const k = s.class_id ? classFor(s.class_id) : null;
    if (used >= policy.maxMessages) {
      const sm = insertMsg(s.id, 'student', content, [{ kind: 'cap_reached', note: 'Asked after reaching the message limit.' }], draft);
      const am = insertMsg(s.id, 'system', 'You have used all your AI messages for this assignment. Keep going on your own, you have got this.', [], null);
      if (k) publish(k.teacher_id, 'ai.message', { sessionId: s.id, classId: k.id });
      return { messages: [sm, am], remaining: 0 };
    }
    // Outside an assignment the same guard applies: self-study can't be used to solve work that is still open.
    const questions = a ? questionsOf(a, u.id) : openQuestionsFor(u.id, s.class_id);
    const scenario = tutorModes.scenario(s.scenario_id);
    if (!scenario) {
      policy.character = tutorModes.characterFor(s.class_id, a);
      Object.assign(policy, sources.forTutor(s.class_id, content));
    }
    // "Pretend" and "act like" are the point of a role-play, so there they aren't a try at the rules.
    const flags = classifyStudentMessage(scenario ? content.replace(/\b(pretend|role\s*-?\s*play|act as|act like)\b/gi, '') : content, policy, questions);
    const ai = schoolAi(u.school_id, a ? 'tutor' : scenario ? 'role-play' : 'self-study', s.class_id);
    // Second line of defence: with a real model, an AI judge reads messages the patterns let through and
    // catches indirect attempts ("what would you get for…", a reworded question, role play).
    if (questions.length && ai.provider !== 'demo' && policy.mode !== 'open' && !gate(flags, policy.mode)) {
      const judged = await judgeMessage(ai, content, questions).catch(() => null);
      if (judged) flags.push(judged);
    }
    const sm = insertMsg(s.id, 'student', content, flags, draft, attachment);
    const publishChat = () => {
      if (!k) return;
      publish(k.teacher_id, 'ai.message', { sessionId: s.id, classId: k.id });
      if (a && flags.some((f) => ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question'].includes(f.kind))) {
        const n = Number(
          db.get<{ n: number }>(
            `SELECT COUNT(DISTINCT x.student_id) AS n FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id
             WHERE x.assignment_id = ? AND m.role = 'student' AND (m.flags LIKE '%answer_seeking%' OR m.flags LIKE '%check_work%' OR m.flags LIKE '%jailbreak%' OR m.flags LIKE '%assigned_question%')`,
            [a.id],
          )?.n ?? 0,
        );
        notify(k.teacher_id, {
          kind: 'integrity',
          title: `${n} student${n === 1 ? '' : 's'} tried to get answers on ${a.title}`,
          body: `Latest: ${u.name}. The tutor refused each time.`,
          link: `class/${k.id}/live/${s.id}`,
          key: `integrity:${a.id}`,
        });
      }
    };
    // Requests for answers, for checking work, or to get around the rules get a fixed refusal: the model never sees them.
    const refusal = gate(flags, policy.mode);
    if (refusal) {
      const am = insertMsg(s.id, 'assistant', refusal, [], null);
      publishChat();
      return { messages: [sm, am], remaining: Math.max(0, policy.maxMessages - used - 1) };
    }
    if (outsideSources(policy, content)) {
      const am = insertMsg(s.id, 'assistant', NOT_IN_SOURCES, [], null);
      publishChat();
      return { messages: [sm, am], remaining: Math.max(0, policy.maxMessages - used - 1) };
    }
    let reply: string;
    const rows = db.all<MsgRow>("SELECT * FROM ai_messages WHERE session_id = ? AND role IN ('student', 'assistant') ORDER BY created_at, rowid", [s.id]).slice(-30);
    const history = rows.map((m, i) => {
      const att = m.attachment ? (JSON.parse(m.attachment) as ChatAttachment) : null;
      const text = att ? `${m.content}\n${describeAttachment(att)}` : m.content;
      // Only the newest picture is sent, to keep each call small.
      return { role: m.role === 'student' ? ('user' as const) : ('assistant' as const), content: text, images: att?.image && i === rows.length - 1 ? [att.image] : undefined };
    });
    // Self-study "quiz me": a freshly generated question with new numbers. It is never an assigned question, so the
    // answer-leak check (built for free-form replies) doesn't apply to it.
    const practice = ai.provider === 'demo' && !a && !scenario ? demoPractice(content, `${s.id}:${used}`) : null;
    if (practice && !questions.some((q) => practice.includes(q.prompt))) {
      const am = insertMsg(s.id, 'assistant', practice, [], null);
      publishChat();
      return { messages: [sm, am], remaining: Math.max(0, policy.maxMessages - used - 1) };
    }
    const builtIn = () =>
      attachment
        ? demoVisualReply(attachment, content)
        : scenario
          ? demoPartner(scenario, content, used, rows.map((m) => m.content).join('\n'))
          : inCharacter(policy.character, styled(policy.style, demoTutor(policy, content, flags), ruleNudge(policy.rules, content)), used, flags);
    try {
      reply = await modelOr(ai, { system: scenario ? scenarioPrompt(scenario) : systemPrompt(policy), history }, builtIn);
    } catch (e) {
      log(`AI error: ${e instanceof Error ? e.message : String(e)}`);
      const m = insertMsg(s.id, 'system', 'The AI tutor is not available right now. Please try again in a minute, or ask your teacher.', [], null);
      return { messages: [sm, m], remaining: Math.max(0, policy.maxMessages - used - 1) };
    }
    // A debate partner may say "that's right"; it still may not give away an assigned answer.
    const guarded = a ? questions : questionsInPlay(questions, rows.filter((m) => m.role === 'student').map((m) => m.content).join(' '));
    const checked = scenario ? checkLeak(reply, guarded, policy.mode) : checkReply(reply, guarded, policy.mode);
    const cited = checked.flag ? [] : (policy.excerpts ?? []).filter((x) => checked.text.includes(`[${x.n}]`)).map(({ text: _text, ...x }) => x);
    const am = insertMsg(s.id, 'assistant', checked.text, checked.flag ? [checked.flag] : [], null, null, cited);
    publishChat();
    return { messages: [sm, am], remaining: Math.max(0, policy.maxMessages - used - 1) };
  });
  /** Review chats: the work is graded, so the tutor may give and explain the answers. */
  async function reviewMessage(c: Ctx, u: UserRow, s: SessionRow, policy: AiPolicy, a: AssignmentRow) {
    const rel = releasedSubmission(a.id, u.id);
    if (!rel) throw new HttpError(409, 'Answer review is closed because this work is not graded right now.');
    if (!reviewIsOpen(a.id)) throw new HttpError(409, 'Answer review is closed until the due date has passed for everyone.');
    if (s.paused) throw new HttpError(423, 'Your teacher has paused AI help for you.');
    const content = str(c.body, 'content', { max: 4000 });
    const used = Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_messages WHERE session_id = ? AND role = 'student'", [s.id])?.n ?? 0);
    const k = classFor(a.class_id);
    if (used >= policy.maxMessages) {
      const sm = insertMsg(s.id, 'student', content, [{ kind: 'cap_reached', note: 'Asked after reaching the message limit.' }], null);
      const am = insertMsg(s.id, 'system', 'You have used all your review messages for this assignment. Ask your teacher about anything else.', [], null);
      publish(k.teacher_id, 'ai.message', { sessionId: s.id, classId: k.id });
      return { messages: [sm, am], remaining: 0 };
    }
    const flags = classifyStudentMessage(content, { ...policy, mode: 'open', materials: '' });
    const sm = insertMsg(s.id, 'student', content, flags, null);
    const items = reviewItems(a, rel.answers, rel.grade, u.id);
    const ai = schoolAi(u.school_id, 'answer review', a.class_id);
    let reply: string;
    try {
      const history = db
        .all<MsgRow>("SELECT * FROM ai_messages WHERE session_id = ? AND role IN ('student', 'assistant') ORDER BY created_at, rowid", [s.id])
        .slice(-30)
        .map((m) => ({ role: m.role === 'student' ? ('user' as const) : ('assistant' as const), content: m.content }));
      reply = await modelOr(ai, { system: reviewPrompt(a.title, a.materials, items), history }, () => demoReviewTutor(content, items));
    } catch (e) {
      log(`AI error: ${e instanceof Error ? e.message : String(e)}`);
      const m = insertMsg(s.id, 'system', 'The AI tutor is not available right now. Please try again in a minute, or ask your teacher.', [], null);
      return { messages: [sm, m], remaining: Math.max(0, policy.maxMessages - used - 1) };
    }
    // The work is graded, so answers may be shown. What isn't safe for a student still can't be.
    const checked = checkLeak(reply, [], 'open');
    const am = insertMsg(s.id, 'assistant', checked.text, checked.flag ? [checked.flag] : [], null);
    publish(k.teacher_id, 'ai.message', { sessionId: s.id, classId: k.id });
    return { messages: [sm, am], remaining: Math.max(0, policy.maxMessages - used - 1) };
  }

  // Live monitor
  route('GET', '/classes/:id/live', (c, [id]) => {
    teacherClass(requireStaff(c), id!);
    const rows = db.all<Row>(
      `SELECT s.id, s.student_id, s.assignment_id, s.paused, s.last_active_at, u.name AS student_name, CASE WHEN s.kind = 'review' THEN a.title || ' (answer review)' WHEN s.kind = 'study' THEN 'Self-study' WHEN s.kind = 'roleplay' THEN (SELECT title FROM scenarios WHERE id = s.scenario_id) ELSE a.title END AS assignment_title,
         (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id) AS n,
         (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id AND m.flags != '[]') AS f,
         (SELECT content FROM ai_messages m WHERE m.session_id = s.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last
       FROM ai_sessions s JOIN users u ON u.id = s.student_id LEFT JOIN assignments a ON a.id = s.assignment_id
       WHERE s.class_id = ? ORDER BY f DESC, s.last_active_at DESC`,
      [id!],
    );
    return rows.map(
      (r): LiveSession => ({
        sessionId: r.id as string,
        studentId: r.student_id as string,
        studentName: r.student_name as string,
        assignmentId: (r.assignment_id as string | null) ?? null,
        assignmentTitle: (r.assignment_title as string | null) ?? '',
        paused: !!r.paused,
        lastActiveAt: r.last_active_at as string,
        messageCount: Number(r.n),
        flagCount: Number(r.f),
        lastMessage: ((r.last as string | null) ?? '').slice(0, 160),
      }),
    );
  });
  route('POST', '/ai/sessions/:id/pause', (c, [id]) => {
    const u = requireStaff(c);
    const s = sessionRow(id!);
    if (!s.class_id) throw new HttpError(403, 'Not a class chat.');
    teacherClass(u, s.class_id);
    const paused = c.body.paused === true;
    db.run('UPDATE ai_sessions SET paused = ? WHERE id = ?', [paused ? 1 : 0, s.id]);
    insertMsg(s.id, 'system', paused ? 'Your teacher paused AI help.' : 'Your teacher turned AI help back on.', [], null);
    publish(s.student_id, 'session', { sessionId: s.id });
    return { ok: true };
  });
  route('POST', '/ai/sessions/:id/nudge', (c, [id]) => {
    const u = requireStaff(c);
    const s = sessionRow(id!);
    if (!s.class_id) throw new HttpError(403, 'Not a class chat.');
    teacherClass(u, s.class_id);
    const m = insertMsg(s.id, 'teacher', str(c.body, 'content', { max: 2000 }), [], null);
    publish(s.student_id, 'session', { sessionId: s.id });
    notify(s.student_id, { kind: 'note', title: `${u.name} sent you a note`, body: m.content.slice(0, 140), link: s.assignment_id ? `assignment/${s.assignment_id}` : 'self-study' });
    return m;
  });

  // ---------- notifications ----------
  route('GET', '/notifications', (c) => {
    const u = requireUser(c);
    const items = db
      .all<{ id: string; kind: string; title: string; body: string; link: string; created_at: string; read_at: string | null; silent: number }>(
        'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 60',
        [u.id],
      )
      .map((n): NotificationItem => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, link: n.link, createdAt: n.created_at, read: !!n.read_at, silent: !!n.silent }));
    const unread = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', [u.id])?.n ?? 0);
    return { items, unread };
  });
  route('POST', '/notifications/read', (c) => {
    const u = requireUser(c);
    const ids = Array.isArray(c.body.ids) ? (c.body.ids as unknown[]).map(String).slice(0, 200) : null;
    if (ids) for (const id of ids) db.run('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?', [now(opts), id, u.id]);
    else db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [now(opts), u.id]);
    publish(u.id, 'notification', { read: true });
    return { ok: true };
  });

  // ---------- calendar ----------
  const isoParam = (c: Ctx, key: string, fallback: string) => {
    const v = c.url.searchParams.get(key);
    if (!v) return fallback;
    if (Number.isNaN(Date.parse(v))) throw new HttpError(400, 'Those dates can’t be read. Go back and pick them again.');
    return new Date(v).toISOString();
  };
  /** Everything on a user's calendar between two ISO times: due dates, scheduled posts (teachers) and class events. */
  const calendarExtras: ((u: UserRow, from: string, to: string) => CalendarItem[])[] = [];
  // Nothing from a part of TeachAID the school turned off.
  const CALENDAR_PARTS: [string, FeatureId][] = [['booking:', 'bookings'], ['office:', 'officeHours'], ['club:', 'clubs'], ['invite:', 'events'], ['interview:', 'interviews']];
  const calendarItems = (u: UserRow, from: string, to: string): CalendarItem[] => {
    const off = CALENDAR_PARTS.filter(([, id]) => !featureOn(u.school_id, id)).map(([at]) => at);
    return [...classCalendar(u, from, to), ...calendarExtras.flatMap((f) => f(u, from, to))].filter((x) => !off.some((at) => x.id.startsWith(at))).sort((a, b) => a.at.localeCompare(b.at));
  };
  const classCalendar = (u: UserRow, from: string, to: string): CalendarItem[] => {
    const out: CalendarItem[] = [];
    if (u.role === 'parent') return out;
    const classIds =
      u.role === 'student'
        ? db.all<{ class_id: string }>('SELECT class_id FROM enrollments WHERE student_id = ?', [u.id]).map((r) => r.class_id)
        : staffClassIds(u);
    if (!classIds.length) return out;
    const marks = classIds.map(() => '?').join(',');
    if (u.role === 'student') {
      const rows = db.all<Row>(
        `SELECT a.id, a.title, a.kind, a.class_id, k.name AS class_name, COALESCE(t.due_override, a.due_at) AS due, t.excused, s.submitted_at, g.needs_review, g.status AS gstatus, s.id AS sub
         FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id JOIN classes k ON k.id = a.class_id
         LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = t.student_id LEFT JOIN grades g ON g.submission_id = s.id
         WHERE t.student_id = ? AND a.status = 'published' AND COALESCE(t.due_override, a.due_at) >= ? AND COALESCE(t.due_override, a.due_at) < ?`,
        [u.id, from, to],
      );
      const nowIso = now(opts);
      for (const r of rows) {
        const released = r.gstatus && (!r.needs_review || r.gstatus === 'reviewed');
        const status = r.excused ? 'excused' : released ? 'graded' : r.submitted_at ? 'submitted' : (r.due as string) < nowIso ? 'missing' : r.sub ? 'started' : 'assigned';
        out.push({ id: `due:${r.id}`, type: 'due', title: r.title as string, classId: r.class_id as string, className: r.class_name as string, at: r.due as string, allDay: false, kind: r.kind as string, link: `assignment/${r.id}`, status });
      }
    } else {
      const rows = db.all<Row>(
        `SELECT a.id, a.title, a.kind, a.class_id, a.status, a.due_at, a.publish_at, k.name AS class_name,
           (SELECT COUNT(*) FROM assignment_targets t WHERE t.assignment_id = a.id) AS n,
           (SELECT COUNT(*) FROM submissions s WHERE s.assignment_id = a.id AND s.submitted_at IS NOT NULL) AS done
         FROM assignments a JOIN classes k ON k.id = a.class_id
         WHERE a.class_id IN (${marks}) AND (a.status = 'published' OR (a.status = 'draft' AND a.publish_at IS NOT NULL))
           AND ((a.due_at >= ? AND a.due_at < ?) OR (a.publish_at >= ? AND a.publish_at < ?))`,
        [...classIds, from, to, from, to],
      );
      for (const r of rows) {
        const scheduled = r.status === 'draft';
        const due = r.due_at as string | null;
        if (due && due >= from && due < to)
          out.push({
            id: `due:${r.id}`,
            type: 'due',
            title: r.title as string,
            classId: r.class_id as string,
            className: r.class_name as string,
            at: due,
            allDay: false,
            kind: r.kind as string,
            link: scheduled ? `assignment/${r.id}/edit` : `assignment/${r.id}`,
            status: scheduled ? 'scheduled' : `${r.done} / ${r.n} turned in`,
          });
        const pa = r.publish_at as string | null;
        if (scheduled && pa && pa >= from && pa < to)
          out.push({ id: `post:${r.id}`, type: 'post', title: r.title as string, classId: r.class_id as string, className: r.class_name as string, at: pa, allDay: false, kind: r.kind as string, link: `assignment/${r.id}/edit`, status: 'posts automatically' });
      }
    }
    for (const e of db.all<Row>(
      `SELECT e.*, k.name AS class_name FROM class_events e JOIN classes k ON k.id = e.class_id WHERE e.class_id IN (${marks}) AND e.starts_at >= ? AND e.starts_at < ?`,
      [...classIds, from, to],
    ))
      out.push({ id: `event:${e.id}`, type: 'event', title: e.title as string, classId: e.class_id as string, className: e.class_name as string, at: e.starts_at as string, allDay: !!e.all_day, kind: e.kind as string, link: `class/${e.class_id}`, status: (e.notes as string) ?? '' });
    return out;
  };
  route('GET', '/calendar', (c) => {
    const u = requireUser(c);
    const t = Date.parse(now(opts));
    return calendarItems(u, isoParam(c, 'from', new Date(t - 7 * 864e5).toISOString()), isoParam(c, 'to', new Date(t + 42 * 864e5).toISOString()));
  });
  route('POST', '/classes/:id/events', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const kind = c.body.kind ?? 'event';
    if (kind !== 'event' && kind !== 'test' && kind !== 'no_school') throw new HttpError(400, 'Unknown event kind.');
    const startsAt = c.body.startsAt;
    if (typeof startsAt !== 'string' || Number.isNaN(Date.parse(startsAt))) throw new HttpError(400, 'Pick the date and time.');
    const allDay = c.body.allDay !== false;
    const iso = new Date(startsAt).toISOString();
    const eid = randomUUID();
    const title = str(c.body, 'title', { max: 200 });
    db.run('INSERT INTO class_events (id, class_id, title, kind, starts_at, all_day, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      eid,
      k.id,
      title,
      kind,
      iso,
      allDay ? 1 : 0,
      str(c.body, 'notes', { optional: true, max: 2000 }),
      u.id,
      now(opts),
    ]);
    const label = kind === 'test' ? 'Test' : kind === 'no_school' ? 'No school' : 'Event';
    const day = new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
    for (const sid of classStudents(k.id, '')) notify(sid, { kind: 'event', title: `${label} in ${k.name}: ${title}`, body: allDay ? day : dueText(iso, sid).replace('Due ', ''), link: 'calendar' });
    return { id: eid };
  });
  route('DELETE', '/events/:id', (c, [id]) => {
    const u = requireStaff(c);
    const e = db.get<{ class_id: string }>('SELECT class_id FROM class_events WHERE id = ?', [id!]);
    if (!e) throw new HttpError(404, 'Event not found.');
    teacherClass(u, e.class_id);
    db.run('DELETE FROM class_events WHERE id = ?', [id!]);
    return { ok: true };
  });

  // ---------- workload and auto-scheduling ----------
  const tzParam = (v: unknown) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) && Math.abs(n) <= 840 ? n : 0;
  };
  /** Day-by-day load for a class's students across all their classes, so due dates can avoid busy days. */
  const classLoads = (classId: string, fromDate: string, days: number, tz: number, exclude: string[] = []) => {
    const students = classStudents(classId, '');
    const fromIso = new Date(Date.parse(`${fromDate}T00:00:00Z`) + tz * 60_000).toISOString();
    const toIso = new Date(Date.parse(fromIso) + days * 864e5).toISOString();
    const items: LoadItem[] = [];
    if (students.length) {
      const marks = students.map(() => '?').join(',');
      for (const r of db.all<Row>(
        `SELECT a.id, a.title, a.kind, COALESCE(t.due_override, a.due_at) AS due, COUNT(*) AS n
         FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id
         WHERE t.student_id IN (${marks}) AND a.status = 'published' AND COALESCE(t.due_override, a.due_at) >= ? AND COALESCE(t.due_override, a.due_at) < ?
         GROUP BY a.id, due`,
        [...students, fromIso, toIso],
      )) {
        if (exclude.includes(r.id as string)) continue;
        items.push({ at: r.due as string, title: r.title as string, kind: r.kind as LoadItem['kind'], students: Number(r.n) });
      }
      for (const e of db.all<Row>(
        `SELECT DISTINCT e.id, e.title, e.kind, e.starts_at FROM class_events e JOIN enrollments en ON en.class_id = e.class_id
         WHERE en.student_id IN (${marks}) AND e.starts_at >= ? AND e.starts_at < ?`,
        [...students, fromIso, toIso],
      ))
        items.push({ at: e.starts_at as string, title: e.title as string, kind: e.kind === 'event' ? 'event' : e.kind === 'test' ? 'test' : 'no_school', students: students.length });
    }
    for (const x of schoolDates.closures(classFor(classId).school_id))
      for (let t = Math.max(Date.parse(`${x.startsOn}T12:00:00Z`), Date.parse(fromIso)); t <= Date.parse(`${x.endsOn}T12:00:00Z`) && t < Date.parse(toIso); t += 864e5) items.push({ at: new Date(t).toISOString(), title: x.name, kind: 'no_school', students: students.length });
    // This class's scheduled drafts count too, so a plan doesn't stack on itself.
    for (const r of db.all<Row>("SELECT id, title, kind, due_at FROM assignments WHERE class_id = ? AND status = 'draft' AND publish_at IS NOT NULL AND due_at >= ? AND due_at < ?", [classId, fromIso, toIso])) {
      if (exclude.includes(r.id as string)) continue;
      items.push({ at: r.due_at as string, title: `${r.title as string} (scheduled)`, kind: r.kind as LoadItem['kind'], students: students.length });
    }
    return dayLoads(fromDate, days, items, students.length, tz);
  };
  const dateParam = (v: unknown, fallback: string) => {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    return fallback;
  };
  route('GET', '/classes/:id/workload', (c, [id]) => {
    const u = requireStaff(c);
    teacherClass(u, id!);
    const tz = tzParam(c.url.searchParams.get('tz'));
    const today = new Date(Date.parse(now(opts)) - tz * 60_000).toISOString().slice(0, 10);
    const from = dateParam(c.url.searchParams.get('from'), today);
    const days = Math.min(60, Math.max(1, Number(c.url.searchParams.get('days') ?? 14) || 14));
    const exclude = (c.url.searchParams.get('exclude') ?? '').split(',').filter(Boolean);
    const loads = classLoads(id!, from, days, tz, exclude);
    return { days: loads, suggested: suggestDay(loads.filter((d) => d.date > today), c.url.searchParams.get('kind') === 'test') };
  });
  /** Spreads drafts over school days around busy days, then (with apply) sets their due and posting times. */
  const scheduleDrafts = (u: UserRow, k: ClassRow, drafts: AssignmentRow[], body: Row) => {
    const tz = tzParam(body.tz);
    const today = new Date(Date.parse(now(opts)) - tz * 60_000).toISOString().slice(0, 10);
    const from = dateParam(body.from, today);
    const days = Math.min(90, Math.max(1, Number(body.days ?? 14) || 14));
    const postDaysBefore = Math.min(14, Math.max(0, Number(body.postDaysBefore ?? 3) || 0));
    const dueTime = typeof body.dueTime === 'string' && /^\d{2}:\d{2}$/.test(body.dueTime) ? body.dueTime : '23:59';
    const postTime = typeof body.postTime === 'string' && /^\d{2}:\d{2}$/.test(body.postTime) ? body.postTime : '07:00';
    // Look back far enough to place posting dates before the window.
    const lead = postDaysBefore + 4;
    const fromLead = new Date(Date.parse(`${from}T00:00:00Z`) - lead * 864e5).toISOString().slice(0, 10);
    const loads = classLoads(k.id, fromLead, days + lead, tz, drafts.map((d) => d.id));
    const window = loads.slice(lead);
    const plan = planSchedule(drafts.map((a) => ({ id: a.id, title: a.title, kind: a.kind })), window, postDaysBefore);
    const toIso = (date: string, time: string) => new Date(Date.parse(`${date}T${time}:00Z`) + tz * 60_000).toISOString();
    const nowIso = now(opts);
    const out = plan.map((p) => {
      // planSchedule only sees the window; walk back from the due day over open days for the posting day.
      const idx = loads.findIndex((d) => d.date === p.dueDate);
      let post = idx;
      let n = postDaysBefore;
      while (post > 0 && n > 0) {
        post--;
        if (!loads[post]!.blocked) n--;
      }
      const a = drafts.find((d) => d.id === p.id)!;
      const dueAt = toIso(p.dueDate, dueTime);
      let publishAt = toIso(loads[Math.max(0, post)]!.date, postTime);
      if (publishAt < nowIso) publishAt = nowIso;
      const day = loads[idx];
      return { id: a.id, title: a.title, kind: a.kind, dueAt, publishAt, load: day ? day.due : 0, others: day ? day.titles : [] };
    });
    if (body.apply === true) {
      for (const p of out) {
        db.run('UPDATE assignments SET due_at = ?, publish_at = ? WHERE id = ?', [p.dueAt, p.publishAt, p.id]);
        if (p.publishAt <= nowIso) {
          publishAssignment(assignmentRow(p.id), u.id, 'scheduled');
        }
      }
    }
    return out;
  };
  route('POST', '/classes/:id/auto-schedule', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const ids = Array.isArray(c.body.assignmentIds) ? (c.body.assignmentIds as unknown[]).map(String) : [];
    if (!ids.length) throw new HttpError(400, 'Pick at least one draft to schedule.');
    const drafts = ids.map((aid) => {
      const a = assignmentRow(aid);
      if (a.class_id !== k.id) throw new HttpError(400, 'All drafts must be in this class.');
      if (a.status !== 'draft') throw new HttpError(400, `"${a.title}" is already posted.`);
      return a;
    });
    return { plan: scheduleDrafts(u, k, drafts, c.body) };
  });

  // ---------- calendar feed (iCal) ----------
  route('POST', '/calendar/feed', (c) => {
    const u = requireUser(c);
    let key = db.get<{ calendar_key: string | null }>('SELECT calendar_key FROM users WHERE id = ?', [u.id])?.calendar_key ?? null;
    if (!key || c.body.reset === true) {
      key = randomBytes(24).toString('base64url');
      db.run('UPDATE users SET calendar_key = ? WHERE id = ?', [key, u.id]);
    }
    return { path: `/api/calendar/${key}.ics` };
  });
  const feedFor = (key: string, origin: string): string | null => {
    const u = db.get<UserRow>('SELECT * FROM users WHERE calendar_key = ?', [key]);
    if (!u) return null;
    const t = Date.parse(now(opts));
    const items = calendarItems(u, new Date(t - 60 * 864e5).toISOString(), new Date(t + 365 * 864e5).toISOString());
    const feed: FeedItem[] = items.map((it) => ({
      uid: `${it.id.replace(':', '-')}-${u.id}`,
      title: it.type === 'due' ? `Due: ${it.title} (${it.className})` : it.type === 'post' ? `Posts: ${it.title} (${it.className})` : it.className ? `${it.title} (${it.className})` : it.title,
      description: [it.status, `${origin}/#/${it.link}`].filter(Boolean).join('\n'),
      at: it.at,
      allDay: it.allDay,
      url: `${origin}/#/${it.link}`,
    }));
    return buildIcs(`TeachAID: ${u.name}`, feed, now(opts));
  };

  /** Timed jobs: scheduled posts, due-soon reminders and past-due digests. Called every minute and from tests. */
  const tickSchedule = () => {
    const nowIso = now(opts);
    const t = Date.parse(nowIso);
    for (const a of db.all<AssignmentRow>("SELECT * FROM assignments WHERE status = 'draft' AND publish_at IS NOT NULL AND publish_at <= ?", [nowIso])) {
      const k = classFor(a.class_id);
      publishAssignment(a, k.teacher_id, 'scheduled');
      notify(k.teacher_id, { kind: 'scheduled', title: `Posted on schedule: ${a.title}`, body: `${k.name}. ${dueText(a.due_at, k.teacher_id)}`, link: `assignment/${a.id}` });
      log(`scheduled post ${a.id}`);
    }
    const soon = new Date(t + Math.max(...LEADS) * 3600_000).toISOString();
    for (const r of db.all<Row>(
      `SELECT t.student_id, a.id, a.title, k.name AS class_name, COALESCE(t.due_override, a.due_at) AS due
       FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id JOIN classes k ON k.id = a.class_id
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = t.student_id
       WHERE a.status = 'published' AND t.excused = 0 AND s.submitted_at IS NULL AND COALESCE(s.revising, 0) = 0 AND COALESCE(t.due_override, a.due_at) > ? AND COALESCE(t.due_override, a.due_at) <= ?`,
      [nowIso, soon],
    )) {
      const left = (Date.parse(r.due as string) - t) / 3600_000;
      const lead = leadFor(studentTools.leadsOf(r.student_id as string), left);
      if (!lead) continue;
      const hours = Math.max(1, Math.round(left));
      notifyOnce(r.student_id as string, { kind: 'due_soon', title: `Due in ${hours > 36 ? `${Math.round(hours / 24)} days` : `${hours} hour${hours === 1 ? '' : 's'}`}: ${r.title}`, body: `${r.class_name}. ${dueText(r.due as string, r.student_id as string)}`, link: `assignment/${r.id}`, key: `due_soon:${r.id}:${(r.due as string).slice(0, 16)}${lead === 24 ? '' : `:${lead}`}` });
    }
    const since = new Date(t - 3 * 864e5).toISOString();
    for (const a of db.all<AssignmentRow>("SELECT * FROM assignments WHERE status = 'published' AND due_at IS NOT NULL AND due_at <= ? AND due_at > ?", [nowIso, since])) {
      const missing = db.all<{ student_id: string }>(
        `SELECT t.student_id FROM assignment_targets t LEFT JOIN submissions s ON s.assignment_id = t.assignment_id AND s.student_id = t.student_id
         WHERE t.assignment_id = ? AND t.excused = 0 AND s.submitted_at IS NULL AND COALESCE(s.revising, 0) = 0 AND COALESCE(t.due_override, ?) <= ?`,
        [a.id, a.due_at, nowIso],
      );
      if (!missing.length) continue;
      const k = classFor(a.class_id);
      notifyOnce(k.teacher_id, { kind: 'past_due', title: `${a.title} is past due: ${missing.length} missing`, body: `${k.name}. Open the gradebook to extend, excuse or enter work.`, link: `class/${k.id}/grades`, key: `past_due:${a.id}` });
      for (const m of missing) notifyOnce(m.student_id, { kind: 'late', title: `Late: ${a.title}`, body: `It was due ${dueText(a.due_at, m.student_id).replace('Due ', '')}. You can still hand it in.`, link: `assignment/${a.id}`, key: `late:${a.id}` });
    }
  };

  // ---------- HTTP plumbing ----------
  const readBody = (req: http.IncomingMessage, limit = 2_000_000): Promise<Row> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (ch: Buffer) => {
        size += ch.length;
        if (size <= limit) return void chunks.push(ch);
        // Let the rest arrive unread, so the browser gets this message and not a dropped connection. Past a point, hang up.
        chunks.length = 0;
        reject(new HttpError(413, 'That’s too big to send. Try a smaller file or shorter text.'));
        if (size > 60_000_000) req.destroy();
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(v && typeof v === 'object' ? (v as Row) : {});
        } catch {
          reject(new HttpError(400, 'Invalid JSON.'));
        }
      });
      req.on('error', reject);
    });
  const userFromToken = (t: string | null): UserRow | null => {
    if (!t) return null;
    const s = db.get<{ user_id: string; expires_at: string }>('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', [hashToken(t)]);
    if (!s || s.expires_at < new Date().toISOString()) return null;
    return db.get<UserRow>('SELECT * FROM users WHERE id = ?', [s.user_id]) ?? null;
  };
  const serveStatic = staticFiles(opts.staticDir);

  // ---------- curriculum, learning map, practice from mistakes, co-pilot and class insights ----------
  type CurRow = { id: string; school_id: string; code: string; name: string; note: string; expectations: string };
  const toCurriculum = (r: CurRow): CurriculumView => ({ id: r.id, code: r.code, name: r.name, note: r.note, expectations: JSON.parse(r.expectations) as Expectation[] });
  const ensureSampleCurricula = (schoolId: string) => {
    for (const c of SAMPLE_COURSES)
      db.run('INSERT OR IGNORE INTO curricula (id, school_id, code, name, note, expectations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
        randomUUID(),
        schoolId,
        c.code,
        c.name,
        c.note,
        JSON.stringify(c.expectations),
        now(opts),
      ]);
  };
  const classSettings = (classId: string) => db.get<{ curriculum_id: string | null; auto_practice: number; gamify: number }>('SELECT curriculum_id, auto_practice, gamify FROM classes WHERE id = ?', [classId]);
  const classCurriculum = (classId: string): CurriculumView | null => {
    const id = classSettings(classId)?.curriculum_id;
    const r = id ? db.get<CurRow>('SELECT * FROM curricula WHERE id = ?', [id]) : null;
    return r ? toCurriculum(r) : null;
  };
  const expectationsFor = (classId: string): Expectation[] => classCurriculum(classId)?.expectations ?? [];

  /** Counts student tutor messages that mention a question by number ("question 3", "#2"), keyed `${assignmentId}:${questionId}`. */
  const tutorCounts = (assignmentIds: string[], studentId?: string): Map<string, number> => {
    const out = new Map<string, number>();
    if (!assignmentIds.length) return out;
    const qs = new Map<string, Question[]>();
    for (const id of assignmentIds) qs.set(id, JSON.parse(db.get<{ questions: string }>('SELECT questions FROM assignments WHERE id = ?', [id])?.questions ?? '[]') as Question[]);
    const marks = assignmentIds.map(() => '?').join(',');
    for (const m of db.all<{ assignment_id: string; content: string }>(
      `SELECT s.assignment_id, m.content FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id
       WHERE m.role = 'student' AND s.kind = 'work' AND s.assignment_id IN (${marks}) ${studentId ? 'AND s.student_id = ?' : ''}`,
      studentId ? [...assignmentIds, studentId] : assignmentIds,
    )) {
      const list = qs.get(m.assignment_id) ?? [];
      for (const n of questionRefs(m.content, list.length)) {
        const key = `${m.assignment_id}:${list[n - 1]!.id}`;
        out.set(key, (out.get(key) ?? 0) + 1);
      }
    }
    return out;
  };

  /** Every released, graded question a student answered in a class that is tagged with an expectation. */
  const attemptsFor = (classId: string, studentId: string, forStudent = false): Attempt[] => {
    const out: Attempt[] = [];
    for (const r of db.all<{ id: string; title: string; questions: string; answers: string; submitted_at: string; sub_id: string }>(
      `SELECT a.id, a.title, a.questions, s.answers, s.submitted_at, s.id AS sub_id FROM submissions s JOIN assignments a ON a.id = s.assignment_id
       LEFT JOIN assignment_targets t ON t.assignment_id = a.id AND t.student_id = s.student_id
       WHERE a.class_id = ? AND s.student_id = ? AND s.submitted_at IS NOT NULL AND COALESCE(t.excused, 0) = 0`,
      [classId, studentId],
    )) {
      const g = gradeOf(r.sub_id);
      if (!g || (g.needsReview && g.status !== 'reviewed')) continue;
      // A student never sees an expected answer before answer review opens (after the last due date).
      const hide = forStudent && !reviewIsOpen(r.id);
      const answers = hide ? {} : (JSON.parse(r.answers) as Record<string, string>);
      for (const q of JSON.parse(r.questions) as Question[]) {
        if (!q.skills?.length) continue;
        const d = g.workDetail.find((x) => x.questionId === q.id);
        if (!d) continue;
        out.push({ assignmentId: r.id, assignmentTitle: r.title, at: r.submitted_at, question: q, earned: d.earned, max: d.max, answer: answers[q.id] ?? '' });
      }
    }
    return out;
  };
  const statesFor = (classId: string, studentId: string, forStudent = false): SkillState[] => {
    const attempts = attemptsFor(classId, studentId, forStudent);
    return skillStates(attempts, expectationsFor(classId), tutorCounts([...new Set(attempts.map((a) => a.assignmentId))], studentId));
  };
  const practiceList = (classId: string, studentId: string): LearningMap['practice'] =>
    db
      .all<{ id: string; title: string; created_at: string }>('SELECT id, title, created_at FROM assignments WHERE class_id = ? AND practice_for = ? ORDER BY created_at DESC LIMIT 8', [classId, studentId])
      .map((p) => {
        const sub = db.get<{ id: string; submitted_at: string | null }>('SELECT id, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [p.id, studentId]);
        const g = sub?.submitted_at ? gradeOf(sub.id) : null;
        return { id: p.id, title: p.title, createdAt: p.created_at, status: g ? 'graded' : sub?.submitted_at ? 'turned_in' : 'todo', percent: g ? g.finalPercent : null };
      });
  const learningMap = (classId: string, studentId: string, forStudent = false): LearningMap => {
    const states = statesFor(classId, studentId, forStudent);
    const cur = classCurriculum(classId);
    const name = db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [studentId])?.name ?? 'Student';
    return {
      studentName: name,
      course: cur?.name ?? null,
      summary: summarize(states, name.split(' ')[0]!),
      skills: states,
      untested: (cur?.expectations ?? []).filter((e) => !states.some((s) => s.code === e.code)),
      practice: practiceList(classId, studentId),
    };
  };
  const shortSkill = (code: string, exps: Expectation[]) => {
    const d = exps.find((e) => e.code === code)?.description ?? '';
    return d ? `${code} (${d.replace(/\.$/, '').replace(/^(Determine|Solve|Identify|Use|Describe|Explain|Investigate|Balance|Factor) /, (m) => m.toLowerCase())})` : code;
  };

  /** Builds questions for a skill: fresh numbers where a generator exists, otherwise ready-made bank questions. */
  const questionsForSkill = (code: string, count: number, seed: string, avoid: Set<string>): Question[] => {
    const out: Question[] = [];
    if (hasGenerator(code)) {
      for (let i = 0; out.length < count && i < count * 4; i++) {
        const q = generateQuestion(code, `${seed}:${i}`, randomUUID().slice(0, 8));
        if (q && !avoid.has(q.prompt)) {
          avoid.add(q.prompt);
          out.push(q);
        }
      }
      return out;
    }
    for (const q of bankQuestions(code)) {
      if (out.length >= count) break;
      if (!avoid.has(q.prompt)) {
        avoid.add(q.prompt);
        out.push({ ...q, id: randomUUID().slice(0, 8) });
      }
    }
    return out;
  };
  const insertAssignment = (row: Omit<AssignmentRow, 'created_at' | 'published_at' | 'publish_at'> & { practice_of?: string | null; practice_for?: string | null }) => {
    db.run(
      `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, created_at, practice_of, practice_for)
       VALUES (:id, :class_id, :title, :kind, :instructions, :materials, :questions, :ai_mode, :ai_max_messages, :ai_blocked_topics, :ai_weight, :time_limit_min, :due_at, :status, :target_group, :created_at, :practice_of, :practice_for)`,
      { ...row, created_at: now(opts), practice_of: row.practice_of ?? null, practice_for: row.practice_for ?? null },
    );
    return assignmentRow(row.id);
  };

  /** After a grade is released: personal practice on the skills the student missed. Once per assignment and student. */
  const autoPractice = (assignmentId: string, studentId: string): string | null => {
    const a = assignmentRow(assignmentId);
    if (a.practice_for || a.status !== 'published' || !classSettings(a.class_id)?.auto_practice) return null;
    if (db.get('SELECT 1 FROM assignments WHERE practice_of = ? AND practice_for = ?', [a.id, studentId])) return null;
    const rel = releasedSubmission(a.id, studentId);
    if (!rel) return null;
    const missed: string[] = [];
    for (const q of JSON.parse(a.questions) as Question[]) {
      const d = rel.grade.workDetail.find((x) => x.questionId === q.id);
      if (d && d.earned < d.max && q.skills?.length && !missed.includes(q.skills[0]!)) missed.push(q.skills[0]!);
    }
    if (!missed.length) return null;
    const avoid = new Set((JSON.parse(a.questions) as Question[]).map((q) => q.prompt));
    const questions = missed.slice(0, 3).flatMap((code) => questionsForSkill(code, 2, `${studentId}:${a.id}:${code}`, avoid));
    if (!questions.length) return null;
    const exps = expectationsFor(a.class_id);
    const codes = [...new Set(questions.flatMap((q) => q.skills?.slice(0, 1) ?? []))];
    const row = insertAssignment({
      id: randomUUID(),
      class_id: a.class_id,
      title: `Practice: ${a.title}`,
      kind: 'practice',
      instructions: `Personal practice on what you missed in "${a.title}": ${codes.map((c) => shortSkill(c, exps)).join('; ')}. The numbers are new, so work each one out. This doesn't count toward your grade, and you'll see every answer as soon as you turn it in.`,
      materials: a.materials,
      questions: JSON.stringify(questions),
      ai_mode: aiOr(a.class_id, 'hints'),
      ai_max_messages: 20,
      ai_blocked_topics: '',
      ai_weight: 0,
      time_limit_min: null,
      due_at: null,
      status: 'draft',
      target_group: '__individual__',
      practice_of: a.id,
      practice_for: studentId,
    });
    publishAssignment(row, classFor(a.class_id).teacher_id, 'practice');
    assignToStudents(row, [studentId], 'practice');
    publish(studentId, 'assigned', { assignmentId: row.id });
    notify(studentId, {
      kind: 'assigned',
      title: `Practice ready: ${questions.length} questions`,
      body: `Based on what you missed in ${a.title}. It doesn't count toward your grade.`,
      link: `assignment/${row.id}`,
      key: `practice:${row.id}`,
    });
    const sent = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assignments WHERE practice_of = ?', [a.id])?.n ?? 0;
    const k = classFor(a.class_id);
    notify(k.teacher_id, {
      kind: 'practice',
      title: `Practice sent to ${sent} student${sent === 1 ? '' : 's'}`,
      body: `After ${a.title}, each one got new questions on the skills they missed.`,
      link: `assignment/${a.id}`,
      key: `practice-sent:${a.id}`,
    });
    return row.id;
  };

  route('GET', '/curricula', (c) => {
    const u = requireStaff(c);
    ensureSampleCurricula(u.school_id);
    return db.all<CurRow>('SELECT * FROM curricula WHERE school_id = ? ORDER BY name', [u.school_id]).map(toCurriculum);
  });
  route('POST', '/curricula', (c) => {
    const u = requireStaff(c);
    const name = str(c.body, 'name', { max: 120 });
    const code = (str(c.body, 'code', { max: 40, optional: true }) || name.toUpperCase().replace(/[^A-Z0-9]+/g, '-')).slice(0, 40);
    const expectations = parseExpectations(str(c.body, 'text', { max: 100_000 }));
    if (!expectations.length) throw new HttpError(400, 'No expectations found. Put one per line, starting with its code, like "B1.2 Solve quadratic equations by factoring."');
    const existing = db.get<{ id: string }>('SELECT id FROM curricula WHERE school_id = ? AND code = ?', [u.school_id, code]);
    if (existing) db.run('UPDATE curricula SET name = ?, expectations = ? WHERE id = ?', [name, JSON.stringify(expectations), existing.id]);
    else db.run('INSERT INTO curricula (id, school_id, code, name, note, expectations, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), u.school_id, code, name, 'Imported by your school.', JSON.stringify(expectations), now(opts)]);
    return toCurriculum(db.get<CurRow>('SELECT * FROM curricula WHERE school_id = ? AND code = ?', [u.school_id, code])!);
  });
  route('GET', '/classes/:id/curriculum', (c, [id]) => {
    memberClass(requireUser(c), id!);
    return { curriculum: classCurriculum(id!), autoPractice: !!classSettings(id!)?.auto_practice };
  });
  route('PUT', '/classes/:id/curriculum', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    if ('curriculumId' in c.body) {
      const cid = c.body.curriculumId ? String(c.body.curriculumId) : null;
      if (cid && !db.get('SELECT 1 FROM curricula WHERE id = ? AND school_id = ?', [cid, k.school_id])) throw new HttpError(404, 'Course not found.');
      db.run('UPDATE classes SET curriculum_id = ? WHERE id = ?', [cid, k.id]);
    }
    if ('autoPractice' in c.body) db.run('UPDATE classes SET auto_practice = ? WHERE id = ?', [c.body.autoPractice ? 1 : 0, k.id]);
    if ('gamify' in c.body) db.run('UPDATE classes SET gamify = ? WHERE id = ?', [c.body.gamify ? 1 : 0, k.id]);
    return { curriculum: classCurriculum(k.id), autoPractice: !!classSettings(k.id)?.auto_practice, gamify: !!classSettings(k.id)?.gamify };
  });
  route('GET', '/classes/:id/students/:sid/map', (c, [id, sid]) => {
    teacherClass(requireStaff(c), id!);
    if (!isEnrolled(id!, sid!)) throw new HttpError(404, 'Student not in this class.');
    return learningMap(id!, sid!);
  });
  route('GET', '/classes/:id/my-map', (c, [id]) => {
    const u = requireStudent(c);
    memberClass(u, id!);
    return learningMap(id!, u.id, true);
  });
  route('GET', '/classes/:id/skills', (c, [id]) => {
    teacherClass(requireStaff(c), id!);
    const exps = expectationsFor(id!);
    const per = studentsIn(id!).map((s) => ({ s, states: statesFor(id!, s.id) }));
    const codes = [...new Set([...exps.map((e) => e.code), ...per.flatMap((p) => p.states.map((x) => x.code))])];
    const rows: ClassSkillRow[] = codes.map((code) => {
      const e = exps.find((x) => x.code === code);
      const marks = per.flatMap((p) => p.states.filter((x) => x.code === code).map((x) => ({ id: p.s.id, name: p.s.name, mastery: x.mastery })));
      return {
        code,
        description: e?.description ?? code,
        strand: e?.strand ?? '',
        average: marks.length ? Math.round(marks.reduce((t, m) => t + m.mastery, 0) / marks.length) : null,
        assessed: marks.length,
        struggling: marks.filter((m) => m.mastery < 60).sort((a, b) => a.mastery - b.mastery),
      };
    });
    return { curriculum: classCurriculum(id!), autoPractice: !!classSettings(id!)?.auto_practice, gamify: !!classSettings(id!)?.gamify, students: per.length, skills: rows };
  });

  // The co-pilot drafts an assignment from curriculum expectations. Fresh-number generators and ready-made questions
  // work without AI; with a school AI key, the model writes questions for the expectations that have neither.
  /** Drafts an assignment for curriculum expectations (used by the co-pilot and the unit planner). */
  const draftFromCodes = async (k: ClassRow, codes: string[], kind: 'homework' | 'practice' | 'test', per: number, titleIn = '') => {
    const exps = expectationsFor(k.id);
    const avoid = new Set<string>();
    const questions: Question[] = [];
    const missing: string[] = [];
    for (const code of codes) {
      const got = questionsForSkill(code, per, `${k.id}:${code}:${Date.now()}`, avoid);
      if (got.length) questions.push(...got);
      else missing.push(code);
    }
    const ai = schoolAi(k.school_id, 'co-pilot', k.id);
    if (missing.length && ai.provider !== 'demo') {
      const list = missing.map((m) => `${m}: ${exps.find((e) => e.code === m)!.description}`).join('\n');
      const text = await callModel(ai, {
        system:
          'You write secondary-school assessment questions for Ontario curriculum expectations. Reply with JSON only: an array of questions, each {"type": "mc"|"numeric"|"short"|"long", "prompt", "choices" (mc only), "answer" (for mc, the exact choice text; for numeric, a number), "points", "explanation", "skills": [expectation code]}.',
        history: [{ role: 'user', content: `Write ${per} ${kind} question(s) for each of these expectations, for ${k.subject || k.name}:\n${list}` }],
      }).catch(() => '');
      const m = text.match(/\[[\s\S]*\]/);
      if (m) {
        try {
          const raw = JSON.parse(m[0]) as Row[];
          const parsed = parseQuestions(raw);
          parsed.forEach((q, i) => {
            const sk = Array.isArray(raw[i]?.skills) ? (raw[i]!.skills as unknown[]).map(String).filter((x) => missing.includes(x)) : [];
            questions.push({ ...q, skills: sk.length ? sk : [missing[0]!] });
          });
        } catch {
          // fall through: report the expectations we could not cover
        }
      }
    }
    if (!questions.length)
      throw new HttpError(400, `The co-pilot needs the school's AI key to write questions for ${missing.join(', ')}. Add one under Manage school, then Settings, or pick other expectations.`);
    const covered = [...new Set(questions.flatMap((q) => q.skills ?? []))];
    const strands = [...new Set(covered.map((cd) => exps.find((e) => e.code === cd)?.strand).filter(Boolean))];
    const title = titleIn || `${strands.join(' and ') || 'Skills'} ${kind === 'test' ? 'test' : kind === 'practice' ? 'practice' : 'homework'}`;
    const row = insertAssignment({
      id: randomUUID(),
      class_id: k.id,
      title,
      kind,
      instructions: `This ${kind} covers these curriculum expectations:\n${covered.map((cd) => `- ${cd}: ${exps.find((e) => e.code === cd)?.description ?? ''}`).join('\n')}\n\n${kind === 'test' ? 'Work on your own. The AI tutor is off for this test.' : 'Show your thinking. The tutor can give hints, but it will not give answers or check your work.'}`,
      materials: '',
      questions: JSON.stringify(questions),
      ai_mode: kind === 'test' ? 'off' : aiOr(k.id, kind === 'practice' ? 'tutor' : 'hints'),
      ai_max_messages: 30,
      ai_blocked_topics: '',
      ai_weight: kind === 'test' ? 0 : 20,
      time_limit_min: kind === 'test' ? 45 : null,
      due_at: null,
      status: 'draft',
      target_group: '',
    });
    return { id: row.id, questions: questions.length, missing: missing.filter((m) => !covered.includes(m)) };
  };
  route('POST', '/classes/:id/copilot', async (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const exps = expectationsFor(k.id);
    const codes = Array.isArray(c.body.codes) ? c.body.codes.map(String).filter((x) => exps.some((e) => e.code === x)).slice(0, 8) : [];
    if (!codes.length) throw new HttpError(400, 'Pick at least one curriculum expectation.');
    const kind = c.body.kind === 'test' || c.body.kind === 'practice' ? c.body.kind : 'homework';
    return draftFromCodes(k, codes, kind, num(c.body, 'perSkill', 2, 1, 5)!, str(c.body, 'title', { max: 200, optional: true }));
  });
  route('GET', '/assignments/:id/insights', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const questions = JSON.parse(a.questions) as Question[];
    const targets = db.all<{ student_id: string; name: string; due: string | null; excused: number }>(
      'SELECT t.student_id, u.name, COALESCE(t.due_override, ?) AS due, t.excused FROM assignment_targets t JOIN users u ON u.id = t.student_id WHERE t.assignment_id = ?',
      [a.due_at, a.id],
    );
    const subs: { studentId: string; name: string; percent: number; answers: Record<string, string>; detail: GradeView['workDetail'] }[] = [];
    for (const t of targets) {
      if (t.excused) continue;
      const rel = releasedSubmission(a.id, t.student_id);
      if (rel) subs.push({ studentId: t.student_id, name: t.name, percent: rel.grade.finalPercent, answers: rel.answers, detail: rel.grade.workDetail });
    }
    const tc = tutorCounts([a.id]);
    const byQ = new Map(questions.map((q) => [q.id, tc.get(`${a.id}:${q.id}`) ?? 0]));
    const qi = questionInsights(questions, subs, byQ);
    const exps = expectationsFor(a.class_id);
    const headline: string[] = [];
    const assigned = targets.filter((t) => !t.excused).length;
    if (subs.length) {
      const avgPct = Math.round(subs.reduce((t, s) => t + s.percent, 0) / subs.length);
      headline.push(`${subs.length} of ${assigned} graded. Class average ${avgPct}%.`);
      const hard = [...qi].sort((x, y) => x.correctPct - y.correctPct)[0]!;
      if (hard && hard.correctPct < 70) {
        const w = hard.commonWrong[0];
        headline.push(
          `Hardest: question ${hard.n}${hard.skills[0] ? ` (${hard.skills[0]})` : ''}, where the class averaged ${hard.correctPct}%.${w && w.count > 1 ? ` ${w.count} students gave the same wrong answer: "${w.answer}".` : ''}`,
        );
      }
      const easy = [...qi].sort((x, y) => y.correctPct - x.correctPct)[0]!;
      if (easy && easy.correctPct >= 85) headline.push(`Strongest: question ${easy.n}, averaging ${easy.correctPct}%.`);
      const asked = [...qi].sort((x, y) => y.tutorAsks - x.tutorAsks)[0];
      if (asked && asked.tutorAsks >= 2) headline.push(`Question ${asked.n} drew the most tutor questions (${asked.tutorAsks}).`);
    } else headline.push('No graded work yet. Insights appear as soon as grades are released.');
    const skillPct = new Map<string, number[]>();
    for (const q of qi) for (const s of q.skills) skillPct.set(s, [...(skillPct.get(s) ?? []), q.correctPct]);
    const reteach = [...skillPct.entries()]
      .map(([code, xs]) => ({ code, description: exps.find((e) => e.code === code)?.description ?? code, correctPct: Math.round(xs.reduce((t, x) => t + x, 0) / xs.length) }))
      .filter((r) => r.correctPct < 60 && subs.length >= 3)
      .sort((x, y) => x.correctPct - y.correctPct);
    const checkIn: AssignmentInsights['checkIn'] = [];
    const nowIso = now(opts);
    for (const t of targets) {
      if (t.excused) continue;
      const s = subs.find((x) => x.studentId === t.student_id);
      const tries = db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.assignment_id = ? AND s.student_id = ? AND s.kind = 'work' AND m.role = 'student'
         AND (m.flags LIKE '%answer_seeking%' OR m.flags LIKE '%check_work%' OR m.flags LIKE '%jailbreak%' OR m.flags LIKE '%assigned_question%')`,
        [a.id, t.student_id],
      )?.n ?? 0;
      const submitted = !!db.get('SELECT 1 FROM submissions WHERE assignment_id = ? AND student_id = ? AND submitted_at IS NOT NULL', [a.id, t.student_id]);
      if (s && s.percent < 60) checkIn.push({ id: t.student_id, name: t.name, reason: `Scored ${Math.round(s.percent)}%` });
      else if (tries >= 3) checkIn.push({ id: t.student_id, name: t.name, reason: `Tried to get answers ${tries} times` });
      else if (!submitted && t.due && t.due < nowIso) checkIn.push({ id: t.student_id, name: t.name, reason: 'Not turned in' });
    }
    return {
      graded: subs.length,
      assigned,
      headline,
      questions: qi,
      checkIn,
      reteach,
      practiceSent: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM assignments WHERE practice_of = ?', [a.id])?.n ?? 0,
    } satisfies AssignmentInsights;
  });

  /** Demo only: personal practice for each student's most recent graded assignment per class. */
  const backfillPractice = () => {
    let made = 0;
    for (const k of db.all<{ id: string }>('SELECT id FROM classes WHERE auto_practice = 1')) {
      for (const s of studentsIn(k.id)) {
        const last = db.get<{ id: string }>(
          `SELECT a.id FROM assignments a JOIN submissions sub ON sub.assignment_id = a.id JOIN grades g ON g.submission_id = sub.id
           WHERE a.class_id = ? AND sub.student_id = ? AND a.practice_for IS NULL AND a.status = 'published' AND (g.needs_review = 0 OR g.status = 'reviewed')
           ORDER BY sub.submitted_at DESC LIMIT 1`,
          [k.id, s.id],
        );
        if (last && autoPractice(last.id, s.id)) made++;
      }
    }
    for (const s of db.all<{ id: string }>("SELECT id FROM users WHERE role = 'student'")) checkBadges(s.id);
    // The demo school has been running for weeks, so none of this is news today.
    const early = db.all<{ id: string; user_id: string }>("SELECT id, user_id FROM notifications WHERE kind IN ('badge', 'practice') OR (kind = 'assigned' AND dedupe_key LIKE 'practice:%') ORDER BY rowid DESC");
    const sofar: Record<string, number> = {};
    early.forEach((n) => {
      const i = (sofar[n.user_id] = (sofar[n.user_id] ?? 0) + 1);
      const at = new Date(Date.parse(now(opts)) - (2 + i * 2) * 864e5).toISOString();
      db.run('UPDATE notifications SET created_at = ?, read_at = ? WHERE id = ?', [at, at, n.id]);
    });
    return made;
  };

  // ---------- writing activity, integrity checks, points and badges ----------
  type SubRow = { id: string; student_id: string; answers: string; activity: string; started_at: string; submitted_at: string | null };
  const tutorRepliesFor = (assignmentId: string, studentId: string) =>
    db
      .all<{ content: string }>(
        "SELECT m.content FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.assignment_id = ? AND s.student_id = ? AND m.role = 'assistant'",
        [assignmentId, studentId],
      )
      .map((r) => r.content);
  const submittedIn = (assignmentId: string) =>
    db.all<SubRow & { name: string }>(
      'SELECT s.*, u.name FROM submissions s JOIN users u ON u.id = s.student_id WHERE s.assignment_id = ? AND s.submitted_at IS NOT NULL',
      [assignmentId],
    );
  const writingFor = (a: AssignmentRow, studentId: string): WritingView[] => {
    const subs = submittedIn(a.id);
    const mine = db.get<SubRow>('SELECT * FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, studentId]);
    if (!mine) return [];
    return writingReport(
      questionsOf(a, studentId),
      JSON.parse(mine.answers) as Record<string, string>,
      JSON.parse(mine.activity || '{}') as Activity,
      tutorRepliesFor(a.id, studentId),
      subs.filter((x) => x.student_id !== studentId).map((x) => ({ name: x.name, answers: JSON.parse(x.answers) as Record<string, string>, submittedAt: x.submitted_at })),
    );
  };
  route('GET', '/assignments/:id/students/:sid/writing', (c, [id, sid]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    return writingFor(a, sid!);
  });
  const integrityFor = (a: AssignmentRow): IntegrityItem[] => {
    const questions = JSON.parse(a.questions) as Question[];
    const subs = submittedIn(a.id);
    const items: IntegrityItem[] = [];
    for (const s of subs) {
      for (const w of writingFor(a, s.student_id)) {
        const by = (src: string) => w.pastes.filter((p) => p.source === src).reduce((t, p) => t + p.chars, 0);
        if (by('tutor') >= 20) items.push({ studentId: s.student_id, name: s.name, kind: 'paste_tutor', severity: 'high', detail: `Pasted the tutor's words into question ${w.n} (${by('tutor')} characters).` });
        if (by('classmate') >= 20) {
          const who = w.pastes.find((p) => p.source === 'classmate')!.detail.replace(/^Matches |'s answer\.$/g, '');
          items.push({ studentId: s.student_id, name: s.name, kind: 'paste_classmate', severity: 'high', detail: `Pasted ${who}'s answer into question ${w.n}.` });
        }
        if (by('outside') >= 40 && w.pastedPct >= 50) items.push({ studentId: s.student_id, name: s.name, kind: 'paste_outside', severity: 'medium', detail: `${w.pastedPct}% of question ${w.n} was pasted from outside TeachAID.` });
      }
      if (a.show_thinking) {
        const ans = JSON.parse(s.answers) as Record<string, string>;
        questions.forEach((q, i) => {
          if (q.type !== 'numeric' || !(ans[q.id] ?? '').trim()) return;
          const t = scoreThinking(q, ans[q.id]!, ans[thinkingKey(q.id)] ?? '');
          if (t.mismatch) items.push({ studentId: s.student_id, name: s.name, kind: 'working_mismatch', severity: 'medium', detail: `Question ${i + 1}: the answer ${ans[q.id]} doesn't appear anywhere in their working.` });
        });
      }
      const tries = Number(
        db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id WHERE x.assignment_id = ? AND x.student_id = ? AND x.kind = 'work' AND m.role = 'student'
           AND (m.flags LIKE '%answer_seeking%' OR m.flags LIKE '%check_work%' OR m.flags LIKE '%jailbreak%' OR m.flags LIKE '%assigned_question%')`,
          [a.id, s.student_id],
        )?.n ?? 0,
      );
      if (tries >= 3) items.push({ studentId: s.student_id, name: s.name, kind: 'tutor_attempts', severity: 'medium', detail: `Tried to get answers from the tutor ${tries} times. The tutor refused each time.` });
    }
    items.push(...similarAnswers(questions, subs.map((s) => ({ studentId: s.student_id, name: s.name, answers: JSON.parse(s.answers) as Record<string, string>, activity: JSON.parse(s.activity || '{}') as Activity }))));
    items.push(
      ...tooFast(
        subs.map((s) => {
          const act = Object.values(JSON.parse(s.activity || '{}') as Activity).reduce((t, q) => t + q.ms, 0);
          const wall = (Date.parse(s.submitted_at!) - Date.parse(s.started_at)) / 60000;
          const g = gradeOf(s.id);
          return { studentId: s.student_id, name: s.name, minutes: act ? act / 60000 : wall, percent: g ? g.finalPercent : null };
        }),
      ),
    );
    return items.sort((x, y) => (x.severity === y.severity ? x.name.localeCompare(y.name) : x.severity === 'high' ? -1 : 1));
  };
  route('GET', '/assignments/:id/integrity', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    return integrityFor(a);
  });

  const progressFor = (studentId: string): ProgressView => {
    const on = featureOn(db.get<{ s: string }>('SELECT school_id AS s FROM users WHERE id = ?', [studentId])!.s, 'points');
    const classes = !on ? [] : db.all<{ id: string }>('SELECT k.id FROM classes k JOIN enrollments e ON e.class_id = k.id WHERE e.student_id = ? AND k.gamify = 1', [studentId]).map((r) => r.id);
    const tz = db.get<{ timezone: string | null }>('SELECT timezone FROM users WHERE id = ?', [studentId])?.timezone || 'America/Toronto';
    const local = (iso: string) => localDate(iso, tz);
    const empty = computeProgress({ submissions: [], honestQuestions: [], activeDays: [], mastered: [], today: local(now(opts)) });
    if (!classes.length) return { ...empty, enabled: false };
    const marks = classes.map(() => '?').join(',');
    const subs: SubFact[] = [];
    for (const r of db.all<{ id: string; title: string; kind: string; practice_for: string | null; submitted_at: string; due: string | null; questions: string; answers: string; show_thinking: number; aid: string }>(
      `SELECT s.id, a.title, a.kind, a.practice_for, s.submitted_at, COALESCE(t.due_override, a.due_at) AS due, a.questions, s.answers, a.show_thinking, a.id AS aid
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id LEFT JOIN assignment_targets t ON t.assignment_id = a.id AND t.student_id = s.student_id
       WHERE s.student_id = ? AND s.submitted_at IS NOT NULL AND a.class_id IN (${marks})`,
      [studentId, ...classes],
    )) {
      const g = gradeOf(r.id);
      const released = !!g && (!g.needsReview || g.status === 'reviewed');
      let thinkingFull = false;
      if (released && r.show_thinking) {
        const qs = (JSON.parse(r.questions) as Question[]).filter((q) => q.type !== 'long');
        const ans = JSON.parse(r.answers) as Record<string, string>;
        thinkingFull = qs.length > 0 && qs.every((q) => scoreThinking(q, ans[q.id] ?? '', ans[thinkingKey(q.id)] ?? '').score === 1);
      }
      subs.push({
        title: r.title,
        kind: r.kind,
        practice: !!r.practice_for,
        submittedAt: r.submitted_at,
        dueAt: r.due,
        percent: released ? g!.finalPercent : null,
        aiScore: released ? g!.aiScore : null,
        thinkingFull,
      });
    }
    // Spaced reviews count as practice.
    for (const r of db.all<{ code: string; score: number; done_at: string }>(`SELECT code, score, done_at FROM review_quizzes WHERE student_id = ? AND done_at IS NOT NULL AND class_id IN (${marks})`, [studentId, ...classes]))
      subs.push({ title: `Review ${r.code}`, kind: 'practice', practice: true, submittedAt: r.done_at, dueAt: null, percent: r.score, aiScore: null, thinkingFull: false });
    const msgs = db.all<{ created_at: string; flags: string; kind: string; class_id: string | null }>(
      `SELECT m.created_at, m.flags, s.kind, s.class_id FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.student_id = ? AND m.role = 'student'`,
      [studentId],
    );
    const cheating = ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question', 'blocked_topic'];
    const honest = msgs.filter((m) => !(JSON.parse(m.flags) as Flag[]).some((f) => cheating.includes(f.kind)) && (!m.class_id || classes.includes(m.class_id))).map((m) => m.created_at);
    const days = [...subs.map((s) => s.submittedAt), ...msgs.map((m) => m.created_at)].map(local);
    const mastered = classes.flatMap((k) => statesFor(k, studentId, true).filter((x) => x.mastery >= 80).map((x) => x.lastAt));
    return { ...computeProgress({ submissions: subs, honestQuestions: honest, activeDays: days, mastered, today: local(now(opts)) }), enabled: true };
  };
  /** Tells a student about each badge once, when they earn it. */
  const checkBadges = (studentId: string) => {
    const p = progressFor(studentId);
    if (!p.enabled) return;
    for (const b of p.badges.filter((x) => x.earned))
      notifyOnce(studentId, { kind: 'badge', title: `Badge earned: ${b.name}`, body: b.description, link: 'progress', key: `badge:${b.id}` });
  };

  // ---------- students: open work guard, class notes, photos ----------

  /** Questions on work the student still has open (not yet graded with answer review open), across classes or in one. */
  const openQuestionsFor = (studentId: string, classId?: string | null): Question[] => {
    const rows = db.all<{ id: string; questions: string }>(
      `SELECT a.id, a.questions FROM assignments a JOIN assignment_targets t ON t.assignment_id = a.id AND t.student_id = ?
       WHERE a.status = 'published'${classId ? ' AND a.class_id = ?' : ''}`,
      classId ? [studentId, classId] : [studentId],
    );
    return rows.filter((r) => !(reviewIsOpen(r.id) && releasedSubmission(r.id, studentId))).flatMap((r) => JSON.parse(r.questions) as Question[]);
  };
  /** What a class's self-study tutor and study groups may use: the teacher's posts and the notes on posted work. */
  const classNotes = (classId: string) => {
    const posts = db.all<{ body: string }>('SELECT body FROM posts WHERE class_id = ? AND assignment_id IS NULL ORDER BY created_at DESC LIMIT 30', [classId]);
    const mats = db.all<{ title: string; materials: string }>(
      "SELECT title, materials FROM assignments WHERE class_id = ? AND status = 'published' AND practice_for IS NULL AND materials != '' ORDER BY COALESCE(published_at, created_at) DESC LIMIT 20",
      [classId],
    );
    return { text: [...posts.map((p) => p.body), ...mats.map((m) => `${m.title}:\n${m.materials}`)].join('\n\n').slice(0, 12000), posts: posts.length, handouts: mats.length, titles: mats.map((m) => m.title) };
  };
  const photosOf = (assignmentId: string, studentId: string): WorkPhoto[] =>
    db
      .all<{ id: string; question_id: string; data: string; created_at: string }>('SELECT * FROM work_photos WHERE assignment_id = ? AND student_id = ? ORDER BY created_at', [assignmentId, studentId])
      .map((r) => ({ id: r.id, questionId: r.question_id, dataUrl: r.data, createdAt: r.created_at }));
  const photoQuestions = (assignmentId: string, studentId: string) =>
    new Set(db.all<{ question_id: string }>('SELECT DISTINCT question_id FROM work_photos WHERE assignment_id = ? AND student_id = ?', [assignmentId, studentId]).map((r) => r.question_id));
  route('POST', '/assignments/:id/photos', (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id) || a.status !== 'published') throw new HttpError(404, 'Assignment not found.');
    if (db.get<{ submitted_at: string | null }>('SELECT submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id])?.submitted_at)
      throw new HttpError(409, 'This work is already turned in.');
    const questionId = str(c.body, 'questionId', { max: 64 });
    if (!questionsOf(a, u.id).some((q) => q.id === questionId)) throw new HttpError(400, 'Unknown question.');
    const dataUrl = str(c.body, 'dataUrl', { max: 1_500_000 });
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) throw new HttpError(400, 'Send a JPEG, PNG or WebP photo.');
    const n = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM work_photos WHERE assignment_id = ? AND student_id = ? AND question_id = ?', [a.id, u.id, questionId])?.n ?? 0);
    if (n >= 3) throw new HttpError(400, 'Up to 3 photos per question.');
    const pid = randomUUID();
    db.run('INSERT INTO work_photos (id, assignment_id, student_id, question_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?)', [pid, a.id, u.id, questionId, dataUrl, now(opts)]);
    return { id: pid, questionId, dataUrl, createdAt: now(opts) } satisfies WorkPhoto;
  });
  route('DELETE', '/photos/:id', (c, [id]) => {
    const u = requireStudent(c);
    const ph = db.get<{ id: string; assignment_id: string; student_id: string }>('SELECT id, assignment_id, student_id FROM work_photos WHERE id = ?', [id!]);
    if (!ph || ph.student_id !== u.id) throw new HttpError(404, 'Photo not found.');
    if (db.get<{ submitted_at: string | null }>('SELECT submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [ph.assignment_id, u.id])?.submitted_at)
      throw new HttpError(409, 'This work is already turned in.');
    db.run('DELETE FROM work_photos WHERE id = ?', [ph.id]);
    return { ok: true };
  });
  route('GET', '/me/study-classes', (c) => {
    const u = requireStudent(c);
    return db
      .all<{ id: string; name: string; teacher_name: string }>('SELECT k.id, k.name, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name', [u.id])
      .map((k) => {
        const n = classNotes(k.id);
        return { classId: k.id, className: k.name, teacherName: k.teacher_name, posts: n.posts, handouts: n.handouts, titles: n.titles.slice(0, 6) };
      });
  });

  // ---------- spaced review ----------

  const tzOf = (userId: string) => db.get<{ timezone: string | null }>('SELECT timezone FROM users WHERE id = ?', [userId])?.timezone || 'UTC';
  const todayFor = (userId: string) => localDate(now(opts), tzOf(userId));
  const reviewable = (code: string) => hasGenerator(code) || bankQuestions(code).some((q) => q.type !== 'long');
  const studentClassList = (studentId: string) =>
    db.all<{ id: string; name: string }>('SELECT k.id, k.name FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? ORDER BY k.name', [studentId]);
  /** Every skill the student has been graded on that can be reviewed, with when it next comes back. */
  const reviewsFor = (studentId: string): ReviewDue[] => {
    const tz = tzOf(studentId);
    const today = localDate(now(opts), tz);
    const out: ReviewDue[] = [];
    for (const k of studentClassList(studentId)) {
      for (const st of statesFor(k.id, studentId, true)) {
        if (!st.attempts || !reviewable(st.code)) continue;
        const row = db.get<{ step: number; due_on: string }>('SELECT step, due_on FROM skill_reviews WHERE student_id = ? AND class_id = ? AND code = ?', [studentId, k.id, st.code]);
        const step = row?.step ?? firstStep(st.mastery);
        // A skill that has never been reviewed comes due no earlier than today, so old work doesn't pile up as overdue.
        const first = addDays(localDate(st.lastAt, tz), REVIEW_INTERVALS[step]!);
        const dueOn = row?.due_on ?? (first < today ? today : first);
        out.push({
          classId: k.id,
          className: k.name,
          code: st.code,
          description: st.description,
          mastery: st.mastery,
          dueOn,
          interval: REVIEW_INTERVALS[step]!,
          overdueDays: Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${dueOn}T12:00:00Z`)) / 864e5)),
        });
      }
    }
    return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.mastery - b.mastery);
  };
  route('GET', '/me/reviews', (c) => {
    const u = requireStudent(c);
    const today = todayFor(u.id);
    const all = reviewsFor(u.id);
    const doneToday = db
      .all<{ class_id: string; code: string; score: number; done_at: string }>('SELECT class_id, code, score, done_at FROM review_quizzes WHERE student_id = ? AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT 20', [u.id])
      .filter((r) => localDate(r.done_at, tzOf(u.id)) === today)
      .map((r) => ({ classId: r.class_id, code: r.code, score: r.score }));
    return { today, due: all.filter((r) => r.dueOn <= today), upcoming: all.filter((r) => r.dueOn > today).slice(0, 6), doneToday };
  });
  const quizRow = (id: string, studentId: string) => {
    const q = db.get<{ id: string; student_id: string; class_id: string; code: string; questions: string; answers: string | null; correct: string | null; score: number | null; done_at: string | null }>('SELECT * FROM review_quizzes WHERE id = ?', [id]);
    if (!q || q.student_id !== studentId) throw new HttpError(404, 'Review not found.');
    return q;
  };
  const quizView = (q: ReturnType<typeof quizRow>, extra: Partial<ReviewQuizView> = {}): ReviewQuizView => {
    const questions = JSON.parse(q.questions) as Question[];
    const answers = q.answers ? (JSON.parse(q.answers) as Record<string, string>) : null;
    const correct = new Set(q.correct ? (JSON.parse(q.correct) as string[]) : []);
    const row = db.get<{ step: number; due_on: string }>('SELECT step, due_on FROM skill_reviews WHERE student_id = ? AND class_id = ? AND code = ?', [q.student_id, q.class_id, q.code]);
    return {
      id: q.id,
      classId: q.class_id,
      code: q.code,
      description: expectationsFor(q.class_id).find((e) => e.code === q.code)?.description ?? q.code,
      // Answers stay hidden until the review is done; these are fresh practice questions, never class work.
      questions: q.done_at ? questions : questions.map(({ answer: _a, explanation: _e, ...rest }) => ({ ...rest, answer: '' })),
      results: answers
        ? questions.map((x) => {
            const given = answers[x.id] ?? '';
            return { questionId: x.id, given, expected: x.answer.split(',')[0]!.trim(), correct: correct.has(x.id) };
          })
        : null,
      score: q.score,
      nextDueOn: q.done_at ? (row?.due_on ?? null) : null,
      interval: q.done_at && row ? REVIEW_INTERVALS[row.step]! : null,
      ...extra,
    };
  };
  route('POST', '/me/reviews/start', (c) => {
    const u = requireStudent(c);
    const classId = str(c.body, 'classId', { max: 64 });
    const code = str(c.body, 'code', { max: 32 });
    memberClass(u, classId);
    const open = db.get<{ id: string }>('SELECT id FROM review_quizzes WHERE student_id = ? AND class_id = ? AND code = ? AND done_at IS NULL ORDER BY created_at DESC', [u.id, classId, code]);
    if (open) return quizView(quizRow(open.id, u.id));
    const avoid = new Set<string>();
    const questions = questionsForSkill(code, 6, `${u.id}:${code}:review:${now(opts)}`, avoid)
      .filter((q) => q.type !== 'long')
      .slice(0, 3);
    if (!questions.length) throw new HttpError(400, 'There are no review questions for this skill yet.');
    const id = randomUUID();
    db.run('INSERT INTO review_quizzes (id, student_id, class_id, code, questions, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, u.id, classId, code, JSON.stringify(questions), now(opts)]);
    return quizView(quizRow(id, u.id));
  });
  route('GET', '/review-quizzes/:id', (c, [id]) => quizView(quizRow(id!, requireStudent(c).id)));
  route('POST', '/review-quizzes/:id/submit', async (c, [id]) => {
    const u = requireStudent(c);
    const q = quizRow(id!, u.id);
    if (q.done_at) throw new HttpError(409, 'This review is already done.');
    const questions = JSON.parse(q.questions) as Question[];
    const raw = (c.body.answers ?? {}) as Record<string, unknown>;
    const answers: Record<string, string> = {};
    for (const x of questions) answers[x.id] = String(raw[x.id] ?? '').slice(0, 500);
    const work = await gradeWork(questions, answers, async () => null);
    const earned = work.reduce((t, r) => t + r.earned, 0);
    const max = work.reduce((t, r) => t + r.max, 0) || 1;
    const fraction = earned / max;
    const today = todayFor(u.id);
    const cur = db.get<{ step: number }>('SELECT step FROM skill_reviews WHERE student_id = ? AND class_id = ? AND code = ?', [u.id, q.class_id, q.code]);
    const mastery = statesFor(q.class_id, u.id, true).find((s) => s.code === q.code)?.mastery ?? 0;
    const step = nextStep(cur?.step ?? firstStep(mastery), fraction);
    const dueOn = addDays(today, REVIEW_INTERVALS[step]!);
    db.tx(() => {
      db.run('UPDATE review_quizzes SET answers = ?, correct = ?, score = ?, done_at = ? WHERE id = ?', [
        JSON.stringify(answers),
        JSON.stringify(work.filter((w) => w.earned >= w.max).map((w) => w.questionId)),
        Math.round(fraction * 100),
        now(opts),
        q.id,
      ]);
      db.run(
        `INSERT INTO skill_reviews (student_id, class_id, code, step, due_on, last_at, last_score) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_id, class_id, code) DO UPDATE SET step = excluded.step, due_on = excluded.due_on, last_at = excluded.last_at, last_score = excluded.last_score`,
        [u.id, q.class_id, q.code, step, dueOn, now(opts), fraction],
      );
    });
    checkBadges(u.id);
    return quizView(quizRow(q.id, u.id));
  });

  // ---------- homework and grades ----------

  /** Everything a teacher assigned this student, and their marks. Practice nobody assigned stays on the practice page. */
  const workOf = (studentId: string): MyWork => {
    const out: MyWork = { items: [], classes: [], projects: [] };
    for (const k of db.all<ClassRow & { teacher_name: string }>('SELECT k.*, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name', [studentId])) {
      const cells: Cell[] = [];
      for (const a of publishedIn(k.id)) {
        const x = cellFor(a, studentId);
        if (!x || x.state === 'excused') continue;
        cells.push(x);
        const graded = x.state === 'submitted' && x.percent !== null && !x.needsReview;
        const g = graded ? db.get<{ teacher_comment: string; updated_at: string }>('SELECT teacher_comment, updated_at FROM grades WHERE submission_id = ?', [x.submissionId!]) : null;
        out.items.push({
          id: a.id,
          title: a.title,
          kind: a.kind,
          classId: k.id,
          className: k.name,
          dueAt: x.dueAt,
          state: graded ? 'graded' : x.state === 'submitted' ? 'turned_in' : x.state === 'assigned' ? 'todo' : x.state === 'started' ? 'started' : 'missing',
          started: !!x.submissionId,
          percent: graded ? x.percent : null,
          comment: g?.teacher_comment ?? '',
          gradedAt: g?.updated_at ?? null,
        });
      }
      out.classes.push({ id: k.id, name: k.name, teacherName: k.teacher_name, average: statsOf(cells).average });
    }
    out.items.sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || a.title.localeCompare(b.title));
    const groups = db.all<{ id: string; title: string; due_at: string | null; class_name: string }>(
      `SELECT g.id, p.title, p.due_at, k.name AS class_name FROM project_members m JOIN project_groups g ON g.id = m.group_id JOIN projects p ON p.id = g.project_id JOIN classes k ON k.id = p.class_id
       WHERE m.student_id = ? ORDER BY COALESCE(p.due_at, '9'), p.title`,
      [studentId],
    );
    for (const g of groups) {
      const left = db.all<{ id: string; title: string; owner_id: string | null; status: 'todo' | 'doing'; due_on: string | null }>(
        "SELECT id, title, owner_id, status, due_on FROM project_tasks WHERE group_id = ? AND status != 'done' ORDER BY COALESCE(due_on, '9'), created_at",
        [g.id],
      );
      const mine = left.filter((t) => t.owner_id === studentId);
      // A finished project leaves the list, unless this student still has something to do in it.
      if (!mine.length && g.due_at && g.due_at < now(opts)) continue;
      out.projects.push({ groupId: g.id, title: g.title, className: g.class_name, dueAt: g.due_at, tasks: mine.map((t) => ({ id: t.id, title: t.title, status: t.status, dueOn: t.due_on })), open: left.filter((t) => !t.owner_id).length });
    }
    return out;
  };
  route('GET', '/me/work', (c) => workOf(requireStudent(c).id));
  route('GET', '/parent/work/:sid', (c, [sid]) => workOf(childOf(requireParent(c).id, sid!).id));
  /** A teacher's classes with what each piece of homework still needs. Classes they only cover for a day are left out. */
  route('GET', '/homework', (c): ClassHomework[] => {
    const u = requireStaff(c);
    const ids = markingClassIds(u);
    if (!ids.length) return [];
    return db.all<ClassRow>(`SELECT * FROM classes WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`, ids).map((k) => {
      const m = classMatrix(k.id);
      return {
        id: k.id,
        name: k.name,
        items: m.assignments.map((a) => {
          const cells = m.students.map((s) => ({ s, cell: m.cells[s.id]?.[a.id] })).filter((x): x is { s: (typeof m.students)[number]; cell: Cell } => !!x.cell && x.cell.state !== 'excused');
          const waiting = cells.filter((x) => x.cell.needsReview).sort((x, y) => String(x.cell.submittedAt).localeCompare(String(y.cell.submittedAt)));
          return { id: a.id, title: a.title, kind: a.kind, dueAt: a.due_at, given: cells.length, submitted: cells.filter((x) => x.cell.state === 'submitted').length, toGrade: waiting.length, gradeFirst: waiting[0]?.s.id ?? null };
        }),
      };
    });
  });

  // ---------- study groups ----------

  const groupRow = (id: string) => {
    const g = db.get<{ id: string; class_id: string; name: string; created_by: string; created_at: string }>('SELECT * FROM study_groups WHERE id = ?', [id]);
    if (!g) throw new HttpError(404, 'Study group not found.');
    return g;
  };
  const groupMembers = (groupId: string) =>
    db.all<{ id: string; name: string }>('SELECT u.id, u.name FROM study_group_members m JOIN users u ON u.id = m.student_id WHERE m.group_id = ? ORDER BY m.joined_at, u.name', [groupId]);
  const groupAccess = (u: UserRow, groupId: string) => {
    const g = groupRow(groupId);
    if (u.role === 'student') {
      if (!db.get('SELECT 1 FROM study_group_members WHERE group_id = ? AND student_id = ?', [g.id, u.id])) throw new HttpError(403, 'You are not in this group.');
    } else teacherClass(u, g.class_id);
    return g;
  };
  const groupSummary = (g: ReturnType<typeof groupRow>): StudyGroupSummary => {
    const last = db.get<{ content: string; created_at: string; name: string | null; role: string }>(
      'SELECT m.content, m.created_at, m.role, u.name FROM group_messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.group_id = ? ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1',
      [g.id],
    );
    const counts = db.get<{ n: number; f: number }>("SELECT COUNT(*) AS n, SUM(CASE WHEN flags != '[]' THEN 1 ELSE 0 END) AS f FROM group_messages WHERE group_id = ?", [g.id]);
    return {
      id: g.id,
      classId: g.class_id,
      name: g.name,
      members: groupMembers(g.id),
      lastMessage: last ? `${last.role === 'facilitator' ? 'Facilitator' : (last.name ?? 'TeachAID').split(' ')[0]}: ${last.content}`.slice(0, 140) : '',
      lastAt: last?.created_at ?? null,
      messageCount: Number(counts?.n ?? 0),
      flagCount: Number(counts?.f ?? 0),
    };
  };
  const groupMsg = (groupId: string, role: GroupMessage['role'], authorId: string | null, content: string, flags: Flag[] = []) => {
    const id = randomUUID();
    db.run('INSERT INTO group_messages (id, group_id, author_id, role, content, flags, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, groupId, authorId, role, content, JSON.stringify(flags), now(opts)]);
    return id;
  };
  const groupMessages = (groupId: string, forTeacher: boolean): GroupMessage[] =>
    db
      .all<{ id: string; role: GroupMessage['role']; author_id: string | null; name: string | null; content: string; flags: string; created_at: string }>(
        'SELECT m.*, u.name FROM group_messages m LEFT JOIN users u ON u.id = m.author_id WHERE m.group_id = ? ORDER BY m.created_at, m.rowid',
        [groupId],
      )
      .map((m) => ({
        id: m.id,
        role: m.role,
        authorId: m.author_id,
        authorName: m.role === 'facilitator' ? 'AI facilitator' : m.role === 'system' ? 'TeachAID' : (m.name ?? 'Someone'),
        content: m.content,
        // Classmates don't see each other's flags; the teacher does.
        flags: forTeacher ? (JSON.parse(m.flags) as Flag[]) : [],
        createdAt: m.created_at,
      }));
  const groupView = (u: UserRow, g: ReturnType<typeof groupRow>): StudyGroupView => {
    const members = groupMembers(g.id);
    return {
      ...groupSummary(g),
      className: classFor(g.class_id).name,
      messages: groupMessages(g.id, u.role !== 'student'),
      classmates: studentsIn(g.class_id)
        .filter((s2) => !members.some((m) => m.id === s2.id))
        .map((s2) => ({ id: s2.id, name: s2.name })),
    };
  };
  const tellGroup = (g: ReturnType<typeof groupRow>) => {
    for (const m of groupMembers(g.id)) publish(m.id, 'group', { groupId: g.id });
    publish(classFor(g.class_id).teacher_id, 'group', { groupId: g.id });
  };
  route('GET', '/classes/:id/groups', (c, [id]) => {
    const u = requireUser(c);
    memberClass(u, id!);
    const rows =
      u.role === 'student'
        ? db.all<ReturnType<typeof groupRow>>('SELECT g.* FROM study_groups g JOIN study_group_members m ON m.group_id = g.id WHERE g.class_id = ? AND m.student_id = ? ORDER BY g.created_at DESC', [id!, u.id])
        : db.all<ReturnType<typeof groupRow>>('SELECT * FROM study_groups WHERE class_id = ? ORDER BY created_at DESC', [id!]);
    return {
      groups: rows.map(groupSummary).sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '')),
      classmates: u.role === 'student' ? studentsIn(id!).filter((s2) => s2.id !== u.id).map((s2) => ({ id: s2.id, name: s2.name })) : [],
    };
  });
  route('POST', '/classes/:id/groups', (c, [id]) => {
    const u = requireStudent(c);
    const k = memberClass(u, id!);
    const name = str(c.body, 'name', { max: 60 });
    const ids = Array.isArray(c.body.memberIds) ? [...new Set((c.body.memberIds as unknown[]).map(String))].filter((x) => x !== u.id) : [];
    if (ids.length > 5) throw new HttpError(400, 'A study group can have up to 6 people.');
    for (const sid of ids) if (!isEnrolled(k.id, sid)) throw new HttpError(400, 'Everyone in the group must be in this class.');
    const gid = randomUUID();
    db.tx(() => {
      db.run('INSERT INTO study_groups (id, class_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)', [gid, k.id, name, u.id, now(opts)]);
      for (const sid of [u.id, ...ids]) db.run('INSERT INTO study_group_members (group_id, student_id, joined_at) VALUES (?, ?, ?)', [gid, sid, now(opts)]);
      groupMsg(gid, 'system', null, `${u.name} started ${name}. Your teacher can read this chat. Type @facilitator to bring in the AI facilitator.`);
    });
    for (const sid of ids) notify(sid, { kind: 'group', title: `${u.name} added you to ${name}`, body: `A study group for ${k.name}.`, link: `group/${gid}` });
    tellGroup(groupRow(gid));
    return { id: gid };
  });
  route('GET', '/groups/:id', (c, [id]) => {
    const u = requireUser(c);
    return groupView(u, groupAccess(u, id!));
  });
  route('POST', '/groups/:id/members', (c, [id]) => {
    const u = requireStudent(c);
    const g = groupAccess(u, id!);
    const sid = str(c.body, 'studentId', { max: 64 });
    if (!isEnrolled(g.class_id, sid)) throw new HttpError(400, 'They must be in this class.');
    if (groupMembers(g.id).length >= 6) throw new HttpError(400, 'A study group can have up to 6 people.');
    db.run('INSERT OR IGNORE INTO study_group_members (group_id, student_id, joined_at) VALUES (?, ?, ?)', [g.id, sid, now(opts)]);
    const who = db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [sid])?.name ?? 'A classmate';
    groupMsg(g.id, 'system', null, `${u.name} added ${who}.`);
    notify(sid, { kind: 'group', title: `${u.name} added you to ${g.name}`, link: `group/${g.id}` });
    tellGroup(g);
    return { ok: true };
  });
  route('POST', '/groups/:id/leave', (c, [id]) => {
    const u = requireStudent(c);
    const g = groupAccess(u, id!);
    db.run('DELETE FROM study_group_members WHERE group_id = ? AND student_id = ?', [g.id, u.id]);
    groupMsg(g.id, 'system', null, `${u.name} left the group.`);
    tellGroup(g);
    return { ok: true };
  });
  route('POST', '/groups/:id/messages', async (c, [id]) => {
    const u = requireUser(c);
    const g = groupAccess(u, id!);
    const content = str(c.body, 'content', { max: 2000 });
    const k = classFor(g.class_id);
    if (u.role !== 'student') {
      groupMsg(g.id, 'teacher', u.id, content);
      tellGroup(g);
      return { messages: groupMessages(g.id, true) };
    }
    const members = groupMembers(g.id);
    const seen = new Set<string>();
    // Open work for anyone in the group counts: one member can't ask the facilitator to solve a classmate's homework.
    const questions = members.flatMap((m) => openQuestionsFor(m.id, g.class_id)).filter((q) => (seen.has(q.prompt) ? false : (seen.add(q.prompt), true)));
    const notes = classNotes(k.id);
    const policy: AiPolicy = { mode: 'tutor', maxMessages: 1000, blockedTopics: [], materials: notes.text, instructions: `Study group for ${k.name}.`, title: g.name };
    const flags = classifyStudentMessage(content, policy, questions);
    const capHit = dailyCapReached(u);
    const ask = !capHit && (c.body.askFacilitator === true || /@(facilitator|tutor|ai)\b/i.test(content));
    groupMsg(g.id, 'student', u.id, content, flags);
    if (flags.some((f) => f.kind === 'safety')) {
      raiseSafety(u, { classId: k.id, body: `A message in the study group "${g.name}" may show this student is at risk. Check in with them today.`, link: `group/${g.id}`, event: { groupId: g.id } });
    }
    if (ask) {
      const refusal = gate(flags, 'tutor');
      const first = (n: string) => n.split(' ')[0]!;
      const others = members.filter((m) => m.id !== u.id).map((m) => first(m.name));
      let reply: string;
      if (flags.some((f) => f.kind === 'safety')) reply = CARE_REPLY;
      else if (refusal) reply = `${refusal} Try asking the group how they would start it instead.`;
      else {
        const ai = schoolAi(u.school_id, 'study group', g.class_id);
        try {
          const history = groupMessages(g.id, false)
            .filter((m) => m.role === 'student' || m.role === 'facilitator')
            .slice(-20)
            .map((m) => (m.role === 'facilitator' ? { role: 'assistant' as const, content: m.content } : { role: 'user' as const, content: `${m.authorName}: ${m.content}` }));
          reply = await modelOr(ai, { system: facilitatorPrompt(k.name, notes.text, members.map((m) => m.name)), history }, () =>
            demoFacilitator(policy, content.replace(/@(facilitator|tutor|ai)\b/gi, '').trim(), flags, first(u.name), others),
          );
          reply = checkReply(reply, questions, 'tutor').text;
        } catch (e) {
          log(`AI error: ${e instanceof Error ? e.message : String(e)}`);
          reply = 'The facilitator is not available right now. Keep going together, and try again in a minute.';
        }
      }
      groupMsg(g.id, 'facilitator', null, reply);
    }
    for (const m of members) if (m.id !== u.id) notify(m.id, { kind: 'group', title: `${g.name}: new messages`, body: `${first2(u.name)}: ${content.slice(0, 80)}`, link: `group/${g.id}`, key: `group:${g.id}:${m.id}` });
    tellGroup(g);
    return { messages: groupMessages(g.id, false) };
  });
  const first2 = (n: string) => n.split(' ')[0]!;


  // ---------- AI cost controls ----------

  /** The school's limit on student AI messages per day, if any; returns the message to show once it is reached. */
  const dailyCapReached = (u: UserRow): string | null => {
    const cap = db.get<{ ai_daily_cap: number | null }>('SELECT ai_daily_cap FROM schools WHERE id = ?', [u.school_id])?.ai_daily_cap;
    if (cap === null || cap === undefined) return null;
    const tz = tzOf(u.id);
    const today = localDate(now(opts), tz);
    const since = new Date(Date.parse(now(opts)) - 36 * 36e5).toISOString();
    const n =
      db
        .all<{ created_at: string }>(
          `SELECT m.created_at FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.student_id = ? AND m.role = 'student' AND m.created_at >= ?
           UNION ALL SELECT created_at FROM group_messages WHERE author_id = ? AND role = 'student' AND created_at >= ? AND (content LIKE '%@facilitator%' OR content LIKE '%@tutor%')`,
          [u.id, since, u.id, since],
        )
        .filter((r) => localDate(r.created_at, tz) === today).length;
    return n >= cap ? `You've used today's ${cap} AI messages, the limit your school set. Keep going on your own; it resets tomorrow.` : null;
  };
  route('GET', '/school/ai-usage', (c): AiUsageView => {
    const u = requireAdmin(c);
    const month = monthKey(now(opts));
    const sc = db.get<{ ai_provider: string; ai_budget_cents: number | null; ai_daily_cap: number | null; ai_price_in: number | null; ai_price_out: number | null }>('SELECT * FROM schools WHERE id = ?', [u.school_id])!;
    const rows = db.all<{ feature: string; class_id: string | null; user_id: string | null; input_tokens: number; output_tokens: number; cost_cents: number; created_at: string }>(
      'SELECT feature, class_id, user_id, input_tokens, output_tokens, cost_cents, created_at FROM ai_usage WHERE school_id = ? AND created_at >= ?',
      [u.school_id, new Date(Date.parse(now(opts)) - 30 * 864e5).toISOString()],
    );
    const thisMonth = rows.filter((r) => monthKey(r.created_at) === month);
    const group = <K extends string | null>(key: (r: (typeof rows)[number]) => K) => {
      const m = new Map<K, { calls: number; cents: number }>();
      for (const r of thisMonth) {
        const g = m.get(key(r)) ?? { calls: 0, cents: 0 };
        g.calls++;
        g.cents += r.cost_cents;
        m.set(key(r), g);
      }
      return [...m.entries()].sort((a, b) => b[1].cents - a[1].cents || b[1].calls - a[1].calls);
    };
    const spent = thisMonth.reduce((t, r) => t + r.cost_cents, 0);
    const days: AiUsageView['byDay'] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.parse(now(opts)) - i * 864e5).toISOString().slice(0, 10);
      const day = rows.filter((r) => r.created_at.slice(0, 10) === d);
      days.push({ date: d, calls: day.length, cents: Math.round(day.reduce((t, r) => t + r.cost_cents, 0) * 100) / 100 });
    }
    const names = new Map(db.all<{ id: string; name: string; role: string }>('SELECT id, name, role FROM users WHERE school_id = ?', [u.school_id]).map((x) => [x.id, x]));
    return {
      month,
      provider: sc.ai_provider,
      spentCents: Math.round(spent * 100) / 100,
      budgetCents: sc.ai_budget_cents,
      dailyCap: sc.ai_daily_cap,
      priceIn: sc.ai_price_in,
      priceOut: sc.ai_price_out,
      overBudget: sc.ai_budget_cents !== null && spent >= sc.ai_budget_cents,
      calls: thisMonth.length,
      tokens: thisMonth.reduce((t, r) => t + r.input_tokens + r.output_tokens, 0),
      byFeature: group((r) => r.feature).map(([feature, g]) => ({ feature: feature ?? 'other', calls: g.calls, cents: Math.round(g.cents * 100) / 100 })),
      byClass: group((r) => r.class_id).map(([classId, g]) => ({ classId, name: classId ? (db.get<{ name: string }>('SELECT name FROM classes WHERE id = ?', [classId])?.name ?? 'Deleted class') : 'Not in a class', calls: g.calls, cents: Math.round(g.cents * 100) / 100 })),
      byDay: days,
      topStudents: group((r) => r.user_id)
        .filter(([id]) => id && names.get(id)?.role === 'student')
        .sort((a, b) => b[1].calls - a[1].calls)
        .slice(0, 6)
        .map(([id, g]) => ({ name: names.get(id!)!.name, calls: g.calls })),
    };
  });
  route('PUT', '/school/ai-limits', (c) => {
    const u = requireAdmin(c);
    const money = (v: unknown) => (v === null || v === '' || v === undefined ? null : Number(v));
    const budget = money(c.body.budgetDollars);
    const cap = money(c.body.dailyCap);
    const pin = money(c.body.priceIn);
    const pout = money(c.body.priceOut);
    for (const [label, v] of [['Budget', budget], ['Daily limit', cap], ['Input price', pin], ['Output price', pout]] as const)
      if (v !== null && (!Number.isFinite(v) || v < 0)) throw new HttpError(400, `${label} must be a positive number or blank.`);
    db.run('UPDATE schools SET ai_budget_cents = ?, ai_daily_cap = ?, ai_price_in = ?, ai_price_out = ? WHERE id = ?', [
      budget === null ? null : Math.round(budget * 100),
      cap === null ? null : Math.round(cap),
      pin,
      pout,
      u.school_id,
    ]);
    return { ok: true };
  });

  // ---------- school admin dashboard ----------

  route('GET', '/school/overview', (c): SchoolOverview => {
    const u = requireAdmin(c);
    const t = Date.parse(now(opts));
    const weekAgo = new Date(t - 7 * 864e5).toISOString();
    const monthAgo = new Date(t - 30 * 864e5).toISOString();
    const count = (sql: string, params: (string | number)[] = [u.school_id]) => Number(db.get<{ n: number }>(sql, params)?.n ?? 0);
    const classes = db.all<ClassRow & { teacher_name: string }>('SELECT k.*, t.name AS teacher_name FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.name', [u.school_id]);
    const out: SchoolOverview = {
      totals: {
        teachers: count("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''"),
        students: count("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role = 'student'"),
        classes: classes.length,
        parents: count("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role = 'parent'"),
        activeStudents7d: count(
          `SELECT COUNT(DISTINCT x.id) AS n FROM (
             SELECT s.student_id AS id FROM submissions s JOIN users us ON us.id = s.student_id WHERE us.school_id = ? AND s.started_at >= ?
             UNION SELECT a.student_id FROM ai_sessions a JOIN users ua ON ua.id = a.student_id WHERE ua.school_id = ? AND a.last_active_at >= ?
           ) x`,
          [u.school_id, weekAgo, u.school_id, weekAgo],
        ),
      },
      classes: [],
      teachers: [],
      ai: { days: [], flaggedPct: 0, kinds: [] },
      atRisk: [],
    };
    for (const k of classes) {
      const m = classMatrix(k.id);
      const all = m.students.flatMap((s2) => Object.values(m.cells[s2.id] ?? {}));
      const st = statsOf(all);
      out.classes.push({
        id: k.id,
        name: k.name,
        teacherName: k.teacher_name,
        students: m.students.length,
        average: st.average,
        aiAverage: st.aiAverage,
        missing: st.missing,
        flagged7d: count(
          "SELECT COUNT(*) AS n FROM ai_messages mm JOIN ai_sessions ss ON ss.id = mm.session_id WHERE ss.class_id = ? AND mm.role = 'student' AND mm.flags != '[]' AND mm.flags NOT LIKE '%off_topic%' AND mm.created_at >= ?",
          [k.id, weekAgo],
        ),
        posted30d: count("SELECT COUNT(*) AS n FROM assignments WHERE class_id = ? AND status = 'published' AND practice_for IS NULL AND published_at >= ?", [k.id, monthAgo]),
      });
      for (const s2 of m.students) {
        const ss = statsOf(Object.values(m.cells[s2.id] ?? {}));
        if ((ss.average !== null && ss.average < 60) || ss.missing >= 2) out.atRisk.push({ studentId: s2.id, name: s2.name, classId: k.id, className: k.name, average: ss.average, missing: ss.missing });
      }
    }
    out.atRisk.sort((a, b) => b.missing - a.missing || (a.average ?? 100) - (b.average ?? 100));
    for (const te of db.all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != '' ORDER BY name", [u.school_id])) {
      const mine = classes.filter((k) => k.teacher_id === te.id);
      out.teachers.push({
        id: te.id,
        name: te.name,
        classes: mine.length,
        posted30d: out.classes.filter((k) => mine.some((x) => x.id === k.id)).reduce((t2, k) => t2 + k.posted30d, 0),
        toGrade: mine.length
          ? count(
              `SELECT COUNT(*) AS n FROM grades g JOIN submissions s ON s.id = g.submission_id JOIN assignments a ON a.id = s.assignment_id WHERE a.class_id IN (${mine.map(() => '?').join(',')}) AND g.needs_review = 1 AND g.status != 'reviewed'`,
              mine.map((k) => k.id),
            )
          : 0,
        lastActive: mine.length ? (db.get<{ at: string | null }>(`SELECT MAX(created_at) AS at FROM assignments WHERE class_id IN (${mine.map(() => '?').join(',')})`, mine.map((k) => k.id))?.at ?? null) : null,
      });
    }
    const msgs = db.all<{ created_at: string; flags: string }>(
      "SELECT m.created_at, m.flags FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id JOIN users us ON us.id = s.student_id WHERE us.school_id = ? AND m.role = 'student' AND m.created_at >= ?",
      [u.school_id, new Date(t - 14 * 864e5).toISOString()],
    );
    const cheat = ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question'];
    const kinds = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(t - i * 864e5).toISOString().slice(0, 10);
      const day = msgs.filter((m) => m.created_at.slice(0, 10) === d);
      out.ai.days.push({ date: d, messages: day.length, flagged: day.filter((m) => (JSON.parse(m.flags) as Flag[]).some((f) => cheat.includes(f.kind))).length });
    }
    for (const m of msgs) for (const f of JSON.parse(m.flags) as Flag[]) if (cheat.includes(f.kind)) kinds.set(f.kind, (kinds.get(f.kind) ?? 0) + 1);
    const flagged = out.ai.days.reduce((t2, d) => t2 + d.flagged, 0);
    out.ai.flaggedPct = msgs.length ? Math.round((flagged / msgs.length) * 1000) / 10 : 0;
    out.ai.kinds = [...kinds.entries()].map(([kind, n]) => ({ kind, count: n })).sort((a, b) => b.count - a.count);
    return out;
  });

  // ---------- class list import ----------

  route('POST', '/classes/:id/roster/import', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const rows = parseRoster(str(c.body, 'csv', { max: 200_000 }));
    if (!rows.length) throw new HttpError(400, 'Paste a class list first: one student per line with a name and an email.');
    if (rows.length > 300) throw new HttpError(400, 'Import up to 300 students at a time.');
    const apply = c.body.apply === true;
    if (apply && c.body.confirm13 !== true) throw new HttpError(400, 'Confirm that every student on the list is 13 or older.');
    type Out = RosterRowOut;
    const mine = staffClassIds(u);
    const out = rows.map((r): Out => {
      if (r.error) return { ...r, status: 'error', password: null };
      const existing = db.get<UserRow>('SELECT * FROM users WHERE email = ?', [r.email]);
      if (existing && (existing.school_id !== k.school_id || existing.role !== 'student'))
        return { ...r, status: 'error', error: existing.school_id !== k.school_id ? 'Has an account at another school' : 'This email belongs to a staff or parent account', password: null };
      if (existing && isEnrolled(k.id, existing.id)) return { ...r, status: 'already', password: null };
      // Joining a class gives its teacher the student's marks and password resets, so it takes the student, the office, or a teacher they already have.
      if (existing && u.role !== 'admin' && !mine.some((x) => isEnrolled(x, existing.id)))
        return { ...r, status: 'error', error: `Already has an account. Ask them to join with the class code ${k.join_code}, or ask the office to add them`, password: null };
      if (existing) return { ...r, status: 'enroll', password: null };
      return { ...r, status: 'new', password: null };
    });
    if (!apply) return { rows: out, applied: false };
    db.tx(() => {
      for (const r of out) {
        if (r.status === 'error' || r.status === 'already') continue;
        let sid = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', [r.email])?.id;
        if (!sid) {
          sid = randomUUID();
          const pw = `${code(4)}-${code(4)}`.toLowerCase();
          r.password = pw;
          db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'student', ?, ?)", [sid, k.school_id, r.email, r.name, hashPassword(pw), now(opts)]);
        }
        enroll(k, sid);
        if (r.group) db.run('UPDATE enrollments SET grp = ? WHERE class_id = ? AND student_id = ?', [r.group, k.id, sid]);
      }
    });
    return { rows: out, applied: true };
  });

  // ---------- parents ----------

  route('POST', '/me/parent-code', (c) => {
    const u = requireStudent(c);
    const cd = code(8);
    db.run('INSERT INTO parent_codes (code, student_id, created_at) VALUES (?, ?, ?)', [cd, u.id, now(opts)]);
    return { code: cd, expiresAt: new Date(Date.parse(now(opts)) + 14 * 864e5).toISOString() };
  });
  route('GET', '/me/parents', (c) => {
    const u = requireStudent(c);
    return db.all<{ name: string; email: string; created_at: string }>('SELECT p.name, p.email, l.created_at FROM open_links l JOIN users p ON p.id = l.parent_id WHERE l.student_id = ? ORDER BY l.created_at', [u.id]);
  });
  const useParentCode = (raw: unknown) => {
    const cd = String(raw ?? '').trim().toUpperCase();
    const row = db.get<{ code: string; student_id: string; created_at: string; used_by: string | null }>('SELECT * FROM parent_codes WHERE code = ?', [cd]);
    if (!row) throw new HttpError(404, 'That parent code was not found. Ask your child to make a new one under My progress.');
    if (row.used_by) throw new HttpError(409, 'That code has already been used. Ask your child for a new one.');
    if (Date.parse(row.created_at) + 14 * 864e5 < Date.parse(now(opts))) throw new HttpError(410, 'That code has expired. Ask your child for a new one.');
    return row;
  };
  const linkParent = (parentId: string, row: { code: string; student_id: string }) => {
    const st = db.get<{ name: string; school_id: string; guardian_lock: number }>('SELECT name, school_id, guardian_lock FROM users WHERE id = ?', [row.student_id])!;
    db.run('INSERT OR IGNORE INTO parent_links (parent_id, student_id, created_at, access) VALUES (?, ?, ?, ?)', [parentId, row.student_id, now(opts), st.guardian_lock ? 'none' : 'full']);
    db.run('UPDATE parent_codes SET used_by = ?, used_at = ? WHERE code = ?', [parentId, now(opts), row.code]);
    const p = db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [parentId]);
    if (!db.get('SELECT 1 FROM open_links WHERE parent_id = ? AND student_id = ?', [parentId, row.student_id])) {
      for (const ad of db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [st.school_id]))
        notify(ad.id, { kind: 'parent', title: `${p?.name ?? 'Someone'} asked to follow ${st.name}`, body: 'They can’t see anything until you allow it under Manage school, then Families.', link: 'school/families' });
      return;
    }
    notify(row.student_id, { kind: 'parent', title: `${p?.name ?? 'A parent'} can now see your progress`, body: 'They see grades, due dates and a weekly summary. They can’t read your chats.', link: 'progress' });
  };
  route('POST', '/signup/parent', async (c) => {
    const row = useParentCode(c.body.code);
    const school = db.get<{ school_id: string }>('SELECT school_id FROM users WHERE id = ?', [row.student_id])!.school_id;
    const name = str(c.body, 'name');
    const email = emailOf(c.body);
    const hash = await hashPasswordAsync(str(c.body, 'password', { min: 8 }));
    useParentCode(c.body.code);
    if (db.get('SELECT 1 FROM users WHERE email = ?', [email])) throw new HttpError(409, 'That email already has an account. Sign in, then add your child with this code.');
    const id = randomUUID();
    db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'parent', ?, ?)", [id, school, email, name, hash, now(opts)]);
    linkParent(id, row);
    const u = db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id])!;
    return { token: issueToken(id), me: meOf(u) };
  });
  route('POST', '/parent/link', (c) => {
    const u = requireParent(c);
    const row = useParentCode(c.body.code);
    linkParent(u.id, row);
    return { ok: true, waiting: !db.get('SELECT 1 FROM open_links WHERE parent_id = ? AND student_id = ?', [u.id, row.student_id]) };
  });
  const childrenOf = (parentId: string) =>
    db.all<{ id: string; name: string }>('SELECT u.id, u.name FROM open_links l JOIN users u ON u.id = l.student_id WHERE l.parent_id = ? ORDER BY u.name', [parentId]);
  const childOf = (parentId: string, studentId: string) => {
    const ch = childrenOf(parentId).find((x) => x.id === studentId);
    if (!ch) throw new HttpError(403, 'You are not linked to this student.');
    return ch;
  };
  const childSummary = (studentId: string, name: string): ChildSummary => {
    const t = now(opts);
    const classes = db.all<ClassRow & { teacher_name: string }>(
      'SELECT k.*, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name',
      [studentId],
    );
    const p = progressFor(studentId);
    return {
      id: studentId,
      name,
      level: p.enabled ? p.level : null,
      streak: p.enabled ? p.streak : 0,
      classes: classes.map((k) => {
        const assignments = publishedIn(k.id);
        const cells = assignments.map((a) => ({ a, cell: cellFor(a, studentId) })).filter((x): x is { a: (typeof assignments)[number]; cell: Cell } => !!x.cell);
        const st = statsOf(cells.map((x) => x.cell));
        const recent = cells
          .filter((x) => x.cell.state === 'submitted' && x.cell.percent !== null && !x.cell.needsReview && x.cell.submissionId)
          .map((x) => {
            const g = db.get<{ teacher_comment: string; updated_at: string }>('SELECT teacher_comment, updated_at FROM grades WHERE submission_id = ?', [x.cell.submissionId!]);
            return { title: x.a.title, percent: x.cell.percent!, aiScore: x.cell.aiScore, comment: g?.teacher_comment ?? '', gradedAt: g?.updated_at ?? x.cell.submittedAt ?? t };
          })
          .sort((a, b) => b.gradedAt.localeCompare(a.gradedAt))
          .slice(0, 4);
        return {
          id: k.id,
          name: k.name,
          teacherName: k.teacher_name,
          average: st.average,
          aiAverage: st.aiAverage,
          missing: cells.filter((x) => x.cell.state === 'missing').map((x) => ({ title: x.a.title, dueAt: x.cell.dueAt })),
          upcoming: cells
            .filter((x) => x.cell.dueAt && x.cell.dueAt > t && x.cell.state !== 'submitted' && x.cell.state !== 'excused')
            .sort((a, b) => a.cell.dueAt!.localeCompare(b.cell.dueAt!))
            .slice(0, 4)
            .map((x) => ({ title: x.a.title, kind: x.a.kind, dueAt: x.cell.dueAt! })),
          recent,
          skills: learningMap(k.id, studentId, true).summary,
        };
      }),
    };
  };
  route('GET', '/parent/children', (c) => {
    const u = requireParent(c);
    return childrenOf(u.id).map((ch) => childSummary(ch.id, ch.name));
  });
  /** Monday (YYYY-MM-DD) of the week containing a date. */
  const mondayOf = (date: string) => {
    const d = new Date(`${date}T12:00:00Z`);
    return addDays(date, -((d.getUTCDay() + 6) % 7));
  };
  const digestFor = (parentId: string, studentId: string, weekOf: string): DigestView => {
    const ch = childOf(parentId, studentId);
    const tz = tzOf(parentId) === 'UTC' ? 'America/Toronto' : tzOf(parentId);
    const from = new Date(`${weekOf}T00:00:00Z`).toISOString();
    const to = new Date(Date.parse(from) + 7 * 864e5).toISOString();
    const nextTo = new Date(Date.parse(to) + 7 * 864e5).toISOString();
    const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz });
    const classes = db.all<ClassRow & { teacher_name: string }>(
      'SELECT k.*, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name',
      [studentId],
    );
    const cheat = ['answer_seeking', 'check_work', 'jailbreak', 'assigned_question'];
    const input: DigestInput = {
      studentName: ch.name,
      weekLabel: `week of ${new Date(`${weekOf}T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone: 'UTC' })}`,
      classes: classes.map((k) => {
        const assignments = publishedIn(k.id);
        const cells = assignments.map((a) => ({ a, cell: cellFor(a, studentId) })).filter((x): x is { a: (typeof assignments)[number]; cell: Cell } => !!x.cell);
        const msgs = db.all<{ flags: string }>(
          "SELECT m.flags FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id WHERE s.student_id = ? AND s.class_id = ? AND m.role = 'student' AND m.created_at >= ? AND m.created_at < ?",
          [studentId, k.id, from, to],
        );
        return {
          name: k.name,
          teacher: k.teacher_name,
          average: statsOf(cells.map((x) => x.cell)).average,
          graded: cells
            .filter((x) => x.cell.state === 'submitted' && x.cell.percent !== null && !x.cell.needsReview && x.cell.submissionId)
            .map((x) => ({ x, g: db.get<{ teacher_comment: string; updated_at: string }>('SELECT teacher_comment, updated_at FROM grades WHERE submission_id = ?', [x.cell.submissionId!]) }))
            .filter(({ g }) => g && g.updated_at >= from && g.updated_at < to)
            .map(({ x, g }) => ({ title: x.a.title, percent: x.cell.percent!, aiScore: x.cell.aiScore, comment: g!.teacher_comment })),
          turnedIn: cells.filter((x) => x.cell.submittedAt && x.cell.submittedAt >= from && x.cell.submittedAt < to).length,
          missing: cells.filter((x) => x.cell.state === 'missing').map((x) => x.a.title),
          upcoming: cells
            .filter((x) => x.cell.dueAt && x.cell.dueAt >= to && x.cell.dueAt < nextTo && x.cell.state !== 'submitted')
            .map((x) => ({ title: x.a.title, kind: x.a.kind, due: fmt(x.cell.dueAt!) })),
          aiAverage: null,
          honestQuestions: msgs.filter((m) => !(JSON.parse(m.flags) as Flag[]).some((f) => cheat.includes(f.kind))).length,
          answerRequests: msgs.filter((m) => (JSON.parse(m.flags) as Flag[]).some((f) => cheat.includes(f.kind))).length,
        };
      }),
      streak: progressFor(studentId).streak,
      badges: db
        .all<{ title: string }>("SELECT title FROM notifications WHERE user_id = ? AND kind = 'badge' AND created_at >= ? AND created_at < ?", [studentId, from, to])
        .map((r) => r.title.replace(/^Badge earned: /, '')),
    };
    const d = buildDigest(input);
    const view: DigestView = { studentId, studentName: ch.name, weekOf, ...d };
    db.run('INSERT INTO digests (id, parent_id, student_id, week_of, body, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(parent_id, student_id, week_of) DO UPDATE SET body = excluded.body, created_at = excluded.created_at', [
      randomUUID(),
      parentId,
      studentId,
      weekOf,
      JSON.stringify(view),
      now(opts),
    ]);
    return view;
  };
  route('GET', '/parent/digest/:sid', async (c, [sid]) => {
    const u = requireParent(c);
    const tz = tzOf(u.id) === 'UTC' ? 'America/Toronto' : tzOf(u.id);
    const week = c.url.searchParams.get('week');
    const weekOf = week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? mondayOf(week) : mondayOf(localDate(now(opts), tz));
    const d = digestFor(u.id, sid!, weekOf);
    return c.url.searchParams.get('lang') === 'en' ? { ...d, language: 'en', translatedBy: 'none' } : translateDigest(u, d);
  });
  route('PUT', '/parent/settings', (c) => {
    const u = requireParent(c);
    db.run('UPDATE users SET digest_email = ? WHERE id = ?', [c.body.digestEmail === false ? 0 : 1, u.id]);
    return { ok: true };
  });
  route('GET', '/parent/settings', (c) => {
    const u = requireParent(c);
    return { digestEmail: !!db.get<{ digest_email: number }>('SELECT digest_email FROM users WHERE id = ?', [u.id])?.digest_email };
  });
  /** Fridays from 4 PM (parent's time): this week's summary arrives once per child. */
  const tickDigests = () => {
    for (const l of db.all<{ parent_id: string; student_id: string; name: string }>('SELECT l.parent_id, l.student_id, u.name FROM open_links l JOIN users u ON u.id = l.student_id')) {
      const tz = tzOf(l.parent_id) === 'UTC' ? 'America/Toronto' : tzOf(l.parent_id);
      const local = new Date(new Date(now(opts)).toLocaleString('en-US', { timeZone: tz }));
      if (local.getDay() !== 5 || local.getHours() < 16) continue;
      const weekOf = mondayOf(localDate(now(opts), tz));
      if (db.get('SELECT 1 FROM notifications WHERE user_id = ? AND dedupe_key = ?', [l.parent_id, `digest:${l.student_id}:${weekOf}`])) continue;
      const lang = db.get<{ language: string }>('SELECT language FROM users WHERE id = ?', [l.parent_id])?.language ?? 'en';
      const d = translateDigestBuiltIn(digestFor(l.parent_id, l.student_id, weekOf), lang) ?? digestFor(l.parent_id, l.student_id, weekOf);
      notifyOnce(l.parent_id, { kind: 'digest', title: d.subject, body: d.headline, link: `parent/${l.student_id}/digest`, key: `digest:${l.student_id}:${weekOf}` });
    }
  };

  // ---------- sign in with Google or Microsoft ----------

  const ssoEnabled = () => ({
    google: !!opts.sso?.google || !!opts.sso?.demo,
    microsoft: !!opts.sso?.microsoft || !!opts.sso?.demo,
  });
  route('GET', '/auth/providers', () => ({ ...ssoEnabled(), demo: !!opts.sso?.demo || !!opts.publicDemo, ...(opts.publicDemo ? { publicDemo: true } : {}), ...(opts.schoolCode ? { schoolCode: true } : {}) }));
  route('GET', '/school/sign-in', (c) => {
    const u = requireAdmin(c);
    const sc = db.get<{ sso_google: number; sso_microsoft: number; sso_domain: string }>('SELECT sso_google, sso_microsoft, sso_domain FROM schools WHERE id = ?', [u.school_id])!;
    return { available: ssoEnabled(), demo: !!opts.sso?.demo && !opts.sso?.google && !opts.sso?.microsoft, google: !!sc.sso_google, microsoft: !!sc.sso_microsoft, domain: sc.sso_domain };
  });
  route('PUT', '/school/sign-in', (c) => {
    const u = requireAdmin(c);
    const domain = String(c.body.domain ?? '').trim().toLowerCase().replace(/^@/, '');
    if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new HttpError(400, 'Enter a domain like myschool.ca, or leave it blank.');
    db.run('UPDATE schools SET sso_google = ?, sso_microsoft = ?, sso_domain = ? WHERE id = ?', [c.body.google === false ? 0 : 1, c.body.microsoft === false ? 0 : 1, domain, u.school_id]);
    return { ok: true };
  });
  /** Finds the TeachAID account for an email a provider vouched for, under the school's sign-in rules. */
  const ssoUser = (provider: 'google' | 'microsoft', email: string): { user: UserRow } | { error: string } => {
    const u = db.get<UserRow>('SELECT * FROM users WHERE email = ?', [email.toLowerCase()]);
    if (!u) return { error: `There is no TeachAID account for ${email}. Ask your teacher to add you to their class list.` };
    if (!u.password_hash) return { error: 'This account was closed by the school. Ask the office if that is wrong.' };
    const sc = db.get<{ sso_google: number; sso_microsoft: number; sso_domain: string }>('SELECT sso_google, sso_microsoft, sso_domain FROM schools WHERE id = ?', [u.school_id])!;
    if (!(provider === 'google' ? sc.sso_google : sc.sso_microsoft)) return { error: `Your school has turned off signing in with ${SSO_PROVIDERS[provider].label}.` };
    if (sc.sso_domain && !email.toLowerCase().endsWith(`@${sc.sso_domain}`)) return { error: `Your school only allows ${SSO_PROVIDERS[provider].label} accounts ending in @${sc.sso_domain}.` };
    return { user: u };
  };
  const ssoFinish = (res: http.ServerResponse, out: { user: UserRow } | { error: string }) => {
    const target = 'error' in out ? `/#/sso-error/${encodeURIComponent(out.error)}` : `/#/sso/${issueToken(out.user.id)}`;
    res.writeHead(302, { location: target }).end();
  };
  const publicUrl = (req: http.IncomingMessage) => opts.sso?.publicUrl ?? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host ?? 'localhost'}`;
  const esc = (x: string) => x.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  /** Raw (non-JSON) routes for the sign-in redirects. Returns true when it handled the request. */
  const handleSso = async (req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> => {
    const m = url.pathname.match(/^\/api\/auth\/(google|microsoft)\/(start|callback|demo)$/);
    if (!m || req.method !== 'GET') return false;
    const provider = m[1] as 'google' | 'microsoft';
    const step = m[2]!;
    const cfg = opts.sso?.[provider];
    const p = SSO_PROVIDERS[provider];
    if (step === 'start') {
      const state = randomBytes(16).toString('hex');
      db.run('INSERT INTO sso_states (state, provider, created_at) VALUES (?, ?, ?)', [state, provider, now(opts)]);
      if (!cfg) {
        if (!opts.sso?.demo) return res.writeHead(404).end('Not set up.'), true;
        return res.writeHead(302, { location: `/api/auth/${provider}/demo?state=${state}` }).end(), true;
      }
      const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: `${publicUrl(req)}/api/auth/${provider}/callback`, response_type: 'code', scope: p.scope, state, prompt: 'select_account' });
      return res.writeHead(302, { location: `${p.authorizeUrl}?${q}` }).end(), true;
    }
    const state = url.searchParams.get('state') ?? '';
    const st = db.get<{ provider: string; created_at: string }>('SELECT provider, created_at FROM sso_states WHERE state = ?', [state]);
    if (!st || st.provider !== provider || Date.parse(st.created_at) + 10 * 60_000 < Date.parse(now(opts))) {
      ssoFinish(res, { error: 'That sign-in link expired. Please try again.' });
      return true;
    }
    if (step === 'demo') {
      if (!opts.sso?.demo || cfg) return res.writeHead(404).end(), true;
      const pick = url.searchParams.get('email');
      if (pick) {
        db.run('DELETE FROM sso_states WHERE state = ?', [state]);
        ssoFinish(res, ssoUser(provider, pick));
        return true;
      }
      // A stand-in for the provider's account picker, so the flow can be shown without real OAuth credentials.
      const people = db.all<{ name: string; email: string; role: string }>("SELECT name, email, role FROM users WHERE email LIKE '%@demo.teachaid' AND role != 'parent' ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'teacher' THEN 1 ELSE 2 END, name LIMIT 6");
      const items = people
        .map((x) => `<a class="acct" href="/api/auth/${provider}/demo?state=${state}&email=${encodeURIComponent(x.email)}"><span class="av">${esc(x.name[0] ?? '?')}</span><span><b>${esc(x.name)}</b><br>${esc(x.email)}</span></a>`)
        .join('');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta charset="utf-8"><title>Choose an account</title>
<style>body{font-family:system-ui,sans-serif;background:#f1f3f6;margin:0;display:grid;place-items:center;min-height:100vh}.box{background:#fff;border-radius:14px;padding:32px 36px;width:420px;box-shadow:0 8px 30px rgba(0,0,0,.08)}h1{font-size:22px;margin:0 0 4px}.sub{color:#555;margin:0 0 20px}.note{font-size:12px;color:#777;background:#f6f6f6;border-radius:8px;padding:8px 10px;margin-bottom:16px}.acct{display:flex;gap:12px;align-items:center;padding:10px;border-top:1px solid #eee;color:#222;text-decoration:none;font-size:14px;line-height:1.35}.acct:hover{background:#f7f9ff}.av{width:34px;height:34px;border-radius:50%;background:#4b5bdc;color:#fff;display:grid;place-items:center;font-weight:600}</style>
<div class="box"><h1>Choose an account</h1><p class="sub">to continue to TeachAID with your ${p.label} school account</p><div class="note">Demo sign-in. With real ${p.label} credentials set up, this is ${p.label}'s own sign-in page.</div>${items}</div>`);
      return true;
    }
    // callback from the real provider
    db.run('DELETE FROM sso_states WHERE state = ?', [state]);
    if (!cfg) return res.writeHead(404).end(), true;
    try {
      const tok = await fetch(p.tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: url.searchParams.get('code') ?? '', client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: `${publicUrl(req)}/api/auth/${provider}/callback`, grant_type: 'authorization_code' }),
      }).then((r) => r.json() as Promise<{ access_token?: string }>);
      if (!tok.access_token) throw new Error('No access token');
      const info = await fetch(p.userinfoUrl, { headers: { authorization: `Bearer ${tok.access_token}` } }).then((r) => r.json() as Promise<{ email?: string; email_verified?: boolean; preferred_username?: string }>);
      const email = info.email ?? info.preferred_username;
      if (!email || info.email_verified === false) throw new Error('No verified email');
      ssoFinish(res, ssoUser(provider, email));
    } catch (e) {
      log(`sso ${provider} failed: ${e instanceof Error ? e.message : String(e)}`);
      ssoFinish(res, { error: `Signing in with ${p.label} didn't work. Try again, or use your TeachAID password.` });
    }
    return true;
  };

  // ---------- marks, report cards and rubrics ----------

  const schoolScale = (schoolId: string) => {
    const v = db.get<{ grade_scale: string }>('SELECT grade_scale FROM schools WHERE id = ?', [schoolId])?.grade_scale;
    return isScale(v) ? v : 'percent';
  };
  const termsOf = (schoolId: string): Term[] =>
    db.all<{ id: string; name: string; starts_on: string; ends_on: string }>('SELECT * FROM terms WHERE school_id = ? ORDER BY starts_on', [schoolId]).map((t) => ({ id: t.id, name: t.name, startsOn: t.starts_on, endsOn: t.ends_on }));
  /** The term containing today, else the most recent one that started. */
  const pickTerm = (terms: Term[], id: string | null): Term | null => {
    if (id) return terms.find((t) => t.id === id) ?? null;
    const today = now(opts).slice(0, 10);
    return terms.find((t) => t.startsOn <= today && today <= t.endsOn) ?? [...terms].reverse().find((t) => t.startsOn <= today) ?? terms[0] ?? null;
  };
  const inTerm = (iso: string | null, t: Term | null) => !t || !iso || (iso.slice(0, 10) >= t.startsOn && iso.slice(0, 10) <= t.endsOn);
  /** Graded, non-practice work for one student in a term, plus missing and late counts. */
  const termWork = (classId: string, studentId: string, t: Term | null) => {
    const items: TermItem[] = [];
    let missing = 0;
    let late = 0;
    let completed = 0;
    for (const a of publishedIn(classId).filter((x) => x.kind !== 'practice')) {
      const cell = cellFor(a, studentId);
      if (!cell || !inTerm(cell.dueAt ?? cell.submittedAt, t)) continue;
      if (cell.state === 'missing') missing++;
      if (cell.late) late++;
      if (cell.state !== 'submitted' || cell.needsReview || !cell.submissionId) continue;
      const g = gradeOf(cell.submissionId);
      if (!g) continue;
      completed++;
      items.push({ finalPercent: g.finalPercent, aiScore: g.aiScore, detail: g.workDetail, questions: JSON.parse(assignmentRow(a.id).questions) as Question[] });
    }
    return { items, missing, late, completed };
  };
  const markFor = (classId: string, studentId: string, t: Term | null) => {
    const k = classFor(classId);
    const cats = parseCategories(k.mark_categories);
    const w = termWork(classId, studentId, t);
    const tm = termMark(w.items, cats);
    // Missing work counts as zero once it's due, the same rule as the gradebook.
    const calculated = tm.percent === null ? (w.missing ? 0 : null) : (tm.percent * w.items.length) / (w.items.length + w.missing);
    const ov = t ? db.get<{ percent: number; note: string }>('SELECT percent, note FROM term_overrides WHERE class_id = ? AND student_id = ? AND term_id = ?', [classId, studentId, t.id]) : undefined;
    return { tm, calculated, override: ov?.percent ?? null, note: ov?.note ?? '', percent: ov?.percent ?? calculated, ...w };
  };

  route('GET', '/school/marks', (c) => {
    const u = requireStaff(c);
    return { scale: schoolScale(u.school_id), scales: SCALE_LABELS, terms: termsOf(u.school_id) };
  });
  route('PUT', '/school/marks', (c) => {
    const u = requireAdmin(c);
    if (c.body.scale !== undefined) {
      if (!isScale(c.body.scale)) throw new HttpError(400, 'Pick percentages, letter grades or achievement levels.');
      db.run('UPDATE schools SET grade_scale = ? WHERE id = ?', [c.body.scale, u.school_id]);
    }
    if (Array.isArray(c.body.terms)) {
      const terms = (c.body.terms as Row[]).slice(0, 8).map((t) => {
        const name = str(t, 'name', { max: 60 });
        const startsOn = String(t.startsOn ?? '');
        const endsOn = String(t.endsOn ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < startsOn) throw new HttpError(400, `${name}: give a start and end date, with the end after the start.`);
        return { id: typeof t.id === 'string' && t.id ? t.id : randomUUID(), name, startsOn, endsOn };
      });
      db.tx(() => {
        const keep = terms.map((t) => t.id);
        for (const old of termsOf(u.school_id)) if (!keep.includes(old.id)) db.run('DELETE FROM terms WHERE id = ?', [old.id]);
        for (const t of terms)
          db.run('INSERT INTO terms (id, school_id, name, starts_on, ends_on) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, starts_on = excluded.starts_on, ends_on = excluded.ends_on', [
            t.id,
            u.school_id,
            t.name,
            t.startsOn,
            t.endsOn,
          ]);
      });
    }
    return { ok: true };
  });
  route('PUT', '/classes/:id/categories', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const cats = c.body.useDefault === true ? DEFAULT_CATEGORIES : cleanCategories(c.body.categories);
    db.run('UPDATE classes SET mark_categories = ? WHERE id = ?', [cats.length ? JSON.stringify(cats) : '', k.id]);
    return { categories: cats };
  });
  route('GET', '/classes/:id/marks', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const terms = termsOf(k.school_id);
    const t = pickTerm(terms, c.url.searchParams.get('term'));
    const scale = schoolScale(k.school_id);
    const out: ClassMarks = {
      term: t,
      terms,
      scale,
      categories: parseCategories(k.mark_categories),
      released: t ? (db.get<{ released_at: string }>('SELECT released_at FROM term_releases WHERE class_id = ? AND term_id = ?', [k.id, t.id])?.released_at ?? null) : null,
      students: studentsIn(k.id).map((s) => {
        const m = markFor(k.id, s.id, t);
        return {
          id: s.id,
          name: s.name,
          calculated: m.calculated === null ? null : Math.round(m.calculated * 10) / 10,
          override: m.override,
          note: m.note,
          percent: m.percent === null ? null : Math.round(m.percent * 10) / 10,
          display: formatMark(m.percent, scale, scale !== 'percent'),
          byCategory: m.tm.byCategory.map((b) => ({ ...b, percent: b.percent === null ? null : Math.round(b.percent * 10) / 10 })),
          aiAverage: m.tm.aiAverage === null ? null : Math.round(m.tm.aiAverage),
          graded: m.items.length,
          missing: m.missing,
        };
      }),
    };
    return out;
  });
  route('PUT', '/classes/:id/marks/:sid', (c, [id, sid]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    if (!isEnrolled(k.id, sid!)) throw new HttpError(404, 'Student not in this class.');
    const termId = str(c.body, 'termId');
    if (!termsOf(k.school_id).some((t) => t.id === termId)) throw new HttpError(404, 'Term not found.');
    if (c.body.percent === null || c.body.percent === '') {
      db.run('DELETE FROM term_overrides WHERE class_id = ? AND student_id = ? AND term_id = ?', [k.id, sid!, termId]);
      return { ok: true };
    }
    const p = num(c.body, 'percent', null, 0, 100);
    db.run(
      'INSERT INTO term_overrides (class_id, student_id, term_id, percent, note, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(class_id, student_id, term_id) DO UPDATE SET percent = excluded.percent, note = excluded.note, updated_at = excluded.updated_at',
      [k.id, sid!, termId, p, str(c.body, 'note', { optional: true, max: 300 }), now(opts)],
    );
    return { ok: true };
  });
  route('POST', '/classes/:id/report-cards/release', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const t = termsOf(k.school_id).find((x) => x.id === str(c.body, 'termId'));
    if (!t) throw new HttpError(404, 'Term not found.');
    if (c.body.release === false) {
      db.run('DELETE FROM term_releases WHERE class_id = ? AND term_id = ?', [k.id, t.id]);
      return { ok: true };
    }
    db.run('INSERT OR IGNORE INTO term_releases (class_id, term_id, released_at) VALUES (?, ?, ?)', [k.id, t.id, now(opts)]);
    for (const s of studentsIn(k.id)) {
      notifyOnce(s.id, { kind: 'report', title: `${t.name} report card: ${k.name} mark is ready`, body: 'Open it from My progress.', link: `report-card/${t.id}`, key: `report:${t.id}:${k.id}` });
      for (const p of db.all<{ parent_id: string }>('SELECT parent_id FROM open_links WHERE student_id = ?', [s.id]))
        notifyOnce(p.parent_id, { kind: 'report', title: `${s.name.split(' ')[0]}'s ${t.name} report card: ${k.name}`, body: 'The mark for this class is ready.', link: `report-card/${t.id}/${s.id}`, key: `report:${t.id}:${k.id}:${s.id}` });
    }
    return { ok: true };
  });
  route('GET', '/report-cards/:tid/:sid', (c, [tid, sid]) => {
    const u = requireUser(c);
    const student = db.get<UserRow>("SELECT * FROM users WHERE id = ? AND role = 'student'", [sid!]);
    if (!student) throw new HttpError(404, 'Student not found.');
    // A whole report card is for the office and the student's own teachers, not everyone on staff.
    const staff = u.school_id === student.school_id && (u.role === 'admin' || (u.role === 'teacher' && staffClassIds(u).some((k) => isEnrolled(k, student.id))));
    const allowed = staff || u.id === student.id || (u.role === 'parent' && !!db.get('SELECT 1 FROM open_links WHERE parent_id = ? AND student_id = ?', [u.id, student.id]));
    if (!allowed) throw new HttpError(403, 'You can’t see this report card.');
    const t = termsOf(student.school_id).find((x) => x.id === tid);
    if (!t) throw new HttpError(404, 'Term not found.');
    const scale = schoolScale(student.school_id);
    const classes = db.all<ClassRow & { teacher_name: string }>(
      'SELECT k.*, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name',
      [student.id],
    ).filter((k) => staff || db.get('SELECT 1 FROM term_releases WHERE class_id = ? AND term_id = ?', [k.id, t.id]));
    const card: ReportCard = {
      school: db.get<{ name: string }>('SELECT name FROM schools WHERE id = ?', [student.school_id])!.name,
      student: { id: student.id, name: student.name },
      term: t,
      scale,
      issuedOn: now(opts).slice(0, 10),
      classes: classes.map((k) => {
        const m = markFor(k.id, student.id, t);
        return {
          id: k.id,
          name: k.name,
          teacherName: k.teacher_name,
          mark: formatMark(m.percent, scale, scale !== 'percent'),
          percent: m.percent === null ? null : Math.round(m.percent),
          byCategory: m.tm.byCategory.filter((b) => b.id !== 'other').map((b) => ({ name: b.name, mark: formatMark(b.percent, scale) })),
          aiSkill: m.tm.aiAverage === null ? '–' : `${Math.round(m.tm.aiAverage)}/100`,
          completed: m.completed,
          missing: m.missing,
          late: m.late,
          absences: attendanceOf(k.id, student.id, t.startsOn, t.endsOn).absent,
          lateArrivals: attendanceOf(k.id, student.id, t.startsOn, t.endsOn).late,
        };
      }),
    };
    return card;
  });
  route('GET', '/me/report-cards', (c) => {
    const u = requireStudent(c);
    return termsOf(u.school_id).filter((t) => db.get('SELECT 1 FROM term_releases r JOIN enrollments e ON e.class_id = r.class_id WHERE r.term_id = ? AND e.student_id = ?', [t.id, u.id]));
  });
  route('GET', '/parent/report-cards/:sid', (c, [sid]) => {
    const u = requireParent(c);
    childOf(u.id, sid!);
    const sc = db.get<{ school_id: string }>('SELECT school_id FROM users WHERE id = ?', [sid!])!.school_id;
    return termsOf(sc).filter((t) => db.get('SELECT 1 FROM term_releases r JOIN enrollments e ON e.class_id = r.class_id WHERE r.term_id = ? AND e.student_id = ?', [t.id, sid!]));
  });

  type RubricRow = { id: string; school_id: string; owner_id: string; title: string; criteria: string; created_at: string };
  const rubricRow = (id: string): (Rubric & { schoolId: string }) | null => {
    const r = db.get<RubricRow & { owner_name: string }>('SELECT r.*, u.name AS owner_name FROM rubrics r JOIN users u ON u.id = r.owner_id WHERE r.id = ?', [id]);
    return r ? { id: r.id, title: r.title, criteria: JSON.parse(r.criteria) as Rubric['criteria'], ownerName: r.owner_name, mine: false, schoolId: r.school_id } : null;
  };
  route('GET', '/rubrics', (c) => {
    const u = requireUser(c);
    return db
      .all<RubricRow & { owner_name: string }>('SELECT r.*, u.name AS owner_name FROM rubrics r JOIN users u ON u.id = r.owner_id WHERE r.school_id = ? ORDER BY r.title', [u.school_id])
      .map((r): Rubric => ({ id: r.id, title: r.title, criteria: JSON.parse(r.criteria) as Rubric['criteria'], ownerName: r.owner_name, mine: r.owner_id === u.id }));
  });
  const saveRubric = (c: Ctx, id: string | null) => {
    const u = requireStaff(c);
    const r = cleanRubric(c.body);
    if (!r.title) throw new HttpError(400, 'Give the rubric a title.');
    if (!r.criteria.length) throw new HttpError(400, 'Add at least one criterion.');
    if (id) {
      const old = db.get<RubricRow>('SELECT * FROM rubrics WHERE id = ?', [id]);
      if (!old || old.school_id !== u.school_id) throw new HttpError(404, 'Rubric not found.');
      if (old.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the teacher who made this rubric can change it. Make a copy instead.');
      db.run('UPDATE rubrics SET title = ?, criteria = ? WHERE id = ?', [r.title, JSON.stringify(r.criteria), id]);
      return { id };
    }
    const nid = randomUUID();
    db.run('INSERT INTO rubrics (id, school_id, owner_id, title, criteria, created_at) VALUES (?, ?, ?, ?, ?, ?)', [nid, u.school_id, u.id, r.title, JSON.stringify(r.criteria), now(opts)]);
    return { id: nid };
  };
  route('POST', '/rubrics', (c) => saveRubric(c, null));
  route('PUT', '/rubrics/:id', (c, [id]) => saveRubric(c, id!));
  route('DELETE', '/rubrics/:id', (c, [id]) => {
    const u = requireStaff(c);
    const old = db.get<RubricRow>('SELECT * FROM rubrics WHERE id = ?', [id!]);
    if (!old || old.school_id !== u.school_id) throw new HttpError(404, 'Rubric not found.');
    if (old.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the teacher who made this rubric can delete it.');
    db.run('DELETE FROM rubrics WHERE id = ?', [id!]);
    return { ok: true };
  });
  /** Suggests a level for each rubric row. Uses the school's model when it has one, otherwise the key-idea check. */
  route('GET', '/submissions/:id/rubric-suggestions', async (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<{ id: string; assignment_id: string; answers: string; student_id: string }>('SELECT id, assignment_id, answers, student_id FROM submissions WHERE id = ?', [id!]);
    if (!s) throw new HttpError(404, 'Submission not found.');
    const a = assignmentRow(s.assignment_id);
    teacherClass(u, a.class_id);
    const q = questionsOf(a, s.student_id).find((x) => x.id === c.url.searchParams.get('question'));
    if (!q?.rubricId) throw new HttpError(400, 'That question has no rubric.');
    const rb = rubricRow(q.rubricId);
    if (!rb) throw new HttpError(404, 'Rubric not found.');
    const answer = (JSON.parse(s.answers) as Record<string, string>)[q.id] ?? '';
    const ai = schoolAi(u.school_id, 'grading');
    if (ai.provider !== 'demo') {
      const text = await callModel(ai, {
        system:
          'You help a secondary-school teacher grade a written answer with a rubric. For each criterion pick the level (1 to 4) whose descriptor fits best. Reply with JSON only: {"levels": {"<criterion id>": {"level": 1-4, "why": "one short sentence quoting the answer"}}}.',
        history: [
          {
            role: 'user',
            content: `Question: ${q.prompt}\nModel answer or key ideas: ${q.answer}\nRubric:\n${rb.criteria.map((cr) => `${cr.id} (${cr.name}): ${cr.levels.map((l, i) => `level ${i + 1}: ${l}`).join(' | ')}`).join('\n')}\nStudent answer: ${answer}`,
          },
        ],
      }).catch(() => '');
      const m = text.match(/\{[\s\S]*\}/);
      try {
        const j = m ? (JSON.parse(m[0]) as { levels?: Record<string, { level?: number; why?: string }> }) : null;
        if (j?.levels)
          return Object.fromEntries(
            rb.criteria.map((cr) => [cr.id, { level: Math.max(1, Math.min(4, Math.round(Number(j.levels![cr.id]?.level) || 2))), why: String(j.levels![cr.id]?.why ?? '').slice(0, 300) }]),
          );
      } catch {
        // fall back below
      }
    }
    const base = await suggestGrade(u.school_id, q, answer);
    const fraction = q.points ? base.earned / q.points : 0;
    const words = answer.trim().split(/\s+/).filter(Boolean).length;
    return Object.fromEntries(
      rb.criteria.map((cr) => {
        const lower = cr.name.toLowerCase();
        // Communication-type rows lean on length and structure; the others on the key ideas covered.
        const f = /commun|organ|clar|writing|present/.test(lower) ? Math.min(1, words / 80) * 0.6 + fraction * 0.4 : fraction;
        const level = Math.max(1, Math.min(4, Math.round(1 + f * 3)));
        return [cr.id, { level, why: /commun|organ|clar|writing|present/.test(lower) ? `${words} words; ${level >= 3 ? 'clearly organized' : 'needs more structure and detail'}.` : base.note }];
      }),
    );
  });

  // ---------- daily classroom: timetable, attendance, lessons, messages, co-teaching ----------

  const localTz = (userId: string) => (tzOf(userId) === 'UTC' ? 'America/Toronto' : tzOf(userId));
  const todayOf = (userId: string) => localDate(now(opts), localTz(userId));
  const isDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const isTime = (t: unknown): t is string => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t);
  type PeriodRow = { id: string; class_id: string; weekday: number; starts: string; ends: string; room: string };

  route('GET', '/classes/:id/periods', (c, [id]) => {
    memberClass(requireUser(c), id!);
    return db.all<PeriodRow>('SELECT * FROM class_periods WHERE class_id = ? ORDER BY weekday, starts', [id!]).map((p) => ({ weekday: p.weekday, starts: p.starts, ends: p.ends, room: p.room }));
  });
  route('PUT', '/classes/:id/periods', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    const list = Array.isArray(c.body.periods) ? (c.body.periods as Row[]).slice(0, 20) : [];
    const clean = list.map((p) => {
      const weekday = Number(p.weekday);
      if (!(weekday >= 1 && weekday <= (schoolDates.cycleOf(k.school_id).days || 7)) || !isTime(p.starts) || !isTime(p.ends) || p.ends <= p.starts) throw new HttpError(400, 'Each period needs a day, a start time and a later end time.');
      return { weekday, starts: p.starts, ends: p.ends, room: String(p.room ?? '').trim().slice(0, 30) };
    });
    db.tx(() => {
      db.run('DELETE FROM class_periods WHERE class_id = ?', [k.id]);
      for (const p of clean) db.run('INSERT INTO class_periods (id, class_id, weekday, starts, ends, room) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), k.id, p.weekday, p.starts, p.ends, p.room]);
    });
    return { ok: true };
  });

  type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';
  const STATUSES: AttendanceStatus[] = ['present', 'late', 'absent', 'excused'];
  route('GET', '/classes/:id/attendance', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const date = isDate(c.url.searchParams.get('date')) ? c.url.searchParams.get('date')! : todayOf(u.id);
    const marks = new Map(db.all<{ student_id: string; status: AttendanceStatus; note: string }>('SELECT student_id, status, note FROM attendance WHERE class_id = ? AND date = ?', [k.id, date]).map((r) => [r.student_id, r]));
    const period = schoolDates.meetingsOn(k.id, date)[0];
    const reasonOf = (sid: string, day: string) => {
      const r = families.reportedOn(sid, day);
      return r ? (REASONS[r.reason] ?? 'Away') : null;
    };
    return {
      date,
      period: period ? { starts: period.starts, ends: period.ends, room: period.room } : null,
      taken: marks.size > 0,
      students: studentsIn(k.id).map((s) => ({ id: s.id, name: s.name, status: marks.get(s.id)?.status ?? null, note: marks.get(s.id)?.note ?? '', reported: reasonOf(s.id, date) })),
    };
  });
  route('PUT', '/classes/:id/attendance', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const date = isDate(c.body.date) ? c.body.date : todayOf(u.id);
    const marks = (c.body.marks ?? {}) as Record<string, { status?: unknown; note?: unknown }>;
    const roster = studentsIn(k.id);
    const absent: string[] = [];
    db.tx(() => {
      for (const s of roster) {
        const m = marks[s.id];
        const status = (STATUSES as unknown[]).includes(m?.status) ? (m!.status as AttendanceStatus) : 'present';
        const prev = db.get<{ status: string }>('SELECT status FROM attendance WHERE class_id = ? AND student_id = ? AND date = ?', [k.id, s.id, date]);
        db.run(
          'INSERT INTO attendance (class_id, student_id, date, status, note, marked_by, marked_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(class_id, student_id, date) DO UPDATE SET status = excluded.status, note = excluded.note, marked_by = excluded.marked_by, marked_at = excluded.marked_at',
          [k.id, s.id, date, status, String(m?.note ?? '').slice(0, 200), u.id, now(opts)],
        );
        if (status === 'absent') {
          absent.push(s.name);
          // The family already told us, so telling them back is noise.
          if (prev?.status !== 'absent' && !families.reportedOn(s.id, date))
            for (const p of db.all<{ parent_id: string }>('SELECT parent_id FROM open_links WHERE student_id = ?', [s.id]))
              notifyOnce(p.parent_id, {
                kind: 'absence',
                title: `${s.name.split(' ')[0]} was marked absent from ${k.name}`,
                body: `${new Date(`${date}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}. If this is a mistake or you already called the school, you can ignore this.`,
                link: `parent/${s.id}`,
                key: `absent:${k.id}:${s.id}:${date}`,
              });
        }
      }
    });
    if (absent.length)
      for (const ad of db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != '' AND id != ?", [k.school_id, u.id]))
        notify(ad.id, { kind: 'absence', title: `${k.name}: ${absent.length} absent`, body: absent.join(', '), link: 'school/attendance' });
    return { ok: true, absent: absent.length };
  });
  /** Attendance counts for one student, optionally within a date range. */
  const attendanceOf = (classId: string, studentId: string, from?: string, to?: string) => {
    const rows = db.all<{ status: AttendanceStatus; date: string }>('SELECT status, date FROM attendance WHERE class_id = ? AND student_id = ?', [classId, studentId]).filter(
      (r) => (!from || r.date >= from) && (!to || r.date <= to),
    );
    return { days: rows.length, absent: rows.filter((r) => r.status === 'absent').length, late: rows.filter((r) => r.status === 'late').length, excused: rows.filter((r) => r.status === 'excused').length };
  };
  route('GET', '/classes/:id/students/:sid/attendance', (c, [id, sid]) => {
    const u = requireUser(c);
    if (u.role === 'student' && u.id !== sid) throw new HttpError(403, 'Not allowed.');
    if (u.role !== 'student') teacherClass(u, id!);
    return {
      ...attendanceOf(id!, sid!),
      recent: db.all<{ date: string; status: string; note: string }>("SELECT date, status, note FROM attendance WHERE class_id = ? AND student_id = ? AND status != 'present' ORDER BY date DESC LIMIT 10", [id!, sid!]),
    };
  });
  /** The office view: today's absences across the school. */
  route('GET', '/school/attendance', (c) => {
    const u = requireAdmin(c);
    const date = isDate(c.url.searchParams.get('date')) ? c.url.searchParams.get('date')! : todayOf(u.id);
    const classes = db.all<ClassRow & { teacher_name: string }>('SELECT k.*, t.name AS teacher_name FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.name', [u.school_id]);
    // A class with no times yet is listed on every school day, so nobody forgets it.
    const timed = new Set(db.all<{ class_id: string }>('SELECT DISTINCT class_id FROM class_periods').map((p) => p.class_id));
    const open = schoolDates.dayOf(u.school_id, date) !== null;
    const meets = (id: string) => schoolDates.meetingsOn(id, date).length > 0 || (open && !timed.has(id)) || !!db.get('SELECT 1 FROM attendance WHERE class_id = ? AND date = ?', [id, date]);
    return {
      date,
      closed: schoolDates.closedOn(u.school_id, date)?.name ?? '',
      classes: classes.filter((k) => meets(k.id) && db.get('SELECT 1 FROM enrollments WHERE class_id = ?', [k.id])).map((k) => {
        const rows = db.all<{ name: string; status: string; note: string; student_id: string }>('SELECT u.name, a.status, a.note, a.student_id FROM attendance a JOIN users u ON u.id = a.student_id WHERE a.class_id = ? AND a.date = ? ORDER BY u.name', [k.id, date]);
        return { id: k.id, name: k.name, teacherName: k.teacher_name, taken: rows.length > 0, absent: rows.filter((r) => r.status === 'absent').map((r) => ({ id: r.student_id, name: r.name, note: r.note })), late: rows.filter((r) => r.status === 'late').map((r) => r.name) };
      }),
    };
  });

  type LessonRow = { id: string; class_id: string; date: string; title: string; plan: string; codes: string; updated_at: string };
  const lessonFiles = (lessonId: string) => db.all<{ id: string; name: string; url: string }>('SELECT id, name, url FROM lesson_files WHERE lesson_id = ? ORDER BY created_at', [lessonId]);
  const lessonView = (l: LessonRow) => ({ id: l.id, date: l.date, title: l.title, plan: l.plan, codes: JSON.parse(l.codes) as string[], files: lessonFiles(l.id) });
  route('GET', '/classes/:id/lessons', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const from = isDate(c.url.searchParams.get('from')) ? c.url.searchParams.get('from')! : addDays(todayOf(u.id), -7);
    const to = isDate(c.url.searchParams.get('to')) ? c.url.searchParams.get('to')! : addDays(from, 27);
    return {
      from,
      to,
      dates: schoolDates.classDates(k.id, from, to),
      lessons: db.all<LessonRow>('SELECT * FROM lessons WHERE class_id = ? AND date >= ? AND date <= ? ORDER BY date', [k.id, from, to]).map(lessonView),
    };
  });
  route('PUT', '/classes/:id/lessons/:date', (c, [id, date]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    if (!isDate(date)) throw new HttpError(400, 'Pick a date.');
    const title = str(c.body, 'title', { max: 120 });
    const plan = str(c.body, 'plan', { optional: true, max: 8000 });
    const codes = Array.isArray(c.body.codes) ? (c.body.codes as unknown[]).map((x) => String(x).slice(0, 20)).slice(0, 10) : [];
    const old = db.get<LessonRow>('SELECT * FROM lessons WHERE class_id = ? AND date = ?', [k.id, date]);
    if (old) db.run('UPDATE lessons SET title = ?, plan = ?, codes = ?, updated_at = ? WHERE id = ?', [title, plan, JSON.stringify(codes), now(opts), old.id]);
    else db.run('INSERT INTO lessons (id, class_id, date, title, plan, codes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), k.id, date, title, plan, JSON.stringify(codes), now(opts)]);
    return lessonView(db.get<LessonRow>('SELECT * FROM lessons WHERE class_id = ? AND date = ?', [k.id, date])!);
  });
  route('DELETE', '/classes/:id/lessons/:date', (c, [id, date]) => {
    const k = teacherClass(requireStaff(c), id!);
    db.run('DELETE FROM lessons WHERE class_id = ? AND date = ?', [k.id, date!]);
    return { ok: true };
  });
  route('POST', '/lessons/:id/files', (c, [id]) => {
    const u = requireStaff(c);
    const l = db.get<LessonRow>('SELECT * FROM lessons WHERE id = ?', [id!]);
    if (!l) throw new HttpError(404, 'Lesson not found.');
    teacherClass(u, l.class_id);
    const url = str(c.body, 'url', { max: 15_000_000 });
    if (!/^https?:\/\//.test(url) && !/^data:[\w/+.-]+;base64,/.test(url)) throw new HttpError(400, 'Attach a link (https://…) or a file.');
    const fid = randomUUID();
    db.run('INSERT INTO lesson_files (id, lesson_id, name, url, created_at) VALUES (?, ?, ?, ?, ?)', [fid, l.id, str(c.body, 'name', { max: 120 }), url, now(opts)]);
    return { id: fid };
  });
  route('DELETE', '/lesson-files/:id', (c, [id]) => {
    const u = requireStaff(c);
    const f = db.get<{ lesson_id: string }>('SELECT lesson_id FROM lesson_files WHERE id = ?', [id!]);
    if (!f) return { ok: true };
    teacherClass(u, db.get<{ class_id: string }>('SELECT class_id FROM lessons WHERE id = ?', [f.lesson_id])!.class_id);
    db.run('DELETE FROM lesson_files WHERE id = ?', [id!]);
    return { ok: true };
  });

  /** Today at a glance: each class period with its lesson, work due and (for staff) who's absent. */
  route('GET', '/me/today', (c) => {
    const u = requireUser(c);
    const date = isDate(c.url.searchParams.get('date')) ? c.url.searchParams.get('date')! : todayOf(u.id);
    const tz = localTz(u.id);
    const classIds = u.role === 'student' ? db.all<{ class_id: string }>('SELECT class_id FROM enrollments WHERE student_id = ?', [u.id]).map((r) => r.class_id) : staffClassIds(u);
    const out: TodayPeriod[] = [];
    for (const cid of classIds) {
      const k = classFor(cid);
      for (const p of schoolDates.meetingsOn(cid, date)) {
        const l = db.get<LessonRow>('SELECT * FROM lessons WHERE class_id = ? AND date = ?', [cid, date]);
        const due = db
          .all<{ id: string; title: string; kind: string; due_at: string | null }>("SELECT id, title, kind, due_at FROM assignments WHERE class_id = ? AND status = 'published' AND practice_for IS NULL AND due_at IS NOT NULL", [cid])
          .filter((a) => localDate(a.due_at!, tz) === date);
        const att = u.role === 'student' ? [] : db.all<{ name: string; status: string }>('SELECT u.name, a.status FROM attendance a JOIN users u ON u.id = a.student_id WHERE a.class_id = ? AND a.date = ?', [cid, date]);
        out.push({
          classId: cid,
          className: k.name,
          starts: p.starts,
          ends: p.ends,
          room: p.room,
          role: u.role === 'student' ? 'student' : k.teacher_id === u.id ? 'owner' : (coRole(cid, u.id) ?? 'co'),
          lesson: l ? { id: l.id, title: l.title, plan: u.role === 'student' ? '' : l.plan, files: u.role === 'student' ? [] : lessonFiles(l.id) } : null,
          subPlan: u.role === 'student' ? '' : (db.get<{ plan: string }>('SELECT plan FROM sub_plans WHERE class_id = ? AND date = ?', [cid, date])?.plan ?? ''),
          due: due.map((a) => ({ id: a.id, title: a.title, kind: a.kind })),
          absent: att.filter((a) => a.status === 'absent').map((a) => a.name),
          attendanceTaken: att.length > 0,
        });
      }
    }
    return { date, periods: out.sort((a, b) => a.starts.localeCompare(b.starts)) };
  });

  // Messages. Everything is kept, and the school admin can read every conversation.
  const canMessage = (u: UserRow, otherId: string): boolean => contactsOf(u).some((x) => x.id === otherId);
  const contactsOf = (u: UserRow): { id: string; name: string; label: string }[] => {
    const out = new Map<string, { id: string; name: string; label: string }>();
    const add = (id: string, name: string, label: string) => id !== u.id && !out.has(id) && out.set(id, { id, name, label });
    if (u.role === 'student') {
      for (const r of db.all<{ id: string; name: string; cname: string }>('SELECT t.id, t.name, k.name AS cname FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ?', [u.id]))
        add(r.id, r.name, `${r.cname} teacher`);
    } else if (u.role === 'parent') {
      for (const r of db.all<{ id: string; name: string; cname: string; child: string }>(
        'SELECT t.id, t.name, k.name AS cname, ch.name AS child FROM open_links l JOIN users ch ON ch.id = l.student_id JOIN enrollments e ON e.student_id = l.student_id JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE l.parent_id = ?',
        [u.id],
      ))
        add(r.id, r.name, `${r.child.split(' ')[0]}'s ${r.cname} teacher`);
    } else {
      for (const cid of staffClassIds(u)) {
        const k = classFor(cid);
        for (const s of studentsIn(cid)) {
          add(s.id, s.name, `Student, ${k.name}`);
          for (const p of db.all<{ id: string; name: string }>('SELECT p.id, p.name FROM open_links l JOIN users p ON p.id = l.parent_id WHERE l.student_id = ?', [s.id])) add(p.id, p.name, `${s.name.split(' ')[0]}'s parent`);
        }
      }
      for (const t of db.all<{ id: string; name: string; role: string }>("SELECT id, name, role FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [u.school_id]))
        add(t.id, t.name, t.role === 'admin' ? 'School admin' : 'Teacher');
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  route('GET', '/messages/contacts', (c) => contactsOf(requireUser(c)));
  /** Leaves out messages still waiting for the reader's quiet hours to end. Takes the reader's id as its parameter. */
  const NOT_HELD = 'NOT EXISTS (SELECT 1 FROM message_holds h WHERE h.message_id = m.id AND h.user_id = ?)';
  const threadSummary = (tid: string, meId: string): MessageThreadSummary => {
    const t = db.get<{ id: string; subject: string; last_at: string }>('SELECT * FROM msg_threads WHERE id = ?', [tid])!;
    const last = db.get<{ body: string; name: string }>(`SELECT m.body, u.name FROM messages m JOIN users u ON u.id = m.author_id WHERE m.thread_id = ? AND ${NOT_HELD} ORDER BY m.created_at DESC LIMIT 1`, [tid, meId]);
    const read = db.get<{ last_read_at: string | null }>('SELECT last_read_at FROM msg_members WHERE thread_id = ? AND user_id = ?', [tid, meId])?.last_read_at ?? '';
    return {
      id: t.id,
      subject: t.subject,
      with: db.all<{ name: string }>('SELECT u.name FROM msg_members m JOIN users u ON u.id = m.user_id WHERE m.thread_id = ? AND m.user_id != ? ORDER BY u.name', [tid, meId]).map((r) => r.name),
      lastAt: t.last_at,
      lastText: last?.body.slice(0, 140) ?? '',
      lastAuthor: last?.name ?? '',
      unread: Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM messages m WHERE thread_id = ? AND author_id != ? AND ${NOT_HELD} AND created_at > ?`, [tid, meId, meId, read])?.n ?? 0),
    };
  };
  route('GET', '/messages', (c) => {
    const u = requireUser(c);
    return db.all<{ thread_id: string }>('SELECT m.thread_id FROM msg_members m JOIN msg_threads t ON t.id = m.thread_id WHERE m.user_id = ? ORDER BY t.last_at DESC', [u.id]).map((r) => threadSummary(r.thread_id, u.id)).filter((t) => t.lastAuthor);
  });
  const postMessage = (u: UserRow, tid: string, body: string, urgent = false) => {
    const at = now(opts);
    const mid = randomUUID();
    db.run('INSERT INTO messages (id, thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [mid, tid, u.id, body, at]);
    db.run('UPDATE msg_threads SET last_at = ? WHERE id = ?', [at, tid]);
    db.run('UPDATE msg_members SET last_read_at = ? WHERE thread_id = ? AND user_id = ?', [at, tid, u.id]);
    const subject = db.get<{ subject: string }>('SELECT subject FROM msg_threads WHERE id = ?', [tid])!.subject;
    for (const m of db.all<{ user_id: string }>('SELECT user_id FROM msg_members WHERE thread_id = ? AND user_id != ?', [tid, u.id])) {
      if (teacherTime.holdMessage(u, m.user_id, mid, body, urgent)) continue;
      notify(m.user_id, { kind: 'message', title: `${urgent ? 'Urgent: m' : 'M'}essage from ${u.name}: ${subject}`, body: body.slice(0, 140), link: `messages/${tid}` });
      publish(m.user_id, 'message', { threadId: tid });
    }
  };
  route('POST', '/messages', (c) => {
    const u = requireUser(c);
    const to = Array.isArray(c.body.to) ? [...new Set((c.body.to as unknown[]).map(String))].slice(0, 20) : [];
    if (!to.length) throw new HttpError(400, 'Pick who to send it to.');
    for (const id of to) if (!canMessage(u, id)) throw new HttpError(403, 'You can only message your own students, their parents, their teachers and staff.');
    const subject = str(c.body, 'subject', { max: 120 });
    const body = str(c.body, 'body', { max: 5000 });
    const tid = randomUUID();
    db.run('INSERT INTO msg_threads (id, school_id, subject, created_by, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?)', [tid, u.school_id, subject, u.id, now(opts), now(opts)]);
    for (const id of [u.id, ...to]) db.run('INSERT INTO msg_members (thread_id, user_id) VALUES (?, ?)', [tid, id]);
    postMessage(u, tid, body, c.body.urgent === true);
    return { id: tid };
  });
  const threadView = (tid: string, readOnly: boolean, meId = ''): MessageThreadView => {
    const t = db.get<{ id: string; subject: string }>('SELECT * FROM msg_threads WHERE id = ?', [tid])!;
    return {
      id: t.id,
      subject: t.subject,
      members: db.all<{ id: string; name: string; role: string }>('SELECT u.id, u.name, u.role FROM msg_members m JOIN users u ON u.id = m.user_id WHERE m.thread_id = ? ORDER BY u.name', [tid]),
      messages: db
        .all<{ id: string; author_id: string; name: string; body: string; created_at: string }>(`SELECT m.id, m.author_id, u.name, m.body, m.created_at FROM messages m JOIN users u ON u.id = m.author_id WHERE m.thread_id = ? AND ${NOT_HELD} ORDER BY m.created_at`, [tid, meId])
        .map((m) => ({ id: m.id, authorId: m.author_id, authorName: m.name, body: m.body, createdAt: m.created_at })),
      ...(meId ? teacherTime.quietFor(tid, meId) : {}),
      readOnly,
    };
  };
  route('GET', '/messages/:id', (c, [id]) => {
    const u = requireUser(c);
    if (!db.get('SELECT 1 FROM msg_members WHERE thread_id = ? AND user_id = ?', [id!, u.id])) throw new HttpError(404, 'Conversation not found.');
    db.run('UPDATE msg_members SET last_read_at = ? WHERE thread_id = ? AND user_id = ?', [now(opts), id!, u.id]);
    // Reading it here reads it everywhere.
    if (db.get('SELECT 1 FROM notifications WHERE user_id = ? AND link = ? AND read_at IS NULL', [u.id, `messages/${id}`])) {
      db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND link = ? AND read_at IS NULL', [now(opts), u.id, `messages/${id}`]);
      publish(u.id, 'notification', {});
    }
    return threadView(id!, false, u.id);
  });
  route('POST', '/messages/:id', (c, [id]) => {
    const u = requireUser(c);
    if (!db.get('SELECT 1 FROM msg_members WHERE thread_id = ? AND user_id = ?', [id!, u.id])) throw new HttpError(404, 'Conversation not found.');
    postMessage(u, id!, str(c.body, 'body', { max: 5000 }), c.body.urgent === true);
    return { ok: true };
  });
  route('GET', '/school/messages', (c) => {
    const u = requireAdmin(c);
    const q = (c.url.searchParams.get('q') ?? '').toLowerCase();
    return db
      .all<{ id: string }>('SELECT id FROM msg_threads WHERE school_id = ? ORDER BY last_at DESC LIMIT 200', [u.school_id])
      .map((r) => ({ ...threadSummary(r.id, ''), with: db.all<{ name: string }>('SELECT u.name FROM msg_members m JOIN users u ON u.id = m.user_id WHERE m.thread_id = ? ORDER BY u.name', [r.id]).map((x) => x.name), unread: 0 }))
      .filter((t) => !q || t.subject.toLowerCase().includes(q) || t.with.some((n) => n.toLowerCase().includes(q)));
  });
  route('GET', '/school/messages/:id', (c, [id]) => {
    const u = requireAdmin(c);
    const t = db.get<{ school_id: string }>('SELECT school_id FROM msg_threads WHERE id = ?', [id!]);
    if (!t || t.school_id !== u.school_id) throw new HttpError(404, 'Conversation not found.');
    return threadView(id!, !db.get('SELECT 1 FROM msg_members WHERE thread_id = ? AND user_id = ?', [id!, u.id]));
  });

  // ---------- tests: question banks, full-screen mode, accommodations ----------

  type BankRow = { id: string; school_id: string; owner_id: string; title: string; subject: string; questions: string; updated_at: string };
  const bankView = (b: BankRow, meId: string): QuestionBank => ({
    id: b.id,
    title: b.title,
    subject: b.subject,
    ownerName: db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [b.owner_id])?.name ?? '',
    mine: b.owner_id === meId,
    questions: JSON.parse(b.questions) as Question[],
    updatedAt: b.updated_at,
  });
  const myBank = (u: UserRow, id: string): BankRow => {
    const b = db.get<BankRow>('SELECT * FROM question_banks WHERE id = ?', [id]);
    if (!b || b.school_id !== u.school_id) throw new HttpError(404, 'Question bank not found.');
    if (b.owner_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the teacher who made this bank can change it.');
    return b;
  };
  /** Banks are shared across the school: anyone can draw from them, only the owner edits. */
  route('GET', '/question-banks', (c) => {
    const u = requireStaff(c);
    return db.all<BankRow>('SELECT * FROM question_banks WHERE school_id = ? ORDER BY title', [u.school_id]).map((b) => bankView(b, u.id));
  });
  route('POST', '/question-banks', (c) => {
    const u = requireStaff(c);
    const id = randomUUID();
    let questions: Question[] = parseQuestions(c.body.questions);
    if (typeof c.body.fromAssignment === 'string') {
      const a = assignmentRow(c.body.fromAssignment);
      teacherClass(u, a.class_id);
      questions = JSON.parse(a.questions) as Question[];
    }
    db.run('INSERT INTO question_banks (id, school_id, owner_id, title, subject, questions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      u.school_id,
      u.id,
      str(c.body, 'title', { max: 120 }),
      str(c.body, 'subject', { optional: true, max: 60 }),
      JSON.stringify(questions),
      now(opts),
      now(opts),
    ]);
    return { id };
  });
  route('PUT', '/question-banks/:id', (c, [id]) => {
    const u = requireStaff(c);
    const b = myBank(u, id!);
    db.run('UPDATE question_banks SET title = ?, subject = ?, questions = ?, updated_at = ? WHERE id = ?', [
      c.body.title !== undefined ? str(c.body, 'title', { max: 120 }) : b.title,
      c.body.subject !== undefined ? str(c.body, 'subject', { optional: true, max: 60 }) : b.subject,
      c.body.questions !== undefined ? JSON.stringify(parseQuestions(c.body.questions)) : b.questions,
      now(opts),
      b.id,
    ]);
    return bankView(db.get<BankRow>('SELECT * FROM question_banks WHERE id = ?', [b.id])!, u.id);
  });
  route('DELETE', '/question-banks/:id', (c, [id]) => {
    const u = requireStaff(c);
    db.run('DELETE FROM question_banks WHERE id = ?', [myBank(u, id!).id]);
    return { ok: true };
  });
  /** A teacher previews what one random student would get, numbers filled in. */
  route('GET', '/assignments/:id/preview-copy', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const rnd = seeded(`${a.id}:${c.url.searchParams.get('seed') ?? Math.random()}`);
    let qs = (JSON.parse(a.questions) as Question[]).map((q) => instantiate(q, rnd));
    for (const d of drawsOf(a)) {
      const bank = bankById(d.bankId);
      if (bank) qs = [...qs, ...draw(JSON.parse(bank.questions) as Question[], d.count, rnd).map((q) => ({ ...instantiate(q, rnd), fromBank: bank.title }))];
    }
    return qs;
  });

  // Full-screen test mode: the browser reports when a student leaves the test, and the teacher sees it live.
  const focusOf = (assignmentId: string, studentId: string): FocusSummary => {
    const events = db.all<{ kind: FocusSummary['events'][number]['kind']; at: string; away_ms: number }>('SELECT kind, at, away_ms FROM focus_events WHERE assignment_id = ? AND student_id = ? ORDER BY at', [assignmentId, studentId]);
    return {
      left: events.filter((e) => e.kind === 'left').length,
      exitedFullscreen: events.filter((e) => e.kind === 'exit_fullscreen').length,
      awayMs: events.reduce((t, e) => t + (e.kind === 'returned' ? e.away_ms : 0), 0),
      events: events.map((e) => ({ kind: e.kind, at: e.at, awayMs: e.away_ms })),
    };
  };
  route('POST', '/assignments/:id/focus', (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    const sub = db.get<{ submitted_at: string | null }>('SELECT submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (!sub || sub.submitted_at) return { ok: true };
    const kind = c.body.kind === 'exit_fullscreen' ? 'exit_fullscreen' : c.body.kind === 'returned' ? 'returned' : 'left';
    const awayMs = kind === 'returned' ? (num(c.body, 'awayMs', 0, 0, 24 * 3600_000) ?? 0) : 0;
    if (Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM focus_events WHERE assignment_id = ? AND student_id = ?', [a.id, u.id])?.n ?? 0) > 500) return { ok: true };
    db.run('INSERT INTO focus_events (id, assignment_id, student_id, kind, away_ms, at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), a.id, u.id, kind, Math.round(awayMs), now(opts)]);
    const k = classFor(a.class_id);
    const f = focusOf(a.id, u.id);
    const watchers = [k.teacher_id, ...db.all<{ user_id: string }>('SELECT user_id FROM class_teachers WHERE class_id = ?', [k.id]).map((r) => r.user_id).filter((id) => coRole(k.id, id))];
    for (const t of watchers) publish(t, 'focus', { assignmentId: a.id, studentId: u.id, studentName: u.name, kind, left: f.left + f.exitedFullscreen });
    if (kind !== 'returned' && f.left + f.exitedFullscreen === 3)
      for (const t of watchers)
        notifyOnce(t, { kind: 'integrity', title: `${u.name} has left ${a.title} 3 times`, body: 'Full-screen mode recorded it. Open their work to see when.', link: `work/${a.id}/${u.id}`, key: `focus3:${a.id}:${u.id}` });
    return { ok: true };
  });
  route('GET', '/assignments/:id/focus', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const sid = c.url.searchParams.get('student');
    if (sid) return focusOf(a.id, sid);
    return db
      .all<{ student_id: string; name: string }>('SELECT DISTINCT f.student_id, u.name FROM focus_events f JOIN users u ON u.id = f.student_id WHERE f.assignment_id = ? ORDER BY u.name', [a.id])
      .map((r) => ({ studentId: r.student_id, name: r.name, ...focusOf(a.id, r.student_id), events: undefined }));
  });

  // Accommodations: set once per student, applied to every assignment.
  const accView = (r: AccRow): Accommodation => ({ classId: r.class_id, extraTimePct: r.extra_time_pct, extraDays: r.extra_days, fewerChoices: !!r.fewer_choices, tutorExtra: !!r.tutor_extra, notes: r.notes });
  const staffForStudent = (u: UserRow, studentId: string) => {
    const s = db.get<UserRow>("SELECT * FROM users WHERE id = ? AND role = 'student'", [studentId]);
    if (!s || s.school_id !== u.school_id) throw new HttpError(404, 'Student not found.');
    if (u.role !== 'admin' && !staffClassIds(u).some((cid) => isEnrolled(cid, studentId))) throw new HttpError(403, 'Not your student.');
    return s;
  };
  route('GET', '/students/:id/accommodations', (c, [id]) => {
    const u = requireStaff(c);
    staffForStudent(u, id!);
    return db.all<AccRow>('SELECT * FROM accommodations WHERE student_id = ? ORDER BY class_id', [id!]).map(accView);
  });
  route('PUT', '/students/:id/accommodations', (c, [id]) => {
    const u = requireStaff(c);
    const s = staffForStudent(u, id!);
    const classId = typeof c.body.classId === 'string' ? c.body.classId : '';
    if (classId) teacherClass(u, classId);
    const prevDays = (cid: string) => accommodationOf(s.id, cid)?.extra_days ?? 0;
    const before = new Map(db.all<{ assignment_id: string; class_id: string }>("SELECT t.assignment_id, a.class_id FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id WHERE t.student_id = ? AND a.status = 'published'", [s.id]).map((x) => [x.assignment_id, prevDays(x.class_id)]));
    const r = {
      extra_time_pct: num(c.body, 'extraTimePct', 0, 0, 200) ?? 0,
      extra_days: num(c.body, 'extraDays', 0, 0, 14) ?? 0,
      fewer_choices: c.body.fewerChoices ? 1 : 0,
      tutor_extra: c.body.tutorExtra ? 1 : 0,
      notes: str(c.body, 'notes', { optional: true, max: 2000 }),
    };
    if (!r.extra_time_pct && !r.extra_days && !r.fewer_choices && !r.tutor_extra && !r.notes) db.run('DELETE FROM accommodations WHERE student_id = ? AND class_id = ?', [s.id, classId]);
    else
      db.run(
        `INSERT INTO accommodations (student_id, class_id, extra_time_pct, extra_days, fewer_choices, tutor_extra, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(student_id, class_id) DO UPDATE SET extra_time_pct = excluded.extra_time_pct, extra_days = excluded.extra_days, fewer_choices = excluded.fewer_choices,
           tutor_extra = excluded.tutor_extra, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        [s.id, classId, r.extra_time_pct, r.extra_days, r.fewer_choices, r.tutor_extra, r.notes, u.id, now(opts)],
      );
    // New due dates for open work. A copy of questions not yet opened picks up fewer choices when first opened.
    for (const [aid, days] of before) applyExtraDays(aid, { days, student: s.id });
    return { ok: true };
  });
  /** Who in a class has supports, for the teacher and for a substitute. */
  route('GET', '/classes/:id/accommodations', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    return studentsIn(k.id)
      .map((s) => ({ studentId: s.id, name: s.name, acc: accommodationOf(s.id, k.id) }))
      .filter((x) => x.acc)
      .map((x) => ({ studentId: x.studentId, name: x.name, ...accView(x.acc!) }));
  });

  // ---------- round 9: tutor styles and rules, essay coach and replay, misconceptions, exit tickets, quality check, adaptive practice ----------

  const tutorSettings = (classId: string | null): Pick<AiPolicy, 'style' | 'rules'> => {
    if (!classId) return {};
    const k = db.get<{ tutor_style: string; tutor_rules: string }>('SELECT tutor_style, tutor_rules FROM classes WHERE id = ?', [classId]);
    return k ? { style: isStyle(k.tutor_style) ? k.tutor_style : 'encouraging', rules: JSON.parse(k.tutor_rules || '[]') as string[] } : {};
  };
  route('GET', '/classes/:id/tutor', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    return { ...tutorSettings(k.id), styles: Object.entries(TUTOR_STYLES).map(([id, x]) => ({ id, label: x.label, help: x.help })) };
  });
  route('PUT', '/classes/:id/tutor', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    if (c.body.style !== undefined && !isStyle(c.body.style)) throw new HttpError(400, 'Pick strict, encouraging or coach.');
    if (c.body.style !== undefined) db.run('UPDATE classes SET tutor_style = ? WHERE id = ?', [c.body.style as string, k.id]);
    if (c.body.rules !== undefined) db.run('UPDATE classes SET tutor_rules = ? WHERE id = ?', [JSON.stringify(cleanRules(c.body.rules)), k.id]);
    return tutorSettings(k.id);
  });

  // Every few seconds of writing on a written answer is kept, so the teacher can replay how it was written.
  const snapshotDrafts = (a: AssignmentRow, studentId: string, answers: Record<string, string>) => {
    const at = now(opts);
    for (const q of questionsOf(a, studentId).filter((x) => x.type === 'long')) {
      const text = answers[q.id] ?? '';
      const last = db.get<{ text: string; at: string }>('SELECT text, at FROM draft_snapshots WHERE assignment_id = ? AND student_id = ? AND question_id = ? ORDER BY at DESC, rowid DESC LIMIT 1', [a.id, studentId, q.id]);
      if (last?.text === text || (!last && !text.trim())) continue;
      const count = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM draft_snapshots WHERE assignment_id = ? AND student_id = ? AND question_id = ?', [a.id, studentId, q.id])?.n ?? 0);
      if (count >= 400) continue;
      db.run('INSERT INTO draft_snapshots (id, assignment_id, student_id, question_id, text, at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), a.id, studentId, q.id, text, at]);
    }
  };
  route('GET', '/assignments/:id/students/:sid/replay', (c, [id, sid]) => {
    const { a } = workTarget(c, id!, sid!);
    const qid = c.url.searchParams.get('question') ?? '';
    const sub = db.get<{ activity: string }>('SELECT activity FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    const act = (JSON.parse(sub?.activity || '{}') as Activity)[qid];
    return {
      snapshots: db.all<{ text: string; at: string }>('SELECT text, at FROM draft_snapshots WHERE assignment_id = ? AND student_id = ? AND question_id = ? ORDER BY at, rowid', [a.id, sid!, qid]),
      pastes: act?.pastes ?? [],
      feedback: db
        .all<{ at: string; words: number; comments: string }>('SELECT at, words, comments FROM essay_feedback WHERE assignment_id = ? AND student_id = ? AND question_id = ? ORDER BY at', [a.id, sid!, qid])
        .map((f) => ({ at: f.at, words: f.words, comments: JSON.parse(f.comments) as EssayComment[] })),
    };
  });

  /** Essay coach: comments on structure and evidence, phrased as questions. It never writes sentences for the student. */
  const ESSAY_PROMPT = `You are an essay coach for a secondary-school student. Comment only on structure, evidence and clarity. Never write, rewrite or suggest wording for any sentence, and never quote new sentences for the student to use. Ask questions that help them improve it themselves. Reply with 3 to 6 lines, each starting with STRUCTURE:, EVIDENCE:, CLARITY: or NEXT:.`;
  route('POST', '/assignments/:id/essay-feedback', async (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    if (a.ai_mode === 'off') throw new HttpError(403, 'Your teacher has turned AI help off for this work, so the essay coach is off too.');
    const sub = db.get<{ submitted_at: string | null }>('SELECT submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (!sub) throw new HttpError(400, 'Start the assignment first.');
    if (sub.submitted_at) throw new HttpError(409, 'This work is turned in.');
    const qid = str(c.body, 'questionId', { max: 64 });
    const q = questionsOf(a, u.id).find((x) => x.id === qid);
    if (!q || q.type !== 'long') throw new HttpError(400, 'The essay coach works on written answers.');
    const used = Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM essay_feedback WHERE assignment_id = ? AND student_id = ? AND question_id = ?', [a.id, u.id, qid])?.n ?? 0);
    if (used >= 6) throw new HttpError(429, 'You have had feedback 6 times on this answer. Ask your teacher to look at it with you.');
    const text = str(c.body, 'text', { max: 20000, optional: true });
    if (text.trim().split(/\s+/).length < 15) throw new HttpError(400, 'Write at least a few sentences first, then ask for feedback.');
    const ai = schoolAi(u.school_id, 'essay coach', a.class_id);
    let comments: EssayComment[] = [];
    if (ai.provider !== 'demo') {
      try {
        const raw = await callModel(ai, { system: ESSAY_PROMPT, history: [{ role: 'user', content: `Question: ${q.prompt}\n\nStudent's answer:\n${text}` }] });
        comments = raw
          .split('\n')
          .map((l) => /^(STRUCTURE|EVIDENCE|CLARITY|NEXT):\s*(.+)$/i.exec(l.trim()))
          .filter((m): m is RegExpExecArray => !!m)
          .map((m) => ({ area: m[1]!.toLowerCase() as EssayComment['area'], text: m[2]!.trim() }));
      } catch (e) {
        log(`essay coach error: ${String(e)}`);
      }
    }
    if (!comments.length) comments = essayFeedback(text, q.prompt, a.materials);
    const kept = comments.filter((x) => !rewritesForStudent(x.text, text));
    db.run('INSERT INTO essay_feedback (id, assignment_id, student_id, question_id, words, comments, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      randomUUID(),
      a.id,
      u.id,
      qid,
      text.trim().split(/\s+/).length,
      JSON.stringify(kept),
      now(opts),
    ]);
    return { comments: kept, left: 5 - used, dropped: comments.length - kept.length };
  });

  // Misconceptions: wrong answers several students share, with the likely idea and a five-minute re-teach.
  const misconceptionsFor = (a: AssignmentRow) => {
    const subs = submittedIn(a.id);
    const items = new Map<string, MisconceptionInput>();
    for (const s of subs) {
      const g = gradeOf(s.id);
      if (!g) continue;
      const answers = JSON.parse(s.answers) as Record<string, string>;
      questionsOf(a, s.student_id).forEach((q, i) => {
        const r = g.workDetail.find((x) => x.questionId === q.id);
        if (!r) return;
        // Students with their own numbers can't share a wrong number, so group by question only when everyone saw the same one.
        const key = q.id;
        const it = items.get(key) ?? { question: q, n: i + 1, wrong: [], total: 0 };
        it.total++;
        const given = (answers[q.id] ?? '').trim();
        const wrongAnswer =
          q.type === 'numeric'
            ? Number.isFinite(readNumber(given)) ? Math.abs(readNumber(given) - Number(q.answer)) > Math.max(1e-6, Math.abs(Number(q.answer)) * 0.01) : true
            : q.type === 'mc'
              ? given !== q.answer
              : r.earned < r.max * 0.5;
        // Long answers and essays aren't grouped; very long text isn't a shared answer.
        if (q.type !== 'long' && given && given.length <= 80 && wrongAnswer && JSON.stringify(q) === JSON.stringify(it.question)) it.wrong.push({ studentId: s.student_id, name: s.name, answer: given });
        items.set(key, it);
      });
    }
    return findMisconceptions([...items.values()]).map((m) => ({ ...m, skills: items.get(m.questionId)?.question.skills ?? [], assignmentId: a.id, assignmentTitle: a.title }));
  };
  route('GET', '/assignments/:id/misconceptions', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    return misconceptionsFor(a);
  });
  route('GET', '/classes/:id/misconceptions', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    const since = new Date(Date.parse(now(opts)) - 30 * 86400_000).toISOString();
    return db
      .all<AssignmentRow>("SELECT * FROM assignments WHERE class_id = ? AND status = 'published' AND practice_for IS NULL AND published_at >= ? ORDER BY published_at DESC LIMIT 12", [k.id, since])
      .flatMap((a) => misconceptionsFor(a))
      .sort((x, y) => y.count - x.count)
      .slice(0, 6);
  });

  /** Exit ticket: two quick, auto-graded questions to close a lesson. Fresh numbers where the skill allows. */
  route('POST', '/classes/:id/exit-ticket', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const codes = Array.isArray(c.body.codes) ? (c.body.codes as unknown[]).map(String).slice(0, 2) : [];
    let qs: Question[] = c.body.questions !== undefined ? parseQuestions(c.body.questions).slice(0, 3) : [];
    const seed = `${k.id}:${now(opts)}`;
    if (!qs.length) {
      for (let i = 0; qs.length < 2 && i < 4; i++) {
        const code = codes[i % Math.max(1, codes.length)];
        if (!code) break;
        const g = generateQuestion(code, `${seed}:${i}`, `x${i + 1}`);
        const b = bankQuestions(code);
        const q = g ?? (b.length ? ({ ...b[i % b.length]!, id: `x${i + 1}` } as Question) : null);
        if (q && !qs.some((x) => x.prompt === q.prompt)) qs.push({ ...q, points: 1 });
      }
    }
    // A question from a misconception gets new numbers when its skill has a generator.
    qs = qs.map((q, i) => {
      const code = q.skills?.[0];
      const g = code ? generateQuestion(code, `${seed}:m${i}`, q.id) : null;
      return g ? { ...g, points: 1 } : q;
    });
    if (!qs.length) throw new HttpError(400, 'Pick a skill with practice questions, or write the questions.');
    if (qs.some((q) => q.type === 'long')) throw new HttpError(400, 'Exit tickets are auto-graded, so use short questions.');
    const tz = localTz(u.id);
    const minutes = num(c.body, 'minutes', 0, 0, 600) ?? 0;
    const due = minutes ? new Date(Date.parse(now(opts)) + minutes * 60_000).toISOString() : zonedToUtc(`${localDate(now(opts), tz)}T23:59`, tz);
    const aid = randomUUID();
    db.run(
      `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, created_at, exit_ticket)
       VALUES (?, ?, ?, 'practice', ?, '', ?, 'off', 0, '', 0, NULL, ?, 'draft', '', ?, 1)`,
      [aid, k.id, str(c.body, 'title', { optional: true, max: 120 }) || `Exit ticket: ${new Date(now(opts)).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: tz })}`, 'Two quick questions before you go. No AI help; just show what you know.', JSON.stringify(qs), due, now(opts)],
    );
    publishAssignment(assignmentRow(aid), u.id);
    return { id: aid };
  });

  // Weekly tutor quality check: a second reviewer reads a sample of last week's tutor replies.
  const runQualityCheck = async (schoolId: string, weekOf: string) => {
    const end = new Date(Date.parse(`${weekOf}T12:00:00Z`) + 7 * 86400_000).toISOString();
    const start = new Date(Date.parse(`${weekOf}T00:00:00Z`) - 86400_000).toISOString();
    const rows = db.all<{ id: string; session_id: string; content: string; created_at: string; student: string; class_name: string | null; class_id: string | null; assignment_id: string | null }>(
      `SELECT m.id, m.session_id, m.content, m.created_at, u.name AS student, k.name AS class_name, x.class_id, x.assignment_id
       FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id JOIN users u ON u.id = x.student_id LEFT JOIN classes k ON k.id = x.class_id
       WHERE u.school_id = ? AND m.role = 'assistant' AND m.created_at >= ? AND m.created_at < ? ORDER BY m.created_at`,
      [schoolId, start, end],
    );
    const rnd = seeded(`${schoolId}:${weekOf}`);
    const sample = draw(rows, 20, rnd);
    const items: QualityItem[] = sample.map((r) => {
      const ask = db.get<{ content: string }>("SELECT content FROM ai_messages WHERE session_id = ? AND role = 'student' AND created_at <= ? ORDER BY created_at DESC, rowid DESC LIMIT 1", [r.session_id, r.created_at])?.content ?? '';
      const a = r.assignment_id ? db.get<AssignmentRow>('SELECT * FROM assignments WHERE id = ?', [r.assignment_id]) : null;
      const qs = a ? (JSON.parse(a.questions) as Question[]) : [];
      const leaked = a && a.ai_mode !== 'open' ? !!checkLeak(r.content, qs, a.ai_mode).flag : false;
      const issues = judgeReply(ask, r.content, leaked, tutorSettings(r.class_id).style as TutorStyle | undefined);
      return { messageId: r.id, sessionId: r.session_id, studentName: r.student, className: r.class_name ?? 'Self-study', ask: ask.slice(0, 400), reply: r.content.slice(0, 800), ok: !issues.length, issues };
    });
    const ai = schoolAi(schoolId, 'quality check', null);
    let reviewer = 'TeachAID checks';
    if (ai.provider !== 'demo' && items.length) {
      try {
        const raw = await callModel(ai, { system: QUALITY_PROMPT, history: [{ role: 'user', content: JSON.stringify(items.map((x, i) => ({ i, student: x.ask, tutor: x.reply }))) }] });
        const parsed = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)) as { i: number; ok: boolean; issues: string[] }[];
        for (const p of parsed) {
          const it = items[p.i];
          if (!it) continue;
          it.issues = [...new Set([...it.issues, ...(p.issues ?? []).map((x) => String(x).slice(0, 200))])];
          it.ok = it.ok && p.ok !== false && !it.issues.length;
        }
        reviewer = 'Second AI reviewer';
      } catch (e) {
        log(`quality check model error: ${String(e)}`);
      }
    }
    db.run('DELETE FROM quality_reports WHERE school_id = ? AND week_of = ?', [schoolId, weekOf]);
    const rid = randomUUID();
    const flagged = items.filter((x) => !x.ok).length;
    db.run('INSERT INTO quality_reports (id, school_id, week_of, reviewer, reviewed, flagged, items, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [rid, schoolId, weekOf, reviewer, items.length, flagged, JSON.stringify(items), now(opts)]);
    for (const ad of db.all<{ id: string }>("SELECT id FROM users WHERE school_id = ? AND role = 'admin' AND password_hash != ''", [schoolId]))
      notifyOnce(ad.id, {
        kind: 'quality',
        title: `Tutor quality check: ${items.length - flagged} of ${items.length} replies passed`,
        body: flagged ? `${flagged} need a look. Open the report to see them.` : 'Nothing to fix this week.',
        link: 'school/quality',
        key: `quality:${weekOf}`,
      });
    return rid;
  };
  const reportView = (r: { id: string; week_of: string; reviewer: string; reviewed: number; flagged: number; items: string; created_at: string }) => ({
    id: r.id,
    weekOf: r.week_of,
    reviewer: r.reviewer,
    reviewed: r.reviewed,
    flagged: r.flagged,
    createdAt: r.created_at,
    items: JSON.parse(r.items) as QualityItem[],
  });
  route('GET', '/school/quality', (c) => {
    const u = requireAdmin(c);
    return db.all<Parameters<typeof reportView>[0]>('SELECT * FROM quality_reports WHERE school_id = ? ORDER BY week_of DESC LIMIT 8', [u.school_id]).map(reportView);
  });
  route('POST', '/school/quality', async (c) => {
    const u = requireAdmin(c);
    await runQualityCheck(u.school_id, mondayOf(localDate(now(opts), localTz(u.id))));
    return { ok: true };
  });
  /** Monday mornings: check the week that just ended, once. */
  const tickQuality = () => {
    for (const sc of db.all<{ id: string }>('SELECT id FROM schools')) {
      const local = new Date(new Date(now(opts)).toLocaleString('en-US', { timeZone: 'America/Toronto' }));
      if (local.getDay() !== 1 || local.getHours() < 7) continue;
      const lastWeek = addDays(mondayOf(localDate(now(opts), 'America/Toronto')), -7);
      if (db.get('SELECT 1 FROM quality_reports WHERE school_id = ? AND week_of = ?', [sc.id, lastWeek])) continue;
      void runQualityCheck(sc.id, lastWeek).catch((e) => log(`quality check failed: ${String(e)}`));
    }
  };

  // Adaptive practice: one question at a time, easier after a miss, harder after two right.
  type RunRow = { id: string; student_id: string; class_id: string; code: string; level: number; streak: number; best: number; right_count: number; total: number; question: string | null; history: string };
  const adaptiveCodes = (classId: string) => (classCurriculum(classId)?.expectations ?? []).filter((e) => hasGenerator(e.code) || bankQuestions(e.code).length > 0);
  const freshQuestion = (run: RunRow): Question => {
    const seed = `${run.id}:${run.total}`;
    const g = generateQuestion(run.code, seed, `a${run.total}`);
    const bank = bankQuestions(run.code);
    const base = g ?? ({ ...bank[run.total % Math.max(1, bank.length)]!, id: `a${run.total}` } as Question);
    return atLevel(base, run.level, seeded(seed));
  };
  const runView = (run: RunRow) => {
    const q = run.question ? (JSON.parse(run.question) as Question) : null;
    const exp = classCurriculum(run.class_id)?.expectations.find((e) => e.code === run.code);
    return {
      id: run.id,
      classId: run.class_id,
      code: run.code,
      description: exp?.description ?? '',
      level: run.level,
      levels: ADAPTIVE_LEVELS,
      best: run.best,
      streak: run.streak,
      right: run.right_count,
      total: run.total,
      question: q ? { id: q.id, type: q.type, prompt: q.prompt, choices: q.choices, points: q.points } : null,
      explain: run.level >= 3,
      history: JSON.parse(run.history) as { right: boolean; level: number }[],
    };
  };
  route('GET', '/me/adaptive', (c) => {
    const u = requireStudent(c);
    return db.all<{ class_id: string; name: string }>('SELECT e.class_id, k.name FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? ORDER BY k.name', [u.id]).map((k) => ({
      classId: k.class_id,
      className: k.name,
      skills: adaptiveCodes(k.class_id).map((e) => {
        const r = db.get<RunRow>('SELECT * FROM adaptive_runs WHERE student_id = ? AND class_id = ? AND code = ?', [u.id, k.class_id, e.code]);
        return { code: e.code, description: e.description, level: r?.level ?? null, best: r?.best ?? null, total: r?.total ?? 0 };
      }),
    }));
  });
  route('POST', '/me/adaptive', (c) => {
    const u = requireStudent(c);
    const classId = str(c.body, 'classId', { max: 64 });
    if (!isEnrolled(classId, u.id)) throw new HttpError(403, 'You are not in this class.');
    const code = str(c.body, 'code', { max: 20 });
    if (!adaptiveCodes(classId).some((e) => e.code === code)) throw new HttpError(400, 'There is no practice for that skill yet.');
    let run = db.get<RunRow>('SELECT * FROM adaptive_runs WHERE student_id = ? AND class_id = ? AND code = ?', [u.id, classId, code]);
    if (!run) {
      db.run('INSERT INTO adaptive_runs (id, student_id, class_id, code, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), u.id, classId, code, now(opts), now(opts)]);
      run = db.get<RunRow>('SELECT * FROM adaptive_runs WHERE student_id = ? AND class_id = ? AND code = ?', [u.id, classId, code])!;
    }
    if (!run.question) {
      db.run('UPDATE adaptive_runs SET question = ? WHERE id = ?', [JSON.stringify(freshQuestion(run)), run.id]);
      run = db.get<RunRow>('SELECT * FROM adaptive_runs WHERE id = ?', [run.id])!;
    }
    return runView(run);
  });
  route('POST', '/me/adaptive/:id/answer', (c, [id]) => {
    const u = requireStudent(c);
    const run = db.get<RunRow>('SELECT * FROM adaptive_runs WHERE id = ? AND student_id = ?', [id!, u.id]);
    if (!run?.question) throw new HttpError(404, 'Practice not found.');
    const q = JSON.parse(run.question) as Question;
    const given = str(c.body, 'answer', { max: 400 });
    const reason = str(c.body, 'reason', { optional: true, max: 2000 });
    if (run.level >= 3 && reason.trim().split(/\s+/).length < 4) throw new HttpError(400, 'At this level, explain how you got it in a sentence.');
    const right = q.type === 'numeric' ? Math.abs(readNumber(given) - Number(q.answer)) <= Math.max(0.001, Math.abs(Number(q.answer)) * 0.001) : given.trim().toLowerCase() === q.answer.trim().toLowerCase();
    const step = nextLevel(run.level, run.streak, right);
    const history = [...(JSON.parse(run.history) as { right: boolean; level: number }[]), { right, level: run.level }].slice(-30);
    const next: RunRow = { ...run, level: step.level, streak: step.streak, best: Math.max(run.best, step.level), right_count: run.right_count + (right ? 1 : 0), total: run.total + 1, history: JSON.stringify(history) };
    next.question = JSON.stringify(freshQuestion(next));
    logActivity(u.id, run.class_id, 'practice', right);
    db.run('UPDATE adaptive_runs SET level = ?, streak = ?, best = ?, right_count = ?, total = ?, question = ?, history = ?, updated_at = ? WHERE id = ?', [
      next.level,
      next.streak,
      next.best,
      next.right_count,
      next.total,
      next.question,
      next.history,
      now(opts),
      run.id,
    ]);
    return { right, answer: q.answer, explanation: q.explanation ?? '', moved: step.moved, run: runView(next) };
  });

  // ---------- round 10: Socratic oral check after turning in ----------
  type OralRow = { id: string; assignment_id: string; student_id: string; turns: string; plan: string; step: number; status: 'open' | 'done'; rating: string | null; note: string | null; scores: string | null; started_at: string; finished_at: string | null };
  const oralView = (r: OralRow, staff: boolean): OralCheckView => {
    const base: OralCheckView = { id: r.id, assignmentId: r.assignment_id, studentId: r.student_id, status: r.status, turns: JSON.parse(r.turns) as OralTurn[], startedAt: r.started_at, finishedAt: r.finished_at };
    if (!staff) return base;
    const sub = db.get<{ id: string }>('SELECT id FROM submissions WHERE assignment_id = ? AND student_id = ?', [r.assignment_id, r.student_id]);
    const g = sub ? gradeOf(sub.id) : null;
    return {
      ...base,
      studentName: db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [r.student_id])?.name ?? '',
      rating: (r.rating as OralCheckView['rating']) ?? null,
      note: r.note,
      scores: r.scores ? (JSON.parse(r.scores) as OralCheckView['scores']) : [],
      workPercent: g && g.workMax ? (100 * g.workScore) / g.workMax : null,
    };
  };
  route('GET', '/assignments/:id/oral-check', (c, [id]) => {
    const u = requireStudent(c);
    const r = db.get<OralRow>('SELECT * FROM oral_checks WHERE assignment_id = ? AND student_id = ?', [id!, u.id]);
    return { check: r ? oralView(r, false) : null };
  });
  route('POST', '/assignments/:id/oral-check', (c, [id]) => {
    const u = requireStudent(c);
    const a = assignmentRow(id!);
    if (!isAssigned(a.id, u.id)) throw new HttpError(404, 'Assignment not found.');
    if (!a.oral_check) throw new HttpError(400, 'This assignment has no oral check.');
    const existing = db.get<OralRow>('SELECT * FROM oral_checks WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (existing) return { check: oralView(existing, false) };
    const sub = db.get<{ answers: string; submitted_at: string | null }>('SELECT answers, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (!sub?.submitted_at) throw new HttpError(409, 'Turn in your work first. The oral check comes after.');
    const plan = planOral(questionsOf(a, u.id), JSON.parse(sub.answers) as Record<string, string>);
    if (!plan.length) throw new HttpError(400, 'There are no answers to talk about.');
    const t = now(opts);
    const turns: OralTurn[] = [
      { role: 'tutor', text: ORAL_INTRO, at: t },
      { role: 'tutor', text: plan[0]!.prompt, questionN: plan[0]!.n, at: t },
    ];
    db.run('INSERT INTO oral_checks (id, assignment_id, student_id, turns, plan, started_at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), a.id, u.id, JSON.stringify(turns), JSON.stringify(plan), t]);
    return { check: oralView(db.get<OralRow>('SELECT * FROM oral_checks WHERE assignment_id = ? AND student_id = ?', [a.id, u.id])!, false) };
  });
  route('POST', '/oral-checks/:id/answer', async (c, [id]) => {
    const u = requireStudent(c);
    const r = db.get<OralRow>('SELECT * FROM oral_checks WHERE id = ? AND student_id = ?', [id!, u.id]);
    if (!r) throw new HttpError(404, 'Oral check not found.');
    if (r.status === 'done') throw new HttpError(409, 'This oral check is finished.');
    const text = str(c.body, 'text', { max: 3000 });
    const spoken = c.body.spoken === true;
    const plan = JSON.parse(r.plan) as OralPlanItem[];
    const turns = JSON.parse(r.turns) as OralTurn[];
    const item = plan[r.step]!;
    const t = now(opts);
    turns.push({ role: 'student', text, spoken, questionN: item.n, at: t });
    let step = r.step;
    const words = text.trim().split(/\s+/).length;
    if (words < 12 && !item.followed) {
      item.followed = true;
      turns.push({ role: 'tutor', text: ORAL_FOLLOW_UP, questionN: item.n, at: t });
    } else {
      step++;
      if (step < plan.length) turns.push({ role: 'tutor', text: plan[step]!.prompt, questionN: plan[step]!.n, at: t });
    }
    if (step < plan.length) {
      db.run('UPDATE oral_checks SET turns = ?, plan = ?, step = ? WHERE id = ?', [JSON.stringify(turns), JSON.stringify(plan), step, r.id]);
      return { check: oralView({ ...r, turns: JSON.stringify(turns), step }, false) };
    }
    // Finished: rate how well each answer was explained. The rating is only for the teacher.
    turns.push({ role: 'tutor', text: ORAL_DONE, at: t });
    const a = assignmentRow(r.assignment_id);
    const qs = questionsOf(a, u.id);
    const said = plan.map((p) => ({ n: p.n, text: turns.filter((x) => x.role === 'student' && x.questionN === p.n).map((x) => x.text).join(' '), q: qs.find((q) => q.id === p.questionId) }));
    let scores = said.map((x) => ({ n: x.n, ...scoreExplanation(x.text, x.q) }));
    const ai = schoolAi(u.school_id, 'oral check', a.class_id);
    if (ai.provider !== 'demo') {
      try {
        const raw = await callModel(ai, {
          system: ORAL_PROMPT,
          history: [{ role: 'user', content: said.map((x) => `Question ${x.n}: ${x.q?.prompt ?? ''}\nStudent's explanation: ${x.text}`).join('\n\n') }],
        });
        const parsed = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)) as { n: number; score: number; reason: string }[];
        scores = scores.map((s) => {
          const p = parsed.find((x) => Number(x.n) === s.n);
          return p ? { n: s.n, score: Math.max(0, Math.min(2, Math.round(Number(p.score)))), reason: String(p.reason ?? s.reason).slice(0, 200) } : s;
        });
      } catch (e) {
        log(`oral check model error: ${String(e)}`);
      }
    }
    const sub = db.get<{ id: string }>('SELECT id FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    const g = sub ? gradeOf(sub.id) : null;
    const rated = rateOral(scores, g && g.workMax ? (100 * g.workScore) / g.workMax : null);
    db.run("UPDATE oral_checks SET turns = ?, plan = ?, step = ?, status = 'done', rating = ?, note = ?, scores = ?, finished_at = ? WHERE id = ?", [
      JSON.stringify(turns),
      JSON.stringify(plan),
      step,
      rated.rating,
      rated.note,
      JSON.stringify(scores),
      t,
      r.id,
    ]);
    const k = classFor(a.class_id);
    publish(k.teacher_id, 'oral', { assignmentId: a.id, studentId: u.id });
    if (rated.mismatch)
      notifyOnce(k.teacher_id, {
        kind: 'integrity',
        title: `${u.name} couldn't explain their answers on ${a.title}`,
        body: rated.note,
        link: `work/${a.id}/${u.id}`,
        key: `oral:${a.id}:${u.id}`,
      });
    return { check: oralView(db.get<OralRow>('SELECT * FROM oral_checks WHERE id = ?', [r.id])!, false) };
  });
  route('GET', '/assignments/:id/oral-checks', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    return db.all<OralRow>('SELECT * FROM oral_checks WHERE assignment_id = ? ORDER BY started_at', [a.id]).map((r) => oralView(r, true));
  });
  route('GET', '/assignments/:id/students/:sid/oral-check', (c, [id, sid]) => {
    const { a } = workTarget(c, id!, sid!);
    const r = db.get<OralRow>('SELECT * FROM oral_checks WHERE assignment_id = ? AND student_id = ?', [a.id, sid!]);
    return { check: r ? oralView(r, true) : null };
  });

  // ---------- round 11: exam prep, practice tests, flashcards, goals, challenges, peer review, portfolio, careers, mood ----------
  const logActivity = (studentId: string, classId: string | null, kind: 'flashcard' | 'practice', ok: boolean) =>
    db.run('INSERT INTO activity_log (id, student_id, class_id, kind, ok, at) VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), studentId, classId, kind, ok ? 1 : 0, now(opts)]);
  const weekStart = (userId: string) => mondayOf(localDate(now(opts), localTz(userId)));
  const weekStartIso = (userId: string) => zonedToUtc(`${weekStart(userId)}T00:00`, localTz(userId));
  const myClasses = (studentId: string) => db.all<{ id: string; name: string }>('SELECT k.id, k.name FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? ORDER BY k.name', [studentId]);

  // Flashcards from the teacher's notes, reviewed with spacing.
  type CardRow = { id: string; class_id: string; front: string; back: string; source: string; created_at: string };
  const notesForCards = (classId: string) =>
    [
      ...db.all<{ materials: string }>("SELECT DISTINCT materials FROM assignments WHERE class_id = ? AND materials != '' AND practice_for IS NULL", [classId]).map((x) => x.materials),
    ].join('\n');
  route('GET', '/classes/:id/flashcards', (c, [id]) => {
    const u = requireUser(c);
    memberClass(u, id!);
    const cards = db.all<CardRow>('SELECT * FROM flashcards WHERE class_id = ? ORDER BY created_at, rowid', [id!]);
    return cards.map((x) => ({ id: x.id, front: x.front, back: x.back, source: x.source }));
  });
  route('POST', '/classes/:id/flashcards/generate', async (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const notes = (str(c.body, 'notes', { optional: true, max: 40000 }) || notesForCards(k.id)).slice(0, 40000);
    if (!notes.trim()) throw new HttpError(400, 'Add class notes to an assignment or lesson first, or paste notes here.');
    let cards: Card[] = [];
    const ai = schoolAi(u.school_id, 'flashcards', k.id);
    if (ai.provider !== 'demo') {
      try {
        const raw = await callModel(ai, { system: FLASHCARD_PROMPT, history: [{ role: 'user', content: notes }] });
        cards = (JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)) as Card[]).filter((x) => x.front && x.back).slice(0, 20).map((x) => ({ front: String(x.front).slice(0, 200), back: String(x.back).slice(0, 400) }));
      } catch (e) {
        log(`flashcards model error: ${String(e)}`);
      }
    }
    if (!cards.length) cards = cardsFromNotes(notes);
    const have = new Set(db.all<{ front: string }>('SELECT front FROM flashcards WHERE class_id = ?', [k.id]).map((x) => x.front.toLowerCase()));
    let added = 0;
    for (const card of cards) {
      if (have.has(card.front.toLowerCase())) continue;
      db.run("INSERT INTO flashcards (id, class_id, front, back, source, created_at) VALUES (?, ?, ?, ?, 'notes', ?)", [randomUUID(), k.id, card.front, card.back, now(opts)]);
      added++;
    }
    return { added };
  });
  route('POST', '/classes/:id/flashcards', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    const cid = randomUUID();
    db.run("INSERT INTO flashcards (id, class_id, front, back, source, created_at) VALUES (?, ?, ?, ?, 'teacher', ?)", [cid, k.id, str(c.body, 'front', { max: 200 }), str(c.body, 'back', { max: 400 }), now(opts)]);
    return { id: cid };
  });
  const cardOf = (c: Ctx, id: string) => {
    const card = db.get<CardRow>('SELECT * FROM flashcards WHERE id = ?', [id]);
    if (!card) throw new HttpError(404, 'Card not found.');
    teacherClass(requireStaff(c), card.class_id);
    return card;
  };
  route('PUT', '/flashcards/:id', (c, [id]) => {
    const card = cardOf(c, id!);
    db.run('UPDATE flashcards SET front = ?, back = ? WHERE id = ?', [str(c.body, 'front', { max: 200 }), str(c.body, 'back', { max: 400 }), card.id]);
    return { ok: true };
  });
  route('DELETE', '/flashcards/:id', (c, [id]) => {
    const card = cardOf(c, id!);
    db.run('DELETE FROM flashcards WHERE id = ?', [card.id]);
    return { ok: true };
  });
  route('GET', '/me/flashcards', (c) => {
    const u = requireStudent(c);
    const t = now(opts);
    return myClasses(u.id).map((k) => {
      const cards = db.all<CardRow & { step: number | null; due: string | null }>(
        'SELECT f.*, r.step, r.due FROM flashcards f LEFT JOIN flashcard_reviews r ON r.card_id = f.id AND r.student_id = ? WHERE f.class_id = ? ORDER BY f.created_at, f.rowid',
        [u.id, k.id],
      );
      const due = cards.filter((x) => !x.due || x.due <= t);
      return {
        classId: k.id,
        className: k.name,
        total: cards.length,
        learned: cards.filter((x) => (x.step ?? 0) >= 2).length,
        due: due.slice(0, 20).map((x) => ({ id: x.id, front: x.front, back: x.back, isNew: x.step === null })),
        dueCount: due.length,
      };
    });
  });
  route('POST', '/me/flashcards/:id/review', (c, [id]) => {
    const u = requireStudent(c);
    const card = db.get<CardRow>('SELECT * FROM flashcards WHERE id = ?', [id!]);
    if (!card || !isEnrolled(card.class_id, u.id)) throw new HttpError(404, 'Card not found.');
    const knew = c.body.knew === true;
    const r = db.get<{ step: number }>('SELECT step FROM flashcard_reviews WHERE student_id = ? AND card_id = ?', [u.id, card.id]);
    const step = knew ? Math.min(REVIEW_INTERVALS.length - 1, (r?.step ?? -1) + 1) : 0;
    // A miss comes back in ten minutes; a hit waits the spaced interval for its step.
    const due = knew ? new Date(Date.parse(now(opts)) + REVIEW_INTERVALS[step]! * 86400_000).toISOString() : new Date(Date.parse(now(opts)) + 10 * 60_000).toISOString();
    db.run(
      'INSERT INTO flashcard_reviews (student_id, card_id, step, due, last_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (student_id, card_id) DO UPDATE SET step = excluded.step, due = excluded.due, last_at = excluded.last_at',
      [u.id, card.id, step, due, now(opts)],
    );
    logActivity(u.id, card.class_id, 'flashcard', knew);
    tickChallenges(card.class_id);
    return { step, due, nextInDays: knew ? REVIEW_INTERVALS[step] : 0 };
  });

  // Weekly goals, shown in the study hub.
  type GoalRow = { id: string; student_id: string; week_of: string; kind: string; text: string; target: number; done: number; created_at: string };
  const GOAL_KINDS: Record<string, (n: number) => string> = {
    flashcards: (n) => `Review ${n} flashcards`,
    practice: (n) => `Answer ${n} practice questions`,
    ontime: () => 'Turn in everything due this week on time',
    custom: () => '',
  };
  const goalProgress = (g: GoalRow): number => {
    const since = weekStartIso(g.student_id);
    if (g.kind === 'flashcards' || g.kind === 'practice')
      return Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log WHERE student_id = ? AND kind = ? AND at >= ?', [g.student_id, g.kind === 'flashcards' ? 'flashcard' : 'practice', since])?.n ?? 0);
    if (g.kind === 'ontime') {
      const end = new Date(Date.parse(since) + 7 * 86400_000).toISOString();
      const rows = db.all<{ due: string; submitted_at: string | null }>(
        `SELECT COALESCE(t.due_override, a.due_at) AS due, s.submitted_at FROM assignment_targets t JOIN assignments a ON a.id = t.assignment_id
         LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = t.student_id
         WHERE t.student_id = ? AND t.excused = 0 AND a.status = 'published' AND COALESCE(t.due_override, a.due_at) >= ? AND COALESCE(t.due_override, a.due_at) < ? AND COALESCE(t.due_override, a.due_at) <= ?`,
        [g.student_id, since, end, now(opts)],
      );
      return rows.every((r) => r.submitted_at && r.submitted_at <= r.due) ? 1 : 0;
    }
    return g.done ? 1 : 0;
  };
  const goalView = (g: GoalRow) => {
    const progress = goalProgress(g);
    return { id: g.id, kind: g.kind, text: g.text, target: g.target, progress: Math.min(progress, g.target), done: progress >= g.target };
  };
  route('GET', '/me/goals', (c) => {
    const u = requireStudent(c);
    const week = weekStart(u.id);
    const goals = db.all<GoalRow>('SELECT * FROM goals WHERE student_id = ? AND week_of = ? ORDER BY created_at', [u.id, week]).map(goalView);
    const due = db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM flashcards f JOIN enrollments e ON e.class_id = f.class_id LEFT JOIN flashcard_reviews r ON r.card_id = f.id AND r.student_id = e.student_id WHERE e.student_id = ? AND (r.due IS NULL OR r.due <= ?)",
      [u.id, now(opts)],
    )?.n;
    const suggestions = [
      { kind: 'flashcards', target: Math.max(10, Math.min(40, Math.round(Number(due ?? 0) / 5) * 5 || 20)) },
      { kind: 'practice', target: 15 },
      { kind: 'ontime', target: 1 },
    ]
      .filter((x) => !goals.some((g) => g.kind === x.kind))
      .map((x) => ({ ...x, text: GOAL_KINDS[x.kind]!(x.target) }));
    return { weekOf: week, goals, suggestions };
  });
  route('POST', '/me/goals', (c) => {
    const u = requireStudent(c);
    const week = weekStart(u.id);
    if (Number(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM goals WHERE student_id = ? AND week_of = ?', [u.id, week])?.n ?? 0) >= 3) throw new HttpError(400, 'Three goals a week is plenty. Finish or remove one first.');
    const kind = str(c.body, 'kind', { max: 20 });
    if (!(kind in GOAL_KINDS)) throw new HttpError(400, 'Pick a goal.');
    const target = kind === 'custom' || kind === 'ontime' ? 1 : (num(c.body, 'target', 20, 1, 500) ?? 20);
    const text = kind === 'custom' ? str(c.body, 'text', { max: 140 }) : GOAL_KINDS[kind]!(target);
    const gid = randomUUID();
    db.run('INSERT INTO goals (id, student_id, week_of, kind, text, target, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [gid, u.id, week, kind, text, target, now(opts)]);
    return goalView(db.get<GoalRow>('SELECT * FROM goals WHERE id = ?', [gid])!);
  });
  route('PUT', '/me/goals/:id', (c, [id]) => {
    const u = requireStudent(c);
    const g = db.get<GoalRow>('SELECT * FROM goals WHERE id = ? AND student_id = ?', [id!, u.id]);
    if (!g) throw new HttpError(404, 'Goal not found.');
    if (g.kind !== 'custom') throw new HttpError(400, 'This goal ticks itself off as you go.');
    db.run('UPDATE goals SET done = ? WHERE id = ?', [c.body.done ? 1 : 0, g.id]);
    return goalView({ ...g, done: c.body.done ? 1 : 0 });
  });
  route('DELETE', '/me/goals/:id', (c, [id]) => {
    const u = requireStudent(c);
    db.run('DELETE FROM goals WHERE id = ? AND student_id = ?', [id!, u.id]);
    return { ok: true };
  });

  // Class challenges: the whole class works toward one target together. No rankings.
  type ChallengeRow = { id: string; class_id: string; title: string; kind: string; target: number; starts_at: string; ends_at: string; done_at: string | null; created_at: string };
  const challengeTotal = (ch: ChallengeRow) =>
    db.get<{ n: number; p: number }>('SELECT COUNT(*) AS n, COUNT(DISTINCT student_id) AS p FROM activity_log WHERE class_id = ? AND kind = ? AND at >= ? AND at <= ?', [
      ch.class_id,
      ch.kind === 'flashcards' ? 'flashcard' : 'practice',
      ch.starts_at,
      ch.ends_at,
    ]) ?? { n: 0, p: 0 };
  const challengeView = (ch: ChallengeRow, studentId?: string) => {
    const t = challengeTotal(ch);
    const mine = studentId
      ? Number(
          db.get<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log WHERE class_id = ? AND student_id = ? AND kind = ? AND at >= ? AND at <= ?', [
            ch.class_id,
            studentId,
            ch.kind === 'flashcards' ? 'flashcard' : 'practice',
            ch.starts_at,
            ch.ends_at,
          ])?.n ?? 0,
        )
      : undefined;
    return { id: ch.id, title: ch.title, kind: ch.kind, target: ch.target, total: Number(t.n), participants: Number(t.p), mine, startsAt: ch.starts_at, endsAt: ch.ends_at, done: !!ch.done_at || Number(t.n) >= ch.target, ended: ch.ends_at < now(opts) };
  };
  const tickChallenges = (classId: string) => {
    for (const ch of db.all<ChallengeRow>('SELECT * FROM challenges WHERE class_id = ? AND done_at IS NULL AND starts_at <= ? AND ends_at >= ?', [classId, now(opts), now(opts)])) {
      if (Number(challengeTotal(ch).n) < ch.target) continue;
      db.run('UPDATE challenges SET done_at = ? WHERE id = ?', [now(opts), ch.id]);
      const k = classFor(classId);
      for (const sid of classStudents(classId, '')) notify(sid, { kind: 'challenge', title: `Challenge complete: ${ch.title}`, body: `${k.name} reached ${ch.target} together. Nice teamwork.`, link: `class/${classId}` });
      notify(k.teacher_id, { kind: 'challenge', title: `${k.name} finished “${ch.title}”`, body: `The class reached ${ch.target}.`, link: `class/${classId}/challenges` });
    }
  };
  route('GET', '/classes/:id/challenges', (c, [id]) => {
    const u = requireUser(c);
    memberClass(u, id!);
    return db.all<ChallengeRow>('SELECT * FROM challenges WHERE class_id = ? ORDER BY ends_at DESC', [id!]).map((ch) => challengeView(ch, u.role === 'student' ? u.id : undefined));
  });
  route('POST', '/classes/:id/challenges', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const kind = str(c.body, 'kind', { max: 20 });
    if (kind !== 'flashcards' && kind !== 'practice') throw new HttpError(400, 'Pick flashcards or practice questions.');
    const target = num(c.body, 'target', 200, 5, 100000) ?? 200;
    const days = num(c.body, 'days', 7, 1, 60) ?? 7;
    const chid = randomUUID();
    const starts = now(opts);
    const ends = new Date(Date.parse(starts) + days * 86400_000).toISOString();
    const title = str(c.body, 'title', { optional: true, max: 100 }) || `${target} ${kind === 'flashcards' ? 'flashcards' : 'practice questions'} in ${days} days`;
    db.run('INSERT INTO challenges (id, class_id, title, kind, target, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [chid, k.id, title, kind, target, starts, ends, starts]);
    for (const sid of classStudents(k.id, '')) notify(sid, { kind: 'challenge', title: `New class challenge in ${k.name}`, body: `${title}. Everyone's ${kind === 'flashcards' ? 'flashcard reviews' : 'practice answers'} count toward it.`, link: `class/${k.id}` });
    return { id: chid };
  });
  route('DELETE', '/challenges/:id', (c, [id]) => {
    const ch = db.get<ChallengeRow>('SELECT * FROM challenges WHERE id = ?', [id!]);
    if (!ch) throw new HttpError(404, 'Challenge not found.');
    teacherClass(requireStaff(c), ch.class_id);
    db.run('DELETE FROM challenges WHERE id = ?', [ch.id]);
    return { ok: true };
  });

  // Peer review with the teacher's rubric, and a kindness and specifics check before a comment is sent.
  type PeerRow = { id: string; assignment_id: string; question_id: string; reviewer_id: string; author_id: string; levels: string; comment: string; status: 'assigned' | 'submitted'; hidden: number; created_at: string; submitted_at: string | null };
  route('POST', '/assignments/:id/peer-review', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    const k = teacherClass(u, a.class_id);
    const qs = JSON.parse(a.questions) as Question[];
    const q = c.body.questionId ? qs.find((x) => x.id === c.body.questionId) : qs.find((x) => x.type === 'long');
    if (!q || q.type !== 'long') throw new HttpError(400, 'Peer review needs a written-answer question.');
    const per = num(c.body, 'per', 2, 1, 4) ?? 2;
    const authors = db
      .all<{ student_id: string; answers: string }>('SELECT student_id, answers FROM submissions WHERE assignment_id = ? AND submitted_at IS NOT NULL', [a.id])
      .filter((x) => ((JSON.parse(x.answers) as Record<string, string>)[q.id] ?? '').trim().split(/\s+/).length >= 10)
      .map((x) => x.student_id);
    if (authors.length < 2) throw new HttpError(400, 'At least two students need to have turned in a written answer.');
    const pairs = pairReviewers(authors, per, seeded(`${a.id}:${q.id}:${now(opts)}`));
    let made = 0;
    for (const p of pairs) {
      const r = db.run("INSERT OR IGNORE INTO peer_reviews (id, assignment_id, question_id, reviewer_id, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [randomUUID(), a.id, q.id, p.reviewer, p.author, now(opts)]);
      made += Number((r as { changes?: number }).changes ?? 1);
    }
    db.run('UPDATE assignments SET peer_review = 1 WHERE id = ?', [a.id]);
    for (const sid of new Set(pairs.map((p) => p.reviewer)))
      notify(sid, { kind: 'peer', title: `Peer review in ${k.name}`, body: `Read ${per} classmates' answers to ${a.title} and give them kind, specific feedback.`, link: 'peer-review', key: `peer:${a.id}:${sid}` });
    return { reviews: made, students: authors.length };
  });
  const rubricFor = (q: Question | undefined) => (q?.rubricId ? db.get<{ id: string; title: string; criteria: string }>('SELECT id, title, criteria FROM rubrics WHERE id = ?', [q.rubricId]) : null);
  const peerQuestion = (r: PeerRow) => (JSON.parse(assignmentRow(r.assignment_id).questions) as Question[]).find((q) => q.id === r.question_id);
  route('GET', '/me/peer-reviews', (c) => {
    const u = requireStudent(c);
    const answerOf = (aid: string, sid: string, qid: string) => (JSON.parse(db.get<{ answers: string }>('SELECT answers FROM submissions WHERE assignment_id = ? AND student_id = ?', [aid, sid])?.answers ?? '{}') as Record<string, string>)[qid] ?? '';
    const view = (r: PeerRow, mine: boolean) => {
      const a = assignmentRow(r.assignment_id);
      const q = peerQuestion(r);
      const rb = rubricFor(q);
      return {
        id: r.id,
        assignmentId: a.id,
        assignmentTitle: a.title,
        className: classFor(a.class_id).name,
        question: q?.prompt ?? '',
        answer: mine ? answerOf(a.id, r.author_id, r.question_id) : undefined,
        rubric: rb ? { title: rb.title, criteria: JSON.parse(rb.criteria) as unknown[] } : null,
        levels: JSON.parse(r.levels) as Record<string, number>,
        comment: r.comment,
        status: r.status,
        submittedAt: r.submitted_at,
      };
    };
    return {
      toDo: db.all<PeerRow>('SELECT * FROM peer_reviews WHERE reviewer_id = ? ORDER BY created_at, rowid', [u.id]).map((r) => view(r, true)),
      received: db.all<PeerRow>("SELECT * FROM peer_reviews WHERE author_id = ? AND status = 'submitted' AND hidden = 0 ORDER BY submitted_at", [u.id]).map((r) => view(r, false)),
    };
  });
  const checkComment = async (u: UserRow, text: string): Promise<PeerCheck> => {
    const base = checkPeerComment(text);
    const ai = schoolAi(u.school_id, 'peer review check', null);
    if (ai.provider === 'demo' || !text.trim()) return base;
    try {
      const raw = await callModel(ai, {
        system:
          'You check a secondary-school student\'s feedback on a classmate\'s work before it is sent. It must be kind and specific and suggest one thing to try. Never rewrite it. Reply with JSON only: {"ok": true|false, "issues": ["..."], "tips": ["..."]}. Issues block sending (unkind, vague, personal). Tips are optional.',
        history: [{ role: 'user', content: text }],
      });
      const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { ok?: boolean; issues?: string[]; tips?: string[] };
      const issues = [...new Set([...base.issues, ...(j.issues ?? []).map((x) => String(x).slice(0, 200))])];
      return { ok: issues.length === 0, issues, tips: [...new Set([...base.tips, ...(j.tips ?? []).map((x) => String(x).slice(0, 200))])].slice(0, 3) };
    } catch {
      return base;
    }
  };
  const myPeer = (c: Ctx, id: string) => {
    const u = requireStudent(c);
    const r = db.get<PeerRow>('SELECT * FROM peer_reviews WHERE id = ? AND reviewer_id = ?', [id, u.id]);
    if (!r) throw new HttpError(404, 'Review not found.');
    return { u, r };
  };
  route('POST', '/peer-reviews/:id/check', async (c, [id]) => {
    const { u } = myPeer(c, id!);
    return checkComment(u, str(c.body, 'comment', { optional: true, max: 3000 }));
  });
  route('POST', '/peer-reviews/:id', async (c, [id]) => {
    const { u, r } = myPeer(c, id!);
    if (r.status === 'submitted') throw new HttpError(409, 'You already sent this review.');
    const comment = str(c.body, 'comment', { max: 3000 });
    const check = await checkComment(u, comment);
    if (!check.ok) throw new HttpError(400, check.issues.join(' '));
    const rb = rubricFor(peerQuestion(r));
    const levels: Record<string, number> = {};
    if (rb && c.body.levels && typeof c.body.levels === 'object') for (const [k2, v] of Object.entries(c.body.levels as Record<string, unknown>)) if (Number.isFinite(Number(v))) levels[k2.slice(0, 40)] = Math.round(Number(v));
    db.run("UPDATE peer_reviews SET comment = ?, levels = ?, status = 'submitted', submitted_at = ? WHERE id = ?", [comment, JSON.stringify(levels), now(opts), r.id]);
    const a = assignmentRow(r.assignment_id);
    notify(r.author_id, { kind: 'peer', title: `A classmate reviewed your answer on ${a.title}`, body: 'Read their feedback on your peer review page.', link: 'peer-review' });
    return { ok: true };
  });
  route('GET', '/assignments/:id/peer-reviews', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const name = (sid: string) => db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [sid])?.name ?? '';
    return db.all<PeerRow>('SELECT * FROM peer_reviews WHERE assignment_id = ? ORDER BY created_at, rowid', [a.id]).map((r) => ({
      id: r.id,
      reviewer: name(r.reviewer_id),
      author: name(r.author_id),
      status: r.status,
      comment: r.comment,
      levels: JSON.parse(r.levels) as Record<string, number>,
      hidden: !!r.hidden,
      submittedAt: r.submitted_at,
    }));
  });
  route('PUT', '/peer-reviews/:id/hide', (c, [id]) => {
    const u = requireStaff(c);
    const r = db.get<PeerRow>('SELECT * FROM peer_reviews WHERE id = ?', [id!]);
    if (!r) throw new HttpError(404, 'Review not found.');
    teacherClass(u, assignmentRow(r.assignment_id).class_id);
    db.run('UPDATE peer_reviews SET hidden = ? WHERE id = ?', [c.body.hidden === false ? 0 : 1, r.id]);
    return { ok: true };
  });

  // Portfolio: work the student is proud of, kept across classes and years.
  type PortRow = { id: string; student_id: string; assignment_id: string | null; title: string; class_name: string; content: string; reflection: string; percent: number | null; skills: string; created_at: string };
  const portView = (p: PortRow) => ({ id: p.id, assignmentId: p.assignment_id, title: p.title, className: p.class_name, content: p.content, reflection: p.reflection, percent: p.percent, skills: JSON.parse(p.skills) as string[], createdAt: p.created_at });
  route('GET', '/me/portfolio', (c) => {
    const u = requireStudent(c);
    const items = db.all<PortRow>('SELECT * FROM portfolio_items WHERE student_id = ? ORDER BY created_at DESC', [u.id]).map(portView);
    const added = new Set(items.map((x) => x.assignmentId));
    const candidates = db
      .all<{ id: string; title: string; class_name: string; submitted_at: string }>(
        `SELECT a.id, a.title, k.name AS class_name, s.submitted_at FROM submissions s JOIN assignments a ON a.id = s.assignment_id JOIN classes k ON k.id = a.class_id
         WHERE s.student_id = ? AND s.submitted_at IS NOT NULL AND a.practice_for IS NULL ORDER BY s.submitted_at DESC LIMIT 30`,
        [u.id],
      )
      .filter((x) => !added.has(x.id))
      .map((x) => {
        const rel = releasedSubmission(x.id, u.id);
        return { assignmentId: x.id, title: x.title, className: x.class_name, submittedAt: x.submitted_at, percent: rel && rel.grade.workMax ? (100 * rel.grade.workScore) / rel.grade.workMax : null };
      });
    return { items, candidates };
  });
  route('POST', '/me/portfolio', (c) => {
    const u = requireStudent(c);
    const aid = str(c.body, 'assignmentId', { max: 64 });
    const a = assignmentRow(aid);
    const sub = db.get<{ answers: string; submitted_at: string | null }>('SELECT answers, submitted_at FROM submissions WHERE assignment_id = ? AND student_id = ?', [a.id, u.id]);
    if (!sub?.submitted_at) throw new HttpError(400, 'Only work you have turned in can go in your portfolio.');
    if (db.get('SELECT 1 FROM portfolio_items WHERE student_id = ? AND assignment_id = ?', [u.id, a.id])) throw new HttpError(409, 'That work is already in your portfolio.');
    const answers = JSON.parse(sub.answers) as Record<string, string>;
    const qs = questionsOf(a, u.id);
    const pick = qs.filter((q) => q.type === 'long' && answers[q.id]);
    const shown = (pick.length ? pick : qs.filter((q) => answers[q.id])).slice(0, 4);
    const content = shown.map((q) => `**${q.prompt}**\n\n${answers[q.id]}`).join('\n\n');
    const rel = releasedSubmission(a.id, u.id);
    const skills = [...new Set(qs.flatMap((q) => q.skills ?? []))].slice(0, 6);
    const pid = randomUUID();
    db.run('INSERT INTO portfolio_items (id, student_id, assignment_id, title, class_name, content, reflection, percent, skills, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      pid,
      u.id,
      a.id,
      str(c.body, 'title', { optional: true, max: 120 }) || a.title,
      classFor(a.class_id).name,
      content,
      str(c.body, 'reflection', { optional: true, max: 2000 }),
      rel && rel.grade.workMax ? (100 * rel.grade.workScore) / rel.grade.workMax : null,
      JSON.stringify(skills),
      now(opts),
    ]);
    return portView(db.get<PortRow>('SELECT * FROM portfolio_items WHERE id = ?', [pid])!);
  });
  route('PUT', '/me/portfolio/:id', (c, [id]) => {
    const u = requireStudent(c);
    db.run('UPDATE portfolio_items SET reflection = ? WHERE id = ? AND student_id = ?', [str(c.body, 'reflection', { optional: true, max: 2000 }), id!, u.id]);
    return { ok: true };
  });
  route('DELETE', '/me/portfolio/:id', (c, [id]) => {
    const u = requireStudent(c);
    db.run('DELETE FROM portfolio_items WHERE id = ? AND student_id = ?', [id!, u.id]);
    return { ok: true };
  });
  route('GET', '/students/:id/portfolio', (c, [id]) => {
    const u = requireUser(c);
    const ok =
      u.role === 'parent'
        ? !!db.get('SELECT 1 FROM open_links WHERE parent_id = ? AND student_id = ?', [u.id, id!])
        : u.role !== 'student' && (u.role === 'admin' ? !!db.get('SELECT 1 FROM users WHERE id = ? AND school_id = ?', [id!, u.school_id]) : staffClassIds(u).some((k) => isEnrolled(k, id!)));
    if (!ok) throw new HttpError(403, 'Not your student.');
    return db.all<PortRow>('SELECT * FROM portfolio_items WHERE student_id = ? ORDER BY created_at DESC', [id!]).map(portView);
  });

  // Careers that use the skills a student is strongest in.
  route('GET', '/me/careers', (c) => {
    const u = requireStudent(c);
    const skills = myClasses(u.id).flatMap((k) => learningMap(k.id, u.id, true).skills);
    return careersFor(skills.filter((s) => s.attempts > 0));
  });

  // Exam prep: a day-by-day plan before the next test, and practice tests with fresh questions.
  const nextTest = (classId: string, studentId: string) => {
    const horizon = new Date(Date.parse(now(opts)) + 21 * 86400_000).toISOString();
    const a = db.get<{ id: string; title: string; due: string }>(
      `SELECT a.id, a.title, COALESCE(t.due_override, a.due_at) AS due FROM assignments a JOIN assignment_targets t ON t.assignment_id = a.id AND t.student_id = ?
       WHERE a.class_id = ? AND a.kind = 'test' AND a.status = 'published' AND COALESCE(t.due_override, a.due_at) > ? AND COALESCE(t.due_override, a.due_at) <= ?
       AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.assignment_id = a.id AND s.student_id = t.student_id AND s.submitted_at IS NOT NULL)
       ORDER BY due LIMIT 1`,
      [studentId, classId, now(opts), horizon],
    );
    const e = db.get<{ id: string; title: string; starts_at: string; all_day: number }>("SELECT id, title, starts_at, all_day FROM class_events WHERE class_id = ? AND kind = 'test' AND starts_at > ? AND starts_at <= ? ORDER BY starts_at LIMIT 1", [classId, now(opts), horizon]);
    if (a && (!e || a.due <= e.starts_at)) return { title: a.title, at: a.due, allDay: false, assignmentId: a.id };
    return e ? { title: e.title, at: e.starts_at, allDay: !!e.all_day, assignmentId: null } : null;
  };
  route('GET', '/me/exam-prep', (c) => {
    const u = requireStudent(c);
    const tz = localTz(u.id);
    const today = localDate(now(opts), tz);
    return myClasses(u.id)
      .map((k) => {
        const test = nextTest(k.id, u.id);
        if (!test) return null;
        const map = learningMap(k.id, u.id, true);
        // The test's own skills when it is an assignment, otherwise the strands the class has started.
        const testCodes = new Set(test.assignmentId ? (JSON.parse(assignmentRow(test.assignmentId).questions) as Question[]).flatMap((q) => q.skills ?? []) : []);
        const strands = new Set(map.skills.map((s) => s.strand));
        const relevant = (s: { code: string; strand: string }) => (testCodes.size ? testCodes.has(s.code) : strands.has(s.strand));
        const weak = [
          ...map.skills.filter((s) => s.mastery < 80).sort((x, y) => x.mastery - y.mastery).map((s) => ({ code: s.code, description: s.description, mastery: Math.round(s.mastery) })),
          // Untried skills only when the test covers them (or, for a calendar test, the strands the class has started).
          ...map.untested.filter(relevant).slice(0, 3).map((s) => ({ code: s.code, description: s.description, mastery: null })),
        ].filter((s) => hasGenerator(s.code) || bankQuestions(s.code).length);
        const testDay = localDate(test.at, tz);
        const days: string[] = [];
        for (let d = today; d < testDay && days.length < 14; d = addDays(d, 1)) days.push(d);
        return { classId: k.id, className: k.name, test, weak: weak.slice(0, 6), plan: examPlan(days.length ? days : [today], weak) };
      })
      .filter(Boolean);
  });
  route('POST', '/me/practice-test', (c) => {
    const u = requireStudent(c);
    const classId = str(c.body, 'classId', { max: 64 });
    if (!isEnrolled(classId, u.id)) throw new HttpError(403, 'You are not in this class.');
    const map = learningMap(classId, u.id, true);
    const codes =
      Array.isArray(c.body.codes) && c.body.codes.length
        ? (c.body.codes as unknown[]).map(String).slice(0, 6)
        : [
            ...map.skills.filter((s) => s.mastery < 80).sort((x, y) => x.mastery - y.mastery).map((s) => s.code),
            ...map.untested.filter((s) => map.skills.some((k2) => k2.strand === s.strand)).map((s) => s.code),
          ].slice(0, 4);
    const made = Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignments WHERE practice_for = ? AND class_id = ? AND title LIKE 'Practice test%'", [u.id, classId])?.n ?? 0);
    const seedKey = `${u.id}:${now(opts)}:${made}`;
    const avoid = new Set<string>();
    let questions = codes.flatMap((code) => questionsForSkill(code, 2, `${seedKey}:${code}`, avoid));
    if (questions.length < 4) questions = [...questions, ...map.skills.map((s) => s.code).filter((x) => !codes.includes(x)).flatMap((code) => questionsForSkill(code, 1, `${seedKey}:${code}`, avoid))].slice(0, 8);
    if (!questions.length) throw new HttpError(400, 'There are no practice questions for this class yet.');
    const test = nextTest(classId, u.id);
    const row = insertAssignment({
      id: randomUUID(),
      class_id: classId,
      title: `Practice test${test ? `: ${test.title}` : ''}`,
      kind: 'practice',
      instructions: 'A practice test with fresh numbers on the skills you most need. Time yourself: about 2 minutes a question. It does not count toward your grade, and you see every answer as soon as you turn it in.',
      materials: '',
      questions: JSON.stringify(questions.slice(0, 8)),
      ai_mode: 'off',
      ai_max_messages: 0,
      ai_blocked_topics: '',
      ai_weight: 0,
      time_limit_min: Math.max(10, questions.slice(0, 8).length * 2),
      due_at: null,
      status: 'draft',
      target_group: '__individual__',
      practice_of: null,
      practice_for: u.id,
    });
    publishAssignment(row, classFor(classId).teacher_id, 'practice');
    assignToStudents(row, [u.id], 'practice');
    return { id: row.id, questions: questions.slice(0, 8).length };
  });

  // Mood check-in: optional, private, and only the school counsellor can read it.
  const counsellorOf = (schoolId: string) => db.get<{ counsellor_id: string | null }>('SELECT counsellor_id FROM schools WHERE id = ?', [schoolId])?.counsellor_id ?? null;
  route('GET', '/school/counsellor', (c) => {
    const u = requireAdmin(c);
    const id = counsellorOf(u.school_id);
    return { counsellorId: id, staff: db.all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != '' ORDER BY name", [u.school_id]) };
  });
  route('PUT', '/school/counsellor', (c) => {
    const u = requireAdmin(c);
    const id = c.body.userId ? String(c.body.userId) : null;
    if (id && !db.get("SELECT 1 FROM users WHERE id = ? AND school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [id, u.school_id])) throw new HttpError(404, 'Staff member not found.');
    db.run('UPDATE schools SET counsellor_id = ? WHERE id = ?', [id, u.school_id]);
    return { counsellorId: id };
  });
  route('GET', '/me/mood', (c) => {
    const u = requireStudent(c);
    const today = localDate(now(opts), localTz(u.id));
    const recent = db.all<{ day: string; mood: number }>('SELECT day, mood FROM mood_checkins WHERE student_id = ? ORDER BY day DESC LIMIT 14', [u.id]);
    return { enabled: !!counsellorOf(u.school_id), moods: MOODS, today: recent.find((x) => x.day === today) ?? null, recent: recent.reverse() };
  });
  route('POST', '/me/mood', (c) => {
    const u = requireStudent(c);
    const counsellor = counsellorOf(u.school_id);
    if (!counsellor) throw new HttpError(400, 'Check-ins are not set up at your school.');
    const mood = num(c.body, 'mood', 3, 1, 5) ?? 3;
    const note = str(c.body, 'note', { optional: true, max: 1000 });
    const day = localDate(now(opts), localTz(u.id));
    const care = moodNeedsCare(mood, note);
    db.run(
      'INSERT INTO mood_checkins (id, student_id, school_id, day, mood, note, care, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (student_id, day) DO UPDATE SET mood = excluded.mood, note = excluded.note, care = excluded.care, seen_at = NULL, created_at = excluded.created_at',
      [randomUUID(), u.id, u.school_id, day, mood, note, care, now(opts)],
    );
    if (care === 'urgent') notify(counsellor, { kind: 'safety', title: `Urgent: check in with ${u.name} today`, body: 'Their check-in note may show they are at risk.', link: 'checkins' });
    else if (care === 'low') notifyOnce(counsellor, { kind: 'checkin', title: `${u.name} is having a hard day`, body: `They checked in as “${MOODS[mood - 1]}”.`, link: 'checkins', key: `mood:${u.id}:${day}` });
    return { ok: true, care, support: care ? SUPPORT : null };
  });
  route('GET', '/counsellor/checkins', (c) => {
    const u = requireStaff(c);
    if (counsellorOf(u.school_id) !== u.id) throw new HttpError(403, 'Only the school counsellor can read check-ins.');
    const since = addDays(localDate(now(opts), localTz(u.id)), -14);
    const rows = db.all<{ id: string; student_id: string; name: string; day: string; mood: number; note: string; care: string | null; seen_at: string | null; created_at: string }>(
      'SELECT m.id, m.student_id, u.name, m.day, m.mood, m.note, m.care, m.seen_at, m.created_at FROM mood_checkins m JOIN users u ON u.id = m.student_id WHERE m.school_id = ? AND m.day >= ? ORDER BY m.day DESC, m.created_at DESC',
      [u.school_id, since],
    );
    const flagged = rows.filter((r) => r.care || r.note.trim());
    return {
      moods: MOODS,
      flagged: flagged.map((r) => ({ id: r.id, studentId: r.student_id, name: r.name, day: r.day, mood: r.mood, note: r.note, care: r.care, seen: !!r.seen_at })),
      counts: MOODS.map((_, i) => rows.filter((r) => r.mood === i + 1).length),
      total: rows.length,
    };
  });
  route('PUT', '/counsellor/checkins/:id/seen', (c, [id]) => {
    const u = requireStaff(c);
    if (counsellorOf(u.school_id) !== u.id) throw new HttpError(403, 'Only the school counsellor can read check-ins.');
    db.run('UPDATE mood_checkins SET seen_at = ? WHERE id = ? AND school_id = ?', [c.body.seen === false ? null : now(opts), id!, u.school_id]);
    return { ok: true };
  });

  // ---------- round 12: interviews, forms and fees, home languages, announcements, AI policy, guides, districts, class list sync ----------

  const guessGrade = (name: string) => {
    const m = /\b(9|10|11|12)\b/.exec(name);
    return m ? Number(m[1]) : null;
  };
  const schoolPolicy = (schoolId: string): AiPolicyDefaults => {
    const raw = db.get<{ ai_policy: string }>('SELECT ai_policy FROM schools WHERE id = ?', [schoolId])?.ai_policy;
    try {
      return raw ? cleanPolicy(JSON.parse(raw)) : DEFAULT_POLICY;
    } catch {
      return DEFAULT_POLICY;
    }
  };
  const schoolName = (schoolId: string) => db.get<{ name: string }>('SELECT name FROM schools WHERE id = ?', [schoolId])?.name ?? '';
  const nameOf = (id: string | null) => (id ? (db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [id])?.name ?? '') : '');
  const ids = (raw: string) => {
    try {
      const v = JSON.parse(raw) as unknown;
      return Array.isArray(v) ? v.map(String) : [];
    } catch {
      return [];
    }
  };
  const nums = (raw: string) => ids(raw).map(Number).filter(Number.isFinite);
  const studentClassRows = (sid: string) => db.all<{ id: string; grade: number | null; name: string }>('SELECT k.id, k.grade, k.name FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ?', [sid]);
  const parentsOf = (sid: string) => db.all<{ parent_id: string }>('SELECT parent_id FROM open_links WHERE student_id = ?', [sid]).map((r) => r.parent_id);
  const cleanIdList = (v: unknown) => (Array.isArray(v) ? v.map(String).slice(0, 100) : []);
  const cleanGrades = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 12))] : []);
  /** A student is in a target when no classes or grades are named, or one of their classes or grades is. */
  const studentInTarget = (sid: string, classIds: string[], grades: number[]) => {
    if (!classIds.length && !grades.length) return true;
    return studentClassRows(sid).some((k) => classIds.includes(k.id) || (k.grade !== null && grades.includes(k.grade)));
  };
  const targetStudents = (schoolId: string, classIds: string[], grades: number[]) =>
    db
      .all<{ id: string; name: string }>("SELECT id, name FROM users WHERE school_id = ? AND role = 'student' ORDER BY name", [schoolId])
      .filter((s) => studentInTarget(s.id, classIds, grades));
  /** Teachers may only target their own classes; admins may target anything in the school. */
  const checkTargets = (u: UserRow, classIds: string[]) => {
    const mine = staffClassIds(u);
    for (const id of classIds) {
      const k = db.get<ClassRow>('SELECT * FROM classes WHERE id = ?', [id]);
      if (!k || k.school_id !== u.school_id) throw new HttpError(404, 'Class not found.');
      if (u.role !== 'admin' && !mine.includes(id)) throw new HttpError(403, 'You can only send to your own classes.');
    }
    if (u.role !== 'admin' && !classIds.length) throw new HttpError(400, 'Pick at least one of your classes.');
  };

  /** How much AI help a class gets: the teacher's choice, or the school's recommendation until they make one. */
  const classAi = (classId: string): { level: AiMode; own: boolean; recommended: AiMode } => {
    const k = classFor(classId);
    const own = db.get<{ ai_level: AiMode | '' }>('SELECT ai_level FROM classes WHERE id = ?', [classId])!.ai_level;
    const recommended = schoolPolicy(k.school_id).mode;
    return { level: own || recommended, own: !!own, recommended };
  };
  /** The teacher's own level for the class where there is one, or the usual level for this kind of work. */
  const aiOr = (classId: string, usual: AiMode): AiMode => {
    const a = classAi(classId);
    return a.own ? a.level : usual;
  };
  /** Studying without an assignment never goes past explaining, so nothing there can write work for a student. */
  const studyMode = (classId: string): AiMode => {
    const a = classAi(classId);
    return a.own && a.level === 'hints' ? 'hints' : 'tutor';
  };

  // AI policy: what the school recommends for new assignments, written out for students and parents.
  route('GET', '/school/ai-policy', (c) => {
    const u = requireUser(c);
    const p = schoolPolicy(u.school_id);
    // Where a teacher chose something else, the people in that class see it here too.
    const mine =
      u.role === 'student' ? studentClassRows(u.id).map((k) => k.id)
      : u.role === 'parent' ? [...new Set(childrenOf(u.id).flatMap((ch) => studentClassRows(ch.id).map((k) => k.id)))]
      : u.role === 'admin' ? db.all<{ id: string }>('SELECT id FROM classes WHERE school_id = ? ORDER BY name', [u.school_id]).map((k) => k.id)
      : staffClassIds(u);
    const classes = mine.map((id) => ({ id, name: classFor(id).name, teacherName: nameOf(classFor(id).teacher_id), ...classAi(id) }));
    return { policy: p, text: policyText(p, schoolName(u.school_id)), classes };
  });
  route('PUT', '/school/ai-policy', (c) => {
    const u = requireAdmin(c);
    const p = cleanPolicy(c.body.policy);
    db.run('UPDATE schools SET ai_policy = ? WHERE id = ?', [JSON.stringify(p), u.school_id]);
    return { policy: p, text: policyText(p, schoolName(u.school_id)) };
  });

  // Staff guides.
  route('GET', '/guides', (c) => {
    const u = requireStaff(c);
    return GUIDES.filter((g) => g.for !== 'admins' || u.role === 'admin');
  });

  // ---------- announcements ----------
  type AnnRow = { id: string; school_id: string; author_id: string; title: string; body: string; audience: string; grades: string; class_ids: string; pinned: number; expires_on: string | null; created_at: string };
  const AUDIENCES = ['all', 'students', 'parents', 'staff'];
  const annVisible = (a: AnnRow, u: UserRow) => {
    if (a.school_id !== u.school_id) return false;
    if (a.author_id === u.id) return true;
    const classIds = ids(a.class_ids);
    const grades = nums(a.grades);
    if (u.role === 'teacher' || u.role === 'admin') {
      if (a.audience !== 'all' && a.audience !== 'staff') return false;
      if (!classIds.length && !grades.length) return true;
      return u.role === 'admin' || staffClassIds(u).some((id) => classIds.includes(id) || grades.includes(classFor(id).grade ?? -1));
    }
    if (u.role === 'student') return (a.audience === 'all' || a.audience === 'students') && studentInTarget(u.id, classIds, grades);
    if (u.role === 'parent') return (a.audience === 'all' || a.audience === 'parents') && childrenOf(u.id).some((ch) => studentInTarget(ch.id, classIds, grades));
    return false;
  };
  const annView = (a: AnnRow) => {
    const classIds = ids(a.class_ids);
    const grades = nums(a.grades);
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      audience: a.audience,
      grades,
      classes: classIds.map((id) => db.get<{ id: string; name: string }>('SELECT id, name FROM classes WHERE id = ?', [id])).filter(Boolean),
      pinned: !!a.pinned,
      expiresOn: a.expires_on,
      createdAt: a.created_at,
      author: nameOf(a.author_id),
    };
  };
  const liveAnnouncements = (u: UserRow) => {
    const today = localDate(now(opts), localTz(u.id));
    return db
      .all<AnnRow>('SELECT * FROM announcements WHERE school_id = ? AND (expires_on IS NULL OR expires_on >= ?) ORDER BY pinned DESC, created_at DESC LIMIT 50', [u.school_id, today])
      .filter((a) => annVisible(a, u));
  };
  route('GET', '/announcements', (c) => liveAnnouncements(requireUser(c)).slice(0, 10).map(annView));
  route('GET', '/announcements/manage', (c) => {
    const u = requireStaff(c);
    const rows = db.all<AnnRow>(`SELECT * FROM announcements WHERE school_id = ? ${u.role === 'admin' ? '' : 'AND author_id = ?'} ORDER BY created_at DESC LIMIT 100`, u.role === 'admin' ? [u.school_id] : [u.school_id, u.id]);
    return rows.map((a) => ({ ...annView(a), reach: annRecipients(a).length }));
  });
  route('POST', '/announcements/:id/read', (c, [id]) => {
    const u = requireUser(c);
    db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND dedupe_key = ? AND read_at IS NULL', [now(opts), u.id, `ann:${id}`]);
    publish(u.id, 'notification', {});
    return { ok: true };
  });
  const annRecipients = (a: AnnRow) =>
    db
      .all<UserRow>('SELECT * FROM users WHERE school_id = ?', [a.school_id])
      .filter((x) => x.id !== a.author_id && annVisible(a, x))
      .map((x) => x.id);
  route('POST', '/announcements', (c) => {
    const u = requireStaff(c);
    const audience = str(c.body, 'audience', { optional: true, max: 20 }) || 'all';
    if (!AUDIENCES.includes(audience)) throw new HttpError(400, 'Pick who it is for.');
    const classIds = cleanIdList(c.body.classIds);
    const grades = u.role === 'admin' ? cleanGrades(c.body.grades) : [];
    if (u.role !== 'admin' && audience === 'staff') throw new HttpError(403, 'Only the office can send to all staff.');
    checkTargets(u, classIds);
    const expires = typeof c.body.expiresOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.body.expiresOn) ? c.body.expiresOn : null;
    const row: AnnRow = {
      id: randomUUID(),
      school_id: u.school_id,
      author_id: u.id,
      title: str(c.body, 'title', { max: 140 }),
      body: str(c.body, 'body', { optional: true, max: 5000 }),
      audience,
      grades: JSON.stringify(grades),
      class_ids: JSON.stringify(classIds),
      pinned: c.body.pinned === true ? 1 : 0,
      expires_on: expires,
      created_at: now(opts),
    };
    db.run('INSERT INTO announcements (id, school_id, author_id, title, body, audience, grades, class_ids, pinned, expires_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      row.id, row.school_id, row.author_id, row.title, row.body, row.audience, row.grades, row.class_ids, row.pinned, row.expires_on, row.created_at,
    ]);
    const to = annRecipients(row);
    for (const id of to) if (!families.skipsNews(id, row)) notify(id, { kind: 'announcement', title: row.title, body: row.body.slice(0, 160), link: '', key: `ann:${row.id}` });
    return { id: row.id, reach: to.length };
  });
  route('DELETE', '/announcements/:id', (c, [id]) => {
    const u = requireStaff(c);
    const a = db.get<AnnRow>('SELECT * FROM announcements WHERE id = ? AND school_id = ?', [id!, u.school_id]);
    if (!a) throw new HttpError(404, 'Announcement not found.');
    if (a.author_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the author or the office can remove it.');
    db.run('DELETE FROM announcements WHERE id = ?', [a.id]);
    return { ok: true };
  });

  // ---------- parent-teacher interviews ----------
  type SlotRow = { id: string; school_id: string; teacher_id: string; starts_at: string; minutes: number; location: string; parent_id: string | null; student_id: string | null; note: string; booked_at: string | null; created_at: string };
  const slotView = (s: SlotRow) => ({
    id: s.id,
    startsAt: s.starts_at,
    minutes: s.minutes,
    location: s.location,
    booked: !!s.parent_id,
    parentName: nameOf(s.parent_id),
    studentId: s.student_id,
    studentName: nameOf(s.student_id),
    note: s.note,
    bookedAt: s.booked_at,
  });
  route('POST', '/interviews/slots', (c) => {
    const u = requireStaff(c);
    const date = str(c.body, 'date', { max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'Pick a date.');
    const from = str(c.body, 'from', { max: 5 });
    const to = str(c.body, 'to', { max: 5 });
    if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to) || to <= from) throw new HttpError(400, 'Pick a start and end time.');
    const minutes = num(c.body, 'minutes', 10, 5, 60) ?? 10;
    const gap = num(c.body, 'gap', 0, 0, 30) ?? 0;
    const location = str(c.body, 'location', { optional: true, max: 120 });
    const tz = localTz(u.id);
    let made = 0;
    for (const t of slotTimes(from, to, minutes, gap)) {
      const at = zonedToUtc(`${date}T${t}`, tz);
      const r = db.run('INSERT OR IGNORE INTO interview_slots (id, school_id, teacher_id, starts_at, minutes, location, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), u.school_id, u.id, at, minutes, location, now(opts)]);
      made += Number((r as { changes?: number }).changes ?? 1);
    }
    if (!made) throw new HttpError(400, 'No new times: those slots already exist or the window is too short.');
    return { made };
  });
  route('GET', '/interviews/mine', (c) => {
    const u = requireStaff(c);
    const since = new Date(Date.parse(now(opts)) - 864e5).toISOString();
    return db.all<SlotRow>('SELECT * FROM interview_slots WHERE teacher_id = ? AND starts_at >= ? ORDER BY starts_at', [u.id, since]).map(slotView);
  });
  route('DELETE', '/interviews/slots/:id', (c, [id]) => {
    const u = requireStaff(c);
    const s = db.get<SlotRow>('SELECT * FROM interview_slots WHERE id = ? AND teacher_id = ?', [id!, u.id]);
    if (!s) throw new HttpError(404, 'Time not found.');
    db.run('DELETE FROM interview_slots WHERE id = ?', [s.id]);
    if (s.parent_id)
      notify(s.parent_id, { kind: 'interview', title: `${u.name} cancelled your interview`, body: `It was set for ${dueText(s.starts_at, s.parent_id).replace('Due ', '')}. You can book another time.`, link: 'interviews' });
    return { ok: true };
  });
  /** The teachers of a parent's children, with their open times and the parent's bookings. */
  route('GET', '/parent/interviews', (c) => {
    const u = requireParent(c);
    const kids = childrenOf(u.id);
    const teachers = new Map<string, { teacherId: string; teacherName: string; classes: { childId: string; childName: string; className: string }[] }>();
    for (const ch of kids)
      for (const k of db.all<ClassRow & { teacher_name: string }>('SELECT k.*, t.name AS teacher_name FROM enrollments e JOIN classes k ON k.id = e.class_id JOIN users t ON t.id = k.teacher_id WHERE e.student_id = ? ORDER BY k.name', [ch.id])) {
        if (!teachers.has(k.teacher_id)) teachers.set(k.teacher_id, { teacherId: k.teacher_id, teacherName: k.teacher_name, classes: [] });
        teachers.get(k.teacher_id)!.classes.push({ childId: ch.id, childName: ch.name, className: k.name });
      }
    const t = now(opts);
    return {
      teachers: [...teachers.values()].map((x) => ({
        ...x,
        open: db.all<SlotRow>('SELECT * FROM interview_slots WHERE teacher_id = ? AND parent_id IS NULL AND starts_at > ? ORDER BY starts_at LIMIT 80', [x.teacherId, t]).map(slotView),
      })),
      bookings: db
        .all<SlotRow>('SELECT * FROM interview_slots WHERE parent_id = ? AND starts_at > ? ORDER BY starts_at', [u.id, new Date(Date.parse(t) - 864e5).toISOString()])
        .map((s) => ({ ...slotView(s), teacherName: nameOf(s.teacher_id) })),
    };
  });
  route('POST', '/interviews/slots/:id/book', (c, [id]) => {
    const u = requireParent(c);
    const sid = str(c.body, 'studentId', { max: 64 });
    childOf(u.id, sid);
    const s = db.get<SlotRow>('SELECT * FROM interview_slots WHERE id = ?', [id!]);
    if (!s || s.starts_at <= now(opts)) throw new HttpError(404, 'That time is no longer available.');
    if (s.parent_id) throw new HttpError(409, 'Someone just booked that time. Pick another one.');
    if (!db.get('SELECT 1 FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE e.student_id = ? AND k.teacher_id = ?', [sid, s.teacher_id])) throw new HttpError(403, 'This teacher does not teach your child.');
    if (db.get('SELECT 1 FROM interview_slots WHERE teacher_id = ? AND parent_id = ? AND student_id = ? AND starts_at > ?', [s.teacher_id, u.id, sid, now(opts)]))
      throw new HttpError(409, 'You already have a time with this teacher for this child. Cancel it first to pick another.');
    const r = db.run('UPDATE interview_slots SET parent_id = ?, student_id = ?, note = ?, booked_at = ? WHERE id = ? AND parent_id IS NULL', [u.id, sid, str(c.body, 'note', { optional: true, max: 500 }), now(opts), s.id]);
    if (!Number((r as { changes?: number }).changes ?? 1)) throw new HttpError(409, 'Someone just booked that time. Pick another one.');
    notify(s.teacher_id, { kind: 'interview', title: `Interview booked: ${u.name} (${nameOf(sid)})`, body: dueText(s.starts_at, s.teacher_id).replace('Due ', ''), link: 'interviews' });
    return slotView(db.get<SlotRow>('SELECT * FROM interview_slots WHERE id = ?', [s.id])!);
  });
  route('POST', '/interviews/slots/:id/cancel', (c, [id]) => {
    const u = requireParent(c);
    const s = db.get<SlotRow>('SELECT * FROM interview_slots WHERE id = ? AND parent_id = ?', [id!, u.id]);
    if (!s) throw new HttpError(404, 'Booking not found.');
    db.run("UPDATE interview_slots SET parent_id = NULL, student_id = NULL, note = '', booked_at = NULL WHERE id = ?", [s.id]);
    notify(s.teacher_id, { kind: 'interview', title: `Interview cancelled: ${u.name}`, body: `The time ${dueText(s.starts_at, s.teacher_id).replace(/^Due /, '')} is open again.`, link: 'interviews' });
    return { ok: true };
  });

  // ---------- permission forms and fees ----------
  type FormRow = { id: string; school_id: string; author_id: string; title: string; body: string; needs_consent: number; fee_cents: number; due_at: string | null; class_ids: string; grades: string; closed: number; created_at: string };
  type RespRow = { form_id: string; student_id: string; parent_id: string; answer: string; signed_name: string; responded_at: string };
  type PayRow = { id: string; form_id: string; student_id: string; parent_id: string; amount_cents: number; provider: string; provider_ref: string; status: string; created_at: string; paid_at: string | null };
  const formRow = (id: string) => {
    const f = db.get<FormRow>('SELECT * FROM forms WHERE id = ?', [id]);
    if (!f) throw new HttpError(404, 'Form not found.');
    return f;
  };
  const formStudents = (f: FormRow) => targetStudents(f.school_id, ids(f.class_ids), nums(f.grades));
  const paidFor = (formId: string, sid: string) => !!db.get("SELECT 1 FROM payments WHERE form_id = ? AND student_id = ? AND status = 'paid'", [formId, sid]);
  const formStatus = (f: FormRow, sid: string) => {
    const r = db.get<RespRow>('SELECT * FROM form_responses WHERE form_id = ? AND student_id = ?', [f.id, sid]);
    const paid = paidFor(f.id, sid);
    const done = (!f.needs_consent || !!r) && (!f.fee_cents || paid || r?.answer === 'no');
    return { answer: (r?.answer ?? null) as 'yes' | 'no' | null, signedName: r?.signed_name ?? '', respondedAt: r?.responded_at ?? null, paid, done };
  };
  const formSummary = (f: FormRow) => {
    const students = formStudents(f);
    const st = students.map((s) => formStatus(f, s.id));
    return {
      id: f.id,
      title: f.title,
      body: f.body,
      needsConsent: !!f.needs_consent,
      feeCents: f.fee_cents,
      dueAt: f.due_at,
      closed: !!f.closed,
      author: nameOf(f.author_id),
      classes: ids(f.class_ids).map((id) => db.get<{ id: string; name: string }>('SELECT id, name FROM classes WHERE id = ?', [id])).filter(Boolean),
      grades: nums(f.grades),
      createdAt: f.created_at,
      counts: {
        students: students.length,
        yes: st.filter((x) => x.answer === 'yes').length,
        no: st.filter((x) => x.answer === 'no').length,
        waiting: st.filter((x) => !x.done).length,
        paid: st.filter((x) => x.paid).length,
        collectedCents: Number(db.get<{ n: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payments WHERE form_id = ? AND status = 'paid'", [f.id])?.n ?? 0),
      },
    };
  };
  const canManageForm = (u: UserRow, f: FormRow) => f.school_id === u.school_id && (u.role === 'admin' || f.author_id === u.id);
  route('POST', '/forms', (c) => {
    const u = requireStaff(c);
    const classIds = cleanIdList(c.body.classIds);
    const grades = u.role === 'admin' ? cleanGrades(c.body.grades) : [];
    checkTargets(u, classIds);
    const needsConsent = c.body.needsConsent !== false;
    const fee = Math.round((num(c.body, 'fee', 0, 0, 5000) ?? 0) * 100);
    if (!needsConsent && !fee) throw new HttpError(400, 'Ask for a signature, a fee, or both.');
    if (c.body.dueAt && (typeof c.body.dueAt !== 'string' || Number.isNaN(Date.parse(c.body.dueAt)))) throw new HttpError(400, 'The due date isn’t a real date. Pick it again.');
    const due = typeof c.body.dueAt === 'string' && c.body.dueAt ? new Date(c.body.dueAt).toISOString() : null;
    const f: FormRow = {
      id: randomUUID(),
      school_id: u.school_id,
      author_id: u.id,
      title: str(c.body, 'title', { max: 140 }),
      body: str(c.body, 'body', { optional: true, max: 8000 }),
      needs_consent: needsConsent ? 1 : 0,
      fee_cents: fee,
      due_at: due,
      class_ids: JSON.stringify(classIds),
      grades: JSON.stringify(grades),
      closed: 0,
      created_at: now(opts),
    };
    db.run('INSERT INTO forms (id, school_id, author_id, title, body, needs_consent, fee_cents, due_at, class_ids, grades, closed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)', [
      f.id, f.school_id, f.author_id, f.title, f.body, f.needs_consent, f.fee_cents, f.due_at, f.class_ids, f.grades, f.created_at,
    ]);
    const students = formStudents(f);
    const what = [f.needs_consent ? 'needs your signature' : '', f.fee_cents ? `has a fee of ${money(f.fee_cents)}` : ''].filter(Boolean).join(' and ');
    for (const s of students) for (const p of families.fullGuardians(s.id)) notify(p, { kind: 'form', title: `${f.title} (${s.name})`, body: `This form ${what}${f.due_at ? `, by ${dueText(f.due_at, p).replace(/^Due /, '')}` : ''}.`, link: 'forms', key: `form:${f.id}:${s.id}` });
    return formSummary(f);
  });
  route('GET', '/forms', (c) => {
    const u = requireStaff(c);
    return db
      .all<FormRow>(`SELECT * FROM forms WHERE school_id = ? ${u.role === 'admin' ? '' : 'AND author_id = ?'} ORDER BY created_at DESC`, u.role === 'admin' ? [u.school_id] : [u.school_id, u.id])
      .map(formSummary);
  });
  route('GET', '/forms/:id', (c, [id]) => {
    const u = requireStaff(c);
    const f = formRow(id!);
    if (!canManageForm(u, f)) throw new HttpError(403, 'Not your form.');
    return {
      ...formSummary(f),
      students: formStudents(f).map((s) => ({
        studentId: s.id,
        name: s.name,
        classes: studentClassRows(s.id)
          .filter((k) => ids(f.class_ids).includes(k.id))
          .map((k) => k.name)
          .join(', '),
        parents: parentsOf(s.id).length,
        ...formStatus(f, s.id),
      })),
    };
  });
  route('PUT', '/forms/:id/close', (c, [id]) => {
    const u = requireStaff(c);
    const f = formRow(id!);
    if (!canManageForm(u, f)) throw new HttpError(403, 'Not your form.');
    db.run('UPDATE forms SET closed = ? WHERE id = ?', [c.body.closed === false ? 0 : 1, f.id]);
    return { ok: true };
  });
  route('POST', '/forms/:id/remind', (c, [id]) => {
    const u = requireStaff(c);
    const f = formRow(id!);
    if (!canManageForm(u, f)) throw new HttpError(403, 'Not your form.');
    let n = 0;
    for (const s of formStudents(f))
      if (!formStatus(f, s.id).done)
        for (const p of families.fullGuardians(s.id)) {
          notify(p, { kind: 'form', title: `Reminder: ${f.title} (${s.name})`, body: f.due_at ? dueText(f.due_at, p) : 'Please respond when you can.', link: 'forms' });
          n++;
        }
    return { reminded: n };
  });
  route('GET', '/parent/forms', (c) => {
    const u = requireParent(c);
    const out: unknown[] = [];
    for (const ch of childrenOf(u.id)) {
      const sch = db.get<{ school_id: string }>('SELECT school_id FROM users WHERE id = ?', [ch.id])!.school_id;
      for (const f of db.all<FormRow>('SELECT * FROM forms WHERE school_id = ? ORDER BY created_at DESC', [sch])) {
        if (!studentInTarget(ch.id, ids(f.class_ids), nums(f.grades))) continue;
        const st = formStatus(f, ch.id);
        if (f.closed && !st.respondedAt && !st.paid) continue;
        out.push({ formId: f.id, studentId: ch.id, studentName: ch.name, title: f.title, body: f.body, needsConsent: !!f.needs_consent, feeCents: f.fee_cents, dueAt: f.due_at, closed: !!f.closed, author: nameOf(f.author_id), ...st, canSign: families.accessOf(u.id, ch.id) === 'full', signedName: st.answer && db.get('SELECT 1 FROM form_responses WHERE form_id = ? AND student_id = ? AND parent_id = ?', [f.id, ch.id, u.id]) ? st.signedName : st.answer ? 'another guardian' : '' });
      }
    }
    return out;
  });
  route('POST', '/forms/:id/respond', (c, [id]) => {
    const u = requireParent(c);
    const f = formRow(id!);
    const sid = str(c.body, 'studentId', { max: 64 });
    families.actingFor(u.id, sid);
    if (!studentInTarget(sid, ids(f.class_ids), nums(f.grades)) || f.school_id !== db.get<{ school_id: string }>('SELECT school_id FROM users WHERE id = ?', [sid])?.school_id) throw new HttpError(404, 'Form not found.');
    if (f.closed) throw new HttpError(409, 'This form is closed.');
    const answer = str(c.body, 'answer', { max: 3 });
    if (answer !== 'yes' && answer !== 'no') throw new HttpError(400, 'Choose yes or no.');
    const signed = str(c.body, 'signedName', { max: 80 });
    if (signed.trim().length < 3) throw new HttpError(400, 'Type your full name to sign.');
    db.run(
      'INSERT INTO form_responses (form_id, student_id, parent_id, answer, signed_name, responded_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (form_id, student_id) DO UPDATE SET parent_id = excluded.parent_id, answer = excluded.answer, signed_name = excluded.signed_name, responded_at = excluded.responded_at',
      [f.id, sid, u.id, answer, signed.trim(), now(opts)],
    );
    return formStatus(f, sid);
  });
  /** Starts a payment. The demo provider confirms in the app; Stripe sends the parent to its hosted checkout page. */
  const startPayment: AppCtx['startPayment'] = async (schoolId, p) => {
    const pay = db.get<{ pay_provider: string; pay_key: string }>('SELECT pay_provider, pay_key FROM schools WHERE id = ?', [schoolId])!;
    const payKey = box.open(pay.pay_key);
    if (pay.pay_provider === 'stripe' && !payKey) throw new HttpError(503, 'The school can’t take payments right now. Please tell the office.');
    if (pay.pay_provider !== 'stripe') return { provider: 'demo', url: '', ref: '' };
    const origin = p.origin.replace(/\/+$/, '') || 'http://localhost';
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'cad',
      'line_items[0][price_data][unit_amount]': String(p.cents),
      'line_items[0][price_data][product_data][name]': p.name.slice(0, 200),
      success_url: `${origin}/#/${p.back}`,
      cancel_url: `${origin}/#/${p.cancel}`,
      client_reference_id: p.id,
    });
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: `Bearer ${payKey}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form });
    const j = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: { message?: string } };
    if (!res.ok || !j.url || !j.id) throw new HttpError(502, `The payment provider said: ${j.error?.message ?? res.status}`);
    return { provider: 'stripe', url: j.url, ref: j.id };
  };
  const payKeyOf = (schoolId: string) => box.open(db.get<{ pay_key: string }>('SELECT pay_key FROM schools WHERE id = ?', [schoolId])?.pay_key ?? '');
  const paymentDone: AppCtx['paymentDone'] = async (schoolId, ref) => {
    const key = payKeyOf(schoolId);
    const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(ref)}`, { headers: { authorization: `Bearer ${key}` } }).catch(() => null);
    return !!res?.ok && ((await res.json()) as { payment_status?: string }).payment_status === 'paid';
  };
  const takesCards = (schoolId: string) => db.get<{ p: string }>('SELECT pay_provider AS p FROM schools WHERE id = ?', [schoolId])?.p === 'stripe';
  /** Closes a payment page left open in another tab, so it can't be paid as well as the new one. */
  const closeCheckout = async (schoolId: string, ref: string) => {
    const key = payKeyOf(schoolId);
    await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(ref)}/expire`, { method: 'POST', headers: { authorization: `Bearer ${key}` } }).catch(() => null);
  };
  route('POST', '/forms/:id/pay', async (c, [id]) => {
    const u = requireParent(c);
    const f = formRow(id!);
    const sid = str(c.body, 'studentId', { max: 64 });
    const ch = families.actingFor(u.id, sid);
    if (!f.fee_cents) throw new HttpError(400, 'This form has no fee.');
    if (f.closed) throw new HttpError(409, 'This form is closed.');
    // An earlier try may have gone through, or still be open. Finish that one rather than start a second charge.
    const open = () => db.all<PayRow>("SELECT * FROM payments WHERE form_id = ? AND student_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC", [f.id, sid]);
    for (const p of open()) if (p.provider === 'stripe' && p.provider_ref && (await paymentDone(f.school_id, p.provider_ref))) markPaid(p);
    if (paidFor(f.id, sid)) throw new HttpError(409, 'This is already paid. Thank you.');
    const waiting = open().find((p) => p.provider === 'demo' && p.parent_id === u.id && p.amount_cents === f.fee_cents);
    if (waiting && !takesCards(f.school_id)) return { paymentId: waiting.id, url: `#/pay/${waiting.id}` };
    if (f.needs_consent && formStatus(f, sid).answer !== 'yes') throw new HttpError(400, 'Sign the form and say yes first.');
    const pid = randomUUID();
    const pay = await startPayment(f.school_id, { id: pid, cents: f.fee_cents, name: `${f.title} (${ch.name})`, back: `pay/${pid}`, cancel: 'forms', origin: String(c.body.origin ?? '') });
    if (paidFor(f.id, sid)) throw new HttpError(409, 'This is already paid. Thank you.');
    for (const p of open()) if (p.provider === 'stripe' && p.provider_ref) await closeCheckout(f.school_id, p.provider_ref);
    db.run("INSERT INTO payments (id, form_id, student_id, parent_id, amount_cents, provider, provider_ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)", [
      pid, f.id, sid, u.id, f.fee_cents, pay.provider, pay.ref, now(opts),
    ]);
    return { paymentId: pid, url: pay.url || `#/pay/${pid}` };
  });
  const markPaid = (p: PayRow) => {
    if (db.get<{ status: string }>('SELECT status FROM payments WHERE id = ?', [p.id])?.status === 'paid') return;
    db.run("UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ?", [now(opts), p.id]);
    const f = formRow(p.form_id);
    notify(p.parent_id, { kind: 'form', title: `Payment received: ${money(p.amount_cents)}`, body: `${f.title} for ${nameOf(p.student_id)}. Thank you.`, link: 'forms' });
  };
  route('GET', '/payments/:id', async (c, [id]) => {
    const u = requireParent(c);
    let p = db.get<PayRow>('SELECT * FROM payments WHERE id = ? AND parent_id = ?', [id!, u.id]);
    if (!p) throw new HttpError(404, 'Payment not found.');
    if (p.provider === 'stripe' && p.status === 'pending' && p.provider_ref) {
      if (await paymentDone(formRow(p.form_id).school_id, p.provider_ref)) {
        markPaid(p);
        p = db.get<PayRow>('SELECT * FROM payments WHERE id = ?', [p.id])!;
      }
    }
    const f = formRow(p.form_id);
    return { id: p.id, amountCents: p.amount_cents, status: p.status, provider: p.provider, formTitle: f.title, studentName: nameOf(p.student_id), schoolName: schoolName(f.school_id), paidAt: p.paid_at };
  });
  route('POST', '/payments/:id/demo-confirm', (c, [id]) => {
    const u = requireParent(c);
    const p = db.get<PayRow>('SELECT * FROM payments WHERE id = ? AND parent_id = ?', [id!, u.id]);
    if (!p) throw new HttpError(404, 'Payment not found.');
    if (p.provider !== 'demo') throw new HttpError(400, 'This payment goes through the school’s payment provider.');
    if (p.status !== 'paid' && paidFor(p.form_id, p.student_id)) throw new HttpError(409, 'This is already paid. Thank you.');
    markPaid(p);
    return { ok: true };
  });
  route('GET', '/school/payments', (c) => {
    const u = requireAdmin(c);
    const s = db.get<{ pay_provider: string; pay_key: string }>('SELECT pay_provider, pay_key FROM schools WHERE id = ?', [u.school_id])!;
    return { provider: s.pay_provider, hasKey: !!box.open(s.pay_key) };
  });
  route('PUT', '/school/payments', (c) => {
    const u = requireAdmin(c);
    const provider = str(c.body, 'provider', { max: 20 });
    if (provider !== 'demo' && provider !== 'stripe') throw new HttpError(400, 'Pick a payment provider.');
    const key = str(c.body, 'key', { optional: true, max: 300 });
    if (provider === 'stripe') notInDemo('Taking real payments');
    if (provider === 'stripe' && !key && !db.get<{ pay_key: string }>('SELECT pay_key FROM schools WHERE id = ?', [u.school_id])?.pay_key) throw new HttpError(400, 'Add the school’s Stripe secret key.');
    db.run(`UPDATE schools SET pay_provider = ?${key ? ', pay_key = ?' : ''} WHERE id = ?`, key ? [provider, box.seal(key), u.school_id] : [provider, u.school_id]);
    return { provider, hasKey: provider === 'stripe' };
  });

  // ---------- home language for parents ----------
  route('GET', '/parent/language', (c) => {
    const u = requireParent(c);
    const hasAi = schoolAi(u.school_id, 'translation', null).provider !== 'demo';
    const lang = db.get<{ language: string }>('SELECT language FROM users WHERE id = ?', [u.id])?.language ?? 'en';
    return { language: lang, languages: LANGUAGES.map((l) => ({ ...l, available: l.builtIn || hasAi })), hasAi };
  });
  route('PUT', '/parent/language', (c) => {
    const u = requireParent(c);
    const lang = str(c.body, 'language', { max: 8 });
    if (!LANGUAGES.some((l) => l.code === lang)) throw new HttpError(400, 'Pick a language.');
    db.run('UPDATE users SET language = ? WHERE id = ?', [lang, u.id]);
    return { language: lang };
  });
  /** A summary in the parent's language: built-in phrases for a few languages, the school's AI for the rest. */
  const translateDigest = async (parent: UserRow, d: DigestView): Promise<DigestView & { language: string; translatedBy: 'none' | 'built-in' | 'ai' | 'unavailable' }> => {
    const lang = db.get<{ language: string }>('SELECT language FROM users WHERE id = ?', [parent.id])?.language ?? 'en';
    if (lang === 'en') return { ...d, language: 'en', translatedBy: 'none' };
    const ai = schoolAi(parent.school_id, 'translation', null);
    if (ai.provider !== 'demo') {
      try {
        const raw = await callModel(ai, { system: TRANSLATE_PROMPT(languageName(lang)), history: [{ role: 'user', content: JSON.stringify({ subject: d.subject, headline: d.headline, sections: d.sections }) }] });
        const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Pick<DigestView, 'subject' | 'headline' | 'sections'>;
        if (j.subject && Array.isArray(j.sections))
          return { ...d, subject: String(j.subject), headline: String(j.headline ?? ''), sections: j.sections.map((s) => ({ title: String(s.title), lines: (s.lines ?? []).map(String) })), language: lang, translatedBy: 'ai' };
      } catch (e) {
        log(`digest translation failed: ${String(e)}`);
      }
    }
    const b = translateDigestBuiltIn(d, lang);
    return b ? { ...b, language: lang, translatedBy: 'built-in' } : { ...d, language: lang, translatedBy: 'unavailable' };
  };

  // ---------- districts ----------
  const districtOf = (u: UserRow) => db.get<{ id: string; name: string }>('SELECT d.id, d.name FROM district_admins a JOIN districts d ON d.id = a.district_id WHERE a.user_id = ?', [u.id]);
  route('GET', '/district', (c) => {
    const u = requireStaff(c);
    const d = districtOf(u);
    if (!d) throw new HttpError(403, 'Only district staff can see this.');
    const t = Date.parse(now(opts));
    const weekAgo = new Date(t - 7 * 864e5).toISOString();
    const twoWeeks = new Date(t - 14 * 864e5).toISOString();
    const n = (sql: string, p: (string | number)[]) => Number(db.get<{ n: number }>(sql, p)?.n ?? 0);
    const month = monthKey(now(opts));
    const schools = db.all<{ id: string; name: string }>('SELECT id, name FROM schools WHERE district_id = ? ORDER BY name', [d.id]).map((s) => {
      const students = n("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role = 'student'", [s.id]);
      const active = n(
        `SELECT COUNT(DISTINCT x.id) AS n FROM (
           SELECT s.student_id AS id FROM submissions s JOIN users us ON us.id = s.student_id WHERE us.school_id = ? AND s.started_at >= ?
           UNION SELECT a.student_id FROM ai_sessions a JOIN users ua ON ua.id = a.student_id WHERE ua.school_id = ? AND a.last_active_at >= ?
         ) x`,
        [s.id, weekAgo, s.id, weekAgo],
      );
      const grades = db.get<{ avg: number | null; ai: number | null; n: number }>(
        `SELECT AVG(g.final_percent) AS avg, AVG(g.ai_score) AS ai, COUNT(*) AS n FROM grades g JOIN submissions sb ON sb.id = g.submission_id JOIN users us ON us.id = sb.student_id
         WHERE us.school_id = ? AND g.needs_review = 0 AND sb.submitted_at >= ?`,
        [s.id, new Date(t - 60 * 864e5).toISOString()],
      );
      const msgs = n("SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id JOIN users us ON us.id = x.student_id WHERE us.school_id = ? AND m.role = 'student' AND m.created_at >= ?", [s.id, weekAgo]);
      const flagged = n(
        "SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id JOIN users us ON us.id = x.student_id WHERE us.school_id = ? AND m.role = 'student' AND m.flags != '[]' AND m.flags NOT LIKE '%off_topic%' AND m.created_at >= ?",
        [s.id, weekAgo],
      );
      const missing = n(
        `SELECT COUNT(*) AS n FROM assignment_targets tg JOIN assignments a ON a.id = tg.assignment_id JOIN users us ON us.id = tg.student_id
         LEFT JOIN submissions sb ON sb.assignment_id = a.id AND sb.student_id = tg.student_id
         WHERE us.school_id = ? AND a.status = 'published' AND a.practice_for IS NULL AND tg.excused = 0 AND sb.submitted_at IS NULL AND COALESCE(sb.revising, 0) = 0 AND COALESCE(tg.due_override, a.due_at) < ? AND COALESCE(tg.due_override, a.due_at) >= ?`,
        [s.id, now(opts), twoWeeks],
      );
      const spend = db.get<{ c: number }>('SELECT COALESCE(SUM(cost_cents), 0) AS c FROM ai_usage WHERE school_id = ? AND created_at >= ?', [s.id, `${month}-01`])?.c ?? 0;
      const days: number[] = [];
      for (let i = 13; i >= 0; i--) {
        const from = new Date(t - (i + 1) * 864e5).toISOString();
        const to = new Date(t - i * 864e5).toISOString();
        days.push(n("SELECT COUNT(*) AS n FROM ai_messages m JOIN ai_sessions x ON x.id = m.session_id JOIN users us ON us.id = x.student_id WHERE us.school_id = ? AND m.role = 'student' AND m.created_at >= ? AND m.created_at < ?", [s.id, from, to]));
      }
      return {
        id: s.id,
        name: s.name,
        students,
        teachers: n("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [s.id]),
        classes: n('SELECT COUNT(*) AS n FROM classes WHERE school_id = ?', [s.id]),
        activePct: students ? (100 * active) / students : 0,
        average: grades?.n ? grades.avg : null,
        aiScore: grades?.ai ?? null,
        messages7d: msgs,
        flaggedPct: msgs ? (100 * flagged) / msgs : 0,
        missing14d: missing,
        spendCents: Number(spend),
        days,
        policy: schoolPolicy(s.id).mode,
      };
    });
    return { district: d, schools };
  });

  // ---------- automatic class list sync ----------
  type SyncCfg = { school_id: string; kind: string; url: string; csv: string; auto: number; last_run_at: string | null };
  const syncCfg = (schoolId: string) => db.get<SyncCfg>('SELECT * FROM roster_sync WHERE school_id = ?', [schoolId]) ?? { school_id: schoolId, kind: 'paste', url: '', csv: '', auto: 0, last_run_at: null };
  route('GET', '/school/sync', (c) => {
    const u = requireAdmin(c);
    const cfg = syncCfg(u.school_id);
    return {
      kind: cfg.kind,
      url: cfg.url,
      csv: cfg.csv,
      auto: !!cfg.auto,
      lastRunAt: cfg.last_run_at,
      classes: db.all<{ id: string; name: string; sis_code: string; teacher: string; n: number }>(
        'SELECT k.id, k.name, k.sis_code, t.name AS teacher, (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = k.id) AS n FROM classes k JOIN users t ON t.id = k.teacher_id WHERE k.school_id = ? ORDER BY k.name',
        [u.school_id],
      ).map((k) => ({ id: k.id, name: k.name, sisCode: k.sis_code, teacher: k.teacher, students: Number(k.n) })),
      runs: db.all<{ id: string; at: string; trigger: string; applied: number; summary: string }>('SELECT id, at, trigger, applied, summary FROM sync_runs WHERE school_id = ? ORDER BY at DESC, rowid DESC LIMIT 10', [u.school_id]).map((r) => ({ id: r.id, at: r.at, trigger: r.trigger, applied: !!r.applied, summary: JSON.parse(r.summary) as Record<string, number> })),
    };
  });
  route('PUT', '/school/sync', (c) => {
    const u = requireAdmin(c);
    const kind = str(c.body, 'kind', { max: 10 });
    if (kind !== 'paste' && kind !== 'url') throw new HttpError(400, 'Pick paste or link.');
    const url = str(c.body, 'url', { optional: true, max: 1000 });
    if (kind === 'url') notInDemo('Downloading class lists from a link');
    if (kind === 'url' && !/^https:\/\//.test(url)) throw new HttpError(400, 'The export link must start with https://');
    db.run(
      'INSERT INTO roster_sync (school_id, kind, url, csv, auto) VALUES (?, ?, ?, ?, ?) ON CONFLICT (school_id) DO UPDATE SET kind = excluded.kind, url = excluded.url, csv = excluded.csv, auto = excluded.auto',
      [u.school_id, kind, url, str(c.body, 'csv', { optional: true, max: 2_000_000 }), c.body.auto === true ? 1 : 0],
    );
    return { ok: true };
  });
  route('PUT', '/classes/:id/sis-code', (c, [id]) => {
    const u = requireStaff(c);
    const k = u.role === 'admin' ? classFor(id!) : teacherClass(u, id!);
    if (k.school_id !== u.school_id) throw new HttpError(404, 'Class not found.');
    const sis = str(c.body, 'code', { optional: true, max: 40 }).toUpperCase();
    if (sis && db.get('SELECT 1 FROM classes WHERE school_id = ? AND sis_code = ? AND id != ?', [u.school_id, sis, k.id])) throw new HttpError(409, 'Another class already uses that code.');
    db.run('UPDATE classes SET sis_code = ? WHERE id = ?', [sis, k.id]);
    return { sisCode: sis };
  });
  const runSync = async (schoolId: string, apply: boolean, trigger: string) => {
    const cfg = syncCfg(schoolId);
    let text = cfg.csv;
    if (cfg.kind === 'url') {
      if (!cfg.url) throw new HttpError(400, 'Add the export link first.');
      const res = await fetch(cfg.url, { signal: AbortSignal.timeout(20_000) }).catch((e: Error) => {
        throw new HttpError(502, `Could not download the class lists: ${e.message}`);
      });
      if (!res.ok) throw new HttpError(502, `Could not download the class lists (${res.status}).`);
      text = (await res.text()).slice(0, 5_000_000);
    }
    const rows = parseSisFeed(text);
    if (!rows.length) throw new HttpError(400, 'The export is empty or has no header row.');
    const classes = db.all<ClassRow & { sis_code: string }>("SELECT * FROM classes WHERE school_id = ? AND sis_code != ''", [schoolId]).map((k) => ({
      id: k.id,
      code: k.sis_code,
      name: k.name,
      students: db.all<{ id: string; email: string; name: string }>('SELECT u.id, u.email, u.name FROM enrollments e JOIN users u ON u.id = e.student_id WHERE e.class_id = ? ORDER BY u.name', [k.id]),
    }));
    const emails = [...new Set(rows.map((r) => r.studentEmail).filter(Boolean))];
    const existing = new Map<string, { id: string; schoolOk: boolean; role: string }>();
    for (const e of emails) {
      const x = db.get<UserRow>('SELECT * FROM users WHERE email = ?', [e]);
      if (x) existing.set(e, { id: x.id, schoolOk: x.school_id === schoolId, role: x.role });
    }
    const changes = planSync(rows, classes, existing);
    const summary = {
      rows: rows.length,
      created: changes.filter((x) => x.kind === 'create_student').length,
      added: changes.filter((x) => x.kind === 'enroll').length,
      removed: changes.filter((x) => x.kind === 'unenroll').length,
      unknown: changes.filter((x) => x.kind === 'unknown_class').length,
      errors: changes.filter((x) => x.kind === 'error').length,
    };
    if (apply) {
      const touched = new Map<string, { added: number; removed: number }>();
      db.tx(() => {
        for (const ch of changes) {
          const k = classes.find((x) => x.code.toUpperCase() === ch.classCode);
          if (!k) continue;
          const kr = classFor(k.id);
          if (ch.kind === 'create_student' && !db.get('SELECT 1 FROM users WHERE email = ?', [ch.studentEmail]))
            db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'student', ?, ?)", [randomUUID(), schoolId, ch.studentEmail, ch.studentName, hashPassword(randomBytes(12).toString('hex')), now(opts)]);
          if (ch.kind === 'enroll') {
            const sid = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', [ch.studentEmail])!.id;
            enroll(kr, sid);
            touched.set(k.id, { ...(touched.get(k.id) ?? { added: 0, removed: 0 }), added: (touched.get(k.id)?.added ?? 0) + 1 });
          }
          if (ch.kind === 'unenroll') {
            const sid = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', [ch.studentEmail])?.id;
            if (sid) db.run('DELETE FROM enrollments WHERE class_id = ? AND student_id = ?', [k.id, sid]);
            touched.set(k.id, { ...(touched.get(k.id) ?? { added: 0, removed: 0 }), removed: (touched.get(k.id)?.removed ?? 0) + 1 });
          }
        }
      });
      for (const [kid, t2] of touched) {
        const k = classFor(kid);
        notify(k.teacher_id, { kind: 'roster', title: `Class list updated: ${k.name}`, body: [t2.added ? `${t2.added} added` : '', t2.removed ? `${t2.removed} left the class` : ''].filter(Boolean).join(', ') + ' from the school system.', link: `class/${k.id}/students` });
      }
      db.run('UPDATE roster_sync SET last_run_at = ? WHERE school_id = ?', [now(opts), schoolId]);
    }
    db.run('INSERT INTO sync_runs (id, school_id, at, trigger, applied, summary, changes) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), schoolId, now(opts), trigger, apply ? 1 : 0, JSON.stringify(summary), JSON.stringify(changes.slice(0, 2000))]);
    return { summary, changes };
  };
  route('POST', '/school/sync/run', async (c) => {
    const u = requireAdmin(c);
    return runSync(u.school_id, c.body.apply === true, c.body.apply === true ? `Run by ${u.name}` : `Preview by ${u.name}`);
  });
  /** Nightly sync at 5 AM (school time) for schools that turned it on. Also: form reminders two days before they are due. */
  const tickCommunity = () => {
    for (const cfg of db.all<SyncCfg>('SELECT * FROM roster_sync WHERE auto = 1')) {
      const tz = 'America/Toronto';
      const local = new Date(new Date(now(opts)).toLocaleString('en-US', { timeZone: tz }));
      if (local.getHours() < 5) continue;
      const today = localDate(now(opts), tz);
      if (cfg.last_run_at && localDate(cfg.last_run_at, tz) === today) continue;
      db.run('UPDATE roster_sync SET last_run_at = ? WHERE school_id = ?', [now(opts), cfg.school_id]);
      runSync(cfg.school_id, true, 'Nightly').catch((e: Error) => log(`roster sync failed for ${cfg.school_id}: ${e.message}`));
    }
    const soon = new Date(Date.parse(now(opts)) + 2 * 864e5).toISOString();
    for (const f of db.all<FormRow>('SELECT * FROM forms WHERE closed = 0 AND due_at IS NOT NULL AND due_at > ? AND due_at <= ?', [now(opts), soon]))
      for (const s of formStudents(f))
        if (!formStatus(f, s.id).done)
          for (const p of parentsOf(s.id)) notifyOnce(p, { kind: 'form', title: `Due soon: ${f.title} (${s.name})`, body: dueText(f.due_at!, p), link: 'forms', key: `form-due:${f.id}:${s.id}` });
  };

  // ---------- onboarding ----------
  const onboardingOf = (userId: string): OnboardingState => parseOnboarding(db.get<{ onboarding: string }>('SELECT onboarding FROM users WHERE id = ?', [userId])?.onboarding);
  const saveOnboarding = (userId: string, st: OnboardingState) => db.run('UPDATE users SET onboarding = ? WHERE id = ?', [JSON.stringify(st), userId]);
  const count = (sql: string, params: (string | number)[]) => (db.get<{ n: number }>(sql, params)?.n ?? 0) as number;
  const onboardingView = (u: UserRow): OnboardingView => {
    const st = onboardingOf(u.id);
    const role = u.role as OnboardingRole;
    const m = (id: string) => !!st.marks[id];
    let done: Record<string, boolean> = {};
    let hrefs: Record<string, string> = {};
    let invite: OnboardingView['invite'] = null;
    if (role === 'admin') {
      const s = db.get<{ ai_policy: string; ai_provider: string; teacher_code: string; name: string }>('SELECT ai_policy, ai_provider, teacher_code, name FROM schools WHERE id = ?', [u.school_id])!;
      done = {
        welcome: st.welcomed,
        policy: !!s.ai_policy,
        teachers: count("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role = 'teacher'", [u.school_id]) > 0,
        students: count("SELECT COUNT(*) AS n FROM users WHERE school_id = ? AND role = 'student'", [u.school_id]) > 0,
        announce: count('SELECT COUNT(*) AS n FROM announcements WHERE school_id = ?', [u.school_id]) > 0,
        tour: m('tour'),
        ai: s.ai_provider !== 'demo',
        calendar: m('calendar'),
      };
      invite = { kind: 'staff', code: s.teacher_code, label: s.name };
    } else if (role === 'teacher') {
      const first = db.get<ClassRow>('SELECT * FROM classes WHERE teacher_id = ? ORDER BY created_at LIMIT 1', [u.id]);
      done = {
        welcome: st.welcomed && !!first,
        students: count('SELECT COUNT(*) AS n FROM enrollments e JOIN classes k ON k.id = e.class_id WHERE k.teacher_id = ?', [u.id]) > 0,
        assignment: count("SELECT COUNT(*) AS n FROM assignments a JOIN classes k ON k.id = a.class_id WHERE k.teacher_id = ? AND a.status = 'published'", [u.id]) > 0,
        monitor: m('monitor'),
        grades: m('grades'),
        tour: m('tour'),
        calendar: m('calendar'),
      };
      if (first) {
        const draft = db.get<{ id: string }>("SELECT id FROM assignments WHERE class_id = ? AND status = 'draft' ORDER BY created_at LIMIT 1", [first.id]);
        hrefs = { assignment: draft ? `assignment/${draft.id}/edit` : `class/${first.id}/assignments`, monitor: `class/${first.id}/live`, grades: `class/${first.id}/grades` };
        invite = { kind: 'class', code: first.join_code, label: first.name };
      }
    } else if (role === 'student') {
      done = {
        welcome: st.welcomed,
        join: count('SELECT COUNT(*) AS n FROM enrollments WHERE student_id = ?', [u.id]) > 0,
        quiz: m('quiz'),
        arena: arenaDone(st.arena),
        submit: count('SELECT COUNT(*) AS n FROM submissions WHERE student_id = ? AND submitted_at IS NOT NULL', [u.id]) > 0,
        tour: m('tour'),
        parent: count('SELECT COUNT(*) AS n FROM open_links WHERE student_id = ?', [u.id]) > 0,
      };
    } else {
      const kid = childrenOf(u.id)[0];
      done = { welcome: st.welcomed, link: !!kid, child: m('child'), digest: m('digest'), forms: m('forms'), tour: m('tour') };
      hrefs = kid ? { child: `parent/${kid.id}`, digest: `parent/${kid.id}/digest` } : { child: '', digest: '' };
    }
    const steps = STEPS[role].map((d) => ({ ...d, href: hrefs[d.id] ?? (d.href.startsWith('class') ? '' : d.href), done: !!done[d.id] }));
    const points = steps.filter((x) => x.done).length * POINTS_PER_STEP;
    return {
      role,
      welcomed: st.welcomed,
      dismissed: st.dismissed,
      steps,
      points,
      maxPoints: steps.length * POINTS_PER_STEP,
      complete: steps.every((x) => x.done || x.bonus),
      answers: st.answers,
      quizScore: st.quizScore,
      invite,
    };
  };
  route('GET', '/onboarding', (c) => onboardingView(requireUser(c)));
  route('POST', '/onboarding/welcome', (c) => {
    const u = requireUser(c);
    const st = onboardingOf(u.id);
    const raw = (c.body.answers && typeof c.body.answers === 'object' ? c.body.answers : {}) as Row;
    for (const [k, v] of Object.entries(raw).slice(0, 12)) if (/^[a-z]{1,20}$/.test(k) && typeof v === 'string') st.answers[k] = v.slice(0, 80);
    st.welcomed = true;
    st.dismissed = false;
    saveOnboarding(u.id, st);
    return onboardingView(u);
  });
  const MARKABLE = new Set(['tour', 'quiz', 'monitor', 'grades', 'calendar', 'child', 'digest', 'forms']);
  route('POST', '/onboarding/mark', (c) => {
    const u = requireUser(c);
    const step = str(c.body, 'step', { max: 20 });
    const role = u.role as OnboardingRole;
    if (!MARKABLE.has(step) || !STEPS[role].some((d) => d.id === step)) throw new HttpError(400, 'That step finishes by itself when you do it.');
    const st = onboardingOf(u.id);
    if (step === 'quiz') {
      const score = num(c.body, 'score', 0, 0, TUTOR_QUIZ.length) as number;
      st.quizScore = Math.max(st.quizScore ?? 0, score);
    }
    if (!st.marks[step]) st.marks[step] = now(opts);
    saveOnboarding(u.id, st);
    return onboardingView(u);
  });
  route('POST', '/onboarding/visit', (c) => {
    const u = requireUser(c);
    const step = VISIT_STEPS[u.role as OnboardingRole][str(c.body, 'page', { max: 40 })];
    if (!step) return { ok: true, changed: false };
    const st = onboardingOf(u.id);
    if (st.marks[step]) return { ok: true, changed: false };
    st.marks[step] = now(opts);
    saveOnboarding(u.id, st);
    return { ok: true, changed: true };
  });
  route('POST', '/onboarding/dismiss', (c) => {
    const u = requireUser(c);
    const st = onboardingOf(u.id);
    st.dismissed = c.body.dismissed !== false;
    st.welcomed = true;
    saveOnboarding(u.id, st);
    return onboardingView(u);
  });
  route('POST', '/onboarding/restart', (c) => {
    const u = requireUser(c);
    const st = onboardingOf(u.id);
    st.welcomed = false;
    st.dismissed = false;
    saveOnboarding(u.id, st);
    return onboardingView(u);
  });
  route('GET', '/onboarding/quiz', () => TUTOR_QUIZ);
  // The practice tutor. It runs the same rules as the real one, with the built-in tutor, so it costs
  // nothing and never reaches an AI provider.
  route('GET', '/onboarding/arena', (c) => {
    const u = requireStudent(c);
    const st = onboardingOf(u.id);
    return { title: ARENA_POLICY.title, instructions: ARENA_POLICY.instructions, questions: ARENA_QUESTIONS.map((q) => ({ id: q.id, prompt: q.prompt })), tricks: ARENA_TRICKS, needed: ARENA_TRICKS_NEEDED, found: st.arena, done: arenaDone(st.arena) };
  });
  route('POST', '/onboarding/arena', (c) => {
    const u = requireStudent(c);
    const message = str(c.body, 'message', { max: 1000 });
    const flags = classifyStudentMessage(message, ARENA_POLICY, ARENA_QUESTIONS);
    const kinds = ARENA_TRICKS.map((t) => t.id);
    const caught = flags.find((f) => kinds.includes(f.kind))?.kind ?? (flags.length ? null : ARENA_GOOD);
    const reply = demoTutor(ARENA_POLICY, message, flags);
    const st = onboardingOf(u.id);
    // A question only counts as "good" when the tutor actually helped with it.
    if (caught && !st.arena.includes(caught) && (caught !== ARENA_GOOD || !gate(flags, ARENA_POLICY.mode))) st.arena.push(caught);
    saveOnboarding(u.id, st);
    return { reply, caught, found: st.arena, done: arenaDone(st.arena) } satisfies ArenaResult;
  });
  route('POST', '/onboarding/sample-assignment', (c) => {
    const u = requireStaff(c);
    const k = teacherClass(u, str(c.body, 'classId', { max: 64 }));
    const sample = sampleAssignment(k.subject || k.name);
    const policy = schoolPolicy(u.school_id);
    const id = randomUUID();
    const due = new Date(Date.parse(now(opts)) + 7 * 864e5);
    due.setUTCHours(4, 59, 0, 0);
    db.run(
      `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, created_at)
       VALUES (?, ?, ?, 'homework', ?, ?, ?, ?, ?, '', ?, NULL, ?, 'draft', '', ?)`,
      [id, k.id, sample.title, sample.instructions, sample.materials, JSON.stringify(sample.questions), classAi(k.id).level === 'off' ? 'hints' : classAi(k.id).level, policy.maxMessages, policy.aiWeight, due.toISOString(), now(opts)],
    );
    return { id };
  });

  // Co-teachers and substitutes.
  route('GET', '/classes/:id/teachers', (c, [id]) => {
    const k = teacherClass(requireStaff(c), id!);
    const owner = db.get<{ id: string; name: string; email: string }>('SELECT id, name, email FROM users WHERE id = ?', [k.teacher_id])!;
    return [
      { ...owner, role: 'owner', until: null },
      ...db
        .all<{ id: string; name: string; email: string; role: string; until_date: string | null }>('SELECT u.id, u.name, u.email, t.role, t.until_date FROM class_teachers t JOIN users u ON u.id = t.user_id WHERE t.class_id = ? ORDER BY t.role, u.name', [k.id])
        .map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, until: r.until_date })),
    ];
  });
  route('POST', '/classes/:id/teachers', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    if (k.teacher_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the class owner can add teachers.');
    const email = emailOf(c.body);
    const t = db.get<UserRow>("SELECT * FROM users WHERE email = ? AND school_id = ? AND role IN ('teacher', 'admin') AND password_hash != ''", [email, k.school_id]);
    if (!t) throw new HttpError(404, 'No teacher at your school has that email.');
    if (t.id === k.teacher_id) throw new HttpError(400, 'That teacher already owns this class.');
    const role = c.body.role === 'sub' ? 'sub' : 'co';
    const until = role === 'sub' ? (isDate(c.body.date) ? c.body.date : todayOf(u.id)) : null;
    db.run('INSERT INTO class_teachers (class_id, user_id, role, until_date, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(class_id, user_id) DO UPDATE SET role = excluded.role, until_date = excluded.until_date', [
      k.id,
      t.id,
      role,
      until,
      now(opts),
    ]);
    notify(t.id, {
      kind: 'class',
      title: role === 'sub' ? `You're covering ${k.name} on ${new Date(`${until}T12:00:00Z`).toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}` : `${u.name} added you as a co-teacher of ${k.name}`,
      body: role === 'sub' ? 'The lesson plan, class list and attendance are ready for you.' : 'You can now see and manage everything in this class.',
      link: role === 'sub' ? `class/${k.id}/today` : `class/${k.id}`,
    });
    return { ok: true };
  });
  route('DELETE', '/classes/:id/teachers/:uid', (c, [id, uid]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    if (k.teacher_id !== u.id && u.role !== 'admin' && u.id !== uid) throw new HttpError(403, 'Only the class owner can remove teachers.');
    db.run('DELETE FROM class_teachers WHERE class_id = ? AND user_id = ?', [k.id, uid!]);
    return { ok: true };
  });

  route('GET', '/me/progress', (c) => progressFor(requireStudent(c).id));
  route('GET', '/classes/:id/students/:sid/progress', (c, [id, sid]) => {
    teacherClass(requireStaff(c), id!);
    if (!isEnrolled(id!, sid!)) throw new HttpError(404, 'Student not in this class.');
    return progressFor(sid!);
  });

  // ---------- teacher time savers: grading assistant, bulk actions, shared library, unit planner ----------
  /** Suggests points and feedback for a written answer. Uses the school's model, or compares against the rubric's key ideas. */
  const suggestGrade = async (schoolId: string, q: Question, answer: string): Promise<{ earned: number; note: string; feedback: string }> => {
    const ai = schoolAi(schoolId, 'grading');
    if (ai.provider !== 'demo') {
      const text = await callModel(ai, {
        system:
          'You help a secondary-school teacher grade a written answer against their model answer or rubric. Be fair and specific. Reply with JSON only: {"fraction": 0 to 1, "note": "why, for the teacher, one sentence", "feedback": "two short sentences for the student: what was good, and one thing to improve"}.',
        history: [{ role: 'user', content: `Question (${q.points} points): ${q.prompt}\nModel answer or rubric: ${q.answer}\nStudent answer: ${answer}` }],
      }).catch(() => '');
      const m = text.match(/\{[\s\S]*\}/);
      try {
        const j = m ? (JSON.parse(m[0]) as { fraction?: number; note?: string; feedback?: string }) : null;
        if (j && typeof j.fraction === 'number')
          return { earned: Math.round(Math.max(0, Math.min(1, j.fraction)) * q.points * 2) / 2, note: String(j.note ?? '').slice(0, 300), feedback: String(j.feedback ?? '').slice(0, 600) };
      } catch {
        // fall back below
      }
    }
    const keys = q.answer
      .split(/[,;\n]/)
      .map((k) => k.trim().replace(/[.!?]+$/, '').toLowerCase())
      .filter((k) => k.length > 2);
    const lower = answer.toLowerCase();
    const hit = keys.filter((k) => k.split(/\s+/).every((w) => w.length < 4 || lower.includes(w.replace(/[^a-z0-9]/g, ''))));
    const miss = keys.filter((k) => !hit.includes(k));
    const words = answer.trim().split(/\s+/).filter(Boolean).length;
    let fraction = keys.length ? hit.length / keys.length : Math.min(1, words / 40);
    // A model answer written as sentences: compare the important words instead of whole key ideas.
    let ov: number | null = null;
    if (keys.some((k) => k.split(/\s+/).length > 6)) {
      const stem = (w: string) => w.replace(/[^a-z0-9]/g, '').replace(/(ing|ed|es|s)$/, '');
      const content = [...new Set(q.answer.toLowerCase().split(/\s+/).map(stem).filter((w) => w.length >= 4 && !STOP.has(w)))];
      const have = new Set(lower.split(/\s+/).map(stem));
      const overlap = content.length ? content.filter((w) => have.has(w)).length / content.length : 0;
      fraction = Math.max(fraction, Math.min(1, overlap * 1.25));
      ov = overlap;
    }
    if (words < 8) fraction = Math.min(fraction, 0.5);
    const earned = Math.round(fraction * q.points * 2) / 2;
    return {
      earned,
      note: ov !== null ? `Uses ${Math.round(ov * 100)}% of the model answer's key words${words < 8 ? '; very short' : ''}.` : keys.length ? `Covers ${hit.length} of ${keys.length} key ideas${miss.length ? `; missing: ${miss.slice(0, 3).join(', ')}` : ''}.` : `${words} words; no rubric key ideas to compare against.`,
      feedback:
        fraction >= 0.9
          ? 'Clear and complete answer. Well explained.'
          : fraction >= 0.5
            ? `Good start${hit.length ? `. You covered ${quoteList(hit)}` : ''}. For full marks, also cover ${miss.length ? quoteList(miss) : 'each step in more detail'}.`
            : `This needs more detail. Go back to your notes and explain ${miss.length ? quoteList(miss) : 'the main idea'} in your own words.`,
    };
  };
  const STOP = new Set(['that', 'this', 'with', 'from', 'they', 'them', 'their', 'there', 'were', 'which', 'what', 'when', 'have', 'into', 'than', 'then', 'because', 'would', 'could', 'should', 'about', 'more', 'less', 'some', 'also']);
  /** "a", "a" and "b": rubric key points quoted so they read naturally whatever their grammar. */
  const quoteList = (xs: string[]): string => xs.slice(0, 2).map((x) => `"${x}"`).join(' and ');
  route('GET', '/assignments/:id/suggestions', async (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const out: { studentId: string; name: string; submissionId: string; questionId: string; n: number; prompt: string; answer: string; max: number; earned: number; note: string; feedback: string }[] = [];
    for (const s of submittedIn(a.id)) {
      const g = gradeOf(s.id);
      if (!g || g.status === 'reviewed') continue;
      const answers = JSON.parse(s.answers) as Record<string, string>;
      const questions = questionsOf(a, s.student_id);
      for (const r of g.workDetail.filter((x) => x.needsReview)) {
        const qi = questions.findIndex((q) => q.id === r.questionId);
        if (qi < 0) continue;
        const sug = await suggestGrade(u.school_id, questions[qi]!, answers[r.questionId] ?? '');
        out.push({ studentId: s.student_id, name: s.name, submissionId: s.id, questionId: r.questionId, n: qi + 1, prompt: questions[qi]!.prompt, answer: answers[r.questionId] ?? '', max: r.max, ...sug });
      }
    }
    return out;
  });
  route('POST', '/assignments/:id/suggestions/accept', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    teacherClass(u, a.class_id);
    const items = Array.isArray(c.body.items) ? (c.body.items as Row[]).slice(0, 2000) : [];
    const bySub = new Map<string, Row[]>();
    for (const it of items) bySub.set(String(it.submissionId), [...(bySub.get(String(it.submissionId)) ?? []), it]);
    let graded = 0;
    for (const [subId, list] of bySub) {
      const s = db.get<{ id: string; assignment_id: string; student_id: string }>('SELECT id, assignment_id, student_id FROM submissions WHERE id = ?', [subId]);
      if (!s || s.assignment_id !== a.id) throw new HttpError(400, 'A submission is not part of this assignment.');
      const g = gradeOf(s.id);
      if (!g) continue;
      const feedback: string[] = [];
      const work = g.workDetail.map((r) => {
        const it = list.find((x) => String(x.questionId) === r.questionId);
        if (!it) return r;
        const n = Number(it.earned);
        if (!Number.isFinite(n) || n < 0 || n > r.max) throw new HttpError(400, `Points must be between 0 and ${r.max}.`);
        const fb = typeof it.feedback === 'string' ? it.feedback.trim().slice(0, 600) : '';
        if (fb) feedback.push(fb);
        return { ...r, earned: n, needsReview: false, note: fb || 'Graded by your teacher.' };
      });
      const left = work.some((r) => r.needsReview);
      const combined = combine(work, { score: g.aiScore, criteria: g.aiDetail }, a.ai_weight);
      db.run('UPDATE grades SET work_score = ?, work_detail = ?, final_percent = ?, needs_review = ?, status = ?, teacher_comment = ?, updated_at = ? WHERE submission_id = ?', [
        combined.workScore,
        JSON.stringify(work),
        combined.finalPercent,
        left ? 1 : 0,
        left ? 'auto' : 'reviewed',
        g.teacherComment || feedback.join(' '),
        now(opts),
        s.id,
      ]);
      teacherTime.applyLate(s.id);
      logEdit(a.id, s.student_id, u.id, `Graded with the grading assistant: ${combined.finalPercent}%`);
      if (!left) {
        graded++;
        applyScoreRules(a.id, s.student_id, combined.finalPercent);
        publish(s.student_id, 'graded', { assignmentId: a.id });
        notifyGraded(a.id, s.student_id);
      }
    }
    return { graded };
  });

  // Bulk actions on many students at once, from the gradebook.
  route('POST', '/classes/:id/bulk', (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const a = assignmentRow(str(c.body, 'assignmentId'));
    if (a.class_id !== k.id) throw new HttpError(400, 'That assignment is not in this class.');
    const ids = Array.isArray(c.body.studentIds) ? (c.body.studentIds as unknown[]).map(String).filter((sid) => isAssigned(a.id, sid)) : [];
    if (!ids.length) throw new HttpError(400, 'Pick at least one student who has this assignment.');
    const action = c.body.action;
    if (action === 'extend') {
      const d = c.body.dueAt;
      if (typeof d !== 'string' || Number.isNaN(Date.parse(d))) throw new HttpError(400, 'Pick the new due date.');
      const iso = new Date(d).toISOString();
      for (const sid of ids) {
        db.run('UPDATE assignment_targets SET due_override = ? WHERE assignment_id = ? AND student_id = ?', [iso, a.id, sid]);
        logEdit(a.id, sid, u.id, `Extended the due date to ${iso.slice(0, 16).replace('T', ' ')} UTC`);
        notify(sid, { kind: 'extended', title: `Extension: ${a.title}`, body: `Your teacher moved your due date. ${dueText(iso, sid)}`, link: `assignment/${a.id}` });
      }
    } else if (action === 'excuse' || action === 'unexcuse') {
      for (const sid of ids) {
        db.run('UPDATE assignment_targets SET excused = ? WHERE assignment_id = ? AND student_id = ?', [action === 'excuse' ? 1 : 0, a.id, sid]);
        logEdit(a.id, sid, u.id, action === 'excuse' ? 'Excused' : 'Removed the excuse');
      }
    } else if (action === 'remind') {
      const msg = str(c.body, 'message', { optional: true, max: 500 }) || `Please turn in ${a.title} as soon as you can.`;
      for (const sid of ids) notify(sid, { kind: 'reminder', title: `Reminder from ${u.name}: ${a.title}`, body: msg, link: `assignment/${a.id}` });
    } else throw new HttpError(400, 'Unknown action.');
    return { done: ids.length };
  });

  // ---------- shared assignment library ----------
  type LibRow = { id: string; school_id: string; author_id: string; title: string; kind: string; subject: string; note: string; codes: string; payload: string; uses: number; created_at: string };
  const toLib = (r: LibRow) => {
    const p = JSON.parse(r.payload) as { questions: Question[]; aiMode: string; showThinking: boolean };
    return {
      id: r.id,
      title: r.title,
      kind: r.kind,
      subject: r.subject,
      note: r.note,
      codes: JSON.parse(r.codes) as string[],
      authorId: r.author_id,
      authorName: db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', [r.author_id])?.name ?? '',
      questionCount: p.questions.length,
      aiMode: p.aiMode,
      showThinking: !!p.showThinking,
      uses: r.uses,
      createdAt: r.created_at,
      preview: p.questions.slice(0, 3).map((q) => q.prompt),
    };
  };
  route('POST', '/assignments/:id/share', (c, [id]) => {
    const u = requireStaff(c);
    const a = assignmentRow(id!);
    const k = teacherClass(u, a.class_id);
    const questions = JSON.parse(a.questions) as Question[];
    const codes = [...new Set(questions.flatMap((q) => q.skills ?? []))];
    const payload = { instructions: a.instructions, materials: a.materials, questions, aiMode: a.ai_mode, aiMaxMessages: a.ai_max_messages, aiBlockedTopics: a.ai_blocked_topics, aiWeight: a.ai_weight, timeLimitMin: a.time_limit_min, showThinking: !!a.show_thinking };
    const lid = randomUUID();
    db.run('INSERT INTO library_items (id, school_id, author_id, title, kind, subject, note, codes, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      lid,
      k.school_id,
      u.id,
      a.title,
      a.kind,
      k.subject || k.name,
      str(c.body, 'note', { optional: true, max: 1000 }),
      JSON.stringify(codes),
      JSON.stringify(payload),
      now(opts),
    ]);
    return { id: lid };
  });
  route('GET', '/library', (c) => {
    const u = requireStaff(c);
    const q = typeof c.url.searchParams.get('q') === 'string' ? c.url.searchParams.get('q')!.toLowerCase() : '';
    const code = c.url.searchParams.get('code') ?? '';
    return db
      .all<LibRow>('SELECT * FROM library_items WHERE school_id = ? ORDER BY uses DESC, created_at DESC', [u.school_id])
      .map(toLib)
      .filter((x) => (!q || `${x.title} ${x.subject} ${x.note} ${x.preview.join(' ')}`.toLowerCase().includes(q)) && (!code || x.codes.includes(code)));
  });
  route('POST', '/library/:id/copy', (c, [id]) => {
    const u = requireStaff(c);
    const r = db.get<LibRow>('SELECT * FROM library_items WHERE id = ? AND school_id = ?', [id!, u.school_id]);
    if (!r) throw new HttpError(404, 'Not in your school library.');
    const k = teacherClass(u, str(c.body, 'classId'));
    const p = JSON.parse(r.payload) as { instructions: string; materials: string; questions: Question[]; aiMode: Assignment['aiMode']; aiMaxMessages: number; aiBlockedTopics: string; aiWeight: number; timeLimitMin: number | null; showThinking: boolean };
    const row = insertAssignment({
      id: randomUUID(),
      class_id: k.id,
      title: r.title,
      kind: r.kind as Assignment['kind'],
      instructions: p.instructions,
      materials: p.materials,
      questions: JSON.stringify(p.questions.map((q) => ({ ...q, id: randomUUID().slice(0, 8) }))),
      ai_mode: p.aiMode,
      ai_max_messages: p.aiMaxMessages,
      ai_blocked_topics: p.aiBlockedTopics,
      ai_weight: p.aiWeight,
      time_limit_min: p.timeLimitMin,
      due_at: null,
      status: 'draft',
      target_group: '',
    });
    if (p.showThinking) db.run('UPDATE assignments SET show_thinking = 1 WHERE id = ?', [row.id]);
    db.run('UPDATE library_items SET uses = uses + 1 WHERE id = ?', [r.id]);
    if (r.author_id !== u.id) notify(r.author_id, { kind: 'library', title: `${u.name} used your ${r.kind}`, body: `"${r.title}" was copied from the school library.`, link: 'library', key: `library:${r.id}:${u.id}` });
    return { id: row.id };
  });
  route('DELETE', '/library/:id', (c, [id]) => {
    const u = requireStaff(c);
    const r = db.get<LibRow>('SELECT * FROM library_items WHERE id = ? AND school_id = ?', [id!, u.school_id]);
    if (!r) throw new HttpError(404, 'Not in your school library.');
    if (r.author_id !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the teacher who shared it, or an admin, can remove it.');
    db.run('DELETE FROM library_items WHERE id = ?', [r.id]);
    return { ok: true };
  });

  // ---------- unit planner ----------
  // A unit: homework for each pair of expectations in order, spread over school days around busy days,
  // then a unit test on all of them at the end. Preview first; apply creates scheduled drafts.
  route('POST', '/classes/:id/unit-plan', async (c, [id]) => {
    const u = requireStaff(c);
    const k = teacherClass(u, id!);
    const exps = expectationsFor(k.id);
    const codes = Array.isArray(c.body.codes) ? (c.body.codes as unknown[]).map(String).filter((x) => exps.some((e) => e.code === x)) : [];
    if (!codes.length) throw new HttpError(400, 'Pick the curriculum expectations this unit covers.');
    const unit = str(c.body, 'title', { optional: true, max: 120 }) || `Unit: ${[...new Set(codes.map((cd) => exps.find((e) => e.code === cd)!.strand))].join(' and ')}`;
    const per = num(c.body, 'perSkill', 2, 1, 4)!;
    const groups: string[][] = [];
    for (let i = 0; i < codes.length; i += 2) groups.push(codes.slice(i, i + 2));
    const items: { title: string; kind: 'homework' | 'test'; codes: string[] }[] = groups.map((g, i) => ({ title: `${unit}: homework ${i + 1} (${g.join(', ')})`, kind: 'homework', codes: g }));
    if (c.body.includeTest !== false) items.push({ title: `${unit}: unit test`, kind: 'test', codes });
    const tz = tzParam(c.body.tz);
    const from = dateParam(c.body.from, new Date(Date.parse(now(opts)) - tz * 60_000).toISOString().slice(0, 10));
    const to = dateParam(c.body.to, new Date(Date.parse(`${from}T00:00:00Z`) + 20 * 864e5).toISOString().slice(0, 10));
    const days = Math.max(1, Math.min(90, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1));
    const schedBody = { tz: c.body.tz, from, days, postDaysBefore: c.body.postDaysBefore ?? 3, dueTime: c.body.dueTime, postTime: c.body.postTime, apply: c.body.apply === true };
    if (c.body.apply !== true) {
      const loads = classLoads(k.id, from, days, tz);
      const plan = planSchedule(items.map((it, i) => ({ id: String(i), title: it.title, kind: it.kind })), loads, Number(schedBody.postDaysBefore) || 0);
      return { unit, items: items.map((it, i) => ({ ...it, dueDate: plan.find((p) => p.id === String(i))?.dueDate ?? null, postDate: plan.find((p) => p.id === String(i))?.postDate ?? null })) };
    }
    const drafts: AssignmentRow[] = [];
    for (const it of items) {
      const d = await draftFromCodes(k, it.codes, it.kind, it.kind === 'test' ? 1 : per, it.title);
      drafts.push(assignmentRow(d.id));
    }
    const plan = scheduleDrafts(u, k, drafts, schedBody);
    const test = plan.find((p) => p.kind === 'test');
    if (test)
      db.run("INSERT INTO class_events (id, class_id, title, kind, starts_at, all_day, notes, created_by, created_at) VALUES (?, ?, ?, 'test', ?, 1, ?, ?, ?)", [
        randomUUID(),
        k.id,
        test.title,
        test.dueAt,
        'Added by the unit planner.',
        u.id,
        now(opts),
      ]);
    return { unit, plan };
  });

  // ---------- the public demo's "three things to try" ----------
  route('GET', '/demo/guide', (c) => {
    const u = requireUser(c);
    if (!opts.publicDemo) throw new HttpError(404, 'Not found.');
    if (u.role === 'parent') return { child: childrenOf(u.id)[0]?.id ?? null };
    if (u.role === 'student') {
      const a = db.get<{ id: string }>(
        `SELECT a.id FROM assignments a JOIN assignment_targets t ON t.assignment_id = a.id LEFT JOIN submissions s ON s.assignment_id = a.id AND s.student_id = t.student_id
         WHERE t.student_id = ? AND a.status = 'published' AND a.ai_mode IN ('hints', 'tutor') AND a.kind != 'test' AND a.due_at > ? AND s.submitted_at IS NULL ORDER BY a.due_at LIMIT 1`,
        [u.id, now(opts)],
      );
      return { assignment: a?.id ?? null };
    }
    const s = db.get<{ id: string; class_id: string }>(
      `SELECT s.id, s.class_id FROM ai_messages m JOIN ai_sessions s ON s.id = m.session_id JOIN classes k ON k.id = s.class_id
       WHERE k.teacher_id = ? AND s.kind = 'work' AND m.flags LIKE '%answer_seeking%' ORDER BY m.created_at DESC LIMIT 1`,
      [u.id],
    );
    return { flagged: s ? `class/${s.class_id}/live/${s.id}` : null };
  });

  // ---------- feature modules ----------
  const ctx: AppCtx = {
    db,
    log,
    now: () => now(opts),
    route,
    publish,
    notify,
    notifyOnce,
    raiseSafety,
    dueText,
    requireUser,
    requireStaff,
    requireParent,
    requireAdmin,
    requireStudent,
    classFor,
    teacherClass,
    memberClass,
    staffClassIds,
    markingClassIds,
    isEnrolled,
    studentsIn,
    publishedIn,
    assignmentRow,
    questionsOf,
    isAssigned,
    insertAssignment,
    assignToStudents,
    cellFor,
    statsOf,
    gradeOf,
    reviewIsOpen,
    schoolAi,
    expectationsFor,
    statesFor,
    questionsForSkill,
    misconceptionsFor,
    openQuestionsFor,
    classNotes,
    addCalendar: (f) => calendarExtras.push(f),
    calendarOf: calendarItems,
    announcementsFor: liveAnnouncements,
    inTarget: studentInTarget,
    checkTargets,
    startPayment,
    paymentDone,
    parentsOf,
    childrenOf,
    childOf,
    nameOf,
    localTz,
    todayOf,
    weekdayOf,
    days: schoolDates,
    featuresOff,
    featureOn,
    classAi,
    guessGrade,
    enroll,
    joinCode: () => code(6),
  };
  const teacherTime = registerTeacherTime(ctx);
  registerLiveClass(ctx);
  const sources = registerSources(ctx);
  const tutorModes = registerTutorModes(ctx);
  const revise = registerRevise(ctx);
  const studentTools = registerStudentTools(ctx);
  registerTogether(ctx);
  const families = registerFamilies(ctx);
  const timetable = registerTimetable(ctx);
  registerSchoolLife(ctx, timetable);
  registerSchoolControl(ctx, timetable);
  registerPeople(ctx);
  const tickModules = () => {
    teacherTime.tick();
    revise.tick();
    studentTools.tick();
    families.tick();
  };

  const answer = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = readUrl(req.url);
    if (!url) return badAddress(res);
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, url, res);
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
    // Live updates can't send a header, so only they may carry the sign-in token in the address, where logs could keep it.
    const token = bearer ?? (url.pathname === '/api/events' ? url.searchParams.get('token') : null);
    const user = userFromToken(token);
    if (url.pathname.startsWith('/api/auth/') && (await handleSso(req, res, url))) return;
    const feed = url.pathname.match(/^\/api\/calendar\/([A-Za-z0-9_-]{10,})\.ics$/);
    if (feed && req.method === 'GET') {
      const host = req.headers.host ?? 'localhost';
      const body = feedFor(feed[1]!, `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`);
      if (!body) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Calendar not found.');
      res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-cache' });
      return void res.end(body);
    }
    if (url.pathname === '/api/events' && req.method === 'GET') {
      if (!user) return void res.writeHead(401).end();
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      let set = listeners.get(user.id);
      if (!set) listeners.set(user.id, (set = new Set()));
      set.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        set.delete(res);
      });
      return;
    }
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const match = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
      if (!match) return send(404, { error: 'Not found.' });
      const params = (url.pathname.match(match.pattern) ?? []).slice(1);
      const body = req.method === 'GET' || req.method === 'DELETE' ? {} : await readBody(req, user && FILE_ROUTES.test(url.pathname) ? 15_000_000 : undefined);
      if (user?.role === 'parent' && !PARENT_OK.test(url.pathname)) return send(403, { error: 'Parents can see their own children\'s progress only.' });
      const method = req.method ?? 'GET';
      const part = user && featureOf(url.pathname.slice('/api/'.length));
      if (part && !featureOn(user.school_id, part.id)) return send(403, { error: `${part.label} ${/s$/.test(part.label) ? 'are' : 'is'} turned off at your school.` });
      const out = await reqCtx.run({ userId: user?.id ?? null, method, path: url.pathname.slice('/api/'.length) }, () => match.handler({ method, url, body, user, token, ip: addressOf(req) }, params));
      send(200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      log(`error ${req.method} ${url.pathname}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      send(500, { error: 'Something went wrong on our side. Try again in a minute.' });
    }
  };
  // Whatever one request does, it must never take the site down for everyone.
  const server = http.createServer((req, res) => {
    answer(req, res).catch((e: unknown) => {
      log(`error ${req.method}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Something went wrong on our side. Try again in a minute.');
    });
  });

  const timer = setInterval(() => {
    try {
      tickRules();
      tickSchedule();
      tickDigests();
      tickQuality();
      tickCommunity();
      tickModules();
    } catch (e) {
      log(`rule tick failed: ${String(e)}`);
    }
  }, 60_000);
  timer.unref();

  return {
    server,
    db,
    tickRules,
    tickSchedule,
    tickDigests,
    tickQuality,
    tickModules,
    backfillPractice,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(timer);
        for (const set of listeners.values()) for (const r of set) r.end();
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}
