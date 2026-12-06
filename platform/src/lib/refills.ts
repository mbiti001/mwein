import { normalizeMedicationConcept } from "./medication";

/** Visits checked in for a refill go straight to pharmacy, with no triage or consultation. */
export const REFILL_CLINIC = "Medicine refill";

export type RefillSource = {
  refillOfId?: string | null;
  refillsAllowed: number;
  earliestRefillDate?: Date | string | null;
  /** DHA dispenseRequest.validityPeriod end: no refill after this date. */
  refillValidUntil?: Date | string | null;
  /** DHA dispenseRequest.dispenseInterval: minimum days from one supply to the next refill. */
  refillIntervalDays?: number | null;
  dispensedAt?: Date | string | null;
  dispenseStatus: string;
  medicationConceptId?: string | null;
  genericName?: string | null;
  order: { status: string };
};
export type IssuedRefill = { refillNumber: number | null; dispenseStatus: string; dispensedAt?: Date | string | null; order: { status: string } };

export type RefillDecision = {
  eligible: boolean;
  reason?: string;
  used: number;
  remaining: number;
  nextNumber: number;
  /** First Kenya date the next refill may be supplied, when a date limit applies. */
  nextRefillFrom?: string;
  validUntil?: string;
};

const dateOnly = (value: Date | string) => new Date(value).toISOString().slice(0, 10);
/** Kenya calendar date of a stored timestamp. */
const kenyaDate = (value: Date | string) => nairobiToday(new Date(value));
function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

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
  const validUntil = original.refillValidUntil ? dateOnly(original.refillValidUntil) : undefined;
  const supplies = [original, ...refills.filter(counts)].filter(item => item.dispenseStatus === "DISPENSED" && item.dispensedAt).map(item => kenyaDate(item.dispensedAt!));
  const lastSupply = supplies.sort().at(-1);
  const earliest = original.earliestRefillDate ? dateOnly(original.earliestRefillDate) : undefined;
  const gapFrom = original.refillIntervalDays && lastSupply ? addDays(lastSupply, original.refillIntervalDays) : undefined;
  const nextRefillFrom = [earliest, gapFrom].filter((day): day is string => Boolean(day)).sort().at(-1);
  const limits = { ...(nextRefillFrom ? { nextRefillFrom } : {}), ...(validUntil ? { validUntil } : {}) };
  const refuse = (reason: string): RefillDecision => ({ eligible: false, reason, used, remaining, nextNumber, ...limits });
  if (original.refillOfId) return refuse("This is itself a refill. Use the original prescription.");
  if (original.refillsAllowed <= 0) return refuse("The prescriber did not authorise refills.");
  if (original.order.status === "CANCELLED") return refuse("The original prescription was cancelled.");
  if (original.dispenseStatus !== "DISPENSED") return refuse("The original supply is not complete yet.");
  if (remaining === 0) return refuse("All authorised refills have been used. The patient needs a new prescription.");
  if (refills.some(refill => counts(refill) && refill.dispenseStatus !== "DISPENSED"))
    return refuse("A refill is already waiting to be supplied.");
  if (validUntil && today > validUntil) return refuse(`Refills expired on ${validUntil}. The patient needs a new prescription.`);
  if (earliest && today < earliest) return refuse(`Not due yet. The earliest refill date is ${earliest}.`);
  if (gapFrom && today < gapFrom) return refuse(`Too soon. The prescriber set at least ${original.refillIntervalDays} days between supplies; next refill from ${gapFrom}.`);
  const concept = original.medicationConceptId || normalizeMedicationConcept(original.genericName || "");
  const allergy = concept ? allergySubstances.find(substance => {
    const recorded = normalizeMedicationConcept(substance);
    return recorded && (recorded.includes(concept) || concept.includes(recorded));
  }) : undefined;
  if (allergy) return refuse(`An allergy to ${allergy} is now recorded. A prescriber must review this medicine.`);
  return { eligible: true, used, remaining, nextNumber, ...limits };
}

/** Today's date in Kenya, as YYYY-MM-DD. */
export function nairobiToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
