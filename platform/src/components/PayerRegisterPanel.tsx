"use client";

import { FormEvent, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import { patientShareReasonLabels, shaFunds } from "@/lib/payer-coverage";
import { Button } from "@/components/ui/Button";

type Rule = { id: string; fund: string | null; reason: "SCHEME_COPAY" | "ABOVE_BENEFIT_LIMIT"; evidenceReference: string; notes: string | null; active: boolean; approvedAt: string; retiredAt: string | null; approvedBy: { displayName: string } };
type Payer = { id: string; code: string; name: string; type: "SHA" | "PRIVATE_INSURER" | "EMPLOYER"; active: boolean; notes: string | null; contributionRules: Rule[] };

const typeLabel = { SHA: "SHA (statutory)", PRIVATE_INSURER: "Private insurer", EMPLOYER: "Employer scheme" } as const;

/**
 * Finance managers register insurers and employer schemes and record which patient
 * contributions each payer's contract allows. Without a rule, co-payment is refused.
 */
export default function PayerRegisterPanel() {
  const register = useWorklist<{ payers: Payer[] }>("/api/payers");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>, form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); form?.reset(); await register.refresh(); } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  }
  function addPayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => jsonRequest("/api/payers", { method: "POST", body: JSON.stringify({ code: form.get("code"), name: form.get("name"), type: form.get("type"), notes: String(form.get("notes") || "") || undefined }) }, "The payer could not be registered"), event.currentTarget);
  }
  function addRule(event: FormEvent<HTMLFormElement>, payer: Payer) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => jsonRequest(`/api/payers/${payer.id}/rules`, { method: "POST", body: JSON.stringify({ reason: form.get("reason"), fund: String(form.get("fund") || "") || undefined, evidenceReference: form.get("evidenceReference"), notes: String(form.get("notes") || "") || undefined }) }, "The rule could not be saved"), event.currentTarget);
  }
  function retire(payer: Payer, rule: Rule) {
    const reason = window.prompt("Why is this rule being retired? (at least 5 characters)");
    if (!reason) return;
    void run(() => jsonRequest(`/api/payers/${payer.id}/rules/${rule.id}`, { method: "PATCH", body: JSON.stringify({ reason }) }, "The rule could not be retired"));
  }
  function toggle(payer: Payer) {
    const reason = window.prompt(`${payer.active ? "Deactivate" : "Reactivate"} ${payer.name}: reason (at least 5 characters)`);
    if (!reason) return;
    void run(() => jsonRequest(`/api/payers/${payer.id}`, { method: "PATCH", body: JSON.stringify({ active: !payer.active, reason }) }, "The payer could not be updated"));
  }
  return (
    <section className="card noPrint payerRegister" aria-labelledby="payer-register-title">
      <div className="wide">
        <h2 id="payer-register-title">Payers and co-payment rules</h2>
        <p>SHA is the statutory payer. Register private insurers and employer schemes here. Record a co-payment or top-up rule only with the contract clause, circular or scheme document that allows it.</p>
      </div>
      {error && <div className="alert wide" role="alert">{error}</div>}
      {register.error && <div className="alert wide" role="alert">{register.error}</div>}
      {(register.data?.payers || []).map((payer) => (
        <article key={payer.id} className="wide payerEntry">
          <header>
            <strong>{payer.name}</strong> <span>{payer.code} · {typeLabel[payer.type]}{payer.active ? "" : " · inactive"}</span>
            {payer.type !== "SHA" && <Button type="button" variant="secondary" disabled={busy} onClick={() => toggle(payer)}>{payer.active ? "Deactivate" : "Reactivate"}</Button>}
          </header>
          <ul>
            {payer.contributionRules.length === 0 && <li>No patient contributions allowed. Every covered service is paid in full by this payer.</li>}
            {payer.contributionRules.map((rule) => (
              <li key={rule.id}>
                {patientShareReasonLabels[rule.reason]}{rule.fund ? ` · ${rule.fund}` : ""} · Evidence: {rule.evidenceReference} · Approved by {rule.approvedBy.displayName}
                {rule.active ? <Button type="button" variant="secondary" disabled={busy} onClick={() => retire(payer, rule)}>Retire</Button> : " · retired"}
              </li>
            ))}
          </ul>
          <form className="dataForm" onSubmit={(event) => addRule(event, payer)}>
            <fieldset disabled={busy || !payer.active} className="dataForm">
              <legend>Allow a patient contribution for {payer.name}</legend>
              <label>Contribution *<select name="reason" required defaultValue=""><option value="">Select</option><option value="SCHEME_COPAY">{patientShareReasonLabels.SCHEME_COPAY}</option><option value="ABOVE_BENEFIT_LIMIT">{patientShareReasonLabels.ABOVE_BENEFIT_LIMIT}</option></select></label>
              {payer.type === "SHA" && <label>SHA fund<select name="fund" defaultValue=""><option value="">All funds</option>{shaFunds.map((fund) => <option key={fund} value={fund}>{fund}</option>)}</select></label>}
              <label>Contract / circular reference *<input name="evidenceReference" required minLength={3} maxLength={200} /></label>
              <label>Notes<input name="notes" maxLength={500} /></label>
              <Button type="submit" pending={busy} pendingLabel="Saving…">Record rule</Button>
            </fieldset>
          </form>
        </article>
      ))}
      <form className="wide dataForm" onSubmit={addPayer}>
        <fieldset disabled={busy} className="dataForm">
          <legend>Register an insurer or employer scheme</legend>
          <label>Code *<input name="code" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{1,31}" maxLength={32} /></label>
          <label>Name *<input name="name" required minLength={2} maxLength={160} /></label>
          <label>Type *<select name="type" defaultValue="PRIVATE_INSURER"><option value="PRIVATE_INSURER">Private insurer</option><option value="EMPLOYER">Employer scheme</option></select></label>
          <label>Notes<input name="notes" maxLength={500} /></label>
          <Button type="submit" pending={busy} pendingLabel="Saving…">Register payer</Button>
        </fieldset>
      </form>
    </section>
  );
}
