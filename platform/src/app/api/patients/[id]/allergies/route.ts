import { appendAudit } from "@/lib/audit";
import { requireAnyPermission } from "@/lib/auth";
import { allergySelect, loadAllergyRecord } from "@/lib/allergy-record";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";
import { ALLERGY_READ_PERMISSIONS, ALLERGY_RECORD_PERMISSIONS, allergyAuditHash, allergyInputSchema, isDuplicateActiveAllergy } from "@/lib/allergies";

/** Current allergies, the "no known allergies" assertion and the full history of ended records. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAnyPermission(ALLERGY_READ_PERMISSIONS);
    const { id } = await params;
    const record = await loadAllergyRecord(id, user.facilityId);
    await recordDisclosure(user, "PATIENT_ALLERGIES", [id, ...record.active.map(item => item.id), ...record.history.map(item => item.id)]);
    return privateJson(record);
  } catch (error) { return apiError(error); }
}

/** Records an allergy. A new allergy replaces an earlier "no known allergies" assertion. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAnyPermission(ALLERGY_RECORD_PERMISSIONS);
    const { id } = await params;
    const input = allergyInputSchema.parse(await request.json());
    const allergy = await workflowTransaction(async (tx) => {
      const patient = await tx.patient.findFirst({
        where: { id, facilityId: user.facilityId },
        select: { id: true, allergyStatus: true, allergies: { where: { active: true }, select: { substance: true } } },
      });
      if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
      if (isDuplicateActiveAllergy(patient.allergies, input.substance))
        throw Object.assign(new Error("This allergy is already recorded. To change its details, end it with a reason and record it again."), { status: 409 });
      if (patient.allergyStatus !== "ALLERGIES_RECORDED") {
        await tx.patient.update({ where: { id }, data: { allergyStatus: "ALLERGIES_RECORDED", allergyStatusReviewedAt: new Date(), allergyStatusReviewedById: user.id } });
        if (patient.allergyStatus === "NO_KNOWN_ALLERGIES")
          await appendAudit(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "PATIENT_NO_KNOWN_ALLERGIES_SUPERSEDED", entityType: "Patient", entityId: id, beforeHash: "NO_KNOWN_ALLERGIES", afterHash: "ALLERGIES_RECORDED" });
      }
      const created = await tx.allergy.create({
        data: { patientId: id, substance: input.substance, category: input.category, reaction: input.reaction || null, severity: input.severity, verification: input.verification, recordedById: user.id },
        select: allergySelect,
      });
      await appendAudit(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "PATIENT_ALLERGY_RECORDED", entityType: "Allergy", entityId: created.id, afterHash: allergyAuditHash(created) });
      return created;
    });
    return privateJson({ allergy }, { status: 201 });
  } catch (error) { return apiError(error); }
}
