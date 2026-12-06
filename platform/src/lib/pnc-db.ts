import type { Prisma, PrismaClient } from "@prisma/client";
import { daysBetween, isPostnatalReview, type PncContext } from "@/lib/pnc";

type Client = PrismaClient | Prisma.TransactionClient;

const day = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null;
const person = { select: { id: true, patientNumber: true, fullName: true } } as const;

const deliverySelect = {
  id: true, patientId: true, outcomeDate: true, deliveryMode: true, deliveryPlace: true, liveBirths: true, stillbirths: true,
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
    episodeId: delivery.id, role: delivery.patientId === patientId ? "MOTHER" : "NEWBORN", deliveryDate,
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
