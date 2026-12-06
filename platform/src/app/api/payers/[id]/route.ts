import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { payerUpdateSchema } from "@/lib/payer-coverage";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("payers.manage");
    const { id } = await context.params;
    const input = payerUpdateSchema.parse(await request.json());
    const payer = await db.$transaction(async (tx) => {
      const existing = await tx.payerRecord.findFirst({ where: { id, facilityId: user.facilityId } });
      if (!existing) throw Object.assign(new Error("Payer not found"), { status: 404 });
      if (existing.type === "SHA" && input.name !== undefined) throw Object.assign(new Error("The SHA payer name is fixed"), { status: 422 });
      const updated = await tx.payerRecord.update({ where: { id }, data: { name: input.name, active: input.active, notes: input.notes } });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "PAYER_UPDATED", entityType: "Payer", entityId: id, beforeHash: `${existing.name}:${existing.active}`, afterHash: `${updated.name}:${updated.active}`, reason: input.reason });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ payer });
  } catch (error) {
    return apiError(error);
  }
}
