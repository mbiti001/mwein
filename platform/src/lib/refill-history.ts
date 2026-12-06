import { Prisma } from "@prisma/client";
import { db } from "./db";
import { nairobiToday, refillHistory } from "./refills";

const supplySelect = {
  refillNumber: true, dispenseStatus: true, dispensedAt: true, quantity: true, dispensedQuantity: true,
  dispensedBy: { select: { displayName: true } },
  order: { select: { id: true, status: true, requestedAt: true, visit: { select: { visitNumber: true } } } },
} satisfies Prisma.PrescriptionSelect;

/**
 * Every prescription with authorised refills for one patient at one facility (newest 50), with each
 * supply and refill appointment. Shared by the pharmacy view and the clinical record; callers check
 * permission and record the disclosure. Returns the order ids it read so callers can audit them.
 */
export async function patientRefillHistory(patientId: string, facilityId: string) {
  const originals = await db.prescription.findMany({
    where: { refillOfId: null, refillsAllowed: { gt: 0 }, order: { type: "MEDICATION", visit: { patientId, facilityId } } },
    select: {
      ...supplySelect,
      id: true, refillOfId: true, refillsAllowed: true, earliestRefillDate: true, refillValidUntil: true, refillIntervalDays: true,
      medicationConceptId: true, genericName: true, instructions: true,
      order: { select: { ...supplySelect.order.select, displayName: true, orderedBy: { select: { displayName: true } } } },
      refills: { select: supplySelect },
      refillAppointments: { select: { scheduledAt: true, status: true }, orderBy: { scheduledAt: "desc" }, take: 5 },
    },
    orderBy: { startDate: "desc" },
    take: 50,
  });
  const today = nairobiToday();
  return {
    today,
    orderIds: originals.flatMap(item => [item.order.id, ...item.refills.map(refill => refill.order.id)]),
    prescriptions: originals.map(original => ({
      prescriptionId: original.id,
      medicine: original.order.displayName,
      instructions: original.instructions,
      prescribedOn: original.order.requestedAt,
      prescribedBy: original.order.orderedBy.displayName,
      refillsAllowed: original.refillsAllowed,
      refillIntervalDays: original.refillIntervalDays,
      appointments: original.refillAppointments.map(item => ({ scheduledAt: item.scheduledAt.toISOString(), status: item.status })),
      ...refillHistory(original, original.refills, today),
    })),
  };
}
