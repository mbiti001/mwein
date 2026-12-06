import { z } from "zod";
import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { closeEpisodeSchema } from "@/lib/anc-episodes";
import { apiError, privateJson } from "@/lib/http";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { workflowTransaction } from "@/lib/workflow-transaction";

const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }); };

/**
 * Close a pregnancy episode with its outcome. Final: a closed episode cannot be edited
 * (database trigger); a mistaken closure is corrected by the next ANC assessment opening
 * a new episode, with both decisions in the audit trail.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("encounter.write");
    const id = z.uuid().parse((await context.params).id);
    const input = closeEpisodeSchema.parse(await request.json());
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    if (input.outcomeDate && input.outcomeDate > today) fail("The outcome date cannot be in the future.", 422);
    const episode = await workflowTransaction(async (tx) => {
      const current = await tx.pregnancyEpisode.findFirst({
        where: { id, facilityId: user.facilityId },
        select: { id: true, status: true, lastMenstrualPeriod: true },
      });
      if (!current) return fail("Pregnancy not found", 404);
      if (current.status !== "ACTIVE") return fail("This pregnancy is already closed. Refresh the register.", 409);
      const lnmp = current.lastMenstrualPeriod?.toISOString().slice(0, 10);
      if (input.outcomeDate && lnmp && input.outcomeDate < lnmp)
        fail(`The outcome date cannot be before the last menstrual period (${lnmp}). Check the date.`, 422);
      const closed = await tx.pregnancyEpisode.update({
        where: { id: current.id, status: "ACTIVE" },
        data: {
          status: "CLOSED", closedAt: new Date(), closedById: user.id, outcome: input.outcome,
          outcomeDate: input.outcomeDate ? new Date(input.outcomeDate) : null, outcomeNote: input.note || null,
          ...(input.delivery ? { deliveryMode: input.delivery.mode, deliveryPlace: input.delivery.place, liveBirths: input.delivery.liveBirths, stillbirths: input.delivery.stillbirths } : {}),
        },
        select: { id: true, status: true, outcome: true, outcomeDate: true, closedAt: true },
      });
      await appendAudit(tx, {
        userId: user.id, action: "ANC_PREGNANCY_CLOSED", facilityId: user.facilityId, sessionId: user.sessionId,
        entityType: "PregnancyEpisode", entityId: closed.id, reason: input.outcome, afterHash: input.outcome,
      });
      return closed;
    });
    return privateJson({ episode });
  } catch (error) {
    return apiError(error);
  }
}
