import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { invoiceSplit, lineTotal, shareDecisionProblem, shareDecisionSchema } from "@/lib/payer-coverage";

/**
 * Records, per invoice line, how much the covering payer pays and how much the patient
 * pays (co-payment, top-up, or a service outside cover). Lines on a live claim are fixed.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("billing.write");
    const { id } = await context.params;
    const input = shareDecisionSchema.parse(await request.json());
    const ids = input.decisions.map((decision) => decision.invoiceItemId);
    if (new Set(ids).size !== ids.length) throw Object.assign(new Error("Each invoice line may appear only once"), { status: 422 });
    const result = await db.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id, visit: { facilityId: user.facilityId }, status: { not: "VOID" } },
        include: {
          items: true,
          payments: { where: { status: "CONFIRMED" } },
          claims: { where: { status: { not: "CANCELLED" } }, include: { lines: { select: { invoiceItemId: true } } } },
          visit: { select: { status: true, coverages: { where: { active: true }, select: { id: true, payerId: true, shaFund: true, payer: { select: { code: true } } } } } },
        },
      });
      if (!invoice) throw Object.assign(new Error("Invoice not found"), { status: 404 });
      if (["COMPLETED", "CANCELLED"].includes(invoice.visit.status)) throw Object.assign(new Error("This visit is closed"), { status: 409 });
      const coverage = invoice.visit.coverages[0];
      if (!coverage) throw Object.assign(new Error("This is a cash visit: every service is patient-pay. Record payer cover first if the patient is insured."), { status: 409 });
      const rules = await tx.payerContributionRule.findMany({ where: { facilityId: user.facilityId, payerId: coverage.payerId, active: true }, select: { payerId: true, fund: true, reason: true, active: true } });
      const claimed = new Set(invoice.claims.flatMap((claim) => claim.lines.map((line) => line.invoiceItemId)));
      const now = new Date();
      for (const decision of input.decisions) {
        const item = invoice.items.find((candidate) => candidate.id === decision.invoiceItemId);
        if (!item) throw Object.assign(new Error("One or more lines do not belong to this invoice"), { status: 422 });
        if (claimed.has(item.id)) throw Object.assign(new Error(`${item.description} is on a claim; cancel the claim before changing its split`), { status: 409 });
        const problem = shareDecisionProblem({ lineTotal: lineTotal(item), patientShareAmount: decision.patientShareAmount, reason: decision.reason, note: decision.note, payerId: coverage.payerId, fund: coverage.shaFund, rules });
        if (problem) throw Object.assign(new Error(`${item.description}: ${problem}`), { status: 422 });
        const share = Math.round(decision.patientShareAmount * 100) / 100;
        await tx.invoiceItem.update({
          where: { id: item.id },
          data: { patientShareAmount: new Prisma.Decimal(share), patientShareReason: share > 0 ? decision.reason : null, patientShareNote: share > 0 ? decision.note : null, shareDecidedById: user.id, shareDecidedAt: now },
        });
        await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "PATIENT_SHARE_DECIDED", entityType: "InvoiceItem", entityId: item.id, afterHash: `${coverage.payer.code}:${share.toFixed(2)}:${share > 0 ? decision.reason : "PAYER_FULL"}` });
      }
      const items = await tx.invoiceItem.findMany({ where: { invoiceId: invoice.id } });
      return { split: invoiceSplit({ items, payments: invoice.payments, claims: invoice.claims }, true) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson(result);
  } catch (error) {
    return apiError(error);
  }
}
