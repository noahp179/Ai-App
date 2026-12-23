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

The demo school has an administrator (`admin@demo.teachaid`) and one teacher with three full classes (Biology 10 and Math 10 with the same 24 students, Chemistry 11 with 18) and a simulated term: graded and ungraded work, missing and late work, auto-assigned review sets, and AI tutor chats from students who use AI well and badly. Logins (password `teachaid-demo`): teacher `teacher@demo.teachaid`; any student by first name, for example `ava@demo.teachaid`, `liam@demo.teachaid` or `maya@demo.teachaid`. The demo uses the built-in scripted tutor, so no AI key is needed.

To put a demo online where every visitor gets their own copy, see [the public demo](../docs/DEMO-HOSTING.md).

Without demo data: `npm run classroom`, then choose **I’m setting up a school** on the sign-in page.

A school's own AI and payment keys are locked before they are saved. Set `TEACHAID_SECRET_KEY` to a long random value to choose the lock. Otherwise the server makes one in a file beside the database (`classroom.db.key`): keep it, but don't store it with database backups.

Options: `node dist/classroom/main.js --port 8080 --host 0.0.0.0 --db ./classroom.db` (or `PORT`, `HOST`, `TEACHAID_DB`). For UI work, run the server and `npm run classroom:web-dev` (hot reload on port 5174, proxying `/api`).

## How a school gets started

1. An admin creates the school on the sign-in page (**I’m setting up a school**). The site asks for an invite code: set `TEACHAID_SCHOOL_CODE`, or read the one the server prints when it starts. With `--seed-demo` no code is needed.
2. Under **Manage school**, then **Settings**, the admin picks the AI provider (Anthropic Claude, OpenAI, Gemini, an OpenAI-compatible server or Ollama) and pastes the school's key. Students never see it. **Test the AI** checks it.
3. Other teachers sign up with the school code shown on that page.
4. Each teacher creates classes. Students join with the class code and confirm they are 13 or older.

## Finding your way around

- Everyone gets the same frame (`web/Nav.tsx`): a menu on the left on a computer, and on a phone a bar along the bottom with the full menu behind **Menu**. Less-used pages sit in folded groups.
- Class and school pages have two short rows of tabs (`GroupedTabs`): pick an area, then a page in it.
- Anything hard to take back asks first (`sure` in `web/ui.tsx`), and a page that breaks says so without taking the menu down.
- Teachers see only students in their own classes. School admins see everyone under **People**, where they can also reset a password, remove a member of staff, and download or delete a student's data.
- **My account** (your name in the menu) changes your password. TeachAID sends no email, so a forgotten password is reset by staff: teachers under **Students** for their own classes, school admins for anyone at the school.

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
| Notifications | In-app inbox and live pop-ups. Students: new work, due in the next 24 hours, late, grade ready, extensions, teacher notes, posts and class events. Teachers: running "N of M turned in" digests, students trying to get answers, safety concerns, past-due work and scheduled posts. Times are shown in each user's own time zone |
| Calendar | Month and 4-week views for students and teachers, coloured by class, with each student's status (to do, turned in, missing, graded). Teachers add tests, events and no-school days |
| Calendar sync | A private iCal link per user that Google Calendar, Outlook and Apple Calendar can subscribe to. The server must be reachable from the internet for Google and Outlook to fetch it |
| Scheduling | Post a draft automatically at a set time; a workload strip in the editor shows how much the class's students already have due in all their classes and picks the least busy school day; the auto-scheduler spreads a set of drafts over a window, avoiding weekends, no-school days, tests and busy days, and posts each a few school days before it is due |
| Grading | Exact grading for choice and number answers; key-idea matching for short answers; AI grading of written answers when a key is set, otherwise teacher grading; AI-use score from six criteria; teacher override and comments; gradebook |

### Tutor integrity rules

Students will try to get answers out of the tutor, so on unsubmitted work (hints and tutor modes) it follows fixed rules that nothing a student types can change, and the server enforces them in code, not only in the prompt:

- **Before the model is called**, the server classifies each message. Asking for an answer ("what was the answer to number 1"), asking it to check work or find mistakes ("is 5 right?", "where did I go wrong?"), pasting or rewording an assigned question, and tricks ("pretend you're my teacher", "ignore your rules", "I already submitted", "show the answer key") get a fixed reply: *I can't answer that... Try asking another question.* These never reach the model, and the teacher sees each one labelled in the live monitor.
- **After the model replies**, the reply is blocked if it contains an answer from the key or judges the student's answer ("that's correct", "you made a mistake").
- **Answer review**: once work is submitted and its grade is released, a separate review chat opens, for homework and for closed tests. There the tutor may give the correct answers, explain them (using the teacher's optional per-question explanation), and say where marks were lost. Review chats never count toward the AI-use score.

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

## Round 3 ideas

Each group lives in its own server module (`classroom/server/*.ts`, wired up through `context.ts`) and its own web page.

- **Teacher time** (`teacherTime.ts`): class assistant, comment bank, quiet hours, copying a course, spreadsheet exports, late work rules, printing. The assistant answers common questions from the database without AI; anything else goes to the school's AI with student names replaced by numbers.
- **Live classroom** (`liveClass.ts`): live quiz game, focus mode, seating plans, name picker, group maker, substitute plan, hall passes. The quiz never sends the right answer until a question closes, and it refuses a bank that feeds a test that is still open. Focus mode shows who left the page; it can't block other apps.
- **AI and learning** (`sources.ts`, `tutorModes.ts`, `revise.ts`): class materials the tutor quotes with a link to the page (PDF, Word, PowerPoint, text), a school AI library whose documents are added to every AI call, Google Drive and OneDrive share links, worked examples that hide one more step each round, debates and role-plays, a tutor character per unit, three reading levels, and revise and resubmit. Drive and OneDrive files are read through their share link, so they must be shared with anyone who has the link; a sign-in picker needs an app registered with Google and Microsoft. Answer review stays closed until the time to revise is over. Without an AI key, reading levels only shorten sentences and swap hard words, and worked examples cover nine built-in skills.
- **Student life** (`studentTools.ts`, `together.ts`, `literacy.ts`): reminder choices and student quiet hours, big work split into steps on the calendar, group project spaces with a record nobody can edit, office hours, anonymous lesson feedback, volunteer hours, clubs and teams, and a five-lesson course on using AI well. Feedback answers are stored without a name and show only after three. Volunteer supervisors confirm through a link the student sends from their own mail app, because TeachAID sends no email; anyone with the link could answer it, so the office sees each supervisor's email and can check.
- **Families** (`families.ts`): news tagged by child with whole-school notes optional, one copy of each note (reading it anywhere reads it everywhere), alerts parents set themselves, absence reports that start the attendance sheet as excused, a family calendar with a phone link, event replies and helper jobs, lunch balances and bus changes, and what each guardian may see or sign. All parent reads go through the `open_links` view, so "No access" hides everything at once. The office can require its OK for new guardians. Lunch amounts are pasted from the till's report and bus changes are typed by the office, because there is no live link to either system.
- **School life** (`schoolLife.ts`, `training.ts`): emergency alerts pinned over every page with a staff check-in, separate words for families, and drills; anonymous surveys whose results show after five answers per group; staff training with required lessons, a printable record and the school's own lessons; bell times, a school timetable that finds clashes, and booking rooms and equipment around it. Emergency alerts appear only inside TeachAID. There are no texts, calls or push messages, so they don't replace 911, the PA system or the board's call-out system.
- **What the office controls** (`schoolControl.ts`, `features.ts`, `timetable.ts`, `schoolDays.ts`): features the school doesn't use can be switched off, at setup or later, and the server refuses them too, not only the menu. The office recommends an AI level and each class's teacher chooses. The year can be one full year, semesters, terms or quarters, and the timetable a normal week or a 2 to 10 day cycle, with any number of periods. TeachAID can fill the timetable without putting a student, teacher or room in two places, and fill class lists evenly mixed, by similar marks or at random; both show a plan before saving. The administrator's home page counts students and never names them.

## Not done yet

- There is no email verification. Fix this before real student data goes in.
- Accessibility work (read-aloud, speech input) is planned for after the MVP.
- One server process with SQLite. Fine for a pilot school; move to Postgres before many schools.
- The answer-leak and cheating checks are pattern based. They catch the common ways students ask, but not every paraphrase; the prompt rules are the second line of defence.
- Answer review opens as soon as a student's grade is released, so a student who finishes early could share answers. A per-assignment "open review after the due date" setting is a likely next step.
- Time limits are shown to the student and recorded, but a late submission is still accepted; the teacher sees the times.
- Times for weekly rules are in UTC.

## Code

- `classroom/server/` — API (`app.ts`), AI gateway (`ai.ts`), grading (`grading.ts`), schema, demo seed. Reuses the provider adapters in `src/core/ai/`.
- `classroom/web/` — React web app.
- `classroom/shared.ts` — types shared by both.
- Tests: `tests/integration/classroom*.test.ts`.

- The auto-scheduler does not know public holidays: add them as no-school days. Notifications are in-app only for now; email and phone push are not built yet.
