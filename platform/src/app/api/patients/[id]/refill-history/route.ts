import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordClinicalAccess } from "@/lib/clinical-access";
import { patientRefillHistory } from "@/lib/refill-history";

/** Read-only refill history in the patient's clinical record, for staff who may read longitudinal history. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("clinical.history.read");
    const { id } = await params;
    const patient = await db.patient.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true } });
    if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
    const { today, orderIds, prescriptions } = await patientRefillHistory(patient.id, user.facilityId);
    await recordClinicalAccess(user, "REFILL_HISTORY", [{ type: "Patient", id: patient.id }, ...orderIds.map(orderId => ({ type: "ClinicalOrder" as const, id: orderId }))]);
    return privateJson({ today, prescriptions });
  } catch (error) { return apiError(error); }
}
