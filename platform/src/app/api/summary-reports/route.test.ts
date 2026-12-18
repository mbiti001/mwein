import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(), anyPermission: vi.fn(), transaction: vi.fn(), audit: vi.fn(), disclose: vi.fn(),
  findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), count: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission, requireAnyPermission: mocks.anyPermission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit, auditValueFingerprint: (value: unknown) => JSON.stringify(value) }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclose }));
vi.mock("@/lib/summary-reports-db", async importOriginal => ({ ...(await importOriginal<object>()), countEmr: mocks.count }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, summaryReport: { findFirst: mocks.findFirst, findMany: mocks.findMany, findUniqueOrThrow: mocks.findUnique, create: mocks.create, updateMany: mocks.updateMany } } }));
const table = { findFirst: mocks.findFirst, findMany: mocks.findMany, findUniqueOrThrow: mocks.findUnique, create: mocks.create, updateMany: mocks.updateMany };
import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";
import { GET as exportReport } from "./[id]/export/route";
import { MOH717 } from "@/lib/forms/moh717";
import { cellId, flattenForm, initialPayload, summaryPayloadHash, type EmrSnapshot } from "@/lib/summary-forms";

const preparer = { id: "preparer", facilityId: "facility-a", sessionId: "s", displayName: "Synthetic preparer", permissions: ["reports.clinical", "reports.prepare"], facility: { timezone: "Africa/Nairobi", name: "Synthetic clinic", code: "SYN" } };
const reviewer = { ...preparer, id: "reviewer", displayName: "Synthetic reviewer", permissions: ["reports.clinical", "reports.review"] };
const id = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id }) };
const send = (body: unknown, method = "POST") => new Request("https://t/api/summary-reports", { method, body: JSON.stringify(body) });
const snapshot: EmrSnapshot = { countedAt: "2026-12-31T00:00:00.000Z", cells: { [cellId("A.4.2", "new")]: 7, [cellId("A.1.1", "new")]: 3 }, hints: { laboratoryOrders: 12 } };
const header = { county: "Busia", subCounty: "Synthetic", kmhflCode: "00000" };

function report(status: string, fill = false, extra: Record<string, unknown> = {}) {
  const payload = initialPayload(MOH717, snapshot, header);
  if (fill) for (const cell of flattenForm(MOH717)) if (cell.def.kind === "manual") payload.cells[cell.id] = 0;
  return {
    id, formCode: "MOH717", formVersion: MOH717.version, month: "2026-12", revision: 1, previousId: null, version: 3, status, payload, emrSnapshot: snapshot,
    payloadHash: summaryPayloadHash("MOH717", MOH717.version, "2026-12", payload), contributorIds: ["preparer"], reviewedAt: null, reviewNote: null, correctionReason: null,
    createdAt: new Date("2026-12-31T08:00:00Z"), updatedAt: new Date(), preparedBy: { displayName: "Synthetic preparer" }, reviewedBy: null, successor: null, ...extra,
  };
}
const patch = (body: unknown) => PATCH(send(body, "PATCH"), params);

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(preparer);
  mocks.anyPermission.mockResolvedValue(preparer);
  mocks.count.mockResolvedValue(snapshot);
  mocks.create.mockImplementation(async ({ data }) => ({ id: "new", ...data }));
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(async callback => callback({ summaryReport: table }));
});

describe("starting a monthly form", () => {
  it("needs reports.prepare, a known form and a month that has begun", async () => {
    mocks.permission.mockRejectedValueOnce(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await POST(send({ form: "MOH717", month: "2026-12" }))).status).toBe(403);
    expect(mocks.permission).toHaveBeenLastCalledWith("reports.prepare");
    expect((await POST(send({ form: "MOH705", month: "2026-12" }))).status).toBe(422);
    expect((await POST(send({ form: "MOH717", month: "2099-01" }))).status).toBe(422);
  });

  it("fills counted boxes from the EMR, carries the header over, and refuses a second start", async () => {
    mocks.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ payload: { header, cells: {}, overrides: {} } });
    const response = await POST(send({ form: "MOH717", month: "2026-11" }));
    expect(response.status).toBe(201);
    const data = mocks.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ facilityId: "facility-a", formCode: "MOH717", formVersion: MOH717.version, month: "2026-11", preparedById: "preparer", contributorIds: ["preparer"] });
    expect(data.payload.header).toEqual(header);
    expect(data.payload.cells[cellId("A.4.2", "new")]).toBe(7);
    expect(mocks.findFirst.mock.calls[1][0].where).toEqual({ facilityId: "facility-a" });
    expect(data.payload.cells[cellId("A.7", "number")]).toBeUndefined();
    expect(data.payloadHash).toBe(summaryPayloadHash("MOH717", MOH717.version, "2026-11", data.payload));
    expect(mocks.count).toHaveBeenCalledWith(expect.anything(), MOH717, "facility-a", "Africa/Nairobi", "2026-11");
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "SUMMARY_REPORT_DRAFTED" });
    mocks.findFirst.mockResolvedValueOnce({ id: "existing" });
    expect((await POST(send({ form: "MOH717", month: "2026-11" }))).status).toBe(409);
  });

  it("lists the month's revisions for preparers and reviewers", async () => {
    mocks.findMany.mockResolvedValue([report("DRAFT")]);
    const response = await GET(new Request("https://t/api/summary-reports?form=MOH717&month=2026-12"));
    expect(response.status).toBe(200);
    expect(mocks.anyPermission).toHaveBeenCalledWith(["reports.prepare", "reports.review"]);
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({ facilityId: "facility-a", formCode: "MOH717", month: "2026-12" });
    expect((await GET(new Request("https://t/api/summary-reports?form=MOH717&month=2026-13"))).status).toBe(422);
  });
});

describe("working on a report", () => {
  it("saves figures, refusing a changed count without a reason and stale versions", async () => {
    const current = report("DRAFT");
    mocks.findFirst.mockResolvedValue(current);
    mocks.findUnique.mockResolvedValue(current);
    const payload = structuredClone(current.payload);
    payload.cells[cellId("A.7", "number")] = 4;
    expect((await patch({ version: 3, action: "SAVE", payload })).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({ where: { id, facilityId: "facility-a", version: 3, status: "DRAFT" } });
    expect(mocks.updateMany.mock.calls[0][0].data.payload.cells[cellId("A.7", "number")]).toBe(4);
    payload.cells[cellId("A.4.2", "new")] = 6;
    const refused = await patch({ version: 3, action: "SAVE", payload });
    expect(refused.status).toBe(422);
    expect((await refused.json()).error).toMatch(/say why you changed/);
    expect((await patch({ version: 2, action: "SAVE", payload: current.payload })).status).toBe(409);
  });

  it("recounts a draft from the EMR", async () => {
    const current = report("DRAFT");
    mocks.findFirst.mockResolvedValue(current);
    mocks.findUnique.mockResolvedValue(current);
    mocks.count.mockResolvedValue({ ...snapshot, cells: { ...snapshot.cells, [cellId("A.4.2", "new")]: 9 } });
    expect((await patch({ version: 3, action: "RECOUNT" })).status).toBe(200);
    const data = mocks.updateMany.mock.calls[0][0].data;
    expect(data.payload.cells[cellId("A.4.2", "new")]).toBe(9);
    expect(data.emrSnapshot.cells[cellId("A.4.2", "new")]).toBe(9);
    mocks.findFirst.mockResolvedValue(report("IN_REVIEW"));
    expect((await patch({ version: 3, action: "RECOUNT" })).status).toBe(409);
  });

  it("sends for review only when no box is blank", async () => {
    mocks.findFirst.mockResolvedValue(report("DRAFT"));
    const blank = await patch({ version: 3, action: "REQUEST_REVIEW" });
    expect(blank.status).toBe(422);
    expect((await blank.json()).error).toMatch(/blank boxes left/);
    const complete = report("DRAFT", true);
    mocks.findFirst.mockResolvedValue(complete);
    mocks.findUnique.mockResolvedValue(complete);
    expect((await patch({ version: 3, action: "REQUEST_REVIEW" })).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][0].data.status).toBe("IN_REVIEW");
  });

  it("approval needs reports.review, a note and someone who did not prepare it", async () => {
    mocks.findFirst.mockResolvedValue(report("IN_REVIEW", true));
    expect((await patch({ version: 3, action: "APPROVE", reason: "" })).status).toBe(422);
    mocks.permission.mockResolvedValue({ ...reviewer, id: "preparer" });
    expect((await patch({ version: 3, action: "APPROVE", reason: "Checked against the registers" })).status).toBe(403);
    mocks.permission.mockResolvedValue(reviewer);
    mocks.findUnique.mockResolvedValue(report("APPROVED", true));
    expect((await patch({ version: 3, action: "APPROVE", reason: "Checked against the registers" })).status).toBe(200);
    expect(mocks.permission).toHaveBeenLastCalledWith("reports.review");
    expect(mocks.updateMany.mock.calls[0][0].data).toMatchObject({ status: "APPROVED", reviewedById: "reviewer", reviewNote: "Checked against the registers" });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "SUMMARY_REPORT_APPROVE", reason: "Checked against the registers" });
  });

  it("corrects an approved report with a new revision and a reason", async () => {
    const approved = report("APPROVED", true, { contributorIds: ["preparer"], reviewNote: "ok" });
    mocks.findFirst.mockResolvedValue(approved);
    expect((await patch({ version: 3, action: "CORRECT", reason: "short" })).status).toBe(422);
    expect((await patch({ version: 3, action: "SAVE", payload: approved.payload })).status).toBe(409);
    const response = await patch({ version: 3, action: "CORRECT", reason: "Late ANC registers found for week four" });
    expect(response.status).toBe(200);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ revision: 2, previousId: id, correctionReason: "Late ANC registers found for week four", payloadHash: approved.payloadHash });
    mocks.findFirst.mockResolvedValue({ ...approved, successor: { id: "next" } });
    expect((await patch({ version: 3, action: "CORRECT", reason: "Late ANC registers found for week four" })).status).toBe(409);
  });

  it("refuses a report whose stored figures do not match their fingerprint", async () => {
    mocks.findFirst.mockResolvedValue({ ...report("DRAFT"), payloadHash: "tampered" });
    expect((await patch({ version: 3, action: "RECOUNT" })).status).toBe(500);
  });
});

describe("Excel download", () => {
  it("needs reports.clinical, records the download and marks unapproved files", async () => {
    mocks.findFirst.mockResolvedValue(report("DRAFT", true));
    const response = await exportReport(new Request("https://t"), params);
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("reports.clinical");
    expect(response.headers.get("Content-Disposition")).toContain("MOH717-SYN-2026-12-rev1-NOT-APPROVED.xlsx");
    expect(mocks.disclose).toHaveBeenCalledWith(preparer, "SUMMARY_REPORT_EXPORT", [id], expect.objectContaining({ form: "MOH717", month: "2026-12", status: "DRAFT" }));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    const text: string[] = [];
    workbook.worksheets[0].eachRow(row => text.push(String(row.getCell(1).value ?? "")));
    expect(text.join("\n")).toContain("NOT APPROVED");
    mocks.findFirst.mockResolvedValue(report("APPROVED", true, { reviewedBy: { displayName: "Synthetic reviewer" }, reviewedAt: new Date("2027-01-03T08:00:00Z"), reviewNote: "Checked" }));
    const approved = await exportReport(new Request("https://t"), params);
    expect(approved.headers.get("Content-Disposition")).toContain("MOH717-SYN-2026-12-rev1.xlsx");
    mocks.findFirst.mockResolvedValue(null);
    expect((await exportReport(new Request("https://t"), params)).status).toBe(404);
  });
});
