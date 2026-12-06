import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit, auditValueFingerprint } from "@/lib/audit";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { isRetryableTransactionConflict } from "@/lib/transaction-conflict";
import { orderPriceSnapshot } from "@/lib/order-charges";
import { normalizeMedicationConcept, sameVisitMedicationKey, treatmentStopDate } from "@/lib/medication";
import { ensureServiceTask } from "@/lib/visit-handoff";
import { nairobiToday, REFILL_CLINIC, refillDecision } from "@/lib/refills";
import { prepaymentApplies } from "@/lib/prepayment";

const closed = ["DISCHARGED", "COMPLETED", "CANCELLED"];
const inputSchema = z.object({ prescriptionId: z.uuid(), idempotencyKey: z.uuid() });

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

const originalInclude = {
  order: { select: { id: true, status: true, displayName: true, orderedById: true, clinicalIndication: true, requestedAt: true, orderedBy: { select: { displayName: true } }, visit: { select: { id: true, visitNumber: true, patientId: true } } } },
  refills: { select: { id: true, refillNumber: true, dispenseStatus: true, dispensedAt: true, order: { select: { status: true, visitId: true } } } },
} satisfies Prisma.PrescriptionInclude;

async function refillVisit(tx: Prisma.TransactionClient | typeof db, id: string, facilityId: string) {
  const visit = await tx.visit.findFirst({
    where: { id, facilityId },
    select: { id: true, patientId: true, clinic: true, status: true, priority: true, visitType: true, clinicallyClosedAt: true, coverages: { where: { active: true }, select: { id: true } }, patient: { select: { allergies: { where: { active: true }, select: { substance: true } } } } },
  });
  if (!visit) fail("Visit not found", 404);
  if (visit.clinicallyClosedAt || closed.includes(visit.status)) fail("This visit is closed. Check the patient in again for a refill.");
  if (visit.clinic !== REFILL_CLINIC) fail("Check the patient in for a medicine refill first.");
  return visit;
}

/** Medicines this patient may have refilled, with the reason when they may not. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const visit = await refillVisit(db, id, user.facilityId);
    const originals = await db.prescription.findMany({
      where: { refillOfId: null, refillsAllowed: { gt: 0 }, order: { type: "MEDICATION", visit: { patientId: visit.patientId, facilityId: user.facilityId } } },
      include: originalInclude,
      orderBy: { startDate: "desc" },
      take: 50,
    });
    const today = nairobiToday();
    const allergies = visit.patient.allergies.map(item => item.substance);
    await recordDisclosure(user, "DISPENSING_DETAILS", originals.map(item => item.order.id));
    return privateJson({
      today,
      refills: originals.map(original => {
        const decision = refillDecision(original, original.refills, today, allergies);
        const supplies = original.refills.filter(refill => refill.dispensedAt).map(refill => refill.dispensedAt!.getTime());
        const lastSupply = Math.max(original.dispensedAt?.getTime() ?? 0, ...supplies);
        return {
          prescriptionId: original.id,
          medicine: original.order.displayName,
          instructions: original.instructions,
          quantity: Number(original.quantity),
          prescribedOn: original.order.requestedAt,
          prescribedBy: original.order.orderedBy.displayName,
          visitNumber: original.order.visit.visitNumber,
          refillsAllowed: original.refillsAllowed,
          earliestRefillDate: original.earliestRefillDate,
          refillIntervalDays: original.refillIntervalDays,
          substitutionAllowed: original.substitutionAllowed,
          lastSuppliedAt: lastSupply ? new Date(lastSupply).toISOString() : null,
          onThisVisit: original.refills.some(refill => refill.order.visitId === visit.id && refill.order.status !== "CANCELLED"),
          ...decision,
        };
      }),
    });
  } catch (error) { return apiError(error); }
}

/** Issue the next authorised refill as a new pharmacy order on this visit; dispensing then follows the normal supply steps. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const input = inputSchema.parse(await request.json());
    const fingerprint = auditValueFingerprint({ visitId: id, ...input });
    const transact = () => db.$transaction(async tx => {
      const replay = await tx.prescription.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: { order: { select: { id: true, visitId: true, visit: { select: { facilityId: true } } } } } });
      if (replay) {
        if (replay.refillOfId !== input.prescriptionId || replay.order.visitId !== id || replay.order.visit.facilityId !== user.facilityId)
          fail("This request key was already used for something else. Reload and try again.");
        return { orderId: replay.order.id, refillNumber: replay.refillNumber, replayed: true };
      }
      const visit = await refillVisit(tx, id, user.facilityId);
      const original = await tx.prescription.findFirst({
        where: { id: input.prescriptionId, order: { type: "MEDICATION", visit: { patientId: visit.patientId, facilityId: user.facilityId } } },
        include: { ...originalInclude, catalogItem: { include: { priceVersions: true } } },
      });
      if (!original) fail("Prescription not found for this patient", 404);
      const decision = refillDecision(original, original.refills, nairobiToday(), visit.patient.allergies.map(item => item.substance));
      if (!decision.eligible) fail(decision.reason!);
      const item = original.catalogItem;
      if (!item || !item.active) fail("This medicine is no longer active in the formulary. A prescriber must choose another.");
      const concept = original.medicationConceptId || normalizeMedicationConcept(original.genericName || "");
      const startDate = new Date(`${nairobiToday()}T00:00:00.000Z`);
      const order = await tx.clinicalOrder.create({
        data: {
          visitId: visit.id,
          // The authorising prescriber stays on the order; the pharmacist is the audited actor.
          orderedById: original.order.orderedById,
          type: "MEDICATION",
          status: "REQUESTED",
          priority: "ROUTINE",
          displayName: original.order.displayName,
          clinicalIndication: original.order.clinicalIndication,
          ...orderPriceSnapshot(item),
          prescription: {
            create: {
              medicineCode: original.medicineCode, catalogItemId: item.id, medicationConceptId: original.medicationConceptId,
              genericName: original.genericName, strength: original.strength, dosageForm: original.dosageForm,
              dose: original.dose, doseQuantity: original.doseQuantity, route: original.route, frequency: original.frequency,
              frequencyPerDay: original.frequencyPerDay, duration: original.duration, durationDays: original.durationDays,
              startDate, stopDate: treatmentStopDate(startDate, original.duration ?? undefined),
              quantity: original.quantity, quantityConfirmed: true, instructions: original.instructions,
              isPrn: original.isPrn, prnIndication: original.prnIndication, doseTiming: "SCHEDULED",
              substitutionAllowed: original.substitutionAllowed, substitutionReason: original.substitutionReason,
              additionalInstructionCodes: original.additionalInstructionCodes,
              diagnosisId: original.diagnosisId,
              refillOfId: original.id, refillNumber: decision.nextNumber, refillsAllowed: 0,
              idempotencyKey: input.idempotencyKey,
              visitMedicationKey: concept ? sameVisitMedicationKey(visit.id, concept) : undefined,
            },
          },
        },
      });
      if (visit.status !== "AWAITING_PHARMACY") {
        await ensureServiceTask(tx, visit, "PHARMACY");
        await tx.visit.update({ where: { id: visit.id }, data: { status: "AWAITING_PHARMACY" } });
      }
      // Cash patients pay for the refill before it is supplied: send them to the cashier now.
      if (prepaymentApplies(visit, visit.coverages.length)) await ensureServiceTask(tx, visit, "BILLING");
      await appendAudit(tx, {
        facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId,
        action: "PRESCRIPTION_REFILL_ISSUED", entityType: "ClinicalOrder", entityId: order.id,
        reason: `Refill ${decision.nextNumber}; ${decision.remaining - 1} left after this supply`,
        afterHash: fingerprint,
      });
      return { orderId: order.id, refillNumber: decision.nextNumber, remainingAfter: decision.remaining - 1, replayed: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    for (let attempt = 0; ; attempt++) {
      try { return privateJson(await transact()); }
      catch (error) {
        if ((error as { code?: string }).code === "P2002" && attempt >= 2)
          fail("This medicine is already on this visit, or the refill was just issued by someone else. Reload the pharmacy list.");
        if (attempt >= 2 || (!isRetryableTransactionConflict(error) && (error as { code?: string }).code !== "P2002")) throw error;
      }
    }
  } catch (error) { return apiError(error); }
}
