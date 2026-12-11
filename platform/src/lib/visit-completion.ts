import { discountTotal } from "@/lib/invoice-discounts";
import { REFILL_CLINIC } from "@/lib/refills";

type CompletionVisit = {
  status: string;
  clinic?: string | null;
  clinicallyClosedAt?: Date | string | null;
  dispositionRecord?: null | { outcome: string };
  encounters: { status: string }[];
  orders: { status: string; displayName?: string }[];
  invoice: null | {
    status: string;
    items: { quantity: unknown; unitPrice: unknown }[];
    payments: { status: string; amount: unknown }[];
    discounts?: { amount: unknown; reversedAt?: Date | string | null }[];
    claims: { status: string; amount: unknown }[];
  };
};

/**
 * A Medicine refill visit that pharmacy served without sending the patient to a clinician.
 * It has no consultation to sign or discharge, so it closes once pharmacy has handed it to
 * billing (AWAITING_PAYMENT), its orders are resolved and the invoice is covered. A refill
 * visit with any encounter follows the normal clinical closure rules.
 */
export function isRefillOnlyVisit(visit: { clinic?: string | null; encounters: unknown[] }) {
  return visit.clinic === REFILL_CLINIC && visit.encounters.length === 0;
}

export function visitCompletionBlockers(visit: CompletionVisit) {
  const blockers: string[] = [];
  if (["COMPLETED", "CANCELLED", "ADMITTED"].includes(visit.status)) blockers.push(`Visit is already ${visit.status.toLowerCase()}`);
  if (isRefillOnlyVisit(visit)) {
    if (visit.status !== "AWAITING_PAYMENT" && !["COMPLETED", "CANCELLED", "ADMITTED"].includes(visit.status))
      blockers.push("Pharmacy has not finished this refill");
  } else {
    if (!visit.encounters.some(item => ["SIGNED", "CORRECTED"].includes(item.status))) blockers.push("Clinical consultation is not signed");
    if (!visit.dispositionRecord) blockers.push("Clinical discharge disposition is not recorded");
    if (!visit.clinicallyClosedAt) blockers.push("A clinician must close the visit before financial completion");
  }
  const openOrders = visit.orders.filter(item => ["DRAFT", "REQUESTED", "IN_PROGRESS"].includes(item.status));
  if (openOrders.length) blockers.push(`Resolve ${openOrders.length} open order${openOrders.length === 1 ? "" : "s"}: ${openOrders.slice(0, 3).map(item => item.displayName || "unnamed order").join(", ")}`);
  if (!visit.invoice) blockers.push("Visit has no invoice");
  if (visit.invoice) {
    const total = visit.invoice.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0);
    const paid = visit.invoice.payments.filter(item => item.status === "CONFIRMED").reduce((sum, item) => sum + Number(item.amount), 0) + discountTotal(visit.invoice.discounts);
    const covered = visit.invoice.claims.filter(item => ["SUBMITTED", "APPROVED", "PAID"].includes(item.status)).reduce((sum, item) => sum + Number(item.amount), 0);
    const balance = Math.max(0, total - paid - covered);
    if (balance > 0.001) blockers.push(`Invoice has an uncovered balance of ${balance.toFixed(2)}`);
  }
  return blockers;
}
