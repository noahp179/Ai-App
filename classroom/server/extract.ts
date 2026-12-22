// Turns an uploaded PDF, Word file, slide deck or text file into pages of plain text, so the tutor can quote it and
// say which page it came from. Also reads share links from Google Drive and OneDrive.
import { inflateRawSync } from 'node:zlib';
import { HttpError } from './core';

export interface Extracted {
  /** What one "page" is called: page, slide or part. */
  unit: 'page' | 'slide' | 'part';
  pages: string[];
}
const MAX_PAGES = 400;
const MAX_UNZIPPED = 60_000_000;
const tidy = (s: string) =>
  s
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 8000);

/** Reads the files in a zip whose names match. Word and PowerPoint files are zips of XML. */
function unzip(buf: Buffer, want: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new HttpError(400, 'That file looks damaged. Try saving it again.');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  let total = 0;
  for (let i = 0; i < count && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    const local = buf.readUInt32LE(at + 42);
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (!want.test(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED - total }) : raw;
    total += data.length;
    out.set(name, data.toString('utf8'));
  }
  return out;
}
const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (_, e: string) => {
    const named: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
    return named[e.toLowerCase()] ?? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
/** The text of Office XML: a new line per paragraph. */
const xmlText = (xml: string) =>
  unescapeXml(
    xml
      .replace(/<(w|a):(br|tab)\b[^>]*\/>/g, ' ')
      .replace(/<\/(w|a):p>/g, '\n')
      .replace(/<(?!\/?(?:w|a):t[ >])[^>]*>/g, '')
      .replace(/<[^>]+>/g, ''),
  );

/** Long text without pages, cut into parts of about 300 words at paragraph breaks. */
export function splitParts(text: string): string[] {
  const parts: string[] = [];
  let cur = '';
  for (const p of text.split(/\n+/).map((x) => x.trim()).filter(Boolean)) {
    if (cur && (cur + p).split(/\s+/).length > 300) {
      parts.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + p;
  }
  if (cur) parts.push(cur);
  return parts;
}

export async function extractText(name: string, data: Buffer): Promise<Extracted> {
  const ext = name.toLowerCase().match(/\.(\w+)$/)?.[1] ?? '';
  let out: Extracted;
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    try {
      const { text } = await pdfText(await getDocumentProxy(new Uint8Array(data)), { mergePages: false });
      out = { unit: 'page', pages: text };
    } catch {
      throw new HttpError(400, 'That PDF could not be read. It may be locked with a password.');
    }
  } else if (data.subarray(0, 2).toString('latin1') === 'PK') {
    const files = unzip(data, /^(word\/document\.xml|ppt\/slides\/slide\d+\.xml)$/);
    const doc = files.get('word/document.xml');
    if (doc) out = { unit: 'part', pages: splitParts(xmlText(doc)) };
    else if (files.size) {
      const num = (n: string) => Number(n.match(/(\d+)\.xml$/)![1]);
      out = { unit: 'slide', pages: [...files.entries()].sort((a, b) => num(a[0]) - num(b[0])).map(([, x]) => xmlText(x)) };
    } else throw new HttpError(400, 'Use a PDF, Word file, PowerPoint or text file.');
  } else if (['txt', 'md', 'csv'].includes(ext)) out = { unit: 'part', pages: splitParts(data.toString('utf8')) };
  else throw new HttpError(400, 'Use a PDF, Word file (.docx), PowerPoint (.pptx) or text file.');
  // Blank pages stay in place so the numbers match the original.
  return { unit: out.unit, pages: out.pages.slice(0, MAX_PAGES).map(tidy) };
}

// ---------- Google Drive and OneDrive share links ----------

export interface CloudLink {
  provider: 'google' | 'microsoft';
  /** Where the file itself can be downloaded when it is shared with anyone who has the link. */
  download: string;
}
export function cloudLink(raw: string): CloudLink | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const id = u.pathname.match(/\/d\/([\w-]{10,})/)?.[1] ?? u.searchParams.get('id');
  if (u.hostname === 'docs.google.com' && id) {
    if (u.pathname.startsWith('/document/')) return { provider: 'google', download: `https://docs.google.com/document/d/${id}/export?format=pdf` };
    if (u.pathname.startsWith('/presentation/')) return { provider: 'google', download: `https://docs.google.com/presentation/d/${id}/export/pdf` };
    if (u.pathname.startsWith('/spreadsheets/')) return { provider: 'google', download: `https://docs.google.com/spreadsheets/d/${id}/export?format=pdf` };
  }
  if (u.hostname === 'drive.google.com' && id && /^[\w-]+$/.test(id)) return { provider: 'google', download: `https://drive.google.com/uc?export=download&id=${id}` };
  if (u.hostname === '1drv.ms' || u.hostname === 'onedrive.live.com') return { provider: 'microsoft', download: `https://api.onedrive.com/v1.0/shares/u!${Buffer.from(raw).toString('base64url')}/root/content` };
  if (u.hostname.endsWith('.sharepoint.com')) {
    u.searchParams.set('download', '1');
    return { provider: 'microsoft', download: u.toString() };
  }
  return null;
}
const CLOUD_HOSTS = /(^|\.)(google\.com|googleusercontent\.com|1drv\.ms|1drv\.com|onedrive\.com|onedrive\.live\.com|livefilestore\.com|sharepoint\.com|svc\.ms)$/;

/** Downloads a shared file. Every hop has to stay on Google's or Microsoft's file hosts. */
export async function fetchCloudFile(link: CloudLink, maxBytes: number): Promise<{ name: string; data: Buffer }> {
  let url = link.download;
  for (let hop = 0; hop < 6; hop++) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !CLOUD_HOSTS.test(u.hostname)) break;
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      url = new URL(next, url).toString();
      continue;
    }
    // A sign-in page instead of the file means it isn't shared with everyone who has the link.
    if (!res.ok || /text\/html/.test(res.headers.get('content-type') ?? '')) break;
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new HttpError(413, 'That file is too big.');
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > maxBytes) throw new HttpError(413, 'That file is too big.');
    const cd = res.headers.get('content-disposition') ?? '';
    const star = cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    return { name: star ? decodeURIComponent(star) : (cd.match(/filename="?([^";]+)/i)?.[1] ?? ''), data };
  }
  throw new HttpError(400, 'TeachAID can’t open that file. In Drive or OneDrive, set sharing to “Anyone with the link”.');
}

// ---------- finding the right page ----------

const STOP = new Set('about after also because been before being between both could does doing down each explain from have help here into just like make many mean more most much need only other over same should some such than that their them then there these they thing this those through under very want what when where which while will with work would your'.split(' '));
const stem = (w: string) => w.replace(/(?:ation|ing|ies|ed|es|s|ly)$/, '').replace(/[ey]$/, '').slice(0, 9);
export const keyTerms = (text: string): string[] => (text.toLowerCase().match(/[a-z]{4,}|\d{2,}/g) ?? []).filter((w) => !STOP.has(w)).map(stem);

/** Ranks pages by how many of the question's rarer words they contain. Empty when nothing really matches. */
export function rankPages<T extends { text: string }>(pages: T[], query: string, limit: number): T[] {
  const q = [...new Set(keyTerms(query))];
  if (!q.length || !pages.length) return [];
  const sets = pages.map((p) => {
    const m = new Map<string, number>();
    for (const t of keyTerms(p.text)) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  });
  const idf = new Map(q.map((t) => [t, Math.log(1 + pages.length / (1 + sets.filter((s) => s.has(t)).length))]));
  return pages
    .map((p, i) => ({ p, score: q.reduce((sum, t) => sum + (sets[i]!.has(t) ? idf.get(t)! * (1 + Math.log(sets[i]!.get(t)!)) : 0), 0), hits: q.filter((t) => sets[i]!.has(t)).length }))
    .filter((x) => x.hits >= Math.min(2, Math.ceil(q.length / 3)))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p);
}
/** The sentence on a page that best matches the question. */
export function bestSentence(text: string, query: string): string {
  const q = new Set(keyTerms(query));
  let best = '';
  let top = 0;
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    const score = keyTerms(s).filter((t) => q.has(t)).length;
    if (score > top && s.trim().length > 20) {
      top = score;
      best = s.trim();
    }
  }
  return best || text.trim().split(/(?<=[.!?])\s+|\n+/).find((s) => s.length > 30) || text.slice(0, 200);
}
