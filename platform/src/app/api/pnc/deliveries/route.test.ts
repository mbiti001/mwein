import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), visit: vi.fn(), episode: vi.fn(), create: vi.fn(), contact: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
import { POST } from "./route";

const visitId = "11111111-1111-4111-8111-111111111111";
const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = (days: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const body = (over: Record<string, unknown> = {}) => ({ visitId, deliveryDate: shift(-5), delivery: { mode: "SPONTANEOUS_VAGINAL", place: "HOME", liveBirths: 1, stillbirths: 0 }, ...over });
const record = (payload: unknown) => POST(new Request("https://t", { method: "POST", body: JSON.stringify(payload) }));
const visit = (over: Record<string, unknown> = {}) => ({ id: visitId, clinic: "MCH / PNC", status: "WAITING", clinicallyClosedAt: null, patientId: "mother", patient: { sexAtBirth: "FEMALE", birthRecord: null }, ...over });
const created = { id: "delivery", source: "DELIVERY_RECORD", patientId: "mother", outcomeDate: new Date(`${shift(-5)}T00:00:00Z`), deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1, stillbirths: 0,
  patient: { id: "mother", patientNumber: "M-1", fullName: "Synthetic Mother" }, newborns: [], pncContacts: [] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.visit.mockResolvedValue(visit());
  // open ANC pregnancy, same-day delivery, then the delivery for the returned context
  mocks.episode.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(created);
  mocks.create.mockResolvedValue({ id: "delivery" });
  mocks.contact.mockResolvedValue(null);
  mocks.transaction.mockImplementation(async (callback) => callback({
    visit: { findFirst: mocks.visit }, pregnancyEpisode: { findFirst: mocks.episode, create: mocks.create }, pncContact: { findUnique: mocks.contact },
  }));
});

describe("recording a delivery for a mother with no ANC pregnancy here", () => {
  it("needs encounter.write, stores a closed delivery record with no dating, audits and returns the postnatal context", async () => {
    const response = await record(body());
    expect(response.status).toBe(201);
    expect(mocks.permission).toHaveBeenCalledWith("encounter.write");
    expect(mocks.visit).toHaveBeenCalledWith(expect.objectContaining({ where: { id: visitId, facilityId: "facility-a" } }));
    const data = mocks.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ facilityId: "facility-a", patientId: "mother", source: "DELIVERY_RECORD", status: "CLOSED", outcome: "DELIVERED",
      openedVisitId: visitId, openedById: "clinician", closedById: "clinician", deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1, stillbirths: 0 });
    expect(data).not.toHaveProperty("estimatedDeliveryDate");
    expect(data).not.toHaveProperty("gravida");
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "DELIVERY_RECORDED_WITHOUT_ANC", entityId: "delivery" }));
    expect(await response.json()).toMatchObject({ episodeId: "delivery", pncContext: { source: "DELIVERY_RECORD", role: "MOTHER", daysSinceDelivery: 5 } });
  });
  it.each([
    ["an unknown visit", () => mocks.visit.mockResolvedValue(null), 404],
    ["a visit outside MCH / PNC", () => mocks.visit.mockResolvedValue(visit({ clinic: "General OPD" })), 409],
    ["a completed visit", () => mocks.visit.mockResolvedValue(visit({ status: "COMPLETED" })), 409],
    ["a clinically closed visit", () => mocks.visit.mockResolvedValue(visit({ clinicallyClosedAt: new Date() })), 409],
    ["a male patient", () => mocks.visit.mockResolvedValue(visit({ patient: { sexAtBirth: "MALE", birthRecord: null } })), 422],
    ["a linked baby", () => mocks.visit.mockResolvedValue(visit({ patient: { sexAtBirth: "FEMALE", birthRecord: { episodeId: "x" } } })), 422],
    ["an open ANC pregnancy", () => { mocks.episode.mockReset(); mocks.episode.mockResolvedValueOnce({ id: "anc" }); }, 409],
    ["a delivery already recorded on that date", () => { mocks.episode.mockReset(); mocks.episode.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "d" }); }, 409],
  ])("refuses %s", async (_label, arrange, status) => {
    arrange();
    expect((await record(body())).status).toBe(status);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each([
    ["a future date", body({ deliveryDate: shift(1) })],
    ["a date more than 365 days ago", body({ deliveryDate: shift(-366) })],
    ["no births", body({ delivery: { mode: "HOME", place: "HOME", liveBirths: 0, stillbirths: 0 } })],
    ["zero births", body({ delivery: { mode: "CAESAREAN", place: "HOME", liveBirths: 0, stillbirths: 0 } })],
    ["an unknown field", { ...body(), gravida: 2 }],
  ])("refuses %s with 422 and stores nothing", async (_label, payload) => {
    expect((await record(payload)).status).toBe(422);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("refuses reception", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await record(body())).status).toBe(403);
  });
});
