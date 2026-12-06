import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), replay: vi.fn(), invoice: vi.fn(), create: vi.fn(), update: vi.fn(), invoiceUpdate: vi.fn(), queue: vi.fn(), audit: vi.fn(), find: vi.fn(), invoiceOrThrow: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";
import { POST as REVERSE } from "./[discountId]/reverse/route";

const actor = { id: "cashier", facilityId: "facility-a", sessionId: "s" };
const key = "7f1d2a7e-8a7b-4c1e-9d3f-111111111111";
const invoice = (over: Record<string, unknown> = {}) => ({
  id: "inv", visitId: "visit", status: "OPEN", currency: "KES",
  items: [{ serviceCode: "CONSULT-GEN", quantity: "1", unitPrice: "500" }, { serviceCode: "PROC-X", quantity: "1", unitPrice: "1500" }],
  payments: [], discounts: [],
  visit: { priority: "ROUTINE", visitType: "NEW", clinic: "Outpatient", status: "IN_CONSULTATION", orders: [], coverages: [] },
  ...over,
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.create.mockImplementation(async ({ data }) => ({ id: "disc", ...data }));
  mocks.update.mockImplementation(async ({ data }) => ({ id: "disc", ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({
    invoiceDiscount: { findUnique: mocks.replay, create: mocks.create, findFirst: mocks.find, update: mocks.update },
    invoice: { findFirst: mocks.invoice, update: mocks.invoiceUpdate, findFirstOrThrow: mocks.invoiceOrThrow },
    queueEntry: { updateMany: mocks.queue },
  }));
});
const give = (body: Record<string, unknown>) => POST(new Request("https://t", { method: "POST", body: JSON.stringify({ idempotencyKey: key, reason: "Hardship approved by manager", ...body }) }), { params: Promise.resolve({ id: "inv" }) });

describe("invoice discounts API", () => {
  it("needs billing.write and gives exactly 10%, recording actor, reason and amounts", async () => {
    mocks.invoice.mockResolvedValue(invoice());
    const response = await give({ amount: 200 });
    expect(mocks.permission).toHaveBeenCalledWith("billing.write");
    expect(response.status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ facilityId: "facility-a", invoiceId: "inv", createdById: "cashier", reason: "Hardship approved by manager" });
    expect(Number(mocks.create.mock.calls[0][0].data.amount)).toBe(200);
    expect(Number(mocks.create.mock.calls[0][0].data.eligibleAmount)).toBe(2000);
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "INVOICE_DISCOUNT_GIVEN", afterHash: expect.stringContaining("balance:1800.00") }));
    expect((await response.json()).balance).toBe(1800);
  });

  it("refuses 10.01% and a second discount past the cumulative cap", async () => {
    mocks.invoice.mockResolvedValue(invoice());
    expect((await give({ amount: 200.01 })).status).toBe(422);
    mocks.invoice.mockResolvedValue(invoice({ discounts: [{ amount: "150" }] }));
    expect((await give({ amount: 50.01 })).status).toBe(422);
    expect((await give({ amount: 50 })).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("refuses visits with payer cover and closed invoices", async () => {
    mocks.invoice.mockResolvedValue(invoice({ visit: { ...invoice().visit, coverages: [{ id: "c" }] } }));
    expect((await give({ amount: 10 })).status).toBe(409);
    mocks.invoice.mockResolvedValue(invoice({ status: "PAID" }));
    expect((await give({ amount: 10 })).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("marks the invoice paid when the discount clears the balance", async () => {
    mocks.invoice.mockResolvedValue(invoice({ payments: [{ amount: "1800" }] }));
    expect((await give({ amount: 200 })).status).toBe(201);
    expect(mocks.invoiceUpdate.mock.calls[0][0].data.status).toBe("PAID");
  });

  it("replays an identical request and refuses a reused key with other details", async () => {
    mocks.replay.mockResolvedValue({ id: "disc", invoiceId: "inv", facilityId: "facility-a", amount: "200", reason: "Hardship approved by manager" });
    expect((await give({ amount: 200 })).status).toBe(200);
    expect((await give({ amount: 100 })).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("reports the storage cap guard as a validation problem", async () => {
    mocks.invoice.mockResolvedValue(invoice());
    mocks.create.mockRejectedValue(new Error("invoice discounts may not exceed 10% of the charges"));
    expect((await give({ amount: 100 })).status).toBe(422);
  });

  it("reverses once with billing.reverse and a reason, restoring the balance", async () => {
    const reverse = (reason: string) => REVERSE(new Request("https://t", { method: "POST", body: JSON.stringify({ reason }) }), { params: Promise.resolve({ id: "inv", discountId: "disc" }) });
    mocks.find.mockResolvedValue({ id: "disc", amount: "200", reversedAt: null });
    mocks.invoiceOrThrow.mockResolvedValue(invoice({ discounts: [{ amount: "200" }] }));
    expect((await reverse("no")).status).toBe(422);
    const response = await reverse("Given in error");
    expect(mocks.permission).toHaveBeenLastCalledWith("billing.reverse");
    expect(response.status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({ reversedById: "cashier", reversalReason: "Given in error" });
    expect((await response.json()).balance).toBe(2000);
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "INVOICE_DISCOUNT_REVERSED" }));
    mocks.find.mockResolvedValue({ id: "disc", amount: "200", reversedAt: new Date() });
    expect((await reverse("Given in error")).status).toBe(409);
  });
});
