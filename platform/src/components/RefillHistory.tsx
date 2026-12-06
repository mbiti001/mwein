"use client";

import { useState } from "react";
import { jsonRequest } from "@/lib/client-http";

type Supply = { label: string; visitNumber: string; issuedAt: string | null; status: string; dispensedAt: string | null; quantity: number; dispensedQuantity: number; dispensedBy: string | null };
type HistoryRow = {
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

/** Read-only history of every refill authorised for this patient. It loads only when opened. */
export default function RefillHistory({ visitId }: { visitId: string }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");
  async function load() {
    setError("");
    try { setRows((await jsonRequest<{ prescriptions: HistoryRow[] }>(`/api/visits/${visitId}/refill-history`, undefined, "Refill history could not be loaded")).prescriptions); }
    catch (reason) { setError((reason as Error).message); }
  }
  return <details className="card refillHistory" onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open && rows === null) void load(); }}>
    <summary><h2>Refill history</h2><span>Every medicine with refills for this patient, and each supply</span></summary>
    <section aria-label="Patient refill history">
      {error ? <p className="alert" role="alert">{error} <button type="button" className="secondary" onClick={() => void load()}>Try again</button></p>
        : rows === null ? <p>Loading refill history…</p>
        : !rows.length ? <p className="empty"><strong>No refills have been prescribed for this patient.</strong></p>
        : <ul className="refillHistoryList">{rows.map(row => <li key={row.prescriptionId} aria-label={`Refill history for ${row.medicine}`}>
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
            <div className="workflowTableScroll"><table className="workflowOrderTable" aria-label={`Supplies of ${row.medicine}`}>
              <thead><tr><th scope="col">Supply</th><th scope="col">Visit</th><th scope="col">Status</th><th scope="col">Supplied</th><th scope="col">Quantity</th><th scope="col">By</th></tr></thead>
              <tbody>{row.supplies.map(supply => <tr key={supply.label}>
                <th scope="row">{supply.label}</th>
                <td>{supply.visitNumber}<small>Issued {day(supply.issuedAt)}</small></td>
                <td>{supply.status}</td>
                <td>{supply.dispensedAt ? kenyaDay(supply.dispensedAt) : "—"}</td>
                <td>{supply.dispensedQuantity} of {supply.quantity}</td>
                <td>{supply.dispensedBy || "—"}</td>
              </tr>)}</tbody>
            </table></div>
            {row.appointments.length > 0 && <p className="refillHistoryMeta">Refill appointments: {row.appointments.map(item => `${kenyaDay(item.scheduledAt)} (${item.status.toLowerCase()})`).join(" · ")}</p>}
          </li>)}</ul>}
    </section>
  </details>;
}
