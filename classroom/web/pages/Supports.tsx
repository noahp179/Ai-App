import { useEffect, useState } from "react";
import type { Accommodation, FocusSummary } from "../../shared";
import { api, fmtDate, useEvents, useLoad } from "../api";
import { Badge, Err, Field, useAction } from "../ui";

const secs = (ms: number) =>
  ms < 60_000
    ? `${Math.round(ms / 1000)} s`
    : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
const KIND: Record<FocusSummary["events"][number]["kind"], string> = {
  left: "Left the test",
  exit_fullscreen: "Exited full screen",
  returned: "Came back",
};

/** Teacher's view of one student's full-screen record on one test, live. */
export function FocusCard({
  assignmentId,
  studentId,
}: {
  assignmentId: string;
  studentId: string;
}) {
  const { data, reload } = useLoad<FocusSummary>(
    `/assignments/${assignmentId}/focus?student=${studentId}`,
  );
  useEvents((ev, d) => ev === "focus" && d.studentId === studentId && reload());
  if (!data) return null;
  const n = data.left + data.exitedFullscreen;
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Full-screen mode</h3>
        <Badge tone={n === 0 ? "good" : n >= 3 ? "bad" : "warn"}>
          {n === 0
            ? "Stayed in the test"
            : `Left ${n} time${n === 1 ? "" : "s"}`}
        </Badge>
      </div>
      {n > 0 && (
        <>
          <p className="small">
            Away for {secs(data.awayMs)} in total. Leaving can be innocent (a
            notification, a dropped connection), so talk to the student before
            deciding anything.
          </p>
          <ul className="plain small focus-log">
            {data.events.map((e, i) => (
              <li key={i}>
                {fmtDate(e.at)}: {KIND[e.kind]}
                {e.kind === "returned" ? ` after ${secs(e.awayMs)}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Times each student left a full-screen test, for the results table. Updates live. */
export function useFocusCounts(
  assignmentId: string,
  on: boolean,
): Map<string, number> {
  const { data, reload } = useLoad<
    { studentId: string; left: number; exitedFullscreen: number }[]
  >(on ? `/assignments/${assignmentId}/focus` : null);
  useEvents(
    (ev, d) => ev === "focus" && d.assignmentId === assignmentId && reload(),
  );
  return new Map(
    (data ?? []).map((r) => [r.studentId, r.left + r.exitedFullscreen]),
  );
}

type ClassAcc = Accommodation & { studentId: string; name: string };
/** Who has supports in a class, keyed by student. */
export function useClassAccommodations(
  classId: string | null,
): Map<string, ClassAcc> {
  const { data } = useLoad<ClassAcc[]>(
    classId ? `/classes/${classId}/accommodations` : null,
  );
  return new Map((data ?? []).map((r) => [r.studentId, r]));
}

export const describeAcc = (a: Accommodation) =>
  [
    a.extraTimePct ? `${a.extraTimePct}% extra time` : "",
    a.extraDays
      ? `${a.extraDays} extra day${a.extraDays === 1 ? "" : "s"} on due dates`
      : "",
    a.fewerChoices ? "fewer multiple-choice options" : "",
    a.tutorExtra ? "double tutor messages" : "",
  ]
    .filter(Boolean)
    .join(", ");

/** The list a substitute or co-teacher needs: who has supports, and what they are. */
export function AccommodationList({ classId }: { classId: string }) {
  const { data } = useLoad<ClassAcc[]>(`/classes/${classId}/accommodations`);
  if (!data?.length) return null;
  return (
    <div className="card">
      <h3>Students with accommodations</h3>
      <ul className="plain">
        {data.map((r) => (
          <li key={r.studentId} className="acc-item">
            <strong>{r.name}</strong>: {describeAcc(r) || "see notes"}
            {r.notes && <div className="muted small">{r.notes}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Set a student's supports once; every assignment applies them automatically. */
export function AccommodationsCard({
  studentId,
  classId,
  className,
}: {
  studentId: string;
  classId: string;
  className: string;
}) {
  const list = useLoad<Accommodation[]>(
    `/students/${studentId}/accommodations`,
  );
  const [scope, setScope] = useState<"" | string>("");
  const [f, setF] = useState({
    extraTimePct: 0,
    extraDays: 0,
    fewerChoices: false,
    tutorExtra: false,
    notes: "",
  });
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    const cur = (list.data ?? []).find((x) => x.classId === scope);
    setF(
      cur
        ? {
            extraTimePct: cur.extraTimePct,
            extraDays: cur.extraDays,
            fewerChoices: cur.fewerChoices,
            tutorExtra: cur.tutorExtra,
            notes: cur.notes,
          }
        : {
            extraTimePct: 0,
            extraDays: 0,
            fewerChoices: false,
            tutorExtra: false,
            notes: "",
          },
    );
  }, [list.data, scope]);
  const has = (list.data ?? []).length > 0;
  return (
    <div className="card">
      <div className="row between">
        <h3 className="no-margin">Accommodations</h3>
        {has ? (
          <Badge tone="info">
            {(list.data ?? [])
              .map((x) => (x.classId ? className : "All classes"))
              .join(" · ")}
          </Badge>
        ) : (
          <span className="muted small">None set</span>
        )}
      </div>
      <p className="muted small">
        Set these once, for example from an IEP. Every assignment applies them
        on its own, and substitutes see them.
      </p>
      <div className="row acc-scope">
        <label className="check">
          <input
            type="radio"
            checked={scope === ""}
            onChange={() => setScope("")}
          />{" "}
          All classes
        </label>
        <label className="check">
          <input
            type="radio"
            checked={scope === classId}
            onChange={() => setScope(classId)}
          />{" "}
          Only {className}
        </label>
      </div>
      <div className="acc-grid">
        <Field label="Extra time on timed work">
          <select
            value={f.extraTimePct}
            onChange={(e) =>
              setF({ ...f, extraTimePct: Number(e.target.value) })
            }
          >
            {[0, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n
                  ? `${n}% more (${n === 100 ? "double" : n === 50 ? "time and a half" : "a quarter more"})`
                  : "None"}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Extra days on due dates">
          <input
            type="number"
            min={0}
            max={14}
            value={f.extraDays}
            onChange={(e) => setF({ ...f, extraDays: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="acc-checks">
        <label className="check">
          <input
            type="checkbox"
            checked={f.fewerChoices}
            onChange={(e) => setF({ ...f, fewerChoices: e.target.checked })}
          />{" "}
          Fewer multiple-choice options (one wrong option removed)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={f.tutorExtra}
            onChange={(e) => setF({ ...f, tutorExtra: e.target.checked })}
          />{" "}
          Double the AI tutor message limit
        </label>
      </div>
      <Field label="Notes for teachers and substitutes">
        <textarea
          rows={2}
          placeholder="e.g. Writes tests in the resource room. Allowed a calculator."
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      <Err msg={a.error} />
      <div className="row">
        <button
          className="primary"
          disabled={a.busy}
          onClick={() =>
            a.run(async () => {
              await api("PUT", `/students/${studentId}/accommodations`, {
                classId: scope,
                ...f,
              });
              setSaved(true);
              list.reload();
            })
          }
        >
          Save accommodations
        </button>
        {saved && (
          <span className="ok small">Saved. Open work has been updated.</span>
        )}
      </div>
    </div>
  );
}
