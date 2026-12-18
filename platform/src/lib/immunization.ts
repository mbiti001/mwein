import { z } from "zod";

/** Child Welfare and Immunization (MWEIN_HMIS §7): input rules for doses and growth. */

const isoDate = z.iso.date("Use a date in YYYY-MM-DD form");
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.union([z.string().trim().max(max).transform(value => value || null), z.null()]).optional().transform(value => value ?? null);
const vaccine = {
  visitId: z.uuid(),
  scheduleItemId: z.union([z.uuid(), z.null()]).optional().transform(value => value ?? null),
  vaccineCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,23}$/, "Use the vaccine code from the schedule, for example PENTA"),
  vaccineName: text(120),
  doseNumber: z.number().int().min(0).max(20),
  givenOn: isoDate,
};

export const recordDoseSchema = z.discriminatedUnion("givenHere", [
  // Given now at this visit: the batch and its expiry are required.
  z.object({
    ...vaccine, givenHere: z.literal(true),
    batchNumber: text(60), batchExpiry: isoDate,
    site: optionalText(80), route: optionalText(60),
  }).strict(),
  // Copied from the child's health booklet: given elsewhere or earlier.
  z.object({
    ...vaccine, givenHere: z.literal(false),
    givenElsewhereAt: optionalText(120),
  }).strict(),
]);
export type RecordDoseInput = z.infer<typeof recordDoseSchema>;

export const enteredInErrorSchema = z.object({
  reason: z.string().trim().min(5, "Say why this entry is wrong (at least 5 characters)").max(300),
}).strict();

const measurement = (min: number, max: number, label: string) =>
  z.union([z.number().min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`), z.null()]).optional().transform(value => value ?? null);

export const growthSchema = z.object({
  weightKg: measurement(0.3, 80, "Weight"),
  lengthCm: measurement(25, 180, "Length or height"),
  muacCm: measurement(5, 35, "MUAC"),
  headCm: measurement(20, 65, "Head circumference"),
}).strict().refine(value => value.weightKg !== null || value.lengthCm !== null || value.muacCm !== null || value.headCm !== null, "Enter at least one measurement");
export type GrowthInput = z.infer<typeof growthSchema>;

/** Age in whole months and days between two ISO dates, for display ("4 mo 12 d"). */
export function ageLabel(dateOfBirth: string, today: string) {
  const [by, bm, bd] = dateOfBirth.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  let months = (ty - by) * 12 + (tm - bm);
  if (td < bd) months -= 1;
  if (months < 0) return "not born yet";
  if (months < 1) return `${Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dateOfBirth}T00:00:00Z`)) / 86_400_000)} days`;
  if (months < 24) return `${months} mo`;
  return `${Math.floor(months / 12)} yr ${months % 12} mo`;
}

/** Clinics whose visits may record doses and growth. */
export const IMMUNIZATION_SERVICE_CODES = ["CWC", "MCH_PNC"] as const;
