import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(), transaction: vi.fn(), audit: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(),
  createItems: vi.fn(), deleteItems: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST as create } from "./route";
import { PUT } from "./[id]/route";
import { POST as activate } from "./[id]/activate/route";
import { POST as copy } from "./[id]/copy/route";

const actor = { id: "director", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const id = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id }) };
const send = (payload: unknown) => new Request("https://t", { method: "POST", body: JSON.stringify(payload) });
const draft = { id, kind: "PNC", version: 2, status: "DRAFT", _count: { items: 4 } };
const rows = [{ label: "Within 48 hours", dueDay: 0, windowStartDay: 0, windowEndDay: 2 }];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.create.mockResolvedValue({ id: "new", version: 3 });
  mocks.update.mockImplementation(async ({ where, data }) => ({ id: where.id, version: 2, ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({
    careSchedule: { findFirst: mocks.findFirst, findMany: mocks.findMany, create: mocks.create, update: mocks.update },
    careScheduleItem: { createMany: mocks.createItems, deleteMany: mocks.deleteItems },
  }));
});

describe("care schedule administration", () => {
  it("needs the clinical-safety permission", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await create(send({ kind: "ANC" }))).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith("admin.clinical_safety");
  });
  it("starts a draft from the standard layout at the next version", async () => {
    mocks.findMany.mockResolvedValue([{ version: 1, status: "RETIRED" }, { version: 2, status: "ACTIVE" }]);
    const response = await create(send({ kind: "IMMUNIZATION" }));
    expect(response.status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ facilityId: "facility-a", kind: "IMMUNIZATION", version: 3, createdById: "director" });
    expect(mocks.createItems.mock.calls[0][0].data.length).toBeGreaterThan(20);
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "CARE_SCHEDULE_DRAFTED", entityId: "new" });
  });
  it("refuses a second draft of the same kind", async () => {
    mocks.findMany.mockResolvedValue([{ version: 1, status: "DRAFT" }]);
    expect((await create(send({ kind: "ANC" }))).status).toBe(409);
    expect((await copy(send({}), params)).status).toBe(404);
  });
  it("edits only drafts, and validates rows for the schedule's kind", async () => {
    mocks.findFirst.mockResolvedValue({ ...draft, status: "ACTIVE" });
    const body = { title: "Postnatal", sourceNote: "Checked", items: rows };
    expect((await PUT(send(body), params)).status).toBe(409);
    mocks.findFirst.mockResolvedValue(draft);
    expect((await PUT(send({ ...body, items: [{ ...rows[0], vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1 }] }), params)).status).toBe(422);
    expect(mocks.deleteItems).not.toHaveBeenCalled();
    expect((await PUT(send(body), params)).status).toBe(200);
    expect(mocks.deleteItems).toHaveBeenCalledWith({ where: { scheduleId: id } });
    expect(mocks.createItems.mock.calls[0][0].data[0]).toMatchObject({ scheduleId: id, sortOrder: 1, label: "Within 48 hours" });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "CARE_SCHEDULE_DRAFT_UPDATED" });
  });
  it("switches a draft on with an approval note and retires the version that was on", async () => {
    expect((await activate(send({ approvalNote: "short", confirm: true }), params)).status).toBe(422);
    mocks.findFirst.mockResolvedValueOnce(draft).mockResolvedValueOnce({ id: "old", version: 1 });
    const response = await activate(send({ approvalNote: "Checked against MOH PNC guideline by Dr A", confirm: true }), params);
    expect(response.status).toBe(200);
    expect(mocks.update.mock.calls[0][0]).toMatchObject({ where: { id: "old" }, data: { status: "RETIRED" } });
    expect(mocks.update.mock.calls[1][0]).toMatchObject({ where: { id }, data: { status: "ACTIVE", activatedById: "director", approvalNote: "Checked against MOH PNC guideline by Dr A" } });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "CARE_SCHEDULE_ACTIVATED", reason: "Checked against MOH PNC guideline by Dr A", beforeHash: "PNC:v1:old", afterHash: "PNC:v2" });
  });
  it("refuses to switch on a non-draft or an empty draft", async () => {
    const note = { approvalNote: "Checked against current guidance", confirm: true };
    mocks.findFirst.mockResolvedValueOnce({ ...draft, status: "RETIRED" });
    expect((await activate(send(note), params)).status).toBe(409);
    mocks.findFirst.mockResolvedValueOnce({ ...draft, _count: { items: 0 } });
    expect((await activate(send(note), params)).status).toBe(422);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("copies any version into a new draft", async () => {
    mocks.findFirst.mockResolvedValue({ id, kind: "ANC", version: 2, title: "ANC", sourceNote: "n", items: [{ id: "i", scheduleId: id, sortOrder: 1, ...rows[0] }] });
    mocks.findMany.mockResolvedValue([{ version: 1, status: "RETIRED" }, { version: 2, status: "ACTIVE" }]);
    expect((await copy(send({}), params)).status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ kind: "ANC", version: 3 });
    expect(mocks.createItems.mock.calls[0][0].data[0]).toEqual({ scheduleId: "new", sortOrder: 1, ...rows[0] });
  });
});
