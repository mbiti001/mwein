import { describe, expect, it } from "vitest";
import { discountHeadroom, discountProblem, discountSchema, discountTotal, eligibleCharges } from "./invoice-discounts";

const base = { covered: false, status: "OPEN", eligible: 2000, alreadyDiscounted: 0, balance: 2000 };

describe("invoice discounts", () => {
  it("accepts exactly 10% and refuses 10.01%", () => {
    expect(discountProblem({ ...base, amount: 200 })).toBeNull();
    expect(discountProblem({ ...base, amount: 200.01 })).toMatch(/capped at 10%/);
  });

  it("applies the cap cumulatively across repeated discounts", () => {
    expect(discountHeadroom(2000, 150)).toBe(50);
    expect(discountProblem({ ...base, alreadyDiscounted: 150, amount: 50 })).toBeNull();
    expect(discountProblem({ ...base, alreadyDiscounted: 150, amount: 50.01 })).toMatch(/KES 50.00 more/);
    expect(discountHeadroom(2000, 250)).toBe(0);
  });

  it("rounds the cap down to whole cents", () => {
    expect(discountHeadroom(333.33, 0)).toBe(33.33);
    expect(eligibleCharges([{ quantity: "3", unitPrice: "0.10" }, { quantity: "1.5", unitPrice: "33.33" }])).toBe(50.3);
  });

  it("refuses covered visits, closed invoices and amounts above the balance", () => {
    expect(discountProblem({ ...base, covered: true, amount: 10 })).toMatch(/cash visits/);
    expect(discountProblem({ ...base, status: "PAID", amount: 10 })).toMatch(/closed/);
    expect(discountProblem({ ...base, balance: 5, amount: 10 })).toMatch(/outstanding balance/);
    expect(discountProblem({ ...base, eligible: 0, amount: 1 })).toMatch(/no charges/);
  });

  it("counts only active discounts", () => {
    expect(discountTotal([{ amount: "10.10" }, { amount: "0.20" }, { amount: "5", reversedAt: new Date() }])).toBe(10.3);
    expect(discountTotal(undefined)).toBe(0);
  });

  it("requires a reason and two-decimal amounts", () => {
    const key = "7f1d2a7e-8a7b-4c1e-9d3f-111111111111";
    expect(discountSchema.safeParse({ idempotencyKey: key, amount: 10, reason: "ok" }).success).toBe(false);
    expect(discountSchema.safeParse({ idempotencyKey: key, amount: 10.005, reason: "Staff family" }).success).toBe(false);
    expect(discountSchema.safeParse({ idempotencyKey: key, amount: "10.50", reason: "Hardship approved by manager" }).success).toBe(true);
  });
});
