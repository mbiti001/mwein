import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { itemsSchemaFor, updateDraftSchema, type ScheduleKind } from "@/lib/care-schedules";
import { itemRows } from "@/lib/care-schedules-db";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Replace a draft's title, source note and rows. Active and retired versions are frozen. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("admin.clinical_safety");
    const { id } = await params;
    const body = updateDraftSchema.parse(await request.json());
    const schedule = await workflowTransaction(async tx => {
      const current = await tx.careSchedule.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true, kind: true, version: true, status: true } });
      if (!current) throw Object.assign(new Error("Care schedule not found"), { status: 404 });
      if (current.status !== "DRAFT") throw Object.assign(new Error("Only a draft can be edited. Make a new draft from this version."), { status: 409 });
      const items = itemsSchemaFor(current.kind as ScheduleKind).parse(body.items);
      await tx.careScheduleItem.deleteMany({ where: { scheduleId: id } });
      await tx.careScheduleItem.createMany({ data: itemRows(id, items) });
      const saved = await tx.careSchedule.update({ where: { id }, data: { title: body.title, sourceNote: body.sourceNote }, select: { id: true, version: true } });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "CARE_SCHEDULE_DRAFT_UPDATED",
        entityType: "CareSchedule", entityId: id, afterHash: `${current.kind}:v${current.version}:${items.length} rows`,
      });
      return saved;
    });
    return privateJson({ schedule });
  } catch (error) {
    return apiError(error);
  }
}
