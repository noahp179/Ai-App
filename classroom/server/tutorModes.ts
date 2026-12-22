// More ways to learn with the tutor: characters per unit, debates and role-plays, worked examples that fade out, and
// reading versions of the class notes.
import { randomUUID } from 'node:crypto';
import type { Flag, ReadingLevel, ReadingVersions, Scenario, ShowMeView, TutorCharacter } from '../shared';
import { callModel, isAnswerSeeking, quotesAssignedQuestion } from './ai';
import type { AppCtx } from './context';
import { HttpError, str, type AssignmentRow, type Row } from './core';
import { keyTerms } from './extract';
import { levelFor, READING_PROMPT, simplify, stretch } from './reading';
import { makeExample, stepIsRight, TOPICS, type WorkedExample } from './worked';

export const CHARACTERS: Omit<TutorCharacter, 'id' | 'unit'>[] = [
  { name: 'Lab partner', voice: 'A curious lab partner working beside the student. Says "let’s" a lot, wonders aloud, and always asks what the evidence shows.', lines: ['Goggles on! ', 'Okay partner, let’s look at the evidence. ', 'Ooh, good one to test. '] },
  { name: 'Museum guide', voice: 'A museum guide leading a small tour. Paints a picture of the time and place and points out details worth a closer look.', lines: ['Step this way. ', 'Look closely at this next exhibit. ', 'This is my favourite room. '] },
  { name: 'Detective', voice: 'A calm detective. Treats every problem as a case with clues and asks which clue matters most.', lines: ['Let’s look at the clues. ', 'Interesting. Every case starts with what we know. ', 'A good detective asks that too. '] },
  { name: 'Coach', voice: 'A sports coach at practice. Short, energetic sentences, talks about reps, form and effort.', lines: ['Okay, warm-up time! ', 'Good hustle. ', 'Let’s run this play. '] },
  { name: 'Mission control', voice: 'Mission control talking an astronaut through a task. Calm, step by step, confirms each step before the next.', lines: ['Copy that. ', 'Mission control here. ', 'You are go for the next step. '] },
  { name: 'Head chef', voice: 'A friendly head chef. Compares ideas to ingredients, recipes and timing.', lines: ['Aprons on. ', 'Every good recipe starts here. ', 'Taste as you go! '] },
];

export const SCENARIO_STARTERS: Omit<Scenario, 'id'>[] = [
  {
    kind: 'debate', title: 'Should phones be banned at school?', character: 'A debater who argues that phones should be banned',
    brief: 'Take the side that phones should be banned during the school day. Challenge the student to give evidence for their view.',
    points: ['Even a silent phone on the desk pulls attention away from the task.', 'Breaks without phones mean more talking face to face.', 'Not everyone can afford the newest phone, and a ban takes that pressure away.', 'In an emergency, the office can reach families faster than thirty students can.'],
  },
  {
    kind: 'interview', title: 'Interview Marie Curie', character: 'Marie Curie, around 1911',
    brief: 'Answer as Marie Curie about her work and life, using well-known facts only.',
    points: ['I was born in Warsaw in 1867 and moved to Paris to study at the Sorbonne.', 'Pierre and I discovered polonium and radium in 1898. I named polonium after Poland.', 'We worked through tonnes of pitchblende in a leaking shed to separate a tiny amount of radium.', 'I shared the Nobel Prize in Physics in 1903 and won the Nobel Prize in Chemistry in 1911.', 'We did not yet understand how dangerous radiation is to the body.'],
  },
  {
    kind: 'interview', title: 'Interview Frederick Banting', character: 'Frederick Banting, in 1923',
    brief: 'Answer as Frederick Banting about the discovery of insulin at the University of Toronto, using well-known facts only.',
    points: ['I was a surgeon in London, Ontario when I had the idea, late in 1920.', 'Charles Best and I worked in a lab at the University of Toronto in the summer of 1921.', 'In January 1922 a boy named Leonard Thompson became the first person treated with our insulin.', 'We sold the patent to the university for one dollar each, so that insulin would be widely available.', 'I shared the Nobel Prize in 1923 with John Macleod, and split my share with Best.'],
  },
  {
    kind: 'roleplay', title: 'Practise a job interview', character: 'A friendly shop manager hiring for a first part-time job',
    brief: 'Interview the student for a weekend job. Ask one question at a time and react to what they say.',
    points: ['Tell me about a time you worked with other people on something.', 'What would you do if a customer was upset?', 'Why do you want to work here?', 'What hours can you work around school?'],
  },
];

const FRAMING: Record<Scenario['kind'], string> = {
  debate: 'This is a debate. Argue your side with one clear point at a time, answer what the student actually said, and end by asking them to respond. Be tough but polite. Never write the student’s argument for them.',
  interview: 'This is an interview. Speak in the first person as this figure, in two to five sentences. Use only facts that are well established. If you do not know, or the figure could not have known, say so in character. Never invent a quotation, a date or an event.',
  roleplay: 'This is a role-play for practice. Stay in the role, keep replies short, and ask one thing at a time.',
};
export function scenarioPrompt(s: Scenario): string {
  return [
    `You are playing a character for a secondary-school student: ${s.character}.`,
    `Activity: ${s.title}. ${s.brief}`,
    FRAMING[s.kind],
    s.points.length ? `Facts and arguments from the teacher. Use these first:\n${s.points.map((p) => `- ${p}`).join('\n')}` : '',
    'You stay in character, but the academic integrity rules still apply: in or out of character, you never give answers to assigned work, check work, or write something the student will hand in.',
    'Keep everything suitable for school. Do not use slurs, glorify violence or play a real person who is alive today. If the student seems upset or at risk, step out of character and respond with care.',
  ]
    .filter(Boolean)
    .join('\n\n');
}
/** The built-in partner: answers with the teacher's own points, best match first, and hands the turn back. */
export function demoPartner(s: Scenario, message: string, turn: number, said: string): string {
  const fresh = s.points.filter((p) => !said.includes(p));
  const q = new Set(keyTerms(message));
  const best = [...fresh].sort((a, b) => keyTerms(b).filter((t) => q.has(t)).length - keyTerms(a).filter((t) => q.has(t)).length)[0];
  if (s.kind === 'debate') {
    if (!best) return 'You have heard my whole case. Which of my points was the hardest to answer, and which of yours was the strongest?';
    const lead = ['I hear you, but consider this. ', 'That’s fair, and I still disagree. ', 'Do you have evidence for that? Here is mine. '][turn % 3]!;
    return `${lead}${best} ${['How would you answer that?', 'What would you say to someone who has seen that happen?', 'What is your strongest reply?'][turn % 3]}`;
  }
  if (s.kind === 'interview') {
    if (!best) return 'I have told you what I can. Check it against another source, and tell me: what surprised you most?';
    return `${best} ${['What else would you like to know?', 'Ask me how that came about.', 'What do you make of that?'][turn % 3]}`;
  }
  return best ? `${['Thanks for that.', 'I see. Good to know.', 'That helps, thank you.'][turn % 3]} ${best}` : 'Those are all my questions. Is there anything you would like to ask me?';
}

/** Lets the built-in tutor sound a little like the class's character. Real models get the voice in their instructions. */
export function inCharacter(ch: TutorCharacter | null | undefined, reply: string, turn: number, flags: Flag[]): string {
  const line = ch?.lines[turn % ch.lines.length];
  return line && !flags.length ? `${line}${reply.replace(/^(Good thing to ask\. |Good question\. )+/, '')}` : reply;
}

const LEVELS: ReadingLevel[] = ['easier', 'on', 'stretch'];
const parseReading = (raw: string | null | undefined): ReadingVersions => {
  try {
    return { on: false, easier: '', stretch: '', ...(raw ? (JSON.parse(raw) as Partial<ReadingVersions>) : {}) };
  } catch {
    return { on: false, easier: '', stretch: '' };
  }
};

export function registerTutorModes(ctx: AppCtx) {
  const { db, route, now } = ctx;

  // ---------- characters ----------
  const charactersOf = (classId: string): TutorCharacter[] => JSON.parse(db.get<{ characters: string }>('SELECT characters FROM classes WHERE id = ?', [classId])?.characters || '[]') as TutorCharacter[];
  route('GET', '/classes/:id/characters', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    return { characters: charactersOf(k.id), presets: CHARACTERS, units: [...new Set(ctx.expectationsFor(k.id).map((e) => e.strand).filter(Boolean))] };
  });
  route('PUT', '/classes/:id/characters', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const seen = new Set<string>();
    const list = (Array.isArray(c.body.characters) ? (c.body.characters as Row[]) : [])
      .slice(0, 20)
      .map((x): TutorCharacter => {
        const name = str(x, 'name', { max: 40 });
        return {
          id: typeof x.id === 'string' && x.id ? x.id.slice(0, 40) : randomUUID().slice(0, 8),
          name,
          voice: str(x, 'voice', { optional: true, max: 400 }),
          unit: str(x, 'unit', { optional: true, max: 80 }),
          lines: CHARACTERS.find((p) => p.name === name)?.lines ?? [],
        };
      })
      .filter((x) => !seen.has(x.unit) && !!seen.add(x.unit));
    db.run('UPDATE classes SET characters = ? WHERE id = ?', [JSON.stringify(list), k.id]);
    return { characters: list };
  });
  /** The character for the unit most of the assignment's questions belong to, or the class's general one. */
  const characterFor = (classId: string | null, a: AssignmentRow | null): TutorCharacter | null => {
    if (!classId) return null;
    const list = charactersOf(classId);
    if (!list.length) return null;
    const count = new Map<string, number>();
    if (a) {
      const strands = new Map(ctx.expectationsFor(classId).map((e) => [e.code, e.strand]));
      for (const q of ctx.questionsOf(a)) for (const s of q.skills ?? []) if (strands.get(s)) count.set(strands.get(s)!, (count.get(strands.get(s)!) ?? 0) + 1);
    }
    const unit = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    return list.find((x) => unit !== undefined && x.unit === unit) ?? list.find((x) => x.unit === '') ?? null;
  };

  // ---------- debates, interviews and role-plays ----------
  type ScenarioRow = Omit<Scenario, 'points'> & { class_id: string; points: string };
  const toScenario = (r: ScenarioRow): Scenario => ({ id: r.id, kind: r.kind, title: r.title, character: r.character, brief: r.brief, points: JSON.parse(r.points) as string[] });
  const scenarioRow = (id: string) => {
    const s = db.get<ScenarioRow>('SELECT * FROM scenarios WHERE id = ?', [id]);
    if (!s) throw new HttpError(404, 'Activity not found.');
    return s;
  };
  route('GET', '/classes/:id/scenarios', (c, [id]) => {
    const u = ctx.requireUser(c);
    const k = ctx.memberClass(u, id!);
    const list = db.all<ScenarioRow>('SELECT * FROM scenarios WHERE class_id = ? ORDER BY created_at', [k.id]).map(toScenario);
    // Students see who they will talk to, not the points it has up its sleeve.
    return u.role === 'student' ? { scenarios: list.map((s) => ({ ...s, points: [] })), starters: [] } : { scenarios: list, starters: SCENARIO_STARTERS };
  });
  route('POST', '/classes/:id/scenarios', (c, [id]) => {
    const u = ctx.requireStaff(c);
    const k = ctx.teacherClass(u, id!);
    const kind = c.body.kind;
    if (kind !== 'debate' && kind !== 'interview' && kind !== 'roleplay') throw new HttpError(400, 'Pick a debate, an interview or a role-play.');
    const points = (Array.isArray(c.body.points) ? (c.body.points as unknown[]) : String(c.body.points ?? '').split('\n')).map((x) => String(x).trim().slice(0, 400)).filter(Boolean).slice(0, 20);
    const sid = randomUUID();
    db.run('INSERT INTO scenarios (id, class_id, kind, title, character, brief, points, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      sid, k.id, kind, str(c.body, 'title', { max: 120 }), str(c.body, 'character', { max: 160 }), str(c.body, 'brief', { max: 1500 }), JSON.stringify(points), u.id, now(),
    ]);
    return toScenario(scenarioRow(sid));
  });
  route('DELETE', '/scenarios/:id', (c, [id]) => {
    const s = scenarioRow(id!);
    ctx.teacherClass(ctx.requireStaff(c), s.class_id);
    db.run('DELETE FROM scenarios WHERE id = ?', [s.id]);
    return { ok: true };
  });

  // ---------- show me, don't tell me ----------
  type RunRow = { id: string; student_id: string; class_id: string; topic: string; label: string; example: string; hidden: number; round: number; tries: number; done_at: string | null };
  const runView = (r: RunRow): ShowMeView => {
    const ex = JSON.parse(r.example) as WorkedExample;
    const from = r.done_at ? ex.steps.length : ex.steps.length - r.hidden;
    return { id: r.id, label: r.label, problem: ex.problem, steps: ex.steps.map((s, i) => ({ say: s.say, work: i < from ? s.work : null })), hidden: r.hidden, round: r.round, tries: r.tries, done: !!r.done_at };
  };
  const runRow = (id: string, studentId: string) => {
    const r = db.get<RunRow>('SELECT * FROM show_me_runs WHERE id = ? AND student_id = ?', [id, studentId]);
    if (!r) throw new HttpError(404, 'Example not found.');
    return r;
  };
  /** A new example with different numbers. Never one of the student's open questions. */
  const freshExample = async (u: { id: string; school_id: string }, classId: string, topic: string, seed: string): Promise<{ label: string; example: WorkedExample }> => {
    const open = ctx.openQuestionsFor(u.id, null);
    const clash = (x: WorkedExample) => quotesAssignedQuestion(x.problem, open);
    const known = TOPICS.find((t) => t.id === topic);
    if (known) {
      for (let i = 0; i < 20; i++) {
        const example = makeExample(topic, `${seed}:${i}`)!;
        if (!clash(example)) return { label: known.label, example };
      }
      throw new HttpError(409, 'Your open homework is too close to this one. Pick another skill for now.');
    }
    const ai = ctx.schoolAi(u.school_id, 'worked examples', classId);
    if (ai.provider === 'demo') throw new HttpError(400, 'Pick a skill from the list. Your school’s AI is needed for other topics.');
    const out = await callModel(ai, {
      system:
        'You write worked examples for a secondary-school student. Reply with JSON only: {"problem": string, "steps": [{"say": string, "work": string, "accept": string[]}]}. Write 3 to 5 steps. "say" tells the student what to do in the step without giving its result. "work" is the short result of the step, something a student could type. "accept" lists other correct ways to write it. Use numbers you make up. Never use a problem from the list of assigned questions, or one like it.',
      history: [{ role: 'user', content: `Skill: ${topic}\n\nAssigned questions to stay away from:\n${open.map((q) => `- ${q.prompt}`).join('\n').slice(0, 6000) || '(none)'}` }],
    }).catch(() => '');
    try {
      const j = JSON.parse(out.match(/\{[\s\S]*\}/)?.[0] ?? '') as WorkedExample;
      const steps = (j.steps ?? []).slice(0, 6).map((s) => ({ say: String(s.say), work: String(s.work), accept: (Array.isArray(s.accept) ? s.accept : []).map(String) }));
      const example = { problem: String(j.problem ?? ''), steps };
      if (example.problem && steps.length >= 2 && !clash(example)) return { label: topic, example };
    } catch {
      // Falls through to the message below.
    }
    throw new HttpError(502, 'The tutor could not make a good example for that. Try naming the skill another way.');
  };
  route('GET', '/classes/:id/show-me', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const k = ctx.memberClass(u, id!);
    const area = /math|algebra|calculus|function/i.test(`${k.name} ${k.subject}`) ? 'math' : /scien|bio|chem|phys/i.test(`${k.name} ${k.subject}`) ? 'science' : null;
    const mine = new Set(db.all<{ topic: string }>('SELECT DISTINCT topic FROM show_me_runs WHERE student_id = ? AND class_id = ? AND done_at IS NOT NULL', [u.id, k.id]).map((r) => r.topic));
    return {
      topics: TOPICS.filter((t) => !area || t.area === area).map((t) => ({ id: t.id, label: t.label, done: mine.has(t.id) })),
      anyTopic: ctx.schoolAi(u.school_id, 'worked examples', k.id).provider !== 'demo',
    };
  });
  route('POST', '/classes/:id/show-me', async (c, [id]) => {
    const u = ctx.requireStudent(c);
    const k = ctx.memberClass(u, id!);
    const topic = str(c.body, 'topic', { max: 200 });
    if (isAnswerSeeking(topic)) throw new HttpError(400, 'Name a skill you want to learn, like “slope of a line”.');
    const rid = randomUUID();
    const { label, example } = await freshExample(u, k.id, topic, rid);
    db.run('INSERT INTO show_me_runs (id, student_id, class_id, topic, label, example, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [rid, u.id, k.id, topic, label, JSON.stringify(example), now()]);
    return runView(runRow(rid, u.id));
  });
  /** Moves on: checks the student's steps, then hides one more, with new numbers. */
  route('POST', '/show-me/:id/next', async (c, [id]) => {
    const u = ctx.requireStudent(c);
    const r = runRow(id!, u.id);
    if (r.done_at) return { view: runView(r), right: [] };
    const ex = JSON.parse(r.example) as WorkedExample;
    const given = Array.isArray(c.body.answers) ? (c.body.answers as unknown[]).map((x) => String(x ?? '').slice(0, 200)) : [];
    const right = ex.steps.map((s, i) => i < ex.steps.length - r.hidden || stepIsRight(s, given[i] ?? ''));
    const reveal = c.body.reveal === true && r.tries >= 2;
    if (right.some((x) => !x) && !reveal) {
      db.run('UPDATE show_me_runs SET tries = tries + 1 WHERE id = ?', [r.id]);
      return { view: runView(runRow(r.id, u.id)), right };
    }
    if (r.hidden >= ex.steps.length && !reveal) {
      db.run('UPDATE show_me_runs SET done_at = ? WHERE id = ?', [now(), r.id]);
      return { view: runView(runRow(r.id, u.id)), right };
    }
    // After seeing the working they try the same number of steps again, on new numbers.
    const hidden = reveal ? r.hidden : r.hidden + 1;
    const next = await freshExample(u, r.class_id, r.topic, `${r.id}:${r.round}`);
    db.run('UPDATE show_me_runs SET example = ?, hidden = ?, round = round + 1, tries = 0 WHERE id = ?', [JSON.stringify(next.example), Math.min(hidden, next.example.steps.length), r.id]);
    return { view: runView(runRow(r.id, u.id)), right, ...(reveal ? { shown: { problem: ex.problem, steps: ex.steps.map((s) => ({ say: s.say, work: s.work })) } } : {}) };
  });

  // ---------- reading levels ----------
  const autoLevel = (classId: string, studentId: string): ReadingLevel => {
    const cells = ctx.publishedIn(classId).flatMap((a) => ctx.cellFor(a, studentId) ?? []);
    const graded = cells.filter((x) => x.state === 'submitted' && x.percent !== null && !x.needsReview);
    return levelFor(graded.length ? graded.reduce((t, x) => t + x.percent!, 0) / graded.length : null, graded.length);
  };
  const setLevel = (classId: string, studentId: string) => db.get<{ l: string }>('SELECT reading_level AS l FROM enrollments WHERE class_id = ? AND student_id = ?', [classId, studentId])?.l ?? 'auto';
  const levelOf = (classId: string, studentId: string): ReadingLevel => {
    const l = setLevel(classId, studentId);
    return LEVELS.includes(l as ReadingLevel) ? (l as ReadingLevel) : autoLevel(classId, studentId);
  };
  route('GET', '/classes/:id/reading-levels', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    return ctx.studentsIn(k.id).map((s) => ({ id: s.id, name: s.name, set: setLevel(k.id, s.id), auto: autoLevel(k.id, s.id) }));
  });
  route('PUT', '/classes/:id/reading-levels/:sid', (c, [id, sid]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    const l = String(c.body.level);
    if (l !== 'auto' && !LEVELS.includes(l as ReadingLevel)) throw new HttpError(400, 'Pick a reading level.');
    db.run('UPDATE enrollments SET reading_level = ? WHERE class_id = ? AND student_id = ?', [l, k.id, sid!]);
    return { ok: true };
  });
  const staffAssignment = (c: Parameters<AppCtx['requireStaff']>[0], id: string) => {
    const u = ctx.requireStaff(c);
    const a = ctx.assignmentRow(id);
    ctx.teacherClass(u, a.class_id);
    return { u, a };
  };
  route('GET', '/assignments/:id/reading', (c, [id]) => {
    const { u, a } = staffAssignment(c, id!);
    const n: Record<ReadingLevel, number> = { easier: 0, on: 0, stretch: 0 };
    for (const s of ctx.studentsIn(a.class_id)) n[levelOf(a.class_id, s.id)]++;
    return { ...parseReading(a.reading), original: a.materials, students: n, builtIn: ctx.schoolAi(u.school_id, 'reading levels', a.class_id).provider === 'demo' };
  });
  route('POST', '/assignments/:id/reading/draft', async (c, [id]) => {
    const { u, a } = staffAssignment(c, id!);
    if (!a.materials.trim()) throw new HttpError(400, 'Add class notes or a reading to this assignment first.');
    const ai = ctx.schoolAi(u.school_id, 'reading levels', a.class_id);
    const builtIn = (l: 'easier' | 'stretch') => (l === 'easier' ? simplify(a.materials) : stretch(a.materials, a.title));
    const write = (l: 'easier' | 'stretch') => (ai.provider === 'demo' ? Promise.resolve(builtIn(l)) : callModel(ai, { system: READING_PROMPT[l], history: [{ role: 'user', content: a.materials.slice(0, 20_000) }] }).catch((e: unknown) => {
      if (ai.call) return builtIn(l);
      throw e;
    }));
    const [easier, harder] = await Promise.all([write('easier'), write('stretch')]);
    return { easier, stretch: harder };
  });
  route('PUT', '/assignments/:id/reading', (c, [id]) => {
    const { a } = staffAssignment(c, id!);
    const v: ReadingVersions = { on: c.body.on === true, easier: str(c.body, 'easier', { optional: true, max: 100_000 }), stretch: str(c.body, 'stretch', { optional: true, max: 100_000 }) };
    db.run('UPDATE assignments SET reading = ? WHERE id = ?', [JSON.stringify(v), a.id]);
    return v;
  });
  const readingFor = (a: AssignmentRow, studentId: string, want?: string | null): { level: ReadingLevel; text: string } | null => {
    const v = parseReading(a.reading);
    if (!v.on) return null;
    let level = LEVELS.includes(want as ReadingLevel) ? (want as ReadingLevel) : levelOf(a.class_id, studentId);
    if (level !== 'on' && !v[level].trim()) level = 'on';
    return { level, text: level === 'on' ? a.materials : v[level] };
  };
  /** Another version of the notes, if the student would rather read that one. */
  route('GET', '/assignments/:id/my-reading', (c, [id]) => {
    const u = ctx.requireStudent(c);
    const a = ctx.assignmentRow(id!);
    if (!ctx.isAssigned(a.id, u.id) || a.status !== 'published') throw new HttpError(404, 'Assignment not found.');
    const r = readingFor(a, u.id, c.url.searchParams.get('level'));
    if (!r) throw new HttpError(404, 'There is one version of these notes.');
    return r;
  });

  return {
    characterFor,
    readingFor,
    scenario: (id: string | null | undefined): Scenario | null => (id ? toScenario(scenarioRow(id)) : null),
    scenarioClass: (id: string) => scenarioRow(id).class_id,
  };
}
