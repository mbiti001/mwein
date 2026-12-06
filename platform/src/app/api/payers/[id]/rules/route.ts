import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { contributionRuleCreateSchema } from "@/lib/payer-coverage";

/**
 * Approve a patient-contribution rule for a payer, e.g. a scheme co-payment or a top-up
 * above an SHA benefit limit. The evidence reference must point to the contract clause,
 * circular or scheme document that allows it; without a rule, co-pay is refused.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("payers.manage");
    const { id } = await context.params;
    const input = contributionRuleCreateSchema.parse(await request.json());
    const rule = await db.$transaction(async (tx) => {
      const payer = await tx.payerRecord.findFirst({ where: { id, facilityId: user.facilityId } });
      if (!payer) throw Object.assign(new Error("Payer not found"), { status: 404 });
      if (input.fund && payer.type !== "SHA") throw Object.assign(new Error("An SHA fund applies only to SHA rules"), { status: 422 });
      const created = await tx.payerContributionRule.create({ data: { facilityId: user.facilityId, payerId: payer.id, fund: input.fund, reason: input.reason, evidenceReference: input.evidenceReference, notes: input.notes, approvedById: user.id } });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "PAYER_CONTRIBUTION_RULE_APPROVED", entityType: "PayerContributionRule", entityId: created.id, afterHash: `${payer.code}:${input.fund || "*"}:${input.reason}`, reason: input.evidenceReference });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ rule }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
