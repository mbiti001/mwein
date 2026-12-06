"use client";

import { useState } from "react";
import { jsonRequest } from "@/lib/client-http";

type Supply = { label: string; visitNumber: string; issuedAt: string | null; status: string; dispensedAt: string | null; quantity: number; dispensedQuantity: number; dispensedBy: string | null };
export type HistoryRow = {
  prescriptionId: string;
  medicine: string;
  instructions: string;
  prescribedOn: string | null;
  prescribedBy: string;
  refillsAllowed: number;
  refillIntervalDays?: number | null;
  state: string;
  used: number;
  remaining: number;
  nextRefillFrom?: string;
  validUntil?: string;
  supplies: Supply[];
  appointments: { scheduledAt: string; status: string }[];
};

const day = (value?: string | null) => value ? value.slice(0, 10) : "—";
const kenyaDay = (value: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(value));
const stateClass: Record<string, string> = { "Refills left": "ok", "All refills used": "done", Expired: "warn", Cancelled: "warn" };

/**
 * Read-only history of every refill authorised for this patient. It loads only when opened.
 * Pharmacy reads it through the visit; the clinical record reads it through the patient.
 */
export default function RefillHistory(props: { visitId: string } | { patientId: string; variant: "record" }) {
  const record = "patientId" in props;
  const url = record ? `/api/patients/${props.patientId}/refill-history` : `/api/visits/${props.visitId}/refill-history`;
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");
  async function load() {
    setError("");
    try { setRows((await jsonRequest<{ prescriptions: HistoryRow[] }>(url, undefined, "Refill history could not be loaded")).prescriptions); }
    catch (reason) { setError((reason as Error).message); }
  }
  return <details className={`card refillHistory${record ? " historyPanel" : ""}`} onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open && rows === null) void load(); }}>
    {record
      ? <summary><strong>Refill history</strong><span>Repeat prescriptions and each supply</span></summary>
      : <summary><h2>Refill history</h2><span>Every medicine with refills for this patient, and each supply</span></summary>}
    <section aria-label="Patient refill history">
      {error ? <p className="alert" role="alert">{error} <button type="button" className="secondary" onClick={() => void load()}>Try again</button></p>
        : rows === null ? <p>Loading refill history…</p>
        : !rows.length ? <p className="empty"><strong>No refills have been prescribed for this patient.</strong></p>
        : <RefillHistoryList rows={rows} compact={record} />}
    </section>
  </details>;
}

/** The refill list itself. Compact shows supplies as short lines for narrow panels and print. */
export function RefillHistoryList({ rows, compact = false }: { rows: HistoryRow[]; compact?: boolean }) {
  const record = compact;
  return <ul className="refillHistoryList">{rows.map(row => <li key={row.prescriptionId} aria-label={`Refill history for ${row.medicine}`}>
    <header>
      <strong>{row.medicine}</strong>
      <span className={`refillState ${stateClass[row.state] || ""}`}>{row.state}</span>
    </header>
    <p className="refillHistoryMeta">
      {row.used} of {row.refillsAllowed} refills used · {row.remaining} left · Prescribed {day(row.prescribedOn)} by {row.prescribedBy}
      {row.refillIntervalDays ? ` · At least ${row.refillIntervalDays} days apart` : ""}
      {row.nextRefillFrom && row.remaining > 0 ? ` · Next from ${row.nextRefillFrom}` : ""}
      {row.validUntil ? ` · Expires ${row.validUntil}` : ""}
    </p>
    <small>{row.instructions}</small>
    {record ? <ol className="refillSupplyList" aria-label={`Supplies of ${row.medicine}`}>{row.supplies.map(supply => <li key={supply.label} aria-label={supply.label}>
      <strong>{supply.label}</strong> · {supply.status}{supply.dispensedAt ? ` ${kenyaDay(supply.dispensedAt)}` : ""} · {supply.dispensedQuantity} of {supply.quantity}
      <small>{supply.visitNumber}{supply.dispensedBy ? ` · ${supply.dispensedBy}` : ""}</small>
    </li>)}</ol>
    : <div className="workflowTableScroll"><table className="workflowOrderTable" aria-label={`Supplies of ${row.medicine}`}>
      <thead><tr><th scope="col">Supply</th><th scope="col">Visit</th><th scope="col">Status</th><th scope="col">Supplied</th><th scope="col">Quantity</th><th scope="col">By</th></tr></thead>
      <tbody>{row.supplies.map(supply => <tr key={supply.label}>
        <th scope="row">{supply.label}</th>
        <td>{supply.visitNumber}<small>Issued {day(supply.issuedAt)}</small></td>
        <td>{supply.status}</td>
        <td>{supply.dispensedAt ? kenyaDay(supply.dispensedAt) : "—"}</td>
        <td>{supply.dispensedQuantity} of {supply.quantity}</td>
        <td>{supply.dispensedBy || "—"}</td>
      </tr>)}</tbody>
    </table></div>}
    {row.appointments.length > 0 && <p className="refillHistoryMeta">Refill appointments: {row.appointments.map(item => `${kenyaDay(item.scheduledAt)} (${item.status.toLowerCase()})`).join(" · ")}</p>}
  </li>)}</ul>;
}
