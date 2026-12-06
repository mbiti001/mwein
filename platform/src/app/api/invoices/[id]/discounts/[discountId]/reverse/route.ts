import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { discountReversalSchema, discountTotal, eligibleCharges } from "@/lib/invoice-discounts";

const fail = (message: string, status: number) => Object.assign(new Error(message), { status });

/** Reverses a discount once. The row stays as history; the balance owed returns. */
export async function POST(request: Request, context: { params: Promise<{ id: string; discountId: string }> }) {
  try {
    const user = await requirePermission("billing.reverse");
    const { id, discountId } = await context.params;
    const { reason } = discountReversalSchema.parse(await request.json());
    const body = await db.$transaction(async tx => {
      const discount = await tx.invoiceDiscount.findFirst({ where: { id: discountId, invoiceId: id, facilityId: user.facilityId } });
      if (!discount) throw fail("Discount not found", 404);
      if (discount.reversedAt) throw fail("This discount was already reversed.", 409);
      const invoice = await tx.invoice.findFirstOrThrow({ where: { id }, include: { items: true, payments: { where: { status: "CONFIRMED" } }, discounts: { where: { reversedAt: null } } } });
      if (invoice.status === "VOID") throw fail("This invoice is void.", 409);
      const reversed = await tx.invoiceDiscount.update({ where: { id: discountId }, data: { reversedAt: new Date(), reversedById: user.id, reversalReason: reason } });
      const eligible = eligibleCharges(invoice.items);
      const paid = invoice.payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
      const credited = paid + discountTotal(invoice.discounts) - Number(discount.amount);
      const balance = Math.max(0, Math.round((eligible - credited) * 100) / 100);
      await tx.invoice.update({ where: { id }, data: { status: balance < 0.005 ? "PAID" : paid > 0 ? "PART_PAID" : "OPEN" } });
      await appendAudit(tx, {
        userId: user.id, action: "INVOICE_DISCOUNT_REVERSED", entityType: "Invoice", entityId: id,
        beforeHash: `${discount.id}:${Number(discount.amount).toFixed(2)}:active`, afterHash: `${discount.id}:reversed:balance:${balance.toFixed(2)}`, reason,
      });
      return { discount: reversed, balance };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson(JSON.parse(JSON.stringify(body)));
  } catch (error) { return apiError(error); }
}
