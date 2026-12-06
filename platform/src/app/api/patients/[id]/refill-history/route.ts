import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordClinicalAccess } from "@/lib/clinical-access";
import { patientRefillHistory, prescriptionRefillHistory, refillOriginalIds } from "@/lib/refill-history";

/**
 * Read-only refill history in the patient's clinical record, for staff who may read longitudinal history.
 * With ?visitId=, only the prescriptions behind that visit's medicines (used by the printed prescription).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("clinical.history.read");
    const { id } = await params;
    const visitParam = new URL(request.url).searchParams.get("visitId");
    const visitId = visitParam ? z.uuid().parse(visitParam) : undefined;
    const patient = await db.patient.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true } });
    if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
    let history;
    if (visitId) {
      const visit = await db.visit.findFirst({
        where: { id: visitId, patientId: patient.id, facilityId: user.facilityId },
        select: { orders: { where: { type: "MEDICATION" }, select: { prescription: { select: { id: true, refillOfId: true, refillsAllowed: true } } } } },
      });
      if (!visit) throw Object.assign(new Error("Visit not found for this patient"), { status: 404 });
      history = await prescriptionRefillHistory(refillOriginalIds(visit.orders), user.facilityId);
    } else history = await patientRefillHistory(patient.id, user.facilityId);
    await recordClinicalAccess(user, "REFILL_HISTORY", [
      { type: "Patient", id: patient.id },
      ...(visitId ? [{ type: "Visit" as const, id: visitId }] : []),
      ...history.orderIds.map(orderId => ({ type: "ClinicalOrder" as const, id: orderId })),
    ]);
    return privateJson({ today: history.today, prescriptions: history.prescriptions });
  } catch (error) { return apiError(error); }
}
