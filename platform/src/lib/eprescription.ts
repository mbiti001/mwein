// Codes from the DHA Kenya ePrescription FHIR IG v0.1.0 (draft, 2026-09-11), https://fhir.dha.go.ke/ig/erx/.
// Copied verbatim; do not add local codes here. Re-check when the IG leaves draft.

export const ADDITIONAL_INSTRUCTION_SYSTEM = "https://fhir.dha.go.ke/terminology/CodeSystem/additional-instruction-cs";
export const PRIORITY_SYSTEM = "https://fhir.dha.go.ke/terminology/CodeSystem/medication-request-priorityCS";

export const additionalInstructions = [
  { code: "TAKE-AT-BEDTIME", display: "Take at bedtime" },
  { code: "TAKE-IN-THE-MORNING", display: "Take in the morning" },
  { code: "TAKE-IN-THE-EVENING", display: "Take in the evening" },
  { code: "TAKE-WITH-OR-AFTER-FOOD", display: "Take with or after food" },
  { code: "TAKE-WITH-OR-BEFORE-FOOD", display: "Take with or before food" },
  { code: "HALF-TO-ONE-HOUR-BEFORE-FOOD", display: "Half to one hour before food" },
  { code: "TAKE-BEFORE-BREAKFAST", display: "Take before breakfast" },
  { code: "TAKE-AFTER-BREAKFAST", display: "Take after breakfast" },
  { code: "TAKE-BEFORE-LUNCH", display: "Take before lunch" },
  { code: "TAKE-AFTER-LUNCH", display: "Take after lunch" },
  { code: "TAKE-BEFORE-DINNER", display: "Take before dinner" },
  { code: "TAKE-AFTER-DINNER", display: "Take after dinner" },
  { code: "DISSOLVE-OR-MIX-IN-WATER", display: "Dissolve or mix in water" },
  { code: "SWALLOW-WHOLE", display: "Swallow whole" },
  { code: "DO-NOT-CHEW", display: "Do not chew" },
  { code: "CHEW-BEFORE-SWALLOWING", display: "Chew before swallowing" },
  { code: "ALLOW-TO-DISSOLVE-UNDER-TONGUE", display: "Allow to dissolve under tongue" },
  { code: "DO-NOT-TAKE-WITH-ALCOHOL", display: "Do not take with alcohol" },
  { code: "DO-NOT-TAKE-WITH-DAIRY-PRODUCTS", display: "Do not take with dairy products" },
  { code: "MAY-CAUSE-DROWSINESS", display: "May cause drowsiness" },
  { code: "MAY-CAUSE-DROWSINESS-IF-COMBINED-WITH-ALCOHOL", display: "May cause drowsiness if combined with alcohol" },
  { code: "AVOID-PROLONGED-EXPOSURE-TO-SUNLIGHT", display: "Avoid prolonged exposure to sunlight" },
  { code: "KEEP-REFRIGERATED", display: "Keep refrigerated" },
  { code: "SHAKE-WELL-BEFORE-USE", display: "Shake well before use" },
  { code: "WARNING-MAY-CAUSE-DROWSINESS", display: "Warning — may cause drowsiness" },
] as const;

export type AdditionalInstructionCode = (typeof additionalInstructions)[number]["code"];
export const additionalInstructionCodes = additionalInstructions.map(item => item.code) as [AdditionalInstructionCode, ...AdditionalInstructionCode[]];

/** The IG allows routine and urgent; Mwein stores them on the order as ROUTINE and URGENT. */
export const prescriptionPriorities = [
  { value: "ROUTINE", code: "routine", display: "Routine" },
  { value: "URGENT", code: "urgent", display: "Urgent" },
] as const;

/** Local safety ceiling on authorised refills, pending clinical sign-off; not a DHA rule. */
export const MAX_REFILLS = 12;

export function instructionDisplay(code: string) {
  return additionalInstructions.find(item => item.code === code)?.display ?? code;
}

/** Plain-language summary for the patient label and pharmacy, coded instructions first. */
export function instructionSummary(codes: readonly string[], freeText?: string | null) {
  return [...codes.map(instructionDisplay), freeText?.trim()].filter(Boolean).join(". ");
}

/**
 * The prescriber's "no generic" decision (DHA IG `substitution.allowed` = false) binds pharmacy:
 * only the prescribed catalogue product may be supplied. Returns the refusal message, or null.
 */
export function substitutionRefusal(
  prescription: { substitutionAllowed?: boolean | null; substitutionReason?: string | null },
  prescribedItemId: string,
  selectedItemId: string | undefined,
) {
  if (prescription.substitutionAllowed !== false || !selectedItemId || selectedItemId === prescribedItemId) return null;
  return `The prescriber did not allow a generic for this medicine${prescription.substitutionReason ? ` (${prescription.substitutionReason})` : ""}. Supply the prescribed product, or ask the prescriber to change the prescription.`;
}
