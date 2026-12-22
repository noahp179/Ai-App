import type { Db } from '../../src/core/db/database';
import { migrateRound3 } from './schemaRound3';

/** Classroom schema. One SQLite file per deployment; a deployment can hold several schools. */
export function migrateClassroom(db: Db): void {
  if (db.userVersion < 1) migrateV1(db);
  if (db.userVersion < 2) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE assignment_targets ADD COLUMN due_override TEXT;
        ALTER TABLE assignment_targets ADD COLUMN excused INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE submission_edits (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          action TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.userVersion = 2;
    });
  }
  if (db.userVersion < 3) {
    db.tx(() => {
      // 'review' chats open after the grade is released and may explain answers. They never count toward the AI-use score.
      db.exec("ALTER TABLE ai_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'work'");
      db.userVersion = 3;
    });
  }
  if (db.userVersion < 4) {
    db.tx(() => {
      db.exec(`
        -- In-app notifications. dedupe_key lets a digest ("3 students turned in X") update in place.
        CREATE TABLE notifications (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          link TEXT NOT NULL DEFAULT '',
          dedupe_key TEXT,
          created_at TEXT NOT NULL,
          read_at TEXT
        );
        CREATE INDEX notifications_user ON notifications(user_id, created_at);
        CREATE UNIQUE INDEX notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
        -- Class calendar events (tests, field trips, no-school days).
        CREATE TABLE class_events (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event', 'test', 'no_school')),
          starts_at TEXT NOT NULL,
          all_day INTEGER NOT NULL DEFAULT 1,
          notes TEXT NOT NULL DEFAULT '',
          created_by TEXT NOT NULL REFERENCES users(id),
          created_at TEXT NOT NULL
        );
        CREATE INDEX class_events_class ON class_events(class_id, starts_at);
        -- Scheduled posting: a draft with publish_at is posted automatically at that time.
        ALTER TABLE assignments ADD COLUMN publish_at TEXT;
        -- Secret for the read-only calendar feed (iCal) that phones and Google/Outlook subscribe to.
        ALTER TABLE users ADD COLUMN calendar_key TEXT;
        -- The browser's time zone, so notifications show local times.
        ALTER TABLE users ADD COLUMN timezone TEXT;
      `);
      db.userVersion = 4;
    });
  }
  if (db.userVersion < 5) {
    db.tx(() => {
      db.exec(`
        -- Curriculum expectations a school uses (Ontario-style codes such as B1.2). Expectations are a JSON array.
        CREATE TABLE curricula (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          expectations TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          UNIQUE (school_id, code)
        );
        ALTER TABLE classes ADD COLUMN curriculum_id TEXT REFERENCES curricula(id) ON DELETE SET NULL;
        -- After grading, students get personal practice on the skills they missed.
        ALTER TABLE classes ADD COLUMN auto_practice INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE assignments ADD COLUMN practice_of TEXT;
        ALTER TABLE assignments ADD COLUMN practice_for TEXT;
      `);
      db.userVersion = 5;
    });
  }
  if (db.userVersion < 6) {
    db.tx(() => {
      db.exec(`
        -- Per-question writing activity from the browser: characters typed, pastes (size and a snippet) and active time.
        ALTER TABLE submissions ADD COLUMN activity TEXT NOT NULL DEFAULT '{}';
        -- Show-your-thinking mode: students explain each answer, and the explanation earns a share of the points.
        ALTER TABLE assignments ADD COLUMN show_thinking INTEGER NOT NULL DEFAULT 0;
        -- Points, levels, streaks and badges for students in this class.
        ALTER TABLE classes ADD COLUMN gamify INTEGER NOT NULL DEFAULT 1;
      `);
      db.userVersion = 6;
    });
  }
  if (db.userVersion < 7) {
    db.tx(() => {
      db.exec(`
        -- The school's shared assignment library: snapshots teachers share for colleagues to copy.
        CREATE TABLE library_items (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          kind TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          codes TEXT NOT NULL DEFAULT '[]',
          payload TEXT NOT NULL,
          uses INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX library_school ON library_items(school_id, created_at);
      `);
      db.userVersion = 7;
    });
  }
  if (db.userVersion < 8) {
    db.tx(() => {
      db.exec(`
        -- Spaced review: when each skill comes back for a student, and how far apart reviews have grown.
        CREATE TABLE skill_reviews (
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          step INTEGER NOT NULL DEFAULT 0,
          due_on TEXT NOT NULL,
          last_at TEXT,
          last_score REAL,
          PRIMARY KEY (student_id, class_id, code)
        );
        -- One short review quiz: fresh questions on one skill, checked straight away.
        CREATE TABLE review_quizzes (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          questions TEXT NOT NULL,
          answers TEXT,
          -- Question ids answered correctly, as a JSON array.
          correct TEXT,
          score REAL,
          created_at TEXT NOT NULL,
          done_at TEXT
        );
        CREATE INDEX review_quizzes_student ON review_quizzes(student_id, done_at);
        CREATE TABLE study_groups (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL
        );
        CREATE TABLE study_group_members (
          group_id TEXT NOT NULL REFERENCES study_groups(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          joined_at TEXT NOT NULL,
          PRIMARY KEY (group_id, student_id)
        );
        CREATE TABLE group_messages (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL REFERENCES study_groups(id) ON DELETE CASCADE,
          author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          role TEXT NOT NULL CHECK (role IN ('student', 'facilitator', 'teacher', 'system')),
          content TEXT NOT NULL,
          flags TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE INDEX group_messages_group ON group_messages(group_id, created_at);
        -- Photos of a student's working on one question.
        CREATE TABLE work_photos (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL,
          data TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX work_photos_owner ON work_photos(assignment_id, student_id);
      `);
      db.userVersion = 8;
    });
  }
  if (db.userVersion < 9) {
    // Parents become users. SQLite can't change a CHECK constraint in place, so the users table is rebuilt
    // from its own definition with 'parent' added (foreign keys are paused while it is swapped).
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.tx(() => {
        const sql = db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")!.sql;
        const next = sql
          .replace("CHECK (role IN ('admin', 'teacher', 'student'))", "CHECK (role IN ('admin', 'teacher', 'student', 'parent'))")
          .replace(/^CREATE TABLE "?users"?/, 'CREATE TABLE users_new');
        db.exec(next);
        db.exec('INSERT INTO users_new SELECT * FROM users');
        db.exec('DROP TABLE users');
        db.exec('ALTER TABLE users_new RENAME TO users');
        db.exec(`
          ALTER TABLE users ADD COLUMN digest_email INTEGER NOT NULL DEFAULT 1;
          -- A student makes a code; a parent signs up (or links another child) with it.
          CREATE TABLE parent_codes (
            code TEXT PRIMARY KEY,
            student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
            used_at TEXT
          );
          CREATE TABLE parent_links (
            parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL,
            PRIMARY KEY (parent_id, student_id)
          );
          CREATE TABLE digests (
            id TEXT PRIMARY KEY,
            parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            week_of TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE (parent_id, student_id, week_of)
          );
          -- Every model call, for the school's AI budget.
          CREATE TABLE ai_usage (
            id TEXT PRIMARY KEY,
            school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
            feature TEXT NOT NULL,
            provider TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            cost_cents REAL NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX ai_usage_school ON ai_usage(school_id, created_at);
          ALTER TABLE schools ADD COLUMN ai_budget_cents INTEGER;
          ALTER TABLE schools ADD COLUMN ai_daily_cap INTEGER;
          ALTER TABLE schools ADD COLUMN ai_price_in REAL;
          ALTER TABLE schools ADD COLUMN ai_price_out REAL;
          ALTER TABLE schools ADD COLUMN budget_alerted TEXT;
          ALTER TABLE schools ADD COLUMN sso_google INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE schools ADD COLUMN sso_microsoft INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE schools ADD COLUMN sso_domain TEXT NOT NULL DEFAULT '';
          CREATE TABLE sso_states (
            state TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
        `);
        db.userVersion = 9;
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
  if (db.userVersion < 10) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE schools ADD COLUMN grade_scale TEXT NOT NULL DEFAULT 'percent';
        ALTER TABLE classes ADD COLUMN mark_categories TEXT NOT NULL DEFAULT '';
        CREATE TABLE terms (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          starts_on TEXT NOT NULL,
          ends_on TEXT NOT NULL
        );
        CREATE TABLE term_overrides (
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          term_id TEXT NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
          percent REAL NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL,
          PRIMARY KEY (class_id, student_id, term_id)
        );
        CREATE TABLE term_releases (
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          term_id TEXT NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
          released_at TEXT NOT NULL,
          PRIMARY KEY (class_id, term_id)
        );
        CREATE TABLE rubrics (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          criteria TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.userVersion = 10;
    });
  }
  if (db.userVersion < 11) {
    db.tx(() => {
      db.exec(`
        CREATE TABLE class_periods (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
          starts TEXT NOT NULL,
          ends TEXT NOT NULL,
          room TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE attendance (
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          date TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
          note TEXT NOT NULL DEFAULT '',
          marked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
          marked_at TEXT NOT NULL,
          PRIMARY KEY (class_id, student_id, date)
        );
        CREATE TABLE lessons (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          date TEXT NOT NULL,
          title TEXT NOT NULL,
          plan TEXT NOT NULL DEFAULT '',
          codes TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL,
          UNIQUE (class_id, date)
        );
        CREATE TABLE lesson_files (
          id TEXT PRIMARY KEY,
          lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          url TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE msg_threads (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          subject TEXT NOT NULL,
          created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          last_at TEXT NOT NULL
        );
        CREATE TABLE msg_members (
          thread_id TEXT NOT NULL REFERENCES msg_threads(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          last_read_at TEXT,
          PRIMARY KEY (thread_id, user_id)
        );
        CREATE TABLE messages (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL REFERENCES msg_threads(id) ON DELETE CASCADE,
          author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX messages_thread ON messages(thread_id, created_at);
        CREATE TABLE class_teachers (
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('co', 'sub')),
          until_date TEXT,
          added_at TEXT NOT NULL,
          PRIMARY KEY (class_id, user_id)
        );
      `);
      db.userVersion = 11;
    });
  }
  if (db.userVersion < 12) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE assignments ADD COLUMN lockdown INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE assignments ADD COLUMN draws TEXT NOT NULL DEFAULT '[]';
        CREATE TABLE personal_questions (
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          questions TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (assignment_id, student_id)
        );
        CREATE TABLE question_banks (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          questions TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE focus_events (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('left', 'exit_fullscreen', 'returned')),
          away_ms INTEGER NOT NULL DEFAULT 0,
          at TEXT NOT NULL
        );
        CREATE INDEX focus_events_by_work ON focus_events(assignment_id, student_id, at);
        CREATE TABLE accommodations (
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          class_id TEXT NOT NULL DEFAULT '',
          extra_time_pct INTEGER NOT NULL DEFAULT 0,
          extra_days INTEGER NOT NULL DEFAULT 0,
          fewer_choices INTEGER NOT NULL DEFAULT 0,
          tutor_extra INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          updated_by TEXT,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (student_id, class_id)
        );
      `);
      db.userVersion = 12;
    });
  }
  if (db.userVersion < 13) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE classes ADD COLUMN tutor_style TEXT NOT NULL DEFAULT 'encouraging';
        ALTER TABLE classes ADD COLUMN tutor_rules TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE assignments ADD COLUMN exit_ticket INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE draft_snapshots (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL,
          text TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE INDEX draft_snapshots_by_work ON draft_snapshots(assignment_id, student_id, question_id, at);
        CREATE TABLE essay_feedback (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL,
          words INTEGER NOT NULL,
          comments TEXT NOT NULL,
          at TEXT NOT NULL
        );
        CREATE TABLE quality_reports (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          week_of TEXT NOT NULL,
          reviewer TEXT NOT NULL,
          reviewed INTEGER NOT NULL,
          flagged INTEGER NOT NULL,
          items TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (school_id, week_of)
        );
        CREATE TABLE adaptive_runs (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          level INTEGER NOT NULL DEFAULT 1,
          streak INTEGER NOT NULL DEFAULT 0,
          best INTEGER NOT NULL DEFAULT 1,
          right_count INTEGER NOT NULL DEFAULT 0,
          total INTEGER NOT NULL DEFAULT 0,
          question TEXT,
          history TEXT NOT NULL DEFAULT '[]',
          started_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE (student_id, class_id, code)
        );
      `);
      db.userVersion = 13;
    });
  }
  if (db.userVersion < 14) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE assignments ADD COLUMN oral_check INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE assignments ADD COLUMN tools TEXT NOT NULL DEFAULT '["whiteboard","graph","equation"]';
        ALTER TABLE ai_messages ADD COLUMN attachment TEXT;
        CREATE TABLE oral_checks (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          turns TEXT NOT NULL DEFAULT '[]',
          plan TEXT NOT NULL DEFAULT '[]',
          step INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'open',
          rating TEXT,
          note TEXT,
          scores TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT,
          UNIQUE (assignment_id, student_id)
        );
      `);
      db.userVersion = 14;
    });
  }
  if (db.userVersion < 15) {
    db.tx(() => {
      db.exec(`
        ALTER TABLE schools ADD COLUMN counsellor_id TEXT;
        ALTER TABLE assignments ADD COLUMN peer_review INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE flashcards (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          front TEXT NOT NULL,
          back TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'teacher',
          created_at TEXT NOT NULL
        );
        CREATE TABLE flashcard_reviews (
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          card_id TEXT NOT NULL REFERENCES flashcards(id) ON DELETE CASCADE,
          step INTEGER NOT NULL DEFAULT 0,
          due TEXT NOT NULL,
          last_at TEXT NOT NULL,
          PRIMARY KEY (student_id, card_id)
        );
        CREATE TABLE activity_log (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          class_id TEXT,
          kind TEXT NOT NULL,
          ok INTEGER NOT NULL DEFAULT 1,
          at TEXT NOT NULL
        );
        CREATE INDEX activity_by_student ON activity_log(student_id, at);
        CREATE INDEX activity_by_class ON activity_log(class_id, at);
        CREATE TABLE goals (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          week_of TEXT NOT NULL,
          kind TEXT NOT NULL,
          text TEXT NOT NULL,
          target INTEGER NOT NULL DEFAULT 1,
          done INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE TABLE challenges (
          id TEXT PRIMARY KEY,
          class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          kind TEXT NOT NULL,
          target INTEGER NOT NULL,
          starts_at TEXT NOT NULL,
          ends_at TEXT NOT NULL,
          done_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE peer_reviews (
          id TEXT PRIMARY KEY,
          assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
          question_id TEXT NOT NULL,
          reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          levels TEXT NOT NULL DEFAULT '{}',
          comment TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'assigned',
          hidden INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          submitted_at TEXT,
          UNIQUE (assignment_id, question_id, reviewer_id, author_id)
        );
        CREATE TABLE portfolio_items (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          assignment_id TEXT,
          title TEXT NOT NULL,
          class_name TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL,
          reflection TEXT NOT NULL DEFAULT '',
          percent REAL,
          skills TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE TABLE mood_checkins (
          id TEXT PRIMARY KEY,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          day TEXT NOT NULL,
          mood INTEGER NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          care TEXT,
          seen_at TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (student_id, day)
        );
      `);
      db.userVersion = 15;
    });
  }
  if (db.userVersion < 16) {
    db.tx(() => {
      db.exec(`
        CREATE TABLE districts (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE district_admins (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          district_id TEXT NOT NULL REFERENCES districts(id) ON DELETE CASCADE,
          PRIMARY KEY (user_id, district_id)
        );
        ALTER TABLE schools ADD COLUMN district_id TEXT REFERENCES districts(id) ON DELETE SET NULL;
        ALTER TABLE schools ADD COLUMN ai_policy TEXT NOT NULL DEFAULT '';
        ALTER TABLE schools ADD COLUMN pay_provider TEXT NOT NULL DEFAULT 'demo';
        ALTER TABLE schools ADD COLUMN pay_key TEXT NOT NULL DEFAULT '';
        ALTER TABLE users ADD COLUMN language TEXT NOT NULL DEFAULT 'en';
        ALTER TABLE classes ADD COLUMN grade INTEGER;
        ALTER TABLE classes ADD COLUMN sis_code TEXT NOT NULL DEFAULT '';
        CREATE TABLE interview_slots (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          starts_at TEXT NOT NULL,
          minutes INTEGER NOT NULL,
          location TEXT NOT NULL DEFAULT '',
          parent_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          student_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          note TEXT NOT NULL DEFAULT '',
          booked_at TEXT,
          created_at TEXT NOT NULL,
          UNIQUE (teacher_id, starts_at)
        );
        CREATE TABLE forms (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          needs_consent INTEGER NOT NULL DEFAULT 1,
          fee_cents INTEGER NOT NULL DEFAULT 0,
          due_at TEXT,
          class_ids TEXT NOT NULL DEFAULT '[]',
          grades TEXT NOT NULL DEFAULT '[]',
          closed INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE TABLE form_responses (
          form_id TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          answer TEXT NOT NULL,
          signed_name TEXT NOT NULL,
          responded_at TEXT NOT NULL,
          PRIMARY KEY (form_id, student_id)
        );
        CREATE TABLE payments (
          id TEXT PRIMARY KEY,
          form_id TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
          student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          parent_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount_cents INTEGER NOT NULL,
          provider TEXT NOT NULL,
          provider_ref TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL,
          paid_at TEXT
        );
        CREATE TABLE announcements (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          body TEXT NOT NULL DEFAULT '',
          audience TEXT NOT NULL DEFAULT 'all',
          grades TEXT NOT NULL DEFAULT '[]',
          class_ids TEXT NOT NULL DEFAULT '[]',
          pinned INTEGER NOT NULL DEFAULT 0,
          expires_on TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE roster_sync (
          school_id TEXT PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
          kind TEXT NOT NULL DEFAULT 'paste',
          url TEXT NOT NULL DEFAULT '',
          csv TEXT NOT NULL DEFAULT '',
          auto INTEGER NOT NULL DEFAULT 0,
          last_run_at TEXT
        );
        CREATE TABLE sync_runs (
          id TEXT PRIMARY KEY,
          school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
          at TEXT NOT NULL,
          trigger TEXT NOT NULL,
          applied INTEGER NOT NULL,
          summary TEXT NOT NULL,
          changes TEXT NOT NULL
        );
      `);
      // Guess each class's grade from its name ("Biology 10" is grade 10).
      for (const k of db.all<{ id: string; name: string }>('SELECT id, name FROM classes')) {
        const m = /\b(9|10|11|12)\b/.exec(k.name);
        if (m) db.run('UPDATE classes SET grade = ? WHERE id = ?', [Number(m[1]), k.id]);
      }
      db.userVersion = 16;
    });
  }
  if (db.userVersion < 17) {
    db.tx(() => {
      // Onboarding progress. People who already use the app count as onboarded.
      db.exec("ALTER TABLE users ADD COLUMN onboarding TEXT NOT NULL DEFAULT ''");
      db.run('UPDATE users SET onboarding = ?', [JSON.stringify({ welcomed: true, dismissed: true })]);
      db.userVersion = 17;
    });
  }
  if (db.userVersion < 18) {
    db.tx(() => {
      db.exec(`
        -- Late work rules, one set per class: {"on", "graceDays", "perDay", "max"}. Percent points off the final mark.
        ALTER TABLE classes ADD COLUMN late_policy TEXT NOT NULL DEFAULT '';
        ALTER TABLE classes ADD COLUMN copied_from TEXT;
        -- raw_percent is the mark before the late penalty, so a teacher can waive it.
        ALTER TABLE grades ADD COLUMN raw_percent REAL;
        ALTER TABLE grades ADD COLUMN late_penalty REAL NOT NULL DEFAULT 0;
        ALTER TABLE grades ADD COLUMN late_days INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE grades ADD COLUMN late_waived INTEGER NOT NULL DEFAULT 0;
        -- Staff quiet hours: {"on", "from", "to", "weekends"}, in the teacher's own time zone.
        ALTER TABLE users ADD COLUMN quiet_hours TEXT NOT NULL DEFAULT '';
        CREATE TABLE message_holds (
          message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          until TEXT NOT NULL,
          PRIMARY KEY (message_id, user_id)
        );
        CREATE INDEX message_holds_until ON message_holds(until);
        CREATE TABLE comment_bank (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          shortcut TEXT NOT NULL DEFAULT '',
          uses INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX comment_bank_user ON comment_bank(user_id);
        CREATE TABLE assistant_messages (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('teacher', 'assistant')),
          content TEXT NOT NULL,
          actions TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE INDEX assistant_messages_user ON assistant_messages(user_id, created_at);
      `);
      db.userVersion = 18;
    });
  }
  migrateRound3(db);
}

function migrateV1(db: Db): void {
  db.tx(() => {
    db.exec(`
      CREATE TABLE schools (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        teacher_code TEXT NOT NULL UNIQUE,
        ai_provider TEXT NOT NULL DEFAULT 'demo',
        ai_model TEXT NOT NULL DEFAULT '',
        ai_base_url TEXT NOT NULL DEFAULT '',
        ai_key TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE classes (
        id TEXT PRIMARY KEY,
        school_id TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
        teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT '',
        join_code TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE enrollments (
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        grp TEXT NOT NULL DEFAULT '',
        joined_at TEXT NOT NULL,
        PRIMARY KEY (class_id, student_id)
      );
      CREATE TABLE posts (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        assignment_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE comments (
        id TEXT PRIMARY KEY,
        post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE assignments (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('homework', 'practice', 'test')),
        instructions TEXT NOT NULL DEFAULT '',
        materials TEXT NOT NULL DEFAULT '',
        questions TEXT NOT NULL DEFAULT '[]',
        ai_mode TEXT NOT NULL DEFAULT 'hints' CHECK (ai_mode IN ('off', 'hints', 'tutor', 'open')),
        ai_max_messages INTEGER NOT NULL DEFAULT 30,
        ai_blocked_topics TEXT NOT NULL DEFAULT '',
        ai_weight INTEGER NOT NULL DEFAULT 20,
        time_limit_min INTEGER,
        due_at TEXT,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'template')),
        target_group TEXT NOT NULL DEFAULT '',
        published_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE assignment_targets (
        assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT NOT NULL DEFAULT 'class',
        assigned_at TEXT NOT NULL,
        PRIMARY KEY (assignment_id, student_id)
      );
      CREATE TABLE assign_rules (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('weekly', 'score_below')),
        template_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        target_group TEXT NOT NULL DEFAULT '',
        weekday INTEGER,
        time TEXT,
        due_days INTEGER NOT NULL DEFAULT 7,
        source_assignment_id TEXT REFERENCES assignments(id) ON DELETE CASCADE,
        threshold INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        copy_id TEXT,
        last_run_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE ai_sessions (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        class_id TEXT REFERENCES classes(id) ON DELETE CASCADE,
        assignment_id TEXT REFERENCES assignments(id) ON DELETE CASCADE,
        policy TEXT NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL
      );
      CREATE TABLE ai_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('student', 'assistant', 'teacher', 'system')),
        content TEXT NOT NULL,
        flags TEXT NOT NULL DEFAULT '[]',
        draft TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX ai_messages_session ON ai_messages(session_id, created_at);
      CREATE TABLE submissions (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        answers TEXT NOT NULL DEFAULT '{}',
        reflection TEXT NOT NULL DEFAULT '',
        paste_count INTEGER NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        submitted_at TEXT,
        UNIQUE (assignment_id, student_id)
      );
      CREATE TABLE grades (
        submission_id TEXT PRIMARY KEY REFERENCES submissions(id) ON DELETE CASCADE,
        work_score REAL NOT NULL,
        work_max REAL NOT NULL,
        work_detail TEXT NOT NULL,
        ai_score REAL,
        ai_detail TEXT NOT NULL,
        final_percent REAL NOT NULL,
        needs_review INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'auto' CHECK (status IN ('auto', 'reviewed')),
        teacher_comment TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
    `);
    db.userVersion = 1;
  });
}
