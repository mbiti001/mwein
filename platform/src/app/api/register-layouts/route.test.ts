import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(), anyPermission: vi.fn(), transaction: vi.fn(), audit: vi.fn(), disclose: vi.fn(),
  findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), records: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission, requireAnyPermission: mocks.anyPermission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit, auditValueFingerprint: (value: unknown) => JSON.stringify(value) }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclose }));
vi.mock("@/lib/db", () => ({ db: {
  $transaction: mocks.transaction,
  registerLayout: { findFirst: mocks.findFirst, findMany: mocks.findMany },
  servicePointRecord: { findMany: mocks.records },
} }));
import { POST as create } from "./route";
import { PUT } from "./[id]/route";
import { POST as verify } from "./[id]/verify/route";
import { POST as copy } from "./[id]/copy/route";
import { GET as exportRegister } from "../reports/registers/[kind]/route";

const actor = { id: "reviewer", facilityId: "facility-a", sessionId: "s", displayName: "Synthetic reviewer", permissions: ["reports.clinical", "clinical.summary.read"], facility: { timezone: "Africa/Nairobi", name: "Synthetic clinic", code: "SYN" } };
const id = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id }) };
const send = (payload: unknown) => new Request("https://t", { method: "POST", body: JSON.stringify(payload) });
const draft = { kind: "ANC_MOH405", version: 2, status: "DRAFT", createdById: "preparer", title: "ANC", columns: [{ source: "fullName", heading: "Name" }] };
const exportRequest = (kind: string, query = "from=2026-12-01&to=2026-12-18") => exportRegister(new Request(`https://t/api/reports/registers/${kind}?${query}`), { params: Promise.resolve({ kind }) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.anyPermission.mockResolvedValue(actor);
  mocks.create.mockResolvedValue({ id: "new", version: 3 });
  mocks.update.mockImplementation(async ({ where, data }) => ({ id: where.id, version: 2, ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({ registerLayout: { findFirst: mocks.findFirst, findMany: mocks.findMany, create: mocks.create, update: mocks.update } }));
});

describe("register layout administration", () => {
  it("drafts need reports.prepare, verification needs reports.review", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await create(send({ kind: "ANC_MOH405" }))).status).toBe(403);
    expect(mocks.permission).toHaveBeenLastCalledWith("reports.prepare");
    expect((await verify(send({ verificationNote: "Compared with MOH 405", confirm: true }), params)).status).toBe(403);
    expect(mocks.permission).toHaveBeenLastCalledWith("reports.review");
  });
  it("starts a draft from the standard layout at the next version, one draft at a time", async () => {
    mocks.findMany.mockResolvedValue([{ version: 1, status: "ACTIVE" }, { version: 2, status: "RETIRED" }]);
    const response = await create(send({ kind: "PNC_REGISTER" }));
    expect(response.status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ facilityId: "facility-a", kind: "PNC_REGISTER", version: 3, createdById: "reviewer" });
    expect(mocks.create.mock.calls[0][0].data.columns.length).toBeGreaterThan(10);
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "REGISTER_LAYOUT_DRAFTED", entityId: "new" });
    mocks.findMany.mockResolvedValue([{ version: 1, status: "DRAFT" }]);
    expect((await create(send({ kind: "ANC_MOH405" }))).status).toBe(409);
    expect((await create(send({ kind: "MOH_705" }))).status).toBe(422);
  });
  it("edits only drafts, with columns valid for the register", async () => {
    mocks.findFirst.mockResolvedValue({ ...draft, status: "ACTIVE" });
    expect((await PUT(send({ title: "ANC", columns: draft.columns }), params)).status).toBe(409);
    mocks.findFirst.mockResolvedValue(draft);
    expect((await PUT(send({ title: "ANC", columns: [{ source: "deliveryMode", heading: "Mode" }] }), params)).status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
    const saved = await PUT(send({ title: "ANC register", columns: [{ source: "hivTest", heading: "HIV" }, { source: "fullName", heading: "Names" }] }), params);
    expect(saved.status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data.columns).toEqual([{ source: "hivTest", heading: "HIV" }, { source: "fullName", heading: "Names" }]);
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "REGISTER_LAYOUT_DRAFT_UPDATED", entityId: id });
    mocks.findFirst.mockResolvedValue(null);
    expect((await PUT(send({ title: "ANC", columns: draft.columns }), params)).status).toBe(404);
  });
  it("verifies a draft with a note and confirmation, retiring the verified version", async () => {
    mocks.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce({ id: "old", version: 1 });
    expect((await verify(send({ verificationNote: "short", confirm: true }), params)).status).toBe(422);
    expect((await verify(send({ verificationNote: "Compared with the MOH 405 in use", confirm: false }), params)).status).toBe(422);
    const response = await verify(send({ verificationNote: "Compared with the MOH 405 in use", confirm: true }), params);
    expect(response.status).toBe(200);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({ where: { id: "old" }, data: { status: "RETIRED" } });
    expect(mocks.update.mock.calls[1][0].data).toMatchObject({ status: "ACTIVE", verifiedById: "reviewer", verificationNote: "Compared with the MOH 405 in use" });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "REGISTER_LAYOUT_VERIFIED", reason: "Compared with the MOH 405 in use", afterHash: "ANC_MOH405:v2" });
    mocks.findFirst.mockResolvedValue({ ...draft, status: "RETIRED" });
    expect((await verify(send({ verificationNote: "Compared with the MOH 405 in use", confirm: true }), params)).status).toBe(409);
  });
  it("refuses verification by the person who drafted the layout", async () => {
    mocks.findFirst.mockResolvedValue({ ...draft, createdById: "reviewer" });
    expect((await verify(send({ verificationNote: "Compared with the MOH 405 in use", confirm: true }), params)).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("copies any version into the next draft", async () => {
    mocks.findFirst.mockResolvedValue(draft);
    mocks.findMany.mockResolvedValue([{ version: 2, status: "ACTIVE" }]);
    expect((await copy(send({}), params)).status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ version: 3, columns: draft.columns });
  });
});

describe("register export", () => {
  const record = {
    id: "record-1", data: { gravida: 2, para: 1, hivTest: "Negative", haemoglobin: 11.5, iptpDose: "SP dose 1", carePlan: "Synthetic plan" }, riskLevel: "ROUTINE", followUpAt: new Date("2026-12-30T00:00:00Z"),
    encounter: { visit: {
      id: "visit-1", arrivedAt: new Date("2026-12-10T06:00:00Z"),
      patient: { id: "p1", patientNumber: "SYN-1", fullName: "Synthetic Mother", dateOfBirth: new Date("1998-03-01T00:00:00Z"), estimatedAgeYears: null, maritalStatus: "Married", addresses: [{ county: "Nairobi", subcounty: "Westlands", ward: null, village: "Kangemi" }], contacts: [{ value: "+254700000001" }] },
      measuredVitals: [{ values: { weightKg: 64, systolicBp: 118, diastolicBp: 76 } }],
      ancContact: { episodeId: "e1", episode: { contacts: [{ visitId: "visit-0", visit: { arrivedAt: new Date("2026-11-01T06:00:00Z") } }, { visitId: "visit-1", visit: { arrivedAt: new Date("2026-12-10T06:00:00Z") } }] } },
    } },
  };
  it("needs clinical reports and clinical record access", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await exportRequest("ANC_MOH405")).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith("reports.clinical");
    mocks.permission.mockResolvedValue({ ...actor, permissions: ["reports.clinical"] });
    expect((await exportRequest("ANC_MOH405")).status).toBe(403);
    expect(mocks.records).not.toHaveBeenCalled();
    expect(mocks.disclose).not.toHaveBeenCalled();
  });
  it("refuses unknown registers and bad periods", async () => {
    expect((await exportRequest("MOH_705")).status).toBe(422);
    expect((await exportRequest("ANC_MOH405", "from=2026-12-18&to=2026-12-01")).status).toBe(422);
    expect((await exportRequest("ANC_MOH405", "from=2025-01-01&to=2026-12-18")).status).toBe(422);
  });
  it("exports Excel in the standard draft layout when nothing is verified, and records the disclosure", async () => {
    mocks.findFirst.mockResolvedValue(null);
    mocks.records.mockResolvedValue([record]);
    const response = await exportRequest("ANC_MOH405");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("spreadsheetml");
    expect(response.headers.get("Content-Disposition")).toContain("MOH405-ANC-register-SYN-2026-12-01-to-2026-12-18-DRAFT-LAYOUT.xlsx");
    expect(response.headers.get("X-Register-Layout")).toBe("draft");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const where = mocks.records.mock.calls[0][0].where;
    expect(where.servicePoint).toBe("ANC");
    expect(where.encounter.visit).toMatchObject({ facilityId: "facility-a", status: { not: "CANCELLED" } });
    // Facility days: 1 Dec 00:00 to 19 Dec 00:00 Nairobi time.
    expect(where.encounter.visit.arrivedAt.gte.toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(where.encounter.visit.arrivedAt.lt.toISOString()).toBe("2026-12-18T21:00:00.000Z");
    expect(mocks.disclose).toHaveBeenCalledWith(actor, "ANC_REGISTER_EXPORT", ["record-1"], expect.objectContaining({ records: ["record-1"], rows: 1, verified: false }));
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    const sheet = workbook.worksheets[0];
    const headings = (sheet.getRow(4).values as unknown[]).slice(1);
    const row = Object.fromEntries(headings.map((heading, index) => [String(heading), sheet.getRow(5).getCell(index + 1).value]));
    expect(row).toMatchObject({ "Full names": "Synthetic Mother", "Age (years)": 28, "No. of ANC visit": "2nd", "Gravida": 2, "HIV test": "Negative", "Hb (g/dL)": 11.5, "IPTp-SP": "SP dose 1", "Blood pressure": "118/76", "Weight (kg)": 64, "Residence (county, sub-county, ward, village)": "Nairobi, Westlands, Kangemi", "Next visit": "2026-12-30" });
    expect(headings).not.toContain("Remarks");
  });
  it("uses the verified layout when there is one", async () => {
    mocks.findFirst.mockResolvedValue({ id, kind: "PNC_REGISTER", version: 4, status: "ACTIVE", title: "PNC", columns: [{ source: "fullName", heading: "Names" }], verifiedAt: new Date("2026-12-01T00:00:00Z"), verificationNote: "Compared with the register", verifiedBy: { displayName: "Synthetic HRIO" } });
    mocks.records.mockResolvedValue([]);
    const response = await exportRequest("PNC_REGISTER");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Register-Layout")).toBe("verified-v4");
    expect(response.headers.get("Content-Disposition")).not.toContain("DRAFT");
    expect(mocks.records.mock.calls[0][0].where.servicePoint).toBe("MCH_PNC");
    expect(mocks.disclose).toHaveBeenCalledWith(actor, "PNC_REGISTER_EXPORT", [], expect.objectContaining({ verified: true, layoutVersion: 4, columns: ["fullName"] }));
  });
});
