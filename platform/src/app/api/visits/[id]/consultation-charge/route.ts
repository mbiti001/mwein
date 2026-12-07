import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiError } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { workflowTransaction } from "@/lib/workflow-transaction";
import { effectiveCatalogPrice } from "@/lib/catalog-pricing";
import { facilityClinics } from "@/lib/clinic-registry-db";
import { consultationChargeSchema } from "@/lib/clinic-registry";

const fail = (message: string, status: number): never => { throw Object.assign(new Error(message), { status }); };
const CLOSED = ["COMPLETED", "CANCELLED", "DISCHARGED"];

/**
 * A clinician records that a Family Planning visit needed a consultation (owner rule). This adds
 * the clinic's one consultation fee with an audited reason. Asking again, from a retry or a
 * second clinician, returns the fee already on the visit: storage allows only one per visit.
 */
const chargedConsultation = (facilityId: string, id: string) => db.visit.findFirst({
  where: { id, facilityId },
  select: { invoice: { select: { items: { where: { serviceCode: { startsWith: "CONSULT-" } } } } } },
}).then(visit => visit?.invoice?.items[0] ?? null);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  let scope: { facilityId: string; id: string } | null = null;
  try {
    const user = await requirePermission("encounter.write");
    const input = consultationChargeSchema.parse(await request.json());
    const { id } = await context.params;
    scope = { facilityId: user.facilityId, id };
    const result = await workflowTransaction(async (tx) => {
      const visit = await tx.visit.findFirst({
        where: { id, facilityId: user.facilityId },
        select: { id: true, clinic: true, clinicCode: true, status: true, clinicallyClosedAt: true,
          invoice: { select: { id: true, status: true, items: { where: { serviceCode: { startsWith: "CONSULT-" } } } } } },
      });
      if (!visit) return fail("Visit not found", 404);
      const existing = visit.invoice?.items[0];
      if (existing) return { item: existing, alreadyCharged: true };
      if (CLOSED.includes(visit.status) || visit.clinicallyClosedAt) return fail("This visit is closed; a consultation fee cannot be added", 409);
      if (!visit.invoice || visit.invoice.status === "VOID") return fail("This visit has no open invoice", 409);
      const clinic = (await facilityClinics(tx, user.facilityId)).find(row => row.code === visit.clinicCode);
      if (!clinic || clinic.consultationRule !== "ON_CLINICIAN_REQUEST" || !clinic.tariffCode)
        return fail("This clinic charges its consultation at check-in", 409);
      const tariff = await tx.catalogItem.findUnique({
        where: { facilityId_code: { facilityId: user.facilityId, code: clinic.tariffCode } },
        include: { priceVersions: true },
      });
      if (!tariff?.active || tariff.currency !== "KES")
        return fail(`Configure an active KES consultation tariff (${clinic.tariffCode}) in Services & pricing`, 409);
      const price = effectiveCatalogPrice(tariff);
      const item = await tx.invoiceItem.create({
        data: {
          invoiceId: visit.invoice.id,
          serviceCode: clinic.tariffCode,
          catalogItemId: tariff.id,
          priceVersionId: price.priceVersionId,
          description: `${visit.clinic} consultation (clinician-requested)`,
          quantity: new Prisma.Decimal(1),
          unitPrice: new Prisma.Decimal(price.unitPrice.toString()),
        },
      });
      // A settled invoice has a balance again.
      if (visit.invoice.status === "PAID")
        await tx.invoice.update({ where: { id: visit.invoice.id }, data: { status: "PART_PAID" } });
      await appendAudit(tx, {
        facilityId: user.facilityId,
        userId: user.id,
        sessionId: user.sessionId,
        action: "CONSULTATION_CHARGE_ADDED",
        entityType: "Visit",
        entityId: visit.id,
        reason: input.reason,
        afterHash: `${clinic.tariffCode}:${price.unitPrice.toString()}`,
      });
      return { item, alreadyCharged: false };
    });
    return NextResponse.json(result, { status: result.alreadyCharged ? 200 : 201 });
  } catch (error) {
    // Two clinicians at once: the single-fee index refuses the second; report the fee that won.
    if (scope && (error as { code?: string })?.code === "P2002") {
      const item = await chargedConsultation(scope.facilityId, scope.id).catch(() => null);
      if (item) return NextResponse.json({ item, alreadyCharged: true });
    }
    return apiError(error);
  }
}
