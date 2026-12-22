// Staff training that comes with TeachAID. Schools add their own next to it.
export interface TrainingModule {
  id: string;
  title: string;
  minutes: number;
  body: string;
  checks: { q: string; choices: string[]; answer: number; why: string }[];
}
export const TRAINING: TrainingModule[] = [
  {
    id: 'ai-basics',
    title: 'What AI can and can’t do in a classroom',
    minutes: 10,
    body: `A language model writes text that is likely to follow what it was given. That makes it good at some classroom jobs and unreliable at others.

**Good fits**

- Explaining one idea several ways
- Asking a student questions and responding to their reasoning
- Drafting practice questions for you to check

**Poor fits**

- Facts nobody will check
- Final marks
- Decisions about a student’s wellbeing

**In TeachAID** every AI suggestion on a mark waits for you, and the tutor won’t answer questions on work that is still open.`,
    checks: [
      { q: 'Which job should stay with the teacher?', choices: ['Drafting practice questions', 'Deciding the final mark', 'Rewording an explanation'], answer: 1, why: 'AI can suggest. The professional judgement is yours.' },
      { q: 'A tutor explains something confidently and wrongly. Why can that happen?', choices: ['It writes likely text, and likely isn’t always true', 'It ran out of memory', 'The student asked rudely'], answer: 0, why: 'Confidence is style, not evidence.' },
    ],
  },
  {
    id: 'ai-assignments',
    title: 'Design work that AI can’t do for them',
    minutes: 15,
    body: `Detectors make mistakes and accuse honest students. Better task design works more reliably.

**Four changes that help**

1. **Ask for the thinking.** Turn on *Show your thinking* so students write their steps.
2. **Make it local.** Use your own lab data, a walk near the school, or a class discussion.
3. **Check in early.** Collect a plan or a first draft.
4. **Talk about it.** A two-minute oral check tells you more than any detector.

**Pick the AI rule on purpose.** For each assignment choose off, hints only, or tutor, and tell students why.`,
    checks: [
      { q: 'Which task is hardest to hand to a chatbot?', choices: ['Summarize photosynthesis', 'Explain what your group’s lab data shows, and one thing that went wrong', 'Define osmosis'], answer: 1, why: 'It depends on something only your students did.' },
      { q: 'A detector says an essay is 80% AI. What is the best next step?', choices: ['Give a zero', 'Talk with the student about how they wrote it', 'Email the parents'], answer: 1, why: 'Detectors are often wrong. A conversation gives you real evidence.' },
    ],
  },
  {
    id: 'read-chats',
    title: 'Read tutor chats for learning, not just for cheating',
    minutes: 10,
    body: `Tutor chats show how a student thinks. Two minutes in the **Live monitor** can shape tomorrow’s lesson.

**Look for**

- The same question from several students: reteach it.
- “I don’t get it” with nothing else: the student may not know what to ask.
- Flags for asking for answers: usually a sign of being stuck or out of time.

**Tell students you can read their chats.** It is fair, and it keeps the tutor a place for learning.`,
    checks: [
      { q: 'Five students ask the tutor the same thing. What does that suggest?', choices: ['They are copying', 'The idea needs another look in class', 'The tutor is broken'], answer: 1, why: 'A shared question is a gift: it tells you what to teach next.' },
    ],
  },
  {
    id: 'privacy',
    title: 'Student privacy and AI',
    minutes: 10,
    body: `**Never put into any outside AI tool:** names, student numbers, marks, health or family details, or photos of students.

**Use the school’s tools.** TeachAID sends the AI only what it needs, with names replaced by numbers in the class assistant.

**If something goes wrong,** tell the office the same day. Reporting early matters more than being perfect.

**Know your school’s policy.** It is on the AI rules page.`,
    checks: [
      { q: 'You want help wording a hard email about a student. What is safe?', choices: ['Paste the whole file into a free chatbot', 'Describe the situation with no name or identifying details', 'Paste it, but delete the last name'], answer: 1, why: 'A first name plus details can still identify a student.' },
    ],
  },
  {
    id: 'teachaid-start',
    title: 'TeachAID in 15 minutes',
    minutes: 15,
    body: `Try each of these in your own class:

1. **Post an assignment** and pick its AI rule.
2. **Open the gradebook** and extend one due date.
3. **Set your quiet hours** under Messages.
4. **Ask the class assistant** who is missing work.
5. **Take attendance** once from the class page.

Short how-tos for each are under **How-to guides**.`,
    checks: [{ q: 'Where do you choose whether students can use the tutor on a task?', choices: ['On the assignment', 'In the gradebook', 'Only the office can'], answer: 0, why: 'Each assignment has its own AI rule, starting from the school’s default.' }],
  },
  {
    id: 'support',
    title: 'When a chat raises a safety concern',
    minutes: 10,
    body: `If a student writes something that suggests they may be at risk, TeachAID alerts you and the tutor points the student to help.

**What to do**

1. Read the message yourself, right away.
2. Follow your school’s procedure. Tell the counsellor or an administrator **the same day**, and in immediate danger call 911.
3. Speak with the student privately. Listen more than you ask.
4. Don’t promise to keep it secret.

An alert can be wrong. A short check-in costs little either way.`,
    checks: [{ q: 'A student asks you to keep a safety concern secret. What do you say?', choices: ['“I promise.”', '“I can’t promise that, but I will stay with you while we get help.”', '“Tell someone else.”'], answer: 1, why: 'You have to pass it on, and the student deserves to know that from the start.' }],
  },
];
