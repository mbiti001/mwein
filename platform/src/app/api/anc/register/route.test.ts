import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), findMany: vi.fn(), disclosure: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclosure }));
vi.mock("@/lib/db", () => ({ db: { pregnancyEpisode: { findMany: mocks.findMany }, careSchedule: { findFirst: mocks.schedule } } }));
import { GET } from "./route";

const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const patient = (n: number) => ({ id: `p${n}`, patientNumber: `MMS-${n}`, fullName: `Synthetic Mother ${n}` });
const contact = (visitId: string, arrivedAt: string, riskLevel: string | null, followUpAt: string | null, cancelled = false) => ({
  cancelled, visit: { id: visitId, visitNumber: visitId.toUpperCase(), arrivedAt: new Date(arrivedAt), encounters: riskLevel ? [{ servicePointRecord: { riskLevel, followUpAt: followUpAt ? new Date(followUpAt) : null } }] : [] },
});
const episode = (n: number, edd: string, contacts: ReturnType<typeof contact>[]) => ({
  id: `e${n}`, openedAt: new Date("2026-08-01T07:00:00Z"), estimatedDeliveryDate: new Date(edd), gravida: 2, para: 1, patient: patient(n), contacts,
});
const get = (view?: string) => GET(new Request(`https://t/api/anc/register${view ? `?view=${view}` : ""}`));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T09:00:00Z"));
  mocks.permission.mockResolvedValue(actor);
  mocks.findMany.mockImplementation(async (args) => args.where.status === "ACTIVE" ? [
    episode(1, "2027-03-08", [contact("v2", "2026-11-01T07:00:00Z", "HIGH", "2026-12-01"), contact("v1", "2026-08-01T07:00:00Z", "ROUTINE", "2026-11-01")]),
    episode(2, "2026-12-01", [contact("v3", "2026-10-01T07:00:00Z", "ROUTINE", "2026-12-20")]),
    episode(3, "2027-04-01", []),
  ] : []);
});

describe("ANC register", () => {
  it("needs clinical.summary.read, stays in the facility and excludes cancelled contacts in the query", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("clinical.summary.read");
    for (const [args] of mocks.findMany.mock.calls) expect(args.where.facilityId).toBe("facility-a");
    // Deliveries recorded at a postnatal visit are not ANC pregnancies.
    for (const [args] of mocks.findMany.mock.calls) expect(args.where.source).toBe("ANC");
    const active = mocks.findMany.mock.calls.find(([args]) => args.where.status === "ACTIVE")![0];
    expect(active.select.contacts.where).toEqual({ visit: { status: { not: "CANCELLED" } } });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  it("summarises each open pregnancy from the latest contact and skips one with no remaining contacts", async () => {
    const body = await (await get()).json();
    expect(body.summary).toEqual({ active: 2, highRisk: 1, overdue: 1, pastEdd: 1 });
    expect(body.episodes.map((row: { id: string }) => row.id)).toEqual(["e1", "e2"]);
    expect(body.episodes[0]).toMatchObject({ contacts: 2, lastContact: "2026-11-01", lastVisitId: "v2", latestRisk: "HIGH", nextContact: "2026-12-01", gestationToday: { weeks: 26, days: 6 }, flags: { highRisk: true, overdue: true, pastEdd: false } });
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "ANC_REGISTER", ["e1", "e2"]);
  });
  it.each([["high-risk", ["e1"]], ["overdue", ["e1"]], ["past-edd", ["e2"]], ["nonsense", ["e1", "e2"]]])("filters the %s view", async (view, ids) => {
    const body = await (await get(view)).json();
    expect(body.episodes.map((row: { id: string }) => row.id)).toEqual(ids);
    expect(body.summary.active).toBe(2);
  });
  it("lists closed pregnancies of the last year with their outcomes", async () => {
    mocks.findMany.mockImplementation(async (args) => args.where.status === "CLOSED" ? [{
      id: "c1", openedAt: new Date("2026-03-01T07:00:00Z"), estimatedDeliveryDate: new Date("2026-11-20"), gravida: 1, para: 0, outcome: "DELIVERED",
      outcomeDate: new Date("2026-11-18"), closedAt: new Date("2026-11-25T08:00:00Z"), patient: patient(9), _count: { contacts: 6 },
    }] : []);
    const body = await (await get("closed")).json();
    expect(body.closed).toEqual([expect.objectContaining({ id: "c1", outcome: "DELIVERED", outcomeDate: "2026-11-18", closedOn: "2026-11-25", contacts: 6 })]);
    expect(body.episodes).toEqual([]);
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "ANC_REGISTER", ["c1"]);
  });
  it("withholds the register when disclosure auditing fails", async () => {
    mocks.disclosure.mockRejectedValue(new Error("audit down"));
    const response = await get();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("Synthetic Mother");
  });
  it("shows the next scheduled contact only when an ANC schedule is switched on", async () => {
    let body = await (await get()).json();
    expect(body.scheduleActive).toBe(false);
    expect(body.episodes.every((row: { nextScheduled: unknown }) => row.nextScheduled === null)).toBe(true);
    mocks.schedule.mockResolvedValue({ id: "s", version: 1, items: [
      { label: "Contact 4 (30 weeks)", dueDay: 210, windowStartDay: 189, windowEndDay: 216 },
      { label: "Contact 5 (34 weeks)", dueDay: 238, windowStartDay: 217, windowEndDay: 244 },
    ] });
    body = await (await get()).json();
    expect(body.scheduleActive).toBe(true);
    // EDD 2027-03-08: pregnancy day 0 is 2026-06-01; 30 weeks falls on 2026-12-28.
    expect(body.episodes.find((row: { id: string }) => row.id === "e1").nextScheduled).toMatchObject({ label: "Contact 4 (30 weeks)", dueDate: "2026-12-28", overdue: false });
  });
});
