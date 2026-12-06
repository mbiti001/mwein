import { z } from "zod";

/** Who may see allergies: everyone who prescribes, dispenses or triages. */
export const ALLERGY_READ_PERMISSIONS = ["encounter.write", "pharmacy.dispense", "triage.write", "clinical.history.read"] as const;
/** Recording an allergy only adds safety information, so pharmacy may record one too. */
export const ALLERGY_RECORD_PERMISSIONS = ["encounter.write", "triage.write", "pharmacy.dispense"] as const;
/** Ending an allergy or asserting "no known allergies" removes a warning: clinical staff only. */
export const ALLERGY_MANAGE_PERMISSIONS = ["encounter.write", "triage.write"] as const;

export const allergyCategories = ["DRUG", "FOOD", "ENVIRONMENTAL", "OTHER"] as const;
export const allergySeverities = ["MILD", "MODERATE", "SEVERE", "UNKNOWN"] as const;
export const allergyVerifications = ["UNCONFIRMED", "CONFIRMED"] as const;
export const allergyEndReasons = ["ENTERED_IN_ERROR", "RESOLVED", "REFUTED"] as const;
export const allergyStatuses = ["NOT_RECORDED", "NO_KNOWN_ALLERGIES", "ALLERGIES_RECORDED"] as const;

export const allergyCategoryLabels: Record<(typeof allergyCategories)[number] | "UNSPECIFIED", string> = {
  DRUG: "Medicine", FOOD: "Food", ENVIRONMENTAL: "Environmental", OTHER: "Other", UNSPECIFIED: "Not specified",
};
export const allergySeverityLabels: Record<(typeof allergySeverities)[number], string> = {
  MILD: "Mild", MODERATE: "Moderate", SEVERE: "Severe (life-threatening)", UNKNOWN: "Severity unknown",
};
export const allergyVerificationLabels: Record<(typeof allergyVerifications)[number], string> = {
  UNCONFIRMED: "Reported, not confirmed", CONFIRMED: "Clinically confirmed",
};
export const allergyEndReasonLabels: Record<(typeof allergyEndReasons)[number], string> = {
  ENTERED_IN_ERROR: "Entered in error", RESOLVED: "No longer allergic (resolved)", REFUTED: "Disproved by testing or tolerated exposure",
};
export const allergyStatusLabels: Record<(typeof allergyStatuses)[number], string> = {
  NOT_RECORDED: "Allergies not yet recorded",
  NO_KNOWN_ALLERGIES: "No known allergies",
  ALLERGIES_RECORDED: "Allergies recorded",
};

export const allergyInputSchema = z.object({
  substance: z.string().trim().min(2).max(160),
  category: z.enum(allergyCategories),
  reaction: z.string().trim().max(300).optional(),
  severity: z.enum(allergySeverities),
  verification: z.enum(allergyVerifications),
});
export const allergyEndSchema = z.object({
  reason: z.enum(allergyEndReasons),
  note: z.string().trim().min(5).max(500),
});
export const allergyStatusSchema = z.object({ status: z.literal("NO_KNOWN_ALLERGIES") });

/** Compares substances regardless of case, spacing and punctuation ("Co-trimoxazole" = "cotrimoxazole"). */
export function allergySubstanceKey(substance: string) {
  return substance.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function isDuplicateActiveAllergy(active: { substance: string }[], substance: string) {
  const key = allergySubstanceKey(substance);
  return active.some(record => allergySubstanceKey(record.substance) === key);
}

/** Audit fingerprint without the substance or reaction text (data minimisation). */
export function allergyAuditHash(record: { category: string; severity: string | null; verification: string }) {
  return `${record.category}:${record.severity || "UNKNOWN"}:${record.verification}`;
}

/** A prescriber should see a prompt when the allergy history has never been taken. */
export function allergyStatusPrompt(status: string | null | undefined) {
  return status === "NOT_RECORDED" || !status
    ? "Allergy history has not been recorded for this patient. Ask about allergies and record them, or record “No known allergies”, before relying on allergy checks."
    : null;
}
