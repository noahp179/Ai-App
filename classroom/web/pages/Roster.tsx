import { useRef, useState } from 'react';
import { api } from '../api';
import { Badge, Err, Table, useAction, students } from '../ui';

type Row = { line: number; name: string; email: string; group: string; error: string | null; status: 'error' | 'already' | 'enroll' | 'new'; password: string | null };

const SAMPLE = 'name,email,group\nJordan Lee,jordan.lee@students.demo.ca,Period 2\nPriya Shah,priya.shah@students.demo.ca,Period 2';

/** Paste or upload a class list (CSV from the school's student system), preview it, then add everyone at once. */
export function RosterImport({ classId, onDone }: { classId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [applied, setApplied] = useState(false);
  const [confirm13, setConfirm13] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const a = useAction();
  const preview = (text = csv) =>
    a.run(async () => {
      const out = await api<{ rows: Row[] }>('POST', `/classes/${classId}/roster/import`, { csv: text });
      setRows(out.rows);
      setApplied(false);
    });
  if (!open)
    return (
      <button onClick={() => setOpen(true)}>Import a class list</button>
    );
  const count = (s: Row['status']) => rows?.filter((r) => r.status === s).length ?? 0;
  return (
    <div className="card roster-import">
      <div className="row between">
        <h3 className="no-margin">Import a class list</h3>
        <button className="link" onClick={() => { setOpen(false); setRows(null); setCsv(''); }}>
          Close
        </button>
      </div>
      {!applied && (
        <>
          <p className="muted small">
            Paste the list from your school's student system, or upload the CSV file. Each line needs a name and an email; a group or period is optional. Students sign in with their school Google or Microsoft account, or with the temporary password shown after import.
          </p>
          <textarea aria-label="Class list" rows={6} placeholder={SAMPLE} value={csv} onChange={(e) => { setCsv(e.target.value); setRows(null); }} />
          <div className="row">
            <button className="primary" disabled={!csv.trim() || a.busy} onClick={() => preview()}>
              Check the list
            </button>
            <button onClick={() => file.current?.click()}>Upload CSV</button>
            <input
              ref={file}
              type="file"
              accept=".csv,text/csv,text/plain"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const text = await f.text();
                setCsv(text);
                void preview(text);
                e.target.value = '';
              }}
            />
          </div>
        </>
      )}
      <Err msg={a.error} />
      {rows && (
        <>
          <div className="row wrap status-row">
            {count('new') > 0 && <Badge tone="good">{count('new')} new {count('new') === 1 ? 'account' : 'accounts'}</Badge>}
            {count('enroll') > 0 && <Badge tone="info">{count('enroll')} existing students to add</Badge>}
            {count('already') > 0 && <Badge>{count('already')} already in this class</Badge>}
            {count('error') > 0 && <Badge tone="bad">{count('error')} {count('error') === 1 ? 'line' : 'lines'} to fix</Badge>}
          </div>
          <div className="table-wrap">
            <Table className="compact">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Group</th>
                  <th>{applied ? 'Result' : 'What will happen'}</th>
                  {applied && <th>Temporary password</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.status === 'error' ? 'row-error' : ''}>
                    <td className="muted">{r.line}</td>
                    <td>{r.name || <span className="muted">–</span>}</td>
                    <td>{r.email || <span className="muted">–</span>}</td>
                    <td>{r.group || <span className="muted">–</span>}</td>
                    <td>
                      {r.status === 'error' ? (
                        <span className="error small">{r.error}</span>
                      ) : r.status === 'new' ? (
                        <Badge tone="good">{applied ? 'Account made and added' : 'New account'}</Badge>
                      ) : r.status === 'enroll' ? (
                        <Badge tone="info">{applied ? 'Added' : 'Add existing student'}</Badge>
                      ) : (
                        <Badge>Already in class</Badge>
                      )}
                    </td>
                    {applied && <td>{r.password ? <code className="code">{r.password}</code> : <span className="muted">–</span>}</td>}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {applied ? (
            <p className="ok small">Done. Give each new student their temporary password, or they can use Sign in with Google or Microsoft. This is the only time the passwords are shown.</p>
          ) : (
            <>
              <label className="check">
                <input type="checkbox" checked={confirm13} onChange={(e) => setConfirm13(e.target.checked)} /> Every student on this list is 13 or older
              </label>
              <div className="row">
                <button
                  className="primary"
                  disabled={a.busy || !confirm13 || count('new') + count('enroll') === 0}
                  onClick={() =>
                    a.run(async () => {
                      const out = await api<{ rows: Row[] }>('POST', `/classes/${classId}/roster/import`, { csv, apply: true, confirm13: true });
                      setRows(out.rows);
                      setApplied(true);
                      onDone();
                    })
                  }
                >
                  Add {students(count('new') + count('enroll'))}
                </button>
                {count('error') > 0 && <span className="muted small">Lines with a problem are skipped.</span>}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
