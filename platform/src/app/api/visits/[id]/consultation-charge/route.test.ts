import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(), transaction: vi.fn(), visit: vi.fn(), visitOutside: vi.fn(), clinics: vi.fn(),
  tariff: vi.fn(), create: vi.fn(), invoiceUpdate: vi.fn(), audit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/clinic-registry-db", () => ({ facilityClinics: mocks.clinics }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, visit: { findFirst: mocks.visitOutside } } }));
import { POST } from "./route";

const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s" };
const fpClinic = { code: "FP", checkInName: "Family Planning", tariffCode: "CONSULT-FAMILY PLANNING", active: true, consultationRule: "ON_CLINICIAN_REQUEST" };
const visit = (over: Record<string, unknown> = {}) => ({
  id: "visit", clinic: "Family Planning", clinicCode: "FP", status: "IN_CONSULTATION", clinicallyClosedAt: null,
  invoice: { id: "inv", status: "OPEN", items: [] }, ...over,
});
const tariff = { id: "cat", active: true, currency: "KES", unitPrice: "500.00", priceVersions: [{ id: "pv", unitPrice: "500.00", effectiveFrom: new Date("2026-01-01") }] };
const add = (body: Record<string, unknown> = { reason: "Side effects needed a clinical review" }) =>
  POST(new Request("https://t", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "visit" }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.clinics.mockResolvedValue([fpClinic, { code: "OPD", checkInName: "Outpatient", tariffCode: "CONSULT-OUTPATIENT", active: true, consultationRule: "AT_CHECK_IN" }]);
  mocks.tariff.mockResolvedValue(tariff);
  mocks.create.mockImplementation(async ({ data }) => ({ id: "line", ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({
    visit: { findFirst: mocks.visit }, catalogItem: { findUnique: mocks.tariff },
    invoiceItem: { create: mocks.create }, invoice: { update: mocks.invoiceUpdate },
  }));
});

describe("clinician-requested consultation fee", () => {
  it("needs encounter.write and adds one KES 500 fee with the audited reason", async () => {
    mocks.visit.mockResolvedValue(visit());
    const response = await add();
    expect(mocks.permission).toHaveBeenCalledWith("encounter.write");
    expect(response.status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ invoiceId: "inv", serviceCode: "CONSULT-FAMILY PLANNING", catalogItemId: "cat", priceVersionId: "pv" });
    expect(Number(mocks.create.mock.calls[0][0].data.unitPrice)).toBe(500);
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "CONSULTATION_CHARGE_ADDED", reason: "Side effects needed a clinical review", entityId: "visit" }));
    expect(mocks.visit.mock.calls[0][0].where).toEqual({ id: "visit", facilityId: "facility-a" });
  });

  it("returns the fee already on the visit instead of adding a second", async () => {
    mocks.visit.mockResolvedValue(visit({ invoice: { id: "inv", status: "OPEN", items: [{ id: "existing", serviceCode: "CONSULT-FAMILY PLANNING" }] } }));
    const response = await add();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alreadyCharged: true, item: { id: "existing" } });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("reports the winning fee when a concurrent request hits the one-fee index", async () => {
    mocks.visit.mockResolvedValue(visit());
    mocks.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    mocks.visitOutside.mockResolvedValue({ invoice: { items: [{ id: "winner" }] } });
    const response = await add();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ alreadyCharged: true, item: { id: "winner" } });
  });

  it("refuses clinics that charge at check-in, closed visits and void invoices", async () => {
    mocks.visit.mockResolvedValue(visit({ clinic: "Outpatient", clinicCode: "OPD" }));
    expect((await add()).status).toBe(409);
    mocks.visit.mockResolvedValue(visit({ status: "CANCELLED" }));
    expect((await add()).status).toBe(409);
    mocks.visit.mockResolvedValue(visit({ clinicallyClosedAt: new Date() }));
    expect((await add()).status).toBe(409);
    mocks.visit.mockResolvedValue(visit({ invoice: { id: "inv", status: "VOID", items: [] } }));
    expect((await add()).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("needs a reason and an active KES tariff", async () => {
    mocks.visit.mockResolvedValue(visit());
    expect((await add({ reason: "short" })).status).toBe(422);
    expect((await add({ reason: "Side effects needed review", extra: 1 })).status).toBe(422);
    mocks.tariff.mockResolvedValue({ ...tariff, active: false });
    expect((await add()).status).toBe(409);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("reopens a settled invoice and refuses unknown visits", async () => {
    mocks.visit.mockResolvedValue(visit({ invoice: { id: "inv", status: "PAID", items: [] } }));
    expect((await add()).status).toBe(201);
    expect(mocks.invoiceUpdate).toHaveBeenCalledWith({ where: { id: "inv" }, data: { status: "PART_PAID" } });
    mocks.visit.mockResolvedValue(null);
    expect((await add()).status).toBe(404);
  });
});
