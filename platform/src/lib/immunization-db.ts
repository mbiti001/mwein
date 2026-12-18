import type { Prisma } from "@prisma/client";
import { appendAudit } from "@/lib/audit";
import { careServiceForClinic } from "@/lib/care-service-points";
import { immunizationStatus } from "@/lib/care-schedules";
import { activeScheduleItems } from "@/lib/care-schedules-db";
import { IMMUNIZATION_SERVICE_CODES, type GrowthInput, type RecordDoseInput } from "@/lib/immunization";

type Tx = Prisma.TransactionClient;
type Actor = { facilityId: string; userId: string; sessionId?: string; today: string };

const refuse = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }); };
const day = (value: Date | null | undefined) => value ? value.toISOString().slice(0, 10) : null;
const asDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** The open Child Welfare (or MCH / PNC) visit a dose or measurement is recorded at. */
async function openChildVisit(tx: Tx, facilityId: string, visitId: string) {
  const visit = await tx.visit.findFirst({
    where: { id: visitId, facilityId },
    select: { id: true, clinic: true, status: true, clinicallyClosedAt: true, patientId: true, patient: { select: { dateOfBirth: true } } },
  });
  if (!visit) return refuse("Visit not found", 404);
  const code = careServiceForClinic(visit.clinic)?.code;
  if (!code || !(IMMUNIZATION_SERVICE_CODES as readonly string[]).includes(code)) return refuse("Record vaccines and growth at a Child Welfare or MCH / PNC visit.", 409);
  if (["CANCELLED", "COMPLETED", "DISCHARGED"].includes(visit.status) || visit.clinicallyClosedAt) return refuse("This visit is closed. Record at an open visit.", 409);
  return visit;
}

/** Record a dose given now at the visit, or one copied from the child's health booklet. */
export async function recordDose(tx: Tx, actor: Actor, input: RecordDoseInput) {
  const visit = await openChildVisit(tx, actor.facilityId, input.visitId);
  const dateOfBirth = day(visit.patient.dateOfBirth);
  if (!dateOfBirth) return refuse("Record the child's date of birth before recording vaccines.", 422);
  if (input.givenOn > actor.today) return refuse("The dose date cannot be in the future.", 422);
  if (input.givenOn < dateOfBirth) return refuse("The dose date cannot be before the date of birth.", 422);
  if (input.givenHere) {
    if (input.givenOn !== actor.today) return refuse("A dose given here is dated today. Use \"Add from child health booklet\" for earlier doses.", 422);
    if (input.batchExpiry < input.givenOn) return refuse("This batch had expired on the dose date. Do not give an expired vaccine.", 422);
  }
  if (input.scheduleItemId) {
    const item = await tx.careScheduleItem.findFirst({
      where: { id: input.scheduleItemId, schedule: { facilityId: actor.facilityId, kind: "IMMUNIZATION", status: "ACTIVE" } },
      select: { vaccineCode: true, doseNumber: true },
    });
    if (!item || item.vaccineCode !== input.vaccineCode || item.doseNumber !== input.doseNumber)
      return refuse("This dose is not in the immunization schedule that is switched on.", 422);
  }
  const existing = await tx.immunizationDose.findFirst({
    where: { patientId: visit.patientId, vaccineCode: input.vaccineCode, doseNumber: input.doseNumber, enteredInErrorAt: null },
    select: { givenOn: true },
  });
  if (existing) return refuse(`${input.vaccineName} dose ${input.doseNumber} is already recorded (${day(existing.givenOn)}).`, 409);
  const dose = await tx.immunizationDose.create({
    data: {
      facilityId: actor.facilityId, patientId: visit.patientId, visitId: visit.id, scheduleItemId: input.scheduleItemId,
      vaccineCode: input.vaccineCode, vaccineName: input.vaccineName, doseNumber: input.doseNumber, givenOn: asDate(input.givenOn),
      givenHere: input.givenHere, recordedById: actor.userId,
      ...(input.givenHere
        ? { batchNumber: input.batchNumber, batchExpiry: asDate(input.batchExpiry), site: input.site, route: input.route }
        : { givenElsewhereAt: input.givenElsewhereAt }),
    },
    select: { id: true },
  });
  await appendAudit(tx, {
    userId: actor.userId, sessionId: actor.sessionId, facilityId: actor.facilityId, action: "IMMUNIZATION_DOSE_RECORDED",
    entityType: "ImmunizationDose", entityId: dose.id, afterHash: `${input.vaccineCode}:${input.doseNumber}:${input.givenHere ? "given-here" : "booklet"}:${input.givenOn}`,
  });
  return dose;
}

/** Mark a dose entered in error. The row stays; the dose no longer counts. */
export async function markDoseEnteredInError(tx: Tx, actor: Actor, doseId: string, reason: string) {
  const dose = await tx.immunizationDose.findFirst({ where: { id: doseId, facilityId: actor.facilityId }, select: { id: true, enteredInErrorAt: true, vaccineCode: true, doseNumber: true } });
  if (!dose) return refuse("Dose not found", 404);
  if (dose.enteredInErrorAt) return refuse("This dose is already marked entered in error.", 409);
  await tx.immunizationDose.update({ where: { id: dose.id }, data: { enteredInErrorAt: new Date(), enteredInErrorById: actor.userId, errorReason: reason } });
  await appendAudit(tx, {
    userId: actor.userId, sessionId: actor.sessionId, facilityId: actor.facilityId, action: "IMMUNIZATION_DOSE_ENTERED_IN_ERROR",
    entityType: "ImmunizationDose", entityId: dose.id, reason, beforeHash: `${dose.vaccineCode}:${dose.doseNumber}`, afterHash: "entered-in-error",
  });
}

/** Save the visit's growth measurements (one set per visit; saving again replaces it). */
export async function saveGrowth(tx: Tx, actor: Actor, visitId: string, input: GrowthInput) {
  const visit = await openChildVisit(tx, actor.facilityId, visitId);
  const existing = await tx.growthMeasurement.findUnique({ where: { visitId }, select: { id: true } });
  const data = { weightKg: input.weightKg, lengthCm: input.lengthCm, muacCm: input.muacCm, headCm: input.headCm, recordedById: actor.userId };
  const saved = existing
    ? await tx.growthMeasurement.update({ where: { id: existing.id }, data, select: { id: true } })
    : await tx.growthMeasurement.create({ data: { ...data, facilityId: actor.facilityId, patientId: visit.patientId, visitId, measuredOn: asDate(actor.today) }, select: { id: true } });
  await appendAudit(tx, {
    userId: actor.userId, sessionId: actor.sessionId, facilityId: actor.facilityId, action: existing ? "GROWTH_MEASUREMENT_UPDATED" : "GROWTH_MEASUREMENT_RECORDED",
    entityType: "GrowthMeasurement", entityId: saved.id,
  });
  return saved;
}

type Reader = Pick<Tx, "patient" | "immunizationDose" | "growthMeasurement" | "careSchedule">;

/** A child's doses, growth and, when an immunization schedule is switched on, each dose's status. */
export async function childImmunizationRecord(client: Reader, facilityId: string, patientId: string, today: string) {
  const patient = await client.patient.findFirst({ where: { id: patientId, facilityId }, select: { id: true, patientNumber: true, fullName: true, dateOfBirth: true, sexAtBirth: true } });
  if (!patient) return refuse("Patient not found", 404);
  const [doses, growth, schedule] = await Promise.all([
    client.immunizationDose.findMany({
      where: { patientId },
      orderBy: [{ givenOn: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, vaccineCode: true, vaccineName: true, doseNumber: true, givenOn: true, givenHere: true, batchNumber: true, batchExpiry: true,
        site: true, route: true, givenElsewhereAt: true, createdAt: true, enteredInErrorAt: true, errorReason: true,
        recordedBy: { select: { displayName: true } },
      },
    }),
    client.growthMeasurement.findMany({
      where: { patientId }, orderBy: { measuredOn: "desc" }, take: 12,
      select: { id: true, visitId: true, measuredOn: true, weightKg: true, lengthCm: true, muacCm: true, headCm: true },
    }),
    activeScheduleItems(client, facilityId, "IMMUNIZATION"),
  ]);
  const dateOfBirth = day(patient.dateOfBirth);
  const valid = doses.filter(dose => !dose.enteredInErrorAt);
  return {
    patient: { ...patient, dateOfBirth },
    doses: doses.map(dose => ({ ...dose, givenOn: day(dose.givenOn)!, batchExpiry: day(dose.batchExpiry), recordedBy: dose.recordedBy.displayName })),
    growth: growth.map(row => ({
      id: row.id, visitId: row.visitId, measuredOn: day(row.measuredOn)!,
      weightKg: row.weightKg === null ? null : Number(row.weightKg), lengthCm: row.lengthCm === null ? null : Number(row.lengthCm),
      muacCm: row.muacCm === null ? null : Number(row.muacCm), headCm: row.headCm === null ? null : Number(row.headCm),
    })),
    scheduleActive: Boolean(schedule),
    schedule: schedule && dateOfBirth
      ? immunizationStatus(dateOfBirth, today, valid.map(dose => ({ vaccineCode: dose.vaccineCode, doseNumber: dose.doseNumber, givenOn: day(dose.givenOn)! })), schedule.items)
      : [],
  };
}
