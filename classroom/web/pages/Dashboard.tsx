import { useEffect, useRef, type ReactNode } from 'react';
import { ago, fmtDate, useEvents, useLoad } from '../api';
import { Loading, pct } from '../ui';
import { useNews } from './Community';
import { TodayCard } from './Daily';

interface Dash {
  classes: { id: string; name: string; subject: string; joinCode: string; studentCount: number; average: number | null; aiAverage: number | null; missing: number; toReview: number; late: number }[];
  toReview: { assignmentId: string; title: string; classId: string; className: string; studentId: string; studentName: string; submittedAt: string }[];
  flagged: { sessionId: string; studentId: string; studentName: string; assignmentTitle: string | null; classId: string; className: string; kinds: string[]; count: number; lastAt: string }[];
  atRisk: { studentId: string; name: string; classId: string; className: string; average: number | null; missing: number }[];
}

const KIND: Record<string, string> = {
  answer_seeking: 'asked for answers',
  check_work: 'asked to check work',
  jailbreak: 'tried to break the rules',
  assigned_question: 'pasted a question',
  evaluation_blocked: 'marking blocked',
  unsafe_blocked: 'unsafe reply blocked',
  off_topic: 'off topic',
  blocked_topic: 'blocked topic',
  answer_leak_blocked: 'answer blocked',
  cap_reached: 'hit the limit',
  safety: 'safety concern',
};

/** The first few of a list, with the rest folded. */
function Short({ rows, show = 5 }: { rows: ReactNode[]; show?: number }) {
  return (
    <>
      <ul className="list">{rows.slice(0, show)}</ul>
      {rows.length > show && (
        <details className="fold">
          <summary>Show {rows.length - show} more</summary>
          <ul className="list">{rows.slice(show)}</ul>
        </details>
      )}
    </>
  );
}

/** One button for a new assignment. With several classes it opens a list of them. */
function NewAssignment({ classes }: { classes: Dash['classes'] }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (!box.current?.open) return;
      if (e instanceof KeyboardEvent ? e.key !== 'Escape' : box.current.contains(e.target as Node)) return;
      box.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  if (classes.length === 1)
    return (
      <a className="button" href={`#/new-assignment/${classes[0]!.id}`}>
        New assignment
      </a>
    );
  return (
    <details className="menu" ref={box}>
      <summary className="button">New assignment</summary>
      <div className="menu-list">
        {classes.map((k) => (
          <a key={k.id} href={`#/new-assignment/${k.id}`}>
            {k.name}
          </a>
        ))}
      </div>
    </details>
  );
}

/** What a teacher needs between two classes: today's periods, work to grade, who to check on, and the way into each class. */
export function TeacherDashboard({ title, myName }: { title: ReactNode; myName: string }) {
  const { data, error, reload } = useLoad<Dash>('/dashboard');
  const { news, hide } = useNews(myName);
  useEvents((ev) => (ev === 'submitted' || ev === 'ai.message' || ev === 'safety') && reload());
  if (!data) return <Loading error={error} />;

  const piles = new Map<string, Dash['toReview']>();
  for (const r of data.toReview) piles.set(r.assignmentId, [...(piles.get(r.assignmentId) ?? []), r]);
  const worried = data.flagged.filter((f) => f.kinds.includes('safety'));
  const chats = data.flagged.filter((f) => !f.kinds.includes('safety'));
  const words = (s: Dash['atRisk'][number]) => [s.average !== null && s.average < 60 && `${pct(s.average)} average`, s.missing > 0 && `${s.missing} missing`].filter(Boolean).join(', ');

  return (
    <>
      <div className="page-head">
        <h1>{title}</h1>
        <NewAssignment classes={data.classes} />
      </div>
      {news
        .filter((a) => a.pinned)
        .slice(0, 1)
        .map((a) => (
          <div key={a.id} className="news-top">
            <div>
              <strong>{a.title}</strong>
              <div>{a.body}</div>
            </div>
            <button className="link" aria-label={`Hide ${a.title}`} onClick={() => hide(a.id)}>
              Hide
            </button>
          </div>
        ))}
      {worried.length > 0 && (
        <section className="card urgent">
          <h3>Check on these students first</h3>
          <Short
            rows={worried.map((f) => (
              <li key={f.sessionId}>
                <a href={`#/class/${f.classId}/live/${f.sessionId}`}>
                  <strong>{f.studentName}</strong>
                </a>
                <div className="muted small">
                  May be in danger, from a tutor chat · {f.className} · {ago(f.lastAt)}
                </div>
              </li>
            ))}
          />
        </section>
      )}
      <div className="teacher-home">
        <div>
          <TodayCard staff />
          <section className="card">
            <h3>To grade</h3>
            {piles.size === 0 ? (
              <p className="muted">Nothing to grade.</p>
            ) : (
              <Short
                rows={[...piles.values()].map((p) => (
                  <li key={p[0]!.assignmentId}>
                    <a className="row between" href={`#/work/${p[0]!.assignmentId}/${p[0]!.studentId}`}>
                      <span>
                        <strong>{p[0]!.title}</strong>
                        <span className="muted small block">
                          {p[0]!.className} · waiting since {fmtDate(p[0]!.submittedAt).replace(/, [^,]*$/, '')}
                        </span>
                      </span>
                      <span className="count">{p.length}</span>
                    </a>
                  </li>
                ))}
              />
            )}
          </section>
        </div>
        <div>
          <section className="card no-sidebar-only">
            <h3>Your classes</h3>
            <ul className="list">
              {data.classes.map((k) => (
                <li key={k.id}>
                  <a className="row between" href={`#/class/${k.id}`}>
                    <span>
                      <strong>{k.name}</strong>
                      <span className="muted small block">{k.studentCount} students</span>
                    </span>
                    {k.average !== null && <span className="muted small">{pct(k.average)} average</span>}
                  </a>
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <h3>Students to check on</h3>
            {data.atRisk.length === 0 ? (
              <p className="muted">Everyone is on track.</p>
            ) : (
              <Short
                rows={data.atRisk.map((s) => (
                  <li key={`${s.classId}-${s.studentId}`}>
                    <a href={`#/class/${s.classId}/student/${s.studentId}`}>
                      <strong>{s.name}</strong>
                      <span className="muted small block">
                        {s.className} · {words(s)}
                      </span>
                    </a>
                  </li>
                ))}
              />
            )}
            {chats.length > 0 && (
              <details className="fold">
                <summary>
                  {chats.length} tutor {chats.length === 1 ? 'chat' : 'chats'} where a student pushed the rules this week
                </summary>
                <ul className="list">
                  {chats.map((f) => (
                    <li key={f.sessionId}>
                      <a href={`#/class/${f.classId}/live/${f.sessionId}`}>
                        <strong>{f.studentName}</strong>
                        <span className="muted small block">
                          {f.className} · {f.kinds.map((k) => KIND[k] ?? k).join(', ')} · {ago(f.lastAt)}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          {news.some((a) => !a.pinned) && (
            <section className="card">
              <h3>News</h3>
              <ul className="list">
                {news
                  .filter((a) => !a.pinned)
                  .slice(0, 3)
                  .map((a) => (
                    <li key={a.id}>
                      <div className="row between">
                        <strong>{a.title}</strong>
                        <button className="link" aria-label={`Hide ${a.title}`} onClick={() => hide(a.id)}>
                          Hide
                        </button>
                      </div>
                      <div className="small">{a.body}</div>
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
