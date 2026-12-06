import { describe, expect, it } from "vitest";
import { dispenseClearance, dueBeforeService, isEmergencyVisit, laboratoryClearance, pendingMedicineEstimate, prepaidChargesTotal, prepaymentApplies, prepaymentMessage } from "./prepayment";

const routine = { priority: "ROUTINE", visitType: "WALK_IN", clinic: "Outpatient" };
const lines = [
  { serviceCode: "CONSULT-OUTPATIENT", quantity: 1, unitPrice: 500 },
  { serviceCode: "LAB-HB", quantity: 1, unitPrice: 300 },
  { serviceCode: "IMG-XRAY", quantity: 1, unitPrice: 1500 },
  { serviceCode: "PROC-DRESSING", quantity: 1, unitPrice: 200 },
];
const medicine = (status: string, quantity: number, dispensed: number | null, price: number | null) => ({ status, quotedUnitPrice: price, prescription: { quantity, dispensedQuantity: dispensed } });

describe("cash pay-before-service rule", () => {
  it("applies only to cash, non-emergency visits", () => {
    expect(prepaymentApplies(routine, 0)).toBe(true);
    expect(prepaymentApplies(routine, 1)).toBe(false);
    for (const emergency of [{ ...routine, priority: "EMERGENCY" }, { ...routine, visitType: "EMERGENCY" }, { ...routine, clinic: "Emergency" }]) {
      expect(isEmergencyVisit(emergency)).toBe(true);
      expect(prepaymentApplies(emergency, 0)).toBe(false);
    }
    expect(prepaymentApplies({ ...routine, priority: "URGENT" }, 0)).toBe(true);
  });
  it("counts consultation, laboratory and medicine charges, not imaging or procedures", () => {
    expect(prepaidChargesTotal(lines)).toBe(800);
    expect(prepaidChargesTotal([...lines, { serviceCode: "MED-PCM", quantity: "10", unitPrice: "2.50" }])).toBe(825);
  });
  it("values only the unsupplied quantity of open prescriptions", () => {
    expect(pendingMedicineEstimate([medicine("REQUESTED", 10, null, 5), medicine("IN_PROGRESS", 10, 4, 5), medicine("COMPLETED", 10, 10, 5), medicine("CANCELLED", 3, null, 9), medicine("DRAFT", 2, null, 9)])).toBe(80);
    expect(pendingMedicineEstimate([{ status: "REQUESTED", quotedUnitPrice: 5, prescription: null }])).toBe(0);
  });
  it("clears the laboratory once posted prepaid charges are paid", () => {
    expect(laboratoryClearance(lines, 0)).toEqual({ cleared: false, outstanding: 800 });
    expect(laboratoryClearance(lines, 799.99)).toEqual({ cleared: false, outstanding: 0.01 });
    expect(laboratoryClearance(lines, 800)).toEqual({ cleared: true, outstanding: 0 });
  });
  it("clears a supply only when payments also cover it", () => {
    expect(dispenseClearance(lines, 800, 50)).toEqual({ cleared: false, outstanding: 50 });
    expect(dispenseClearance(lines, 850, 50).cleared).toBe(true);
  });
  it("reports the amount due before service including medicine to be supplied", () => {
    expect(dueBeforeService({ lines, paid: 0, pendingMedicines: [medicine("REQUESTED", 10, null, 5)] })).toBe(850);
    expect(dueBeforeService({ lines, paid: 900 })).toBe(0);
  });
  it("tells staff what to do", () => {
    expect(prepaymentMessage("laboratory", 300)).toContain("KES 300.00 is outstanding; send the patient to the cashier");
    expect(prepaymentMessage("pharmacy", 50, "KES")).toContain("before supplying this medicine");
  });
});
