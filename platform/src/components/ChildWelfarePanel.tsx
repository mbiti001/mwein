"use client";

import { FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button";
import { jsonRequest } from "@/lib/client-http";
import type { DoseStatus, ImmunizationRow } from "@/lib/care-schedules";
import { ageLabel } from "@/lib/immunization";
import { useWorklist } from "@/lib/use-worklist";

type Dose = {
  id: string; vaccineCode: string; vaccineName: string; doseNumber: number; givenOn: string; givenHere: boolean; batchNumber: string | null; batchExpiry: string | null;
  site: string | null; route: string | null; givenElsewhereAt: string | null; enteredInErrorAt: string | null; errorReason: string | null; recordedBy: string;
};
type Growth = { id: string; visitId: string; measuredOn: string; weightKg: number | null; lengthCm: number | null; muacCm: number | null; headCm: number | null };
type ChildRecord = {
  today: string; patient: { id: string; fullName: string; dateOfBirth: string | null };
  doses: Dose[]; growth: Growth[]; scheduleActive: boolean; schedule: ImmunizationRow[];
};
type DoseTarget = { mode: "here" | "booklet"; row?: ImmunizationRow };

const statusLabel: Record<DoseStatus, string> = { GIVEN: "Given", DUE: "Due", OVERDUE: "Overdue", UPCOMING: "Upcoming", OPTIONAL: "Optional" };
const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const number = (form: FormData, key: string) => { const value = text(form, key); return value === "" ? null : Number(value); };
const doseName = (_code: string, name: string, dose: number) => `${name}${dose === 0 ? " (birth dose)" : ` dose ${dose}`}`;

/**
 * Child Welfare visit (MWEIN_HMIS §7): the child's immunization schedule with what is due, doses
 * given here (batch and expiry) or copied from the health booklet, corrections, and growth.
 */
export function ChildWelfarePanel({ visitId, patientId, readOnly }: { visitId: string; patientId: string; readOnly: boolean }) {
  const record = useWorklist<ChildRecord>(`/api/patients/${patientId}/immunizations`);
  const [target, setTarget] = useState<DoseTarget | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const data = record.data;

  async function run(work: () => Promise<unknown>, success: string) {
    if (busy) return false;
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(success); await record.refresh(true); return true; }
    catch (reason) { setError((reason as Error).message); return false; }
    finally { setBusy(false); }
  }

  async function saveDose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !data) return;
    const form = new FormData(event.currentTarget);
    const row = target.row;
    const vaccine = row
      ? { vaccineCode: row.vaccineCode, vaccineName: row.vaccineName, doseNumber: row.doseNumber, scheduleItemId: row.itemId ?? null }
      : { vaccineCode: text(form, "vaccineCode"), vaccineName: text(form, "vaccineName"), doseNumber: Number(text(form, "doseNumber")) };
    const body = target.mode === "here"
      ? { visitId, givenHere: true, ...vaccine, givenOn: data.today, batchNumber: text(form, "batchNumber"), batchExpiry: text(form, "batchExpiry"), site: text(form, "site") || null, route: text(form, "route") || null }
      : { visitId, givenHere: false, ...vaccine, givenOn: text(form, "givenOn"), givenElsewhereAt: text(form, "givenElsewhereAt") || null };
    const label = doseName(vaccine.vaccineCode, vaccine.vaccineName || vaccine.vaccineCode, vaccine.doseNumber);
    if (await run(() => jsonRequest("/api/immunizations", { method: "POST", body: JSON.stringify(body) }, "The dose could not be recorded"),
      target.mode === "here" ? `${label} recorded as given today.` : `${label} added from the child health booklet.`)) setTarget(null);
  }

  async function voidDose(event: FormEvent<HTMLFormElement>, dose: Dose) {
    event.preventDefault();
    const reason = text(new FormData(event.currentTarget), "reason");
    if (await run(() => jsonRequest(`/api/immunizations/${dose.id}/entered-in-error`, { method: "POST", body: JSON.stringify({ reason }) }, "The dose could not be marked"),
      `${doseName(dose.vaccineCode, dose.vaccineName, dose.doseNumber)} marked entered in error.`)) setVoiding(null);
  }

  async function saveGrowth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { weightKg: number(form, "weightKg"), lengthCm: number(form, "lengthCm"), muacCm: number(form, "muacCm"), headCm: number(form, "headCm") };
    await run(() => jsonRequest(`/api/visits/${visitId}/growth`, { method: "PUT", body: JSON.stringify(body) }, "Growth could not be saved"), "Growth measurements saved for this visit.");
  }

  const thisVisit = data?.growth.find(row => row.visitId === visitId);
  const valid = data?.doses.filter(dose => !dose.enteredInErrorAt) ?? [];
  const voided = data?.doses.filter(dose => dose.enteredInErrorAt) ?? [];
  return <section className="childWelfare" aria-label="Immunization and growth">
    {record.loading && !data && <p role="status">Loading the child's immunization record…</p>}
    {record.error && <div className="alert">{record.error} <button type="button" className="secondary" onClick={() => void record.refresh()}>Retry</button></div>}
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="inlineSaveConfirmation" role="status">✓ {notice}</div>}
    {data && <>
      <div className="card immunizationCard">
        <div className="cardHead"><div>
          <h3>Immunization</h3>
          <p>{data.patient.dateOfBirth ? `Born ${displayDate(data.patient.dateOfBirth)} · ${ageLabel(data.patient.dateOfBirth, data.today)}` : "Date of birth not recorded"}</p>
        </div></div>
        {!data.patient.dateOfBirth && <p className="alert">Record the child&apos;s date of birth in Patient registration before recording vaccines.</p>}
        {!data.scheduleActive && <p className="draftBanner">The immunization schedule is not switched on yet (Administration → Care schedules), so no due dates are shown. Doses can still be recorded.</p>}
        {data.scheduleActive && data.schedule.length > 0 && <div className="tableWrap"><table className="workflowTable immunizationTable">
          <caption>Schedule for {data.patient.fullName}</caption>
          <thead><tr><th scope="col">Vaccine</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col" className="noPrint">Action</th></tr></thead>
          <tbody>{data.schedule.map(row => <tr key={`${row.vaccineCode}:${row.doseNumber}`} className={`dose${row.status}`}>
            <th scope="row" data-label="Vaccine"><strong>{row.label}</strong>{(row.route || row.site) && <span className="workflowCellMeta">{[row.route, row.site].filter(Boolean).join(" · ")}</span>}{row.note && <span className="workflowCellMeta">{row.note}</span>}</th>
            <td data-label="Due">{displayDate(row.dueDate)}</td>
            <td data-label="Status"><span className={`doseStatus ${row.status.toLowerCase()}`}>{statusLabel[row.status]}</span>{row.givenOn && <span className="workflowCellMeta">{displayDate(row.givenOn)}</span>}</td>
            <td data-label="Action" className="noPrint">{!readOnly && row.status !== "GIVEN" && data.patient.dateOfBirth && <div className="followUpActions">
              <button type="button" className={row.status === "DUE" || row.status === "OVERDUE" ? "primary" : "secondary"} aria-label={`Give ${row.label}`} onClick={() => { setTarget({ mode: "here", row }); setError(""); }}>Give dose</button>
              <button type="button" className="secondary" aria-label={`Add ${row.label} from booklet`} onClick={() => { setTarget({ mode: "booklet", row }); setError(""); }}>From booklet</button>
            </div>}</td>
          </tr>)}</tbody>
        </table></div>}
        {!readOnly && data.patient.dateOfBirth && !target && <div className="actions">
          <Button variant="secondary" onClick={() => setTarget({ mode: "booklet" })}>Add from child health booklet</Button>
          {!data.scheduleActive && <Button variant="secondary" onClick={() => setTarget({ mode: "here" })}>Record a dose given today</Button>}
        </div>}
        {target && <form className="doseForm" aria-label={target.mode === "here" ? "Give a dose" : "Add a dose from the booklet"} onSubmit={event => void saveDose(event)}>
          <h4>{target.row ? target.row.label : target.mode === "here" ? "Dose given today" : "Dose from the child health booklet"}{target.mode === "here" ? " — given today" : ""}</h4>
          {!target.row && <div className="formRow">
            <label>Vaccine code *<input name="vaccineCode" required placeholder="For example PENTA" /></label>
            <label>Vaccine *<input name="vaccineName" required placeholder="For example Pentavalent" /></label>
            <label>Dose number *<input name="doseNumber" type="number" min={0} max={20} required /></label>
          </div>}
          {target.mode === "here" ? <div className="formRow">
            <label>Batch / lot number *<input name="batchNumber" required maxLength={60} /></label>
            <label>Batch expiry *<input name="batchExpiry" type="date" required min={data.today} /></label>
            <label>Route<input name="route" defaultValue={target.row?.route ?? ""} /></label>
            <label>Site<input name="site" defaultValue={target.row?.site ?? ""} /></label>
          </div> : <div className="formRow">
            <label>Date given *<input name="givenOn" type="date" required min={data.patient.dateOfBirth ?? undefined} max={data.today} /></label>
            <label>Where given<input name="givenElsewhereAt" maxLength={120} placeholder="Facility name, if known" /></label>
          </div>}
          <div className="actions"><Button type="submit" pending={busy}>{target.mode === "here" ? "Save dose given" : "Save booklet dose"}</Button><Button variant="ghost" onClick={() => setTarget(null)}>Cancel</Button></div>
        </form>}
        <details className="doseHistory" open={!data.scheduleActive && valid.length > 0}>
          <summary>Doses recorded ({valid.length}){voided.length ? ` · ${voided.length} entered in error` : ""}</summary>
          {!valid.length && <p className="emptyState">No doses recorded yet.</p>}
          <ul>{valid.map(dose => <li key={dose.id}>
            <span><strong>{doseName(dose.vaccineCode, dose.vaccineName, dose.doseNumber)}</strong> · {displayDate(dose.givenOn)}
              <small>{dose.givenHere ? `Given here · batch ${dose.batchNumber} (exp ${dose.batchExpiry ? displayDate(dose.batchExpiry) : "?"})` : `From booklet${dose.givenElsewhereAt ? ` · ${dose.givenElsewhereAt}` : ""}`} · {dose.recordedBy}</small></span>
            {!readOnly && voiding !== dose.id && <button type="button" className="secondary" aria-label={`Mark ${doseName(dose.vaccineCode, dose.vaccineName, dose.doseNumber)} entered in error`} onClick={() => setVoiding(dose.id)}>Entered in error</button>}
            {voiding === dose.id && <form className="voidForm" aria-label="Mark entered in error" onSubmit={event => void voidDose(event, dose)}>
              <label>Why is this entry wrong? *<input name="reason" required minLength={5} maxLength={300} /></label>
              <div className="actions"><Button type="submit" variant="danger" pending={busy}>Mark entered in error</Button><Button variant="ghost" onClick={() => setVoiding(null)}>Cancel</Button></div>
            </form>}
          </li>)}
          {voided.map(dose => <li key={dose.id} className="voided"><span><s>{doseName(dose.vaccineCode, dose.vaccineName, dose.doseNumber)} · {displayDate(dose.givenOn)}</s><small>Entered in error: {dose.errorReason}</small></span></li>)}</ul>
        </details>
      </div>

      <div className="card growthCard">
        <div className="cardHead"><div><h3>Growth</h3><p>Measure at every visit. Z-scores are not calculated: WHO growth tables are not loaded.</p></div></div>
        {!readOnly && <form className="growthForm" aria-label="Growth measurements" key={thisVisit?.id ?? "new"} onSubmit={event => void saveGrowth(event)}>
          <div className="formRow">
            <label>Weight (kg)<input name="weightKg" type="number" step="0.01" min={0.3} max={80} defaultValue={thisVisit?.weightKg ?? ""} /></label>
            <label>Length / height (cm)<input name="lengthCm" type="number" step="0.1" min={25} max={180} defaultValue={thisVisit?.lengthCm ?? ""} /></label>
            <label>MUAC (cm)<input name="muacCm" type="number" step="0.1" min={5} max={35} defaultValue={thisVisit?.muacCm ?? ""} /></label>
            <label>Head circumference (cm)<input name="headCm" type="number" step="0.1" min={20} max={65} defaultValue={thisVisit?.headCm ?? ""} /></label>
          </div>
          <div className="actions"><Button type="submit" pending={busy}>{thisVisit ? "Update growth" : "Save growth"}</Button></div>
        </form>}
        {data.growth.length > 0 ? <div className="tableWrap"><table className="workflowTable growthTable">
          <caption>Recent measurements</caption>
          <thead><tr><th scope="col">Date</th><th scope="col">Weight</th><th scope="col">Length</th><th scope="col">MUAC</th><th scope="col">Head</th></tr></thead>
          <tbody>{data.growth.slice(0, 6).map(row => <tr key={row.id}>
            <th scope="row" data-label="Date">{displayDate(row.measuredOn)}</th>
            <td data-label="Weight">{row.weightKg != null ? `${row.weightKg} kg` : "—"}</td>
            <td data-label="Length">{row.lengthCm != null ? `${row.lengthCm} cm` : "—"}</td>
            <td data-label="MUAC">{row.muacCm != null ? `${row.muacCm} cm` : "—"}</td>
            <td data-label="Head">{row.headCm != null ? `${row.headCm} cm` : "—"}</td>
          </tr>)}</tbody>
        </table></div> : <p className="emptyState">No growth measurements yet.</p>}
      </div>
    </>}
  </section>;
}
