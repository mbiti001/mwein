import { describe, expect, it } from "vitest";
import { daysBetween, isPostnatalReview, newbornMatchesDelivery } from "./pnc";

describe("postnatal review types", () => {
  it("counts mother and newborn reviews but not child welfare visits", () => {
    expect(isPostnatalReview("Mother postnatal review")).toBe(true);
    expect(isPostnatalReview("Newborn review")).toBe(true);
    expect(isPostnatalReview("Mother and newborn review")).toBe(true);
    expect(isPostnatalReview("Child welfare visit")).toBe(false);
    expect(isPostnatalReview(undefined)).toBe(false);
  });
  it("counts days across months", () => {
    expect(daysBetween("2026-11-28", "2026-12-06")).toBe(8);
    expect(daysBetween("2026-12-06", "2026-12-06")).toBe(0);
  });
});

describe("matching a baby's record to the delivery", () => {
  it("accepts a birth date on the delivery date or a day either side (births across midnight)", () => {
    expect(newbornMatchesDelivery({ dateOfBirth: "2026-12-01", estimatedAgeYears: null }, "2026-12-01")).toBeNull();
    expect(newbornMatchesDelivery({ dateOfBirth: "2026-12-02", estimatedAgeYears: 0 }, "2026-12-01")).toBeNull();
    expect(newbornMatchesDelivery({ dateOfBirth: "2026-11-30", estimatedAgeYears: 0 }, "2026-12-01")).toBeNull();
  });
  it("refuses a record born on another day or an older person", () => {
    expect(newbornMatchesDelivery({ dateOfBirth: "2026-11-20", estimatedAgeYears: 0 }, "2026-12-01")).toMatch(/does not match the delivery date/);
    expect(newbornMatchesDelivery({ dateOfBirth: null, estimatedAgeYears: 4 }, "2026-12-01")).toMatch(/not a baby/);
    expect(newbornMatchesDelivery({ dateOfBirth: null, estimatedAgeYears: 0 }, "2026-12-01")).toBeNull();
  });
});
