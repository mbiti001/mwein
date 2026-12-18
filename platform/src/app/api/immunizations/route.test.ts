import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  permission: vi.fn(), transaction: vi.fn(), audit: vi.fn(), disclosure: vi.fn(), recordDose: vi.fn(), markError: vi.fn(), saveGrowth: vi.fn(), record: vi.fn(),
  patients: vi.fn(), schedule: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: mocks.disclosure }));
vi.mock("@/lib/immunization-db", () => ({ recordDose: mocks.recordDose, markDoseEnteredInError: mocks.markError, saveGrowth: mocks.saveGrowth, childImmunizationRecord: mocks.record }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, patient: { findMany: mocks.patients }, careSchedule: { findFirst: mocks.schedule } } }));
import { POST as recordRoute } from "./route";
import { POST as errorRoute } from "./[id]/entered-in-error/route";
import { PUT as growthRoute } from "../visits/[id]/growth/route";
import { GET as childRoute } from "../patients/[id]/immunizations/route";
import { GET as registerRoute } from "../cwc/register/route";

const actor = { id: "clinician", facilityId: "facility-a", sessionId: "s", facility: { timezone: "Africa/Nairobi" } };
const id = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id }) };
const send = (payload: unknown, method = "POST") => new Request("https://t", { method, body: JSON.stringify(payload) });
const booklet = { visitId: id, givenHere: false, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: "2026-10-01" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T09:00:00Z"));
  mocks.permission.mockResolvedValue(actor);
  mocks.transaction.mockImplementation(async (callback) => callback({}));
  mocks.recordDose.mockResolvedValue({ id: "dose" });
  mocks.saveGrowth.mockResolvedValue({ id: "g" });
});

describe("immunization writes", () => {
  it("need encounter.write, so reception gets 403", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    expect((await recordRoute(send(booklet))).status).toBe(403);
    expect((await errorRoute(send({ reason: "Wrong child" }), params)).status).toBe(403);
    expect((await growthRoute(send({ weightKg: 6 }, "PUT"), params)).status).toBe(403);
    expect(mocks.permission.mock.calls.every(call => call[0] === "encounter.write")).toBe(true);
  });
  it("record a dose in facility time", async () => {
    const response = await recordRoute(send(booklet));
    expect(response.status).toBe(201);
    expect(mocks.recordDose.mock.calls[0][1]).toEqual({ facilityId: "facility-a", userId: "clinician", sessionId: "s", today: "2026-12-18" });
    expect((await recordRoute(send({ ...booklet, givenHere: true }))).status).toBe(422);
  });
  it("mark a dose entered in error with a reason and save growth", async () => {
    expect((await errorRoute(send({ reason: "no" }), params)).status).toBe(422);
    expect((await errorRoute(send({ reason: "Wrong child selected" }), params)).status).toBe(200);
    expect(mocks.markError.mock.calls[0].slice(2)).toEqual([id, "Wrong child selected"]);
    expect((await growthRoute(send({}, "PUT"), params)).status).toBe(422);
    expect((await growthRoute(send({ weightKg: 6.2 }, "PUT"), params)).status).toBe(200);
    expect(mocks.saveGrowth.mock.calls[0][2]).toBe(id);
  });
});

describe("immunization reads", () => {
  it("record a disclosure before returning a child's record", async () => {
    mocks.record.mockResolvedValue({ patient: { id }, doses: [], growth: [], scheduleActive: false, schedule: [] });
    const response = await childRoute(new Request("https://t"), params);
    expect(response.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("clinical.summary.read");
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "IMMUNIZATION_RECORD", [id]);
  });

  const child = (n: number, dob: string, doses: { vaccineCode: string; doseNumber: number; givenOn: Date }[] = []) => ({
    id: `c${n}`, patientNumber: `C-${n}`, fullName: `Synthetic Child ${n}`, dateOfBirth: new Date(dob), sexAtBirth: "FEMALE",
    birthRecord: n === 1 ? { episode: { patient: { id: "m1", patientNumber: "M-1", fullName: "Synthetic Mother" } } } : null,
    relationshipsTo: [], visits: [{ id: `v${n}`, arrivedAt: new Date("2026-12-10T07:00:00Z") }], immunizationDoses: doses,
    growthMeasurements: n === 1 ? [{ measuredOn: new Date("2026-12-10"), weightKg: "5.40" }] : [],
  });
  it("lists children under 5 with mother, weight, and due doses only when a schedule is on", async () => {
    mocks.patients.mockResolvedValue([child(1, "2026-10-01", [{ vaccineCode: "BCG", doseNumber: 1, givenOn: new Date("2026-10-01") }]), child(2, "2026-12-01")]);
    let body = await (await registerRoute(new Request("https://t/api/cwc/register"))).json();
    const where = mocks.patients.mock.calls[0][0].where;
    expect(where).toMatchObject({ facilityId: "facility-a", dateOfBirth: { gte: new Date("2021-12-18T00:00:00.000Z") } });
    expect(where.visits.some).toMatchObject({ facilityId: "facility-a", clinic: "Child Welfare", status: { not: "CANCELLED" } });
    expect(body.scheduleActive).toBe(false);
    expect(body.children[0]).toMatchObject({ mother: { fullName: "Synthetic Mother" }, lastWeight: { kg: 5.4, on: "2026-12-10" }, overdue: [], nextDose: null });
    expect(mocks.disclosure).toHaveBeenCalledWith(actor, "CWC_REGISTER", ["c1", "c2"]);

    mocks.schedule.mockResolvedValue({ id: "s", version: 1, items: [
      { label: "BCG", dueDay: 0, windowStartDay: 0, windowEndDay: 364, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, route: null, site: null, optional: false, note: null },
      { label: "Penta 1", dueDay: 42, windowStartDay: 42, windowEndDay: 69, vaccineCode: "PENTA", vaccineName: "Penta", doseNumber: 1, route: null, site: null, optional: false, note: null },
    ] });
    body = await (await registerRoute(new Request("https://t/api/cwc/register?view=overdue"))).json();
    expect(body.summary).toEqual({ children: 2, overdue: 1, dueThisWeek: 1 });
    expect(body.children.map((row: { id: string }) => row.id)).toEqual(["c1"]);
    expect(body.children[0]).toMatchObject({ overdue: ["Penta 1"], nextDose: null });
    body = await (await registerRoute(new Request("https://t/api/cwc/register?view=due-week"))).json();
    expect(body.children.map((row: { id: string }) => row.id)).toEqual(["c2"]);
    expect(body.children[0]).toMatchObject({ due: ["BCG"], nextDose: { label: "BCG", dueDate: "2026-12-01" } });
  });
});
