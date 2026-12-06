import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { coverageChangeSchema, eligibilityUpdateSchema, invoiceSplit } from "@/lib/payer-coverage";
import { assertCoverageChangeable, recordVisitCoverage } from "@/lib/visit-coverage-store";

type Params = { params: Promise<{ id: string }> };
const notFound = () => Object.assign(new Error("Visit not found"), { status: 404 });
const closedStatuses = ["COMPLETED", "CANCELLED"];

const coverageSelect = {
  id: true, payerId: true, memberNumber: true, principalMemberNumber: true, relationshipToPrincipal: true,
  shaFund: true, schemeName: true, eligibilityStatus: true, eligibilityReference: true, eligibilityCheckedAt: true,
  preauthorisationReference: true, active: true, recordedAt: true, endedAt: true, endReason: true,
  payer: { select: { id: true, code: true, name: true, type: true } },
  recordedBy: { select: { displayName: true } },
} satisfies Prisma.VisitCoverageSelect;

export async function GET(_request: Request, context: Params) {
  try {
    const user = await requirePermission("billing.read");
    const { id } = await context.params;
    const visit = await db.visit.findFirst({
      where: { id, facilityId: user.facilityId },
      select: {
        id: true, visitNumber: true, status: true,
        coverages: { select: coverageSelect, orderBy: { recordedAt: "desc" } },
        invoice: { select: { id: true, items: true, payments: { where: { status: "CONFIRMED" } }, claims: { include: { lines: { select: { invoiceItemId: true } } } } } },
      },
    });
    if (!visit) throw notFound();
    const active = visit.coverages.find((coverage) => coverage.active) || null;
    const split = visit.invoice ? invoiceSplit(visit.invoice, Boolean(active)) : null;
    const body = { visitId: visit.id, mode: active ? active.payer.type : "CASH", coverage: active, history: visit.coverages.filter((coverage) => !coverage.active), split };
    await recordDisclosure(user, "VISIT_COVERAGE", [visit.id], body);
    return privateJson(body);
  } catch (error) {
    return apiError(error);
  }
}

/** Replace the payer (or switch to cash with `coverage: null`). Only before money moves. */
export async function PUT(request: Request, context: Params) {
  try {
    const user = await requirePermission("billing.write");
    const { id } = await context.params;
    const input = coverageChangeSchema.parse(await request.json());
    const result = await db.$transaction(async (tx) => {
      const visit = await tx.visit.findFirst({ where: { id, facilityId: user.facilityId }, select: { id: true, patientId: true, status: true, coverages: { where: { active: true }, select: { id: true } } } });
      if (!visit) throw notFound();
      if (closedStatuses.includes(visit.status)) throw Object.assign(new Error("This visit is closed; its payer cannot change"), { status: 409 });
      const invoice = await assertCoverageChangeable(tx, visit.id);
      const now = new Date();
      for (const previous of visit.coverages) {
        await tx.visitCoverage.update({ where: { id: previous.id }, data: { active: false, endedAt: now, endedById: user.id, endReason: input.reason } });
        await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "VISIT_COVERAGE_ENDED", entityType: "VisitCoverage", entityId: previous.id, reason: input.reason });
      }
      // Split decisions belong to the previous payer arrangement; clear them.
      if (invoice) {
        const invoiceRow = await tx.invoice.findUnique({ where: { visitId: visit.id }, select: { id: true } });
        if (invoiceRow) await tx.invoiceItem.updateMany({ where: { invoiceId: invoiceRow.id }, data: { patientShareAmount: null, patientShareReason: null, patientShareNote: null, shareDecidedById: null, shareDecidedAt: null } });
      }
      const coverage = input.coverage ? await recordVisitCoverage(tx, user, visit, input.coverage) : null;
      if (!coverage) await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "VISIT_SET_TO_CASH", entityType: "Visit", entityId: visit.id, reason: input.reason });
      return { mode: coverage ? coverage.payer.type : "CASH", coverage };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson(result);
  } catch (error) {
    return apiError(error);
  }
}

/** Record the payer's eligibility confirmation or pre-authorisation for the active cover. */
export async function PATCH(request: Request, context: Params) {
  try {
    const user = await requirePermission("billing.write");
    const { id } = await context.params;
    const input = eligibilityUpdateSchema.parse(await request.json());
    const result = await db.$transaction(async (tx) => {
      const coverage = await tx.visitCoverage.findFirst({ where: { visitId: id, facilityId: user.facilityId, active: true }, select: { id: true, payer: { select: { code: true } } } });
      if (!coverage) throw Object.assign(new Error("This visit has no active payer cover"), { status: 404 });
      const verified = input.eligibilityStatus === "VERIFIED_BY_STAFF";
      const updated = await tx.visitCoverage.update({
        where: { id: coverage.id },
        data: {
          eligibilityStatus: input.eligibilityStatus,
          eligibilityReference: input.eligibilityReference ?? null,
          eligibilityCheckedAt: verified ? new Date() : null,
          eligibilityCheckedById: verified ? user.id : null,
          ...(input.preauthorisationReference !== undefined ? { preauthorisationReference: input.preauthorisationReference } : {}),
        },
        select: coverageSelect,
      });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "VISIT_COVERAGE_ELIGIBILITY_RECORDED", entityType: "VisitCoverage", entityId: coverage.id, afterHash: `${coverage.payer.code}:${input.eligibilityStatus}` });
      return { coverage: updated };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson(result);
  } catch (error) {
    return apiError(error);
  }
}
