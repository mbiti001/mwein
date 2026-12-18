import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), episodes: vi.fn(), records: vi.fn(), disclosure: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclosure }));
vi.mock("@/lib/db", () => ({ db: { pregnancyEpisode: { findMany: mocks.episodes }, servicePointRecord: { findMany: mocks.records }, careSchedule: { findFirst: mocks.schedule } } }));
import { GET } from "./route";

const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const person = (id: string, name: string) => ({ id, patientNumber: id.toUpperCase(), fullName: name });
const get = (view?: string) => GET(new Request(`https://t/api/pnc/register${view ? `?view=${view}` : ""}`));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T09:00:00Z"));
  mocks.permission.mockResolvedValue(actor);
  mocks.episodes.mockResolvedValue([
    { id: "d1", outcomeDate: new Date("2026-11-28"), deliveryMode: "CAESAREAN", deliveryPlace: "THIS_FACILITY", liveBirths: 2, stillbirths: 0, patient: person("m1", "Synthetic Mother One"),
      newborns: [{ newborn: person("b1", "Synthetic Baby One") }],
      pncContacts: [{ patientId: "b1", visit: { arrivedAt: new Date("2026-12-03T07:00:00Z"), encounters: [{ servicePointRecord: { followUpAt: null } }] } }, { patientId: "m1", visit: { arrivedAt: new Date("2026-12-01T07:00:00Z"), encounters: [{ servicePointRecord: { followUpAt: new Date("2026-12-05") } }] } }] },
    { id: "d2", source: "DELIVERY_RECORD", outcomeDate: new Date("2026-12-04"), deliveryMode: "SPONTANEOUS_VAGINAL", deliveryPlace: "HOME", liveBirths: 1, stillbirths: 0, patient: person("m2", "Synthetic Mother Two"), newborns: [], pncContacts: [] },
  ]);
  mocks.records.mockResolvedValue([
    { id: "r1", data: { reviewType: "Newborn review" }, riskLevel: "ROUTINE", followUpAt: new Date("2026-12-10"),
      encounter: { visit: { id: "v1", visitNumber: "V1", arrivedAt: new Date("2026-12-01T07:00:00Z"), patient: person("b1", "Synthetic Baby One"), pncContact: { episode: { outcomeDate: new Date("2026-11-28"), patient: person("m1", "Synthetic Mother One") } } } } },
    { id: "r2", data: { reviewType: "Mother postnatal review", deliveryDate: "2026-11-20" }, riskLevel: "HIGH", followUpAt: null,
      encounter: { visit: { id: "v2", visitNumber: "V2", arrivedAt: new Date("2026-12-02T07:00:00Z"), patient: person("m9", "Synthetic Elsewhere Mother"), pncContact: null } } },
  ]);
});

describe("postnatal register", () => {
  it("needs clinical.summary.read, stays in the facility and summarises deliveries", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("clinical.summary.read");
    expect(mocks.episodes.mock.calls[0][0].where).toMatchObject({ facilityId: "facility-a", outcome: "DELIVERED" });
    const body = await response.json();
    expect(body.summary).toEqual({ deliveries: 2, babiesToLink: 2, noPncContact: 1, overdue: 1 });
    expect(body.deliveries[0]).toMatchObject({ id: "d1", daysSinceDelivery: 8, babiesToLink: 1, pncContacts: 2, lastContact: "2026-12-03", nextContact: "2026-12-05", overdue: true });
    expect(mocks.records).not.toHaveBeenCalled();
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "PNC_REGISTER", ["d1", "d2"]);
  });
  it("marks a delivery recorded at a postnatal visit", async () => {
    const body = await (await get()).json();
    expect(body.deliveries.find((row: { id: string }) => row.id === "d2")).toMatchObject({ source: "DELIVERY_RECORD" });
  });
  it("lists every postnatal attendance, linked or with the delivery date recorded at the visit", async () => {
    const body = await (await get("visits")).json();
    const where = mocks.records.mock.calls[0][0].where;
    expect(where.servicePoint).toBe("MCH_PNC");
    expect(where.encounter.visit).toMatchObject({ facilityId: "facility-a", status: { not: "CANCELLED" } });
    expect(where.OR).toHaveLength(3);
    expect(body.visits).toEqual([
      expect.objectContaining({ id: "r1", deliverySource: "LINKED", deliveryDate: "2026-11-28", daysPostpartum: 3, mother: expect.objectContaining({ id: "m1" }) }),
      expect.objectContaining({ id: "r2", deliverySource: "RECORDED_AT_VISIT", deliveryDate: "2026-11-20", daysPostpartum: 12, mother: null }),
    ]);
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "PNC_REGISTER", ["r1", "r2"]);
  });
  it("withholds the register when disclosure auditing fails", async () => {
    mocks.disclosure.mockRejectedValue(new Error("audit down"));
    const response = await get();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("Synthetic");
  });
  it("shows the next scheduled contact only when a postnatal schedule is switched on", async () => {
    let body = await (await get()).json();
    expect(body.scheduleActive).toBe(false);
    expect(body.deliveries[0].nextScheduled).toBeNull();
    mocks.schedule.mockResolvedValue({ id: "s", version: 1, items: [
      { label: "Within 48 hours", dueDay: 0, windowStartDay: 0, windowEndDay: 2 },
      { label: "1–2 weeks", dueDay: 7, windowStartDay: 7, windowEndDay: 14 },
    ] });
    body = await (await get()).json();
    expect(mocks.schedule.mock.calls[0][0].where).toMatchObject({ facilityId: "facility-a", kind: "PNC", status: "ACTIVE" });
    expect(body.scheduleActive).toBe(true);
    const twins = body.deliveries.find((row: { id: string }) => row.id === "d1");
    expect(twins.nextScheduled).toMatchObject({ label: "1–2 weeks", dueDate: "2026-12-05", overdue: false });
    const home = body.deliveries.find((row: { id: string }) => row.id === "d2");
    expect(home.nextScheduled).toMatchObject({ label: "Within 48 hours", dueDate: "2026-12-04", windowEnd: "2026-12-06", overdue: false });
  });
});
