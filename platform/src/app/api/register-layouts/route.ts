import { z } from "zod";
import { appendAudit } from "@/lib/audit";
import { requireAnyPermission, requirePermission } from "@/lib/auth";
import { auditedOperationalJson } from "@/lib/audited-json";
import { db } from "@/lib/db";
import { apiError, privateJson } from "@/lib/http";
import { createLayoutSchema, REGISTER_KINDS, REGISTER_SOURCES, STANDARD_LAYOUTS } from "@/lib/register-exports";
import { layoutSelect } from "@/lib/register-exports-db";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Every version of the facility's layout for one register, newest first, with the fields a column may use. */
export async function GET(request: Request) {
  try {
    const user = await requireAnyPermission(["reports.prepare", "reports.review"]);
    const kind = z.enum(REGISTER_KINDS).catch("ANC_MOH405").parse(new URL(request.url).searchParams.get("kind") ?? "ANC_MOH405");
    const layouts = await db.registerLayout.findMany({ where: { facilityId: user.facilityId, kind }, orderBy: { version: "desc" }, select: layoutSelect });
    const sources = Object.entries(REGISTER_SOURCES[kind]).map(([key, value]) => ({ key, label: value.label, description: "description" in value ? value.description : null }));
    return await auditedOperationalJson(user, "register-layouts", { kind, layouts, sources });
  } catch (error) {
    return apiError(error);
  }
}

/** Start a draft from the standard layout. One draft per register at a time. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("reports.prepare");
    const { kind } = createLayoutSchema.parse(await request.json());
    const standard = STANDARD_LAYOUTS[kind];
    const layout = await workflowTransaction(async tx => {
      const existing = await tx.registerLayout.findMany({ where: { facilityId: user.facilityId, kind }, select: { version: true, status: true } });
      if (existing.some(item => item.status === "DRAFT")) throw Object.assign(new Error("A draft of this layout already exists. Edit that draft."), { status: 409 });
      const version = Math.max(0, ...existing.map(item => item.version)) + 1;
      const created = await tx.registerLayout.create({
        data: { facilityId: user.facilityId, kind, version, title: standard.title, sourceNote: standard.sourceNote, columns: standard.columns, createdById: user.id },
        select: { id: true, version: true },
      });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "REGISTER_LAYOUT_DRAFTED",
        entityType: "RegisterLayout", entityId: created.id, afterHash: `${kind}:v${version}:standard`,
      });
      return created;
    });
    return privateJson({ layout }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
