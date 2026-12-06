"use client";

import { useCallback, useEffect, useState } from "react";
import { jsonRequest } from "@/lib/client-http";

type RefillRow = {
  prescriptionId: string;
  medicine: string;
  instructions: string;
  quantity: number;
  prescribedOn: string;
  prescribedBy: string;
  visitNumber: string;
  refillsAllowed: number;
  earliestRefillDate?: string | null;
  substitutionAllowed: boolean;
  lastSuppliedAt?: string | null;
  onThisVisit: boolean;
  eligible: boolean;
  reason?: string;
  used: number;
  remaining: number;
  nextRefillFrom?: string;
  validUntil?: string;
  refillIntervalDays?: number | null;
};

const day = (value?: string | null) => value ? value.slice(0, 10) : "—";

/** Refills the prescriber authorised for this patient. Issuing one adds it to the pharmacy list below for normal supply. */
export default function RefillPanel({ visitId, onIssued }: { visitId: string; onIssued: (message: string) => Promise<void> }) {
  const [rows, setRows] = useState<RefillRow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    setError("");
    try { setRows((await jsonRequest<{ refills: RefillRow[] }>(`/api/visits/${visitId}/refills`)).refills); }
    catch (reason) { setError((reason as Error).message); setRows([]); }
  }, [visitId]);
  useEffect(() => { void load(); }, [load]);
  async function issue(row: RefillRow) {
    if (busy) return;
    setBusy(row.prescriptionId); setError("");
    try {
      const result = await jsonRequest<{ refillNumber: number; remainingAfter?: number }>(`/api/visits/${visitId}/refills`, { method: "POST", body: JSON.stringify({ prescriptionId: row.prescriptionId, idempotencyKey: crypto.randomUUID() }) }, "The refill could not be issued");
      await onIssued(`Refill ${result.refillNumber} of ${row.refillsAllowed} for ${row.medicine} is ready to supply below.`);
      await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  return <section className="card refillPanel" aria-label="Medicine refills">
    <header><h2>Medicine refills</h2><p>Only refills the prescriber authorised are listed. If a medicine cannot be refilled, send the patient to a clinician from Specialty clinics.</p></header>
    {error && <p className="alert" role="alert">{error}</p>}
    {rows === null ? <p>Loading refills…</p> : !rows.length ? <p className="empty"><strong>No refills authorised for this patient.</strong> Send the patient to a clinician for a new prescription.</p> :
      <div className="workflowTableScroll"><table className="workflowOrderTable" aria-label="Refills for this patient">
        <thead><tr><th scope="col">Medicine</th><th scope="col">Prescribed</th><th scope="col">Refills used</th><th scope="col">Last supplied</th><th scope="col">Refill</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.prescriptionId}>
          <td><strong>{row.medicine}</strong><small>{row.instructions}</small>{!row.substitutionAllowed && <small className="rxDispensingNotes">No generic substitution</small>}</td>
          <td>{day(row.prescribedOn)}<small>{row.prescribedBy} · {row.visitNumber}</small></td>
          <td>{row.used} of {row.refillsAllowed}<small>{row.remaining} left</small></td>
          <td>{day(row.lastSuppliedAt)}{row.nextRefillFrom && <small>Next from {row.nextRefillFrom}</small>}{row.refillIntervalDays && <small>At least {row.refillIntervalDays} days apart</small>}{row.validUntil && <small>Expires {row.validUntil}</small>}</td>
          <td>{row.eligible
            ? <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void issue(row)}>{busy === row.prescriptionId ? "Issuing…" : "Issue refill"}</button>
            : <span className="refillRefused">{row.onThisVisit ? "Issued on this visit — supply it below." : row.reason}</span>}</td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}
