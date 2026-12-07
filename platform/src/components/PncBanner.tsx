"use client";

import { FormEvent, useState } from "react";
import { DeliveryFields, deliveryFromForm } from "@/components/DeliveryFields";
import { deliveryModeLabels, deliveryPlaceLabels, type DeliveryMode, type DeliveryPlace } from "@/lib/anc-episodes";
import { jsonRequest } from "@/lib/client-http";
import type { PncContext } from "@/lib/pnc";

const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });

/** The delivery a postnatal visit belongs to: date, days since, mode, place and the linked mother or babies. */
export function PncBanner({ context, record }: {
  context: PncContext | null;
  /** Offered on an open visit: record the delivery of a mother with no ANC pregnancy here. */
  record?: { visitId: string; today: string; onRecorded: (context: PncContext) => void };
}) {
  if (!context)
    return <section className="ancEpisodeBanner pncBanner" aria-label="Delivery record">
      <strong>No delivery recorded here</strong>
      <span>This patient has no delivery recorded at this facility. If she is the mother, record her delivery here; her postnatal visits and babies then link to it. A baby's record is linked from the Postnatal register after the mother's delivery is recorded.</span>
      {record && <RecordDelivery {...record} />}
    </section>;
  const contact = context.contactNumber
    ? `Postnatal contact ${context.contactNumber} of ${context.contactCount} for this ${context.role === "MOTHER" ? "mother" : "baby"}`
    : `Will be postnatal contact ${context.contactCount + 1} when a postnatal review is saved`;
  return <section className="ancEpisodeBanner pncBanner" aria-label="Delivery record">
    <strong>{contact}</strong>
    <dl>
      <div><dt>Delivered</dt><dd>{displayDate(context.deliveryDate)} · day {context.daysSinceDelivery}</dd></div>
      {context.deliveryMode && <div><dt>Mode</dt><dd>{deliveryModeLabels[context.deliveryMode as DeliveryMode] ?? context.deliveryMode}</dd></div>}
      {context.deliveryPlace && <div><dt>Place</dt><dd>{deliveryPlaceLabels[context.deliveryPlace as DeliveryPlace] ?? context.deliveryPlace}</dd></div>}
      {context.liveBirths !== null && <div><dt>Births</dt><dd>{context.liveBirths} live{context.stillbirths ? ` · ${context.stillbirths} stillbirth${context.stillbirths === 1 ? "" : "s"}` : ""}</dd></div>}
      {context.role === "NEWBORN"
        ? <div><dt>Mother</dt><dd>{context.mother.fullName} · {context.mother.patientNumber}</dd></div>
        : <div><dt>Babies linked</dt><dd>{context.newborns.length ? context.newborns.map(baby => `${baby.fullName} · ${baby.patientNumber}`).join("; ") : "None yet"}</dd></div>}
    </dl>
    <small>Mother and baby keep separate records; document and bill each one at their own visit. Child welfare visits are not counted as postnatal contacts.</small>
  </section>;
}

function RecordDelivery({ visitId, today, onRecorded }: { visitId: string; today: string; onRecorded: (context: PncContext) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const result = await jsonRequest<{ pncContext: PncContext }>("/api/pnc/deliveries", { method: "POST", body: JSON.stringify({
        visitId, deliveryDate: String(form.get("deliveryDate") || ""), delivery: deliveryFromForm(form),
      }) }, "The delivery could not be recorded");
      onRecorded(result.pncContext);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  if (!open) return <div><button type="button" className="secondary" onClick={() => setOpen(true)}>Record the delivery</button></div>;
  return <form className="pncRecordDelivery" aria-label="Record the delivery" onSubmit={event => void submit(event)}>
    <label>Delivery date *<input type="date" name="deliveryDate" required max={today} /></label>
    <DeliveryFields />
    {error && <p role="alert">{error}</p>}
    <small>Use this for a mother who delivered elsewhere or had no ANC here. A delivery recorded here is final.</small>
    <div className="followUpActions"><button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : "Save delivery"}</button><button type="button" className="secondary" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>Cancel</button></div>
  </form>;
}
