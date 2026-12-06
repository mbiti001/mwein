import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { patientRefillHistory } from "@/lib/refill-history";

/**
 * Read-only refill history for the patient on this visit, for pharmacy: every prescription with
 * authorised refills, each supply and refill appointments. Nothing here issues or changes a refill.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const visit = await db.visit.findFirst({ where: { id, facilityId: user.facilityId }, select: { patientId: true } });
    if (!visit) throw Object.assign(new Error("Visit not found"), { status: 404 });
    const { today, orderIds, prescriptions } = await patientRefillHistory(visit.patientId, user.facilityId);
    await recordDisclosure(user, "DISPENSING_DETAILS", orderIds);
    return privateJson({ today, prescriptions });
  } catch (error) { return apiError(error); }
}
