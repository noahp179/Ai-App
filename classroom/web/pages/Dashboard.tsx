import type { Me } from '../../shared';
import { ago, fmtDate, useEvents, useLoad } from '../api';
import { Badge, Empty, Err, pct, tone } from '../ui';

interface Dash {
  classes: { id: string; name: string; subject: string; joinCode: string; studentCount: number; average: number | null; aiAverage: number | null; missing: number; toReview: number; late: number }[];
  toReview: { assignmentId: string; title: string; classId: string; className: string; studentId: string; studentName: string; submittedAt: string }[];
  flagged: { sessionId: string; studentId: string; studentName: string; assignmentTitle: string | null; classId: string; className: string; kinds: string[]; count: number; lastAt: string }[];
  atRisk: { studentId: string; name: string; classId: string; className: string; average: number | null; missing: number }[];
  recent: { assignmentId: string; title: string; className: string; studentId: string; studentName: string; submittedAt: string; percent: number | null; late: boolean }[];
}

const KIND: Record<string, string> = {
  answer_seeking: 'asked for answers',
  check_work: 'asked to check work',
  jailbreak: 'tried to break the rules',
  assigned_question: 'pasted a question',
  evaluation_blocked: 'marking blocked',
  off_topic: 'off topic',
  blocked_topic: 'blocked topic',
  answer_leak_blocked: 'answer blocked',
  cap_reached: 'hit the limit',
  safety: 'safety concern',
};

export function TeacherDashboard({ me }: { me: Me }) {
  const { data, error, reload } = useLoad<Dash>('/dashboard');
  useEvents((ev) => (ev === 'submitted' || ev === 'ai.message' || ev === 'safety') && reload());
  if (!data) return <div className="page"><Err msg={error} /></div>;
  return (
    <div className="page">
      <h1>Good {new Date().getHours() < 12 ? 'morning' : 'afternoon'}, {me.name}</h1>
      <p className="muted">Here is what needs you today across your classes.</p>
      <div className="grid cards">
        {data.classes.map((k) => (
          <a key={k.id} className="card class-card" href={`#/class/${k.id}/grades`}>
            <div className="row between">
              <div className="class-name">{k.name}</div>
              <span className="muted small">code {k.joinCode}</span>
            </div>
            <div className="muted small">{k.studentCount} students</div>
            <div className="mini-stats">
              <div>
                <div className="mid-num">{pct(k.average)}</div>
                <div className="muted small">class average</div>
              </div>
              <div>
                <div className="mid-num">{k.aiAverage === null ? '–' : Math.round(k.aiAverage)}</div>
                <div className="muted small">AI-use score</div>
              </div>
            </div>
            <div className="row wrap">
              {k.toReview > 0 && <Badge tone="warn">{k.toReview} to grade</Badge>}
              {k.missing > 0 && <Badge tone="bad">{k.missing} missing</Badge>}
              {k.late > 0 && <Badge>{k.late} late</Badge>}
            </div>
          </a>
        ))}
      </div>
      {data.classes.length === 0 && <Empty>Create your first class below.</Empty>}

      <div className="dash-grid">
        <section className="card">
          <div className="row between">
            <h3>Waiting for you to grade</h3>
            <Badge tone="warn">{data.toReview.length}</Badge>
          </div>
          {data.toReview.length === 0 ? (
            <p className="muted">All caught up.</p>
          ) : (
            <ul className="list">
              {data.toReview.slice(0, 8).map((r) => (
                <li key={`${r.assignmentId}-${r.studentId}`}>
                  <a href={`#/work/${r.assignmentId}/${r.studentId}`}>
                    <strong>{r.studentName}</strong> · {r.title}
                  </a>
                  <div className="muted small">
                    {r.className} · turned in {ago(r.submittedAt)}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {data.toReview.length > 8 && <a className="small" href={`#/work/${data.toReview[0]!.assignmentId}/${data.toReview[0]!.studentId}`}>Start grading, then use Next student →</a>}
        </section>

        <section className="card">
          <div className="row between">
            <h3>Flagged AI chats this week</h3>
            <Badge tone="bad">{data.flagged.length}</Badge>
          </div>
          {data.flagged.length === 0 ? (
            <p className="muted">No flags.</p>
          ) : (
            <ul className="list">
              {data.flagged.slice(0, 8).map((f) => (
                <li key={f.sessionId}>
                  <a href={`#/class/${f.classId}/live/${f.sessionId}`}>
                    <strong>{f.studentName}</strong> · {f.assignmentTitle ?? 'Self-study'}
                  </a>
                  <div className="muted small">
                    {f.className} · {f.kinds.map((k) => KIND[k] ?? k).join(', ')} · {ago(f.lastAt)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="row between">
            <h3>Students who may need help</h3>
            <Badge>{data.atRisk.length}</Badge>
          </div>
          <p className="muted small">Average under 60%, or two or more missing assignments.</p>
          {data.atRisk.length === 0 ? (
            <p className="muted">Everyone is on track.</p>
          ) : (
            <ul className="list">
              {data.atRisk.slice(0, 8).map((s) => (
                <li key={`${s.classId}-${s.studentId}`} className="row between">
                  <a href={`#/class/${s.classId}/student/${s.studentId}`}>
                    <strong>{s.name}</strong> <span className="muted small">· {s.className}</span>
                  </a>
                  <span>
                    <Badge tone={tone(s.average)}>{pct(s.average)}</Badge>
                    {s.missing > 0 && <Badge tone="bad">{s.missing} missing</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <h3>Recently turned in</h3>
          {data.recent.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <ul className="list">
              {data.recent.map((r) => (
                <li key={`${r.assignmentId}-${r.studentId}`} className="row between">
                  <a href={`#/work/${r.assignmentId}/${r.studentId}`}>
                    <strong>{r.studentName}</strong> · {r.title}
                  </a>
                  <span className="muted small">
                    {r.late && <Badge tone="warn">Late</Badge>} {r.percent === null ? <Badge tone="warn">To grade</Badge> : <Badge tone={tone(r.percent)}>{pct(r.percent)}</Badge>} {fmtDate(r.submittedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
