import { z } from "zod";
import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { linkNewbornSchema, newbornMatchesDelivery } from "@/lib/pnc";
import { workflowTransaction } from "@/lib/workflow-transaction";

const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }); };
const day = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null;

/**
 * Link a baby's own patient record to the delivery that produced it (MWEIN_HMIS §6: separate
 * records joined by a maternal-child relationship). Also records the mother-of relationship
 * used elsewhere. Storage refuses more links than live births and a second delivery per baby.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("encounter.write");
    const id = z.uuid().parse((await context.params).id);
    const input = linkNewbornSchema.parse(await request.json());
    const result = await workflowTransaction(async (tx) => {
      const delivery = await tx.pregnancyEpisode.findFirst({
        where: { id, facilityId: user.facilityId },
        select: { id: true, patientId: true, outcome: true, outcomeDate: true, liveBirths: true, _count: { select: { newborns: true } } },
      });
      if (!delivery) return fail("Pregnancy not found", 404);
      if (delivery.outcome !== "DELIVERED") return fail("Only a delivered pregnancy can have newborns linked.", 409);
      if (delivery.patientId === input.newbornPatientId) return fail("The mother cannot be linked as her own baby.", 422);
      const newborn = await tx.patient.findFirst({
        where: { id: input.newbornPatientId, facilityId: user.facilityId, active: true },
        select: { id: true, patientNumber: true, fullName: true, dateOfBirth: true, estimatedAgeYears: true, birthRecord: { select: { episodeId: true } } },
      });
      if (!newborn) return fail("Baby's patient record not found", 404);
      if (newborn.birthRecord)
        return newborn.birthRecord.episodeId === delivery.id
          ? { newborn: { id: newborn.id, patientNumber: newborn.patientNumber, fullName: newborn.fullName }, alreadyLinked: true }
          : fail("This baby is already linked to another delivery.", 409);
      if (delivery._count.newborns >= (delivery.liveBirths ?? 0)) return fail("Every live birth of this delivery is already linked.", 409);
      const mismatch = newbornMatchesDelivery({ dateOfBirth: day(newborn.dateOfBirth), estimatedAgeYears: newborn.estimatedAgeYears }, day(delivery.outcomeDate)!);
      if (mismatch) return fail(mismatch, 422);
      const link = await tx.pregnancyNewborn.create({ data: { episodeId: delivery.id, newbornPatientId: newborn.id, linkedById: user.id }, select: { id: true } });
      await tx.patientRelationship.upsert({
        where: { patientId_relatedPatientId_relationship: { patientId: delivery.patientId, relatedPatientId: newborn.id, relationship: "MOTHER_OF" } },
        update: {},
        create: { patientId: delivery.patientId, relatedPatientId: newborn.id, relationship: "MOTHER_OF", createdById: user.id },
      });
      await appendAudit(tx, {
        userId: user.id, action: "NEWBORN_LINKED_TO_DELIVERY", facilityId: user.facilityId, sessionId: user.sessionId,
        entityType: "PregnancyNewborn", entityId: link.id, reason: "Baby's record linked to the delivery",
      });
      return { newborn: { id: newborn.id, patientNumber: newborn.patientNumber, fullName: newborn.fullName }, alreadyLinked: false };
    });
    return privateJson(result, { status: result.alreadyLinked ? 200 : 201 });
  } catch (error) {
    return apiError(error);
  }
}
