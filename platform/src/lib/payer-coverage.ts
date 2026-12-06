import { z } from "zod";
import { SHA_DRAFT_CONTRACT, type ShaFund } from "./sha";

// Payment arrangements supported for a visit:
//   * Cash / self-pay: no active VisitCoverage. Every invoice line is patient-pay.
//   * SHA (primary statutory cover), private insurer or employer scheme: one active
//     VisitCoverage. Each invoice line must be explicitly split between the payer and
//     the patient before money is collected or a claim is prepared.
//   * Co-pay: a patient share on a payer-covered line. It is allowed only for reasons
//     the facility has backed with an approved contract rule (PayerContributionRule).
// Nothing here infers eligibility, benefits or tariffs; staff record what the payer
// confirmed and the facility's contract allows.

export const payerTypes = ["SHA", "PRIVATE_INSURER", "EMPLOYER"] as const;
export type PayerType = (typeof payerTypes)[number];

export const shaFunds = SHA_DRAFT_CONTRACT.funds.map((fund) => fund.code) as [ShaFund, ...ShaFund[]];

export const eligibilityStatuses = ["NOT_CHECKED", "PENDING", "VERIFIED_BY_STAFF", "NOT_ELIGIBLE"] as const;

export const relationshipsToPrincipal = ["SELF", "SPOUSE", "CHILD", "OTHER_DEPENDANT"] as const;

/** Whole line paid by the patient: service outside cover, or patient chose to pay. */
export const fullLineShareReasons = ["NOT_COVERED", "PATIENT_ELECTED"] as const;
/** Partial patient contribution on a covered line; needs an approved contract rule. */
export const ruleGovernedShareReasons = ["SCHEME_COPAY", "ABOVE_BENEFIT_LIMIT"] as const;
export const patientShareReasons = [...fullLineShareReasons, ...ruleGovernedShareReasons] as const;
export type PatientShareReason = (typeof patientShareReasons)[number];

export const patientShareReasonLabels: Record<PatientShareReason, string> = {
  NOT_COVERED: "Service not covered by this payer",
  PATIENT_ELECTED: "Patient chose to pay for this service",
  SCHEME_COPAY: "Scheme co-payment",
  ABOVE_BENEFIT_LIMIT: "Amount above the payer benefit limit",
};

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((value) => (value ? value : undefined));

export const coverageInputSchema = z
  .object({
    payerId: z.uuid(),
    memberNumber: z.string().trim().min(2).max(100),
    principalMemberNumber: optionalText(100),
    relationshipToPrincipal: z.enum(relationshipsToPrincipal).optional(),
    shaFund: z.enum(shaFunds).optional(),
    schemeName: optionalText(160),
    eligibilityStatus: z.enum(eligibilityStatuses).default("NOT_CHECKED"),
    eligibilityReference: optionalText(160),
    preauthorisationReference: optionalText(160),
  })
  .superRefine((value, context) => {
    if (value.eligibilityStatus === "VERIFIED_BY_STAFF" && !value.eligibilityReference)
      context.addIssue({ code: "custom", path: ["eligibilityReference"], message: "Record the eligibility confirmation reference given by the payer" });
    if (value.relationshipToPrincipal && value.relationshipToPrincipal !== "SELF" && !value.principalMemberNumber)
      context.addIssue({ code: "custom", path: ["principalMemberNumber"], message: "Record the principal member number for a dependant" });
  });
export type CoverageInput = z.infer<typeof coverageInputSchema>;

export const eligibilityUpdateSchema = z
  .object({
    eligibilityStatus: z.enum(eligibilityStatuses),
    eligibilityReference: optionalText(160),
    preauthorisationReference: optionalText(160),
  })
  .superRefine((value, context) => {
    if (value.eligibilityStatus === "VERIFIED_BY_STAFF" && !value.eligibilityReference)
      context.addIssue({ code: "custom", path: ["eligibilityReference"], message: "Record the eligibility confirmation reference given by the payer" });
  });

export const coverageChangeSchema = z.object({
  coverage: coverageInputSchema.nullable(),
  reason: z.string().trim().min(5).max(500),
});

const money = z.coerce
  .number()
  .min(0)
  .max(100000000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "Use at most two decimal places");

export const shareDecisionSchema = z.object({
  decisions: z
    .array(
      z.object({
        invoiceItemId: z.uuid(),
        patientShareAmount: money,
        reason: z.enum(patientShareReasons).optional(),
        note: optionalText(500),
      }),
    )
    .min(1)
    .max(200),
});

export const payerCreateSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/, "Use 2-32 letters, digits, '-' or '_'"),
  name: z.string().trim().min(2).max(160),
  type: z.enum(["PRIVATE_INSURER", "EMPLOYER"]),
  notes: optionalText(500),
});

export const payerUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    active: z.boolean().optional(),
    notes: optionalText(500),
    reason: z.string().trim().min(5).max(500),
  })
  .refine((value) => value.name !== undefined || value.active !== undefined || value.notes !== undefined, "Nothing to change");

export const contributionRuleCreateSchema = z.object({
  reason: z.enum(ruleGovernedShareReasons),
  fund: z.enum(shaFunds).optional(),
  evidenceReference: z.string().trim().min(3).max(200),
  notes: optionalText(500),
});

export const contributionRuleRetireSchema = z.object({ reason: z.string().trim().min(5).max(500) });

export type PayerSummary = { id: string; type: PayerType | string; active: boolean };
export type ContributionRuleSummary = { payerId: string; fund: string | null; reason: string; active: boolean };

export function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

export function lineTotal(item: { quantity: unknown; unitPrice: unknown }) {
  return roundMoney(Number(item.quantity) * Number(item.unitPrice));
}

/** Validates a coverage against its payer and the patient record. Returns an error message or null. */
export function coverageProblem(
  input: Pick<CoverageInput, "memberNumber" | "shaFund">,
  payer: PayerSummary | null | undefined,
  patientShaNumber: string | null | undefined,
) {
  if (!payer) return "Select a registered payer";
  if (!payer.active) return "This payer is inactive. Choose an active payer or record the visit as cash";
  if (payer.type === "SHA") {
    if (!patientShaNumber) return "Record the patient's SHA number in the patient record before selecting SHA cover";
    if (patientShaNumber.trim().toUpperCase() !== input.memberNumber.trim().toUpperCase())
      return "The SHA member number must match the SHA number in the patient record";
  } else if (input.shaFund) {
    return "An SHA fund can only be recorded for SHA cover";
  }
  return null;
}

export function contributionRuleApplies(
  rules: readonly ContributionRuleSummary[],
  payerId: string,
  fund: string | null | undefined,
  reason: string,
) {
  return rules.some(
    (rule) => rule.active && rule.payerId === payerId && rule.reason === reason && (rule.fund === null || rule.fund === (fund ?? null)),
  );
}

/** Validates one payer/patient split decision. Returns an error message or null. */
export function shareDecisionProblem(input: {
  lineTotal: number;
  patientShareAmount: number;
  reason?: PatientShareReason;
  note?: string;
  payerId: string;
  fund?: string | null;
  rules: readonly ContributionRuleSummary[];
}) {
  const share = roundMoney(input.patientShareAmount);
  if (share < 0 || share > input.lineTotal + 0.001) return "The patient share must be between zero and the line total";
  if (share === 0) return input.reason ? "Remove the reason when the payer covers the whole line" : null;
  if (!input.reason) return "Select the reason the patient pays part of this line";
  if ((fullLineShareReasons as readonly string[]).includes(input.reason)) {
    if (Math.abs(share - input.lineTotal) > 0.001) return `${patientShareReasonLabels[input.reason]}: the patient pays the whole line`;
    if (!input.note || input.note.length < 5) return "Explain why the patient pays this line (at least 5 characters)";
    return null;
  }
  if (share >= input.lineTotal - 0.001) return "A co-payment or top-up must leave part of the line for the payer; use 'not covered' when the payer pays nothing";
  if (!contributionRuleApplies(input.rules, input.payerId, input.fund, input.reason))
    return "This payer has no approved contract rule allowing this patient contribution. Ask a finance manager to record the contract reference first";
  if (input.reason === "ABOVE_BENEFIT_LIMIT" && (!input.note || input.note.length < 5)) return "Record the benefit limit or approval that this amount exceeds";
  return null;
}

type SplitItem = {
  id: string;
  quantity: unknown;
  unitPrice: unknown;
  patientShareAmount?: unknown;
  patientShareReason?: string | null;
};
type SplitClaim = { status: string; amount: unknown; lines?: { invoiceItemId: string }[] };
type SplitPayment = { status?: string; amount: unknown };

export type InvoiceSplit = {
  covered: boolean;
  total: number;
  payerResponsibility: number;
  patientResponsibility: number;
  undecidedTotal: number;
  undecidedItemIds: string[];
  claimedTotal: number;
  patientPaid: number;
  patientBalance: number;
  items: {
    id: string;
    lineTotal: number;
    decided: boolean;
    patientShare: number;
    payerShare: number;
    reason: string | null;
    claimed: boolean;
  }[];
};

const liveClaim = (status: string) => status !== "CANCELLED" && status !== "REJECTED";

/**
 * Splits an invoice between payer and patient.
 * Cash visit: the patient owes everything not already on a live claim (legacy behaviour).
 * Covered visit: the patient owes only decided patient shares; undecided lines are owed by
 * nobody yet, so they cannot be collected from the patient.
 */
export function invoiceSplit(
  invoice: { items: SplitItem[]; payments: SplitPayment[]; claims: SplitClaim[] },
  covered: boolean,
): InvoiceSplit {
  const claimedItems = new Set(
    invoice.claims.filter((claim) => liveClaim(claim.status)).flatMap((claim) => (claim.lines || []).map((line) => line.invoiceItemId)),
  );
  const claimedTotal = roundMoney(invoice.claims.filter((claim) => liveClaim(claim.status)).reduce((sum, claim) => sum + Number(claim.amount), 0));
  const patientPaid = roundMoney(
    invoice.payments.filter((payment) => !payment.status || payment.status === "CONFIRMED").reduce((sum, payment) => sum + Number(payment.amount), 0),
  );
  const items = invoice.items.map((item) => {
    const total = lineTotal(item);
    const decided = item.patientShareAmount !== null && item.patientShareAmount !== undefined;
    const patientShare = covered ? (decided ? roundMoney(Number(item.patientShareAmount)) : 0) : total;
    return {
      id: item.id,
      lineTotal: total,
      decided: covered ? decided : true,
      patientShare,
      payerShare: covered && decided ? roundMoney(total - patientShare) : 0,
      reason: covered && decided ? item.patientShareReason ?? null : null,
      claimed: claimedItems.has(item.id),
    };
  });
  const total = roundMoney(items.reduce((sum, item) => sum + item.lineTotal, 0));
  const undecided = items.filter((item) => !item.decided);
  const undecidedTotal = roundMoney(undecided.reduce((sum, item) => sum + item.lineTotal, 0));
  const payerResponsibility = roundMoney(items.reduce((sum, item) => sum + item.payerShare, 0));
  const patientResponsibility = covered
    ? roundMoney(items.reduce((sum, item) => sum + item.patientShare, 0))
    : roundMoney(Math.max(0, total - claimedTotal));
  return {
    covered,
    total,
    payerResponsibility,
    patientResponsibility,
    undecidedTotal,
    undecidedItemIds: undecided.map((item) => item.id),
    claimedTotal,
    patientPaid,
    patientBalance: roundMoney(Math.max(0, patientResponsibility - patientPaid)),
    items,
  };
}
