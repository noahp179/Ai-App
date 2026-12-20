# TeachAID classroom (MVP)

A web classroom for schools, for students aged 13 and over. Teachers post to a class stream, set homework, practice and tests, and auto-assign work. Students get an AI tutor that follows the rules the teacher sets for each assignment. Teachers read every assignment chat live, and each submission is auto-graded on the work and on how well the student used AI.

"TeachAID" is a working name.

| Teacher dashboard | Gradebook |
| --- | --- |
| ![Teacher dashboard](../docs/images/classroom/teacher-dashboard.png) | ![Gradebook](../docs/images/classroom/gradebook.png) |
| **Student working with the hints-only tutor** | **Teacher's live monitor** |
| ![Student assignment](../docs/images/classroom/student-assignment.png) | ![Live monitor](../docs/images/classroom/teacher-live.png) |

## Run it

Node.js 22.13 or newer.

```bash
npm ci
npm run classroom:demo     # builds, seeds a demo school, serves http://127.0.0.1:8080
```

The demo school has one teacher with two full classes (Biology 10 with 24 students, Chemistry 11 with 18) and a simulated term: graded and ungraded work, missing and late work, auto-assigned review sets, and AI tutor chats from students who use AI well and badly. Logins (password `teachaid-demo`): teacher `teacher@demo.teachaid`; any student by first name, for example `ava@demo.teachaid`, `liam@demo.teachaid` or `maya@demo.teachaid`. The demo uses the built-in scripted tutor, so no AI key is needed.

Without demo data: `npm run classroom`, then choose **New school** on the sign-in page.

Options: `node dist/classroom/main.js --port 8080 --host 0.0.0.0 --db ./classroom.db` (or `PORT`, `HOST`, `TEACHAID_DB`). For UI work, run the server and `npm run classroom:web-dev` (hot reload on port 5174, proxying `/api`).

## How a school gets started

1. An admin creates the school on the sign-in page (**New school**). They are also a teacher.
2. Under **Settings and AI**, the admin picks the AI provider (Anthropic Claude, OpenAI, Gemini, an OpenAI-compatible server or Ollama) and pastes the school's key. Students never see it. **Test the AI** checks it.
3. Other teachers sign up with the school code shown on that page.
4. Each teacher creates classes. Students join with the class code and confirm they are 13 or older.

## What is in the MVP

| Area | What works |
| --- | --- |
| Class stream | Posts with Markdown, pinning, comments, automatic post when work is assigned |
| Assignments | Homework, practice, tests; multiple choice, number, short and written questions; due dates, time limits, groups |
| Auto-assign | Post a template every week at a set time; give extra practice to students who score under a threshold |
| AI tutor | Per-assignment mode (Off, Hints only, Tutor, Open), only the class materials as its source, blocked topics, message caps, a self-study tutor outside assignments |
| Guardrails | Every message goes through the server gateway; replies that contain an answer from the key are blocked; answer-seeking, off-topic, blocked-topic and safety messages are flagged |
| Live monitor | Every assignment chat in the class, flagged ones first, updated live; pause AI for a student; send a note into their chat; safety alerts |
| Teacher dashboard | Each class's average and AI-use score, work waiting to be graded, flagged AI chats, students who may need help, recent submissions |
| Gradebook | Every student and assignment, class and assignment averages, missing and late work, search, group filter, switch to AI-use scores; any cell opens that student's work |
| Student profiles | Every grade, status and AI chat for one student, with previous and next student |
| Editing any submission | Change a student's answers and re-grade, enter work handed in on paper, change any score or the AI-use score, comment, extend the due date for one student, excuse them, reopen for resubmission, or clear the attempt; every change is recorded in a history the teacher sees |
| Grading | Exact grading for choice and number answers; key-idea matching for short answers; AI grading of written answers when a key is set, otherwise teacher grading; AI-use score from six criteria; teacher override and comments; gradebook |

### The AI-use score

Computed from the chat log and the student's work, out of 100, and shown to the student with a reason for each part:

| Criterion | Weight | Measured by |
| --- | --- | --- |
| Tried first | 20 | Draft answers or time spent before the first question to the AI |
| Asked to understand | 25 | Share of questions asking how or why, not for the answer |
| Used the hints | 15 | Whether the work changed after AI replies |
| Own words | 25 | Similarity between written answers and AI replies; pastes into answers |
| Stayed in bounds | 10 | Off-topic, blocked-topic, leak and limit flags |
| Reflected | 5 | A short reflection on how the AI helped |

Each assignment sets how much the AI-use score counts toward the final grade (20% by default). If a student used no AI, only the work counts.

## Not done yet

- Security hardening was deferred on purpose for the MVP: there is no rate limiting, password reset, email verification or SSO; school AI keys are stored unencrypted in the database. Fix these before real student data goes in.
- Accessibility work (read-aloud, speech input) is planned for after the MVP.
- One server process with SQLite. Fine for a pilot school; move to Postgres before many schools.
- The answer-leak check matches the answer key text. It does not catch every paraphrase.
- Time limits are shown to the student and recorded, but a late submission is still accepted; the teacher sees the times.
- Times for weekly rules are in UTC.

## Code

- `classroom/server/` — API (`app.ts`), AI gateway (`ai.ts`), grading (`grading.ts`), schema, demo seed. Reuses the provider adapters in `src/core/ai/`.
- `classroom/web/` — React web app.
- `classroom/shared.ts` — types shared by both.
- Tests: `tests/integration/classroom.test.ts`.
