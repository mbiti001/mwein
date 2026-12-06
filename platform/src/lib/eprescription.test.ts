import { describe, expect, it } from "vitest";
import { prescriptionSchema } from "./consultation";
import { additionalInstructions, instructionSummary, MAX_REFILLS } from "./eprescription";
import { prescriptionSnapshot } from "./medication";

const line = { medicineCode: "SYNTH-A", dose: "1 tablet", route: "Oral", frequency: "Twice daily", duration: "30 days", startDate: "2026-12-06", quantity: 60, instructions: "Take as directed" };
const list = (item: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ idempotencyKey: "11111111-1111-4111-8111-111111111111", prescriptions: [{ ...line, ...item }], ...extra });

describe("ePrescription portal fields", () => {
  it("defaults to routine, no refills, substitution allowed and no coded instructions", () => {
    const parsed = prescriptionSchema.parse(list({}));
    expect(parsed.priority).toBe("ROUTINE");
    expect(parsed.prescriptions[0]).toMatchObject({ refillsAllowed: 0, substitutionAllowed: true, additionalInstructionCodes: [] });
  });
  it("accepts urgent priority, refills with an earliest date and DHA instruction codes", () => {
    const parsed = prescriptionSchema.parse(list({ refillsAllowed: 2, earliestRefillDate: "2027-01-01", additionalInstructionCodes: ["TAKE-WITH-OR-AFTER-FOOD", "SWALLOW-WHOLE"] }, { priority: "URGENT" }));
    expect(parsed.priority).toBe("URGENT");
    expect(parsed.prescriptions[0].refillsAllowed).toBe(2);
  });
  it("rejects priorities and instruction codes outside the DHA lists", () => {
    expect(prescriptionSchema.safeParse(list({}, { priority: "STAT" })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ additionalInstructionCodes: ["TAKE-ON-FULL-MOON"] })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ additionalInstructionCodes: ["SWALLOW-WHOLE", "SWALLOW-WHOLE"] })).success).toBe(false);
  });
  it("checks refill rules", () => {
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: -1 })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: MAX_REFILLS + 1 })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ earliestRefillDate: "2027-01-01" })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 1, earliestRefillDate: "2026-12-01" })).success).toBe(false);
  });
  it("needs a reason when generic substitution is not allowed", () => {
    expect(prescriptionSchema.safeParse(list({ substitutionAllowed: false })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ substitutionAllowed: false, substitutionReason: "Narrow therapeutic index" })).success).toBe(true);
  });
  it("uses the DHA code system as published, with unique codes", () => {
    expect(additionalInstructions).toHaveLength(25);
    expect(new Set(additionalInstructions.map(item => item.code)).size).toBe(25);
    expect(instructionSummary(["TAKE-AT-BEDTIME", "DO-NOT-CHEW"], "Finish the course")).toBe("Take at bedtime. Do not chew. Finish the course");
  });
  it("records the new fields in correction snapshots only when given", () => {
    const base = { dose: "1", route: "Oral", frequency: "Daily", startDate: new Date("2026-12-06"), quantity: 1, instructions: "x" };
    expect(prescriptionSnapshot(base)).not.toHaveProperty("refillsAllowed");
    expect(prescriptionSnapshot({ ...base, refillsAllowed: 1, substitutionAllowed: false, substitutionReason: "Brand needed", additionalInstructionCodes: ["SWALLOW-WHOLE"] })).toMatchObject({ refillsAllowed: 1, substitutionAllowed: false, substitutionReason: "Brand needed", additionalInstructionCodes: ["SWALLOW-WHOLE"] });
  });
});

describe("pharmacy substitution block", () => {
  it("allows the prescribed product and any equivalent when substitution is allowed", async () => {
    const { substitutionRefusal } = await import("./eprescription");
    expect(substitutionRefusal({ substitutionAllowed: true }, "a", "b")).toBeNull();
    expect(substitutionRefusal({}, "a", "b")).toBeNull();
  });
  it("refuses any other product when the prescriber said no generic", async () => {
    const { substitutionRefusal } = await import("./eprescription");
    expect(substitutionRefusal({ substitutionAllowed: false, substitutionReason: "Narrow therapeutic index" }, "a", "a")).toBeNull();
    expect(substitutionRefusal({ substitutionAllowed: false, substitutionReason: "Narrow therapeutic index" }, "a", undefined)).toBeNull();
    expect(substitutionRefusal({ substitutionAllowed: false, substitutionReason: "Narrow therapeutic index" }, "a", "b")).toContain("did not allow a generic for this medicine (Narrow therapeutic index)");
  });
});

describe("refill expiry and gap validation", () => {
  it("needs refills, and an expiry on or after the start and the earliest refill date", () => {
    expect(prescriptionSchema.safeParse(list({ refillIntervalDays: 28 })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillValidUntil: "2027-06-30" })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 2, refillIntervalDays: 0 })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 2, refillIntervalDays: 366 })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 2, refillValidUntil: "2026-12-01" })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 2, earliestRefillDate: "2027-02-01", refillValidUntil: "2027-01-01" })).success).toBe(false);
    expect(prescriptionSchema.safeParse(list({ refillsAllowed: 2, earliestRefillDate: "2027-01-01", refillValidUntil: "2027-06-30", refillIntervalDays: 28 })).success).toBe(true);
  });
});
