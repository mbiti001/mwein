import { describe, expect, it } from "vitest";
import { ALLERGY_MANAGE_PERMISSIONS, ALLERGY_RECORD_PERMISSIONS, allergyAuditHash, allergyEndSchema, allergyInputSchema, allergyStatusPrompt, isDuplicateActiveAllergy } from "./allergies";

describe("allergy domain rules", () => {
  it("treats spelling variants of one substance as the same allergy", () => {
    expect(isDuplicateActiveAllergy([{ substance: "Co-trimoxazole" }], " cotrimoxazole ")).toBe(true);
    expect(isDuplicateActiveAllergy([{ substance: "Amoxicillin" }], "Penicillin V")).toBe(false);
  });
  it("requires category, severity and verification, and bounds free text", () => {
    expect(allergyInputSchema.safeParse({ substance: "Amoxicillin", category: "DRUG", severity: "SEVERE", verification: "CONFIRMED" }).success).toBe(true);
    for (const bad of [{ substance: "A", category: "DRUG", severity: "MILD", verification: "CONFIRMED" }, { substance: "Amoxicillin", severity: "MILD", verification: "CONFIRMED" }, { substance: "Amoxicillin", category: "DRUG", severity: "FATAL", verification: "CONFIRMED" }, { substance: "Amoxicillin", category: "UNSPECIFIED", severity: "MILD", verification: "CONFIRMED" }])
      expect(allergyInputSchema.safeParse(bad).success).toBe(false);
  });
  it("requires a reason and an explanatory note to end an allergy", () => {
    expect(allergyEndSchema.safeParse({ reason: "ENTERED_IN_ERROR", note: "Recorded on the wrong patient" }).success).toBe(true);
    expect(allergyEndSchema.safeParse({ reason: "ENTERED_IN_ERROR", note: "no" }).success).toBe(false);
    expect(allergyEndSchema.safeParse({ reason: "DELETED", note: "Recorded on the wrong patient" }).success).toBe(false);
  });
  it("keeps substance and reaction text out of audit hashes", () => {
    expect(allergyAuditHash({ category: "DRUG", severity: "SEVERE", verification: "CONFIRMED" })).toBe("DRUG:SEVERE:CONFIRMED");
  });
  it("prompts only when the allergy history has never been taken", () => {
    expect(allergyStatusPrompt("NOT_RECORDED")).toMatch(/not been recorded/);
    expect(allergyStatusPrompt(undefined)).toMatch(/not been recorded/);
    expect(allergyStatusPrompt("NO_KNOWN_ALLERGIES")).toBeNull();
    expect(allergyStatusPrompt("ALLERGIES_RECORDED")).toBeNull();
  });
  it("lets pharmacy add but not remove allergy warnings", () => {
    expect(ALLERGY_RECORD_PERMISSIONS).toContain("pharmacy.dispense");
    expect(ALLERGY_MANAGE_PERMISSIONS).not.toContain("pharmacy.dispense");
  });
});
