import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), findMany: vi.fn(), disclosure: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclosure }));
vi.mock("@/lib/db", () => ({ db: { visit: { findMany: mocks.findMany } } }));
import { GET } from "./route";

const visit = {
  id: "v1", visitNumber: "MMS-VIS-2026-000042", clinic: "Outpatient", clinicCode: "OPD", visitType: "WALK_IN", priority: "ROUTINE", status: "AWAITING_CLINICIAN",
  arrivedAt: new Date(), completedAt: null, patient: { fullName: "Synthetic Patient", patientNumber: "P-1" },
  queues: [{ servicePoint: "CONSULTATION", status: "WAITING", enteredAt: new Date(), startedAt: null, completedAt: null }],
  encounters: [{ clinician: { displayName: "Synthetic Clinician" } }], dispositionRecord: null, cancellation: null, _count: { orders: 2 },
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue({ id: "u", facilityId: "facility-a", sessionId: "s" });
  mocks.findMany.mockResolvedValue([visit]);
});

describe("today and queues API", () => {
  it("needs visit.read", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await GET()).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith("visit.read");
  });

  it("reads only the caller's facility, today plus still-open visits, and audits the disclosure", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const where = mocks.findMany.mock.calls[0][0].where;
    expect(where.facilityId).toBe("facility-a");
    expect(where.OR[1]).toEqual({ status: { notIn: ["COMPLETED", "CANCELLED"] } });
    expect(mocks.disclosure).toHaveBeenCalledWith(expect.anything(), "TODAY_QUEUES", ["v1"]);
    const body = await response.json();
    expect(body.rows[0]).toMatchObject({ patientName: "Synthetic Patient", clinician: "Synthetic Clinician", pendingInvestigations: 2, token: "OPD-001", nextAction: "See clinician" });
    expect(body.summary.waiting).toBe(1);
  });

  it("selects no clinical content", async () => {
    await GET();
    const select = mocks.findMany.mock.calls[0][0].select;
    for (const field of ["encounters", "orders", "patient"]) expect(select).toHaveProperty(field === "orders" ? "_count" : field);
    expect(JSON.stringify(select)).not.toMatch(/subjective|assessment|diagnos|result|dateOfBirth|phone|nationalId/i);
  });

  it("fails closed when the disclosure audit fails", async () => {
    mocks.disclosure.mockRejectedValue(new Error("audit down"));
    expect((await GET()).status).toBe(500);
  });
});
