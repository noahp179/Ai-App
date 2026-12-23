// Tables for the round 3 ideas (rounds 14 to 18). Called by schema.ts after the earlier migrations.
import type { Db } from '../../src/core/db/database';

const STEPS: { version: number; sql: string }[] = [
  {
    // Round 14: live classroom.
    version: 19,
    sql: `
      CREATE TABLE quiz_games (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        questions TEXT NOT NULL,
        seconds INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'lobby' CHECK (state IN ('lobby', 'question', 'answer', 'done')),
        q_index INTEGER NOT NULL DEFAULT -1,
        q_started_at TEXT,
        created_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX quiz_games_class ON quiz_games(class_id, created_at);
      CREATE TABLE quiz_players (
        game_id TEXT NOT NULL REFERENCES quiz_games(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (game_id, user_id)
      );
      CREATE TABLE quiz_answers (
        game_id TEXT NOT NULL REFERENCES quiz_games(id) ON DELETE CASCADE,
        q_index INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        choice INTEGER NOT NULL,
        correct INTEGER NOT NULL,
        points INTEGER NOT NULL,
        at TEXT NOT NULL,
        PRIMARY KEY (game_id, q_index, user_id)
      );
      -- Focus mode: one session at a time keeps a class on one assignment, or on the tutor.
      CREATE TABLE focus_sessions (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assignment_id TEXT REFERENCES assignments(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE INDEX focus_sessions_class ON focus_sessions(class_id, started_at);
      CREATE TABLE focus_presence (
        session_id TEXT NOT NULL REFERENCES focus_sessions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK (state IN ('here', 'away')),
        since TEXT NOT NULL,
        seen_at TEXT NOT NULL,
        times_left INTEGER NOT NULL DEFAULT 0,
        away_ms INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, user_id)
      );
      -- Seating plan: {"rows", "cols", "seats": {"row-col": studentId}}. Routines go on the substitute plan.
      ALTER TABLE classes ADD COLUMN seating TEXT NOT NULL DEFAULT '';
      ALTER TABLE classes ADD COLUMN routines TEXT NOT NULL DEFAULT '';
      CREATE TABLE hall_passes (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        minutes INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL CHECK (status IN ('requested', 'out', 'returned', 'denied', 'cancelled')),
        requested_at TEXT NOT NULL,
        decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        out_at TEXT,
        back_at TEXT
      );
      CREATE INDEX hall_passes_school ON hall_passes(school_id, requested_at);
      CREATE INDEX hall_passes_student ON hall_passes(student_id, status);
    `,
  },
  {
    // Round 15: AI and learning.
    version: 20,
    sql: `
      -- Files the tutor quotes (class_id set) and the school's AI library (class_id null).
      CREATE TABLE sources (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        class_id TEXT REFERENCES classes(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('material', 'curriculum', 'policy', 'rubric')),
        name TEXT NOT NULL,
        url TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'upload',
        unit TEXT NOT NULL DEFAULT 'page',
        subject TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX sources_class ON sources(class_id);
      CREATE INDEX sources_school ON sources(school_id, kind);
      CREATE TABLE source_pages (
        source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        page INTEGER NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (source_id, page)
      );
      ALTER TABLE classes ADD COLUMN sources_only INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ai_messages ADD COLUMN sources TEXT;
      -- Tutor characters, one per unit: [{"id", "name", "voice", "unit", "lines"}].
      ALTER TABLE classes ADD COLUMN characters TEXT NOT NULL DEFAULT '[]';
      CREATE TABLE scenarios (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('debate', 'interview', 'roleplay')),
        title TEXT NOT NULL,
        character TEXT NOT NULL,
        brief TEXT NOT NULL,
        points TEXT NOT NULL DEFAULT '[]',
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX scenarios_class ON scenarios(class_id);
      ALTER TABLE ai_sessions ADD COLUMN scenario_id TEXT REFERENCES scenarios(id) ON DELETE CASCADE;
      CREATE TABLE show_me_runs (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        topic TEXT NOT NULL,
        label TEXT NOT NULL,
        example TEXT NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        round INTEGER NOT NULL DEFAULT 1,
        tries INTEGER NOT NULL DEFAULT 0,
        done_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX show_me_student ON show_me_runs(student_id, class_id);
      -- Reading versions of an assignment's notes, and each student's level ('auto' follows their average).
      ALTER TABLE assignments ADD COLUMN reading TEXT NOT NULL DEFAULT '';
      ALTER TABLE enrollments ADD COLUMN reading_level TEXT NOT NULL DEFAULT 'auto';
      -- Revise and resubmit. The last mark stands while a student is revising.
      ALTER TABLE assignments ADD COLUMN resubmit TEXT NOT NULL DEFAULT '';
      ALTER TABLE submissions ADD COLUMN revising INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE submissions ADD COLUMN first_submitted_at TEXT;
      ALTER TABLE grades ADD COLUMN own_percent REAL;
      CREATE TABLE submission_versions (
        submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        n INTEGER NOT NULL,
        answers TEXT NOT NULL,
        reflection TEXT NOT NULL,
        percent REAL NOT NULL,
        detail TEXT NOT NULL,
        comment TEXT NOT NULL DEFAULT '',
        submitted_at TEXT NOT NULL,
        PRIMARY KEY (submission_id, n)
      );
    `,
  },
  {
    // Round 16: students.
    version: 21,
    sql: `
      -- Reminder choices: {"leads", "how", "quiet"}. A silent notification is listed but never pops up.
      ALTER TABLE users ADD COLUMN reminders TEXT NOT NULL DEFAULT '';
      ALTER TABLE notifications ADD COLUMN silent INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE work_steps (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ord INTEGER NOT NULL,
        title TEXT NOT NULL,
        due_on TEXT NOT NULL,
        done_at TEXT
      );
      CREATE INDEX work_steps_student ON work_steps(student_id, due_on);
      -- Who answered is kept apart from what was said, so answers can't be traced.
      CREATE TABLE feedback_requests (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        closed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE feedback_done (
        request_id TEXT NOT NULL REFERENCES feedback_requests(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (request_id, student_id)
      );
      CREATE TABLE feedback_answers (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES feedback_requests(id) ON DELETE CASCADE,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
        helped TEXT NOT NULL DEFAULT '',
        unclear TEXT NOT NULL DEFAULT ''
      );
      ALTER TABLE schools ADD COLUMN volunteer_goal INTEGER NOT NULL DEFAULT 40;
      CREATE TABLE volunteer_hours (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        place TEXT NOT NULL,
        activity TEXT NOT NULL,
        done_on TEXT NOT NULL,
        hours REAL NOT NULL,
        supervisor TEXT NOT NULL,
        email TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'confirmed', 'declined')),
        answered_by TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        answered_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX volunteer_student ON volunteer_hours(student_id);
      CREATE TABLE literacy_progress (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lesson TEXT NOT NULL,
        passed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, lesson)
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        brief TEXT NOT NULL DEFAULT '',
        due_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE project_groups (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL
      );
      CREATE TABLE project_members (
        group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (group_id, student_id)
      );
      CREATE TABLE project_tasks (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
        due_on TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE project_files (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE project_messages (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      -- The record of who did what. Nothing in the app edits or removes a line.
      CREATE TABLE project_log (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES project_groups(id) ON DELETE CASCADE,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE INDEX project_log_group ON project_log(group_id, at);
      CREATE TABLE office_slots (
        id TEXT PRIMARY KEY,
        teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        starts_at TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        place TEXT NOT NULL DEFAULT '',
        student_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        topic TEXT NOT NULL DEFAULT '',
        UNIQUE (teacher_id, starts_at)
      );
      CREATE INDEX office_slots_student ON office_slots(student_id);
      CREATE TABLE clubs (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('club', 'team')),
        name TEXT NOT NULL,
        about TEXT NOT NULL DEFAULT '',
        lead_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ask_first INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE club_members (
        club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('in', 'asked')),
        joined_at TEXT NOT NULL,
        PRIMARY KEY (club_id, student_id)
      );
      CREATE TABLE club_events (
        id TEXT PRIMARY KEY,
        club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        place TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX club_events_when ON club_events(club_id, starts_at);
      CREATE TABLE club_posts (
        id TEXT PRIMARY KEY,
        club_id TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    // Round 17: parents.
    version: 22,
    sql: `
      -- What the school lets each guardian do: everything, look but not sign or report, or nothing.
      ALTER TABLE parent_links ADD COLUMN access TEXT NOT NULL DEFAULT 'full' CHECK (access IN ('full', 'view', 'none'));
      ALTER TABLE parent_links ADD COLUMN note TEXT NOT NULL DEFAULT '';
      -- Everything a guardian can see goes through this view, so a blocked link shows nothing anywhere.
      CREATE VIEW open_links AS SELECT * FROM parent_links WHERE access != 'none';
      -- When set, a new guardian can't see anything until the office allows it.
      ALTER TABLE users ADD COLUMN guardian_lock INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN own_news_only INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE parent_alerts (
        id TEXT PRIMARY KEY,
        parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('average', 'mark', 'late')),
        value INTEGER NOT NULL,
        -- What already set it off, so each thing is told once until it recovers.
        fired TEXT NOT NULL DEFAULT '[]',
        checked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE absence_reports (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        from_on TEXT NOT NULL,
        back_on TEXT NOT NULL,
        reason TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        cancelled_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX absence_reports_day ON absence_reports(school_id, from_on, back_on);
      CREATE TABLE school_events (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        starts_at TEXT NOT NULL,
        place TEXT NOT NULL DEFAULT '',
        class_ids TEXT NOT NULL DEFAULT '[]',
        grades TEXT NOT NULL DEFAULT '[]',
        capacity INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE event_replies (
        event_id TEXT NOT NULL REFERENCES school_events(id) ON DELETE CASCADE,
        parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        people INTEGER NOT NULL,
        PRIMARY KEY (event_id, parent_id)
      );
      CREATE TABLE event_jobs (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL REFERENCES school_events(id) ON DELETE CASCADE,
        ord INTEGER NOT NULL,
        title TEXT NOT NULL,
        needed INTEGER NOT NULL
      );
      CREATE TABLE event_helpers (
        job_id TEXT NOT NULL REFERENCES event_jobs(id) ON DELETE CASCADE,
        parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (job_id, parent_id)
      );
      CREATE TABLE lunch_entries (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        cents INTEGER NOT NULL,
        what TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE INDEX lunch_student ON lunch_entries(student_id, at);
      CREATE TABLE lunch_topups (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        cents INTEGER NOT NULL,
        provider TEXT NOT NULL,
        ref TEXT NOT NULL DEFAULT '',
        paid_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE buses (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        name TEXT NOT NULL
      );
      CREATE TABLE bus_riders (
        student_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        bus_id TEXT NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
        stop TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE bus_notices (
        id TEXT PRIMARY KEY,
        bus_id TEXT NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ontime', 'late', 'cancelled')),
        minutes INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL
      );
    `,
  },
  {
    // Round 18: schools.
    version: 23,
    sql: `
      CREATE TABLE emergencies (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        drill INTEGER NOT NULL DEFAULT 0,
        inside TEXT NOT NULL,
        -- What families read. Empty means they haven't been told.
        families TEXT NOT NULL DEFAULT '',
        started_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        all_clear TEXT NOT NULL DEFAULT ''
      );
      CREATE UNIQUE INDEX one_emergency ON emergencies(school_id) WHERE ended_at IS NULL;
      CREATE TABLE emergency_updates (
        id TEXT PRIMARY KEY,
        emergency_id TEXT NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
        inside TEXT NOT NULL,
        families TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE TABLE emergency_checkins (
        emergency_id TEXT NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('safe', 'help')),
        note TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL,
        PRIMARY KEY (emergency_id, user_id)
      );
      CREATE TABLE surveys (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        intro TEXT NOT NULL DEFAULT '',
        audience TEXT NOT NULL,
        questions TEXT NOT NULL,
        closes_on TEXT NOT NULL,
        shared INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      -- Who answered is kept apart from what they said.
      CREATE TABLE survey_done (
        survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (survey_id, user_id)
      );
      CREATE TABLE survey_answers (
        id TEXT PRIMARY KEY,
        survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        grp TEXT NOT NULL,
        answers TEXT NOT NULL
      );
      -- The school's own training, next to the lessons that come with TeachAID.
      CREATE TABLE training_lessons (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE training_required (
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL,
        due_on TEXT,
        PRIMARY KEY (school_id, lesson_id)
      );
      CREATE TABLE training_done (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lesson_id TEXT NOT NULL,
        title TEXT NOT NULL,
        minutes INTEGER NOT NULL,
        done_at TEXT NOT NULL,
        PRIMARY KEY (user_id, lesson_id)
      );
      CREATE TABLE bell_periods (
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        ord INTEGER NOT NULL,
        name TEXT NOT NULL,
        starts TEXT NOT NULL,
        ends TEXT NOT NULL,
        PRIMARY KEY (school_id, ord)
      );
      CREATE TABLE bookables (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('room', 'equipment')),
        name TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        quantity INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE bookings (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL REFERENCES bookables(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        day TEXT NOT NULL,
        starts TEXT NOT NULL,
        ends TEXT NOT NULL,
        quantity INTEGER NOT NULL DEFAULT 1,
        why TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX bookings_day ON bookings(item_id, day);
    `,
  },
  {
    // Round 20: school feature switches, AI level per class, plans for a substitute on one day, and timetables that
    // are not a Monday-to-Friday week.
    version: 24,
    sql: `
      -- JSON list of the features this school has turned off. Empty means everything is on.
      ALTER TABLE schools ADD COLUMN features_off TEXT NOT NULL DEFAULT '[]';
      -- 0 means the timetable is a normal week. 2 to 10 means Day 1, Day 2 and so on, counted from cycle_start.
      ALTER TABLE schools ADD COLUMN cycle_days INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE schools ADD COLUMN cycle_start TEXT NOT NULL DEFAULT '';
      -- The class teacher's own choice. Empty means the class follows the school's recommendation.
      ALTER TABLE classes ADD COLUMN ai_level TEXT NOT NULL DEFAULT '' CHECK (ai_level IN ('', 'off', 'hints', 'tutor', 'open'));
      -- The part of the year a class runs. NULL means all year.
      ALTER TABLE classes ADD COLUMN term_id TEXT REFERENCES terms(id) ON DELETE SET NULL;
      ALTER TABLE bell_periods ADD COLUMN is_break INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE no_school (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        starts_on TEXT NOT NULL,
        ends_on TEXT NOT NULL
      );
      CREATE INDEX no_school_by_school ON no_school(school_id, starts_on);
      CREATE TABLE sub_plans (
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        plan TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (class_id, date)
      );
      -- The same table, allowing up to ten timetable days instead of seven.
      CREATE TABLE class_periods_new (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 10),
        starts TEXT NOT NULL,
        ends TEXT NOT NULL,
        room TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO class_periods_new (id, class_id, weekday, starts, ends, room) SELECT id, class_id, weekday, starts, ends, room FROM class_periods;
      DROP TABLE class_periods;
      ALTER TABLE class_periods_new RENAME TO class_periods;
      CREATE INDEX class_periods_by_class ON class_periods(class_id, weekday);
    `,
  },
];

export function migrateRound3(db: Db): void {
  for (const step of STEPS) {
    if (db.userVersion >= step.version) continue;
    db.tx(() => {
      db.exec(step.sql);
      db.userVersion = step.version;
    });
  }
}
