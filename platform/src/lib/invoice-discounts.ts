import { z } from "zod";

/**
 * Owner rule (UX/UI brief): discounts are optional and capped at 10% cumulative of the
 * eligible pre-discount charges. They apply only to cash visits; with payer cover the
 * payer's rules govern the patient share. The database trigger enforces the same cap
 * under a row lock, so this module is the readable, testable copy of the rule.
 *
 * A discount reduces what the patient owes, so every balance treats active discounts
 * like confirmed payments. Cash takings and receipts never include them.
 */
export const DISCOUNT_CAP_PERCENT = 10;
export const ACTIVE_DISCOUNTS = { where: { reversedAt: null }, select: { amount: true } } as const;

const toCents = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
};
const fromCents = (cents: number) => cents / 100;

/** Total of active discounts (rows already filtered to reversedAt null, or carrying it). */
export function discountTotal(discounts: readonly { amount: unknown; reversedAt?: Date | string | null }[] | undefined) {
  return fromCents((discounts ?? []).filter(item => !item.reversedAt).reduce((sum, item) => sum + toCents(item.amount), 0));
}

/** Charges before any discount, in whole cents. */
export function eligibleCharges(items: readonly { quantity: unknown; unitPrice: unknown }[]) {
  return fromCents(items.reduce((sum, item) => sum + Math.round(Number(item.quantity) * toCents(item.unitPrice)), 0));
}

/** The most that may still be discounted, never negative. Integer cents avoid float drift. */
export function discountHeadroom(eligible: number, alreadyDiscounted: number) {
  const capCents = Math.floor((toCents(eligible) * DISCOUNT_CAP_PERCENT) / 100);
  return fromCents(Math.max(0, capCents - toCents(alreadyDiscounted)));
}

export function discountProblem(input: { covered: boolean; status: string; eligible: number; alreadyDiscounted: number; amount: number; balance: number }) {
  if (input.covered) return "Discounts apply only to cash visits. With payer cover, the payer's rules decide the patient share.";
  if (["VOID", "PAID"].includes(input.status)) return "This invoice is closed; a discount can no longer be given.";
  if (input.eligible <= 0) return "There are no charges on this invoice to discount.";
  const headroom = discountHeadroom(input.eligible, input.alreadyDiscounted);
  if (toCents(input.amount) > toCents(headroom))
    return `Discounts are capped at ${DISCOUNT_CAP_PERCENT}% of the charges. At most KES ${headroom.toFixed(2)} more can be discounted on this invoice.`;
  if (toCents(input.amount) > toCents(input.balance)) return `The discount cannot exceed the outstanding balance of KES ${input.balance.toFixed(2)}.`;
  return null;
}

const money = z.coerce.number().positive().max(100000000)
  .refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "Use at most two decimal places");

export const discountSchema = z.object({
  idempotencyKey: z.uuid(),
  amount: money,
  reason: z.string().trim().min(5, "Give the reason for the discount").max(300),
}).strict();

export const discountReversalSchema = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
