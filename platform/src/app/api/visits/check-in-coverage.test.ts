import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/auth", () => ({ requirePermission: vi.fn() }));
vi.mock("@/lib/audit", () => ({ appendAudit: vi.fn() }));
vi.mock("@/lib/clinical-access", () => ({ recordClinicalAccess: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {
  patient: { findFirst: vi.fn() }, visit: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  appointment: { findFirst: vi.fn(), update: vi.fn() }, catalogItem: { findUnique: vi.fn() }, clinicService: { findMany: vi.fn(), createMany: vi.fn() },
  facility: { findUniqueOrThrow: vi.fn() }, referenceSequence: { upsert: vi.fn() },
  payerRecord: { findFirst: vi.fn() }, patientIdentifier: { findFirst: vi.fn() }, visitCoverage: { create: vi.fn() },
  $transaction: vi.fn(),
} }));
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { appendAudit } from "@/lib/audit";
import { POST } from "./route";

const actor = { id: "reception", facilityId: "facility-a", sessionId: "session-a" };
const patientId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const payerId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const visit = { id: "visit-a", visitNumber: "V-1", clinic: "Emergency", status: "AWAITING_TRIAGE", clinicallyClosedAt: null };
const post = (coverage?: object) => POST(new Request("http://localhost/api/visits", { method: "POST", body: JSON.stringify({ patientId, clinic: "Emergency", priority: "EMERGENCY", visitType: "EMERGENCY", ...(coverage ? { coverage } : {}) }) }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requirePermission).mockResolvedValue(actor as never);
  vi.mocked(db.$transaction).mockImplementation(async (operation: any) => operation(db));
  vi.mocked(db.visit.findFirst).mockResolvedValue(null);
  vi.mocked(db.patient.findFirst).mockResolvedValue({ id: patientId } as never);
  vi.mocked(db.catalogItem.findUnique).mockResolvedValue(null);
  vi.mocked(db.clinicService.findMany).mockResolvedValue([]);
  vi.mocked(db.facility.findUniqueOrThrow).mockResolvedValue({ code: "MMS" } as never);
  vi.mocked(db.referenceSequence.upsert).mockResolvedValue({ nextValue: 2n } as never);
  vi.mocked(db.visit.create).mockResolvedValue(visit as never);
  vi.mocked(db.payerRecord.findFirst).mockResolvedValue({ id: payerId, code: "SHA", type: "SHA", active: true } as never);
  vi.mocked(db.patientIdentifier.findFirst).mockResolvedValue({ value: "SHA-SYN-1" } as never);
  vi.mocked(db.visitCoverage.create).mockImplementation((async ({ data }: any) => ({ id: "cover", ...data, payer: { type: "SHA" } })) as never);
});

describe("check-in payer cover", () => {
  it("checks in a cash visit without creating cover", async () => {
    expect((await post()).status).toBe(201);
    expect(db.visitCoverage.create).not.toHaveBeenCalled();
  });

  it("records SHA cover in the check-in transaction with eligibility as entered", async () => {
    const response = await post({ payerId, memberNumber: "SHA-SYN-1", shaFund: "PHF", eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityReference: "ELIG-SYN-1" });
    expect(response.status).toBe(201);
    expect(vi.mocked(db.visitCoverage.create).mock.calls[0][0].data).toMatchObject({ visitId: "visit-a", payerId, eligibilityStatus: "VERIFIED_BY_STAFF", eligibilityCheckedById: "reception", recordedById: "reception" });
    expect(vi.mocked(db.payerRecord.findFirst).mock.calls[0][0]!.where).toMatchObject({ facilityId: "facility-a" });
    expect(vi.mocked(appendAudit).mock.calls.map(call => call[1].action)).toContain("VISIT_COVERAGE_RECORDED");
    expect((await response.json()).visit.coverage.id).toBe("cover");
  });

  it("rolls back check-in when the SHA number does not match the patient record", async () => {
    vi.mocked(db.patientIdentifier.findFirst).mockResolvedValue({ value: "SHA-OTHER" } as never);
    const response = await post({ payerId, memberNumber: "SHA-SYN-1" });
    expect(response.status).toBe(422);
    expect(db.visitCoverage.create).not.toHaveBeenCalled();
  });

  it("rejects verified eligibility without the payer's reference before any write", async () => {
    expect((await post({ payerId, memberNumber: "SHA-SYN-1", eligibilityStatus: "VERIFIED_BY_STAFF" })).status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
