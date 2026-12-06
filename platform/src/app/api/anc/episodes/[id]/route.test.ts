import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), find: vi.fn(), update: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";

const id = "11111111-1111-4111-8111-111111111111";
const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const close = (body: Record<string, unknown>, episodeId = id) =>
  POST(new Request("https://t", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: episodeId }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T09:00:00Z"));
  mocks.permission.mockResolvedValue(actor);
  mocks.find.mockResolvedValue({ id, status: "ACTIVE", lastMenstrualPeriod: new Date("2026-03-01") });
  mocks.update.mockImplementation(async ({ data }) => ({ id, ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({ pregnancyEpisode: { findFirst: mocks.find, update: mocks.update } }));
});

describe("closing a pregnancy with its outcome", () => {
  it("needs encounter.write, closes only an active facility episode and audits the outcome", async () => {
    const response = await close({ outcome: "DELIVERED", outcomeDate: "2026-12-01", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 2, stillbirths: 0 } });
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("encounter.write");
    expect(mocks.find).toHaveBeenCalledWith(expect.objectContaining({ where: { id, facilityId: "facility-a" } }));
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id, status: "ACTIVE" }, data: expect.objectContaining({ status: "CLOSED", closedById: "clinician", outcome: "DELIVERED", outcomeDate: new Date("2026-12-01"), deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "THIS_FACILITY", liveBirths: 2, stillbirths: 0 }) }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "ANC_PREGNANCY_CLOSED", entityId: id, facilityId: "facility-a", reason: "DELIVERED" }));
  });
  it("does not write the free-text note into the audit trail", async () => {
    await close({ outcome: "LOST_TO_FOLLOW_UP", note: "Synthetic tracing note with details" });
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain("Synthetic tracing note");
  });
  it.each([
    [{ outcome: "DELIVERED" }, 422],
    [{ outcome: "DELIVERED", outcomeDate: "2026-12-07" }, 422],
    [{ outcome: "PREGNANCY_LOSS", outcomeDate: "2026-02-01" }, 422],
    [{ outcome: "ENTERED_IN_ERROR", note: "short" }, 422],
  ])("refuses %j", async (body, status) => {
    expect((await close(body)).status).toBe(status);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("refuses a closed or unknown episode", async () => {
    mocks.find.mockResolvedValue({ id, status: "CLOSED", lastMenstrualPeriod: null });
    expect((await close({ outcome: "TRANSFERRED_OUT", outcomeDate: "2026-12-01" })).status).toBe(409);
    mocks.find.mockResolvedValue(null);
    expect((await close({ outcome: "TRANSFERRED_OUT", outcomeDate: "2026-12-01" })).status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it.each([401, 403])("stops before any read when access is denied (%s)", async status => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status }));
    expect((await close({ outcome: "DELIVERED", outcomeDate: "2026-12-01", delivery: { mode: "SPONTANEOUS_VAGINAL", place: "THIS_FACILITY", liveBirths: 1, stillbirths: 0 } })).status).toBe(status);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
