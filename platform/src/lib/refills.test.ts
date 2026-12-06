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

describe("refill expiry and minimum gap", () => {
  const supplied = { ...original, dispensedAt: new Date("2026-11-01T08:00:00Z") };
  it("stops refills after the validity date and reports it", () => {
    const limited = { ...supplied, refillValidUntil: new Date("2026-12-31T00:00:00Z") };
    expect(refillDecision(limited, [], "2026-12-31")).toMatchObject({ eligible: true, validUntil: "2026-12-31" });
    expect(refillDecision(limited, [], "2027-01-01").reason).toBe("Refills expired on 2026-12-31. The patient needs a new prescription.");
  });
  it("counts the gap from the most recent supply, in Kenya dates", () => {
    const gapped = { ...supplied, refillIntervalDays: 28 };
    expect(refillDecision(gapped, [], "2026-11-28")).toMatchObject({ eligible: false, nextRefillFrom: "2026-11-29" });
    expect(refillDecision(gapped, [], "2026-11-29")).toMatchObject({ eligible: true, nextRefillFrom: "2026-11-29" });
    // A refill supplied late in the evening UTC is already the next day in Nairobi.
    const afterRefill = [{ ...refill(1), dispensedAt: new Date("2026-11-29T22:30:00Z") }];
    expect(refillDecision(gapped, afterRefill, "2026-12-27").reason).toContain("next refill from 2026-12-28");
    expect(refillDecision(gapped, afterRefill, "2026-12-28").eligible).toBe(true);
  });
  it("ignores refills that were not supplied when measuring the gap", () => {
    const gapped = { ...supplied, refillIntervalDays: 28 };
    const unsupplied = [{ ...refill(1, "NOT_DISPENSED"), dispensedAt: null }];
    expect(refillDecision(gapped, unsupplied, "2026-11-29").eligible).toBe(true);
  });
  it("uses the later of the earliest refill date and the gap", () => {
    const both = { ...supplied, refillIntervalDays: 7, earliestRefillDate: new Date("2026-11-20T00:00:00Z") };
    expect(refillDecision(both, [], "2026-11-10")).toMatchObject({ eligible: false, nextRefillFrom: "2026-11-20" });
  });
});
