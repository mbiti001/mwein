/**
 * Owner rule (2026-12-06): cash patients pay before laboratory and pharmacy services;
 * emergencies are exempt. A visit is "cash" when it has no active payer cover (SHA, insurer
 * or employer). Patients with cover, including co-pay, follow their payer rules instead.
 *
 * The invoice keeps one ledger per visit. Payments are not allocated to individual lines, so
 * clearance compares confirmed payments with the visit's charges for the services paid in
 * advance: the consultation fee, laboratory tests and medicines. Imaging and procedures are
 * not in scope of the rule and are paid at the end of the visit as before.
 */

export type PrepaymentVisit = { priority: string; visitType: string; clinic: string };
export type ChargeLine = { serviceCode: string; quantity: unknown; unitPrice: unknown };
export type PendingMedicine = {
  status: string;
  quotedUnitPrice: unknown;
  prescription: { quantity: unknown; dispensedQuantity: unknown } | null;
};

const PREPAID_PREFIXES = ["CONSULT-", "LAB-", "MED-"] as const;
const OPEN_ORDER = ["REQUESTED", "IN_PROGRESS"];
const cents = (value: number) => Math.round(value * 100) / 100;
const number = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function isEmergencyVisit(visit: PrepaymentVisit) {
  return visit.priority === "EMERGENCY" || visit.visitType === "EMERGENCY" || visit.clinic === "Emergency";
}

/** Pay-before-service applies only to cash, non-emergency visits. */
export function prepaymentApplies(visit: PrepaymentVisit, activeCoverageCount: number) {
  return activeCoverageCount === 0 && !isEmergencyVisit(visit);
}

export function isPrepaidService(serviceCode: string) {
  return PREPAID_PREFIXES.some(prefix => serviceCode.startsWith(prefix));
}

/** Charges already on the invoice that must be paid before laboratory or pharmacy service. */
export function prepaidChargesTotal(lines: readonly ChargeLine[]) {
  return cents(lines.filter(line => isPrepaidService(line.serviceCode)).reduce((sum, line) => sum + number(line.quantity) * number(line.unitPrice), 0));
}

/** Quoted value of prescribed medicine not yet supplied (charged only when dispensed). */
export function pendingMedicineEstimate(orders: readonly PendingMedicine[]) {
  return cents(orders.filter(order => OPEN_ORDER.includes(order.status) && order.prescription).reduce((sum, order) => {
    const remaining = Math.max(0, number(order.prescription!.quantity) - number(order.prescription!.dispensedQuantity));
    return sum + remaining * number(order.quotedUnitPrice);
  }, 0));
}

/** Amount the patient must still pay before laboratory or pharmacy work can proceed. */
export function dueBeforeService(input: { lines: readonly ChargeLine[]; paid: number; pendingMedicines?: readonly PendingMedicine[] }) {
  return cents(Math.max(0, prepaidChargesTotal(input.lines) + pendingMedicineEstimate(input.pendingMedicines ?? []) - input.paid));
}

/** Laboratory may collect a specimen once posted consultation, laboratory and medicine charges are paid. */
export function laboratoryClearance(lines: readonly ChargeLine[], paid: number) {
  const outstanding = cents(Math.max(0, prepaidChargesTotal(lines) - paid));
  return { cleared: outstanding < 0.005, outstanding };
}

/** Pharmacy may supply once payments also cover the value of this supply. */
export function dispenseClearance(lines: readonly ChargeLine[], paid: number, supplyAmount: number) {
  const outstanding = cents(Math.max(0, prepaidChargesTotal(lines) + supplyAmount - paid));
  return { cleared: outstanding < 0.005, outstanding };
}

export function prepaymentMessage(service: "laboratory" | "pharmacy", outstanding: number, currency = "KES") {
  const what = service === "laboratory" ? "collecting the specimen" : "supplying this medicine";
  return `Cash payment is required before ${what}. ${currency} ${outstanding.toFixed(2)} is outstanding; send the patient to the cashier. Emergency visits are exempt.`;
}
