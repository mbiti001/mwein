"use client";

import { FormEvent, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import { DELIVERY_MODES, DELIVERY_PLACES, deliveryModeLabels, deliveryPlaceLabels, EPISODE_OUTCOMES, episodeOutcomeLabels, type EpisodeOutcome, type RegisterView } from "@/lib/anc-episodes";

type Patient = { id: string; patientNumber: string; fullName: string };
type ActiveRow = {
  id: string; patient: Patient; registeredOn: string; estimatedDeliveryDate: string; gestationToday: { weeks: number; days: number } | null;
  gravida: number; para: number; contacts: number; lastContact: string; lastVisitId: string; latestRisk: string | null; nextContact: string | null;
  flags: { highRisk: boolean; overdue: boolean; pastEdd: boolean; noFollowUp: boolean };
};
type ClosedRow = { id: string; patient: Patient; registeredOn: string; estimatedDeliveryDate: string; gravida: number; para: number; outcome: EpisodeOutcome; outcomeDate: string | null; closedOn: string; contacts: number };
type RegisterData = { today: string; view: RegisterView; summary: { active: number; highRisk: number; overdue: number; pastEdd: number }; episodes: ActiveRow[]; closed: ClosedRow[]; truncated: boolean };

const views: { key: RegisterView; label: string; count?: keyof RegisterData["summary"] }[] = [
  { key: "active", label: "Open pregnancies", count: "active" },
  { key: "high-risk", label: "High risk", count: "highRisk" },
  { key: "overdue", label: "Missed next contact", count: "overdue" },
  { key: "past-edd", label: "Past EDD — outcome needed", count: "pastEdd" },
  { key: "closed", label: "Closed (last 12 months)" },
];
const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });
const riskLabel: Record<string, string> = { ROUTINE: "Routine", INCREASED: "Increased", HIGH: "High", EMERGENCY: "Emergency" };

export default function AncRegister({ permissions, onRecord }: { permissions: string[]; onRecord: (visitId: string) => void }) {
  const [view, setView] = useState<RegisterView>("active");
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<EpisodeOutcome>("DELIVERED");
  const [busy, setBusy] = useState(false);
  const [closeError, setCloseError] = useState("");
  const [notice, setNotice] = useState("");
  const { data, error, loading, refresh } = useWorklist<RegisterData>(`/api/anc/register?view=${view}`);
  const canClose = permissions.includes("encounter.write");
  const match = (patient: Patient) => `${patient.fullName} ${patient.patientNumber}`.toLowerCase().includes(query.trim().toLowerCase());

  async function close(event: FormEvent<HTMLFormElement>, row: ActiveRow) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setCloseError("");
    try {
      await jsonRequest(`/api/anc/episodes/${row.id}`, { method: "POST", body: JSON.stringify({
        outcome, outcomeDate: String(form.get("outcomeDate") || "") || undefined, note: String(form.get("note") || "").trim() || undefined,
        delivery: outcome === "DELIVERED" ? {
          mode: form.get("deliveryMode"), place: form.get("deliveryPlace"),
          liveBirths: Number(form.get("liveBirths")), stillbirths: Number(form.get("stillbirths")),
        } : undefined,
      }) }, "The pregnancy outcome could not be saved");
      setNotice(`Outcome recorded for ${row.patient.fullName}: ${episodeOutcomeLabels[outcome].toLowerCase()}. The pregnancy is closed.`);
      setClosing(null);
      await refresh(true);
    } catch (reason) { setCloseError((reason as Error).message); }
    finally { setBusy(false); }
  }

  const active = data?.episodes.filter(row => match(row.patient)) ?? [];
  const closed = data?.closed.filter(row => match(row.patient)) ?? [];
  return <>
    <header><div><p className="eyebrow">Antenatal care</p><h1>ANC register</h1><p>Every open pregnancy, its contacts and what needs follow-up. Risk and next-contact dates are those recorded by the clinician at the latest ANC contact.</p></div><button className="secondary noPrint" disabled={loading} onClick={() => void refresh()}>Refresh register</button></header>
    {error && <div className="alert" role="alert">{error} Refresh to try again.</div>}
    {notice && <div className="success" role="status">{notice}</div>}
    <nav className="followUpCategories ancRegisterViews" aria-label="ANC register views">
      {views.map(item => <button key={item.key} aria-pressed={view === item.key} onClick={() => { setView(item.key); setClosing(null); setNotice(""); }}>
        <span>{item.label}</span>{item.count && <strong>{data ? data.summary[item.count] : "…"}</strong>}
      </button>)}
    </nav>
    <section className="card">
      <div className="cardHead"><div><h2>{views.find(item => item.key === view)!.label}</h2>
        <p>{view === "closed" ? "Pregnancies closed with an outcome in the last 12 months." : "The ANC contact schedule is not configured yet: next-contact dates come from each clinician's follow-up date."}</p></div></div>
      <div className="queueTools noPrint"><label>Find a patient<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or patient number" /></label>
        {data && <span role="status">{view === "closed" ? `${closed.length} of ${data.closed.length}` : `${active.length} of ${data.episodes.length}`} listed</span>}</div>
      {loading && !data && <p role="status">Loading the ANC register…</p>}
      {data?.truncated && <p className="alert">Only the first 200 pregnancies are listed. Narrow the view or search by patient.</p>}
      {data && view !== "closed" && !active.length && <p className="emptyState">No pregnancies in this view.</p>}
      {data && view === "closed" && !closed.length && <p className="emptyState">No pregnancies closed in the last 12 months.</p>}
      {data && view !== "closed" && !!active.length && <table className="workflowTable ancRegisterTable" role="table">
        <caption>{active.length} pregnancies · {views.find(item => item.key === view)!.label}</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Patient</th><th scope="col">Pregnancy</th><th scope="col">Contacts</th><th scope="col">Next contact</th><th scope="col" className="noPrint">Action</th></tr></thead>
        <tbody role="rowgroup">{active.map(row => <tr role="row" key={row.id}>
          <th scope="row" data-label="Patient"><strong>{row.patient.fullName}</strong><span className="workflowCellMeta">{row.patient.patientNumber} · G{row.gravida} P{row.para}</span></th>
          <td data-label="Pregnancy"><strong>EDD {displayDate(row.estimatedDeliveryDate)}</strong>
            <span className="workflowCellMeta">{row.gestationToday ? `${row.gestationToday.weeks} weeks ${row.gestationToday.days} days today` : "Gestation not available"}</span>
            <span className="ancFlags">
              {row.flags.highRisk && <span className="ancFlag danger">{row.latestRisk === "EMERGENCY" ? "High risk (emergency)" : "High risk"}</span>}
              {row.flags.pastEdd && <span className="ancFlag warning">Past EDD</span>}
              {!row.flags.highRisk && row.latestRisk && <span className="ancFlag">Risk: {riskLabel[row.latestRisk] ?? row.latestRisk}</span>}
            </span></td>
          <td data-label="Contacts"><strong>{row.contacts}</strong><span className="workflowCellMeta">Last {displayDate(row.lastContact)} · registered {displayDate(row.registeredOn)}</span></td>
          <td data-label="Next contact">{row.nextContact
            ? <><strong className={row.flags.overdue ? "dangerText" : ""}>{displayDate(row.nextContact)}</strong>{row.flags.overdue && <span className="workflowCellMeta">Missed — contact the client</span>}</>
            : <span className="workflowCellMeta">No follow-up date recorded</span>}</td>
          <td data-label="Action" className="noPrint"><div className="followUpActions">
            {permissions.includes("clinical.summary.read") && <button type="button" className="secondary" onClick={() => onRecord(row.lastVisitId)}>Latest ANC record</button>}
            {canClose && closing !== row.id && <button type="button" className="secondary" onClick={() => { setClosing(row.id); setOutcome("DELIVERED"); setCloseError(""); setNotice(""); }}>Record outcome</button>}
          </div>
            {canClose && closing === row.id && <form className="followUpBooking ancOutcomeForm" aria-label={`Record pregnancy outcome for ${row.patient.fullName}`} onSubmit={event => void close(event, row)}>
              <label>Outcome *<select value={outcome} onChange={event => setOutcome(event.target.value as EpisodeOutcome)}>{EPISODE_OUTCOMES.map(item => <option key={item} value={item}>{episodeOutcomeLabels[item]}</option>)}</select></label>
              {["DELIVERED", "PREGNANCY_LOSS", "TRANSFERRED_OUT"].includes(outcome) && <label>Date of outcome *<input type="date" name="outcomeDate" required max={data.today} /></label>}
              {outcome === "DELIVERED" && <fieldset className="ancDeliveryFields"><legend>Delivery</legend>
                <label>Mode of delivery *<select name="deliveryMode" required defaultValue=""><option value="" disabled>Select mode</option>{DELIVERY_MODES.map(item => <option key={item} value={item}>{deliveryModeLabels[item]}</option>)}</select></label>
                <label>Place of delivery *<select name="deliveryPlace" required defaultValue=""><option value="" disabled>Select place</option>{DELIVERY_PLACES.map(item => <option key={item} value={item}>{deliveryPlaceLabels[item]}</option>)}</select></label>
                <label>Live births *<input type="number" name="liveBirths" required min={0} max={10} step={1} defaultValue={1} inputMode="numeric" /></label>
                <label>Stillbirths *<input type="number" name="stillbirths" required min={0} max={10} step={1} defaultValue={0} inputMode="numeric" /></label>
                <small>Link each baby's own patient record from the Postnatal register after the baby is registered.</small>
              </fieldset>}
              <label>Note{["LOST_TO_FOLLOW_UP", "ENTERED_IN_ERROR"].includes(outcome) ? " *" : ""}<textarea name="note" maxLength={500} minLength={["LOST_TO_FOLLOW_UP", "ENTERED_IN_ERROR"].includes(outcome) ? 10 : undefined} required={["LOST_TO_FOLLOW_UP", "ENTERED_IN_ERROR"].includes(outcome)} placeholder={outcome === "LOST_TO_FOLLOW_UP" ? "Tracing attempts and their result" : outcome === "ENTERED_IN_ERROR" ? "Why this pregnancy record was opened in error" : "Optional"} /></label>
              {closeError && <p role="alert">{closeError}</p>}
              <small>Closing is final. The next ANC assessment for this patient will register a new pregnancy.</small>
              <div className="followUpActions"><button type="submit" disabled={busy}>{busy ? "Saving…" : "Close pregnancy"}</button><button type="button" className="secondary" disabled={busy} onClick={() => setClosing(null)}>Cancel</button></div>
            </form>}
          </td>
        </tr>)}</tbody>
      </table>}
      {data && view === "closed" && !!closed.length && <table className="workflowTable ancRegisterTable" role="table">
        <caption>{closed.length} closed pregnancies</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Patient</th><th scope="col">Outcome</th><th scope="col">Contacts</th><th scope="col">Closed</th></tr></thead>
        <tbody role="rowgroup">{closed.map(row => <tr role="row" key={row.id}>
          <th scope="row" data-label="Patient"><strong>{row.patient.fullName}</strong><span className="workflowCellMeta">{row.patient.patientNumber} · G{row.gravida} P{row.para}</span></th>
          <td data-label="Outcome"><strong>{episodeOutcomeLabels[row.outcome] ?? row.outcome}</strong><span className="workflowCellMeta">{row.outcomeDate ? displayDate(row.outcomeDate) : "No date"} · EDD was {displayDate(row.estimatedDeliveryDate)}</span></td>
          <td data-label="Contacts"><strong>{row.contacts}</strong><span className="workflowCellMeta">Registered {displayDate(row.registeredOn)}</span></td>
          <td data-label="Closed">{displayDate(row.closedOn)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  </>;
}
