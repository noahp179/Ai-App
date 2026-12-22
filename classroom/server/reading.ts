// Three reading levels of the same text. With the school's AI the text is rewritten; without it, the built-in version
// shortens sentences and swaps hard words, which is enough to try the feature.
import type { ReadingLevel } from '../shared';

const PLAIN: [RegExp, string][] = [
  [/\butili[sz]e(s|d)?\b/gi, 'use$1'],
  [/\bapproximately\b/gi, 'about'],
  [/\bsubsequently\b/gi, 'then'],
  [/\btherefore\b/gi, 'so'],
  [/\bconsequently\b/gi, 'so'],
  [/\bin order to\b/gi, 'to'],
  [/\brequires\b/gi, 'needs'],
  [/\brequire\b/gi, 'need'],
  [/\bobtain(s)?\b/gi, 'get$1'],
  [/\bcommence(s|d)?\b/gi, 'start$1'],
  [/\bsufficient\b/gi, 'enough'],
  [/\bnumerous\b/gi, 'many'],
  [/\bdemonstrate(s)?\b/gi, 'show$1'],
  [/\bassist(s)?\b/gi, 'help$1'],
  [/\badditional\b/gi, 'more'],
  [/\bprimarily\b/gi, 'mostly'],
  [/\bconvert(s)?\b/gi, 'change$1'],
  [/\babsorbs\b/gi, 'takes in'],
  [/\brelease(s)?\b/gi, 'give$1 off'],
  [/\boccurs\b/gi, 'happens'],
  [/\bdue to\b/gi, 'because of'],
  [/\bsurrounding\b/gi, 'around'],
];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Shorter sentences and simpler words. */
export function simplify(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      if (!line.trim() || /^\s*([#|]|\d+\.|[-*]\s)/.test(line)) return line;
      let s = line;
      for (const [re, to] of PLAIN) s = s.replace(re, to);
      return s
        .split(/(?<=[.!?])\s+/)
        .flatMap((x) => {
          const parts = x.split(/;\s+|,\s+(?=(?:but|so|while)\s)/);
          return x.split(/\s+/).length > 14 && parts.every((y) => y.split(/\s+/).length >= 5) ? parts : [x];
        })
        .map((x) => x.trim().replace(/^while\s+/i, ''))
        .map((x) => (/[.!?:]$/.test(x) ? cap(x) : `${cap(x)}.`))
        .join(' ');
    })
    .join('\n');
}
/** The same text, plus questions that ask for more. */
export function stretch(text: string, title: string): string {
  const words = [...text.matchAll(/\b[a-z]{8,}\b/g)].map((m) => m[0]);
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  const [a = title.toLowerCase(), b] = [...counts.entries()].sort((x, y) => y[1] - x[1] || y[0].length - x[0].length).map(([w]) => w);
  return [
    text.trim(),
    '',
    '**Go further**',
    '',
    `1. What would change if one part of ${a} stopped working? Follow the effects two steps along.`,
    `2. ${b ? `How are ${a} and ${b} connected? Use evidence from the text.` : `Which claim in the text needs the strongest evidence, and why?`}`,
    '3. What question does this text leave open, and how could a scientist or historian test it?',
  ].join('\n');
}
export const READING_PROMPT: Record<Exclude<ReadingLevel, 'on'>, string> = {
  easier:
    'Rewrite this class text for a student who reads two to three grades below level. Keep every fact, number, name, formula and key subject term, and explain each key term in a few plain words the first time. Use short sentences and everyday words. Keep headings and lists. Do not add facts, do not answer any question in the text, and return only the rewritten text.',
  stretch:
    'Rewrite this class text for a strong reader in secondary school. Keep every fact and number. Use precise subject vocabulary, connect the ideas to each other, and end with a heading "Go further" and three open questions that push past the text. Do not answer the questions, do not invent facts, and return only the rewritten text.',
};
/** Which version fits a student's average in the class. */
export function levelFor(average: number | null, graded: number): ReadingLevel {
  if (average === null || graded < 2) return 'on';
  return average < 65 ? 'easier' : average >= 85 ? 'stretch' : 'on';
}
