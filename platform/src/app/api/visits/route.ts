import { NextResponse } from "next/server";
import { isRetryableTransactionConflict } from "@/lib/transaction-conflict";
import { ACTIVE_DISCOUNTS, discountTotal } from "@/lib/invoice-discounts";
import { REFILL_CLINIC } from "@/lib/refills";
import { checkInClinic } from "@/lib/clinic-registry";
import { facilityClinics } from "@/lib/clinic-registry-db";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { recordClinicalAccess } from "@/lib/clinical-access";
import { operationalReference } from "@/lib/domain";
import { appointmentClinics } from "@/lib/appointments";
import { assessAncAdmission } from "@/lib/clinic-admission";
import { visitAccessProfile, visitOrderTypes } from "@/lib/visit-access";
import { orderCharge } from "@/lib/order-charges";
import { dueBeforeService, pendingMedicineEstimate, prepaymentApplies } from "@/lib/prepayment";
import { effectiveCatalogPrice } from "@/lib/catalog-pricing";
import { verifiedResultWhere } from "@/lib/verified-results";
import { coverageInputSchema } from "@/lib/payer-coverage";
import { recordVisitCoverage } from "@/lib/visit-coverage-store";

const visitInput = z.object({
  idempotencyKey: z.uuid().optional(),
  patientId: z.uuid(),
  appointmentId: z.uuid().optional(),
  clinic: z.union([z.enum(appointmentClinics), z.literal("DM")]),
  priority: z.enum(["ROUTINE", "PRIORITY", "URGENT", "EMERGENCY"]),
  visitType: z.enum(["WALK_IN", "APPOINTMENT", "EMERGENCY"]).default("WALK_IN"),
  ancEvidence: z.object({
    result: z.enum(["POSITIVE", "NEGATIVE", "PENDING", "NOT_TESTED"]),
    method: z.enum(["FACILITY_LAB", "EXTERNAL_LAB"]),
    testedAt: z.iso.date(),
    evidenceReference: z.string().trim().min(3).max(160),
    consentConfirmed: z.boolean(),
  }).optional(),
  // Omit for cash / self-pay. SHA, private insurer or employer cover otherwise.
  coverage: coverageInputSchema.optional(),
});

export async function GET() {
  try {
    const user = await requirePermission("visit.read");
    const access = visitAccessProfile(user.permissions);
    const orderTypes = visitOrderTypes(access);
    const visits = await db.visit.findMany({
      where: {
        facilityId: user.facilityId,
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
      select: {
        id: true,
        visitNumber: true,
        clinic: true,
        visitType: true,
        priority: true,
        status: true,
        ...(access.clinical || access.triage ? { reason: true } : {}),
        arrivedAt: true,
        completedAt: true,
        clinicallyClosedAt: true,
        ...(access.clinical || access.billing ? { dispositionRecord: true } : {}),
        facility: { select: { name: true, code: true } },
        patient: {
          select: {
            id: true,
            patientNumber: true,
            fullName: true,
            dateOfBirth: true,
            estimatedAgeYears: true,
            sexAtBirth: true,
            identityStatus: true,
            ...(access.clinical ? {
              contacts: { orderBy: [{ primary: "desc" as const }, { type: "asc" as const }] },
              identifiers: true,
            } : {}),
            ...(access.clinical || access.pharmacy || access.triage ? {
              allergies: { where: { active: true } },
            } : {}),
          },
        },
        ...(access.clinical || access.pharmacy || access.triage ? { triage: { include: { observations: true } } } : {}),
        ...(access.clinical || access.triage ? { ancAdmissionEvidence: {
          select: {
            result: true,
            method: true,
            testedAt: true,
            evidenceReference: true,
            consentConfirmed: true,
            safeguardingReviewRequired: true,
            recordedAt: true,
          },
        } } : {}),
        ...(access.clinical || access.pharmacy ? { encounters: {
          where: { status: { in: ["DRAFT", "SIGNED", "CORRECTED"] } },
          include: { diagnoses: true },
          orderBy: { createdAt: "desc" },
          take: 1,
        } } : {}),
        ...(orderTypes.length ? { orders: {
          where: access.clinical ? undefined : { type: { in: [...orderTypes] } },
          include: {
            orderedBy: { select: { displayName: true } },
            invoiceItems: { select: { quantity: true, unitPrice: true } },
            ...(access.clinical || access.laboratory ? { laboratory: {
              include: {
                result: {
                  where: access.laboratory ? undefined : verifiedResultWhere,
                  include: {
                    items: true,
                    recordedBy: { select: { displayName: true } },
                    verifiedBy: { select: { displayName: true } },
                  },
                },
              },
            } } : {}),
            ...(access.clinical || access.imaging ? { imaging: { include: { result: { where: access.imaging ? undefined : verifiedResultWhere, include: { performedBy: { select: { displayName: true } }, verifiedBy: { select: { displayName: true } } } } } } } : {}),
            ...(access.clinical || access.pharmacy ? { prescription: { include: {
              dispensedBy: { select: { displayName: true } },
              stockMovements: { where: { type: "DISPENSE" }, include: { batch: { select: { batchNumber: true, expiryDate: true } } }, orderBy: { occurredAt: "asc" } },
              dispensations: {
                include: {
                  catalogItem: { select: { code: true, name: true } },
                  items: { include: { batch: { select: { batchNumber: true, expiryDate: true } } } },
                },
                orderBy: { dispensedAt: "asc" },
              },
            } } } : {}),
          },
          orderBy: { requestedAt: "asc" },
        } } : {}),
        queues: {
          where: { status: { in: ["WAITING", "CALLED", "IN_PROGRESS"] } },
          select: { servicePoint: true, status: true, enteredAt: true },
          orderBy: { enteredAt: "desc" },
        },
        ...(access.billing ? {
          invoice: { include: { items: true, payments: { include: { receipt: true }, orderBy: { receivedAt: "asc" } }, discounts: { include: { createdBy: { select: { displayName: true } }, reversedBy: { select: { displayName: true } } }, orderBy: { createdAt: "asc" } }, claims: { include: { lines: true }, orderBy: { createdAt: "desc" } } } },
        } : access.clinical ? {
          invoice: { select: {
            id: true,
            invoiceNumber: true,
            status: true,
            currency: true,
            // Clinicians see only the consultation fee line, to know whether one was charged.
            items: { where: { serviceCode: { startsWith: "CONSULT-" } }, select: { id: true, serviceCode: true, quantity: true, unitPrice: true } },
            payments: { where: { id: { in: [] } } },
            claims: { include: { lines: true }, orderBy: { createdAt: "desc" as const } },
          } },
        } : {}),
      },
      orderBy: [{ priority: "desc" }, { arrivedAt: "asc" }],
    });
    const rank = { EMERGENCY: 0, URGENT: 1, PRIORITY: 2, ROUTINE: 3 };
    visits.sort(
      (a, b) =>
        rank[a.priority] - rank[b.priority] ||
        a.arrivedAt.getTime() - b.arrivedAt.getTime(),
    );
    await recordClinicalAccess(user, "VISIT_WORKLIST", visits.map(({ id }) => ({ type: "Visit", id })));
    // Cashiers see what a cash patient must pay before laboratory or pharmacy service,
    // including the quoted value of prescribed medicine not yet supplied.
    const prepayments = new Map<string, { dueBeforeService: number; medicineAdvance: number }>();
    if (access.billing && visits.length) {
      const scope = await db.visit.findMany({
        where: { id: { in: visits.map(visit => visit.id) }, facilityId: user.facilityId },
        select: {
          id: true, priority: true, visitType: true, clinic: true,
          coverages: { where: { active: true }, select: { id: true } },
          invoice: { select: { items: { select: { serviceCode: true, quantity: true, unitPrice: true } }, payments: { where: { status: "CONFIRMED" }, select: { amount: true } }, discounts: ACTIVE_DISCOUNTS } },
          orders: { where: { type: "MEDICATION" }, select: { status: true, quotedUnitPrice: true, prescription: { select: { quantity: true, dispensedQuantity: true } } } },
        },
      });
      for (const visit of scope) {
        if (!visit.invoice || !prepaymentApplies(visit, visit.coverages.length)) continue;
        const paid = visit.invoice.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) + discountTotal(visit.invoice.discounts);
        prepayments.set(visit.id, { dueBeforeService: dueBeforeService({ lines: visit.invoice.items, paid, pendingMedicines: visit.orders }), medicineAdvance: pendingMedicineEstimate(visit.orders) });
      }
    }
    return NextResponse.json({ visits: visits.map(visit => ({ ...visit, ...(prepayments.has(visit.id) ? { prepayment: prepayments.get(visit.id) } : {}), ...("orders" in visit ? { orders: visit.orders?.map(order => ({ ...order, charge: orderCharge(order), invoiceItems: undefined })) } : {}) })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requirePermission("visit.create");
    const input = visitInput.parse(await request.json());
    const { idempotencyKey, ...details } = input;
    // Bind replay to the facility, staff member and validated clinical-routing input.
    const fingerprint = createHash("sha256").update(JSON.stringify([user.facilityId, user.id, details])).digest("hex");
    const checkIn = () => db.$transaction(
      async (tx) => {
        if (idempotencyKey) {
          const replay = await tx.visit.findUnique({
            where: { facilityId_checkInKey: { facilityId: user.facilityId, checkInKey: idempotencyKey } },
            select: { id: true, visitNumber: true, clinic: true, status: true, clinicallyClosedAt: true, checkInFingerprint: true },
          });
          if (replay) {
            if (replay.checkInFingerprint !== fingerprint)
              throw Object.assign(new Error("This check-in request was already used with different details or by another staff member. Review the existing visit."), { status: 409 });
            await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "VISIT_CHECK_IN_REPLAYED", entityType: "Visit", entityId: replay.id });
            const { checkInFingerprint: _fingerprint, ...visit } = replay;
            return { visit, replayed: true, conflict: false };
          }
        }
        const patient = await tx.patient.findFirst({ where: { id: input.patientId, facilityId: user.facilityId, active: true } });
        if (!patient) throw Object.assign(new Error("Patient not found"), { status: 404 });
        const duplicate = await tx.visit.findFirst({
          where: { facilityId: user.facilityId, patientId: patient.id, clinicallyClosedAt: null, status: { notIn: ["COMPLETED", "CANCELLED", "DISCHARGED"] } },
          select: { id: true, visitNumber: true, clinic: true, status: true },
        });
        if (duplicate) {
          await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "ACTIVE_VISIT_IDENTIFIED", entityType: "Visit", entityId: duplicate.id });
          return { visit: duplicate, replayed: false, conflict: true };
        }
        const appointment = input.appointmentId
          ? await tx.appointment.findFirst({
              where: {
                id: input.appointmentId,
                facilityId: user.facilityId,
                patientId: patient.id,
                status: "SCHEDULED",
              },
            })
          : null;
        if (input.appointmentId && !appointment)
          throw Object.assign(new Error("Scheduled appointment is no longer available"), { status: 409 });
        const clinic = appointment?.clinic || input.clinic;
        // The registry gives the clinic its code and tariff; a switched-off clinic takes no
        // new check-ins, except emergencies, which are never turned away.
        const registered = checkInClinic(await facilityClinics(tx, user.facilityId), clinic);
        const consultationCode = registered.tariffCode;
        const consultationTariff = await tx.catalogItem.findUnique({
          where: { facilityId_code: { facilityId: user.facilityId, code: consultationCode } },
          include: { priceVersions: true },
        });
        const emergency = clinic === "Emergency" || input.visitType === "EMERGENCY" || ["URGENT", "EMERGENCY"].includes(input.priority);
        if (!registered.open && !emergency)
          throw Object.assign(new Error(`${clinic} is not open for check-in. Choose another clinic or ask the facility administrator.`), { status: 409 });
        if ((!consultationTariff?.active || consultationTariff.currency !== "KES") && !emergency)
          throw Object.assign(new Error(`Configure an active KES consultation tariff for ${clinic} in Services & pricing before check-in`), { status: 409 });
        const consultationPrice = consultationTariff?.active && consultationTariff.currency === "KES" ? effectiveCatalogPrice(consultationTariff) : null;
        if (clinic !== "ANC" && input.ancEvidence)
          throw Object.assign(new Error("Pregnancy-test evidence may only be recorded for ANC check-in"), { status: 422 });
        if (clinic === "ANC" && input.visitType === "EMERGENCY")
          throw Object.assign(new Error("Emergency presentations must be checked into Emergency and must not be delayed for pregnancy confirmation"), { status: 422 });
        const ancDecision = clinic === "ANC"
          ? assessAncAdmission(patient, input.ancEvidence, new Date(), user.facility.timezone)
          : null;
        if (ancDecision && !ancDecision.admitted)
          throw Object.assign(new Error(ancDecision.reason), { status: 422 });
        const facility = await tx.facility.findUniqueOrThrow({
          where: { id: user.facilityId },
        });
        const year = new Date().getFullYear();
        const visitSequence = await tx.referenceSequence.upsert({
          where: {
            facilityId_kind_year: {
              facilityId: user.facilityId,
              kind: "VISIT",
              year,
            },
          },
          update: { nextValue: { increment: 1 } },
          create: {
            facilityId: user.facilityId,
            kind: "VISIT",
            year,
            nextValue: 2,
          },
        });
        const invoiceSequence = await tx.referenceSequence.upsert({
          where: {
            facilityId_kind_year: {
              facilityId: user.facilityId,
              kind: "INVOICE",
              year,
            },
          },
          update: { nextValue: { increment: 1 } },
          create: {
            facilityId: user.facilityId,
            kind: "INVOICE",
            year,
            nextValue: 2,
          },
        });
        const directWalkIn = clinic === "Walk-in";
        // Refill-only visits go straight to pharmacy; pharmacy sends them to a clinician if a refill is refused.
        const refillOnly = clinic === REFILL_CLINIC;
        const visit = await tx.visit.create({
          data: {
            facilityId: user.facilityId,
            patientId: patient.id,
            appointmentId: appointment?.id,
            checkInKey: idempotencyKey,
            checkInFingerprint: idempotencyKey ? fingerprint : undefined,
            visitNumber: operationalReference(
              facility.code,
              "V",
              year,
              visitSequence.nextValue - 1n,
            ),
            clinic,
            clinicCode: registered.code,
            visitType: appointment ? "APPOINTMENT" : input.visitType,
            priority: input.priority,
            status: refillOnly ? "AWAITING_PHARMACY" : directWalkIn ? "AWAITING_CLINICIAN" : "AWAITING_TRIAGE",
            reason: "Clinical complaint deferred to private consultation",
            queues: {
              create: {
                servicePoint: refillOnly ? "PHARMACY" : directWalkIn ? "CONSULTATION" : "TRIAGE",
                priority: input.priority,
                status: "WAITING",
              },
            },
            ...(ancDecision?.admitted ? {
              ancAdmissionEvidence: {
                create: {
                  facilityId: user.facilityId,
                  result: "POSITIVE",
                  method: input.ancEvidence!.method,
                  testedAt: new Date(`${input.ancEvidence!.testedAt}T00:00:00.000Z`),
                  evidenceReference: input.ancEvidence!.evidenceReference,
                  consentConfirmed: true,
                  safeguardingReviewRequired: ancDecision.safeguardingReviewRequired,
                  recordedById: user.id,
                },
              },
            } : {}),
            invoice: {
              create: {
                patientId: patient.id,
                invoiceNumber: operationalReference(
                  facility.code,
                  "INV",
                  year,
                  invoiceSequence.nextValue - 1n,
                ),
                // A clinic that charges only on a clinician's request (Family Planning) opens
                // the visit with no consultation fee.
                items: !registered.consultationAtCheckIn ? undefined : {
                  create: {
                    serviceCode: consultationCode,
                    catalogItemId: consultationPrice ? consultationTariff!.id : undefined,
                    priceVersionId: consultationPrice?.priceVersionId,
                    description: `${clinic} consultation`,
                    quantity: new Prisma.Decimal(1),
                    unitPrice: new Prisma.Decimal(
                      consultationPrice?.unitPrice.toString() ?? "0.00",
                    ),
                  },
                },
              },
            },
          },
          include: {
            patient: true,
            queues: true,
            invoice: { include: { items: true } },
            ancAdmissionEvidence: true,
          },
        });
        await appendAudit(tx, {
          userId: user.id,
          sessionId: user.sessionId,
          action: "VISIT_CREATED",
          entityType: "Visit",
          entityId: visit.id,
          afterHash: `${visit.visitNumber}:${visit.status}`,
        });
        const coverage = input.coverage
          ? await recordVisitCoverage(tx, user, { id: visit.id, patientId: patient.id }, input.coverage)
          : null;
        if (ancDecision?.admitted)
          await appendAudit(tx, {
            userId: user.id,
            action: "ANC_ADMISSION_CONFIRMED",
            entityType: "AncAdmissionEvidence",
            entityId: visit.ancAdmissionEvidence!.id,
            afterHash: `${input.ancEvidence!.method}:${input.ancEvidence!.testedAt}:${ancDecision.safeguardingReviewRequired ? "SAFEGUARDING_REVIEW" : "ROUTINE"}`,
          });
        if (appointment) {
          await tx.appointment.update({ where: { id: appointment.id }, data: { status: "COMPLETED" } });
          await appendAudit(tx, {
            userId: user.id,
            action: "APPOINTMENT_CHECKED_IN",
            entityType: "Appointment",
            entityId: appointment.id,
            beforeHash: "SCHEDULED",
            afterHash: visit.visitNumber,
          });
        }
        const { checkInKey: _key, checkInFingerprint: _fingerprint, ...createdVisit } = visit;
        return { visit: coverage ? { ...createdVisit, coverage } : createdVisit, replayed: false, conflict: false };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    // Re-run the whole transaction after concurrency conflicts. Creation, invoice,
    // queue entry, appointment update and audit all commit or roll back together.
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await checkIn();
        if (result.conflict) return privateJson({ error: "Patient already has an active visit", visit: result.visit, details: { activeVisit: result.visit } }, { status: 409 });
        return privateJson({ visit: result.visit }, { status: result.replayed ? 200 : 201, headers: { "Idempotency-Replayed": String(result.replayed) } });
      } catch (error) {
        // Known-aborted serialization conflicts (P2034 or SQLSTATE 40001/40P01) and concurrent
        // unique inserts are safe to retry: the whole transaction rolled back. Busy worklist
        // polling appends access audits, so allow a few attempts with a short jittered pause.
        if (attempt >= 4 || !(isRetryableTransactionConflict(error) || (error as { code?: string }).code === "P2002")) throw error;
        await new Promise(resolve => setTimeout(resolve, 15 + Math.floor(Math.random() * 40) * (attempt + 1)));
      }
    }
  } catch (error) {
    return apiError(error);
  }
}
