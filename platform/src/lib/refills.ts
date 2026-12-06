import { normalizeMedicationConcept } from "./medication";

/** Visits checked in for a refill go straight to pharmacy, with no triage or consultation. */
export const REFILL_CLINIC = "Medicine refill";

export type RefillSource = {
  refillOfId?: string | null;
  refillsAllowed: number;
  earliestRefillDate?: Date | string | null;
  dispenseStatus: string;
  medicationConceptId?: string | null;
  genericName?: string | null;
  order: { status: string };
};
export type IssuedRefill = { refillNumber: number | null; dispenseStatus: string; order: { status: string } };

export type RefillDecision = {
  eligible: boolean;
  reason?: string;
  used: number;
  remaining: number;
  nextNumber: number;
};

/** A refill counts once it is issued, unless it was cancelled or recorded as not supplied. */
function counts(refill: IssuedRefill) {
  return refill.order.status !== "CANCELLED" && refill.dispenseStatus !== "NOT_DISPENSED";
}

/**
 * Pharmacy may supply a refill only within the prescriber's authorisation (DHA ePrescription IG
 * RefillAuthorization): count, earliest date, original fully supplied, no supply still open, and no
 * allergy recorded since that matches the medicine. Anything else goes back to a prescriber.
 */
export function refillDecision(original: RefillSource, refills: IssuedRefill[], today: string, allergySubstances: string[] = []): RefillDecision {
  const used = refills.filter(counts).length;
  const remaining = Math.max(0, original.refillsAllowed - used);
  const nextNumber = Math.max(0, ...refills.map(refill => refill.refillNumber ?? 0)) + 1;
  const refuse = (reason: string): RefillDecision => ({ eligible: false, reason, used, remaining, nextNumber });
  if (original.refillOfId) return refuse("This is itself a refill. Use the original prescription.");
  if (original.refillsAllowed <= 0) return refuse("The prescriber did not authorise refills.");
  if (original.order.status === "CANCELLED") return refuse("The original prescription was cancelled.");
  if (original.dispenseStatus !== "DISPENSED") return refuse("The original supply is not complete yet.");
  if (remaining === 0) return refuse("All authorised refills have been used. The patient needs a new prescription.");
  if (refills.some(refill => counts(refill) && refill.dispenseStatus !== "DISPENSED"))
    return refuse("A refill is already waiting to be supplied.");
  const earliest = original.earliestRefillDate ? new Date(original.earliestRefillDate).toISOString().slice(0, 10) : null;
  if (earliest && today < earliest) return refuse(`Not due yet. The earliest refill date is ${earliest}.`);
  const concept = original.medicationConceptId || normalizeMedicationConcept(original.genericName || "");
  const allergy = concept ? allergySubstances.find(substance => {
    const recorded = normalizeMedicationConcept(substance);
    return recorded && (recorded.includes(concept) || concept.includes(recorded));
  }) : undefined;
  if (allergy) return refuse(`An allergy to ${allergy} is now recorded. A prescriber must review this medicine.`);
  return { eligible: true, used, remaining, nextNumber };
}

/** Today's date in Kenya, as YYYY-MM-DD. */
export function nairobiToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
