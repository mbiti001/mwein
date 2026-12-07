import { z } from "zod";
import { deliveryDetailsSchema } from "@/lib/anc-episodes";

/**
 * Postnatal care linkage (MWEIN_HMIS §6). Mother and baby keep separate patient records,
 * linked to the delivery that produced the baby. Postnatal visits of either are contacts of
 * that delivery. No postnatal contact schedule is applied: next-contact dates are the
 * clinician's own follow-up dates until a schedule is verified and clinically approved.
 */

/** MCH / PNC review types that are postnatal care; child welfare visits are not. */
export const POSTNATAL_REVIEW_TYPES = ["Mother postnatal review", "Newborn review", "Mother and newborn review"] as const;

export function isPostnatalReview(reviewType: unknown) {
  return typeof reviewType === "string" && (POSTNATAL_REVIEW_TYPES as readonly string[]).includes(reviewType);
}

const DAY_MS = 86_400_000;
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export const linkNewbornSchema = z.object({ newbornPatientId: z.uuid() }).strict();

/** A delivery recorded at the mother's postnatal visit when she has no ANC pregnancy here. */
export const recordDeliverySchema = z.object({
  visitId: z.uuid(),
  deliveryDate: z.iso.date(),
  delivery: deliveryDetailsSchema,
}).strict();
export type RecordDeliveryInput = z.infer<typeof recordDeliverySchema>;

/** How far back a delivery may be recorded: the postnatal register's 12-month window. */
export const RECORD_DELIVERY_MAX_DAYS = 365;

export type PncPerson = { id: string; patientNumber: string; fullName: string };

export type PncContext = {
  episodeId: string;
  /** ANC: closed from an ANC pregnancy here. DELIVERY_RECORD: recorded at a postnatal visit. */
  source: "ANC" | "DELIVERY_RECORD";
  /** Whether this visit's patient is the mother or a linked baby of the delivery. */
  role: "MOTHER" | "NEWBORN";
  deliveryDate: string;
  daysSinceDelivery: number;
  deliveryMode: string | null;
  deliveryPlace: string | null;
  liveBirths: number | null;
  stillbirths: number | null;
  mother: PncPerson;
  newborns: PncPerson[];
  /** This patient's postnatal contact number for the visit; null until the assessment is saved. */
  contactNumber: number | null;
  contactCount: number;
};

/** A newborn record belongs to this delivery only if its recorded birth date agrees with it. */
export function newbornMatchesDelivery(newborn: { dateOfBirth: string | null; estimatedAgeYears: number | null }, deliveryDate: string) {
  if (newborn.dateOfBirth) {
    if (Math.abs(daysBetween(deliveryDate, newborn.dateOfBirth)) > 1)
      return `The baby's recorded date of birth (${newborn.dateOfBirth}) does not match the delivery date (${deliveryDate}). Check both records.`;
    return null;
  }
  if (newborn.estimatedAgeYears !== null && newborn.estimatedAgeYears > 1)
    return "This record is not a baby born at this delivery. Check the patient chosen.";
  return null;
}
