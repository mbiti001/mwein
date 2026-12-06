import { describe, expect, it } from "vitest";
import { nairobiToday, refillDecision, type IssuedRefill, type RefillSource } from "./refills";

const original: RefillSource = { refillsAllowed: 2, dispenseStatus: "DISPENSED", medicationConceptId: "amlodipine", genericName: "Amlodipine", order: { status: "COMPLETED" } };
const refill = (refillNumber: number, dispenseStatus = "DISPENSED", status = "COMPLETED"): IssuedRefill => ({ refillNumber, dispenseStatus, order: { status } });

describe("refill decision", () => {
  it("allows the first refill once the original is supplied", () => {
    expect(refillDecision(original, [], "2026-12-06")).toEqual({ eligible: true, used: 0, remaining: 2, nextNumber: 1 });
  });
  it("counts issued refills and stops at the authorised number", () => {
    expect(refillDecision(original, [refill(1)], "2026-12-06")).toMatchObject({ eligible: true, used: 1, remaining: 1, nextNumber: 2 });
    expect(refillDecision(original, [refill(1), refill(2)], "2026-12-06")).toMatchObject({ eligible: false, remaining: 0, reason: expect.stringContaining("All authorised refills") });
  });
  it("does not count cancelled or unsupplied refills, but never reuses their number", () => {
    const decision = refillDecision(original, [refill(1, "NOT_DISPENSED", "COMPLETED"), refill(2, "PENDING", "CANCELLED")], "2026-12-06");
    expect(decision).toMatchObject({ eligible: true, used: 0, remaining: 2, nextNumber: 3 });
  });
  it("refuses while a refill is still waiting to be supplied", () => {
    expect(refillDecision(original, [refill(1, "PENDING", "REQUESTED")], "2026-12-06").reason).toContain("already waiting");
    expect(refillDecision(original, [refill(1, "PARTIALLY_DISPENSED", "IN_PROGRESS")], "2026-12-06").reason).toContain("already waiting");
  });
  it("respects the earliest refill date in Kenya time", () => {
    const dated = { ...original, earliestRefillDate: new Date("2026-12-10T00:00:00Z") };
    expect(refillDecision(dated, [], "2026-12-09").reason).toBe("Not due yet. The earliest refill date is 2026-12-10.");
    expect(refillDecision(dated, [], "2026-12-10").eligible).toBe(true);
    expect(nairobiToday(new Date("2026-12-09T21:30:00Z"))).toBe("2026-12-10");
  });
  it("refuses refills of refills, unauthorised, cancelled or unfinished originals", () => {
    expect(refillDecision({ ...original, refillOfId: "x" }, [], "2026-12-06").eligible).toBe(false);
    expect(refillDecision({ ...original, refillsAllowed: 0 }, [], "2026-12-06").reason).toContain("did not authorise");
    expect(refillDecision({ ...original, order: { status: "CANCELLED" } }, [], "2026-12-06").reason).toContain("cancelled");
    expect(refillDecision({ ...original, dispenseStatus: "PARTIALLY_DISPENSED" }, [], "2026-12-06").reason).toContain("not complete");
  });
  it("sends the patient back to a prescriber when a matching allergy is now recorded", () => {
    expect(refillDecision(original, [], "2026-12-06", ["Amlodipine"]).reason).toContain("allergy to Amlodipine");
    expect(refillDecision(original, [], "2026-12-06", ["Penicillin"]).eligible).toBe(true);
  });
});
