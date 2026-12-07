import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { appointmentCanBeBooked } from "@/lib/appointments";
import { nairobiToday, REFILL_CLINIC, refillBookingWindow } from "@/lib/refills";
import { workflowTransaction } from "@/lib/workflow-transaction";

const inputSchema = z.object({
  prescriptionId: z.uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("09:00"),
});

function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}

const originalInclude = {
  order: { select: { status: true, displayName: true } },
  refills: { select: { refillNumber: true, dispenseStatus: true, dispensedAt: true, order: { select: { status: true } } } },
  refillAppointments: { where: { status: "SCHEDULED" as const }, select: { id: true, scheduledAt: true, reminderPreparedAt: true } },
} satisfies Prisma.PrescriptionInclude;

/** Originals behind the medicines on this visit that still have refills to book. */
async function visitOriginals(tx: Prisma.TransactionClient | typeof db, visitId: string, facilityId: string) {
  const visit = await tx.visit.findFirst({
    where: { id: visitId, facilityId },
    select: {
      id: true, patientId: true, status: true,
      patient: {
        select: {
          contacts: { where: { primary: true }, take: 1, select: { id: true } },
          consents: { where: { type: "MESSAGING", granted: true, withdrawnAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, take: 1, select: { id: true } },
        },
      },
      orders: { where: { type: "MEDICATION" }, select: { prescription: { select: { id: true, refillOfId: true, refillsAllowed: true } } } },
    },
  });
  if (!visit) fail("Visit not found", 404);
  const ids = [...new Set(visit.orders.map(order => order.prescription).filter(Boolean).map(rx => rx!.refillOfId || (rx!.refillsAllowed > 0 ? rx!.id : null)).filter((id): id is string => Boolean(id)))];
  const originals = ids.length ? await tx.prescription.findMany({ where: { id: { in: ids }, refillOfId: null }, include: originalInclude }) : [];
  return { visit, originals };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const { visit, originals } = await visitOriginals(db, id, user.facilityId);
    const today = nairobiToday();
    await recordDisclosure(user, "APPOINTMENTS", originals.map(item => item.id));
    return privateJson({
      messagingConsent: visit.patient.consents.length > 0,
      hasContact: visit.patient.contacts.length > 0,
      refills: originals.map(original => ({
        prescriptionId: original.id,
        medicine: original.order.displayName,
        booked: original.refillAppointments[0] ? { id: original.refillAppointments[0].id, scheduledAt: original.refillAppointments[0].scheduledAt, reminderPrepared: Boolean(original.refillAppointments[0].reminderPreparedAt) } : null,
        window: refillBookingWindow(original, original.refills, today),
      })),
    });
  } catch (error) { return apiError(error); }
}

/** Book the next refill appointment (refill clinic, linked to the prescription); reception prepares the reminder from Appointments. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("pharmacy.dispense");
    const { id } = await params;
    const input = inputSchema.parse(await request.json());
    const appointment = await workflowTransaction(async tx => {
      const { visit, originals } = await visitOriginals(tx, id, user.facilityId);
      const original = originals.find(item => item.id === input.prescriptionId);
      if (!original) fail("This medicine is not on this visit", 404);
      if (original.refillAppointments.length) fail("A refill appointment is already booked for this medicine. Reschedule it from Appointments.");
      const window = refillBookingWindow(original, original.refills, nairobiToday());
      if (!window.bookable) fail(window.reason);
      if (input.date < window.from || input.date > window.to) fail(`Choose a date from ${window.from} to ${window.to}.`, 422);
      const scheduledAt = new Date(`${input.date}T${input.time}:00+03:00`);
      if (!appointmentCanBeBooked(scheduledAt)) fail("Choose a future time within the next 90 days", 422);
      const used = original.refills.filter(refill => refill.order.status !== "CANCELLED" && refill.dispenseStatus !== "NOT_DISPENSED").length;
      const created = await tx.appointment.create({
        data: {
          facilityId: user.facilityId, patientId: visit.patientId, scheduledAt, clinic: REFILL_CLINIC,
          // Kept generic: appointment lists are seen by reception, so the medicine is not named here.
          notes: `Refill ${used + 1} of ${original.refillsAllowed}`,
          refillPrescriptionId: original.id,
        },
      });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, facilityId: user.facilityId, action: "APPOINTMENT_BOOKED", entityType: "Appointment", entityId: created.id, reason: "Medicine refill booked by pharmacy", afterHash: `${created.scheduledAt.toISOString()}:${created.clinic}` });
      return created;
    });
    return privateJson({ appointment }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return privateJson({ error: "This patient already has an appointment at that time, or this refill was just booked. Reload and check." }, { status: 409 });
    return apiError(error);
  }
}
