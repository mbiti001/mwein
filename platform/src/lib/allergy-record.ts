import { db } from "@/lib/db";

export const allergySelect = {
  id: true, substance: true, category: true, reaction: true, severity: true, verification: true, active: true,
  recordedAt: true, endedAt: true, endReason: true, endNote: true,
  recordedBy: { select: { displayName: true } }, endedBy: { select: { displayName: true } },
} as const;

export async function loadAllergyRecord(patientId: string, facilityId: string) {
  const patient = await db.patient.findFirst({
    where: { id: patientId, facilityId },
    select: {
      id: true, allergyStatus: true, allergyStatusReviewedAt: true,
      allergyStatusReviewedBy: { select: { displayName: true } },
      allergies: { select: allergySelect, orderBy: [{ active: "desc" }, { recordedAt: { sort: "desc", nulls: "last" } }] },
    },
  });
  if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
  return {
    patientId: patient.id,
    status: patient.allergyStatus,
    statusReviewedAt: patient.allergyStatusReviewedAt,
    statusReviewedBy: patient.allergyStatusReviewedBy?.displayName ?? null,
    active: patient.allergies.filter(item => item.active),
    history: patient.allergies.filter(item => !item.active),
  };
}
