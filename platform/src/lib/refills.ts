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

export type RefillBookingWindow =
  | { bookable: true; from: string; to: string; suggested: string }
  | { bookable: false; reason: string };

/**
 * The dates pharmacy may book the next refill appointment for: after the earliest refill date and
 * the prescriber's minimum gap, before refill expiry, and within the 90-day booking horizon.
 * The suggestion is when the current supply runs out (last supply + course days), kept in the window.
 */
export function refillBookingWindow(original: RefillSource & { durationDays?: number | null }, refills: IssuedRefill[], today: string): RefillBookingWindow {
  const decision = refillDecision(original, refills, today);
  if (original.refillOfId || original.refillsAllowed <= 0) return { bookable: false, reason: "The prescriber did not authorise refills." };
  if (original.order.status === "CANCELLED") return { bookable: false, reason: "The original prescription was cancelled." };
  if (original.dispenseStatus !== "DISPENSED") return { bookable: false, reason: "Finish this supply before booking the next refill." };
  if (refills.some(refill => counts(refill) && refill.dispenseStatus !== "DISPENSED")) return { bookable: false, reason: "Supply the waiting refill before booking the next one." };
  if (decision.remaining === 0) return { bookable: false, reason: "No refills left. The patient needs a new prescription." };
  const tomorrow = addDays(today, 1);
  const from = [tomorrow, decision.nextRefillFrom].filter((day): day is string => Boolean(day)).sort().at(-1)!;
  const to = [addDays(today, 90), decision.validUntil].filter((day): day is string => Boolean(day)).sort()[0];
  if (decision.validUntil && decision.validUntil < from) return { bookable: false, reason: `Refills expire on ${decision.validUntil}, before the next refill is allowed.` };
  if (to < from) return { bookable: false, reason: `The next refill is allowed from ${from}, more than 90 days away. Book it later.` };
  const supplies = [original, ...refills.filter(counts)].filter(item => item.dispenseStatus === "DISPENSED" && item.dispensedAt).map(item => kenyaDate(item.dispensedAt!)).sort();
  const runsOut = supplies.length && original.durationDays ? addDays(supplies.at(-1)!, original.durationDays) : from;
  const suggested = runsOut < from ? from : runsOut > to ? to : runsOut;
  return { bookable: true, from, to, suggested };
}

export type RefillHistorySupply = {
  label: string;
  refillNumber: number | null;
  visitNumber: string;
  issuedAt: string | null;
  status: "SUPPLIED" | "PART SUPPLIED" | "WAITING" | "NOT SUPPLIED" | "CANCELLED";
  dispensedAt: string | null;
  quantity: number;
  dispensedQuantity: number;
  dispensedBy: string | null;
};
type HistoryItem = {
  refillNumber: number | null;
  dispenseStatus: string;
  dispensedAt?: Date | string | null;
  quantity: number | string | { toString(): string };
  dispensedQuantity?: number | string | { toString(): string } | null;
  dispensedBy?: { displayName: string } | null;
  order: { status: string; requestedAt?: Date | string | null; visit: { visitNumber: string } };
};

function supplyStatus(item: HistoryItem): RefillHistorySupply["status"] {
  if (item.order.status === "CANCELLED") return "CANCELLED";
  if (item.dispenseStatus === "DISPENSED") return "SUPPLIED";
  if (item.dispenseStatus === "PARTIALLY_DISPENSED") return "PART SUPPLIED";
  if (item.dispenseStatus === "NOT_DISPENSED") return "NOT SUPPLIED";
  return "WAITING";
}

/**
 * A read-only summary of one prescription's refills for pharmacy: the overall state in plain words
 * and every supply, original first, then refills in order. Uses the same counting as refillDecision.
 */
export function refillHistory(original: RefillSource & HistoryItem, refills: (IssuedRefill & HistoryItem)[], today: string) {
  const decision = refillDecision(original, refills, today);
  const state =
    original.order.status === "CANCELLED" ? "Cancelled"
    : decision.remaining === 0 ? "All refills used"
    : decision.validUntil && today > decision.validUntil ? "Expired"
    : "Refills left";
  const supply = (item: HistoryItem, label: string): RefillHistorySupply => ({
    label,
    refillNumber: item.refillNumber,
    visitNumber: item.order.visit.visitNumber,
    issuedAt: item.order.requestedAt ? new Date(item.order.requestedAt).toISOString() : null,
    status: supplyStatus(item),
    dispensedAt: item.dispensedAt ? new Date(item.dispensedAt).toISOString() : null,
    quantity: Number(item.quantity),
    dispensedQuantity: Number(item.dispensedQuantity ?? 0),
    dispensedBy: item.dispensedBy?.displayName ?? null,
  });
  const ordered = [...refills].sort((a, b) => (a.refillNumber ?? 0) - (b.refillNumber ?? 0));
  return {
    state,
    used: decision.used,
    remaining: decision.remaining,
    ...(decision.nextRefillFrom ? { nextRefillFrom: decision.nextRefillFrom } : {}),
    ...(decision.validUntil ? { validUntil: decision.validUntil } : {}),
    supplies: [supply(original, "Original supply"), ...ordered.map(refill => supply(refill, `Refill ${refill.refillNumber}`))],
  };
}

export type LabelRefillState = { refillNumber: number | null; refillsAllowed: number; remaining: number; nextRefillFrom?: string; validUntil?: string };

/**
 * One short line for the dispensing label, so the patient knows where they stand with refills.
 * Returns null when the prescription has no refills. Dates are the prescriber's limits, not estimates.
 */
export function refillLabelLine(state: LabelRefillState | null) {
  if (!state || state.refillsAllowed <= 0) return null;
  const prefix = state.refillNumber ? `Refill ${state.refillNumber} of ${state.refillsAllowed}` : `Refills: ${state.refillsAllowed}`;
  if (state.remaining <= 0) return `${prefix} · No refills left. See a clinician for a new prescription.`;
  return [prefix, `${state.remaining} left`, state.nextRefillFrom ? `Next from ${state.nextRefillFrom}` : "", state.validUntil ? `Until ${state.validUntil}` : ""].filter(Boolean).join(" · ");
}
