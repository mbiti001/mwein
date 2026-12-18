"use client";

import { useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import { deliveryModeLabels, deliveryPlaceLabels, type DeliveryMode, type DeliveryPlace } from "@/lib/anc-episodes";

type Person = { id: string; patientNumber: string; fullName: string };
type DeliveryRow = {
  id: string; source?: string; mother: Person; deliveryDate: string; daysSinceDelivery: number; deliveryMode: string | null; deliveryPlace: string | null;
  liveBirths: number | null; stillbirths: number | null; newborns: Person[]; babiesToLink: number;
  pncContacts: number; lastContact: string | null; nextContact: string | null; overdue: boolean;
  nextScheduled?: { label: string; dueDate: string; overdue: boolean } | null;
};
type VisitRow = {
  id: string; visitId: string; visitNumber: string; date: string; patient: Person; reviewType: string; deliveryDate: string | null;
  deliverySource: "LINKED" | "RECORDED_AT_VISIT" | null; daysPostpartum: number | null; mother: Person | null; riskLevel: string | null; nextContact: string | null;
};
type RegisterData = { today: string; view: "deliveries" | "visits"; scheduleActive?: boolean; summary: { deliveries: number; babiesToLink: number; noPncContact: number; overdue: number }; deliveries: DeliveryRow[]; visits: VisitRow[]; truncated: boolean };
type SearchPatient = Person & { dateOfBirth?: string | null; sexAtBirth?: string };

const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });
const riskLabel: Record<string, string> = { ROUTINE: "Routine", INCREASED: "Increased", HIGH: "High", EMERGENCY: "Emergency" };

export default function PncRegister({ permissions, onRecord }: { permissions: string[]; onRecord: (visitId: string) => void }) {
  const [view, setView] = useState<"deliveries" | "visits">("deliveries");
  const [query, setQuery] = useState("");
  const [linking, setLinking] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const { data, error, loading, refresh } = useWorklist<RegisterData>(`/api/pnc/register?view=${view}`);
  const canLink = permissions.includes("encounter.write") && permissions.includes("patient.read");
  const match = (...people: (Person | null)[]) => people.some(person => person && `${person.fullName} ${person.patientNumber}`.toLowerCase().includes(query.trim().toLowerCase()));
  const deliveries = data?.deliveries.filter(row => match(row.mother, ...row.newborns)) ?? [];
  const visits = data?.visits.filter(row => match(row.patient, row.mother)) ?? [];
  return <>
    <header><div><p className="eyebrow">Postnatal care</p><h1>Postnatal register</h1><p>Deliveries recorded here, the babies linked to each, and every postnatal attendance. Mother and baby keep separate records.</p></div><button className="secondary noPrint" disabled={loading} onClick={() => void refresh()}>Refresh register</button></header>
    {error && <div className="alert" role="alert">{error} Refresh to try again.</div>}
    {notice && <div className="success" role="status">{notice}</div>}
    <nav className="followUpCategories ancRegisterViews" aria-label="Postnatal register views">
      <button aria-pressed={view === "deliveries"} onClick={() => { setView("deliveries"); setLinking(null); setNotice(""); }}><span>Deliveries (last 12 months)</span><strong>{data ? data.summary.deliveries : "…"}</strong></button>
      <button aria-pressed={view === "visits"} onClick={() => { setView("visits"); setLinking(null); setNotice(""); }}><span>Postnatal attendances</span></button>
      {data && <div className="pncSummaryNote"><span>Babies to link</span><strong>{data.summary.babiesToLink}</strong></div>}
      {data && <div className="pncSummaryNote"><span>No postnatal contact yet</span><strong>{data.summary.noPncContact}</strong></div>}
      {data && <div className="pncSummaryNote"><span>Missed next contact</span><strong>{data.summary.overdue}</strong></div>}
    </nav>
    <section className="card">
      <div className="cardHead"><div><h2>{view === "deliveries" ? "Deliveries" : "Postnatal attendances"}</h2>
        <p>{data?.scheduleActive ? "Next-contact dates come from each clinician's follow-up date; the scheduled contact comes from the postnatal schedule switched on in Administration." : "The postnatal contact schedule is not switched on yet (Administration → Care schedules): next-contact dates come from each clinician's follow-up date."}</p></div></div>
      <div className="queueTools noPrint"><label>Find a mother or baby<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or patient number" /></label>
        {data && <span role="status">{view === "deliveries" ? `${deliveries.length} of ${data.deliveries.length}` : `${visits.length} of ${data.visits.length}`} listed</span>}</div>
      {loading && !data && <p role="status">Loading the postnatal register…</p>}
      {data?.truncated && <p className="alert">Only the latest 200 entries are listed. Search by patient to narrow the list.</p>}
      {data && view === "deliveries" && !deliveries.length && <p className="emptyState">No deliveries recorded in the last 12 months. Deliveries are recorded when an ANC pregnancy is closed as delivered.</p>}
      {data && view === "visits" && !visits.length && <p className="emptyState">No postnatal attendances in the last 12 months.</p>}
      {data && view === "deliveries" && !!deliveries.length && <table className="workflowTable ancRegisterTable" role="table">
        <caption>{deliveries.length} deliveries</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Mother</th><th scope="col">Delivery</th><th scope="col">Babies</th><th scope="col">Postnatal contacts</th><th scope="col" className="noPrint">Action</th></tr></thead>
        <tbody role="rowgroup">{deliveries.map(row => <tr role="row" key={row.id}>
          <th scope="row" data-label="Mother"><strong>{row.mother.fullName}</strong><span className="workflowCellMeta">{row.mother.patientNumber}</span></th>
          <td data-label="Delivery"><strong>{displayDate(row.deliveryDate)}</strong>
            {row.source === "DELIVERY_RECORD" && <span className="workflowCellMeta">Recorded at a postnatal visit (no ANC here)</span>}
            <span className="workflowCellMeta">Day {row.daysSinceDelivery} · {row.deliveryMode ? deliveryModeLabels[row.deliveryMode as DeliveryMode] ?? row.deliveryMode : "Mode not recorded"}{row.deliveryPlace ? ` · ${deliveryPlaceLabels[row.deliveryPlace as DeliveryPlace] ?? row.deliveryPlace}` : ""}</span></td>
          <td data-label="Babies"><strong>{row.liveBirths ?? "?"} live{row.stillbirths ? ` · ${row.stillbirths} stillbirth${row.stillbirths === 1 ? "" : "s"}` : ""}</strong>
            {row.newborns.map(baby => <span className="workflowCellMeta" key={baby.id}>{baby.fullName} · {baby.patientNumber}</span>)}
            {row.babiesToLink > 0 && <span className="ancFlags"><span className="ancFlag warning">{row.babiesToLink} to link</span></span>}</td>
          <td data-label="Postnatal contacts"><strong>{row.pncContacts}</strong>
            <span className="workflowCellMeta">{row.lastContact ? `Last ${displayDate(row.lastContact)}` : "No postnatal contact yet"}</span>
            {row.nextContact && <span className={`workflowCellMeta ${row.overdue ? "dangerText" : ""}`}>Next {displayDate(row.nextContact)}{row.overdue ? " — missed" : ""}</span>}
            {row.nextScheduled && <span className={`workflowCellMeta scheduledContact ${row.nextScheduled.overdue ? "dangerText" : ""}`}>Scheduled: {row.nextScheduled.label} · {displayDate(row.nextScheduled.dueDate)}{row.nextScheduled.overdue ? " — window passed" : ""}</span>}</td>
          <td data-label="Action" className="noPrint">
            {canLink && row.babiesToLink > 0 && linking !== row.id && <button type="button" className="secondary" onClick={() => { setLinking(row.id); setNotice(""); }}>Link baby's record</button>}
            {canLink && linking === row.id && <LinkNewborn delivery={row} onCancel={() => setLinking(null)} onLinked={async baby => { setLinking(null); setNotice(`${baby.fullName} is linked to ${row.mother.fullName}'s delivery of ${displayDate(row.deliveryDate)}.`); await refresh(true); }} />}
          </td>
        </tr>)}</tbody>
      </table>}
      {data && view === "visits" && !!visits.length && <table className="workflowTable ancRegisterTable" role="table">
        <caption>{visits.length} postnatal attendances</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Date</th><th scope="col">Patient</th><th scope="col">Delivery</th><th scope="col">Risk and next contact</th><th scope="col" className="noPrint">Action</th></tr></thead>
        <tbody role="rowgroup">{visits.map(row => <tr role="row" key={row.id}>
          <td data-label="Date"><strong>{displayDate(row.date)}</strong><span className="workflowCellMeta">{row.visitNumber}</span></td>
          <th scope="row" data-label="Patient"><strong>{row.patient.fullName}</strong><span className="workflowCellMeta">{row.patient.patientNumber} · {row.reviewType}</span>{row.mother && <span className="workflowCellMeta">Mother: {row.mother.fullName}</span>}</th>
          <td data-label="Delivery">{row.deliveryDate
            ? <><strong>{displayDate(row.deliveryDate)}</strong><span className="workflowCellMeta">Day {row.daysPostpartum} at this visit · {row.deliverySource === "LINKED" ? "linked delivery" : "date recorded at the visit"}</span></>
            : <span className="workflowCellMeta">Delivery date not recorded</span>}</td>
          <td data-label="Risk and next contact"><strong>{row.riskLevel ? riskLabel[row.riskLevel] ?? row.riskLevel : "Not graded"}</strong><span className="workflowCellMeta">{row.nextContact ? `Next ${displayDate(row.nextContact)}` : "No follow-up date"}</span></td>
          <td data-label="Action" className="noPrint">{permissions.includes("clinical.summary.read") && <button type="button" className="secondary" onClick={() => onRecord(row.visitId)}>Visit record</button>}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  </>;
}

function LinkNewborn({ delivery, onCancel, onLinked }: { delivery: DeliveryRow; onCancel: () => void; onLinked: (baby: Person) => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = useWorklist<{ patients: SearchPatient[] }>(query.trim().length >= 2 ? `/api/patients?q=${encodeURIComponent(query.trim())}` : null, 0, 250);
  const linked = new Set([delivery.mother.id, ...delivery.newborns.map(baby => baby.id)]);
  async function link(baby: SearchPatient) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/anc/episodes/${delivery.id}/newborns`, { method: "POST", body: JSON.stringify({ newbornPatientId: baby.id }) }, "The baby's record could not be linked");
      await onLinked(baby);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="pncLinkForm" role="group" aria-label={`Link a baby to ${delivery.mother.fullName}'s delivery`}>
    <label>Find the baby's patient record<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Baby's name or patient number" autoFocus /></label>
    <small>Register the baby first if it has no record. Its date of birth must match the delivery date ({displayDate(delivery.deliveryDate)}).</small>
    {search.loading && <small role="status">Searching…</small>}
    {search.data && <div className="pncLinkResults">{search.data.patients.filter(patient => !linked.has(patient.id)).slice(0, 6).map(patient =>
      <button type="button" className="secondary" key={patient.id} disabled={busy} onClick={() => void link(patient)}>Link {patient.fullName} · {patient.patientNumber}{patient.dateOfBirth ? ` · born ${displayDate(patient.dateOfBirth.slice(0, 10))}` : ""}</button>)}
      {!search.data.patients.filter(patient => !linked.has(patient.id)).length && <small>No matching record.</small>}</div>}
    {error && <p role="alert" className="dangerText">{error}</p>}
    <div className="followUpActions"><button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </div>;
}
