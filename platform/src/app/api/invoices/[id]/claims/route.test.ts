import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), invoice: vi.fn(), profile: vi.fn(), sequence: vi.fn(), create: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";

const invoiceId = "11111111-1111-4111-8111-111111111111";
const consult = "22222222-2222-4222-8222-222222222222";
const lab = "33333333-3333-4333-8333-333333333333";
const actor = { id: "billing", facilityId: "facility-a" };
const items = (consultShare: number | null, labShare: number | null) => [
  { id: consult, description: "Consultation", quantity: 1, unitPrice: 500, patientShareAmount: consultShare },
  { id: lab, description: "Full blood count", quantity: 1, unitPrice: 600, patientShareAmount: labShare },
];
const invoice = (coverage: object | null, lines = items(100, 0)) => ({
  id: invoiceId, visitId: "visit", items: lines, payments: [], claims: [],
  visit: {
    arrivedAt: new Date("2026-12-01T08:00:00Z"), facility: { code: "MMS" }, status: "UNDER_CONSULTATION", clinicallyClosedAt: null,
    patient: { identifiers: [{ type: "SHA", value: "SHA-SYN-1" }] },
    encounters: [{ status: "SIGNED", diagnoses: [{ codingSystem: "ICD-11 MMS", code: "CA00" }] }], orders: [],
    coverages: coverage ? [coverage] : [],
  },
});
const insurerCover = { id: "cover", payerId: "ins", memberNumber: "INS-SYN-9", eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "AUTH-1", shaFund: null, payer: { type: "PRIVATE_INSURER", name: "Synthetic insurer" } };
const shaCover = { id: "sha-cover", payerId: "sha", memberNumber: "SHA-SYN-1", eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-SYN-1", shaFund: "PHF", payer: { type: "SHA", name: "Social Health Authority" } };
const request = (body: unknown) => POST(new Request("https://test", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: invoiceId }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.sequence.mockResolvedValue({ nextValue: 2n });
  mocks.create.mockImplementation(async ({ data }) => ({ id: "claim", claimNumber: "CLM-1", ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({ invoice: { findFirst: mocks.invoice }, shaContractProfile: { findUnique: mocks.profile }, referenceSequence: { upsert: mocks.sequence }, claim: { create: mocks.create } }));
});

describe("claims against recorded visit cover", () => {
  it("claims only the payer share and records the co-payment per line", async () => {
    mocks.invoice.mockResolvedValue(invoice(insurerCover));
    const response = await request({ payer: "PRIVATE_INSURER", memberNumber: "ins-syn-9", coveredItemIds: [consult, lab] });
    expect(response.status).toBe(201);
    const data = mocks.create.mock.calls[0][0].data;
    expect(Number(data.amount)).toBe(1000);
    expect(data).toMatchObject({ payerId: "ins", coverageId: "cover", memberNumber: "INS-SYN-9" });
    expect(data.lines.create.map((line: { amount: unknown; patientShareAmount: unknown }) => [Number(line.amount), Number(line.patientShareAmount)])).toEqual([[400, 100], [600, 0]]);
  });

  it("refuses lines whose split is not decided and fully patient-pay lines", async () => {
    mocks.invoice.mockResolvedValue(invoice(insurerCover, items(null, 0)));
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "INS-SYN-9", coveredItemIds: [consult] })).status).toBe(409);
    mocks.invoice.mockResolvedValue(invoice(insurerCover, items(500, 0)));
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "INS-SYN-9", coveredItemIds: [consult] })).status).toBe(422);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses a claim to a payer or member other than the visit cover", async () => {
    mocks.invoice.mockResolvedValue(invoice(insurerCover));
    expect((await request({ payer: "EMPLOYER", memberNumber: "INS-SYN-9", coveredItemIds: [lab] })).status).toBe(422);
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "OTHER", coveredItemIds: [lab] })).status).toBe(422);
  });

  it("refuses a member the payer reported as not eligible", async () => {
    mocks.invoice.mockResolvedValue(invoice({ ...insurerCover, eligibilityStatus: "NOT_ELIGIBLE" }));
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "INS-SYN-9", coveredItemIds: [lab] })).status).toBe(422);
  });

  it("keeps the SHA fund consistent and carries the recorded eligibility reference", async () => {
    mocks.invoice.mockResolvedValue(invoice(shaCover, items(0, 0)));
    const preparation = { fund: "SHIF", emergency: false, preauthorisationRequired: false };
    expect((await request({ payer: "SHA", memberNumber: "SHA-SYN-1", coveredItemIds: [lab], shaPreparation: preparation })).status).toBe(422);
    const response = await request({ payer: "SHA", memberNumber: "SHA-SYN-1", coveredItemIds: [consult, lab], shaPreparation: { ...preparation, fund: "PHF" } });
    expect(response.status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data.shaPreparation).toMatchObject({ fund: "PHF", eligibilityReference: "ELIG-SYN-1" });
  });

  it("keeps the earlier full-line claim path for visits without recorded cover", async () => {
    mocks.invoice.mockResolvedValue(invoice(null, items(null, null)));
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "LEGACY-1", coveredItemIds: [lab] })).status).toBe(201);
    expect(Number(mocks.create.mock.calls[0][0].data.amount)).toBe(600);
  });

  it("refuses a no-charge line with a clear message instead of a database error, with or without cover", async () => {
    const free = [{ id: consult, description: "Emergency consultation", quantity: 1, unitPrice: 0, patientShareAmount: 0 }, items(null, 0)[1]];
    for (const coverage of [null, insurerCover]) {
      mocks.invoice.mockResolvedValue(invoice(coverage, free));
      const response = await request({ payer: "PRIVATE_INSURER", memberNumber: "INS-SYN-9", coveredItemIds: [consult, lab] });
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain("Emergency consultation has no charge and cannot be claimed");
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("requires claims.write", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await request({ payer: "PRIVATE_INSURER", memberNumber: "INS-SYN-9", coveredItemIds: [lab] })).status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
