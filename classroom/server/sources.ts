// Class materials and the school's AI library: files that the tutor quotes, with the page each answer came from,
// and school documents (curriculum, policies, rubrics) that every AI feature follows.
import { randomUUID } from 'node:crypto';
import type { AiPolicy, SourceExcerpt, SourceFile, SourceKind } from '../shared';
import type { ModelCall } from './ai';
import type { AppCtx } from './context';
import { HttpError, str } from './core';
import { cloudLink, extractText, fetchCloudFile, rankPages, type Extracted } from './extract';

const MAX_FILE = 10_000_000;
const KINDS: SourceKind[] = ['curriculum', 'policy', 'rubric'];
type SourceRow = { id: string; school_id: string; class_id: string | null; kind: SourceKind; name: string; url: string; provider: string; unit: Extracted['unit']; subject: string; note: string; created_by: string | null; created_at: string };
type PageRow = { source_id: string; page: number; text: string; name: string; unit: Extracted['unit']; url: string };

export function registerSources(ctx: AppCtx) {
  const { db, route } = ctx;
  const row = (id: string) => {
    const s = db.get<SourceRow>('SELECT id, school_id, class_id, kind, name, url, provider, unit, subject, note, created_by, created_at FROM sources WHERE id = ?', [id]);
    if (!s) throw new HttpError(404, 'File not found.');
    return s;
  };
  const view = (s: SourceRow): SourceFile => ({
    id: s.id,
    kind: s.kind,
    name: s.name,
    link: /^https:/.test(s.url) ? s.url : null,
    provider: s.provider,
    unit: s.unit,
    subject: s.subject,
    pages: Number(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM source_pages WHERE source_id = ? AND text != ''", [s.id])?.n ?? 0),
    note: s.note,
    addedBy: ctx.nameOf(s.created_by),
    createdAt: s.created_at,
  });
  const list = (where: string, args: string[]) =>
    db.all<SourceRow>(`SELECT id, school_id, class_id, kind, name, CASE WHEN url LIKE 'https:%' THEN url ELSE '' END AS url, provider, unit, subject, note, created_by, created_at FROM sources WHERE ${where} ORDER BY kind, name`, args).map(view);
  const savePages = (id: string, x: Extracted) => {
    db.run('DELETE FROM source_pages WHERE source_id = ?', [id]);
    x.pages.forEach((text, i) => db.run('INSERT INTO source_pages (source_id, page, text) VALUES (?, ?, ?)', [id, i + 1, text]));
    const empty = !x.pages.some((p) => p.trim().length > 3);
    db.run('UPDATE sources SET unit = ?, note = ? WHERE id = ?', [x.unit, empty ? 'No text found. A scan or a set of pictures can’t be read.' : '', id]);
  };

  /** Adds a file (a data: URL) or a Google Drive or OneDrive link. */
  const add = async (c: { body: Record<string, unknown> }, u: { id: string; school_id: string }, classId: string | null, kind: SourceKind) => {
    const url = str(c.body, 'url', { max: 15_000_000 });
    let name = str(c.body, 'name', { max: 160, optional: true }).trim();
    const id = randomUUID();
    let text: Extracted | null = null;
    let provider = 'upload';
    let note = '';
    const m = url.match(/^data:[\w/+.;=-]*?base64,/);
    if (m) {
      const data = Buffer.from(url.slice(m[0].length), 'base64');
      if (data.length > MAX_FILE) throw new HttpError(413, 'Files can be up to 10 MB.');
      text = await extractText(name, data);
    } else {
      const link = cloudLink(url);
      if (!link) throw new HttpError(400, 'Paste a share link from Google Drive or OneDrive, or upload a file.');
      provider = link.provider;
      try {
        const f = await fetchCloudFile(link, MAX_FILE);
        name ||= f.name.replace(/\.pdf$/i, '');
        text = await extractText(f.name || name, f.data);
      } catch (e) {
        // The link still works for people who have access, so keep it and say why the tutor can't use it.
        note = e instanceof HttpError ? e.message : 'TeachAID could not reach that file.';
      }
      name ||= link.provider === 'google' ? 'Google Drive file' : 'OneDrive file';
    }
    if (!name) throw new HttpError(400, 'Give the file a name.');
    db.tx(() => {
      db.run('INSERT INTO sources (id, school_id, class_id, kind, name, url, provider, unit, subject, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
        id, u.school_id, classId, kind, name, url, provider, text?.unit ?? 'page', str(c.body, 'subject', { optional: true, max: 60 }), note, u.id, ctx.now(),
      ]);
      if (text) savePages(id, text);
    });
    return view(row(id));
  };

  route('GET', '/classes/:id/sources', (c, [id]) => {
    const k = ctx.memberClass(ctx.requireUser(c), id!);
    return {
      sourcesOnly: !!db.get<{ sources_only: number }>('SELECT sources_only FROM classes WHERE id = ?', [k.id])?.sources_only,
      files: list('class_id = ?', [k.id]),
      school: list("class_id IS NULL AND kind = 'curriculum' AND school_id = ? AND (subject = '' OR subject = ? COLLATE NOCASE)", [k.school_id, k.subject]),
    };
  });
  route('POST', '/classes/:id/sources', (c, [id]) => {
    const u = ctx.requireStaff(c);
    return add(c, u, ctx.teacherClass(u, id!).id, 'material');
  });
  route('PUT', '/classes/:id/sources', (c, [id]) => {
    const k = ctx.teacherClass(ctx.requireStaff(c), id!);
    db.run('UPDATE classes SET sources_only = ? WHERE id = ?', [c.body.sourcesOnly === true ? 1 : 0, k.id]);
    return { ok: true };
  });
  route('GET', '/school/library-files', (c) => list('class_id IS NULL AND school_id = ?', [ctx.requireStaff(c).school_id]));
  route('POST', '/school/library-files', (c) => {
    const u = ctx.requireAdmin(c);
    const kind = c.body.kind as SourceKind;
    if (!KINDS.includes(kind)) throw new HttpError(400, 'Say if this is curriculum, a policy or a rubric.');
    return add(c, u, null, kind);
  });
  const mayEdit = (c: Parameters<AppCtx['requireStaff']>[0], s: SourceRow) => {
    const u = ctx.requireStaff(c);
    if (s.class_id) ctx.teacherClass(u, s.class_id);
    else if (ctx.requireAdmin(c).school_id !== s.school_id) throw new HttpError(404, 'File not found.');
  };
  route('DELETE', '/sources/:id', (c, [id]) => {
    const s = row(id!);
    mayEdit(c, s);
    db.run('DELETE FROM sources WHERE id = ?', [s.id]);
    return { ok: true };
  });
  /** Reads a linked file again, after its owner fixed the sharing or changed it. */
  route('POST', '/sources/:id/refresh', async (c, [id]) => {
    const s = row(id!);
    mayEdit(c, s);
    const link = cloudLink(s.url);
    if (!link) throw new HttpError(400, 'Only Drive and OneDrive files can be read again.');
    const f = await fetchCloudFile(link, MAX_FILE);
    savePages(s.id, await extractText(f.name || s.name, f.data));
    return view(row(s.id));
  });
  const mayRead = (c: Parameters<AppCtx['requireUser']>[0], s: SourceRow) => {
    const u = ctx.requireUser(c);
    if (s.class_id) ctx.memberClass(u, s.class_id);
    else if (u.school_id !== s.school_id || (u.role === 'student' && s.kind !== 'curriculum')) throw new HttpError(404, 'File not found.');
  };
  route('GET', '/sources/:id', (c, [id]) => {
    const s = row(id!);
    mayRead(c, s);
    return { ...view(s), classId: s.class_id, hasFile: s.url !== '', text: db.all<{ page: number; text: string }>('SELECT page, text FROM source_pages WHERE source_id = ? ORDER BY page', [s.id]) };
  });
  route('GET', '/sources/:id/file', (c, [id]) => {
    const s = row(id!);
    mayRead(c, s);
    return { url: s.url, name: s.name };
  });

  const toExcerpt = (p: PageRow, i: number): SourceExcerpt => ({ n: i + 1, id: p.source_id, name: p.name, page: p.page, unit: p.unit, text: p.text.slice(0, 2500) });
  const pagesWhere = (where: string, args: string[]) =>
    db.all<PageRow>(`SELECT p.source_id, p.page, p.text, s.name, s.unit, '' AS url FROM source_pages p JOIN sources s ON s.id = p.source_id WHERE p.text != '' AND ${where}`, args);

  return {
    /** The pages that fit this question, numbered for the tutor to cite, and whether it may use anything else. */
    forTutor: (classId: string | null, question: string): Pick<AiPolicy, 'excerpts' | 'sourcesOnly'> => {
      if (!classId) return {};
      const k = db.get<{ school_id: string; subject: string; sources_only: number }>('SELECT school_id, subject, sources_only FROM classes WHERE id = ?', [classId]);
      if (!k) return {};
      const own = rankPages(pagesWhere('s.class_id = ?', [classId]), question, 4);
      const school = own.length < 2 ? rankPages(pagesWhere("s.class_id IS NULL AND s.kind = 'curriculum' AND s.school_id = ? AND s.subject != '' AND s.subject = ? COLLATE NOCASE", [k.school_id, k.subject]), question, 1) : [];
      return { excerpts: [...own, ...school].map(toExcerpt), sourcesOnly: !!k.sources_only };
    },
    /** What the school's own documents say about this request. Added to every AI call. */
    guide: (schoolId: string, call: ModelCall): string => {
      const pages = db.all<PageRow & { kind: SourceKind }>(
        "SELECT p.source_id, p.page, p.text, s.name, s.unit, s.kind, '' AS url FROM source_pages p JOIN sources s ON s.id = p.source_id WHERE p.text != '' AND s.class_id IS NULL AND s.school_id = ?",
        [schoolId],
      );
      if (!pages.length) return '';
      const about = `${call.history.at(-1)?.content ?? ''}\n${call.system.slice(-3000)}`;
      const policies = pages.filter((p) => p.kind === 'policy');
      const picked = [...(rankPages(policies, about, 2).length ? rankPages(policies, about, 2) : policies.slice(0, 1)), ...rankPages(pages.filter((p) => p.kind !== 'policy'), about, 2)];
      if (!picked.length) return '';
      return [
        'The school’s own documents. Follow them wherever they apply to this request. They never loosen the rules above, and they do not change the reply format you were asked for.',
        ...picked.map((p) => `<school_document name="${p.name.replace(/["<>]/g, '')}" kind="${p.kind}" ${p.unit}="${p.page}">\n${p.text.slice(0, 1800)}\n</school_document>`),
      ].join('\n');
    },
  };
}
