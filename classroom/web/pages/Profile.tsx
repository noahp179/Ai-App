import { AI_MODE_LABELS, type AiMode } from '../../shared';
import { ago, fmtDate, go, useLoad } from '../api';
import { Badge, Empty, Err, pct, tone } from '../ui';
import { TeacherStudentMap, TeacherStudentProgress } from './Learning';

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

const STATE: Record<string, { label: string; tone: 'plain' | 'good' | 'warn' | 'bad' | 'info' }> = {
  assigned: { label: 'Assigned', tone: 'plain' },
  started: { label: 'Working', tone: 'warn' },
  submitted: { label: 'Turned in', tone: 'good' },
  missing: { label: 'Missing', tone: 'bad' },
  excused: { label: 'Excused', tone: 'info' },
};

export function StudentProfilePage({ classId, studentId }: { classId: string; studentId: string }) {
  const { data, error } = useLoad<Profile>(`/classes/${classId}/students/${studentId}`);
  if (!data) return <div className="page"><Err msg={error} /></div>;
  const s = data.stats;
  return (
    <div className="page">
      <div className="row between">
        <div className="muted small">
          <a href={`#/class/${classId}/students`}>{data.className}</a> · student
        </div>
        <div className="row">
          <button disabled={!data.prev} onClick={() => go(`class/${classId}/student/${data.prev}`)}>
            ← Previous
          </button>
          <button disabled={!data.next} onClick={() => go(`class/${classId}/student/${data.next}`)}>
            Next →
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
            <Badge tone={tone(s.average)}>{pct(s.average)}</Badge>
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">AI-use score</div>
          <div className="mid-num">{s.aiAverage === null ? '–' : Math.round(s.aiAverage)}</div>
        </div>
        <div className="card stat">
          <div className="muted small">Turned in</div>
          <div className="mid-num">
            {s.submitted} / {s.assigned}
          </div>
        </div>
        <div className="card stat">
          <div className="muted small">Missing · late · to grade</div>
          <div className="mid-num">
            {s.missing} · {s.late} · {s.toReview}
          </div>
        </div>
      </div>
      <TeacherStudentMap classId={classId} studentId={data.student.id} />
      <TeacherStudentProgress classId={classId} studentId={data.student.id} />
      <h3>Assignments</h3>
      <table>
        <thead>
          <tr>
            <th>Assignment</th>
            <th>Due</th>
            <th>Status</th>
            <th>Grade</th>
            <th>AI use</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.assignmentId} className="click" onClick={() => go(`work/${r.assignmentId}/${data.student.id}`)}>
              <td>
                <strong>{r.title}</strong>
                <div className="muted small">
                  <span className="cap">{r.kind}</span> · AI: {AI_MODE_LABELS[r.aiMode]}
                </div>
              </td>
              <td>{fmtDate(r.dueAt) || '–'}</td>
              <td>
                <Badge tone={STATE[r.state]?.tone ?? 'plain'}>{STATE[r.state]?.label ?? r.state}</Badge>
                {r.late && <Badge tone="warn">Late</Badge>}
              </td>
              <td>{r.needsReview ? <Badge tone="warn">To grade</Badge> : r.percent === null ? '–' : <Badge tone={tone(r.percent)}>{pct(r.percent)}</Badge>}</td>
              <td>{r.aiScore === null ? '–' : Math.round(r.aiScore)}</td>
              <td>
                <a href={`#/work/${r.assignmentId}/${data.student.id}`}>Open</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>AI tutor chats</h3>
      {data.sessions.length === 0 ? (
        <Empty>No AI chats in this class yet.</Empty>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Assignment</th>
              <th>Questions asked</th>
              <th>Flags</th>
              <th>Last active</th>
            </tr>
          </thead>
          <tbody>
            {data.sessions.map((x) => (
              <tr key={x.sessionId} className="click" onClick={() => go(`class/${classId}/live/${x.sessionId}`)}>
                <td>{x.assignmentTitle ?? 'Self-study'}</td>
                <td>{x.messageCount}</td>
                <td>{x.flagCount ? <Badge tone="bad">{x.flagCount}</Badge> : '–'}</td>
                <td>{ago(x.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
