import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), invoice: vi.fn(), rules: vi.fn(), update: vi.fn(), items: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";

const invoiceId = "11111111-1111-4111-8111-111111111111";
const lineId = "22222222-2222-4222-8222-222222222222";
const actor = { id: "billing", facilityId: "facility-a", sessionId: "session" };
const line = { id: lineId, description: "Consultation", quantity: 1, unitPrice: 500, patientShareAmount: null };
const covered = (payerId = "sha", shaFund: string | null = "PHF") => ({ id: invoiceId, items: [line], payments: [], claims: [], visit: { status: "UNDER_CONSULTATION", coverages: [{ id: "cover", payerId, shaFund, payer: { code: "SHA" } }] } });
const request = (decisions: unknown[]) => POST(new Request("https://test/api/shares", { method: "POST", body: JSON.stringify({ decisions }) }), { params: Promise.resolve({ id: invoiceId }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.invoice.mockResolvedValue(covered());
  mocks.rules.mockResolvedValue([]);
  mocks.items.mockImplementation(async () => [{ ...line, ...mocks.update.mock.calls.at(-1)?.[0]?.data }]);
  mocks.transaction.mockImplementation(async (callback) => callback({
    invoice: { findFirst: mocks.invoice },
    payerContributionRule: { findMany: mocks.rules },
    invoiceItem: { update: mocks.update, findMany: mocks.items },
  }));
});

describe("payer/patient split decisions", () => {
  it("requires billing.write before reading anything", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await request([{ invoiceItemId: lineId, patientShareAmount: 0 }])).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("hides invoices from another facility", async () => {
    mocks.invoice.mockResolvedValue(null);
    expect((await request([{ invoiceItemId: lineId, patientShareAmount: 0 }])).status).toBe(404);
    expect(mocks.invoice.mock.calls[0][0].where.visit).toEqual({ facilityId: "facility-a" });
  });

  it("refuses split decisions on a cash visit", async () => {
    mocks.invoice.mockResolvedValue({ ...covered(), visit: { status: "UNDER_CONSULTATION", coverages: [] } });
    expect((await request([{ invoiceItemId: lineId, patientShareAmount: 0 }])).status).toBe(409);
  });

  it("records full SHA cover and returns the split", async () => {
    const response = await request([{ invoiceItemId: lineId, patientShareAmount: 0 }]);
    expect(response.status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({ patientShareReason: null, shareDecidedById: "billing" });
    expect((await response.json()).split).toMatchObject({ payerResponsibility: 500, patientResponsibility: 0 });
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "PATIENT_SHARE_DECIDED", afterHash: "SHA:0.00:PAYER_FULL" }));
  });

  it("refuses an SHA co-payment that no approved contract rule allows", async () => {
    const response = await request([{ invoiceItemId: lineId, patientShareAmount: 100, reason: "SCHEME_COPAY" }]);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatch(/no approved contract rule/);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("accepts a co-payment backed by an approved rule", async () => {
    mocks.invoice.mockResolvedValue(covered("insurer", null));
    mocks.rules.mockResolvedValue([{ payerId: "insurer", fund: null, reason: "SCHEME_COPAY", active: true }]);
    const response = await request([{ invoiceItemId: lineId, patientShareAmount: 100, reason: "SCHEME_COPAY" }]);
    expect(response.status).toBe(200);
    expect((await response.json()).split).toMatchObject({ payerResponsibility: 400, patientResponsibility: 100, patientBalance: 100 });
  });

  it("refuses to change a line already on a claim", async () => {
    mocks.invoice.mockResolvedValue({ ...covered(), claims: [{ status: "DRAFT", lines: [{ invoiceItemId: lineId }] }] });
    expect((await request([{ invoiceItemId: lineId, patientShareAmount: 0 }])).status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects duplicate and foreign lines", async () => {
    expect((await request([{ invoiceItemId: lineId, patientShareAmount: 0 }, { invoiceItemId: lineId, patientShareAmount: 0 }])).status).toBe(422);
    expect((await request([{ invoiceItemId: "33333333-3333-4333-8333-333333333333", patientShareAmount: 0 }])).status).toBe(422);
  });
});
