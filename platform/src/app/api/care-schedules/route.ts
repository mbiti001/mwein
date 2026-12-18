import { z } from "zod";
import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { auditedOperationalJson } from "@/lib/audited-json";
import { createDraftSchema, SCHEDULE_KINDS, STANDARD_DRAFTS } from "@/lib/care-schedules";
import { itemRows, scheduleItemSelect } from "@/lib/care-schedules-db";
import { db } from "@/lib/db";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";

const people = { select: { displayName: true } } as const;

/** Every version of the facility's care schedules of one kind, newest first. */
export async function GET(request: Request) {
  try {
    const user = await requirePermission("admin.clinical_safety");
    const kind = z.enum(SCHEDULE_KINDS).catch("ANC").parse(new URL(request.url).searchParams.get("kind") ?? "ANC");
    const schedules = await db.careSchedule.findMany({
      where: { facilityId: user.facilityId, kind },
      orderBy: { version: "desc" },
      select: {
        id: true, kind: true, version: true, status: true, title: true, sourceNote: true, createdAt: true, updatedAt: true,
        activatedAt: true, approvalNote: true, retiredAt: true, createdBy: people, activatedBy: people,
        items: { orderBy: { sortOrder: "asc" }, select: scheduleItemSelect },
      },
    });
    return await auditedOperationalJson(user, "care-schedules", { kind, schedules });
  } catch (error) {
    return apiError(error);
  }
}

/** Start a draft from the standard layout. One draft per kind at a time. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("admin.clinical_safety");
    const { kind } = createDraftSchema.parse(await request.json());
    const standard = STANDARD_DRAFTS[kind];
    const schedule = await workflowTransaction(async tx => {
      const existing = await tx.careSchedule.findMany({ where: { facilityId: user.facilityId, kind }, select: { version: true, status: true } });
      if (existing.some(item => item.status === "DRAFT")) throw Object.assign(new Error("A draft of this schedule already exists. Edit that draft."), { status: 409 });
      const version = Math.max(0, ...existing.map(item => item.version)) + 1;
      const created = await tx.careSchedule.create({
        data: { facilityId: user.facilityId, kind, version, title: standard.title, sourceNote: standard.sourceNote, createdById: user.id },
        select: { id: true, version: true },
      });
      await tx.careScheduleItem.createMany({ data: itemRows(created.id, standard.items) });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "CARE_SCHEDULE_DRAFTED",
        entityType: "CareSchedule", entityId: created.id, afterHash: `${kind}:v${version}:standard`,
      });
      return created;
    });
    return privateJson({ schedule }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
