import { Prisma } from "@prisma/client";
import { db } from "./db";
import { nairobiToday, refillHistory } from "./refills";

const supplySelect = {
  refillNumber: true, dispenseStatus: true, dispensedAt: true, quantity: true, dispensedQuantity: true,
  dispensedBy: { select: { displayName: true } },
  order: { select: { id: true, status: true, requestedAt: true, visit: { select: { visitNumber: true } } } },
} satisfies Prisma.PrescriptionSelect;

async function loadRefillHistory(where: Prisma.PrescriptionWhereInput, take = 50) {
  const originals = await db.prescription.findMany({
    where: { refillOfId: null, refillsAllowed: { gt: 0 }, ...where },
    select: {
      ...supplySelect,
      id: true, refillOfId: true, refillsAllowed: true, earliestRefillDate: true, refillValidUntil: true, refillIntervalDays: true,
      medicationConceptId: true, genericName: true, instructions: true,
      order: { select: { ...supplySelect.order.select, displayName: true, orderedBy: { select: { displayName: true } } } },
      refills: { select: supplySelect },
      refillAppointments: { select: { scheduledAt: true, status: true }, orderBy: { scheduledAt: "desc" }, take: 5 },
    },
    orderBy: { startDate: "desc" },
    take,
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

export type RefillHistoryEntry = Awaited<ReturnType<typeof loadRefillHistory>>["prescriptions"][number];

/**
 * Every prescription with authorised refills for one patient at one facility (newest 50), with each
 * supply and refill appointment. Shared by the pharmacy view and the clinical record; callers check
 * permission and record the disclosure. Returns the order ids it read so callers can audit them.
 */
export function patientRefillHistory(patientId: string, facilityId: string) {
  return loadRefillHistory({ order: { type: "MEDICATION", visit: { patientId, facilityId } } });
}

/** Refill history for specific original prescriptions (for example, those behind one visit's medicines). */
export function prescriptionRefillHistory(prescriptionIds: string[], facilityId: string) {
  if (!prescriptionIds.length) return Promise.resolve({ today: nairobiToday(), orderIds: [] as string[], prescriptions: [] as RefillHistoryEntry[] });
  const ids = [...new Set(prescriptionIds)];
  return loadRefillHistory({ id: { in: ids }, order: { type: "MEDICATION", visit: { facilityId } } }, ids.length);
}

/** The original prescriptions behind a visit's medicines: those written with refills, and those refilled here. */
export function refillOriginalIds(orders: { prescription?: { id: string; refillOfId: string | null; refillsAllowed: number } | null }[]) {
  return [...new Set(orders.map(order => order.prescription).filter(Boolean)
    .map(rx => rx!.refillOfId || (rx!.refillsAllowed > 0 ? rx!.id : null))
    .filter((id): id is string => Boolean(id)))];
}
