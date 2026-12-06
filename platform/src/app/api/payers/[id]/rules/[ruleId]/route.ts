import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { contributionRuleRetireSchema } from "@/lib/payer-coverage";

/** Retire a contribution rule. Past decisions stay as recorded; new ones are refused. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string; ruleId: string }> }) {
  try {
    const user = await requirePermission("payers.manage");
    const { id, ruleId } = await context.params;
    const input = contributionRuleRetireSchema.parse(await request.json());
    const rule = await db.$transaction(async (tx) => {
      const existing = await tx.payerContributionRule.findFirst({ where: { id: ruleId, payerId: id, facilityId: user.facilityId } });
      if (!existing) throw Object.assign(new Error("Rule not found"), { status: 404 });
      if (!existing.active) throw Object.assign(new Error("This rule is already retired"), { status: 409 });
      const updated = await tx.payerContributionRule.update({ where: { id: ruleId }, data: { active: false, retiredAt: new Date(), retiredById: user.id, retiredReason: input.reason } });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "PAYER_CONTRIBUTION_RULE_RETIRED", entityType: "PayerContributionRule", entityId: ruleId, reason: input.reason });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ rule });
  } catch (error) {
    return apiError(error);
  }
}
