import { StudentPortfolioCard } from './Growth';
import { AI_MODE_LABELS, type AiMode } from '../../shared';
import { ago, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Loading, PhoneFold, Table, pct, tone, usePhone } from '../ui';
import { TeacherStudentMap, TeacherStudentProgress } from './Learning';
import { AccommodationsCard } from './Supports';

interface Profile {
  student: { id: string; name: string; email: string; group: string };
  className: string;
  stats: { average: number | null; aiAverage: number | null; missing: number; toReview: number; submitted: number; assigned: number; late: number };
  rows: {
    assignmentId: string;
    title: string;
    kind: string;
    aiMode: AiMode;
    state: string;
    percent: number | null;
    aiScore: number | null;
    needsReview: boolean;
    submittedAt: string | null;
    dueAt: string | null;
    late: boolean;
  }[];
  sessions: { sessionId: string; assignmentTitle: string | null; paused: number; lastAt: string; messageCount: number; flagCount: number }[];
  prev: string | null;
  next: string | null;
}

/** Grades in the order the work was due, with a trend line, so a slide is easy to spot. */
function Trend({ rows }: { rows: Profile['rows'] }) {
  const pts = rows
    .filter((r) => r.percent !== null && !r.needsReview)
    .sort((a, b) => (a.dueAt ?? a.submittedAt ?? '').localeCompare(b.dueAt ?? b.submittedAt ?? ''))
    .map((r) => ({ p: r.percent!, title: r.title }));
  if (pts.length < 2)
    return (
      <div className="card">
        <h3>Trend</h3>
        <p className="muted small">A trend shows once two pieces of work are graded.</p>
      </div>
    );
  const W = 420;
  const H = 120;
  const x = (i: number) => 36 + (i * (W - 56)) / (pts.length - 1);
  const lo = Math.max(0, Math.floor((Math.min(...pts.map((q) => q.p)) - 10) / 10) * 10);
  const y = (p: number) => 10 + ((100 - Math.max(lo, Math.min(100, p))) * (H - 20)) / (100 - lo);
  const n = pts.length;
  const mx = (n - 1) / 2;
  const my = pts.reduce((t, q) => t + q.p, 0) / n;
  const slope = pts.reduce((t, q, i) => t + (i - mx) * (q.p - my), 0) / pts.reduce((t, _, i) => t + (i - mx) ** 2, 0);
  const recent = pts.slice(-3).reduce((t, q) => t + q.p, 0) / Math.min(3, n);
  const earlier = pts.slice(0, -3);
  const before = earlier.length ? earlier.reduce((t, q) => t + q.p, 0) / earlier.length : null;
  const verdict = slope > 1.5 ? { t: 'Improving', tone: 'good' as const } : slope < -1.5 ? { t: 'Slipping', tone: 'bad' as const } : { t: 'Steady', tone: 'plain' as const };
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Trend</h3>
        <Badge tone={verdict.tone}>{verdict.t}</Badge>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="trend" role="img" aria-label={`Grades trend: ${verdict.t}`}>
        {[25, 50, 75, 100].filter((g) => g > lo).map((g) => (
          <g key={g}>
            <line x1={36} x2={W - 8} y1={y(g)} y2={y(g)} className="grid-line" />
            <text x={0} y={y(g) + 4} className="axis">
              {g}
            </text>
          </g>
        ))}
        <line x1={x(0)} x2={x(n - 1)} y1={y(my - slope * mx)} y2={y(my + slope * mx)} className="trend-fit" />
        <polyline points={pts.map((q, i) => `${x(i)},${y(q.p)}`).join(' ')} className="trend-line" />
        {pts.map((q, i) => (
          <circle key={i} cx={x(i)} cy={y(q.p)} r={3.5} className="trend-dot">
            <title>
              {q.title}: {Math.round(q.p)}%
            </title>
          </circle>
        ))}
      </svg>
      <p className="muted small">
        Last {Math.min(3, n)} graded: {pct(recent)}
        {before !== null ? `, compared with ${pct(before)} before` : ''}.
      </p>
    </div>
  );
}

function AttendanceSummary({ classId, studentId }: { classId: string; studentId: string }) {
  const { data } = useLoad<{ days: number; absent: number; late: number; excused: number; recent: { date: string; status: string; note: string }[] }>(`/classes/${classId}/students/${studentId}/attendance`);
  if (!data) return null;
  const rate = data.days ? Math.round(((data.days - data.absent) / data.days) * 100) : null;
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Attendance</h3>
        {rate !== null && <Badge tone={rate >= 95 ? 'good' : rate >= 85 ? 'warn' : 'bad'}>{rate}% here</Badge>}
      </div>
      {data.days === 0 ? (
        <p className="muted small">No attendance taken yet.</p>
      ) : (
        <>
          <p className="small">
            {data.absent} absent · {data.late} late · {data.excused} excused, out of {data.days} classes
          </p>
          <ul className="plain small">
            {data.recent.slice(0, 5).map((r) => (
              <li key={r.date}>
                {new Date(`${r.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: <span className="cap">{r.status}</span>
                {r.note ? ` (${r.note})` : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const STATE: Record<string, { label: string; tone: 'plain' | 'good' | 'warn' | 'bad' | 'info' }> = {
  assigned: { label: 'Not started', tone: 'plain' },
  started: { label: 'In progress', tone: 'warn' },
  submitted: { label: 'Submitted', tone: 'good' },
  missing: { label: 'Overdue', tone: 'bad' },
  excused: { label: 'Excused', tone: 'info' },
};

export function StudentProfilePage({ classId, studentId }: { classId: string; studentId: string }) {
  const phone = usePhone();
  const { data, error } = useLoad<Profile>(`/classes/${classId}/students/${studentId}`);
  if (!data) return <Loading page error={error} />;
  const s = data.stats;
  return (
    <div className="page">
      <div className="row between nowrap crumbs">
        <div className="muted small">
          <a href={`#/class/${classId}/students`}>{data.className}</a> · student
        </div>
        <div className="row">
          <button aria-label="Previous student" disabled={!data.prev} onClick={() => go(`class/${classId}/student/${data.prev}`)}>
            ←<span className="wide-only"> Previous</span>
          </button>
          <button aria-label="Next student" disabled={!data.next} onClick={() => go(`class/${classId}/student/${data.next}`)}>
            <span className="wide-only">Next </span>→
          </button>
        </div>
      </div>
      <h1>{data.student.name}</h1>
      <div className="muted">
        {data.student.email}
        {data.student.group ? ` · group ${data.student.group}` : ''}
      </div>
      <div className="stats four">
        <div className="card stat">
          <div className="muted small">Average</div>
          <div className="mid-num">
            {pct(s.average)}
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">AI-use score</div>
          <div className="mid-num">{s.aiAverage === null ? '–' : Math.round(s.aiAverage)}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Submitted</div>
          <div className="mid-num">
            {s.submitted} / {s.assigned}
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">Overdue</div>
          <div className="mid-num">{s.missing}</div>
          {s.late + s.toReview > 0 && <div className="muted small">{[s.late > 0 && `${s.late} handed in late`, s.toReview > 0 && `${s.toReview} to grade`].filter(Boolean).join(', ')}</div>}
        </div>
      </div>
      <div className="profile-insights">
        <Trend rows={data.rows} />
        <AttendanceSummary classId={classId} studentId={data.student.id} />
      </div>
      <PhoneFold title="Accommodations">
        <AccommodationsCard studentId={data.student.id} classId={classId} className={data.className} />
      </PhoneFold>
      <PhoneFold title="Learning map">
        <TeacherStudentMap classId={classId} studentId={data.student.id} />
      </PhoneFold>
      <PhoneFold title="Points and badges">
        <TeacherStudentProgress classId={classId} studentId={data.student.id} />
      </PhoneFold>
      <h3>Assignments</h3>
      <Table>
        <thead>
          <tr>
            <th>Assignment</th>
            <th className="phone-hide">Due</th>
            <th className="phone-hide">Status</th>
            <th>Grade</th>
            <th className="phone-hide">AI use</th>
            <th className="phone-hide" />
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.assignmentId} className="click" onClick={() => go(`work/${r.assignmentId}/${data.student.id}`)}>
              <td>
                <strong>{r.title}</strong>
                <div className="muted small phone-hide">
                  <span className="cap">{r.kind}</span> · AI: {AI_MODE_LABELS[r.aiMode]}
                </div>
                <span className="phone-only muted">{[r.dueAt && `Due ${fmtDate(r.dueAt)}`, r.aiScore !== null && `AI use ${Math.round(r.aiScore)}`].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="phone-hide">{fmtDate(r.dueAt) || '–'}</td>
              <td className="phone-hide">
                <Badge tone={STATE[r.state]?.tone ?? 'plain'}>{STATE[r.state]?.label ?? r.state}</Badge>
                {r.late && <Badge tone="warn">Late</Badge>}
              </td>
              <td className="main">{r.needsReview ? <Badge tone="warn">To grade</Badge> : r.percent === null ? phone ? <Badge tone={STATE[r.state]?.tone ?? 'plain'}>{STATE[r.state]?.label ?? r.state}</Badge> : '–' : <Badge tone={tone(r.percent)}>{pct(r.percent)}</Badge>}</td>
              <td className="phone-hide">{r.aiScore === null ? '–' : Math.round(r.aiScore)}</td>
              <td className="phone-hide">
                <a href={`#/work/${r.assignmentId}/${data.student.id}`}>Open</a>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <h3>AI tutor chats</h3>
      {data.sessions.length === 0 ? (
        <Empty>No AI chats in this class yet.</Empty>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>Assignment</th>
              <th className="phone-hide">Questions asked</th>
              <th>Flags</th>
              <th className="phone-hide">Last active</th>
            </tr>
          </thead>
          <tbody>
            {data.sessions.map((x) => (
              <tr key={x.sessionId} className="click" onClick={() => go(`class/${classId}/live/${x.sessionId}`)}>
                <td>
                  {x.assignmentTitle ?? 'AI tutor, outside assignments'}
                  <span className="phone-only muted">
                    {x.messageCount} {x.messageCount === 1 ? 'question' : 'questions'} · {ago(x.lastAt)}
                  </span>
                </td>
                <td className="phone-hide">{x.messageCount}</td>
                <td className="main">{x.flagCount ? <Badge tone="bad">{phone ? `${x.flagCount} ${x.flagCount === 1 ? 'flag' : 'flags'}` : x.flagCount}</Badge> : phone ? '' : '–'}</td>
                <td className="phone-hide">{ago(x.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <StudentPortfolioCard studentId={studentId} />
    </div>
  );
}
