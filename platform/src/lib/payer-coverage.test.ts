import { describe, expect, it } from "vitest";
import {
  contributionRuleApplies,
  coverageInputSchema,
  coverageProblem,
  invoiceSplit,
  shareDecisionProblem,
  shareDecisionSchema,
} from "./payer-coverage";

const sha = { id: "sha", type: "SHA", active: true };
const insurer = { id: "ins", type: "PRIVATE_INSURER", active: true };
const payerId = "11111111-1111-4111-8111-111111111111";

describe("coverage input", () => {
  it("requires evidence before eligibility is recorded as verified", () => {
    const result = coverageInputSchema.safeParse({ payerId, memberNumber: "SHA123", eligibilityStatus: "VERIFIED_BY_STAFF" });
    expect(result.success).toBe(false);
    expect(coverageInputSchema.parse({ payerId, memberNumber: "SHA123", eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-1" }).eligibilityReference).toBe("ELIG-1");
  });

  it("defaults eligibility to not checked and never infers it", () => {
    expect(coverageInputSchema.parse({ payerId, memberNumber: "SHA123" }).eligibilityStatus).toBe("NOT_CHECKED");
  });

  it("requires the principal member number for dependants", () => {
    expect(coverageInputSchema.safeParse({ payerId, memberNumber: "M-2", relationshipToPrincipal: "CHILD" }).success).toBe(false);
    expect(coverageInputSchema.safeParse({ payerId, memberNumber: "M-2", relationshipToPrincipal: "CHILD", principalMemberNumber: "M-1" }).success).toBe(true);
  });
});

describe("coverage against payer and patient", () => {
  it("binds SHA cover to the SHA number in the patient record", () => {
    expect(coverageProblem({ memberNumber: "SHA123" }, sha, null)).toMatch(/SHA number/);
    expect(coverageProblem({ memberNumber: "SHA999" }, sha, "SHA123")).toMatch(/must match/);
    expect(coverageProblem({ memberNumber: " sha123 " }, sha, "SHA123")).toBeNull();
  });

  it("rejects inactive payers and SHA funds on other insurers", () => {
    expect(coverageProblem({ memberNumber: "X1" }, { ...insurer, active: false }, null)).toMatch(/inactive/);
    expect(coverageProblem({ memberNumber: "X1", shaFund: "PHF" }, insurer, null)).toMatch(/SHA fund/);
    expect(coverageProblem({ memberNumber: "X1" }, insurer, null)).toBeNull();
    expect(coverageProblem({ memberNumber: "X1" }, null, null)).toMatch(/registered payer/);
  });
});

describe("patient contribution rules", () => {
  const rules = [
    { payerId: "ins", fund: null, reason: "SCHEME_COPAY", active: true },
    { payerId: "sha", fund: "ECCIF", reason: "ABOVE_BENEFIT_LIMIT", active: true },
    { payerId: "sha", fund: null, reason: "SCHEME_COPAY", active: false },
  ];

  it("matches payer, reason and fund; ignores retired rules", () => {
    expect(contributionRuleApplies(rules, "ins", null, "SCHEME_COPAY")).toBe(true);
    expect(contributionRuleApplies(rules, "sha", "ECCIF", "ABOVE_BENEFIT_LIMIT")).toBe(true);
    expect(contributionRuleApplies(rules, "sha", "SHIF", "ABOVE_BENEFIT_LIMIT")).toBe(false);
    expect(contributionRuleApplies(rules, "sha", null, "SCHEME_COPAY")).toBe(false);
  });

  it("allows full payer cover without a reason", () => {
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 0, payerId: "sha", rules: [] })).toBeNull();
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 0, reason: "SCHEME_COPAY", payerId: "sha", rules: [] })).toMatch(/Remove the reason/);
  });

  it("refuses an SHA co-payment when no approved contract rule exists", () => {
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 100, reason: "SCHEME_COPAY", payerId: "sha", fund: "PHF", rules })).toMatch(/no approved contract rule/);
  });

  it("allows a ruled co-payment and a ruled top-up with the limit recorded", () => {
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 100, reason: "SCHEME_COPAY", payerId: "ins", rules })).toBeNull();
    expect(shareDecisionProblem({ lineTotal: 5000, patientShareAmount: 1200, reason: "ABOVE_BENEFIT_LIMIT", payerId: "sha", fund: "ECCIF", rules })).toMatch(/benefit limit/);
    expect(shareDecisionProblem({ lineTotal: 5000, patientShareAmount: 1200, reason: "ABOVE_BENEFIT_LIMIT", note: "ICU daily limit per circular", payerId: "sha", fund: "ECCIF", rules })).toBeNull();
  });

  it("treats not-covered and patient-elected as whole-line, explained decisions", () => {
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 200, reason: "NOT_COVERED", note: "Outside package", payerId: "sha", rules: [] })).toMatch(/whole line/);
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 500, reason: "NOT_COVERED", payerId: "sha", rules: [] })).toMatch(/Explain/);
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 500, reason: "NOT_COVERED", note: "Cosmetic item outside benefit package", payerId: "sha", rules: [] })).toBeNull();
  });

  it("rejects a co-payment that leaves nothing for the payer, and out-of-range shares", () => {
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 500, reason: "SCHEME_COPAY", payerId: "ins", rules })).toMatch(/leave part of the line/);
    expect(shareDecisionProblem({ lineTotal: 500, patientShareAmount: 600, reason: "SCHEME_COPAY", payerId: "ins", rules })).toMatch(/between zero/);
  });

  it("validates decision payload money precision", () => {
    expect(shareDecisionSchema.safeParse({ decisions: [{ invoiceItemId: payerId, patientShareAmount: 10.005 }] }).success).toBe(false);
  });
});

describe("invoice split", () => {
  const items = [
    { id: "consult", quantity: 1, unitPrice: 500 },
    { id: "fbc", quantity: 1, unitPrice: 600 },
  ];

  it("makes a cash visit entirely patient-pay", () => {
    const split = invoiceSplit({ items, payments: [{ amount: 300 }], claims: [] }, false);
    expect(split).toMatchObject({ total: 1100, patientResponsibility: 1100, patientBalance: 800, undecidedTotal: 0 });
  });

  it("collects nothing from a covered patient until lines are decided", () => {
    const split = invoiceSplit({ items, payments: [], claims: [] }, true);
    expect(split).toMatchObject({ patientResponsibility: 0, patientBalance: 0, undecidedTotal: 1100 });
    expect(split.undecidedItemIds).toEqual(["consult", "fbc"]);
  });

  it("separates payer and patient shares on a covered visit with a co-payment", () => {
    const split = invoiceSplit({
      items: [
        { ...items[0], patientShareAmount: 100, patientShareReason: "SCHEME_COPAY" },
        { ...items[1], patientShareAmount: 0 },
      ],
      payments: [{ amount: 100, status: "CONFIRMED" }, { amount: 50, status: "REVERSED" }],
      claims: [{ status: "SUBMITTED", amount: 1000, lines: [{ invoiceItemId: "consult" }, { invoiceItemId: "fbc" }] }],
    }, true);
    expect(split).toMatchObject({ payerResponsibility: 1000, patientResponsibility: 100, patientPaid: 100, patientBalance: 0, claimedTotal: 1000 });
    expect(split.items.every((item) => item.claimed)).toBe(true);
  });

  it("ignores cancelled and rejected claims", () => {
    const split = invoiceSplit({ items, payments: [], claims: [{ status: "CANCELLED", amount: 1100, lines: [{ invoiceItemId: "fbc" }] }, { status: "REJECTED", amount: 500 }] }, false);
    expect(split.patientResponsibility).toBe(1100);
    expect(split.items.some((item) => item.claimed)).toBe(false);
  });
});
