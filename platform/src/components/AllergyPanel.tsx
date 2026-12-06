"use client";

import { FormEvent, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import {
  allergyCategories, allergyCategoryLabels, allergyEndReasonLabels, allergyEndReasons, allergySeverities,
  allergySeverityLabels, allergyStatusLabels, allergyVerificationLabels, allergyVerifications,
} from "@/lib/allergies";
import { Button } from "@/components/ui/Button";

type AllergyItem = {
  id: string; substance: string; category: keyof typeof allergyCategoryLabels; reaction: string | null;
  severity: keyof typeof allergySeverityLabels | null; verification: keyof typeof allergyVerificationLabels;
  recordedAt: string | null; endedAt: string | null; endReason: keyof typeof allergyEndReasonLabels | null; endNote: string | null;
  recordedBy: { displayName: string } | null; endedBy: { displayName: string } | null;
};
type AllergyRecord = {
  status: keyof typeof allergyStatusLabels; statusReviewedAt: string | null; statusReviewedBy: string | null;
  active: AllergyItem[]; history: AllergyItem[];
};

const day = (value: string | null) => value ? new Date(value).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "date not recorded";

/**
 * The patient's allergy record at the point of care. Staff record allergies with category,
 * severity and verification; corrections end a record with a reason (history is kept);
 * "No known allergies" is an explicit, attributed assertion.
 */
export default function AllergyPanel({ patientId, canManage, onChanged }: { patientId: string; canManage: boolean; onChanged?: () => void | Promise<void> }) {
  const record = useWorklist<AllergyRecord>(`/api/patients/${patientId}/allergies`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const data = record.data;

  async function run(action: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); after?.(); await record.refresh(true); await onChanged?.(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) || "").trim() || undefined;
    void run(() => jsonRequest(`/api/patients/${patientId}/allergies`, { method: "POST", body: JSON.stringify({ substance: text("substance"), category: text("category"), severity: text("severity"), verification: text("verification"), reaction: text("reaction") }) }, "The allergy could not be recorded"), () => setAdding(false));
  }
  function end(event: FormEvent<HTMLFormElement>, allergyId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => jsonRequest(`/api/patients/${patientId}/allergies/${allergyId}`, { method: "PATCH", body: JSON.stringify({ reason: form.get("reason"), note: String(form.get("note") || "").trim() }) }, "The allergy could not be ended"), () => setEnding(null));
  }
  function noKnownAllergies() {
    void run(() => jsonRequest(`/api/patients/${patientId}/allergies/status`, { method: "PUT", body: JSON.stringify({ status: "NO_KNOWN_ALLERGIES" }) }, "No known allergies could not be recorded"));
  }

  const tone = !data ? "allergyPending" : data.active.length ? "allergyAlert" : data.status === "NO_KNOWN_ALLERGIES" ? "noAllergy" : "allergyUnknown";
  return (
    <section className={`allergyPanel ${tone}`} aria-labelledby={`allergy-title-${patientId}`} aria-busy={busy || record.loading}>
      <header>
        <strong id={`allergy-title-${patientId}`}>{data?.active.length ? "Allergy alert" : data ? allergyStatusLabels[data.status] : "Allergies"}</strong>
        {data?.status === "NO_KNOWN_ALLERGIES" && <small>Confirmed by {data.statusReviewedBy || "staff"} · {day(data.statusReviewedAt)}</small>}
        {data && !data.active.length && data.status === "NOT_RECORDED" && <small>Ask the patient about medicine, food and other allergies before prescribing.</small>}
      </header>
      {record.error && <p role="alert">{record.error}</p>}
      {error && <p role="alert">{error}</p>}
      {data && data.active.length > 0 && (
        <ul className="allergyList">
          {data.active.map(item => (
            <li key={item.id} className={item.severity === "SEVERE" ? "severe" : ""}>
              <span><b>{item.substance}</b>{item.reaction ? ` — ${item.reaction}` : ""}</span>
              <small>{allergyCategoryLabels[item.category]} · {item.severity ? allergySeverityLabels[item.severity] : "Severity not recorded"} · {allergyVerificationLabels[item.verification]} · {item.recordedBy ? `recorded by ${item.recordedBy.displayName}, ${day(item.recordedAt)}` : "recorded before allergy history tracking"}</small>
              {canManage && ending !== item.id && <Button type="button" variant="secondary" disabled={busy} onClick={() => setEnding(item.id)}>End record</Button>}
              {canManage && ending === item.id && (
                <form className="allergyEndForm" onSubmit={event => end(event, item.id)}>
                  <label>Why is this record ending? *<select name="reason" required defaultValue="">
                    <option value="" disabled>Select a reason</option>
                    {allergyEndReasons.map(reason => <option key={reason} value={reason}>{allergyEndReasonLabels[reason]}</option>)}
                  </select></label>
                  <label>Explanation *<input name="note" required minLength={5} maxLength={500} /></label>
                  <div className="allergyActions">
                    <Button type="submit" pending={busy} pendingLabel="Saving…">End record</Button>
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => setEnding(null)}>Keep it</Button>
                  </div>
                  <small>To correct details, end this record and record the allergy again. The ended record stays in the history.</small>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && (
        <div className="allergyActions">
          {!adding && <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdding(true)}>Record allergy</Button>}
          {canManage && !data.active.length && data.status !== "NO_KNOWN_ALLERGIES" && !adding &&
            <Button type="button" variant="secondary" disabled={busy} onClick={noKnownAllergies}>Patient reports no known allergies</Button>}
        </div>
      )}
      {adding && (
        <form className="allergyForm dataForm" onSubmit={add}>
          <label>Substance *<input name="substance" required minLength={2} maxLength={160} autoComplete="off" placeholder="e.g. Amoxicillin, peanuts, latex" /></label>
          <label>Type *<select name="category" required defaultValue="DRUG">{allergyCategories.map(value => <option key={value} value={value}>{allergyCategoryLabels[value]}</option>)}</select></label>
          <label>Severity *<select name="severity" required defaultValue="">
            <option value="" disabled>Select severity</option>
            {allergySeverities.map(value => <option key={value} value={value}>{allergySeverityLabels[value]}</option>)}
          </select></label>
          <label>Verification *<select name="verification" required defaultValue="UNCONFIRMED">{allergyVerifications.map(value => <option key={value} value={value}>{allergyVerificationLabels[value]}</option>)}</select></label>
          <label className="wide">Reaction<input name="reaction" maxLength={300} placeholder="e.g. hives, swelling of lips, wheeze" /></label>
          <div className="allergyActions wide">
            <Button type="submit" pending={busy} pendingLabel="Saving…">Save allergy</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {data && data.history.length > 0 && (
        <details className="allergyHistory">
          <summary>Allergy history ({data.history.length} ended)</summary>
          <ul>
            {data.history.map(item => (
              <li key={item.id}>
                <span><s>{item.substance}</s>{item.reaction ? ` — ${item.reaction}` : ""}</span>
                <small>{item.endReason ? allergyEndReasonLabels[item.endReason] : "Inactive (before history tracking)"}{item.endNote ? `: ${item.endNote}` : ""}{item.endedBy ? ` · ${item.endedBy.displayName}, ${day(item.endedAt)}` : ""}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
