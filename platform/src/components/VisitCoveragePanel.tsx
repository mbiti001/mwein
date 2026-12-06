"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { patientShareReasonLabels, patientShareReasons, type InvoiceSplit, type PatientShareReason } from "@/lib/payer-coverage";
import PayerCoverageFields, { coverageFromForm } from "@/components/PayerCoverageFields";
import { Button } from "@/components/ui/Button";

export type VisitCoverageView = {
  visitId: string;
  mode: "CASH" | "SHA" | "PRIVATE_INSURER" | "EMPLOYER";
  coverage: null | {
    id: string; memberNumber: string; shaFund: string | null; schemeName: string | null; eligibilityStatus: string;
    eligibilityReference: string | null; preauthorisationReference: string | null; relationshipToPrincipal: string | null;
    payer: { id: string; code: string; name: string; type: "SHA" | "PRIVATE_INSURER" | "EMPLOYER" };
  };
  history: { id: string; payer: { name: string }; endedAt: string | null; endReason: string | null }[];
  split: InvoiceSplit | null;
};

type Line = { id: string; description: string; quantity: unknown; unitPrice: unknown };

const eligibilityLabel: Record<string, string> = { NOT_CHECKED: "Not yet checked", PENDING: "Check in progress", VERIFIED_BY_STAFF: "Confirmed by the payer", NOT_ELIGIBLE: "Payer reports not eligible" };
const modeLabel = { CASH: "Cash / self-pay", SHA: "SHA", PRIVATE_INSURER: "Private insurer", EMPLOYER: "Employer scheme" } as const;
const money = (value: number, currency = "KES") => `${currency} ${value.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Shows who pays for a visit and lets billing staff split each service between the payer
 * and the patient (co-payment, top-up, or a service outside cover) before payment or claim.
 */
export default function VisitCoveragePanel({ visitId, invoiceId, lines, currency, shaNumber, canWrite, onLoaded }: {
  visitId: string;
  invoiceId: string;
  lines: Line[];
  currency: string;
  shaNumber?: string | null;
  canWrite: boolean;
  onLoaded: (view: VisitCoverageView | null) => void;
}) {
  const [view, setView] = useState<VisitCoverageView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, { mode: "PAYER" | "PATIENT_PART" | "PATIENT_ALL"; amount: string; reason: string; note: string }>>({});

  const load = useCallback(async () => {
    try {
      const data = await jsonRequest<VisitCoverageView>(`/api/visits/${visitId}/coverage`, {}, "Payer cover could not be loaded");
      setView(data);
      onLoaded(data);
    } catch (reason) {
      setError((reason as Error).message);
      onLoaded(null);
    }
  }, [visitId, onLoaded]);
  useEffect(() => { void load(); }, [load]);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); await load(); } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  }

  function decision(id: string) {
    return decisions[id] || { mode: "PAYER" as const, amount: "", reason: "", note: "" };
  }
  function setDecision(id: string, patch: Partial<ReturnType<typeof decision>>) {
    setDecisions((current) => ({ ...current, [id]: { ...decision(id), ...patch } }));
  }

  async function saveSplit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view?.split) return;
    const pending = view.split.items.filter((item) => !item.claimed);
    const payload = pending.map((item) => {
      const chosen = decision(item.id);
      if (chosen.mode === "PAYER") return { invoiceItemId: item.id, patientShareAmount: 0 };
      if (chosen.mode === "PATIENT_ALL") return { invoiceItemId: item.id, patientShareAmount: item.lineTotal, reason: chosen.reason || "NOT_COVERED", note: chosen.note };
      return { invoiceItemId: item.id, patientShareAmount: Number(chosen.amount), reason: chosen.reason, note: chosen.note };
    });
    await run(() => jsonRequest(`/api/invoices/${invoiceId}/shares`, { method: "POST", body: JSON.stringify({ decisions: payload }) }, "The split could not be saved"));
    setDecisions({});
  }

  async function changePayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(() => jsonRequest(`/api/visits/${visitId}/coverage`, { method: "PUT", body: JSON.stringify({ coverage: coverageFromForm(form) ?? null, reason: form.get("changeReason") }) }, "The payer could not be changed"));
    setChanging(false);
  }

  async function updateEligibility(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || "").trim() || undefined;
    await run(() => jsonRequest(`/api/visits/${visitId}/coverage`, { method: "PATCH", body: JSON.stringify({ eligibilityStatus: form.get("eligibilityStatus"), eligibilityReference: text("eligibilityReference"), preauthorisationReference: text("preauthorisationReference") }) }, "Eligibility could not be recorded"));
  }

  if (!view) return <section className="card noPrint payerPanel" aria-busy="true">{error ? <p role="alert">{error}</p> : <p role="status">Loading payment arrangement…</p>}</section>;
  const { coverage, split } = view;
  const description = (id: string) => lines.find((line) => line.id === id)?.description || "Service";
  return (
    <section className="card noPrint payerPanel" aria-labelledby="payer-panel-title">
      <div className="wide">
        <h2 id="payer-panel-title">Payment arrangement: {coverage ? `${coverage.payer.name}` : modeLabel.CASH}</h2>
        {coverage ? (
          <p>
            Member {coverage.memberNumber}{coverage.shaFund ? ` · Fund ${coverage.shaFund}` : ""}{coverage.schemeName ? ` · ${coverage.schemeName}` : ""} · Eligibility: <strong>{eligibilityLabel[coverage.eligibilityStatus] || coverage.eligibilityStatus}</strong>
            {coverage.eligibilityReference ? ` (ref ${coverage.eligibilityReference})` : ""}{coverage.preauthorisationReference ? ` · Pre-authorisation ${coverage.preauthorisationReference}` : ""}
          </p>
        ) : (
          <p>The patient pays for every service on this visit.</p>
        )}
      </div>
      {error && <div className="alert wide" role="alert">{error}</div>}
      {split && (
        <dl className="wide payerTotals">
          <div><dt>Invoice total</dt><dd>{money(split.total, currency)}</dd></div>
          {split.covered && <div><dt>Payer pays</dt><dd>{money(split.payerResponsibility, currency)}</dd></div>}
          <div><dt>Patient pays</dt><dd>{money(split.patientResponsibility, currency)}</dd></div>
          <div><dt>Patient balance</dt><dd>{money(split.patientBalance, currency)}</dd></div>
          {split.covered && split.undecidedTotal > 0 && <div><dt>Awaiting split</dt><dd>{money(split.undecidedTotal, currency)}</dd></div>}
        </dl>
      )}
      {coverage && split && canWrite && (
        <form className="wide payerSplit" onSubmit={saveSplit}>
          <fieldset disabled={busy}>
            <legend>Split each service between {coverage.payer.name} and the patient</legend>
            <p>Patient contributions are only accepted where an approved contract rule allows them. Lines already on a claim are fixed.</p>
            <table>
              <thead><tr><th scope="col">Service</th><th scope="col">Amount</th><th scope="col">Current split</th><th scope="col">Decision</th></tr></thead>
              <tbody>
                {split.items.map((item) => {
                  const chosen = decision(item.id);
                  const label = `Split for ${description(item.id)}`;
                  return (
                    <tr key={item.id}>
                      <th scope="row">{description(item.id)}</th>
                      <td>{money(item.lineTotal, currency)}</td>
                      <td>{item.decided ? `Payer ${money(item.payerShare, currency)} · Patient ${money(item.patientShare, currency)}${item.reason ? ` (${patientShareReasonLabels[item.reason as PatientShareReason] || item.reason})` : ""}` : "Not decided"}{item.claimed ? " · on claim" : ""}</td>
                      <td>
                        {item.claimed ? "Fixed" : (
                          <div className="splitControls">
                            <select aria-label={label} value={chosen.mode} onChange={(event) => setDecision(item.id, { mode: event.target.value as "PAYER" })}>
                              <option value="PAYER">Payer pays all</option>
                              <option value="PATIENT_PART">Patient pays part (co-pay / top-up)</option>
                              <option value="PATIENT_ALL">Patient pays all</option>
                            </select>
                            {chosen.mode === "PATIENT_PART" && (
                              <>
                                <label>Patient amount<input type="number" min="0.01" step="0.01" max={item.lineTotal} required value={chosen.amount} onChange={(event) => setDecision(item.id, { amount: event.target.value })} /></label>
                                <label>Reason<select required value={chosen.reason} onChange={(event) => setDecision(item.id, { reason: event.target.value })}><option value="">Select</option><option value="SCHEME_COPAY">{patientShareReasonLabels.SCHEME_COPAY}</option><option value="ABOVE_BENEFIT_LIMIT">{patientShareReasonLabels.ABOVE_BENEFIT_LIMIT}</option></select></label>
                              </>
                            )}
                            {chosen.mode === "PATIENT_ALL" && (
                              <label>Reason<select value={chosen.reason || "NOT_COVERED"} onChange={(event) => setDecision(item.id, { reason: event.target.value })}>{patientShareReasons.filter((reason) => reason === "NOT_COVERED" || reason === "PATIENT_ELECTED").map((reason) => <option key={reason} value={reason}>{patientShareReasonLabels[reason]}</option>)}</select></label>
                            )}
                            {chosen.mode !== "PAYER" && <label>Explanation<input maxLength={500} required={chosen.mode === "PATIENT_ALL" || chosen.reason === "ABOVE_BENEFIT_LIMIT"} value={chosen.note} onChange={(event) => setDecision(item.id, { note: event.target.value })} /></label>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Button type="submit" pending={busy} pendingLabel="Saving…" disabled={split.items.every((item) => item.claimed)}>Save split</Button>
          </fieldset>
        </form>
      )}
      {coverage && canWrite && (
        <form className="wide dataForm" onSubmit={updateEligibility}>
          <fieldset disabled={busy} className="dataForm">
            <legend>Record eligibility or pre-authorisation</legend>
            <label>Eligibility *<select name="eligibilityStatus" defaultValue={coverage.eligibilityStatus}>{Object.entries(eligibilityLabel).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
            <label>Confirmation reference<input name="eligibilityReference" maxLength={160} defaultValue={coverage.eligibilityReference || ""} /></label>
            <label>Pre-authorisation reference<input name="preauthorisationReference" maxLength={160} defaultValue={coverage.preauthorisationReference || ""} /></label>
            <Button type="submit" variant="secondary" pending={busy} pendingLabel="Saving…">Save eligibility</Button>
          </fieldset>
        </form>
      )}
      {canWrite && (
        changing ? (
          <form className="wide dataForm" onSubmit={changePayer}>
            <fieldset disabled={busy} className="dataForm">
              <legend>Change payer</legend>
              <p>Allowed only before any payment or claim. Existing split decisions are cleared.</p>
              <PayerCoverageFields shaNumber={shaNumber} />
              <label className="wide">Reason for the change *<input name="changeReason" required minLength={5} maxLength={500} /></label>
              <div className="wide submitBar">
                <Button type="button" variant="secondary" onClick={() => setChanging(false)}>Cancel</Button>
                <Button type="submit" pending={busy} pendingLabel="Saving…">Save payer</Button>
              </div>
            </fieldset>
          </form>
        ) : (
          <div className="wide"><Button type="button" variant="secondary" onClick={() => setChanging(true)}>Change payer</Button></div>
        )
      )}
      {view.history.length > 0 && (
        <details className="wide"><summary>Earlier payer arrangements ({view.history.length})</summary><ul>{view.history.map((entry) => <li key={entry.id}>{entry.payer.name}: ended {entry.endedAt ? new Date(entry.endedAt).toLocaleString("en-KE") : ""}{entry.endReason ? ` — ${entry.endReason}` : ""}</li>)}</ul></details>
      )}
    </section>
  );
}
