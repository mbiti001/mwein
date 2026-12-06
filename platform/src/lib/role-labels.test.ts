import { describe, expect, it } from "vitest";
import { roleLabel, rolesSummary } from "./role-labels";

describe("role labels", () => {
  it("reads role codes as plain words", () => {
    expect(roleLabel("SYSTEM_ADMIN")).toBe("System admin");
    expect(roleLabel("DATA_PROTECTION_OFFICER")).toBe("Data protection officer");
    expect(roleLabel("NURSE")).toBe("Nurse");
  });
  it("lists up to three roles and shortens longer lists", () => {
    expect(rolesSummary(["RECEPTION", "BILLING"])).toBe("Reception · Billing");
    expect(rolesSummary(["SYSTEM_ADMIN", "RECEPTION", "NURSE", "CLINICIAN", "BILLING"])).toBe("System admin · Reception · Nurse and 2 more roles");
  });
  it("falls back when no role is present", () => {
    expect(rolesSummary(undefined)).toBe("Clinical operations");
    expect(rolesSummary([])).toBe("Clinical operations");
  });
});
