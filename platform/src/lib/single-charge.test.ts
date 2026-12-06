import { describe, expect, it } from "vitest";
import { duplicateChargeMessage } from "./single-charge";

describe("duplicate charge refusals", () => {
  it.each([
    [{ code: "P2002", meta: { target: "InvoiceItem_single_order_charge_key" } }, "This service is already charged on this visit's invoice."],
    [{ code: "P2002", meta: { target: ["InvoiceItem_single_consultation_fee_key"] } }, "This visit already has its consultation fee."],
    [new Error("ERROR: this test is already requested for this visit"), "This test is already requested for this visit and awaits its result."],
    [new Error("db error: this charge is already on an active claim"), "This charge is already on an active claim."],
  ])("translates %j", (error, message) => expect(duplicateChargeMessage(error)).toBe(message));
  it("ignores unrelated errors", () => {
    expect(duplicateChargeMessage(new Error("connection reset"))).toBeNull();
    expect(duplicateChargeMessage(null)).toBeNull();
  });
});
