import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { activateSchema } from "@/lib/care-schedules";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";

/**
 * Switch a draft on. The administrator records who checked it and against which guidance; the
 * version that was on is retired in the same transaction.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("admin.clinical_safety");
    const { id } = await params;
    const { approvalNote } = activateSchema.parse(await request.json());
    const schedule = await workflowTransaction(async tx => {
      const current = await tx.careSchedule.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true, kind: true, version: true, status: true, _count: { select: { items: true } } } });
      if (!current) throw Object.assign(new Error("Care schedule not found"), { status: 404 });
      if (current.status !== "DRAFT") throw Object.assign(new Error("Only a draft can be switched on"), { status: 409 });
      if (!current._count.items) throw Object.assign(new Error("Add at least one row before switching the schedule on"), { status: 422 });
      const now = new Date();
      const previous = await tx.careSchedule.findFirst({ where: { facilityId: user.facilityId, kind: current.kind, status: "ACTIVE" }, select: { id: true, version: true } });
      if (previous) await tx.careSchedule.update({ where: { id: previous.id }, data: { status: "RETIRED", retiredAt: now } });
      const saved = await tx.careSchedule.update({
        where: { id }, data: { status: "ACTIVE", activatedById: user.id, activatedAt: now, approvalNote },
        select: { id: true, version: true, status: true },
      });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "CARE_SCHEDULE_ACTIVATED",
        entityType: "CareSchedule", entityId: id, reason: approvalNote,
        beforeHash: previous ? `${current.kind}:v${previous.version}:${previous.id}` : `${current.kind}:none`, afterHash: `${current.kind}:v${current.version}`,
      });
      return saved;
    });
    return privateJson({ schedule });
  } catch (error) {
    return apiError(error);
  }
}
