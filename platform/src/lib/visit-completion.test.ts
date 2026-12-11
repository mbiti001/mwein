import { describe, expect, it } from "vitest";
import { isRefillOnlyVisit, visitCompletionBlockers } from "./visit-completion";

const ready = { status: "DISCHARGED", clinicallyClosedAt: new Date(), dispositionRecord: { outcome: "RECOVERED" }, encounters: [{ status: "SIGNED" }], orders: [{ status: "COMPLETED", displayName: "FBC" }], invoice: { status: "PAID", items: [{ quantity: 1, unitPrice: 500 }], payments: [{ status: "CONFIRMED", amount: 500 }], claims: [] } };

describe("visit completion", () => {
  it("blocks administrative completion without a clinical outcome", () => expect(visitCompletionBlockers({ ...ready, dispositionRecord: null })).toContain("Clinical discharge disposition is not recorded"));
  it("allows a clinically and financially complete visit", () => expect(visitCompletionBlockers(ready)).toEqual([]));
  it("returns actionable clinical, order and billing blockers", () => {
    const blockers = visitCompletionBlockers({ ...ready, encounters: [], orders: [{ status: "REQUESTED", displayName: "X-ray" }], invoice: { ...ready.invoice, payments: [] } });
    expect(blockers).toContain("Clinical consultation is not signed");
    expect(blockers.join(" ")).toContain("X-ray");
    expect(blockers.join(" ")).toContain("500.00");
  });
  it("allows submitted cover but keeps draft insurance claims in the submission queue", () => {
    const insured = { ...ready, invoice: { ...ready.invoice, payments: [], claims: [{ status: "SUBMITTED", amount: 500 }] } };
    expect(visitCompletionBlockers(insured)).toEqual([]);
    expect(visitCompletionBlockers({ ...insured, invoice: { ...insured.invoice, claims: [{ status: "DRAFT", amount: 500 }] } }).join(" ")).toContain("500.00");
  });
  describe("Medicine refill served by pharmacy alone", () => {
    const refill = { ...ready, clinic: "Medicine refill", status: "AWAITING_PAYMENT", clinicallyClosedAt: null, dispositionRecord: null, encounters: [], orders: [{ status: "COMPLETED", displayName: "Amlodipine" }] };
    it("completes without a consultation once pharmacy has handed it to billing and it is paid", () => {
      expect(isRefillOnlyVisit(refill)).toBe(true);
      expect(visitCompletionBlockers(refill)).toEqual([]);
    });
    it("still requires pharmacy to finish, orders to be resolved and the bill to be covered", () => {
      expect(visitCompletionBlockers({ ...refill, status: "AWAITING_PHARMACY" })).toEqual(["Pharmacy has not finished this refill"]);
      expect(visitCompletionBlockers({ ...refill, orders: [{ status: "REQUESTED", displayName: "Amlodipine" }] }).join(" ")).toContain("Amlodipine");
      expect(visitCompletionBlockers({ ...refill, invoice: { ...refill.invoice, payments: [] } }).join(" ")).toContain("500.00");
    });
    it("follows normal clinical closure once a clinician saw the patient", () => {
      const escalated = { ...refill, encounters: [{ status: "DRAFT" }] };
      expect(isRefillOnlyVisit(escalated)).toBe(false);
      expect(visitCompletionBlockers(escalated)).toEqual(expect.arrayContaining(["Clinical consultation is not signed", "A clinician must close the visit before financial completion"]));
    });
    it("applies only to the Medicine refill clinic", () => {
      expect(visitCompletionBlockers({ ...refill, clinic: "Outpatient" })).toContain("Clinical consultation is not signed");
    });
  });
});
