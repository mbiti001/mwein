import { appendAudit } from "@/lib/audit";
import { requireAnyPermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";
import { ALLERGY_MANAGE_PERMISSIONS, allergyEndSchema } from "@/lib/allergies";

/**
 * Ends an allergy record (entered in error, resolved or refuted). Records are never
 * edited; a correction is an end plus a new record. When the last active allergy ends,
 * the patient's allergy history returns to "not recorded" so it is asked again.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; allergyId: string }> }) {
  try {
    const user = await requireAnyPermission(ALLERGY_MANAGE_PERMISSIONS);
    const { id, allergyId } = await params;
    const input = allergyEndSchema.parse(await request.json());
    const result = await workflowTransaction(async (tx) => {
      const allergy = await tx.allergy.findFirst({ where: { id: allergyId, patientId: id, patient: { facilityId: user.facilityId } }, select: { id: true, active: true } });
      if (!allergy) throw Object.assign(new Error("Allergy not found"), { status: 404 });
      if (!allergy.active) throw Object.assign(new Error("This allergy record has already been ended"), { status: 409 });
      await tx.allergy.update({ where: { id: allergyId }, data: { active: false, endedAt: new Date(), endedById: user.id, endReason: input.reason, endNote: input.note } });
      await appendAudit(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "PATIENT_ALLERGY_ENDED", entityType: "Allergy", entityId: allergyId, beforeHash: "ACTIVE", afterHash: input.reason });
      const remaining = await tx.allergy.count({ where: { patientId: id, active: true } });
      if (remaining === 0) {
        await tx.patient.update({ where: { id }, data: { allergyStatus: "NOT_RECORDED", allergyStatusReviewedAt: null, allergyStatusReviewedById: null } });
        await appendAudit(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "PATIENT_ALLERGY_STATUS_RESET", entityType: "Patient", entityId: id, beforeHash: "ALLERGIES_RECORDED", afterHash: "NOT_RECORDED" });
      }
      return { ended: allergyId, status: remaining === 0 ? "NOT_RECORDED" : "ALLERGIES_RECORDED" };
    });
    return privateJson(result);
  } catch (error) { return apiError(error); }
}
