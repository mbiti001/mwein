import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), visit: vi.fn(), payer: vi.fn(), identifier: vi.fn(), create: vi.fn(), coverageUpdate: vi.fn(), coverageFind: vi.fn(), invoiceUnique: vi.fn(), itemsReset: vi.fn(), audit: vi.fn(), disclosure: vi.fn(), readVisit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclosure }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, visit: { findFirst: mocks.readVisit } } }));
import { GET, PATCH, PUT } from "./route";

const visitId = "11111111-1111-4111-8111-111111111111";
const payerId = "22222222-2222-4222-8222-222222222222";
const actor = { id: "billing", facilityId: "facility-a", sessionId: "session" };
const params = { params: Promise.resolve({ id: visitId }) };
const put = (body: unknown) => PUT(new Request("https://test", { method: "PUT", body: JSON.stringify(body) }), params);
const patch = (body: unknown) => PATCH(new Request("https://test", { method: "PATCH", body: JSON.stringify(body) }), params);
const shaCover = { payerId, memberNumber: "SHA-SYN-1", shaFund: "PHF" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.visit.mockResolvedValue({ id: visitId, patientId: "patient", status: "AWAITING_TRIAGE", coverages: [{ id: "old-cover" }] });
  mocks.invoiceUnique.mockResolvedValue({ id: "invoice", payments: [], claims: [] });
  mocks.payer.mockResolvedValue({ id: payerId, code: "SHA", type: "SHA", active: true });
  mocks.identifier.mockResolvedValue({ value: "SHA-SYN-1" });
  mocks.create.mockResolvedValue({ id: "new-cover", payer: { type: "SHA" } });
  mocks.transaction.mockImplementation(async (callback) => callback({
    visit: { findFirst: mocks.visit },
    invoice: { findUnique: mocks.invoiceUnique },
    invoiceItem: { updateMany: mocks.itemsReset },
    payerRecord: { findFirst: mocks.payer },
    patientIdentifier: { findFirst: mocks.identifier },
    visitCoverage: { create: mocks.create, update: mocks.coverageUpdate, findFirst: mocks.coverageFind },
  }));
});

describe("visit cover changes", () => {
  it("requires billing.write and a reason", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await put({ coverage: shaCover, reason: "Patient presented SHA card" })).status).toBe(403);
    mocks.permission.mockResolvedValue(actor);
    expect((await put({ coverage: shaCover })).status).toBe(422);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("ends the previous cover, clears split decisions and records the new cover", async () => {
    const response = await put({ coverage: shaCover, reason: "Patient presented SHA card" });
    expect(response.status).toBe(200);
    expect(mocks.coverageUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "old-cover" }, data: expect.objectContaining({ active: false, endedById: "billing", endReason: "Patient presented SHA card" }) }));
    expect(mocks.itemsReset.mock.calls[0][0].data).toMatchObject({ patientShareAmount: null });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ visitId, payerId, memberNumber: "SHA-SYN-1", shaFund: "PHF", eligibilityStatus: "NOT_CHECKED" });
    expect(mocks.audit.mock.calls.map((call) => call[1].action)).toEqual(["VISIT_COVERAGE_ENDED", "VISIT_COVERAGE_RECORDED"]);
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("SHA-SYN-1");
  });

  it("switches to cash with a null cover", async () => {
    const response = await put({ coverage: null, reason: "Patient chose to pay cash" });
    expect((await response.json()).mode).toBe("CASH");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    [{ id: "invoice", payments: [{ id: "p" }], claims: [] }, /payment/],
    [{ id: "invoice", payments: [], claims: [{ id: "c" }] }, /claim/],
  ])("refuses a payer change once money or a claim exists", async (invoice, message) => {
    mocks.invoiceUnique.mockResolvedValue(invoice);
    const response = await put({ coverage: shaCover, reason: "Patient presented SHA card" });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(message);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("binds SHA cover to the patient's recorded SHA number", async () => {
    mocks.identifier.mockResolvedValue({ value: "SHA-OTHER" });
    expect((await put({ coverage: shaCover, reason: "Patient presented SHA card" })).status).toBe(422);
    mocks.identifier.mockResolvedValue(null);
    expect((await put({ coverage: shaCover, reason: "Patient presented SHA card" })).status).toBe(422);
  });

  it("does not accept a payer from another facility", async () => {
    mocks.payer.mockResolvedValue(null);
    expect((await put({ coverage: shaCover, reason: "Patient presented SHA card" })).status).toBe(404);
    expect(mocks.payer.mock.calls[0][0].where).toMatchObject({ facilityId: "facility-a" });
  });

  it("refuses changes on a closed visit", async () => {
    mocks.visit.mockResolvedValue({ id: visitId, patientId: "patient", status: "COMPLETED", coverages: [] });
    expect((await put({ coverage: null, reason: "Patient chose to pay cash" })).status).toBe(409);
  });
});

describe("eligibility", () => {
  it("needs the payer's confirmation reference to mark eligibility verified", async () => {
    expect((await patch({ eligibilityStatus: "VERIFIED_BY_STAFF" })).status).toBe(422);
    mocks.coverageFind.mockResolvedValue({ id: "cover", payer: { code: "SHA" } });
    mocks.coverageUpdate.mockResolvedValue({ id: "cover" });
    expect((await patch({ eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-SYN-1" })).status).toBe(200);
    expect(mocks.coverageUpdate.mock.calls[0][0].data).toMatchObject({ eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-SYN-1", eligibilityCheckedById: "billing" });
  });
});

describe("reading cover", () => {
  it("requires billing.read, audits the disclosure and reports cash mode without cover", async () => {
    mocks.readVisit.mockResolvedValue({ id: visitId, visitNumber: "V1", status: "AWAITING_TRIAGE", coverages: [], invoice: { id: "inv", items: [{ id: "l", quantity: 1, unitPrice: 500 }], payments: [], claims: [] } });
    const response = await GET(new Request("https://test"), params);
    expect(mocks.permission).toHaveBeenCalledWith("billing.read");
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "VISIT_COVERAGE", [visitId], expect.anything());
    expect(await response.json()).toMatchObject({ mode: "CASH", split: { patientResponsibility: 500 } });
  });
});
