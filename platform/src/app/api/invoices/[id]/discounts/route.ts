import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { dueBeforeService, prepaymentApplies } from "@/lib/prepayment";
import { discountProblem, discountSchema, discountTotal, eligibleCharges } from "@/lib/invoice-discounts";
import { isRetryableTransactionConflict } from "@/lib/transaction-conflict";

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

/** Gives a cash-visit discount within the 10% cumulative cap. The database trigger re-checks the cap. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("billing.write");
    const { id } = await context.params;
    const input = discountSchema.parse(await request.json());
    const give = () => db.$transaction(async tx => {
      const replay = await tx.invoiceDiscount.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (replay) {
        if (replay.invoiceId !== id || replay.facilityId !== user.facilityId || Number(replay.amount) !== input.amount || replay.reason !== input.reason)
          throw fail("This discount request was already used with different details. Review the invoice.", 409);
        return { body: { discount: replay }, replayed: true };
      }
      const invoice = await tx.invoice.findFirst({
        where: { id, visit: { facilityId: user.facilityId } },
        include: {
          items: true, payments: { where: { status: "CONFIRMED" } }, discounts: { where: { reversedAt: null } },
          visit: { include: { orders: { include: { prescription: { select: { quantity: true, dispensedQuantity: true } } } }, coverages: { where: { active: true }, select: { id: true } } } },
        },
      });
      if (!invoice) throw fail("Invoice not found", 404);
      const eligible = eligibleCharges(invoice.items);
      const alreadyDiscounted = discountTotal(invoice.discounts);
      const paid = invoice.payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
      const balance = Math.max(0, Math.round((eligible - paid - alreadyDiscounted) * 100) / 100);
      const problem = discountProblem({ covered: invoice.visit.coverages.length > 0, status: invoice.status, eligible, alreadyDiscounted, amount: input.amount, balance });
      if (problem) throw fail(problem, problem.includes("closed") || problem.includes("cash visits") ? 409 : 422);
      const discount = await tx.invoiceDiscount.create({ data: {
        facilityId: user.facilityId, invoiceId: id, amount: new Prisma.Decimal(input.amount), eligibleAmount: new Prisma.Decimal(eligible),
        reason: input.reason, idempotencyKey: input.idempotencyKey, createdById: user.id,
      } });
      const credited = Math.round((paid + alreadyDiscounted + input.amount) * 100) / 100;
      const newBalance = Math.max(0, Math.round((eligible - credited) * 100) / 100);
      await tx.invoice.update({ where: { id }, data: { status: newBalance < 0.005 ? "PAID" : paid > 0 ? "PART_PAID" : invoice.status } });
      // As with a payment, a discount that clears the pay-before-service amount releases the
      // mid-visit cashier task so the patient can return to laboratory or pharmacy.
      if (prepaymentApplies(invoice.visit, 0) && invoice.visit.status !== "AWAITING_PAYMENT"
        && dueBeforeService({ lines: invoice.items, paid: credited, pendingMedicines: invoice.visit.orders.filter(order => order.type === "MEDICATION") }) < 0.005)
        await tx.queueEntry.updateMany({ where: { visitId: invoice.visitId, servicePoint: "BILLING", status: { in: ["WAITING", "CALLED", "IN_PROGRESS"] } }, data: { status: "COMPLETED", completedAt: new Date() } });
      await appendAudit(tx, {
        userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "INVOICE_DISCOUNT_GIVEN", entityType: "Invoice", entityId: id,
        beforeHash: `charges:${eligible.toFixed(2)}:discounted:${alreadyDiscounted.toFixed(2)}`,
        afterHash: `${discount.id}:${input.amount.toFixed(2)}:balance:${newBalance.toFixed(2)}`, reason: input.reason,
      });
      return { body: { discount, eligible, discounted: alreadyDiscounted + input.amount, balance: newBalance }, replayed: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await give();
        return privateJson(JSON.parse(JSON.stringify(result.body)), { status: result.replayed ? 200 : 201, headers: { "Idempotency-Replayed": String(result.replayed) } });
      } catch (error) {
        if (attempt >= 2 || (!isRetryableTransactionConflict(error) && (error as { code?: string }).code !== "P2002")) throw error;
      }
    }
  } catch (error) {
    // The storage guard is the last word on the cap; report it as a validation problem.
    if (error instanceof Error && error.message.includes("may not exceed 10%"))
      return apiError(fail("Discounts are capped at 10% of the charges on this invoice.", 422));
    return apiError(error);
  }
}
