import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Make a new draft (next version) from any version, so a frozen schedule can be changed. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("admin.clinical_safety");
    const { id } = await params;
    const schedule = await workflowTransaction(async tx => {
      const source = await tx.careSchedule.findFirst({
        where: { id, facilityId: user.facilityId },
        select: { id: true, kind: true, version: true, title: true, sourceNote: true, items: { orderBy: { sortOrder: "asc" } } },
      });
      if (!source) throw Object.assign(new Error("Care schedule not found"), { status: 404 });
      const versions = await tx.careSchedule.findMany({ where: { facilityId: user.facilityId, kind: source.kind }, select: { version: true, status: true } });
      if (versions.some(item => item.status === "DRAFT")) throw Object.assign(new Error("A draft of this schedule already exists. Edit that draft."), { status: 409 });
      const version = Math.max(...versions.map(item => item.version)) + 1;
      const created = await tx.careSchedule.create({
        data: { facilityId: user.facilityId, kind: source.kind, version, title: source.title, sourceNote: source.sourceNote, createdById: user.id },
        select: { id: true, version: true },
      });
      await tx.careScheduleItem.createMany({
        data: source.items.map(({ id: _id, scheduleId: _scheduleId, ...item }) => ({ ...item, scheduleId: created.id })),
      });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "CARE_SCHEDULE_DRAFTED",
        entityType: "CareSchedule", entityId: created.id, beforeHash: `${source.kind}:v${source.version}`, afterHash: `${source.kind}:v${version}:copy`,
      });
      return created;
    });
    return privateJson({ schedule }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
