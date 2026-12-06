import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { nairobiToday, refillHistory } from "@/lib/refills";

const supplySelect = {
  refillNumber: true, dispenseStatus: true, dispensedAt: true, quantity: true, dispensedQuantity: true,
  dispensedBy: { select: { displayName: true } },
  order: { select: { id: true, status: true, requestedAt: true, visit: { select: { visitNumber: true } } } },
} satisfies Prisma.PrescriptionSelect;

/**
 * Read-only refill history for the patient on this visit: every prescription with authorised refills,
 * each supply (original and refills) and refill appointments. Nothing here issues or changes a refill.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const visit = await db.visit.findFirst({ where: { id, facilityId: user.facilityId }, select: { patientId: true } });
    if (!visit) throw Object.assign(new Error("Visit not found"), { status: 404 });
    const originals = await db.prescription.findMany({
      where: { refillOfId: null, refillsAllowed: { gt: 0 }, order: { type: "MEDICATION", visit: { patientId: visit.patientId, facilityId: user.facilityId } } },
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
    await recordDisclosure(user, "DISPENSING_DETAILS", originals.flatMap(item => [item.order.id, ...item.refills.map(refill => refill.order.id)]));
    return privateJson({
      today,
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
    });
  } catch (error) { return apiError(error); }
}
