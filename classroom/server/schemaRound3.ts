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
