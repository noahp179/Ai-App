// Demo data so a school can try TeachAID in five minutes. Uses the built-in demo tutor.
import { randomUUID } from 'node:crypto';
import type { Db } from '../../src/core/db/database';
import type { Question } from '../shared';
import { hashPassword } from './app';

export const DEMO_PASSWORD = 'teachaid-demo';

export function seedDemo(db: Db): { teacher: string; students: string[]; password: string } | null {
  if (db.get("SELECT 1 FROM users WHERE email = 'teacher@demo.teachaid'")) return null;
  const t = new Date().toISOString();
  const hash = hashPassword(DEMO_PASSWORD);
  const school = randomUUID();
  const teacher = randomUUID();
  const klass = randomUUID();
  const students = [
    ['Ava Chen', 'ava@demo.teachaid', 'A'],
    ['Liam Patel', 'liam@demo.teachaid', 'A'],
    ['Maya Johnson', 'maya@demo.teachaid', 'B'],
  ] as const;
  const photosynthesis: Question[] = [
    { id: 'q1', type: 'mc', prompt: 'Where in the plant cell does photosynthesis happen?', choices: ['Mitochondria', 'Chloroplast', 'Nucleus', 'Cell wall'], answer: 'Chloroplast', points: 2 },
    { id: 'q2', type: 'short', prompt: 'Name the two raw materials a plant needs for photosynthesis.', answer: 'carbon dioxide, water', points: 2 },
    { id: 'q3', type: 'numeric', prompt: 'How many molecules of oxygen are released when 6 molecules of carbon dioxide are used?', answer: '6', points: 2 },
    { id: 'q4', type: 'long', prompt: 'In your own words, explain why a plant left in a dark cupboard for a week would struggle to grow.', answer: 'No light means no photosynthesis, so no glucose is made for energy and growth; the plant uses up stored food.', points: 4 },
  ];
  const materials =
    'Photosynthesis is how green plants make their own food. It happens in the chloroplasts, which contain the green pigment chlorophyll. ' +
    'Chlorophyll absorbs light energy, mostly red and blue light. The plant takes in carbon dioxide from the air through tiny pores called stomata, and water from the soil through its roots. ' +
    'Using light energy, the plant turns carbon dioxide and water into glucose and oxygen. The balanced equation is 6CO2 + 6H2O gives C6H12O6 + 6O2. ' +
    'Glucose is used for respiration, to release energy, and to build new cells. Oxygen is released into the air as a by-product. Without light the plant cannot photosynthesise and must use its stored starch.';
  db.tx(() => {
    db.run("INSERT INTO schools (id, name, teacher_code, created_at) VALUES (?, 'Demo High School', 'DEMOSCHL', ?)", [school, t]);
    db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, 'teacher@demo.teachaid', 'Ms. Rivera', 'admin', ?, ?)", [teacher, school, hash, t]);
    db.run("INSERT INTO classes (id, school_id, teacher_id, name, subject, join_code, created_at) VALUES (?, ?, ?, 'Biology 10', 'Science', 'BIO10X', ?)", [klass, school, teacher, t]);
    for (const [name, email, grp] of students) {
      const id = randomUUID();
      db.run("INSERT INTO users (id, school_id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, 'student', ?, ?)", [id, school, email, name, hash, t]);
      db.run('INSERT INTO enrollments (class_id, student_id, grp, joined_at) VALUES (?, ?, ?, ?)', [klass, id, grp, t]);
    }
    db.run('INSERT INTO posts (id, class_id, author_id, body, pinned, created_at) VALUES (?, ?, ?, ?, 1, ?)', [
      randomUUID(),
      klass,
      teacher,
      'Welcome to Biology 10! This term we start with **plants and energy**. You can use the AI tutor on homework, but it will give hints, not answers, and I can read the chats. Ask it *why*, not *what*.',
      t,
    ]);
    const ins = (title: string, kind: string, mode: string, qs: Question[], status: string, extra: { due?: string | null; limit?: number | null; instructions?: string; group?: string } = {}) => {
      const id = randomUUID();
      db.run(
        `INSERT INTO assignments (id, class_id, title, kind, instructions, materials, questions, ai_mode, ai_max_messages, ai_blocked_topics, ai_weight, time_limit_min, due_at, status, target_group, published_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 20, 'video games, social media', 20, ?, ?, ?, ?, ?, ?)`,
        [id, klass, title, kind, extra.instructions ?? '', materials, JSON.stringify(qs), mode, extra.limit ?? null, extra.due ?? null, status, extra.group ?? '', status === 'published' ? t : null, t],
      );
      return id;
    };
    const due = new Date(Date.now() + 3 * 864e5).toISOString();
    const hw = ins('Photosynthesis homework', 'homework', 'hints', photosynthesis, 'published', { due, instructions: 'Answer all four questions. Use the AI tutor if you get stuck, then write a sentence about how it helped.' });
    for (const s of db.all<{ student_id: string }>('SELECT student_id FROM enrollments WHERE class_id = ?', [klass])) {
      db.run("INSERT INTO assignment_targets (assignment_id, student_id, reason, assigned_at) VALUES (?, ?, 'class', ?)", [hw, s.student_id, t]);
    }
    db.run('INSERT INTO posts (id, class_id, author_id, body, pinned, assignment_id, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)', [randomUUID(), klass, teacher, `New homework: **Photosynthesis homework**. Due ${due.slice(0, 10)}.`, hw, t]);
    ins('Photosynthesis quiz', 'test', 'off', photosynthesis.slice(0, 3), 'draft', { limit: 15, instructions: 'Closed quiz. No AI. 15 minutes.' });
    const weekly = ins('Weekly reading check', 'practice', 'tutor', [{ id: 'r1', type: 'long', prompt: 'Summarise this week\'s reading in three sentences.', answer: 'Key ideas from the reading.', points: 3 }], 'template');
    const review = ins('Photosynthesis review set', 'practice', 'tutor', photosynthesis.slice(0, 2), 'template', { instructions: 'Extra practice. The tutor can explain more here.' });
    db.run("INSERT INTO assign_rules (id, class_id, kind, template_id, weekday, time, due_days, created_at) VALUES (?, ?, 'weekly', ?, 1, '08:00', 4, ?)", [randomUUID(), klass, weekly, t]);
    db.run("INSERT INTO assign_rules (id, class_id, kind, template_id, source_assignment_id, threshold, due_days, created_at) VALUES (?, ?, 'score_below', ?, ?, 70, 5, ?)", [randomUUID(), klass, review, hw, t]);
  });
  return { teacher: 'teacher@demo.teachaid', students: students.map((s) => s[1]), password: DEMO_PASSWORD };
}
