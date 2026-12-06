import type { Prisma } from "@prisma/client";
import { appendAudit } from "./audit";
import { coverageProblem, type CoverageInput } from "./payer-coverage";

type Actor = { id: string; facilityId: string; sessionId?: string };

const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });

/**
 * Records payer cover for a visit inside the caller's transaction. The member number,
 * eligibility and pre-authorisation are recorded as staff entered them; nothing is
 * inferred. Audit events carry the payer code and status only, not member numbers.
 */
export async function recordVisitCoverage(
  tx: Prisma.TransactionClient,
  actor: Actor,
  visit: { id: string; patientId: string },
  input: CoverageInput,
) {
  const payer = await tx.payerRecord.findFirst({
    where: { id: input.payerId, facilityId: actor.facilityId },
    select: { id: true, code: true, type: true, active: true },
  });
  const shaNumber = payer?.type === "SHA"
    ? (await tx.patientIdentifier.findFirst({ where: { patientId: visit.patientId, type: "SHA" }, select: { value: true } }))?.value
    : null;
  const problem = coverageProblem(input, payer, shaNumber);
  if (problem) throw httpError(payer ? 422 : 404, problem);
  const verified = input.eligibilityStatus === "VERIFIED_BY_STAFF";
  const now = new Date();
  const coverage = await tx.visitCoverage.create({
    data: {
      facilityId: actor.facilityId,
      visitId: visit.id,
      payerId: payer!.id,
      memberNumber: input.memberNumber,
      principalMemberNumber: input.principalMemberNumber,
      relationshipToPrincipal: input.relationshipToPrincipal,
      shaFund: payer!.type === "SHA" ? input.shaFund : undefined,
      schemeName: input.schemeName,
      eligibilityStatus: input.eligibilityStatus,
      eligibilityReference: input.eligibilityReference,
      eligibilityCheckedAt: verified ? now : undefined,
      eligibilityCheckedById: verified ? actor.id : undefined,
      preauthorisationReference: input.preauthorisationReference,
      recordedById: actor.id,
    },
    include: { payer: { select: { id: true, code: true, name: true, type: true } } },
  });
  await appendAudit(tx, {
    userId: actor.id,
    sessionId: actor.sessionId,
    action: "VISIT_COVERAGE_RECORDED",
    entityType: "VisitCoverage",
    entityId: coverage.id,
    afterHash: `${payer!.code}:${input.shaFund || "-"}:${input.eligibilityStatus}`,
  });
  return coverage;
}

/** Refuses cover changes once money has moved or a claim exists for the visit. */
export async function assertCoverageChangeable(tx: Prisma.TransactionClient, visitId: string) {
  const invoice = await tx.invoice.findUnique({
    where: { visitId },
    select: {
      payments: { where: { status: "CONFIRMED" }, select: { id: true }, take: 1 },
      claims: { where: { status: { not: "CANCELLED" } }, select: { id: true }, take: 1 },
    },
  });
  if (invoice?.claims.length) throw httpError(409, "A claim exists for this visit. Cancel the claim before changing the payer.");
  if (invoice?.payments.length) throw httpError(409, "A patient payment is recorded for this visit. Reverse it before changing the payer.");
  return invoice;
}
