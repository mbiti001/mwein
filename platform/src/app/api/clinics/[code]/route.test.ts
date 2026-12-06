import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), findMany: vi.fn(), createMany: vi.fn(), update: vi.fn(), tariff: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit, auditValueFingerprint: (value: unknown) => JSON.stringify(value) }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, clinicService: { findMany: mocks.findMany, createMany: mocks.createMany } } }));
import { PATCH } from "./route";
import { GET } from "../route";

const actor = { id: "admin", facilityId: "facility-a", sessionId: "session" };
const row = (code: string, extra: Record<string, unknown> = {}) => ({ id: `id-${code}`, facilityId: "facility-a", code, name: code, department: "Outpatient Services", description: null, parentCode: null, checkInName: code === "CWC" ? null : code, tariffCode: code === "CWC" ? null : `CONSULT-${code}`, operatingHours: null, population: null, active: code !== "CWC", sortOrder: 0, updatedAt: new Date(), ...extra });
const registry = [row("OPD"), row("PAEDS"), row("CWC"), row("EMERGENCY")];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.findMany.mockResolvedValue(registry);
  mocks.tariff.mockResolvedValue({ active: true, currency: "KES" });
  mocks.update.mockImplementation(async ({ where, data }) => ({ ...registry.find(item => item.id === where.id), ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({ clinicService: { findMany: mocks.findMany, createMany: mocks.createMany, update: mocks.update }, catalogItem: { findUnique: mocks.tariff } }));
});
const patch = (code: string, body: unknown) => PATCH(new Request("https://test", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ code }) });

describe("clinic registry API", () => {
  it("lists the caller's facility clinics and seeds a new facility", async () => {
    mocks.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(registry);
    const response = await GET();
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({ facilityId: "facility-a" });
    expect(mocks.createMany.mock.calls[0][0]).toMatchObject({ skipDuplicates: true });
    expect(mocks.createMany.mock.calls[0][0].data.every((item: { facilityId: string }) => item.facilityId === "facility-a")).toBe(true);
    expect((await response.json()).clinics).toHaveLength(4);
  });

  it("requires admin.catalog to change a clinic", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await patch("OPD", { operatingHours: "24 hours", reason: "Owner confirmed hours" })).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith("admin.catalog");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("saves details with an audited reason", async () => {
    const response = await patch("OPD", { operatingHours: "24 hours", description: "General outpatient care", reason: "Owner confirmed hours" });
    expect(response.status).toBe(200);
    expect(mocks.update.mock.calls[0][0]).toEqual({ where: { id: "id-OPD" }, data: { operatingHours: "24 hours", description: "General outpatient care", updatedById: "admin" } });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "CLINIC_SERVICE_UPDATED", entityType: "ClinicService", entityId: "id-OPD", reason: "Owner confirmed hours", facilityId: "facility-a" });
  });

  it("closes a clinic for check-in", async () => {
    expect((await patch("PAEDS", { active: false, reason: "No paediatrician this month" })).status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data).toMatchObject({ active: false });
  });

  it("never switches Emergency off", async () => {
    const response = await patch("EMERGENCY", { active: false, reason: "Trying to close" });
    expect(response.status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses to open a clinic whose module is not built", async () => {
    const response = await patch("CWC", { active: true, tariffCode: "CONSULT-CWC", reason: "Open child welfare" });
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatch(/not built yet/);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("refuses an open clinic whose tariff is missing or not KES", async () => {
    mocks.tariff.mockResolvedValue(null);
    expect((await patch("OPD", { tariffCode: "CONSULT-NOPE", reason: "Wrong code" })).status).toBe(422);
    mocks.tariff.mockResolvedValue({ active: true, currency: "USD" });
    expect((await patch("OPD", { tariffCode: "CONSULT-USD", reason: "Wrong currency" })).status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns 404 for a clinic in another facility or an unknown code", async () => {
    expect((await patch("NOPE", { active: false, reason: "Unknown clinic" })).status).toBe(404);
  });

  it("refuses identity changes", async () => {
    expect((await patch("OPD", { code: "GOPC", reason: "Rename" })).status).toBe(422);
    expect((await patch("OPD", { checkInName: "General", reason: "Rename" })).status).toBe(422);
  });
});
