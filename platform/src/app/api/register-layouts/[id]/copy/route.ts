import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Start the next version as a draft copied from any version. One draft per register at a time. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("reports.prepare");
    const { id } = await params;
    const layout = await workflowTransaction(async tx => {
      const source = await tx.registerLayout.findFirst({ where: { id, facilityId: user.facilityId }, select: { kind: true, version: true, title: true, sourceNote: true, columns: true } });
      if (!source) throw Object.assign(new Error("Register layout not found"), { status: 404 });
      const existing = await tx.registerLayout.findMany({ where: { facilityId: user.facilityId, kind: source.kind }, select: { version: true, status: true } });
      if (existing.some(item => item.status === "DRAFT")) throw Object.assign(new Error("A draft of this layout already exists. Edit that draft."), { status: 409 });
      const version = Math.max(...existing.map(item => item.version)) + 1;
      const created = await tx.registerLayout.create({
        data: { facilityId: user.facilityId, kind: source.kind, version, title: source.title, sourceNote: source.sourceNote, columns: source.columns ?? [], createdById: user.id },
        select: { id: true, version: true },
      });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "REGISTER_LAYOUT_DRAFTED",
        entityType: "RegisterLayout", entityId: created.id, beforeHash: `${source.kind}:v${source.version}`, afterHash: `${source.kind}:v${version}:copy`,
      });
      return created;
    });
    return privateJson({ layout }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
