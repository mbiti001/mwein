"use client";

import { deliveryModeLabels, deliveryPlaceLabels, type DeliveryMode, type DeliveryPlace } from "@/lib/anc-episodes";
import type { PncContext } from "@/lib/pnc";

const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });

/** The delivery a postnatal visit belongs to: date, days since, mode, place and the linked mother or babies. */
export function PncBanner({ context }: { context: PncContext | null }) {
  if (!context)
    return <section className="ancEpisodeBanner pncBanner" aria-label="Delivery record">
      <strong>No delivery recorded here</strong>
      <span>This patient has no delivery recorded at this facility. Record the delivery date and outcome in the assessment below. Babies born after ANC here are linked from the Postnatal register.</span>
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
