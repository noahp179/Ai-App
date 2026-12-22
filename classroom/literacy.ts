// The AI literacy mini-course: five short lessons, each with a few checks. Used by the server (to mark) and the web app.
export interface LiteracyLesson {
  id: string;
  title: string;
  minutes: number;
  body: string;
  checks: { q: string; choices: string[]; answer: number; why: string }[];
}
export const LITERACY: LiteracyLesson[] = [
  {
    id: 'how',
    title: 'What an AI chatbot is doing',
    minutes: 4,
    body: `An AI chatbot predicts which words are likely to come next, based on huge amounts of text it was trained on. It does not look up facts unless it has been given a source, and it has no way to feel unsure.

**What that means for you**

- It can explain an idea in many ways, and it never gets tired of questions.
- It can say something wrong in the same confident voice it uses for something right.
- Asking twice can give two different answers.`,
    checks: [
      { q: 'Why can a chatbot sound sure and still be wrong?', choices: ['It is trying to trick you', 'It predicts likely words, and likely is not the same as true', 'It only knows about science'], answer: 1, why: 'It is built to produce likely text. Being confident is just a style of writing.' },
      { q: 'You ask the same question twice and get two answers. What should you do?', choices: ['Use the longer one', 'Use the first one', 'Check a source you trust'], answer: 2, why: 'Two answers tell you that at least one needs checking.' },
    ],
  },
  {
    id: 'check',
    title: 'Check the facts',
    minutes: 5,
    body: `Before you use a fact from AI, check it in a place that did not come from the same AI.

**A quick routine**

1. **Pick the claims that matter.** Names, dates, numbers and quotes first.
2. **Find each one somewhere else.** Your class materials, a textbook, a library database, or an official site.
3. **Look at who wrote it and when.**
4. **If you can’t find it, don’t use it.**

Asking the chatbot “Are you sure?” is not checking. It often just agrees with you.`,
    checks: [
      { q: 'AI says a law was passed in 1987. What is the best check?', choices: ['Ask the AI if it is sure', 'Look for the law on a government site', 'See if the answer sounds right'], answer: 1, why: 'An official source is independent of the AI.' },
      { q: 'Which part of an AI answer should you check first?', choices: ['The friendly opening line', 'The specific date and number', 'The summary sentence'], answer: 1, why: 'Specific details are where made-up facts hide, and where mistakes cost you the most.' },
    ],
  },
  {
    id: 'spot',
    title: 'Spot a made-up answer',
    minutes: 5,
    body: `AI sometimes invents books, quotes, studies and web links. People call these hallucinations. They look real.

**Warning signs**

- A quote with no page, speech or date.
- A study with a perfect title that you can’t find anywhere.
- A link that leads nowhere.
- Very exact numbers with no source.
- An answer that changes when you ask in a different way.`,
    checks: [
      { q: 'Which of these most needs checking before you use it?', choices: ['“Water boils at 100 °C at sea level.”', '“A 2019 study by Dr. L. Harrow found that 73.4% of teens study better at night.”', '“Plants need light to make food.”'], answer: 1, why: 'It names an exact figure and an author with nothing to follow up. That is a common shape for an invented source.' },
      { q: 'You search for a book the AI recommended and no library has it. What is most likely?', choices: ['It is very rare', 'The AI made it up', 'The library is wrong'], answer: 1, why: 'Real books leave traces. If there are none, leave it out.' },
    ],
  },
  {
    id: 'cite',
    title: 'Say when AI helped',
    minutes: 4,
    body: `Saying how you used AI is honest, and it protects you if someone asks.

**Follow your teacher’s rules first.** They can be different for each assignment. In TeachAID, the rule is shown at the top of the work.

**A simple note is enough:** which tool, what for, and what you did with it.

> I used the TeachAID tutor to practise balancing equations with different numbers. The answers here are my own.

Never list an AI as the source of a fact. Find the real source and cite that.`,
    checks: [
      { q: 'Which note is the most useful to a teacher?', choices: ['“AI was used.”', '“I used an AI tutor to quiz me on cell parts, then wrote this myself.”', '“Some help from the internet.”'], answer: 1, why: 'It says which tool, what for, and what is yours.' },
      { q: 'AI gives you a fact for your report. What do you cite?', choices: ['The AI', 'Nothing', 'The real source, once you have found it'], answer: 2, why: 'An AI is not a source. It can only point you toward one.' },
    ],
  },
  {
    id: 'learn',
    title: 'Use AI to learn, not to skip learning',
    minutes: 4,
    body: `If AI does the thinking, you don’t get the practice. That shows on the next test.

**Good asks**

- “Explain this another way.”
- “Quiz me on this, one question at a time.”
- “Give me an example with different numbers.”
- “Ask me questions until I can explain it.”

**Keep private things private.** Don’t type in passwords, addresses, health details, or anything about someone else that they would not want shared.`,
    checks: [
      { q: 'Which request will help you most on the next test?', choices: ['“Write my answer to question 3.”', '“Quiz me on this topic and ask me to explain.”', '“Make my paragraph longer.”'], answer: 1, why: 'Pulling an idea out of your own memory is what makes it stick.' },
      { q: 'Which of these is fine to type into an AI tutor?', choices: ['A friend’s medical news', 'Your home address', 'A question about how photosynthesis works'], answer: 2, why: 'Keep personal details, yours and other people’s, out of AI tools.' },
    ],
  },
];
