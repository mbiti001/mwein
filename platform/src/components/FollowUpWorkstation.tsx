"use client";

import { FormEvent, useState } from "react";
import { appointmentClinics } from "@/lib/appointments";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import type { FollowUpData, FollowUpPatient } from "@/lib/follow-ups";

const groups = { appointments: "Missed appointments", referrals: "Referral feedback", specialty: "Specialty reviews", clinical: "Clinical follow-ups" };
type Group = keyof typeof groups;
const day = (date: string) => new Date(date).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const displayDate = (date: string) => new Date(date).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", dateStyle: "medium" });

export default function FollowUpWorkstation({ permissions, onAppointments, onReferral, onRecord }: {
  permissions: string[];
  onAppointments: (patient: FollowUpPatient, appointmentId: string) => void;
  onReferral: (reference: string) => void;
  onRecord: (visitId: string) => void;
}) {
  const { data, error, loading, refresh } = useWorklist<FollowUpData>("/api/follow-ups");
  const [group, setGroup] = useState<Group | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [due, setDue] = useState("ALL");
  const [booking, setBooking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [booked, setBooked] = useState("");
  const canBook = permissions.includes("visit.create");
  async function book(event: FormEvent<HTMLFormElement>, item: FollowUpData["worklists"]["clinical"][number]) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const local = String(form.get("scheduledAt") || "");
    setBusy(true); setBookingError("");
    try {
      await jsonRequest("/api/appointments", { method: "POST", body: JSON.stringify({ patientId: item.patient.id, sourceEncounterId: item.id, clinic: form.get("clinic"), scheduledAt: `${local}:00+03:00`, notes: String(form.get("notes") || "").trim() || undefined }) }, "The follow-up could not be booked");
      setBooked(`Follow-up booked for ${item.patient.fullName} on ${displayDate(`${local}:00+03:00`)}.`);
      setBooking(null);
      await refresh(true);
    } catch (reason) { setBookingError((reason as Error).message); }
    finally { setBusy(false); }
  }
  const rows = data ? [
    ...data.worklists.appointments.map(item => ({ key: `appointment:${item.id}`, group: "appointments" as const, patient: item.patient, date: item.scheduledAt, detail: `${item.clinic} · ${item.status.replaceAll("_", " ")}`, action: permissions.includes("visit.create") ? () => onAppointments(item.patient, item.id) : undefined, actionLabel: "Review appointment" })),
    ...data.worklists.referrals.map(item => ({ key: `referral:${item.id}`, group: "referrals" as const, patient: item.patient, date: item.updatedAt, detail: `${item.referralNumber} · ${item.receivingFacility} · ${item.status}`, action: permissions.includes("encounter.write") && permissions.includes("referral.read") ? () => onReferral(item.referralNumber) : undefined, actionLabel: "Review referral" })),
    ...data.worklists.specialty.map(item => ({ key: `specialty:${item.id}`, group: "specialty" as const, patient: item.patient, date: item.followUpAt, detail: `${item.servicePoint.replaceAll("_", " ")} · ${item.visitNumber}`, action: permissions.includes("clinical.summary.read") ? () => onRecord(item.visitId) : undefined, actionLabel: "Review clinical record" })),
    ...data.worklists.clinical.map(item => ({ key: `clinical:${item.id}`, group: "clinical" as const, patient: item.patient, date: item.followUpAt, detail: `${item.clinic} · ${item.visitNumber} · not yet booked`, action: permissions.includes("clinical.summary.read") ? () => onRecord(item.visitId) : undefined, actionLabel: "Review clinical record", clinical: item })),
  ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.key.localeCompare(b.key)) : [];
  const today = day(data?.generatedAt || new Date().toISOString());
  const shown = rows.filter(row => (group === "ALL" || row.group === group) && (due === "ALL" || (due === "OVERDUE" ? day(row.date) < today : day(row.date) === today)) && `${row.patient.fullName} ${row.patient.patientNumber} ${row.detail}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <header><div><p className="eyebrow">Continuity of care</p><h1>Recall and follow-up worklists</h1><p>Review the original record, confirm what happened, then arrange the next step.</p></div><button className="secondary noPrint" disabled={loading} onClick={() => void refresh()}>Refresh follow-ups</button></header>
    {error && <div className="alert" role="alert">{error} Refresh to try again.</div>}
    {booked && <div className="success" role="status">{booked} It now appears with the clinic's appointments and in missed appointments if the patient does not attend.</div>}
    {loading && <section className="card"><p role="status">Loading follow-up work…</p></section>}
    {data && <>
      <nav className="followUpCategories" aria-label="Follow-up categories"><button aria-pressed={group === "ALL"} onClick={() => setGroup("ALL")}><span>All follow-up work</span><strong>{rows.length}</strong></button>{(Object.keys(groups) as Group[]).map(key => <button key={key} aria-pressed={group === key} onClick={() => setGroup(key)}><span>{groups[key]}</span><strong>{data.worklists[key].length}{data.truncated[key] ? "+" : ""}</strong></button>)}</nav>
      <section className="card"><div className="cardHead"><div><h2>{group === "ALL" ? "Follow-up actions" : groups[group]}</h2><p>Clinical reviews through {displayDate(data.horizon)}. Missed appointments cover the last 90 days; referrals appear after seven days without an update.</p></div></div>
        <div className="queueTools noPrint"><label>Find follow-up work<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Patient, number, clinic or referral" /></label><label>Review dates<select value={due} onChange={event => setDue(event.target.value)}><option value="ALL">All listed dates</option><option value="OVERDUE">Before today</option><option value="TODAY">Today</option></select></label><span role="status">{shown.length} of {rows.length} listed items</span></div>
        {Object.values(data.truncated).some(Boolean) && <p className="alert">This is a limited worklist: up to 100 items per category and the latest 1,000 signed encounters in the last year. Counts describe the records shown, not all facility work.</p>}
        {!!shown.length && <table className="workflowTable followUpTable" role="table">
          <caption>{shown.length} listed items · {group === "ALL" ? "All follow-up work" : groups[group]} · {due === "ALL" ? "All listed dates" : due === "TODAY" ? "Today" : "Before today"}{query.trim() ? ` · Search: ${query.trim()}` : ""}</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Patient</th><th scope="col" role="columnheader">Follow-up / record</th><th scope="col" role="columnheader">Date</th><th scope="col" role="columnheader" className="noPrint">Action</th></tr></thead>
          <tbody role="rowgroup">{shown.map(row => <tr className="followUpRow" role="row" key={row.key}>
            <th scope="row" role="rowheader" data-label="Patient"><strong>{row.patient.fullName}</strong><span className="workflowCellMeta">{row.patient.patientNumber}</span></th>
            <td role="cell" data-label="Follow-up / record"><strong>{groups[row.group]}</strong><span className="workflowCellMeta">{row.detail}</span></td>
            <td role="cell" data-label="Date"><span className="workflowCellMeta">{row.group === "referrals" ? "Last update" : row.group === "appointments" ? "Appointment" : "Review due"}</span><time dateTime={row.date}>{displayDate(row.date)}</time></td>
            <td role="cell" data-label="Action" className="noPrint"><div className="followUpActions">{row.action ? <button type="button" className="secondary" onClick={row.action}>{row.actionLabel}</button> : !("clinical" in row && canBook) && <span className="workflowCellMeta">Review access required</span>}
              {"clinical" in row && row.clinical && canBook && booking !== row.key && <button type="button" disabled={busy} onClick={() => { setBooking(row.key); setBookingError(""); setBooked(""); }}>Book appointment</button>}</div>
              {"clinical" in row && row.clinical && canBook && booking === row.key && <form className="followUpBooking" aria-label={`Book follow-up for ${row.patient.fullName}`} onSubmit={event => void book(event, row.clinical!)}>
                <label>Date and time (EAT) *<input type="datetime-local" name="scheduledAt" required defaultValue={`${day(row.date) < today ? today : day(row.date)}T09:00`} /></label>
                <label>Clinic *<select name="clinic" required defaultValue={(appointmentClinics as readonly string[]).includes(row.clinical.clinic) ? row.clinical.clinic : ""}><option value="" disabled>Select clinic</option>{appointmentClinics.map(clinic => <option key={clinic} value={clinic}>{clinic}</option>)}</select></label>
                <label>Note for the clinic<input name="notes" maxLength={300} placeholder="Optional" /></label>
                {bookingError && <p role="alert">{bookingError}</p>}
                <div className="followUpActions"><button type="submit" disabled={busy}>{busy ? "Booking…" : "Book follow-up"}</button><button type="button" className="secondary" disabled={busy} onClick={() => setBooking(null)}>Cancel</button></div>
                <small>Review date set by the clinician: {displayDate(row.date)}. Confirm the time with the patient.</small>
              </form>}
            </td>
          </tr>)}</tbody>
        </table>}
        {!shown.length && <div className="empty"><strong>{rows.length ? "No follow-ups match these filters" : "No follow-up work in this snapshot"}</strong><p>{rows.length ? "Clear the search or choose another category or date." : "New items appear when appointments are missed, referral feedback is pending or a signed plan includes a review date."}</p>{rows.length > 0 && <button className="secondary" onClick={() => { setQuery(""); setGroup("ALL"); setDue("ALL"); }}>Clear filters</button>}</div>}
        <p className="listHint">Snapshot {new Date(data.generatedAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })} EAT. Opening an item does not contact the patient or mark care completed. Clinical follow-ups leave this list once booked; booked follow-ups that are missed return under missed appointments.</p>
      </section>
    </>}
  </>;
}
