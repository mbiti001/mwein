import { describe, expect, it } from "vitest";
import { nairobiToday, refillDecision, refillHistory, refillLabelLine, type IssuedRefill, type RefillSource } from "./refills";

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

describe("refill appointment booking window", () => {
  const supplied = { ...original, durationDays: 30, dispensedAt: new Date("2026-12-06T08:00:00Z") };
  it("suggests the day the current supply runs out", async () => {
    const { refillBookingWindow } = await import("./refills");
    expect(refillBookingWindow(supplied, [], "2026-12-06")).toEqual({ bookable: true, from: "2026-12-07", to: "2027-03-06", suggested: "2027-01-05" });
  });
  it("keeps the suggestion inside the prescriber's gap and expiry", async () => {
    const { refillBookingWindow } = await import("./refills");
    expect(refillBookingWindow({ ...supplied, refillIntervalDays: 40 }, [], "2026-12-06")).toMatchObject({ from: "2027-01-15", suggested: "2027-01-15" });
    expect(refillBookingWindow({ ...supplied, refillValidUntil: "2026-12-31" }, [], "2026-12-06")).toMatchObject({ to: "2026-12-31", suggested: "2026-12-31" });
    expect(refillBookingWindow({ ...supplied, refillIntervalDays: 40, refillValidUntil: "2026-12-31" }, [], "2026-12-06")).toEqual({ bookable: false, reason: "Refills expire on 2026-12-31, before the next refill is allowed." });
    expect(refillBookingWindow({ ...supplied, refillIntervalDays: 120 }, [], "2026-12-06")).toMatchObject({ bookable: false, reason: expect.stringContaining("more than 90 days away") });
  });
  it("refuses when nothing is left to book", async () => {
    const { refillBookingWindow } = await import("./refills");
    expect(refillBookingWindow({ ...supplied, refillsAllowed: 1 }, [{ ...refill(1), dispensedAt: new Date("2026-12-06T09:00:00Z") }], "2026-12-06")).toMatchObject({ bookable: false, reason: expect.stringContaining("No refills left") });
    expect(refillBookingWindow({ ...supplied, dispenseStatus: "PARTIALLY_DISPENSED" }, [], "2026-12-06")).toMatchObject({ bookable: false });
    expect(refillBookingWindow(supplied, [refill(1, "PENDING", "REQUESTED")], "2026-12-06")).toMatchObject({ bookable: false, reason: expect.stringContaining("waiting refill") });
  });
});

describe("refill reminder message", () => {
  it("names the facility and date but never the medicine", async () => {
    const { refillReminder, maskContact } = await import("./reminders");
    const message = refillReminder({ patientName: "Synthetic Patient", facilityName: "Synthetic Clinic", scheduledAt: new Date("2027-01-05T06:00:00Z") });
    expect(message).toContain("Hello Synthetic");
    expect(message).toContain("medicine refill is due at Synthetic Clinic");
    expect(message).toContain("9:00");
    expect(message.toLowerCase()).not.toMatch(/amlodipine|tablet|mg/);
    expect(maskContact("+254 711 000 099")).toBe("+25***099");
  });
});

describe("patient refill history", () => {
  const visit = (visitNumber: string) => ({ visitNumber });
  const first = {
    ...original, refillNumber: null, quantity: "30", dispensedQuantity: "30", dispensedAt: "2026-10-01T07:00:00Z",
    dispensedBy: { displayName: "Synthetic pharmacist" }, order: { status: "COMPLETED", requestedAt: "2026-10-01T06:00:00Z", visit: visit("V-1") },
  };
  const refill = (refillNumber: number, extra: object = {}) => ({
    refillNumber, dispenseStatus: "DISPENSED", dispensedAt: `2026-1${refillNumber}-01T07:00:00Z`, quantity: "30", dispensedQuantity: "30",
    dispensedBy: { displayName: "Synthetic pharmacist" }, order: { status: "COMPLETED", requestedAt: `2026-1${refillNumber}-01T06:00:00Z`, visit: visit(`V-R${refillNumber}`) }, ...extra,
  });

  it("lists the original supply first, then refills in order, with plain statuses", () => {
    const history = refillHistory(first, [refill(2), refill(1, { dispenseStatus: "NOT_DISPENSED", dispensedAt: null, dispensedQuantity: "0" })], "2026-12-06");
    expect(history.supplies.map(item => [item.label, item.visitNumber, item.status])).toEqual([
      ["Original supply", "V-1", "SUPPLIED"], ["Refill 1", "V-R1", "NOT SUPPLIED"], ["Refill 2", "V-R2", "SUPPLIED"],
    ]);
    // A refill recorded as not supplied does not use up the authorisation.
    expect(history).toMatchObject({ state: "Refills left", used: 1, remaining: 1 });
    expect(history.supplies[0]).toMatchObject({ quantity: 30, dispensedQuantity: 30, dispensedBy: "Synthetic pharmacist", dispensedAt: "2026-10-01T07:00:00.000Z" });
  });

  it("says when all refills are used, when they expired and when the prescription was cancelled", () => {
    expect(refillHistory(first, [refill(1), refill(2)], "2026-12-06").state).toBe("All refills used");
    expect(refillHistory({ ...first, refillValidUntil: "2026-11-30" }, [refill(1)], "2026-12-06")).toMatchObject({ state: "Expired", validUntil: "2026-11-30" });
    expect(refillHistory({ ...first, order: { ...first.order, status: "CANCELLED" } }, [], "2026-12-06").supplies[0].status).toBe("CANCELLED");
    expect(refillHistory({ ...first, order: { ...first.order, status: "CANCELLED" } }, [], "2026-12-06").state).toBe("Cancelled");
  });

  it("shows a refill waiting for supply and partial supplies", () => {
    const history = refillHistory(first, [refill(1, { dispenseStatus: "PARTIALLY_DISPENSED", dispensedQuantity: "10" }), refill(2, { dispenseStatus: "PENDING", dispensedAt: null, dispensedQuantity: null, dispensedBy: null })], "2026-12-06");
    expect(history.supplies.slice(1).map(item => [item.status, item.dispensedQuantity, item.dispensedBy])).toEqual([["PART SUPPLIED", 10, "Synthetic pharmacist"], ["WAITING", 0, null]]);
  });
});

describe("refill line on the dispensing label", () => {
  it("prints nothing for medicines without refills", () => {
    expect(refillLabelLine(null)).toBeNull();
    expect(refillLabelLine({ refillNumber: null, refillsAllowed: 0, remaining: 0 })).toBeNull();
  });
  it("tells the patient how many refills are left and the prescriber's dates", () => {
    expect(refillLabelLine({ refillNumber: null, refillsAllowed: 2, remaining: 2, nextRefillFrom: "2027-01-03", validUntil: "2027-03-31" }))
      .toBe("Refills: 2 · 2 left · Next from 2027-01-03 · Until 2027-03-31");
    expect(refillLabelLine({ refillNumber: 1, refillsAllowed: 2, remaining: 1 })).toBe("Refill 1 of 2 · 1 left");
  });
  it("says to see a clinician when the last refill is supplied", () => {
    expect(refillLabelLine({ refillNumber: 2, refillsAllowed: 2, remaining: 0, validUntil: "2027-03-31" }))
      .toBe("Refill 2 of 2 · No refills left. See a clinician for a new prescription.");
  });
});
