import type { Prisma, PrismaClient } from "@prisma/client";
import { careServiceForClinic } from "@/lib/care-service-points";
import { appendAudit } from "@/lib/audit";
import { daysBetween, isPostnatalReview, RECORD_DELIVERY_MAX_DAYS, type PncContext, type RecordDeliveryInput } from "@/lib/pnc";

type Client = PrismaClient | Prisma.TransactionClient;

const day = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null;
const person = { select: { id: true, patientNumber: true, fullName: true } } as const;

const deliverySelect = {
  id: true, source: true, patientId: true, outcomeDate: true, deliveryMode: true, deliveryPlace: true, liveBirths: true, stillbirths: true,
  patient: person,
  newborns: { orderBy: { createdAt: "asc" as const }, select: { newborn: person } },
  pncContacts: { where: { visit: { status: { not: "CANCELLED" as const } } }, select: { visitId: true, patientId: true, visit: { select: { arrivedAt: true } } } },
} as const;

type DeliveryRow = Prisma.PregnancyEpisodeGetPayload<{ select: typeof deliverySelect }>;

/** The most recent delivery this patient is the mother of, or the delivery that produced this baby. */
export function deliveryForPatient(client: Client, facilityId: string, patientId: string) {
  return client.pregnancyEpisode.findFirst({
    where: { facilityId, outcome: "DELIVERED", OR: [{ patientId }, { newborns: { some: { newbornPatientId: patientId } } }] },
    orderBy: [{ outcomeDate: "desc" }, { id: "asc" }],
    select: deliverySelect,
  });
}

function summarise(delivery: DeliveryRow, visitId: string, patientId: string, today: string): PncContext {
  const own = delivery.pncContacts.filter(contact => contact.patientId === patientId)
    .sort((a, b) => a.visit.arrivedAt.getTime() - b.visit.arrivedAt.getTime() || a.visitId.localeCompare(b.visitId));
  const position = own.findIndex(contact => contact.visitId === visitId);
  const deliveryDate = day(delivery.outcomeDate)!;
  return {
    episodeId: delivery.id, source: delivery.source === "DELIVERY_RECORD" ? "DELIVERY_RECORD" : "ANC", role: delivery.patientId === patientId ? "MOTHER" : "NEWBORN", deliveryDate,
    daysSinceDelivery: daysBetween(deliveryDate, today), deliveryMode: delivery.deliveryMode, deliveryPlace: delivery.deliveryPlace,
    liveBirths: delivery.liveBirths, stillbirths: delivery.stillbirths, mother: delivery.patient,
    newborns: delivery.newborns.map(item => item.newborn),
    contactNumber: position >= 0 ? position + 1 : null, contactCount: own.length,
  };
}

/** The delivery this postnatal visit belongs to, or the one it would join when saved. */
export async function pncContextForVisit(client: Client, facilityId: string, visitId: string, patientId: string, today: string) {
  const linked = await client.pncContact.findUnique({ where: { visitId }, select: { episode: { select: deliverySelect } } });
  if (linked) return summarise(linked.episode, visitId, patientId, today);
  const delivery = await deliveryForPatient(client, facilityId, patientId);
  return delivery ? summarise(delivery, visitId, patientId, today) : null;
}

/**
 * Link a saved MCH / PNC assessment to its delivery, inside the assessment transaction. Only
 * postnatal review types link; a child welfare visit does not. A patient with no recorded
 * delivery (for example a birth elsewhere with no ANC record here) is not linked.
 */
export async function linkPncAssessment(
  tx: Prisma.TransactionClient,
  input: { facilityId: string; visitId: string; patientId: string; data: Record<string, string | boolean> },
) {
  if (!isPostnatalReview(input.data.reviewType)) return null;
  const existing = await tx.pncContact.findUnique({ where: { visitId: input.visitId }, select: { episodeId: true } });
  if (existing) return existing.episodeId;
  const delivery = await deliveryForPatient(tx, input.facilityId, input.patientId);
  if (!delivery) return null;
  await tx.pncContact.create({ data: { episodeId: delivery.id, visitId: input.visitId, patientId: input.patientId } });
  return delivery.id;
}

const refuse = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }); };

/**
 * Record a delivery at the mother's own MCH / PNC visit when she has no ANC pregnancy at this
 * facility (she delivered elsewhere or never attended ANC here). Stored as a pregnancy episode
 * created closed as DELIVERED, with no pregnancy dating or obstetric history. Runs inside the
 * caller's serializable transaction; storage refuses a second delivery on the same date.
 */
export async function recordDeliveryWithoutAnc(
  tx: Prisma.TransactionClient,
  input: { facilityId: string; userId: string; sessionId?: string; today: string; record: RecordDeliveryInput },
) {
  const { record } = input;
  const visit = await tx.visit.findFirst({
    where: { id: record.visitId, facilityId: input.facilityId },
    select: {
      id: true, clinic: true, status: true, clinicallyClosedAt: true, patientId: true,
      patient: { select: { sexAtBirth: true, birthRecord: { select: { episodeId: true } } } },
    },
  });
  if (!visit) return refuse("Visit not found", 404);
  if (careServiceForClinic(visit.clinic)?.code !== "MCH_PNC") return refuse("Record a delivery at the mother's MCH / PNC visit.", 409);
  if (["CANCELLED", "COMPLETED"].includes(visit.status) || visit.clinicallyClosedAt) return refuse("This visit is closed. Record the delivery at an open postnatal visit.", 409);
  if (visit.patient.sexAtBirth === "MALE") return refuse("A delivery can only be recorded on the mother's own record.", 422);
  if (visit.patient.birthRecord) return refuse("This patient is linked as a baby of a delivery. Record the delivery on the mother's record.", 422);
  if (record.deliveryDate > input.today) return refuse("The delivery date cannot be in the future.", 422);
  if (daysBetween(record.deliveryDate, input.today) > RECORD_DELIVERY_MAX_DAYS)
    return refuse(`Only deliveries in the last ${RECORD_DELIVERY_MAX_DAYS} days can be recorded here.`, 422);
  const open = await tx.pregnancyEpisode.findFirst({ where: { facilityId: input.facilityId, patientId: visit.patientId, status: "ACTIVE" }, select: { id: true } });
  if (open) return refuse("This mother has an open ANC pregnancy here. Record its outcome as delivered in the ANC register instead.", 409);
  const sameDay = await tx.pregnancyEpisode.findFirst({
    where: { patientId: visit.patientId, outcome: "DELIVERED", outcomeDate: new Date(`${record.deliveryDate}T00:00:00.000Z`) },
    select: { id: true },
  });
  if (sameDay) return refuse("A delivery on this date is already recorded for this mother.", 409);
  const now = new Date();
  const episode = await tx.pregnancyEpisode.create({
    data: {
      facilityId: input.facilityId, patientId: visit.patientId, source: "DELIVERY_RECORD", status: "CLOSED",
      openedVisitId: visit.id, openedById: input.userId, openedAt: now, closedAt: now, closedById: input.userId,
      outcome: "DELIVERED", outcomeDate: new Date(`${record.deliveryDate}T00:00:00.000Z`),
      deliveryMode: record.delivery.mode, deliveryPlace: record.delivery.place,
      liveBirths: record.delivery.liveBirths, stillbirths: record.delivery.stillbirths,
    },
    select: { id: true },
  });
  await appendAudit(tx, {
    userId: input.userId, action: "DELIVERY_RECORDED_WITHOUT_ANC", facilityId: input.facilityId, sessionId: input.sessionId,
    entityType: "PregnancyEpisode", entityId: episode.id, reason: "Delivery recorded at a postnatal visit with no ANC pregnancy here",
  });
  return { episodeId: episode.id, pncContext: await pncContextForVisit(tx, input.facilityId, visit.id, visit.patientId, input.today) };
}
