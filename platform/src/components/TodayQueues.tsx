"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { careServiceForClinic } from "@/lib/care-service-points";
import { queuePermissions } from "@/lib/department-modules";
import { servicePoints, type ServicePointCode } from "@/lib/service-points";
import type { TodayRow, summarizeToday } from "@/lib/today-queues";
import { Button } from "./ui/Button";

type Summary = ReturnType<typeof summarizeToday>;
type Today = { generatedAt: string; dayStart: string; truncated: boolean; rows: TodayRow[]; summary: Summary };
export type TodayTarget = "triage" | "consultation" | "servicePoints" | "diagnostics" | "imaging" | "pharmacy" | "billing" | "summaries";

const REFRESH_MS = 30_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });
const wait = (minutes: number) => minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
const stateLabel: Record<TodayRow["state"], string> = { WAITING: "Waiting", IN_PROGRESS: "In progress", DONE: "Done", CANCELLED: "Cancelled" };
const screenFor: Record<ServicePointCode, TodayTarget> = { TRIAGE: "triage", CONSULTATION: "consultation", LABORATORY: "diagnostics", IMAGING: "imaging", PHARMACY: "pharmacy", BILLING: "billing" };

/** Where this user can open the visit: the first live department they work, else the record. */
export function openTarget(row: TodayRow, permissions: readonly string[]): TodayTarget | null {
  for (const code of row.departments) {
    if (!queuePermissions(code, permissions)) continue;
    if (code === "CONSULTATION" && careServiceForClinic(row.clinic)) return "servicePoints";
    return screenFor[code];
  }
  return permissions.includes("clinical.summary.read") ? "summaries" : null;
}

/**
 * Today & Queues: every visit today by department and stage, ordered by clinical priority then
 * wait. Refreshes on its own and says when the data was last confirmed. The waiting-room display
 * shows anonymized tokens only.
 */
export default function TodayQueues({ permissions, onOpen }: { permissions: string[]; onOpen: (target: TodayTarget, visitId: string) => void }) {
  const [data, setData] = useState<Today | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [clinic, setClinic] = useState("ALL");
  const [state, setState] = useState<"LIVE" | TodayRow["state"] | "ALL">("LIVE");
  const [department, setDepartment] = useState<ServicePointCode | "ALL">("ALL");
  const [display, setDisplay] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await jsonRequest<Today>("/api/today", undefined, "Today's queues could not be loaded")); setError(""); }
    catch (reason) { setError((reason as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const clinics = useMemo(() => [...new Set((data?.rows ?? []).map(row => row.clinic))].sort(), [data]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.rows ?? []).filter(row =>
      (clinic === "ALL" || row.clinic === clinic)
      && (department === "ALL" || row.departments.includes(department))
      && (state === "ALL" || (state === "LIVE" ? row.state === "WAITING" || row.state === "IN_PROGRESS" : row.state === state))
      && (!term || `${row.patientName} ${row.patientNumber} ${row.visitNumber} ${row.clinic}`.toLowerCase().includes(term)));
  }, [data, search, clinic, department, state]);

  if (display) {
    const live = (data?.rows ?? []).filter(row => row.state === "WAITING" || row.state === "IN_PROGRESS");
    return (
      <section className="todayDisplay" aria-label="Waiting-room display">
        <header>
          <div><p className="eyebrow">Mwein Medical Services</p><h1>Now serving</h1><p>Listen for your number. Updated {data ? time(data.generatedAt) : "—"}.</p></div>
          <Button variant="secondary" onClick={() => setDisplay(false)}>Exit display</Button>
        </header>
        <div className="todayDisplayGrid">
          {servicePoints.map(point => {
            const here = live.filter(row => row.departments.includes(point.code));
            return (
              <article key={point.code} className="card">
                <h2>{point.label}</h2>
                {here.length ? <ul>{here.map(row => <li key={row.id} className={row.state === "IN_PROGRESS" ? "serving" : undefined}>{row.token}{row.state === "IN_PROGRESS" && <small> · being seen</small>}</li>)}</ul> : <p className="muted">No one waiting</p>}
              </article>
            );
          })}
        </div>
      </section>
    );
  }

  const summary = data?.summary;
  return (
    <>
      <header>
        <div>
          <p className="eyebrow">Facility · {data ? new Date(data.dayStart).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", weekday: "long", day: "numeric", month: "long" }) : "today"}</p>
          <h1>Today &amp; Queues</h1>
          <p>Every visit today and any still open from earlier, by department. Most urgent first, then longest wait.</p>
        </div>
        <div className="todayHeaderActions">
          <Button variant="secondary" onClick={() => setDisplay(true)}>Waiting-room display</Button>
          <Button variant="secondary" onClick={() => void load()} pending={loading} pendingLabel="Refreshing…">Refresh</Button>
        </div>
      </header>
      <p className={`todayFreshness ${error ? "stale" : ""}`} role="status" aria-live="polite">
        {error ? `${error}. ${data ? `Showing data from ${time(data.generatedAt)}.` : ""}` : data ? `Updated ${time(data.generatedAt)} · refreshes every 30 seconds` : "Loading today's visits…"}
      </p>
      {summary && (
        <div className="metrics todayMetrics">
          <article><small>Waiting</small><strong>{summary.waiting}</strong><span>{summary.overdue} overdue</span></article>
          <article><small>Being seen</small><strong>{summary.inProgress}</strong><span>In a department now</span></article>
          <article><small>Done today</small><strong>{summary.done}</strong><span>{summary.referrals} referred out · {summary.cancelled} cancelled</span></article>
          <article><small>Emergencies open</small><strong>{summary.emergencies}</strong><span>Immediate response</span></article>
          <article><small>Investigations pending</small><strong>{summary.pendingInvestigations}</strong><span>Laboratory and imaging orders</span></article>
        </div>
      )}
      {summary && (
        <div className="flowDepartments todayDepartments" role="group" aria-label="Filter by department">
          <button type="button" className="flowDepartment" aria-pressed={department === "ALL"} onClick={() => setDepartment("ALL")}><span>All departments</span><strong>{summary.waiting + summary.inProgress}</strong></button>
          {summary.departments.map(item => (
            <button type="button" key={item.code} className="flowDepartment" aria-pressed={department === item.code} onClick={() => setDepartment(item.code)}>
              <span>{item.label}</span><strong>{item.waiting}</strong>
              <small>{item.inProgress} being seen{item.longestWait ? ` · longest ${wait(item.longestWait)}` : ""}</small>
            </button>
          ))}
        </div>
      )}
      <section className="card">
        <div className="queueTools todayTools">
          <label>Find a patient<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, patient number or visit" /></label>
          <label>Clinic<select value={clinic} onChange={event => setClinic(event.target.value)}><option value="ALL">All clinics</option>{clinics.map(name => <option key={name}>{name}</option>)}</select></label>
          <label>Status<select value={state} onChange={event => setState(event.target.value as typeof state)}>
            <option value="LIVE">Waiting or being seen</option><option value="WAITING">Waiting</option><option value="IN_PROGRESS">Being seen</option>
            <option value="DONE">Done</option><option value="CANCELLED">Cancelled</option><option value="ALL">All today</option>
          </select></label>
          <span role="status">{rows.length} of {data?.rows.length ?? 0} visits</span>
        </div>
        {data?.truncated && <p className="alert" role="status">Showing the latest 300 visits. Use the filters or the reports for more.</p>}
        {!data && !error ? <p className="muted">Loading…</p> : rows.length === 0 ? (
          <div className="empty"><strong>{data?.rows.length ? "No matching visits" : "No visits yet today"}</strong><p>{data?.rows.length ? "Change the filters to see more." : "New check-ins appear here automatically."}</p></div>
        ) : (
          <table className="todayTable">
            <caption className="visuallyHidden">Today&apos;s visits</caption>
            <thead><tr><th scope="col">Patient</th><th scope="col">Clinic · purpose</th><th scope="col">Acuity</th><th scope="col">Arrived · wait</th><th scope="col">Stage</th><th scope="col">Clinician</th><th scope="col">Next action</th><th scope="col"><span className="visuallyHidden">Open</span></th></tr></thead>
            <tbody>
              {rows.map(row => {
                const target = openTarget(row, permissions);
                return (
                  <tr key={row.id} className={`${row.priority.toLowerCase()} ${row.overdue ? "overdue" : ""}`}>
                    <th scope="row" data-label="Patient"><strong>{row.patientName}</strong><small>{row.patientNumber} · {row.visitNumber}</small></th>
                    <td data-label="Clinic · purpose">{row.clinic}<small>{row.purpose}</small></td>
                    <td data-label="Acuity"><span className={`acuity ${row.priority.toLowerCase()}`}>{row.priority.toLowerCase()}</span></td>
                    <td data-label="Arrived · wait">{time(row.arrivedAt)}{row.state === "WAITING" || row.state === "IN_PROGRESS" ? <small>{row.overdue ? "Overdue · " : ""}{row.state === "IN_PROGRESS" ? "being seen" : `waiting ${wait(row.waitMinutes)}`}</small> : null}</td>
                    <td data-label="Stage">{stateLabel[row.state]}<small>{row.stage}{row.pendingInvestigations ? ` · ${row.pendingInvestigations} result${row.pendingInvestigations === 1 ? "" : "s"} pending` : ""}</small></td>
                    <td data-label="Clinician">{row.clinician ?? <span className="muted">Not yet</span>}</td>
                    <td data-label="Next action">{row.nextAction}</td>
                    <td>{target ? <Button variant="secondary" onClick={() => onOpen(target, row.id)} aria-label={`Open ${row.patientName}`}>Open</Button> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
