import { appendAudit } from "@/lib/audit";
import { requireAnyPermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";
import { ALLERGY_MANAGE_PERMISSIONS, allergyStatusSchema } from "@/lib/allergies";

/** Records the explicit, attributed assertion "No known allergies" after asking the patient. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAnyPermission(ALLERGY_MANAGE_PERMISSIONS);
    const { id } = await params;
    allergyStatusSchema.parse(await request.json());
    const result = await workflowTransaction(async (tx) => {
      const patient = await tx.patient.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true, allergyStatus: true, _count: { select: { allergies: { where: { active: true } } } } } });
      if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
      if (patient._count.allergies > 0)
        throw Object.assign(new Error("This patient has active allergies. End them with a reason before recording “No known allergies”."), { status: 409 });
      const reviewedAt = new Date();
      await tx.patient.update({ where: { id }, data: { allergyStatus: "NO_KNOWN_ALLERGIES", allergyStatusReviewedAt: reviewedAt, allergyStatusReviewedById: user.id } });
      await appendAudit(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "PATIENT_NO_KNOWN_ALLERGIES_RECORDED", entityType: "Patient", entityId: id, beforeHash: patient.allergyStatus, afterHash: "NO_KNOWN_ALLERGIES" });
      return { status: "NO_KNOWN_ALLERGIES", statusReviewedAt: reviewedAt };
    });
    return privateJson(result);
  } catch (error) { return apiError(error); }
}
