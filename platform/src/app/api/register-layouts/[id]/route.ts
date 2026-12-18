import { appendAudit, auditValueFingerprint } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { columnsSchemaFor, updateLayoutSchema, type RegisterKind } from "@/lib/register-exports";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Replace a draft's title and columns. Verified and retired versions are frozen (409). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("reports.prepare");
    const { id } = await params;
    const input = updateLayoutSchema.parse(await request.json());
    const layout = await workflowTransaction(async tx => {
      const current = await tx.registerLayout.findFirst({ where: { id, facilityId: user.facilityId }, select: { kind: true, version: true, status: true, columns: true, title: true } });
      if (!current) throw Object.assign(new Error("Register layout not found"), { status: 404 });
      if (current.status !== "DRAFT") throw Object.assign(new Error("Only a draft can be edited. Make a new draft from this version."), { status: 409 });
      const columns = columnsSchemaFor(current.kind as RegisterKind).parse(input.columns);
      const saved = await tx.registerLayout.update({ where: { id }, data: { title: input.title, columns }, select: { id: true, version: true, status: true, updatedAt: true } });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "REGISTER_LAYOUT_DRAFT_UPDATED",
        entityType: "RegisterLayout", entityId: id,
        beforeHash: auditValueFingerprint({ title: current.title, columns: current.columns }), afterHash: auditValueFingerprint({ title: input.title, columns }),
      });
      return saved;
    });
    return privateJson({ layout });
  } catch (error) {
    return apiError(error);
  }
}
