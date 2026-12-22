// Helpers for parents, school admins, sign-in and AI spending. No database access here.

// ---------- class list import ----------

export interface RosterRow {
  line: number;
  name: string;
  email: string;
  group: string;
  error: string | null;
}

/** Splits one CSV line, honouring quoted fields ("Smith, Jo"). */
export function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t' || ch === ';') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Reads a class list exported from a student information system or a spreadsheet. Understands a header row with
 * columns like "First name", "Last name", "Name", "Email", "Group" or "Period", in any order; without a header it
 * expects name, email[, group].
 */
export function parseRoster(text: string): RosterRow[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const head = splitCsv(lines[0]!).map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
  const hasHeader = head.some((h) => ['email', 'emailaddress', 'name', 'firstname', 'lastname', 'studentname'].includes(h));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const idx = hasHeader
    ? {
        first: col('firstname', 'givenname', 'first'),
        last: col('lastname', 'surname', 'familyname', 'last'),
        name: col('name', 'studentname', 'fullname'),
        email: col('email', 'emailaddress', 'studentemail', 'mail'),
        group: col('group', 'period', 'section', 'homeroom', 'block'),
      }
    : { first: -1, last: -1, name: 0, email: 1, group: 2 };
  const seen = new Set<string>();
  return lines.slice(hasHeader ? 1 : 0).map((l, i) => {
    const c = splitCsv(l);
    const get = (n: number) => (n >= 0 ? (c[n] ?? '').trim() : '');
    let name = get(idx.name);
    if (!name) name = [get(idx.first), get(idx.last)].filter(Boolean).join(' ');
    if (!name && idx.name >= 0 && /,/.test(get(idx.name))) name = get(idx.name).split(',').reverse().join(' ').trim();
    const email = get(idx.email).toLowerCase();
    let error: string | null = null;
    if (!name) error = 'No name';
    else if (!EMAIL.test(email)) error = 'Email is missing or not valid';
    else if (seen.has(email)) error = 'Listed twice';
    seen.add(email);
    return { line: i + (hasHeader ? 2 : 1), name: name.slice(0, 80), email, group: get(idx.group).slice(0, 30), error };
  });
}

// ---------- AI spending ----------

/** A rough token count (about 4 characters per token for English). Good enough for a budget. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** Cost in cents from token counts and the school's prices in dollars per million tokens. */
export function costCents(inputTokens: number, outputTokens: number, priceIn: number | null, priceOut: number | null): number {
  return ((inputTokens * (priceIn ?? 0) + outputTokens * (priceOut ?? 0)) / 1_000_000) * 100;
}

export const monthKey = (iso: string) => iso.slice(0, 7);

// ---------- weekly digest for parents ----------

export interface DigestInput {
  studentName: string;
  weekLabel: string;
  classes: {
    name: string;
    teacher: string;
    average: number | null;
    graded: { title: string; percent: number; aiScore: number | null; comment: string }[];
    turnedIn: number;
    missing: string[];
    upcoming: { title: string; due: string; kind: string }[];
    aiAverage: number | null;
    honestQuestions: number;
    answerRequests: number;
  }[];
  streak: number;
  badges: string[];
}

export interface Digest {
  subject: string;
  headline: string;
  sections: { title: string; lines: string[] }[];
  /** Plain-text email body, for the email preview and for sending once email is set up. */
  text: string;
}

const pctText = (n: number | null) => (n === null ? 'no grades yet' : `${Math.round(n)}%`);

/** Writes a parent's weekly summary in plain words. */
export function buildDigest(d: DigestInput): Digest {
  const first = d.studentName.split(' ')[0]!;
  const missing = d.classes.flatMap((k) => k.missing.map((m) => `${m} (${k.name})`));
  const gradedCount = d.classes.reduce((s, k) => s + k.graded.length, 0);
  const turnedIn = d.classes.reduce((s, k) => s + k.turnedIn, 0);
  const headline = missing.length
    ? `${first} turned in ${turnedIn} piece${turnedIn === 1 ? '' : 's'} of work this week, and has ${missing.length} missing.`
    : turnedIn
      ? `${first} turned in everything that was due this week (${turnedIn} piece${turnedIn === 1 ? '' : 's'} of work).`
      : `A quiet week for ${first}: nothing was due.`;
  const sections: Digest['sections'] = [];
  for (const k of d.classes) {
    const lines: string[] = [`Average: ${pctText(k.average)}.`];
    for (const g of k.graded) lines.push(`Graded: ${g.title}, ${Math.round(g.percent)}%${g.aiScore !== null ? ` (AI use ${Math.round(g.aiScore)}/100)` : ''}.${g.comment ? ` Teacher: "${g.comment}"` : ''}`);
    for (const m of k.missing) lines.push(`Missing: ${m}.`);
    for (const u of k.upcoming) lines.push(`Coming up: ${u.title}, ${u.kind === 'test' ? 'test on' : 'due'} ${u.due}.`);
    if (k.honestQuestions || k.answerRequests)
      lines.push(
        `AI tutor: asked ${k.honestQuestions} question${k.honestQuestions === 1 ? '' : 's'} to understand the work${k.answerRequests ? `, and tried to get answers ${k.answerRequests} time${k.answerRequests === 1 ? '' : 's'} (the tutor refused)` : ''}.`,
      );
    sections.push({ title: `${k.name} with ${k.teacher}`, lines });
  }
  const extras: string[] = [];
  if (d.streak >= 2) extras.push(`${first} has studied ${d.streak} school days in a row.`);
  for (const b of d.badges) extras.push(`New badge: ${b}.`);
  if (missing.length) extras.push(`A good conversation starter: ask ${first} about ${missing[0]}.`);
  else if (gradedCount) extras.push(`A good conversation starter: ask ${first} what they learned from their latest graded work.`);
  if (extras.length) sections.push({ title: 'Worth knowing', lines: extras });
  const subject = `${first}'s week at school: ${d.weekLabel}`;
  const text = [
    subject,
    '',
    headline,
    '',
    ...sections.flatMap((s) => [s.title, ...s.lines.map((l) => `  • ${l}`), '']),
    'You are getting this because you are linked to this student in TeachAID. You can turn these emails off under Settings.',
  ].join('\n');
  return { subject, headline, sections, text };
}

// ---------- single sign-on ----------

export interface SsoProvider {
  id: 'google' | 'microsoft';
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  userinfoUrl: string;
  scope: string;
}

export const SSO_PROVIDERS: Record<'google' | 'microsoft', SsoProvider> = {
  google: {
    id: 'google',
    label: 'Google',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userinfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile',
  },
  microsoft: {
    id: 'microsoft',
    label: 'Microsoft',
    authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    userinfoUrl: 'https://graph.microsoft.com/oidc/userinfo',
    scope: 'openid email profile',
  },
};
