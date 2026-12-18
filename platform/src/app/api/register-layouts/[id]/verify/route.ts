import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { verifyLayoutSchema } from "@/lib/register-exports";
import { workflowTransaction } from "@/lib/workflow-transaction";

/**
 * Verify a draft against the printed register. The reviewer records who compared it and with
 * which register and version; the previously verified version is retired in the same transaction.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("reports.review");
    const { id } = await params;
    const { verificationNote } = verifyLayoutSchema.parse(await request.json());
    const layout = await workflowTransaction(async tx => {
      const current = await tx.registerLayout.findFirst({ where: { id, facilityId: user.facilityId }, select: { kind: true, version: true, status: true, createdById: true } });
      if (!current) throw Object.assign(new Error("Register layout not found"), { status: 404 });
      if (current.status !== "DRAFT") throw Object.assign(new Error("Only a draft can be verified"), { status: 409 });
      // A second person checks the layout against the printed register.
      if (current.createdById === user.id) throw Object.assign(new Error("Someone other than the person who drafted this layout must verify it"), { status: 403 });
      const now = new Date();
      const previous = await tx.registerLayout.findFirst({ where: { facilityId: user.facilityId, kind: current.kind, status: "ACTIVE" }, select: { id: true, version: true } });
      if (previous) await tx.registerLayout.update({ where: { id: previous.id }, data: { status: "RETIRED", retiredAt: now } });
      const saved = await tx.registerLayout.update({
        where: { id }, data: { status: "ACTIVE", verifiedById: user.id, verifiedAt: now, verificationNote },
        select: { id: true, version: true, status: true },
      });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "REGISTER_LAYOUT_VERIFIED",
        entityType: "RegisterLayout", entityId: id, reason: verificationNote,
        beforeHash: previous ? `${current.kind}:v${previous.version}:${previous.id}` : `${current.kind}:none`, afterHash: `${current.kind}:v${current.version}`,
      });
      return saved;
    });
    return privateJson({ layout });
  } catch (error) {
    return apiError(error);
  }
}
