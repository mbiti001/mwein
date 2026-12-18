import { beforeEach, describe, expect, it, vi } from "vitest";
import { ageLabel, growthSchema, recordDoseSchema } from "./immunization";

const mocks = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
import { childImmunizationRecord, markDoseEnteredInError, recordDose, saveGrowth } from "./immunization-db";

const visitId = "11111111-1111-4111-8111-111111111111";
const actor = { facilityId: "facility-a", userId: "nurse", sessionId: "s", today: "2026-12-18" };
const here = { visitId, givenHere: true as const, vaccineCode: "penta", vaccineName: "Pentavalent", doseNumber: 1, givenOn: "2026-12-18", batchNumber: "B-77", batchExpiry: "2027-06-30" };
const booklet = { visitId, givenHere: false as const, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: "2026-10-01", givenElsewhereAt: "Synthetic hospital" };
const visit = (over: Record<string, unknown> = {}) => ({ id: visitId, clinic: "Child Welfare", status: "WAITING", clinicallyClosedAt: null, patientId: "child", patient: { dateOfBirth: new Date("2026-10-01") }, ...over });

function tx(over: Record<string, unknown> = {}) {
  return {
    visit: { findFirst: vi.fn().mockResolvedValue(visit(over)) },
    careScheduleItem: { findFirst: vi.fn().mockResolvedValue(null) },
    immunizationDose: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: "dose" }), update: vi.fn() },
    growthMeasurement: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: "g" }), update: vi.fn().mockResolvedValue({ id: "g" }) },
  };
}
const parse = (value: unknown) => recordDoseSchema.parse(value);
const status = async (work: Promise<unknown>) => work.then(() => 200, (error: { status?: number }) => error.status);

beforeEach(() => vi.resetAllMocks());

describe("dose input", () => {
  it("needs batch and expiry only for a dose given here", () => {
    expect(recordDoseSchema.safeParse({ ...here, batchNumber: undefined }).success).toBe(false);
    expect(recordDoseSchema.safeParse(booklet).success).toBe(true);
    expect(recordDoseSchema.safeParse({ ...booklet, batchNumber: "B" }).success).toBe(false);
    expect(parse(here).vaccineCode).toBe("PENTA");
  });
  it("needs at least one growth measurement in range", () => {
    expect(growthSchema.safeParse({}).success).toBe(false);
    expect(growthSchema.safeParse({ weightKg: 0.1 }).success).toBe(false);
    expect(growthSchema.parse({ weightKg: 6.2 })).toEqual({ weightKg: 6.2, lengthCm: null, muacCm: null, headCm: null });
  });
  it("labels a child's age", () => {
    expect(ageLabel("2026-12-01", "2026-12-18")).toBe("17 days");
    expect(ageLabel("2026-06-20", "2026-12-18")).toBe("5 mo");
    expect(ageLabel("2023-01-10", "2026-12-18")).toBe("3 yr 11 mo");
  });
});

describe("recording a dose", () => {
  it("records a dose given here with its batch, and audits it", async () => {
    const client = tx();
    await recordDose(client as never, actor, parse(here));
    expect(client.immunizationDose.create.mock.calls[0][0].data).toMatchObject({ patientId: "child", visitId, vaccineCode: "PENTA", doseNumber: 1, givenHere: true, batchNumber: "B-77", recordedById: "nurse" });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "IMMUNIZATION_DOSE_RECORDED", entityId: "dose", afterHash: "PENTA:1:given-here:2026-12-18" });
  });
  it("records a booklet dose without a batch", async () => {
    const client = tx();
    await recordDose(client as never, actor, parse(booklet));
    expect(client.immunizationDose.create.mock.calls[0][0].data).toMatchObject({ givenHere: false, givenElsewhereAt: "Synthetic hospital" });
    expect(client.immunizationDose.create.mock.calls[0][0].data.batchNumber).toBeUndefined();
  });
  it("refuses the wrong visit, a closed visit and a child with no date of birth", async () => {
    const missing = tx(); missing.visit.findFirst.mockResolvedValue(null);
    expect(await status(recordDose(missing as never, actor, parse(here)))).toBe(404);
    expect(await status(recordDose(tx({ clinic: "Outpatient" }) as never, actor, parse(here)))).toBe(409);
    expect(await status(recordDose(tx({ status: "COMPLETED" }) as never, actor, parse(here)))).toBe(409);
    expect(await status(recordDose(tx({ patient: { dateOfBirth: null } }) as never, actor, parse(here)))).toBe(422);
    expect(await status(recordDose(tx({ clinic: "MCH / PNC" }) as never, actor, parse(here)))).toBe(200);
  });
  it("refuses impossible dates and an expired batch", async () => {
    expect(await status(recordDose(tx() as never, actor, parse({ ...booklet, givenOn: "2026-12-19" })))).toBe(422);
    expect(await status(recordDose(tx() as never, actor, parse({ ...booklet, givenOn: "2026-09-30" })))).toBe(422);
    expect(await status(recordDose(tx() as never, actor, parse({ ...here, givenOn: "2026-12-17" })))).toBe(422);
    expect(await status(recordDose(tx() as never, actor, parse({ ...here, batchExpiry: "2026-12-17" })))).toBe(422);
  });
  it("refuses a dose already recorded and a schedule row that does not match", async () => {
    const duplicate = tx(); duplicate.immunizationDose.findFirst.mockResolvedValue({ givenOn: new Date("2026-11-12") });
    expect(await status(recordDose(duplicate as never, actor, parse(here)))).toBe(409);
    const wrongRow = tx(); wrongRow.careScheduleItem.findFirst.mockResolvedValue({ vaccineCode: "PCV", doseNumber: 1 });
    expect(await status(recordDose(wrongRow as never, actor, parse({ ...here, scheduleItemId: visitId })))).toBe(422);
    expect(wrongRow.careScheduleItem.findFirst.mock.calls[0][0].where.schedule).toEqual({ facilityId: "facility-a", kind: "IMMUNIZATION", status: "ACTIVE" });
  });
});

describe("corrections and growth", () => {
  it("marks a dose entered in error once", async () => {
    const client = tx();
    client.immunizationDose.findFirst.mockResolvedValueOnce({ id: "dose", enteredInErrorAt: null, vaccineCode: "BCG", doseNumber: 1 });
    await markDoseEnteredInError(client as never, actor, "dose", "Wrong child");
    expect(client.immunizationDose.update.mock.calls[0][0].data).toMatchObject({ enteredInErrorById: "nurse", errorReason: "Wrong child" });
    expect(mocks.audit.mock.calls[0][1]).toMatchObject({ action: "IMMUNIZATION_DOSE_ENTERED_IN_ERROR", reason: "Wrong child" });
    client.immunizationDose.findFirst.mockResolvedValueOnce({ id: "dose", enteredInErrorAt: new Date(), vaccineCode: "BCG", doseNumber: 1 });
    expect(await status(markDoseEnteredInError(client as never, actor, "dose", "Again"))).toBe(409);
  });
  it("saves growth once per visit and replaces it on a second save", async () => {
    const client = tx();
    await saveGrowth(client as never, actor, visitId, { weightKg: 6.2, lengthCm: 61, muacCm: null, headCm: null });
    expect(client.growthMeasurement.create.mock.calls[0][0].data).toMatchObject({ patientId: "child", visitId, weightKg: 6.2, measuredOn: new Date("2026-12-18T00:00:00.000Z") });
    client.growthMeasurement.findUnique.mockResolvedValue({ id: "g" });
    await saveGrowth(client as never, actor, visitId, { weightKg: 6.3, lengthCm: null, muacCm: null, headCm: null });
    expect(client.growthMeasurement.update).toHaveBeenCalled();
    expect(mocks.audit.mock.calls.map(call => call[1].action)).toEqual(["GROWTH_MEASUREMENT_RECORDED", "GROWTH_MEASUREMENT_UPDATED"]);
  });
});

describe("a child's record", () => {
  it("shows doses, growth and the schedule status only when a schedule is on", async () => {
    const client = {
      patient: { findFirst: vi.fn().mockResolvedValue({ id: "child", patientNumber: "C-1", fullName: "Synthetic Baby", dateOfBirth: new Date("2026-10-01"), sexAtBirth: "FEMALE" }) },
      immunizationDose: { findMany: vi.fn().mockResolvedValue([
        { id: "d1", vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, givenOn: new Date("2026-10-01"), givenHere: false, batchNumber: null, batchExpiry: null, site: null, route: null, givenElsewhereAt: null, createdAt: new Date(), enteredInErrorAt: null, errorReason: null, recordedBy: { displayName: "Nurse" } },
        { id: "d2", vaccineCode: "OPV", vaccineName: "OPV", doseNumber: 0, givenOn: new Date("2026-10-02"), givenHere: false, batchNumber: null, batchExpiry: null, site: null, route: null, givenElsewhereAt: null, createdAt: new Date(), enteredInErrorAt: new Date(), errorReason: "Wrong", recordedBy: { displayName: "Nurse" } },
      ]) },
      growthMeasurement: { findMany: vi.fn().mockResolvedValue([{ id: "g", visitId, measuredOn: new Date("2026-12-18"), weightKg: "6.20", lengthCm: null, muacCm: null, headCm: null }]) },
      careSchedule: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    let record = await childImmunizationRecord(client as never, "facility-a", "child", "2026-12-18");
    expect(record.scheduleActive).toBe(false);
    expect(record.schedule).toEqual([]);
    expect(record.growth[0].weightKg).toBe(6.2);
    client.careSchedule.findFirst.mockResolvedValue({ id: "s", version: 1, items: [
      { id: "i1", label: "BCG", dueDay: 0, windowStartDay: 0, windowEndDay: 364, vaccineCode: "BCG", vaccineName: "BCG", doseNumber: 1, route: null, site: null, optional: false, note: null },
      { id: "i2", label: "OPV birth", dueDay: 0, windowStartDay: 0, windowEndDay: 13, vaccineCode: "OPV", vaccineName: "OPV", doseNumber: 0, route: null, site: null, optional: false, note: null },
    ] });
    record = await childImmunizationRecord(client as never, "facility-a", "child", "2026-12-18");
    // The OPV dose entered in error does not count as given.
    expect(record.schedule.map(row => [row.vaccineCode, row.status])).toEqual([["BCG", "GIVEN"], ["OPV", "OVERDUE"]]);
  });
});
